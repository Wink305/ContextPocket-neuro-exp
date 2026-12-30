// S6 minimal deterministic sleep loop and LSM snapshot manager (M0.1.6-1).
// Offline clock only: scheduling -> NREM fold -> REM bridge -> positive
// eligibility attribution -> schema lattice -> atomic snapshot switch.
// Zero model calls, zero network, zero wall clock, zero ledger writes.
// Work is bounded by offlineLabelBudget and compactionOpsBudget.

import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, sha256Hex, stableStringify } from '../schema/canonical.js';
import { rebuildDerived } from '../store/derived-store.js';
import { readVerifiedEvents } from '../store/event-log.js';
import { matchesDerivedPrefix } from '../schema/journal.js';
import {
  DEFAULT_LSM_CONFIG,
  materializeL1,
  computeL1Hash,
  buildL2,
  computeL2Hash,
  buildL3,
  computeL3Hash,
  buildL0MemTable
} from '../store/lsm-layers.js';
import { buildLayeredDerivation } from '../governance/layered-merkle.js';
import {
  LEDGER_VERSION,
  KERNEL_CONTRACT_ID,
  computeDerivationFingerprint
} from '../governance/versioning.js';

export const SLEEP_SNAPSHOT_HEAD_SCHEMA = 'lsm-snapshot-head/v1';
export const SLEEP_SNAPSHOT_SCHEMA = 'lsm-snapshot/v1';
export const SLEEP_CYCLE_SCHEMA = 'sleep-cycle/v1';
export const SLEEP_BUDGETS_SCHEMA = 'sleep-budgets/v1';

export const DEFAULT_SLEEP_BUDGETS = Object.freeze({
  schema: SLEEP_BUDGETS_SCHEMA,
  offlineLabelBudget: Object.freeze({
    maxSamples: 256,
    maxTestRunnerCallsPerSample: 0,
    mainModelCalls: 0
  }),
  compactionOpsBudget: 64
});

const INITIAL_HASH = '0'.repeat(64);
const D_FINGERPRINT_RE = /^D:[0-9a-f]{8}$/;

function normalizeBudgetInt(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ContractValidationError(`${label} must be a non-negative integer`);
  }
  return value;
}

export function normalizeSleepBudgets(budgets = {}) {
  if (budgets === null || typeof budgets !== 'object' || Array.isArray(budgets)) {
    throw new ContractValidationError('sleep budgets must be a plain object');
  }
  const offlineIn = budgets.offlineLabelBudget === undefined ? {} : budgets.offlineLabelBudget;
  if (offlineIn === null || typeof offlineIn !== 'object' || Array.isArray(offlineIn)) {
    throw new ContractValidationError('offlineLabelBudget must be a plain object');
  }
  const offline = {
    maxSamples: normalizeBudgetInt(
      offlineIn.maxSamples === undefined ? DEFAULT_SLEEP_BUDGETS.offlineLabelBudget.maxSamples : offlineIn.maxSamples,
      'offlineLabelBudget.maxSamples'
    ),
    maxTestRunnerCallsPerSample: normalizeBudgetInt(
      offlineIn.maxTestRunnerCallsPerSample === undefined ? 0 : offlineIn.maxTestRunnerCallsPerSample,
      'offlineLabelBudget.maxTestRunnerCallsPerSample'
    ),
    mainModelCalls: normalizeBudgetInt(
      offlineIn.mainModelCalls === undefined ? 0 : offlineIn.mainModelCalls,
      'offlineLabelBudget.mainModelCalls'
    )
  };
  // D-09 deterministic offline sleep: no model calls and no test-runner labels.
  if (offline.mainModelCalls !== 0) {
    throw new ContractValidationError('offlineLabelBudget.mainModelCalls must be 0 (D-09 deterministic sleep)');
  }
  if (offline.maxTestRunnerCallsPerSample !== 0) {
    throw new ContractValidationError('offlineLabelBudget.maxTestRunnerCallsPerSample must be 0 for S6 sleep');
  }
  const compactionOpsBudget = normalizeBudgetInt(
    budgets.compactionOpsBudget === undefined ? DEFAULT_SLEEP_BUDGETS.compactionOpsBudget : budgets.compactionOpsBudget,
    'compactionOpsBudget'
  );
  return Object.freeze({
    schema: SLEEP_BUDGETS_SCHEMA,
    offlineLabelBudget: Object.freeze(offline),
    compactionOpsBudget
  });
}

