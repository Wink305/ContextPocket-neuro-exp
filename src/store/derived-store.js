import { ContractValidationError, DependencyCycleError } from '../errors.js';
import { canTriggerFailureEpisode } from '../security/trust-tier.js';
import { assertFiniteNumbers, deepCloneFrozen, sha256Hex, sortStringsUtf8, stableStringify, utf8Compare } from '../schema/canonical.js';
import { assertMemoryEvent } from '../schema/event.js';
import { isPlainObject, matchesDerivedPrefix } from '../schema/journal.js';
import { createMemoryEventOp, assertMemoryEventOp } from '../schema/ops.js';
import { propagateInvalidation } from '../graph/dirty-bit.js';
import { detectSupersede } from '../graph/supersession.js';
import { readVerifiedEvents } from './event-log.js';
import { readProposalJournalRecords } from './proposal-journal.js';
import { SparseIndex } from './sparse-index.js';
import { applyRetroPromotion } from '../retrieve/retro-promoter.js';
import { applyOpenEffectPromotion, normalizeOpenEffectConfig } from '../experimental/event-structure.js';

export const DEFAULT_REINFORCE_DELTA = 0.1;

export const LATENT_GAIN_THRESHOLD = 0.3;

const STATE_STATUSES = new Set(['active', 'latent', 'needs_reval', 'superseded', 'source_drift', 'cold_pointer']);

/**
 * Pure derived assertion state store. Never mutates ledger originals and never
 * reads a wall or injected clock internally: all derived timestamps come from
 * event.recorded_sim_time or explicit op/query parameters.
 *
 * Snapshot fields (getCanonicalSnapshot):
 *   schemaVersion ('derived-snapshot/v1'), lastSeq,
 *   states (sorted by seq, dirtySourceIds sorted),
 *   tags (sorted by derivedBy, idempotencyKey),
 *   failures (sorted by eventId),
 *   supersedesEdges (sorted by from, to, simTime),
 *   conflicts (sorted by sourceId, targetId, reason, simTime),
 *   dependentsOf (sorted [parentId, sortedChildIds] pairs),
 *   moduleFeatures (S2 replay feature outputs sorted by moduleName, eventSeq),
 *   retroOps (applied RETRO_ACTIVATE ops sorted deterministically).
 */
export class DerivedStore {
  constructor() {
    this.reset();
  }

  reset() {
    this.eventsById = new Map();
    this.states = new Map();
    this.dependentsOf = new Map();
    this.supersedesEdges = [];
    this.conflicts = [];
    this.failures = new Map();
    this.tags = new Map();
    this.moduleFeatures = [];
    this.retroOps = [];
    this.sparseIndex = new SparseIndex();
    this.lastSeq = 0;
    this.processedIds = new Set();
    return this;
  }

  getState(eventId) {
    return this.states.has(eventId) ? deepCloneFrozen(this.states.get(eventId)) : null;
  }

  queryStates({ branchId, perspectiveId, projectId, status, querySimTime } = {}) {
    let queryMs = null;
    if (querySimTime !== undefined) {
      if (typeof querySimTime !== 'string' || !Number.isFinite(Date.parse(querySimTime))) {
        throw new ContractValidationError('querySimTime must be a valid ISO timestamp');
      }
      queryMs = Date.parse(querySimTime);
    }
    const statusSet = status === undefined
      ? null
      : new Set(Array.isArray(status) ? status : [status]);

    const out = [];
    for (const state of this.states.values()) {
      const evt = this.eventsById.get(state.eventId);
      if (!evt) continue;
      if (branchId !== undefined && evt.branch_id !== branchId) continue;
      if (perspectiveId !== undefined && evt.perspective_id !== perspectiveId) continue;
      if (projectId !== undefined && evt.scope.project_id !== projectId) continue;
      if (statusSet !== null && !statusSet.has(state.status)) continue;
      if (queryMs !== null) {
        const fromMs = Date.parse(state.validFrom);
        const toMs = state.effectiveValidTo === null ? null : Date.parse(state.effectiveValidTo);
        if (!(fromMs <= queryMs && (toMs === null || queryMs < toMs))) continue;
      }
      out.push(deepCloneFrozen(state));
    }
    out.sort((a, b) => (a.seq - b.seq) || utf8Compare(a.eventId, b.eventId));
    return out;
  }

