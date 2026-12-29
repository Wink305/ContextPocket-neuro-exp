import { ContractValidationError, DependencyCycleError } from './errors.js';
import { assertFiniteNumbers, deepCloneFrozen, sha256Hex, sortStringsUtf8, stableStringify, utf8Compare } from './schema/canonical.js';
import { PROPOSAL_KINDS } from './schema/journal.js';
import { planReplayModules } from './store/derived-store.js';

export const SLOT_IDS = Object.freeze({
  S1: 'S1_pre_ingest',
  S2: 'S2_post_ingest_derive',
  S3: 'S3_recall_rerank',
  S4: 'S4_workspace_slot',
  S5: 'S5_post_action_feedback',
  S6: 'S6_sleep_batch'
});

export const SCHEDULED_SLOTS_01 = Object.freeze([
  SLOT_IDS.S2,
  SLOT_IDS.S3,
  SLOT_IDS.S4
]);

export const EMPTY_HOOK_SLOTS_01 = Object.freeze([
  SLOT_IDS.S1,
  SLOT_IDS.S5,
  SLOT_IDS.S6
]);

export const ALL_SLOTS_01 = Object.freeze([
  SLOT_IDS.S1,
  SLOT_IDS.S2,
  SLOT_IDS.S3,
  SLOT_IDS.S4,
  SLOT_IDS.S5,
  SLOT_IDS.S6
]);

export const COST_CLASSES = Object.freeze(['ZERO_LLM', 'LOCAL_COMPUTE', 'LLM_OFFLINE', 'LLM_INLINE_BOUNDED']);
// Online S2/S3/S4 in 0.1 never run inline LLM calls: LLM_INLINE_BOUNDED has 0
// entries in RFC-11 candidate library, and LLM_OFFLINE is S6-only (unscheduled).
export const ONLINE_MODULE_COST_CLASSES = Object.freeze(['ZERO_LLM', 'LOCAL_COMPUTE']);

const MODULE_DESCRIPTOR_KEYS = new Set([
  'name', 'version', 'costClass', 'slots', 'featureDeps', 'trainedAgainstSnapshotDeps',
  'neutralDefaults', 'initialParams', 's2Derive', 's3Rerank', 's4Slot', 'enabled'
]);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertStringArray(value, label) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new ContractValidationError(`${label} must be an array of strings`);
  value.forEach((v, i) => {
    if (typeof v !== 'string' || v.trim().length === 0) {
      throw new ContractValidationError(`${label}[${i}] must be a non-empty string`);
    }
  });
  return sortStringsUtf8(value);
}

function assertPlainMap(value, label) {
  if (value === undefined) return {};
  if (!isPlainObject(value)) throw new ContractValidationError(`${label} must be a plain object`);
  assertFiniteNumbers(value, label);
  return structuredClone(value);
}

/**
 * CON-03 idempotency key: composed ONLY of module name, module version, slot,
 * triggering event ID and target key. Never includes clock readings or
 * wall-clock processing timestamps.
 */
export function buildIdempotencyKey({ moduleName, moduleVersion = '1.0.0', slot, triggerEventId = null, targetKey = '' } = {}) {
  if (typeof moduleName !== 'string' || moduleName.length === 0) {
    throw new ContractValidationError('moduleName is required for idempotencyKey');
  }
  if (typeof moduleVersion !== 'string' || moduleVersion.length === 0) {
    throw new ContractValidationError('moduleVersion is required for idempotencyKey');
  }
  if (typeof slot !== 'string' || slot.length === 0) {
    throw new ContractValidationError('slot is required for idempotencyKey');
  }
  const canonical = {
    moduleName,
    moduleVersion,
    slot,
    triggerEventId: triggerEventId === undefined ? null : triggerEventId,
    targetKey: typeof targetKey === 'string' ? targetKey : stableStringify(targetKey)
  };
  return sha256Hex(stableStringify(canonical));
}