function hashUnit(seed, id) {
  const hex = sha256Hex(`${seed}:${id}`).slice(0, 8);
  return parseInt(hex, 16) / 0xffffffff;
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

function validateEvents(events) {
  if (!Array.isArray(events)) throw new ContractValidationError('events must be an array of verified ledger events');
  return events;
}

/**
 * Spacing / PER priority scheduler driven only by the logical clock and a
 * deterministic seed. Returns up to offlineLabelBudget.maxSamples events.
 */
export function scheduleSpacingPriority({
  events,
  logicalNowMs,
  budgets = DEFAULT_SLEEP_BUDGETS,
  seed = 'sleep-spacing-v1'
} = {}) {
  validateEvents(events);
  if (!Number.isFinite(logicalNowMs)) {
    throw new ContractValidationError('logicalNowMs must be a finite logical clock timestamp in ms');
  }
  const normBudgets = normalizeSleepBudgets(budgets);
  const maxSamples = normBudgets.offlineLabelBudget.maxSamples;
  const scored = events.map((e) => {
    const eventMs = Date.parse(e.recorded_sim_time);
    const ageMs = Math.max(0, logicalNowMs - eventMs);
    const spacingUrgency = ageMs / (ageMs + 3600000);
    const surprise = e.kind === 'failure_episode' ? 1 : (e.trustTier === 'USER_VERIFIED' ? 0.5 : 0.25);
    const per = hashUnit(seed, e.id);
    const priority = round6((0.5 * spacingUrgency + 0.5 * surprise) * (0.5 + per));
    return { eventId: e.id, seq: e.seq, priority };
  });
  scored.sort((a, b) => (b.priority - a.priority) || (a.seq - b.seq) || (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0));
  const selected = scored.slice(0, maxSamples);
  return {
    scheduledEventIds: selected.map((s) => s.eventId),
    ordered: selected,
    labelsUsed: selected.length,
    truncated: scored.length > selected.length,
    maxSamples
  };
}

function ledgerPrefixHash(events) {
  let h = INITIAL_HASH;
  for (const e of events) {
    const lineHash = sha256Hex(stableStringify(e));
    h = sha256Hex(`${h}:${lineHash}`);
  }
  return h;
}

/**
 * Run the minimal S6 sleep loop over a verified ledger event array.
 * Deterministic for identical (events, logicalNowMs, budgets, seed, epoch).
 */
export function runMinimalSleepCycle({
  events,
  logicalNowMs,
  budgets = DEFAULT_SLEEP_BUDGETS,
  config = DEFAULT_LSM_CONFIG,
  seed = 'sleep-spacing-v1',
  sleepEpoch = 1,
  derivedStore = null,
  excludeDerivedBy = [],
  writeSide = null
} = {}) {
  validateEvents(events);
  if (!Number.isSafeInteger(sleepEpoch) || sleepEpoch < 0) {
    throw new ContractValidationError('sleepEpoch must be a non-negative integer');
  }
  const normBudgets = normalizeSleepBudgets(budgets);
  const fullL1 = materializeL1({ events, derivedStore, excludeDerivedBy, writeSide });
  const schedule = scheduleSpacingPriority({ events, logicalNowMs, budgets: normBudgets, seed });
  const selectedSet = new Set(schedule.scheduledEventIds);
  const selectedEvents = events.filter((e) => selectedSet.has(e.id));
  const scheduledL1 = materializeL1({ events: selectedEvents, derivedStore, excludeDerivedBy, writeSide });
  const compactionBudget = normBudgets.compactionOpsBudget;
  const l2 = buildL2({ l1: scheduledL1, maxOps: compactionBudget, config });
  const remainingOps = Math.max(0, compactionBudget - l2.opsUsed);
  const l3 = buildL3({ l1: scheduledL1, maxOps: remainingOps, config });
  const opsUsed = l2.opsUsed + l3.opsUsed;
  const core = {
    schema: SLEEP_CYCLE_SCHEMA,
    sleep_epoch: sleepEpoch,
    logicalNowMs,
    ledgerLastSeq: events.length > 0 ? events[events.length - 1].seq : 0,
    l1Hash: computeL1Hash(fullL1),
    scheduledEventIds: schedule.scheduledEventIds,
    labelsUsed: schedule.labelsUsed,
    budgets: normBudgets,
    compaction: {
      opsUsed,
      compactionOpsBudget: compactionBudget,
      truncated: l2.truncated || l3.truncated
    },
    l2,
    l3
  };
  return deepCloneFrozen({
    ...core,
    cycleHash: sha256Hex(stableStringify(core))
  });
}

function normalizeVersionTag(version) {
  const out = version || {};
  const L = out.L === undefined ? LEDGER_VERSION : out.L;
  const K = out.K === undefined ? KERNEL_CONTRACT_ID : out.K;
  let D = out.D;
  if (typeof D === 'string') {
    if (!D_FINGERPRINT_RE.test(D)) throw new ContractValidationError(`invalid D fingerprint '${D}'`);
  } else if (D && typeof D === 'object' && typeof D.id === 'string' && D_FINGERPRINT_RE.test(D.id)) {
    D = D.id;
  } else if (D === undefined || D === null) {
    D = computeDerivationFingerprint().id;
  } else {
    throw new ContractValidationError('D must be a derivation fingerprint object or D:<8hex> string');
  }
  if (typeof L !== 'string' || L.length === 0) throw new ContractValidationError('L must be a non-empty string');
  if (typeof K !== 'string' || K.length === 0) throw new ContractValidationError('K must be a non-empty string');
  return { L, D, K };
}

function computeHeadContentAddress(headWithoutAddress) {
  return sha256Hex(stableStringify(headWithoutAddress));
}

export class LsmSnapshotManager {
  constructor({
    L = LEDGER_VERSION,
    D = undefined,
    K = KERNEL_CONTRACT_ID,
    modules = [],
    derivedConfig = {},
    runtimeFlags = {},
    vectorProvider = null,
    budgets = DEFAULT_SLEEP_BUDGETS,
    config = DEFAULT_LSM_CONFIG,
    writeSide = null,
    seed = 'sleep-spacing-v1',
    sleepEpoch = 0
  } = {}) {
    const v = normalizeVersionTag({ L, D, K });
    this.L = v.L;
    this.D = v.D;
    this.K = v.K;
    this.modules = modules;
    this.derivedConfig = derivedConfig;
    this.runtimeFlags = runtimeFlags;
    this.vectorProvider = vectorProvider;
    this.budgets = normalizeSleepBudgets(budgets);
    this.config = config;
    this.writeSide = writeSide;
    this.seed = seed;
    this.sleepEpoch = sleepEpoch;
    this.layeredDerivation = buildLayeredDerivation({
      modules: this.modules,
      derivedConfig: this.derivedConfig,
      runtimeFlags: this.runtimeFlags,
      vectorProvider: this.vectorProvider
    });
    this.activeSnapshot = null;
    this.buildCount = 0;
    this.switchCount = 0;
  }

  /** Build a complete frozen snapshot without touching the active pointer. */
  buildCandidate({
    events,
    derivedStore = null,
    excludeDerivedBy = [],
    logicalNowMs,
    sleepEpoch = this.sleepEpoch + 1
  } = {}) {
    validateEvents(events);
    const nextEpoch = Number.isSafeInteger(sleepEpoch) && sleepEpoch >= 0 ? sleepEpoch : this.sleepEpoch + 1;
    const l1 = materializeL1({ events, derivedStore, excludeDerivedBy, writeSide: this.writeSide });
    const cycle = runMinimalSleepCycle({
      events,
      logicalNowMs,
      budgets: this.budgets,
      config: this.config,
      seed: this.seed,
      sleepEpoch: nextEpoch,
      derivedStore,
      excludeDerivedBy,
      writeSide: this.writeSide
    });
    const l1Hash = computeL1Hash(l1);
    const l2Hash = computeL2Hash(cycle.l2);
    const l3Hash = computeL3Hash(cycle.l3);
    const lastSeq = events.length > 0 ? events[events.length - 1].seq : 0;
    const headCore = {
      schema: SLEEP_SNAPSHOT_HEAD_SCHEMA,
      L: this.L,
      D: this.D,
      K: this.K,
      sleep_epoch: nextEpoch,
      ledger: { lastSeq, prefixHash: ledgerPrefixHash(events) },
      layerHashes: { L1: l1Hash, L2: l2Hash, L3: l3Hash },
      derivationRoot: {
        id: this.layeredDerivation.root.id,
        fullHash: this.layeredDerivation.root.fullHash
      }
    };
    const head = deepCloneFrozen({
      ...headCore,
      contentAddress: computeHeadContentAddress(headCore)
    });
    const layerSet = deepCloneFrozen({
      L1: l1,
      L2: cycle.l2,
      L3: cycle.l3
    });
    const snapshotCore = { schema: SLEEP_SNAPSHOT_SCHEMA, head, layers: layerSet, sleepCycle: cycle };
    const snapshot = deepCloneFrozen({
      ...snapshotCore,
      snapshotHash: sha256Hex(stableStringify(snapshotCore))
    });
    this.buildCount += 1;
    return snapshot;
  }

  /**
   * Build + fully validate a new snapshot, then atomically swap the active
   * reference in a single assignment. Any failure leaves the previous snapshot
   * active (atomic switch semantics).
   */
  refresh({ events, derivedStore = null, excludeDerivedBy = [], logicalNowMs } = {}) {
    const candidate = this.buildCandidate({
      events,
      derivedStore,
      excludeDerivedBy,
      logicalNowMs,
      sleepEpoch: this.sleepEpoch + 1
    });
    const check = this.validateSnapshot(candidate, { events, L: this.L, D: this.D, K: this.K });
    if (!check.valid) {
      throw new ContractValidationError(`refusing to switch to invalid LSM snapshot: ${check.reasons.join('; ')}`);
    }
    const previous = this.activeSnapshot;
    this.activeSnapshot = candidate;
    this.sleepEpoch = candidate.head.sleep_epoch;
    this.switchCount += 1;
    return deepCloneFrozen({
      switched: true,
      previousHead: previous === null ? null : previous.head,
      head: candidate.head,
      snapshotHash: candidate.snapshotHash
    });
  }

  getActiveSnapshot() {
    return this.activeSnapshot;
  }

  /** Lightweight L0 MemTable view over the active L1 layer (pure memory). */
  createL0MemTable(capacity) {
    if (this.activeSnapshot === null) {
      throw new ContractValidationError('no active LSM snapshot for L0 MemTable');
    }
    return buildL0MemTable({ l1: this.activeSnapshot.layers.L1, capacity });
  }

  /** Detect invalidation of the active snapshot against ledger/version changes. */
  checkActiveValidity({ events, L, D, K } = {}) {
    if (this.activeSnapshot === null) {
      return Object.freeze({ valid: false, reasons: Object.freeze(['no_active_snapshot']) });
    }
    return this.validateSnapshot(this.activeSnapshot, {
      events,
      L: L === undefined ? this.L : L,
      D: D === undefined ? this.D : D,
      K: K === undefined ? this.K : K
    });
  }

  /**
   * Validate a snapshot: recompute layer hashes from stored layers (tamper),
   * head content address, merkle derivation root, ledger tip and L/D/K match.
   */
  validateSnapshot(snapshot, { events, L, D, K } = {}) {
    const reasons = [];
    if (snapshot === null || typeof snapshot !== 'object' || snapshot.schema !== SLEEP_SNAPSHOT_SCHEMA) {
      return Object.freeze({ valid: false, reasons: Object.freeze(['invalid_snapshot_schema']) });
    }
    if (snapshot.head === null || typeof snapshot.head !== 'object' || snapshot.head.schema !== SLEEP_SNAPSHOT_HEAD_SCHEMA) {
      return Object.freeze({ valid: false, reasons: Object.freeze(['invalid_snapshot_head']) });
    }
    const head = snapshot.head;
    const layers = snapshot.layers;
    if (!layers || !layers.L1 || !layers.L2 || !layers.L3) {
      reasons.push('missing_layers');
    } else {
      const l1Hash = computeL1Hash(layers.L1);
      const l2Hash = computeL2Hash(layers.L2);
      const l3Hash = computeL3Hash(layers.L3);
      if (head.layerHashes?.L1 !== l1Hash) reasons.push('L1_hash_mismatch');
      if (head.layerHashes?.L2 !== l2Hash) reasons.push('L2_hash_mismatch');
      if (head.layerHashes?.L3 !== l3Hash) reasons.push('L3_hash_mismatch');
    }
    const headCore = {
      schema: head.schema,
      L: head.L,
      D: head.D,
      K: head.K,
      sleep_epoch: head.sleep_epoch,
      ledger: head.ledger,
      layerHashes: head.layerHashes,
      derivationRoot: head.derivationRoot
    };
    if (head.contentAddress !== computeHeadContentAddress(headCore)) reasons.push('head_content_address_mismatch');
    const expectedRoot = this.layeredDerivation.root.fullHash;
    if (!head.derivationRoot || head.derivationRoot.fullHash !== expectedRoot) reasons.push('derivation_root_mismatch');
    if (events !== undefined) {
      if (events.length > 0) {
        const lastSeq = events[events.length - 1].seq;
        if (head.ledger?.lastSeq !== lastSeq) reasons.push('ledger_last_seq_mismatch');
      } else if (head.ledger?.lastSeq !== 0) {
        reasons.push('ledger_last_seq_mismatch');
      }
      const prefix = ledgerPrefixHash(events);
      if (head.ledger?.prefixHash !== prefix) reasons.push('ledger_prefix_hash_mismatch');
    }
    if (L !== undefined && head.L !== L) reasons.push('L_mismatch');
    if (D !== undefined && head.D !== D) reasons.push('D_mismatch');
    if (K !== undefined && head.K !== K) reasons.push('K_mismatch');
    return Object.freeze({
      valid: reasons.length === 0,
      reasons: Object.freeze(reasons)
    });
  }
}

/**
 * Full WAL -> derived store -> layered snapshot rebuild, honoring hard uninstall
 * via excludeDerivedBy. Read-only on the ledger and journal.
 */
export function rebuildLsmSnapshot({
  logPath,
  journalPath,
  excludeDerivedBy = [],
  modules = [],
  derivedConfig = {},
  runtimeFlags = {},
  vectorProvider = null,
  L = LEDGER_VERSION,
  D = undefined,
  K = KERNEL_CONTRACT_ID,
  budgets = DEFAULT_SLEEP_BUDGETS,
  config = DEFAULT_LSM_CONFIG,
  writeSide = null,
  seed = 'sleep-spacing-v1',
  logicalNowMs = 0,
  sleepEpoch = 1
} = {}) {
  const events = readVerifiedEvents(logPath);
  const activeModules = modules.filter((m) => m && typeof m.name === 'string' && !matchesDerivedPrefix(m.name, excludeDerivedBy));
  const derived = rebuildDerived({
    logPath,
    journalPath,
    excludeDerivedBy,
    modules: activeModules,
    derivedConfig
  });
  const derivation = D === undefined
    ? computeDerivationFingerprint({ modules: activeModules, derivedConfig, runtimeFlags, vectorProvider })
    : null;
  const manager = new LsmSnapshotManager({
    L,
    D: D === undefined ? derivation.id : D,
    K,
    modules: activeModules,
    derivedConfig,
    runtimeFlags,
    vectorProvider,
    budgets,
    config,
    writeSide,
    seed
  });
  const snapshot = manager.buildCandidate({
    events,
    derivedStore: derived.store,
    excludeDerivedBy,
    logicalNowMs,
    sleepEpoch
  });
  return deepCloneFrozen({
    snapshot,
    derivedHash: derived.hash,
    eventsProcessed: derived.eventsProcessed,
    journalAppliedCount: derived.journalAppliedCount
  });
}