  /**
   * Minimal tag write guard used by S2 replay proposals and EXTERNAL_NONDET tags.
   * Returns false for rejected proposals; throws NonFiniteStateError on non-finite values.
   */
  tryAddTag(candidate) {
    if (!isPlainObject(candidate)) return false;
    if (candidate.activation !== undefined || candidate.modifiesActivation === true) return false;
    if (candidate.type !== undefined && candidate.type !== 'derived_tag') return false;
    const { derivedBy, targetEventId, key, value, idempotencyKey } = candidate;
    if (typeof derivedBy !== 'string' || derivedBy.length === 0) return false;
    if (typeof targetEventId !== 'string' || targetEventId.length === 0) return false;
    if (typeof key !== 'string' || key.length === 0 || key === 'SYSTEM_REDLINE' || key === 'activation') return false;
    if (value === undefined) return false;
    if (typeof value === 'string' && value === 'SYSTEM_REDLINE') return false;
    if (typeof idempotencyKey !== 'string' || idempotencyKey.length === 0) return false;
    assertFiniteNumbers(value, 'tag.value');

    const tagRecord = deepCloneFrozen({ derivedBy, targetEventId, key, value, idempotencyKey });
    this.tags.set(`${derivedBy}::${idempotencyKey}`, tagRecord);
    return true;
  }

  applyOp(op, options = {}) {
    assertMemoryEventOp(op);
    if (!isPlainObject(options)) {
      throw new ContractValidationError('applyOp options must be a plain object');
    }
    const dirtyBitEnabled = options.dirtyBitEnabled !== false;
    const state = this.states.get(op.targetEventId);

    switch (op.op) {
      case 'UPSERT': {
        if (!state) {
          throw new ContractValidationError(`UPSERT target state not found: ${op.targetEventId}`);
        }
        if (op.payload.status !== undefined) {
          if (!STATE_STATUSES.has(op.payload.status)) {
            throw new ContractValidationError(`invalid derived status: ${op.payload.status}`);
          }
          state.status = op.payload.status;
        }
        if (op.payload.activation !== undefined) state.activation = op.payload.activation;
        if (op.payload.stability !== undefined) state.stability = op.payload.stability;
        break;
      }
      case 'SUPERSEDE': {
        if (!state) return; // unknown derived target is a no-op on derived layer
        const newEventId = op.payload.from || op.payload.supersededBy;
        if (typeof newEventId !== 'string' || newEventId.length === 0) {
          throw new ContractValidationError('SUPERSEDE op payload requires from (new event id)');
        }
        if (state.status !== 'superseded') {
          state.supersededBy = newEventId;
          state.status = 'superseded';
          state.effectiveValidTo = op.simTime;
          this.supersedesEdges.push({ from: newEventId, to: op.targetEventId, simTime: op.simTime });
          if (dirtyBitEnabled) {
            propagateInvalidation(this, op.targetEventId, {
              simTime: op.simTime,
              dirtyReason: `upstream superseded: ${op.targetEventId}`
            });
          }
        }
        break;
      }
      case 'REINFORCE': {
        if (!state) return;
        const delta = op.payload.activationDelta === undefined ? 0 : op.payload.activationDelta;
        state.verifiedSuccessCount += 1;
        state.activation = Math.min(1, Math.max(0, state.activation + delta));
        state.lastActivatedSimTime = op.simTime;
        break;
      }
      case 'DECAY': {
        if (!state) return;
        const delta = op.payload.activationDelta === undefined ? 0 : op.payload.activationDelta;
        state.activation = Math.min(1, Math.max(0, state.activation + delta));
        break;
      }
      case 'RETRO_ACTIVATE': {
        if (!state) return;
        state.status = 'active';
        state.activation = op.payload.activation === undefined ? 1.0 : op.payload.activation;
        state.lastActivatedSimTime = op.simTime;
        this.retroOps.push({
          opId: op.opId,
          targetEventId: op.targetEventId,
          simTime: op.simTime,
          triggerEventId: typeof op.payload.triggerEventId === 'string' ? op.payload.triggerEventId : null,
          payload: structuredClone(op.payload)
        });
        break;
      }
      default:
        throw new ContractValidationError(`unsupported op type: ${op.op}`);
    }

    assertFiniteNumbers(state, `state.${op.targetEventId}`);
  }