/**
 * Runtime-level minimal ProposalArbiter for RFC-11 / docs/09 3.4 / CON-14:
 * - Schedules S2 / S3 / S4 only; S1 / S5 / S6 never receive queues.
 * - S2 arbitration reuses runS2ModulesForEvent + DerivedStore.tryAddTag (identical
 *   to rebuildDerived so online/replay hashes match).
 * - S3 and S4 proposals are routed into the single canonical arbitration points
 *   in recall.js (arbitrateS3Proposals) and compiler.js (arbitrateS4Proposals +
 *   10% custom-slot budget cap). Instant S3/S4 proposals are NEVER journaled.
 * - Journal persists ONLY PARAM_SNAPSHOT and EXTERNAL_NONDET with
 *   appliedAfterLedgerSeq taken from the runtime's last processed ledger seq.
 */
export class ProposalArbiter {
  constructor({ journal = null, getAppliedLedgerSeq = null, onJournalRecord = null } = {}) {
    if (journal !== null && typeof journal.append !== 'function') {
      throw new ContractValidationError('journal must implement append()');
    }
    if (getAppliedLedgerSeq !== null && typeof getAppliedLedgerSeq !== 'function') {
      throw new ContractValidationError('getAppliedLedgerSeq must be a function');
    }
    if (onJournalRecord !== null && typeof onJournalRecord !== 'function') {
      throw new ContractValidationError('onJournalRecord must be a function');
    }
    this.journal = journal;
    this.getAppliedLedgerSeq = getAppliedLedgerSeq;
    this.onJournalRecord = onJournalRecord;
    this.modules = new Map();
    this.seenIdempotencyKeys = new Set();
    this.telemetry = {
      registeredModuleCount: 0,
      onlineEnabledModuleCount: 0,
      costClassCounts: { ZERO_LLM: 0, LOCAL_COMPUTE: 0, LLM_OFFLINE: 0, LLM_INLINE_BOUNDED: 0 },
      arbiterPolicyRejectCount: 0,
      s2ModuleInvocations: 0,
      s3ModuleInvocations: 0,
      s4ModuleInvocations: 0,
      journalAppendCount: 0,
      journalDuplicateSkippedCount: 0,
      journalKindRejectedCount: 0,
      emptyHookScheduleAttempts: 0,
      s2SlotQueryCount: 0,
      s3SlotQueryCount: 0
    };
  }

  _assertDagAcyclic(candidateDescriptors) {
    const allNames = new Set(candidateDescriptors.map((m) => m.name));
    const depsOf = new Map();
    for (const mod of candidateDescriptors) {
      const deps = sortStringsUtf8([...(mod.featureDeps || []), ...(mod.trainedAgainstSnapshotDeps || [])])
        .filter((d) => allNames.has(d));
      depsOf.set(mod.name, deps);
    }
    // Kahn topological sort over all declared feature/snapshot dependencies.
    const indeg = new Map();
    for (const name of allNames) indeg.set(name, depsOf.get(name).length);
    const dependents = new Map();
    for (const [name, deps] of depsOf.entries()) {
      for (const d of deps) {
        if (!dependents.has(d)) dependents.set(d, []);
        dependents.get(d).push(name);
      }
    }
    const queue = [...allNames].filter((n) => indeg.get(n) === 0).sort(utf8Compare);
    let visitedCount = 0;
    while (queue.length > 0) {
      const cur = queue.shift();
      visitedCount += 1;
      for (const nxt of dependents.get(cur) || []) {
        indeg.set(nxt, indeg.get(nxt) - 1);
        if (indeg.get(nxt) === 0) {
          queue.push(nxt);
          queue.sort(utf8Compare);
        }
      }
    }
    if (visitedCount !== allNames.size) {
      throw new DependencyCycleError('module dependency cycle detected across featureDeps/trainedAgainstSnapshotDeps');
    }
  }