  applyEvent(e, options = {}) {
    assertMemoryEvent(e);
    if (!isPlainObject(options)) {
      throw new ContractValidationError('applyEvent options must be a plain object');
    }
    if (this.processedIds.has(e.id) && this.eventsById.has(e.id)) {
      return this.getState(e.id);
    }
    if (e.seq !== this.lastSeq + 1) {
      throw new ContractValidationError(`DerivedStore.applyEvent requires consecutive seq: expected ${this.lastSeq + 1}, got ${e.seq}`);
    }

    this.eventsById.set(e.id, deepCloneFrozen(e));

    let status = 'active';
    let activation = 0.5 + 0.5 * e.encoding_gain;
    if (e.kind === 'failure_episode') {
      status = 'active';
      activation = 1.0;
    } else if (e.kind === 'episode' && e.encoding_gain < LATENT_GAIN_THRESHOLD) {
      status = 'latent';
      activation = e.encoding_gain;
    }

    const initial = {
      eventId: e.id,
      seq: e.seq,
      status,
      supersededBy: null,
      effectiveValidTo: null,
      validFrom: e.validFrom,
      dirtyReason: null,
      dirtySourceIds: [],
      activation,
      stability: 1.0,
      lastActivatedSimTime: e.recorded_sim_time,
      verifiedSuccessCount: 0,
      exposureCount: 0
    };
    this.states.set(e.id, initial);

    for (const parentId of e.provenance.derivedFrom) {
      let children = this.dependentsOf.get(parentId);
      if (!children) {
        children = new Set();
        this.dependentsOf.set(parentId, children);
      }
      children.add(e.id);
    }

    this.sparseIndex.addEvent(e);
    this.lastSeq = e.seq;
    this.processedIds.add(e.id);

    this.applyOp(createMemoryEventOp({
      op: 'UPSERT',
      targetEventId: e.id,
      payload: { status: initial.status, activation: initial.activation, stability: initial.stability },
      simTime: e.recorded_sim_time
    }), options);

    const { supersedesIds, conflictIds } = detectSupersede(e, [...this.eventsById.values()], this);
    for (const oldId of supersedesIds) {
      this.applyOp(createMemoryEventOp({
        op: 'SUPERSEDE',
        targetEventId: oldId,
        payload: { from: e.id, to: oldId },
        simTime: e.recorded_sim_time
      }), options);
    }
    for (const targetId of conflictIds) {
      this.conflicts.push({
        sourceId: e.id,
        targetId,
        reason: 'supersede not permitted or ambiguous',
        simTime: e.recorded_sim_time
      });
    }

    if (e.kind === 'failure_episode' && canTriggerFailureEpisode(e) && e.failure) {
      this.failures.set(e.id, {
        eventId: e.id,
        trigger_signature: e.failure.trigger_signature,
        failure_source_kind: e.failure.failure_source_kind,
        observed_symptom: e.failure.observed_symptom,
        inferred_cause: e.failure.inferred_cause,
        scope_hash: e.failure.scope_hash,
        recorded_sim_time: e.recorded_sim_time,
        branch_id: e.branch_id,
        project_id: e.scope.project_id
      });
    }

    return this.getState(e.id);
  }

  ingestEvent(e, _options = {}) {
    return this.applyEvent(e);
  }

  replayFromLog(logPath) {
    const events = readVerifiedEvents(logPath);
    this.reset();
    for (const e of events) this.applyEvent(e);
    return this;
  }

  getCanonicalSnapshot() {
    const states = [...this.states.values()]
      .map((s) => ({ ...s, dirtySourceIds: sortStringsUtf8(s.dirtySourceIds || []) }))
      .sort((a, b) => (a.seq - b.seq) || utf8Compare(a.eventId, b.eventId));

    const tags = [...this.tags.values()]
      .map((t) => structuredClone(t))
      .sort((a, b) => utf8Compare(a.derivedBy, b.derivedBy) || utf8Compare(a.idempotencyKey, b.idempotencyKey));

    const failures = [...this.failures.values()]
      .map((f) => ({ ...f }))
      .sort((a, b) => utf8Compare(a.eventId, b.eventId));

    const supersedesEdges = this.supersedesEdges
      .map((e) => ({ ...e }))
      .sort((a, b) => utf8Compare(a.from, b.from) || utf8Compare(a.to, b.to) || utf8Compare(a.simTime, b.simTime));

    const conflicts = this.conflicts
      .map((c) => ({ ...c }))
      .sort((a, b) => utf8Compare(a.sourceId, b.sourceId) || utf8Compare(a.targetId, b.targetId) || utf8Compare(a.reason, b.reason) || utf8Compare(a.simTime, b.simTime));

    const dependentsOf = [...this.dependentsOf.entries()]
      .map(([parentId, childSet]) => [parentId, sortStringsUtf8([...childSet])])
      .sort((a, b) => utf8Compare(a[0], b[0]));

    const moduleFeatures = this.moduleFeatures
      .map((m) => ({ moduleName: m.moduleName, eventSeq: m.eventSeq, features: structuredClone(m.features) }))
      .sort((a, b) => utf8Compare(a.moduleName, b.moduleName) || (a.eventSeq - b.eventSeq));

    const retroOps = this.retroOps
      .map((r) => ({
        opId: r.opId,
        targetEventId: r.targetEventId,
        simTime: r.simTime,
        triggerEventId: r.triggerEventId,
        payload: structuredClone(r.payload)
      }))
      .sort((a, b) => utf8Compare(a.simTime, b.simTime) || utf8Compare(a.targetEventId, b.targetEventId) || utf8Compare(a.opId, b.opId));

    return {
      schemaVersion: 'derived-snapshot/v1',
      lastSeq: this.lastSeq,
      states,
      tags,
      failures,
      supersedesEdges,
      conflicts,
      dependentsOf,
      moduleFeatures,
      retroOps
    };
  }

  computeStateHash() {
    const snapshot = this.getCanonicalSnapshot();
    assertFiniteNumbers(snapshot);
    return sha256Hex(stableStringify(snapshot));
  }
}

export function createDerivedStore() {
  return new DerivedStore();
}

function validateModulesInput(modules) {
  if (!Array.isArray(modules)) {
    throw new ContractValidationError('modules must be an array of module descriptors');
  }
  const byName = new Map();
  for (const mod of modules) {
    if (!isPlainObject(mod) || typeof mod.name !== 'string' || mod.name.length === 0) {
      throw new ContractValidationError('each module descriptor requires a non-empty unique name');
    }
    if (byName.has(mod.name)) {
      throw new ContractValidationError(`duplicate module name: ${mod.name}`);
    }
    for (const depField of ['featureDeps', 'trainedAgainstSnapshotDeps']) {
      if (mod[depField] !== undefined) {
        if (!Array.isArray(mod[depField]) || mod[depField].some((d) => typeof d !== 'string' || d.length === 0)) {
          throw new ContractValidationError(`${mod.name}.${depField} must be an array of non-empty strings`);
        }
      }
    }
    if (mod.neutralDefaults !== undefined && !isPlainObject(mod.neutralDefaults)) {
      throw new ContractValidationError(`${mod.name}.neutralDefaults must be a plain object`);
    }
    if (mod.initialParams !== undefined && !isPlainObject(mod.initialParams)) {
      throw new ContractValidationError(`${mod.name}.initialParams must be a plain object`);
    }
    if (mod.s2Derive !== undefined && typeof mod.s2Derive !== 'function') {
      throw new ContractValidationError(`${mod.name}.s2Derive must be a function when provided`);
    }
    byName.set(mod.name, mod);
  }
  return byName;
}

/**
 * Deterministic Kahn topological sort on retained modules R.
 * Uses combined (featureDeps U trainedAgainstSnapshotDeps) edges for cycle safety
 * (CON-16); only dependencies inside R affect in-degree. Ready nodes are ordered by
 * UTF-8 byte order of module name so the topological order is unique.
 */