  registerModule(descriptor) {
    if (!isPlainObject(descriptor)) throw new ContractValidationError('module descriptor must be a plain object');
    for (const key of Object.keys(descriptor)) {
      if (!MODULE_DESCRIPTOR_KEYS.has(key)) {
        throw new ContractValidationError(`unknown module descriptor field '${key}'`);
      }
    }
    const name = descriptor.name;
    if (typeof name !== 'string' || !/^[A-Za-z0-9_.:/-]+$/.test(name) || name.length === 0) {
      throw new ContractValidationError('module name must be a non-empty identifier string');
    }
    if (this.modules.has(name)) {
      throw new ContractValidationError(`module already registered: ${name}`);
    }
    const version = descriptor.version === undefined ? '1.0.0' : descriptor.version;
    if (typeof version !== 'string' || version.length === 0) {
      throw new ContractValidationError('module version must be a non-empty string');
    }
    const costClass = descriptor.costClass === undefined ? 'ZERO_LLM' : descriptor.costClass;
    if (!COST_CLASSES.includes(costClass)) {
      throw new ContractValidationError(`costClass must be one of ${COST_CLASSES.join(', ')}`);
    }
    if (costClass === 'LLM_INLINE_BOUNDED') {
      this.telemetry.arbiterPolicyRejectCount += 1;
      throw new ContractValidationError('LLM_INLINE_BOUNDED modules are forbidden in 0.1 (RFC-11 candidate count is 0)');
    }

    const s2Derive = descriptor.s2Derive;
    const s3Rerank = descriptor.s3Rerank;
    const s4Slot = descriptor.s4Slot;
    for (const [label, fn] of [['s2Derive', s2Derive], ['s3Rerank', s3Rerank], ['s4Slot', s4Slot]]) {
      if (fn !== undefined && typeof fn !== 'function') {
        throw new ContractValidationError(`${name}.${label} must be a function when provided`);
      }
    }

    let slots;
    if (descriptor.slots === undefined) {
      slots = [];
      if (s2Derive) slots.push(SLOT_IDS.S2);
      if (s3Rerank) slots.push(SLOT_IDS.S3);
      if (s4Slot) slots.push(SLOT_IDS.S4);
    } else {
      slots = assertStringArray(descriptor.slots, `${name}.slots`);
    }

    for (const slot of slots) {
      if (!ALL_SLOTS_01.includes(slot)) {
        throw new ContractValidationError(`${name}: unknown slot '${slot}'`);
      }
      if (EMPTY_HOOK_SLOTS_01.includes(slot)) {
        this.telemetry.emptyHookScheduleAttempts += 1;
        this.telemetry.arbiterPolicyRejectCount += 1;
        throw new ContractValidationError(`${slot} is an unscheduled empty hook in 0.1 (RFC-11): modules cannot register S1/S5/S6 queues`);
      }
    }
    if (slots.length === 0) {
      throw new ContractValidationError(`${name}: at least one scheduled slot (S2/S3/S4) is required`);
    }
    if (costClass === 'LLM_OFFLINE') {
      this.telemetry.arbiterPolicyRejectCount += 1;
      throw new ContractValidationError(`module ${name} has costClass LLM_OFFLINE which is only allowed in S6_sleep_batch (unscheduled in 0.1)`);
    }
    if (slots.includes(SLOT_IDS.S2) && typeof s2Derive !== 'function') {
      throw new ContractValidationError(`${name} declares S2_post_ingest_derive but lacks s2Derive function`);
    }
    if (slots.includes(SLOT_IDS.S3) && typeof s3Rerank !== 'function') {
      throw new ContractValidationError(`${name} declares S3_recall_rerank but lacks s3Rerank function`);
    }
    if (slots.includes(SLOT_IDS.S4) && typeof s4Slot !== 'function') {
      throw new ContractValidationError(`${name} declares S4_workspace_slot but lacks s4Slot function`);
    }

    const featureDeps = assertStringArray(descriptor.featureDeps, `${name}.featureDeps`);
    const trainedAgainstSnapshotDeps = assertStringArray(descriptor.trainedAgainstSnapshotDeps, `${name}.trainedAgainstSnapshotDeps`);
    if (featureDeps.includes(name) || trainedAgainstSnapshotDeps.includes(name)) {
      throw new DependencyCycleError(`module ${name} cannot depend on itself`);
    }
    const neutralDefaults = assertPlainMap(descriptor.neutralDefaults, `${name}.neutralDefaults`);
    const initialParams = assertPlainMap(descriptor.initialParams, `${name}.initialParams`);
    const enabled = descriptor.enabled === undefined ? true : descriptor.enabled;
    if (typeof enabled !== 'boolean') throw new ContractValidationError(`${name}.enabled must be a boolean`);

    const nextDescriptorForDag = [...this.modules.values(), { name, featureDeps, trainedAgainstSnapshotDeps }];
    this._assertDagAcyclic(nextDescriptorForDag);

    const record = {
      name,
      version,
      costClass,
      slots,
      featureDeps,
      trainedAgainstSnapshotDeps,
      neutralDefaults,
      initialParams,
      s2Derive: s2Derive || null,
      s3Rerank: s3Rerank || null,
      s4Slot: s4Slot || null,
      enabled,
      params: structuredClone(initialParams)
    };
    this.modules.set(name, record);
    this._refreshTelemetryCounts();
    return deepCloneFrozen({ name, version, costClass, slots: [...slots], enabled });
  }

  _refreshTelemetryCounts() {
    const list = [...this.modules.values()];
    const counts = { ZERO_LLM: 0, LOCAL_COMPUTE: 0, LLM_OFFLINE: 0, LLM_INLINE_BOUNDED: 0 };
    for (const m of list) counts[m.costClass] += 1;
    this.telemetry.registeredModuleCount = list.length;
    this.telemetry.onlineEnabledModuleCount = list.filter((m) => m.enabled).length;
    this.telemetry.costClassCounts = counts;
  }

  getModule(name) {
    const m = this.modules.get(name);
    return m ? deepCloneFrozen({ ...m, params: m.params }) : null;
  }

  listModules() {
    return [...this.modules.keys()]
      .sort(utf8Compare)
      .map((k) => this.getModule(k));
  }

  /**
   * Enable/disable query-time-only modules (S3/S4 without S2). Modules with an S2
   * persistent derived operator must NOT be silently toggled without a deterministic
   * rebuild — use excludeModule + rebuildDerived (CON-14 hard uninstall) instead.
   */
  setModuleEnabled(name, enabled) {
    const mod = this.modules.get(name);
    if (!mod) throw new ContractValidationError(`unknown module: ${name}`);
    if (typeof enabled !== 'boolean') throw new ContractValidationError('enabled must be a boolean');
    if (mod.slots.includes(SLOT_IDS.S2)) {
      throw new ContractValidationError(`module ${name} owns S2 persistent operators; use MemoryRuntime.uninstallModule()/hard uninstall + rebuildDerived instead of toggling enabled`);
    }
    mod.enabled = enabled;
    this._refreshTelemetryCounts();
    return this.getModule(name);
  }

  /**
   * Convert to the descriptor shape expected by rebuildDerived and runS2ModulesForEvent.
   */
  getReplayModules() {
    return [...this.modules.values()]
      .map((m) => ({
        name: m.name,
        featureDeps: [...m.featureDeps],
        trainedAgainstSnapshotDeps: [...m.trainedAgainstSnapshotDeps],
        neutralDefaults: structuredClone(m.neutralDefaults),
        initialParams: structuredClone(m.initialParams),
        ...(typeof m.s2Derive === 'function' ? { s2Derive: m.s2Derive } : {})
      }))
      .sort((a, b) => utf8Compare(a.name, b.name));
  }

  getModulePlan(excludeDerivedBy = []) {
    const plan = planReplayModules(this.getReplayModules(), excludeDerivedBy);
    return { ...plan, paramsByModule: structuredClone(plan.initialParamsByModule) };
  }

  /**
   * Update in-memory parameter view from replay output (used after rebuildDerived).
   */
  syncParamsFromReplay(paramsByModule) {
    if (!isPlainObject(paramsByModule)) throw new ContractValidationError('paramsByModule must be a plain object');
    for (const mod of this.modules.values()) {
      if (Object.hasOwn(paramsByModule, mod.name)) {
        mod.params = { ...mod.initialParams, ...structuredClone(paramsByModule[mod.name]) };
      } else {
        mod.params = structuredClone(mod.initialParams);
      }
    }
  }