function topologicalOrderR(retained, allDepsOf) {
  const inDegree = new Map();
  const graph = new Map();
  for (const mod of retained) {
    inDegree.set(mod.name, 0);
    graph.set(mod.name, new Set());
  }
  for (const mod of retained) {
    for (const dep of allDepsOf(mod)) {
      if (!graph.has(dep)) continue; // upstream outside R is handled via neutral defaults
      if (!graph.get(dep).has(mod.name)) {
        graph.get(dep).add(mod.name);
        inDegree.set(mod.name, inDegree.get(mod.name) + 1);
      }
    }
  }
  const ready = [];
  for (const mod of retained) {
    if (inDegree.get(mod.name) === 0) ready.push(mod.name);
  }
  const ordered = [];
  while (ready.length > 0) {
    ready.sort(utf8Compare);
    const name = ready.shift();
    ordered.push(retained.find((m) => m.name === name));
    for (const next of graph.get(name)) {
      const nextDeg = inDegree.get(next) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) ready.push(next);
    }
  }
  if (ordered.length !== retained.length) {
    throw new DependencyCycleError('dependency cycle detected among retained modules featureDeps/trainedAgainstSnapshotDeps');
  }
  return ordered;
}

/**
 * Validate derived backbone configuration shared by online ingest and rebuildDerived.
 * Defaults preserve M0.1.2 behavior (dirtyBit on, retro promoter off unless enabled,
 * structured success REINFORCE on).
 */
export function normalizeBackboneDerivedConfig(derivedConfig = {}) {
  if (!isPlainObject(derivedConfig)) {
    throw new ContractValidationError('derivedConfig must be a plain object');
  }
  const allowed = new Set(['dirtyBitEnabled', 'retroPromoterEnabled', 'retroPromoterOptions', 'reinforceOnSuccess', 'reinforceDelta', 'openEffectPromoterEnabled', 'openEffectOptions']);
  for (const key of Object.keys(derivedConfig)) {
    if (!allowed.has(key)) throw new ContractValidationError(`unknown derivedConfig field '${key}'`);
  }
  const dirtyBitEnabled = derivedConfig.dirtyBitEnabled === undefined ? true : derivedConfig.dirtyBitEnabled;
  const retroPromoterEnabled = derivedConfig.retroPromoterEnabled === undefined ? false : derivedConfig.retroPromoterEnabled;
  const reinforceOnSuccess = derivedConfig.reinforceOnSuccess === undefined ? true : derivedConfig.reinforceOnSuccess;
  const openEffectPromoterEnabled = derivedConfig.openEffectPromoterEnabled === undefined ? false : derivedConfig.openEffectPromoterEnabled;
  if (typeof dirtyBitEnabled !== 'boolean' || typeof retroPromoterEnabled !== 'boolean' || typeof reinforceOnSuccess !== 'boolean' || typeof openEffectPromoterEnabled !== 'boolean') {
    throw new ContractValidationError('dirtyBitEnabled, retroPromoterEnabled, reinforceOnSuccess and openEffectPromoterEnabled must be booleans');
  }
  const openEffectOptions = normalizeOpenEffectConfig(derivedConfig.openEffectOptions === undefined ? {} : derivedConfig.openEffectOptions);
  const reinforceDelta = derivedConfig.reinforceDelta === undefined ? DEFAULT_REINFORCE_DELTA : derivedConfig.reinforceDelta;
  if (typeof reinforceDelta !== 'number' || !Number.isFinite(reinforceDelta) || reinforceDelta < 0 || reinforceDelta > 1) {
    throw new ContractValidationError('reinforceDelta must be in [0, 1]');
  }
  return Object.freeze({
    dirtyBitEnabled,
    retroPromoterEnabled,
    retroPromoterOptions: derivedConfig.retroPromoterOptions === undefined ? {} : derivedConfig.retroPromoterOptions,
    reinforceOnSuccess,
    reinforceDelta,
    openEffectPromoterEnabled,
    openEffectOptions
  });
}

/**
 * Shared backbone deterministic derived operator for one ledger event (docs/09 3.1
 * step 5.b). Used identically by online MemoryRuntime and rebuildDerived so derived
 * snapshots match byte-for-byte. Uses only e.recorded_sim_time and ledger fields.
 */