  /**
   * Journal write gate (RFC-11 / CON-14): ONLY PARAM_SNAPSHOT and EXTERNAL_NONDET.
   * Instant S3 rerank_score_delta / S4 layout proposals are rejected and counted.
   */
  submitJournalProposal({ derivedBy, kind, payload, triggerEventId = null, targetKey = null, idempotencyKey = undefined } = {}) {
    if (typeof derivedBy !== 'string' || derivedBy.trim().length === 0) {
      throw new ContractValidationError('derivedBy must be a non-empty string');
    }
    if (!PROPOSAL_KINDS.includes(kind)) {
      this.telemetry.journalKindRejectedCount += 1;
      this.telemetry.arbiterPolicyRejectCount += 1;
      throw new ContractValidationError(`Proposal Journal accepts only ${PROPOSAL_KINDS.join(' and ')}; kind '${String(kind)}' (e.g. instant S3/S4 proposals) is forbidden`);
    }
    if (kind === 'PARAM_SNAPSHOT' && (!isPlainObject(payload) || !isPlainObject(payload.params))) {
      this.telemetry.arbiterPolicyRejectCount += 1;
      throw new ContractValidationError("PARAM_SNAPSHOT payload must be a plain object containing a 'params' object");
    }

    const mod = this.modules.get(derivedBy);
    const version = mod ? mod.version : '1.0.0';
    const ik = idempotencyKey !== undefined
      ? idempotencyKey
      : buildIdempotencyKey({
          moduleName: derivedBy,
          moduleVersion: version,
          slot: kind,
          triggerEventId,
          targetKey: targetKey === null ? stableStringify(payload) : targetKey
        });
    if (typeof ik !== 'string' || ik.length === 0) {
      throw new ContractValidationError('idempotencyKey must be a non-empty string');
    }

    if (this.seenIdempotencyKeys.has(ik)) {
      this.telemetry.journalDuplicateSkippedCount += 1;
      return deepCloneFrozen({ appended: false, duplicate: true, idempotencyKey: ik });
    }
    if (!this.journal) {
      throw new ContractValidationError('ProposalArbiter has no ProposalJournal bound; cannot persist journal proposal');
    }

    const anchorSeq = this.getAppliedLedgerSeq ? this.getAppliedLedgerSeq() : 0;
    const record = this.journal.append({
      derivedBy,
      kind,
      payload: structuredClone(payload),
      appliedAfterLedgerSeq: anchorSeq
    });
    this.seenIdempotencyKeys.add(ik);
    this.telemetry.journalAppendCount += 1;
    if (this.onJournalRecord) this.onJournalRecord(record);
    return deepCloneFrozen({ appended: true, duplicate: false, idempotencyKey: ik, record });
  }

  /**
   * Seed seen idempotency keys from an existing journal file on open (restart-safe).
   */
  hydrateIdempotencyKeysFromJournal(records = []) {
    if (!Array.isArray(records)) throw new ContractValidationError('records must be an array');
    for (const r of records) {
      if (!isPlainObject(r) || typeof r.derivedBy !== 'string' || !isPlainObject(r.payload)) continue;
      const mod = this.modules.get(r.derivedBy);
      const ik = buildIdempotencyKey({
        moduleName: r.derivedBy,
        moduleVersion: mod ? mod.version : '1.0.0',
        slot: r.kind,
        triggerEventId: null,
        targetKey: stableStringify(r.payload)
      });
      this.seenIdempotencyKeys.add(ik);
    }
  }

  /**
   * Build S3 reranker descriptors accepted by recall({ s3Rerankers }). Sorted by
   * UTF-8 module name for deterministic float delta summation. S3 results stay
   * query-time in memory and never touch Journal or persistent activation.
   */
  buildS3Rerankers() {
    this.telemetry.s3SlotQueryCount += 1;
    return [...this.modules.values()]
      .filter((m) => m.enabled && m.slots.includes(SLOT_IDS.S3))
      .sort((a, b) => utf8Compare(a.name, b.name))
      .map((mod) => ({
        name: mod.name,
        rerank: (snapshot) => {
          this.telemetry.s3ModuleInvocations += 1;
          return mod.s3Rerank(snapshot, { params: structuredClone(mod.params), moduleName: mod.name });
        }
      }));
  }

  /**
   * Build S4 provider descriptors accepted by compiler({ s4SlotProviders }).
   */
  buildS4SlotProviders() {
    return [...this.modules.values()]
      .filter((m) => m.enabled && m.slots.includes(SLOT_IDS.S4))
      .sort((a, b) => utf8Compare(a.name, b.name))
      .map((mod) => ({
        name: mod.name,
        propose: (snapshot) => {
          this.telemetry.s4ModuleInvocations += 1;
          return mod.s4Slot(snapshot, { params: structuredClone(mod.params), moduleName: mod.name });
        }
      }));
  }

  getTelemetry() {
    this._refreshTelemetryCounts();
    return deepCloneFrozen(this.telemetry);
  }
}

export function createProposalArbiter(options = {}) {
  return new ProposalArbiter(options);
}