export function applyBackboneDerivedEvent(store, e, derivedConfig = {}) {
  const cfg = normalizeBackboneDerivedConfig(derivedConfig);
  store.applyEvent(e, { dirtyBitEnabled: cfg.dirtyBitEnabled });

  // Structured external verification success reinforcement (PLAN 6.2): only
  // tool_exit_code / test_runner outcome=success tool_result events with explicit
  // parentIds references reinforce existing same-scope assertions.
  if (
    cfg.reinforceOnSuccess &&
    e.kind === 'tool_result' &&
    (e.signal_source === 'tool_exit_code' || e.signal_source === 'test_runner') &&
    e.trustTier === 'USER_VERIFIED' &&
    /(?:^|\s)outcome=success(?:\s|$)/.test(e.content)
  ) {
    for (const parentId of e.provenance.parentIds) {
      const targetEvent = store.eventsById.get(parentId);
      const targetState = store.states.get(parentId);
      if (!targetEvent || !targetState || parentId === e.id) continue;
      if (
        targetEvent.scope.project_id !== e.scope.project_id ||
        targetEvent.branch_id !== e.branch_id ||
        targetEvent.perspective_id !== e.perspective_id
      ) {
        continue;
      }
      store.applyOp(createMemoryEventOp({
        op: 'REINFORCE',
        targetEventId: parentId,
        payload: { activationDelta: cfg.reinforceDelta, triggerEventId: e.id },
        simTime: e.recorded_sim_time
      }));
    }
  }

  // Weak-clue retroactive promotion (PLAN 7.3): deterministic, triggered only by
  // structured failure_episode events, model token delta is 0.
  let retroSummary = null;
  if (cfg.retroPromoterEnabled) {
    retroSummary = applyRetroPromotion({
      derivedStore: store,
      failureEvent: e,
      config: cfg.retroPromoterOptions
    });
  }

  // M0.1.5-4 experimental structural operator (opt-in, default off): promote latent
  // unclosed Open-Effect entries on structured failures without any time window.
  let openEffectSummary = null;
  if (cfg.openEffectPromoterEnabled) {
    openEffectSummary = applyOpenEffectPromotion({
      derivedStore: store,
      failureEvent: e,
      config: cfg.openEffectOptions
    });
  }
  return { retroSummary, openEffectSummary };
}

/**
 * Shared S2 topological forward step for one event (docs/09 3.1 step 5.c).
 * Byte-identical between online runtime and rebuildDerived; S3/S4/S5/S6 never run.
 */
export function runS2ModulesForEvent({ store, e, activeS2Modules, paramsByModule, upstreamNeutral }) {
  const featuresThisEvent = {};
  let snapshotView = null;
  for (const mod of activeS2Modules) {
    const upstreamFeatures = {};
    for (const upName of sortStringsUtf8(mod.featureDeps || [])) {
      if (Object.hasOwn(featuresThisEvent, upName)) {
        upstreamFeatures[upName] = structuredClone(featuresThisEvent[upName]);
      } else if (Object.hasOwn(upstreamNeutral, upName)) {
        upstreamFeatures[upName] = structuredClone(upstreamNeutral[upName]);
      } else {
        upstreamFeatures[upName] = {};
      }
    }
    if (snapshotView === null) {
      snapshotView = deepCloneFrozen(store.getCanonicalSnapshot());
    }
    const result = mod.s2Derive({
      event: deepCloneFrozen(e),
      params: structuredClone(paramsByModule[mod.name] || {}),
      upstreamFeatures,
      storeSnapshotView: snapshotView
    });
    if (!isPlainObject(result) || !isPlainObject(result.features) || !Array.isArray(result.proposals)) {
      throw new ContractValidationError(`module ${mod.name} s2Derive must return { features: plainObject, proposals: array }`);
    }
    assertFiniteNumbers(result.features, `${mod.name}.features`);
    featuresThisEvent[mod.name] = structuredClone(result.features);
    store.moduleFeatures.push({
      moduleName: mod.name,
      eventSeq: e.seq,
      features: structuredClone(result.features)
    });

    for (const proposal of result.proposals) {
      if (!isPlainObject(proposal)) continue;
      if (proposal.derivedBy !== undefined && proposal.derivedBy !== mod.name) continue;
      store.tryAddTag({ ...proposal, derivedBy: mod.name });
    }
  }
  return featuresThisEvent;
}

/**
 * Shared module planning (docs/09 3.1 steps 3 & 5.c setup): prefix exclusion,
 * deterministic Kahn topological order and upstream neutral defaults. Used by
 * both rebuildDerived and online MemoryRuntime so online/replay S2 order matches.
 */
export function planReplayModules(modules = [], excludeDerivedBy = []) {
  if (!Array.isArray(excludeDerivedBy)) {
    throw new ContractValidationError('excludeDerivedBy must be an array of prefix strings');
  }
  const candidateByName = validateModulesInput(modules);
  const retained = modules.filter((mod) => !matchesDerivedPrefix(mod.name, excludeDerivedBy));
  const retainedNames = new Set(retained.map((m) => m.name));
  const depsOf = (mod) => sortStringsUtf8([...(mod.featureDeps || []), ...(mod.trainedAgainstSnapshotDeps || [])]);
  const orderedModules = topologicalOrderR(retained, depsOf);

  const initialParamsByModule = {};
  for (const mod of retained) {
    initialParamsByModule[mod.name] = structuredClone(mod.initialParams || {});
  }

  const upstreamNeutral = {};
  for (const mod of retained) {
    for (const depName of depsOf(mod)) {
      if (retainedNames.has(depName) || Object.hasOwn(upstreamNeutral, depName)) continue;
      const candidateMod = candidateByName.get(depName);
      upstreamNeutral[depName] = candidateMod && candidateMod.neutralDefaults !== undefined
        ? structuredClone(candidateMod.neutralDefaults)
        : {};
    }
  }

  return {
    candidateByName,
    orderedModules,
    activeS2Modules: orderedModules.filter((m) => typeof m.s2Derive === 'function'),
    initialParamsByModule,
    upstreamNeutral
  };
}

/**
 * Unified deterministic rebuildDerived following docs/09 section 3.1 and CON-14.
 *
 * Module descriptor:
 *   { name, featureDeps?, trainedAgainstSnapshotDeps?, neutralDefaults?, initialParams?, s2Derive? }
 * s2Derive input context:
 *   { event (frozen clone), params (deep clone of effective params),
 *     upstreamFeatures: { [upstreamName]: featuresObject } (neutral default used when
 *     upstream module is absent/excluded), storeSnapshotView (frozen read-only snapshot) }
 * s2Derive return protocol:
 *   { features: plainObject, proposals: derived_tagProposal[] }
 * Minimal S2 tag arbitration (M0.1.2 scope only): rejects SYSTEM_REDLINE keys/values,
 * persistent activation modifications, missing idempotencyKey, or derivedBy mismatch.
 * Invalid proposals are dropped without throwing. S3 rerank, S4 slot compilation and
 * S5/S6 hooks are never scheduled inside rebuildDerived.
 */
export function rebuildDerived({
  logPath,
  journalPath,
  excludeDerivedBy = [],
  modules = [],
  derivedConfig = {},
  goalTracker = null
}) {
  if (!Array.isArray(excludeDerivedBy)) {
    throw new ContractValidationError('excludeDerivedBy must be an array of prefix strings');
  }
  const backboneConfig = normalizeBackboneDerivedConfig(derivedConfig);
  if (goalTracker !== null && (typeof goalTracker.reset !== 'function' || typeof goalTracker.applyEvent !== 'function')) {
    throw new ContractValidationError('goalTracker, when provided, must implement reset() and applyEvent()');
  }
  // Step 1: read-only open and full integrity verification of L; load J (missing/empty -> []).
  const events = readVerifiedEvents(logPath);
  const rawJournal = readProposalJournalRecords(journalPath);

  // Step 2: fresh derived store, goal tracker and per-replay parameter state (never mutating caller descriptors).
  const store = createDerivedStore();
  if (goalTracker) goalTracker.reset();
  const candidateByName = validateModulesInput(modules);

  // Step 3: exclude modules by prefix segment rule, DAG topological sort, neutral defaults.
  const plan = planReplayModules(modules, excludeDerivedBy);
  const { activeS2Modules, upstreamNeutral } = plan;
  const paramsByModule = structuredClone(plan.initialParamsByModule);

  // Step 4: filter Journal records, defensive re-check, pre-sort by (appliedAfterLedgerSeq, journalSeq).
  const journalList = [];
  for (const record of rawJournal) {
    if (matchesDerivedPrefix(record.derivedBy, excludeDerivedBy)) continue;
    if (record.kind !== 'PARAM_SNAPSHOT' && record.kind !== 'EXTERNAL_NONDET') {
      throw new ContractValidationError(`unsupported proposal journal kind in replay: ${record.kind}`);
    }
    if (!Number.isSafeInteger(record.appliedAfterLedgerSeq) || record.appliedAfterLedgerSeq < 0 ||
        !Number.isSafeInteger(record.journalSeq) || record.journalSeq < 1) {
      throw new ContractValidationError('journal record requires valid appliedAfterLedgerSeq >= 0 and journalSeq >= 1');
    }
    journalList.push(record);
  }
  journalList.sort((a, b) => (a.appliedAfterLedgerSeq - b.appliedAfterLedgerSeq) || (a.journalSeq - b.journalSeq));

  // Step 5: physical ledger order forward pass.
  let journalIdx = 0;
  let journalAppliedCount = 0;

  const applyOneJournalRecord = (record) => {
    if (record.kind === 'PARAM_SNAPSHOT') {
      const p = record.payload;
      const hasModuleName = p.moduleName === undefined || (typeof p.moduleName === 'string' && p.moduleName.length > 0);
      if (hasModuleName && isPlainObject(p.params)) {
        const targetModule = p.moduleName !== undefined ? p.moduleName : record.derivedBy;
        paramsByModule[targetModule] = { ...(paramsByModule[targetModule] || {}), ...structuredClone(p.params) };
        journalAppliedCount += 1;
      }
    } else if (record.kind === 'EXTERNAL_NONDET') {
      // Only derived_tag shaped EXTERNAL_NONDET payloads are admitted into derived tags;
      // any other EXTERNAL_NONDET payload shape is ignored (deterministic, never throws).
      if (isPlainObject(record.payload) && record.payload.type === 'derived_tag') {
        const accepted = store.tryAddTag({ ...record.payload, derivedBy: record.derivedBy });
        if (accepted) journalAppliedCount += 1;
      }
    }
  };

  for (const e of events) {
    // 5.a Apply due J records strictly satisfying appliedAfterLedgerSeq < e.seq (R-01 anchor boundary).
    while (journalIdx < journalList.length && journalList[journalIdx].appliedAfterLedgerSeq < e.seq) {
      const record = journalList[journalIdx];
      journalIdx += 1;
      applyOneJournalRecord(record);
    }

    // 5.b Backbone deterministic derived operators + goal-tracker (timestamps from e.recorded_sim_time only).
    applyBackboneDerivedEvent(store, e, backboneConfig);
    if (goalTracker) goalTracker.applyEvent(e);

    // 5.c Topological forward execution of retained S2 operators (no S3/S4/S5/S6 scheduling).
    runS2ModulesForEvent({ store, e, activeS2Modules, paramsByModule, upstreamNeutral });
    // 5.d Never call S3 rerank, S4 workspace framing, LLM/network I/O or wall clock here.
  }

  // Apply records committed at the exact end-of-ledger boundary (appliedAfterLedgerSeq === lastSeq)
  // which online runtime already applies immediately between turns. Future-dated records (> lastSeq) stay pending.
  const lastLedgerSeq = events.length > 0 ? events[events.length - 1].seq : 0;
  while (journalIdx < journalList.length && journalList[journalIdx].appliedAfterLedgerSeq <= lastLedgerSeq) {
    const record = journalList[journalIdx];
    journalIdx += 1;
    applyOneJournalRecord(record);
  }

  // Step 6: finite check + canonical serialization SHA-256.
  const hash = store.computeStateHash();
  return {
    store,
    hash,
    eventsProcessed: events.length,
    journalAppliedCount,
    paramsByModule,
    ...(goalTracker ? { goalTracker } : {})
  };
}
