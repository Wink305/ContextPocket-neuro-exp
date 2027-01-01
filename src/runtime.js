import fs from 'node:fs';
import path from 'node:path';
import { ContractValidationError } from './errors.js';
import { createClock } from './clock.js';
import { deepCloneFrozen, sha256Hex, sortStringsUtf8, stableStringify, utf8Compare } from './schema/canonical.js';
import { SIGNAL_SOURCES, TRUST_TIERS, EVENT_KINDS, EVENT_EXTENSION_FIELDS } from './schema/event.js';
import { matchesDerivedPrefix } from './schema/journal.js';
import { createPrivacyGate } from './security/privacy-gate.js';
import { EventLog } from './store/event-log.js';
import { ProposalJournal } from './store/proposal-journal.js';
import {
  createDerivedStore,
  rebuildDerived as rebuildDerivedCore,
  applyBackboneDerivedEvent,
  runS2ModulesForEvent,
  normalizeBackboneDerivedConfig
} from './store/derived-store.js';
import { GoalTracker, createGoalTracker, GOAL_SPARSE_KEY } from './router/goal-tracker.js';
import { EffortRouter, createBudgetProfile, DEFAULT_AUTO_RULE_SET } from './router/effort-router.js';
import { recall as recallCore, createRecall, extractSparseKeysFromText } from './retrieve/recall.js';
import { compile as compileCore } from './workspace/compiler.js';
import { ProposalArbiter } from './proposal-arbiter.js';
import { TextLlmAdapter } from './adapters/consumer-adapter.js';
import { applyOnlineWriteSideToRecall } from './experimental/online-write-side.js';

export const DEFAULT_FALLBACK_START_ISO = '2026-01-01T00:00:00.000Z';

const PUSH_TURN_KEYS = new Set([
  'text', 'content', 'user_input', 'kind', 'projectId', 'project_id', 'context_env',
  'branchId', 'branch_id', 'perspectiveId', 'perspective_id', 'signal_source',
  'trustTier', 'cognitive_mode', 'oracle_cognitive_mode', 'encoding_gain', 'indicatesFailure',
  'sparseKeys', 'supersedesIds', 'provenance', 'derivedFrom', 'parentIds', 'toolCallId',
  'sourceTurn', 'anchor', 'occurred_sim_time', 'validFrom', 'simTime', 'failure',
  'env_tags', 'setGoal', 'redline', 'role', 'scope',
  ...EVENT_EXTENSION_FIELDS
]);

const TOOL_RESULT_KEYS = new Set([
  'projectId', 'project_id', 'context_env', 'branchId', 'branch_id', 'perspectiveId',
  'perspective_id', 'toolCallId', 'command', 'exitCode', 'exit_code', 'stdout', 'output',
  'stderr', 'testPassed', 'testRunnerName', 'indicatesFailure', 'referencedEventIds',
  'sparseKeys', 'errorSparseKeys', 'simTime', 'cognitive_mode', 'oracle_cognitive_mode', 'env_tags', 'scope'
]);

const REDLINE_PROJECTION_SCHEMA = 'pinned-redlines/v1';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ContractValidationError(`${label} must be a non-empty string`);
  }
  return value;
}

function assertKnownKeys(obj, allowed, label) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) throw new ContractValidationError(`unknown field '${key}' in ${label}`);
  }
}

function stringList(value, label) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ContractValidationError(`${label} must be an array of strings`);
  value.forEach((v, i) => assertNonEmptyString(v, `${label}[${i}]`));
  return sortStringsUtf8(value);
}

function normalizeIsoOrClock(simTime, clock) {
  if (simTime !== undefined && simTime !== null) {
    assertNonEmptyString(simTime, 'simTime');
    if (!Number.isFinite(Date.parse(simTime))) throw new ContractValidationError('simTime must be a valid ISO timestamp');
    return new Date(Date.parse(simTime)).toISOString();
  }
  return clock.nowIso();
}

/**
 * Iron rule 3: trust ceiling precedes encoding_gain and never upgrades from text.
 */
export function resolveRuntimeTrustTier({ kind, signal_source, requestedTrustTier }) {
  if (!SIGNAL_SOURCES.includes(signal_source)) {
    throw new ContractValidationError(`signal_source must be one of ${SIGNAL_SOURCES.join(', ')}`);
  }
  if (requestedTrustTier !== undefined && !TRUST_TIERS.includes(requestedTrustTier)) {
    throw new ContractValidationError(`invalid trustTier '${requestedTrustTier}'`);
  }
  if (kind === 'redline') {
    if (signal_source !== 'user_instruction') {
      throw new ContractValidationError("kind 'redline' requires signal_source 'user_instruction' (explicit user instruction only)");
    }
    return 'SYSTEM_REDLINE';
  }
  if (signal_source === 'external_text') return 'EXTERNAL_UNTRUSTED';
  if (signal_source === 'assistant_inference') {
    if (requestedTrustTier === 'SYSTEM_REDLINE' || requestedTrustTier === 'USER_VERIFIED') {
      throw new ContractValidationError('assistant_inference cannot self-declare USER_VERIFIED or SYSTEM_REDLINE');
    }
    return requestedTrustTier === 'EXTERNAL_UNTRUSTED' ? 'EXTERNAL_UNTRUSTED' : 'MODEL_INFERRED';
  }
  if (signal_source === 'tool_exit_code' || signal_source === 'test_runner') {
    return 'USER_VERIFIED';
  }
  // user_instruction
  if (requestedTrustTier === 'EXTERNAL_UNTRUSTED' || requestedTrustTier === 'MODEL_INFERRED') return requestedTrustTier;
  return 'USER_VERIFIED';
}

function normalizeCommandBase(command) {
  if (typeof command !== 'string' || command.trim().length === 0) return 'unknown_command';
  const trimmed = command.trim().split(/\s+/).slice(0, 4).join(' ');
  return trimmed.toLowerCase();
}

function canonicalGoalSnapshot(gt) {
  return {
    goals: gt.listGoals(),
    history: gt.history.map((h) => structuredClone(h))
  };
}

/**
 * Kernel MemoryRuntime facade (RFC-12 host-agnostic library; PLAN 8.2 createRuntime).
 * Connects PrivacyGate -> TrustTier -> EffortRouter -> EventLog -> DerivedStore /
 * GoalTracker / retro promoter -> ProposalArbiter S2 -> recall / compiler.
 * Never drops events from the audit ledger (Iron rule 2), never persists plugin
 * tags into ledger originals, and never rehydrates vault secrets into prompts.
 */
export class MemoryRuntime {
  constructor({
    rootDir,
    clock = null,
    budgetProfile = undefined,
    routerMode = 'auto',
    autoRuleSet = DEFAULT_AUTO_RULE_SET,
    fokEnabled = false,
    retroPromoterEnabled = true,
    retroPromoterOptions = {},
    openEffectPromoterEnabled = false,
    openEffectOptions = {},
    dirtyBitEnabled = true,
    structuralBridgeEnabled = false,
    encodingSpecificityEnabled = false,
    onlineWriteSideEnabled = false,
    reinforceOnSuccess = true,
    vectorProvider = null,
    consumerAdapter = null,
    countTokens = undefined,
    modules = [],
    defaultProjectId = null,
    excludeDerivedBy = []
  } = {}) {
    assertNonEmptyString(rootDir, 'rootDir');
    this.rootDir = path.resolve(rootDir);
    fs.mkdirSync(this.rootDir, { recursive: true });

    if (clock !== null && (typeof clock.nowIso !== 'function' || typeof clock.nowMs !== 'function')) {
      throw new ContractValidationError('clock must implement nowIso() and nowMs()');
    }
    this.clock = clock || createClock(DEFAULT_FALLBACK_START_ISO);

    this.baseBudgetOverrides = budgetProfile === undefined ? {} : structuredClone(budgetProfile);
    createBudgetProfile(this.baseBudgetOverrides); // validate early
    if (typeof fokEnabled !== 'boolean') {
      throw new ContractValidationError('fokEnabled must be a boolean');
    }
    this.fokEnabled = fokEnabled;
    for (const [label, value] of [
      ['structuralBridgeEnabled', structuralBridgeEnabled],
      ['encodingSpecificityEnabled', encodingSpecificityEnabled],
      ['onlineWriteSideEnabled', onlineWriteSideEnabled]
    ]) {
      if (typeof value !== 'boolean') throw new ContractValidationError(`${label} must be a boolean`);
    }
    this.structuralBridgeEnabled = structuralBridgeEnabled;
    this.encodingSpecificityEnabled = encodingSpecificityEnabled;
    this.onlineWriteSideEnabled = onlineWriteSideEnabled;
    if (typeof openEffectPromoterEnabled !== 'boolean') {
      throw new ContractValidationError('openEffectPromoterEnabled must be a boolean');
    }
    this.openEffectPromoterEnabled = openEffectPromoterEnabled;

    this.effortRouter = new EffortRouter({ routerMode, autoRuleSet });
    this.defaultProjectId = defaultProjectId;
    if (defaultProjectId !== null) assertNonEmptyString(defaultProjectId, 'defaultProjectId');

    this.currentProjectId = defaultProjectId;
    this.currentBranchId = 'main';
    this.currentPerspectiveId = 'global';

    if (vectorProvider !== null && (typeof vectorProvider !== 'object' || typeof vectorProvider.search !== 'function')) {
      throw new ContractValidationError('vectorProvider must be null or implement async search()');
    }
    this.vectorProvider = vectorProvider;
    if (countTokens !== undefined && typeof countTokens !== 'function') {
      throw new ContractValidationError('countTokens must be a function when provided');
    }
    this.countTokens = countTokens;

    this.logPath = path.join(this.rootDir, 'events.jsonl');
    this.journalPath = path.join(this.rootDir, 'proposal-journal.jsonl');
    this.redlinePath = path.join(this.rootDir, 'pinned-redlines.json');
    this.vaultPath = path.join(this.rootDir, 'private', 'privacy-vault.json');

    this.privacyGate = createPrivacyGate({ vaultPath: this.vaultPath });
    this.eventLog = new EventLog({ filePath: this.logPath });
    this.journal = new ProposalJournal({ filePath: this.journalPath });
    this.store = createDerivedStore();
    this.goalTracker = new GoalTracker({ clock: this.clock, defaultProjectId });
    this.paramsByModule = {};
    this.appliedJournalSeqs = new Set();
    this.uninstalledPrefixes = new Set(stringList(excludeDerivedBy, 'excludeDerivedBy'));
    this._modulePlanCache = null;
    this.closed = false;

    this.derivedConfig = normalizeBackboneDerivedConfig({
      dirtyBitEnabled,
      retroPromoterEnabled,
      retroPromoterOptions,
      reinforceOnSuccess,
      openEffectPromoterEnabled,
      openEffectOptions
    });

    this.consumerAdapter = consumerAdapter || new TextLlmAdapter({ runtime: this });
    if (this.consumerAdapter && (this.consumerAdapter.runtime === null || this.consumerAdapter.runtime === undefined)) {
      this.consumerAdapter.runtime = this;
    }

    this.arbiter = new ProposalArbiter({
      journal: this.journal,
      getAppliedLedgerSeq: () => this.store.lastSeq,
      onJournalRecord: (record) => this._applyJournalRecordLive(record)
    });

    for (const mod of modules) this.arbiter.registerModule(mod);

    // Recover derived state from existing on-disk ledger + journal (cross-session resume).
    this.rebuildDerived({ apply: true });
    this.arbiter.hydrateIdempotencyKeysFromJournal(this.journal.readAll());
    this._writeRedlineProjection();
  }

  _assertOpen() {
    if (this.closed) throw new Error('MemoryRuntime is closed');
  }

  getUninstalledPrefixes() {
    return sortStringsUtf8([...this.uninstalledPrefixes]);
  }

  _getModulePlan() {
    if (!this._modulePlanCache) {
      this._modulePlanCache = this.arbiter.getModulePlan(this.getUninstalledPrefixes());
    }
    return this._modulePlanCache;
  }

  _invalidateModulePlan() {
    this._modulePlanCache = null;
  }

  _resolveContextScope(input, label) {
    const scopeObj = isPlainObject(input.scope) ? input.scope : {};
    const projectId = input.projectId ?? input.project_id ?? scopeObj.project_id ?? input.context_env ?? this.currentProjectId;
    const branchId = input.branchId ?? input.branch_id ?? scopeObj.branch_id ?? this.currentBranchId ?? 'main';
    const perspectiveId = input.perspectiveId ?? input.perspective_id ?? scopeObj.perspective_id ?? this.currentPerspectiveId ?? 'global';
    assertNonEmptyString(projectId, `${label} projectId (hard isolation requires explicit projectId or defaultProjectId)`);
    assertNonEmptyString(branchId, `${label} branchId`);
    assertNonEmptyString(perspectiveId, `${label} perspectiveId`);
    return { projectId, branchId, perspectiveId };
  }

  _applyOneJournalRecordLive(record) {
    if (record.kind === 'PARAM_SNAPSHOT') {
      const p = record.payload;
      const hasModuleName = p.moduleName === undefined || (typeof p.moduleName === 'string' && p.moduleName.length > 0);
      if (hasModuleName && isPlainObject(p.params)) {
        const targetModule = p.moduleName !== undefined ? p.moduleName : record.derivedBy;
        this.paramsByModule[targetModule] = { ...(this.paramsByModule[targetModule] || {}), ...structuredClone(p.params) };
        const mod = this.arbiter.modules.get(targetModule);
        if (mod) mod.params = structuredClone(this.paramsByModule[targetModule]);
      }
    } else if (record.kind === 'EXTERNAL_NONDET') {
      if (isPlainObject(record.payload) && record.payload.type === 'derived_tag') {
        this.store.tryAddTag({ ...record.payload, derivedBy: record.derivedBy });
      }
    }
    this.appliedJournalSeqs.add(record.journalSeq);
  }

  _applyJournalRecordLive(record) {
    const excluded = matchesDerivedPrefix(record.derivedBy, this.getUninstalledPrefixes());
    if (excluded || this.appliedJournalSeqs.has(record.journalSeq)) return false;
    if (record.appliedAfterLedgerSeq <= this.store.lastSeq) {
      this._applyOneJournalRecordLive(record);
      return true;
    }
    return false;
  }

  _applyDueJournalBeforeSeq(nextSeq) {
    const pending = this.journal.readAll()
      .filter((r) =>
        !this.appliedJournalSeqs.has(r.journalSeq) &&
        r.appliedAfterLedgerSeq < nextSeq &&
        !matchesDerivedPrefix(r.derivedBy, this.getUninstalledPrefixes())
      )
      .sort((a, b) => (a.appliedAfterLedgerSeq - b.appliedAfterLedgerSeq) || (a.journalSeq - b.journalSeq));
    for (const record of pending) this._applyOneJournalRecordLive(record);
  }

  registerModule(descriptor) {
    this._assertOpen();
    const info = this.arbiter.registerModule(descriptor);
    this._invalidateModulePlan();
    this.paramsByModule[info.name] = structuredClone(this.arbiter.modules.get(info.name).initialParams);
    return info;
  }

  uninstallModule(name) {
    this._assertOpen();
    assertNonEmptyString(name, 'module name');
    if (!this.arbiter.modules.has(name)) {
      throw new ContractValidationError(`cannot uninstall unregistered module: ${name}`);
    }
    this.uninstalledPrefixes.add(name);
    this._invalidateModulePlan();
    const rebuilt = this.rebuildDerived({ apply: true });
    return { uninstalled: name, rebuildHash: rebuilt.hash, goalHash: rebuilt.goalHash };
  }

  _ingestDraft(draft) {
    this._assertOpen();
    const event = this.eventLog.append(draft);
    // docs/09 3.1 order per event seq: (a) due journal records -> (b) backbone + goal
    // -> (c) topological S2 modules. Matches rebuildDerived byte-for-byte.
    this._applyDueJournalBeforeSeq(event.seq);
    const backbone = applyBackboneDerivedEvent(this.store, event, this.derivedConfig);
    this.goalTracker.applyEvent(event);
    const plan = this._getModulePlan();
    runS2ModulesForEvent({
      store: this.store,
      e: event,
      activeS2Modules: plan.activeS2Modules,
      paramsByModule: this.paramsByModule,
      upstreamNeutral: plan.upstreamNeutral
    });
    this.arbiter.telemetry.s2ModuleInvocations += plan.activeS2Modules.length;
    if (event.kind === 'redline' || (event.supersedesIds && event.supersedesIds.length > 0)) {
      this._writeRedlineProjection();
    }
    return { event, retroSummary: backbone.retroSummary, openEffectSummary: backbone.openEffectSummary ?? null };
  }

  pushTurn(input = {}) {
    if (!isPlainObject(input)) throw new ContractValidationError('pushTurn input must be a plain object');
    assertKnownKeys(input, PUSH_TURN_KEYS, 'pushTurn input');

    const rawText = input.text ?? input.content ?? input.user_input;
    assertNonEmptyString(rawText, 'pushTurn text');

    let kind = input.kind || (input.redline === true ? 'redline' : 'claim');
    if (!EVENT_KINDS.includes(kind)) throw new ContractValidationError(`invalid kind '${kind}'`);
    const setGoal = input.setGoal === true;
    if (setGoal) kind = 'claim';

    const signal_source = input.signal_source || 'user_instruction';
    const trustTier = resolveRuntimeTrustTier({ kind, signal_source, requestedTrustTier: input.trustTier });

    const { projectId, branchId, perspectiveId } = this._resolveContextScope(input, 'pushTurn');
    this.currentProjectId = projectId;
    this.currentBranchId = branchId;
    this.currentPerspectiveId = perspectiveId;

    // PrivacyGate runs BEFORE ledger append: original secrets never touch JSONL ledger.
    const { cleanText, replacements } = this.privacyGate.redact(rawText);
    if (cleanText.trim().length === 0) {
      throw new ContractValidationError('pushTurn content became empty after redaction');
    }

    const routeInput = {
      text: cleanText,
      kind,
      signal_source,
      budgetProfile: this.baseBudgetOverrides,
      indicatesFailure: input.indicatesFailure === true
    };
    if (input.cognitive_mode !== undefined) routeInput.cognitive_mode = input.cognitive_mode;
    if (input.oracle_cognitive_mode !== undefined) routeInput.oracle_cognitive_mode = input.oracle_cognitive_mode;
    if (this.effortRouter.routerMode === 'oracle' && input.cognitive_mode === undefined && input.oracle_cognitive_mode === undefined) {
      routeInput.cognitive_mode = 'M1_ROUTINE';
    }
    if (input.encoding_gain !== undefined) routeInput.encoding_gain = input.encoding_gain;
    const route = this.effortRouter.route(routeInput);

    const sparseKeys = sortStringsUtf8([
      ...stringList(input.sparseKeys, 'sparseKeys'),
      ...extractSparseKeysFromText(cleanText),
      ...(setGoal ? [GOAL_SPARSE_KEY] : [])
    ]);
    const supersedesIds = stringList(input.supersedesIds, 'supersedesIds');

    const provIn = input.provenance === undefined ? {} : input.provenance;
    if (!isPlainObject(provIn)) throw new ContractValidationError('provenance must be a plain object');
    const provenance = {};
    const mergedSourceTurn = input.sourceTurn ?? provIn.sourceTurn;
    if (mergedSourceTurn !== undefined) provenance.sourceTurn = mergedSourceTurn;
    const mergedParentIds = input.parentIds !== undefined ? input.parentIds : provIn.parentIds;
    if (mergedParentIds !== undefined) provenance.parentIds = stringList(mergedParentIds, 'parentIds');
    const mergedDerivedFrom = input.derivedFrom !== undefined ? input.derivedFrom : provIn.derivedFrom;
    if (mergedDerivedFrom !== undefined) provenance.derivedFrom = stringList(mergedDerivedFrom, 'derivedFrom');
    const mergedToolCallId = input.toolCallId !== undefined ? input.toolCallId : provIn.toolCallId;
    if (mergedToolCallId !== undefined && mergedToolCallId !== null) provenance.toolCallId = mergedToolCallId;

    const scopeEnvTags = input.env_tags !== undefined
      ? stringList(input.env_tags, 'env_tags')
      : (typeof input.context_env === 'string' && input.context_env.length > 0 ? [input.context_env] : []);

    const draft = {
      kind,
      content: cleanText,
      branch_id: branchId,
      perspective_id: perspectiveId,
      scope: { project_id: projectId, env_tags: scopeEnvTags },
      trustTier,
      signal_source,
      cognitive_mode: route.cognitive_mode,
      encoding_gain: route.encoding_gain,
      recorded_sim_time: normalizeIsoOrClock(input.simTime, this.clock),
      sparseKeys,
      supersedesIds,
      provenance
    };
    if (input.occurred_sim_time !== undefined && input.occurred_sim_time !== null) draft.occurred_sim_time = input.occurred_sim_time;
    if (input.validFrom !== undefined && input.validFrom !== null) draft.validFrom = input.validFrom;
    if (input.anchor !== undefined) draft.anchor = input.anchor;
    for (const field of EVENT_EXTENSION_FIELDS) {
      if (input[field] !== undefined) draft[field] = input[field];
    }

    if (kind === 'failure_episode') {
      if (input.failure !== undefined) {
        draft.failure = structuredClone(input.failure);
      } else {
        throw new ContractValidationError('kind failure_episode requires failure payload');
      }
    }

    const { event, retroSummary, openEffectSummary } = this._ingestDraft(draft);
    if (projectId || branchId) {
      this.goalTracker.switchContext({ projectId, branchId });
    }

    return deepCloneFrozen({
      event,
      route,
      state: this.store.getState(event.id),
      goal: this.goalTracker.getGoal({ projectId, branchId }),
      redactionCount: replacements.length,
      retroSummary,
      openEffectSummary
    });
  }

  /**
   * Persist a goal into the audit ledger via GOAL_SPARSE_KEY claim so rebuildDerived
   * restores goals purely from ledger events (zero out-of-band goal state).
   */
  setGoal(text, { projectId, branchId = this.currentBranchId || 'main', sparseKeys = [] } = {}) {
    assertNonEmptyString(text, 'goal text');
    return this.pushTurn({
      kind: 'claim',
      text,
      projectId: projectId || this.currentProjectId,
      branchId,
      sparseKeys: [GOAL_SPARSE_KEY, ...sparseKeys],
      signal_source: 'user_instruction',
      setGoal: true
    });
  }

  addRedline(text, { projectId, branchId = this.currentBranchId || 'main', sparseKeys = [] } = {}) {
    assertNonEmptyString(text, 'redline text');
    return this.pushTurn({
      kind: 'redline',
      text,
      projectId: projectId || this.currentProjectId,
      branchId,
      trustTier: 'SYSTEM_REDLINE',
      signal_source: 'user_instruction',
      sparseKeys
    });
  }

  switchContext({ projectId, branchId = 'main', perspectiveId = 'global' } = {}) {
    assertNonEmptyString(projectId, 'switchContext projectId');
    this.currentProjectId = projectId;
    this.currentBranchId = branchId;
    this.currentPerspectiveId = perspectiveId;
    this.goalTracker.switchContext({ projectId, branchId });
    return deepCloneFrozen({
      projectId,
      branchId,
      perspectiveId,
      goal: this.goalTracker.getGoal({ projectId, branchId })
    });
  }

  _writeRedlineProjection() {
    const grouped = {};
    for (const e of this.store.eventsById.values()) {
      if (e.kind !== 'redline') continue;
      if (this.store.states.get(e.id)?.status === 'superseded') continue;
      const key = JSON.stringify([e.scope.project_id, e.branch_id, e.perspective_id]);
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push({ eventId: e.id, seq: e.seq, content: e.content, trustTier: e.trustTier });
    }
    const sortedGroups = Object.fromEntries(
      Object.keys(grouped).sort(utf8Compare).map((k) => [k, grouped[k].sort((a, b) => a.seq - b.seq)])
    );
    const payload = { schema: REDLINE_PROJECTION_SCHEMA, lastSeq: this.store.lastSeq, scopes: sortedGroups };
    const tmpPath = `${this.redlinePath}.tmp`;
    fs.writeFileSync(tmpPath, `${stableStringify(payload)}\n`, 'utf8');
    fs.renameSync(tmpPath, this.redlinePath);
  }

  /**
   * PLAN 4.2 tool feedback loop:
   * - stdout/stderr free text ALWAYS goes in as kind='tool_result', signal_source=
   *   'external_text', trustTier='EXTERNAL_UNTRUSTED' (wrapped by compiler; never authority).
   * - Structured exit code / test result creates a separate USER_VERIFIED structured
   *   event (failure_episode on failure, objective outcome string on success).
   * - Failure triggers retro promotion (if enabled). Success applies REINFORCE only
   *   to explicitly supplied referencedEventIds in the same scope.
   */
  onToolResult(input = {}) {
    if (!isPlainObject(input)) throw new ContractValidationError('onToolResult input must be a plain object');
    assertKnownKeys(input, TOOL_RESULT_KEYS, 'onToolResult input');

    const { projectId, branchId, perspectiveId } = this._resolveContextScope(input, 'onToolResult');
    const isTest = input.testPassed !== undefined || typeof input.testRunnerName === 'string';
    const structuredSource = isTest ? 'test_runner' : 'tool_exit_code';
    const exitCode = input.exitCode !== undefined ? input.exitCode : input.exit_code;
    if (exitCode !== undefined && exitCode !== null && (typeof exitCode !== 'number' || !Number.isFinite(exitCode))) {
      throw new ContractValidationError('exitCode must be a finite number when provided');
    }

    let isFailure;
    if (input.indicatesFailure !== undefined) {
      isFailure = Boolean(input.indicatesFailure);
    } else if (input.testPassed !== undefined) {
      isFailure = !input.testPassed;
    } else if (exitCode !== undefined && exitCode !== null) {
      isFailure = exitCode !== 0;
    } else {
      isFailure = false;
    }

    const simTime = input.simTime;
    const baseCmd = normalizeCommandBase(input.command);
    const toolCallId = input.toolCallId;

    const stdoutText = typeof input.stdout === 'string' ? input.stdout : (typeof input.output === 'string' ? input.output : '');
    const stderrText = typeof input.stderr === 'string' ? input.stderr : '';
    const rawToolText = [stdoutText, stderrText].filter((s) => s && s.trim().length > 0).join('\n');

    let stdoutEventResult = null;
    if (rawToolText.length > 0) {
      stdoutEventResult = this.pushTurn({
        text: rawToolText,
        kind: 'tool_result',
        projectId,
        branchId,
        perspectiveId,
        signal_source: 'external_text',
        trustTier: 'EXTERNAL_UNTRUSTED',
        ...(simTime !== undefined ? { simTime } : {}),
        ...(input.cognitive_mode !== undefined ? { cognitive_mode: input.cognitive_mode } : {}),
        ...(input.oracle_cognitive_mode !== undefined ? { oracle_cognitive_mode: input.oracle_cognitive_mode } : {}),
        sparseKeys: stringList(input.sparseKeys, 'sparseKeys'),
        ...(toolCallId !== undefined ? { toolCallId } : {}),
        ...(input.env_tags !== undefined ? { env_tags: input.env_tags } : {}),
        supersedesIds: []
      });
    }

    const referencedEventIds = stringList(input.referencedEventIds, 'referencedEventIds');
    const extraFailureKeys = stringList(input.errorSparseKeys, 'errorSparseKeys');
    const successCountBefore = new Map(
      referencedEventIds.map((id) => [id, this.store.states.get(id)?.verifiedSuccessCount ?? null])
    );

    let outcomeResult;
    if (isFailure) {
      const failureSourceKind = structuredSource === 'test_runner' ? 'test_runner' : 'exit_code';
      const triggerSig = `sha256:${sha256Hex(stableStringify({ command: baseCmd, failure_source_kind: failureSourceKind }))}`;
      const scopeHash = `sha256:${sha256Hex(stableStringify({ project_id: projectId, branch_id: branchId, command: baseCmd }))}`;
      const observedSymptom = isTest
        ? 'test_runner reported failure'
        : `process exited with code ${exitCode === undefined || exitCode === null ? 'nonzero' : exitCode}`;
      const summaryContent = `signal_source=${structuredSource} outcome=failure exit_code=${exitCode === undefined || exitCode === null ? 1 : exitCode} command=${baseCmd}`;
      outcomeResult = this.pushTurn({
        kind: 'failure_episode',
        text: summaryContent,
        projectId,
        branchId,
        perspectiveId,
        signal_source: structuredSource,
        trustTier: 'USER_VERIFIED',
        ...(simTime !== undefined ? { simTime } : {}),
        sparseKeys: sortStringsUtf8([...extraFailureKeys, `entity:${baseCmd.split(' ')[0]}`]),
        parentIds: stdoutEventResult ? [stdoutEventResult.event.id] : [],
        ...(toolCallId !== undefined ? { toolCallId } : {}),
        failure: {
          trigger_signature: triggerSig,
          failure_source_kind: failureSourceKind,
          observed_symptom: observedSymptom,
          inferred_cause: null,
          scope_hash: scopeHash
        }
      });
    } else {
      const exitText = isTest ? 'exit_code=0' : `exit_code=${exitCode === undefined || exitCode === null ? 0 : exitCode}`;
      const summaryContent = `signal_source=${structuredSource} outcome=success ${exitText} command=${baseCmd}`;
      outcomeResult = this.pushTurn({
        kind: 'tool_result',
        text: summaryContent,
        projectId,
        branchId,
        perspectiveId,
        signal_source: structuredSource,
        trustTier: 'USER_VERIFIED',
        ...(simTime !== undefined ? { simTime } : {}),
        sparseKeys: [],
        parentIds: referencedEventIds,
        ...(toolCallId !== undefined ? { toolCallId } : {}),
        supersedesIds: []
      });
    }

    const reinforcedIds = isFailure
      ? []
      : referencedEventIds.filter((id) => {
          const before = successCountBefore.get(id);
          const after = this.store.states.get(id)?.verifiedSuccessCount;
          return before !== null && after !== undefined && after > before;
        });

    return deepCloneFrozen({
      isFailure,
      structuredSource,
      stdoutEvent: stdoutEventResult ? stdoutEventResult.event : null,
      outcomeEvent: outcomeResult.event,
      state: this.store.getState(outcomeResult.event.id),
      retroSummary: outcomeResult.retroSummary,
      openEffectSummary: outcomeResult.openEffectSummary ?? null,
      reinforcedIds
    });
  }

  _scopedLedgerEvents(projectId, branchId, perspectiveId) {
    return [...this.store.eventsById.values()].filter((e) =>
      e.scope.project_id === projectId &&
      e.branch_id === branchId &&
      e.perspective_id === perspectiveId
    ).sort((a, b) => (a.seq - b.seq) || utf8Compare(a.id, b.id));
  }

  recall(options = {}) {
    this._assertOpen();
    if (!isPlainObject(options)) throw new ContractValidationError('recall options must be a plain object');
    const { projectId, branchId, perspectiveId } = this._resolveContextScope(options, 'recall');
    if (options.branchId !== undefined && typeof options.branchId !== 'string') {
      throw new ContractValidationError('branchId must be a string');
    }
    const s3Rerankers = options.s3Rerankers !== undefined
      ? options.s3Rerankers
      : (options.useModules === false ? [] : this.arbiter.buildS3Rerankers());
    const merged = {
      ...options,
      projectId,
      branchId,
      perspectiveId,
      s3Rerankers,
      ...((this.structuralBridgeEnabled || this.encodingSpecificityEnabled) ? { allowLatentStructuralInjection: true } : {})
    };
    delete merged.scope;
    const base = recallCore({
      ...merged,
      derivedStore: this.store,
      goalTracker: this.goalTracker,
      clock: this.clock,
      simTime: options.simTime
    });
    if (!this.onlineWriteSideEnabled) return base;
    return applyOnlineWriteSideToRecall(base, {
      events: this._scopedLedgerEvents(projectId, branchId, perspectiveId),
      mmrEnabled: options.mmrEnabled !== false,
      ...(options.mmrLambda !== undefined ? { mmrLambda: options.mmrLambda } : {}),
      ...(options.mmrDuplicateThreshold !== undefined ? { mmrDuplicateThreshold: options.mmrDuplicateThreshold } : {})
    });
  }

  async recallHybrid(options = {}) {
    this._assertOpen();
    if (!isPlainObject(options)) throw new ContractValidationError('recallHybrid options must be a plain object');
    const { projectId, branchId, perspectiveId } = this._resolveContextScope(options, 'recallHybrid');
    const s3Rerankers = options.s3Rerankers !== undefined
      ? options.s3Rerankers
      : (options.useModules === false ? [] : this.arbiter.buildS3Rerankers());
    const merged = { ...options, projectId, branchId, perspectiveId, s3Rerankers };
    delete merged.scope;
    const engine = createRecall({
      derivedStore: this.store,
      goalTracker: this.goalTracker,
      vectorProvider: this.vectorProvider
    });
    return engine.recallHybrid({
      ...merged,
      simTime: options.simTime
    });
  }

  compileFrame(options = {}) {
    this._assertOpen();
    if (!isPlainObject(options)) throw new ContractValidationError('compileFrame options must be a plain object');
    const { projectId, branchId, perspectiveId } = this._resolveContextScope(options, 'compileFrame');
    const simTime = options.simTime !== undefined ? options.simTime : this.clock.nowIso();

    const goalRecord = options.goal !== undefined
      ? options.goal
      : this.goalTracker.getGoal({ projectId, branchId });

    const profileOverrides = { ...this.baseBudgetOverrides, ...(isPlainObject(options.budgetProfile) ? options.budgetProfile : {}) };
    const routeInput = {
      text: typeof options.query === 'string' ? options.query : (goalRecord && goalRecord.text ? goalRecord.text : ''),
      budgetProfile: profileOverrides
    };
    if (options.cognitive_mode !== undefined) routeInput.cognitive_mode = options.cognitive_mode;
    if (options.oracle_cognitive_mode !== undefined) routeInput.oracle_cognitive_mode = options.oracle_cognitive_mode;
    if (this.effortRouter.routerMode === 'oracle' && inputCognitiveMissing(routeInput)) {
      routeInput.cognitive_mode = 'M1_ROUTINE';
    }
    const route = this.effortRouter.route(routeInput);

    let recallResult = options.recallResult || this.recall({
      query: options.query !== undefined ? options.query : (goalRecord && goalRecord.text ? goalRecord.text : ''),
      projectId,
      branchId,
      perspectiveId,
      simTime,
      limit: options.recallLimit === undefined ? 100 : options.recallLimit,
      includeSuperseded: options.includeSuperseded,
      includeLatent: options.includeLatent,
      historical: options.historical,
      ignoreTimeWindow: options.ignoreTimeWindow,
      sparseKeys: options.sparseKeys,
      currentAnchorHashes: options.currentAnchorHashes,
      anchorHashResolver: options.anchorHashResolver,
      sourceDriftIds: options.sourceDriftIds,
      forceIncludeIds: options.forceIncludeIds,
      mmrEnabled: options.mmrEnabled,
      mmrLambda: options.mmrLambda,
      mmrDuplicateThreshold: options.mmrDuplicateThreshold
    });
    if (this.onlineWriteSideEnabled && !(recallResult.stats && recallResult.stats.onlineWriteSide && recallResult.stats.onlineWriteSide.applied === true)) {
      recallResult = applyOnlineWriteSideToRecall(recallResult, {
        events: this._scopedLedgerEvents(projectId, branchId, perspectiveId)
      });
    }

    let sensoryTurns = options.sensoryTurns;
    if (sensoryTurns === undefined) {
      const K = route.budgetProfile.sensoryWindowTurns;
      const maxSensorySource = Math.max(K * 2, 8);
      const conv = [...this.store.eventsById.values()]
        .filter((e) =>
          e.scope.project_id === projectId &&
          e.branch_id === branchId &&
          e.perspective_id === perspectiveId &&
          ['episode', 'claim', 'assistant_note'].includes(e.kind) &&
          e.signal_source !== 'external_text'
        )
        .sort((a, b) => (a.seq - b.seq) || utf8Compare(a.id, b.id))
        .slice(-maxSensorySource);
      sensoryTurns = conv.map((e) => ({
        eventId: e.id,
        content: e.content,
        trustTier: e.trustTier,
        signal_source: e.signal_source,
        turn: e.seq,
        seq: e.seq
      }));
    }

    const compiled = compileCore({
      derivedStore: this.store,
      scope: { projectId, branchId, perspectiveId },
      projectId,
      branchId,
      perspectiveId,
      query: recallResult.query,
      simTime,
      goalTracker: this.goalTracker,
      goal: goalRecord || undefined,
      recallResult,
      candidates: options.candidates,
      includeSuperseded: options.includeSuperseded === true || options.historical === true,
      sensoryTurns,
      s4SlotProviders: options.s4SlotProviders !== undefined ? options.s4SlotProviders : this.arbiter.buildS4SlotProviders(),
      redlines: options.redlines,
      currentAnchorHashes: options.currentAnchorHashes,
      anchorHashResolver: options.anchorHashResolver,
      sourceDriftIds: options.sourceDriftIds,
      countTokens: options.countTokens || this.countTokens,
      declaredSlots: options.declaredSlots,
      pinnedVariables: options.pinnedVariables,
      pointerSummaryMaxChars: options.pointerSummaryMaxChars,
      maxDisclosureItems: options.maxDisclosureItems,
      maxDisclosureCharsPerItem: options.maxDisclosureCharsPerItem,
      fokEnabled: options.fokEnabled !== undefined ? options.fokEnabled : this.fokEnabled
    }, route.budgetProfile);

    return deepCloneFrozen({
      ...compiled,
      scope: recallResult.scope,
      router: {
        routerMode: route.routerMode,
        cognitive_mode: route.cognitive_mode,
        encoding_gain: route.encoding_gain
      },
      goal: goalRecord || null,
      query: recallResult.query
    });
  }

  compileFrameForConsumer(options = {}) {
    const frame = this.compileFrame(options);
    const contextText = this.consumerAdapter.render(frame, {
      userQuery: options.query,
      ...(options.renderOptions || {})
    });
    return { frame, contextText };
  }

  computeGoalHash() {
    return sha256Hex(stableStringify(canonicalGoalSnapshot(this.goalTracker)));
  }

  rebuildDerived({ excludeDerivedBy, apply = true } = {}) {
    this._assertOpen();
    if (typeof apply !== 'boolean') throw new ContractValidationError('apply must be a boolean');
    const mergedExclusions = sortStringsUtf8([
      ...this.uninstalledPrefixes,
      ...stringList(excludeDerivedBy, 'excludeDerivedBy')
    ]);
    const freshGoalTracker = new GoalTracker({ clock: this.clock, defaultProjectId: this.defaultProjectId });
    const out = rebuildDerivedCore({
      logPath: this.eventLog.filePath,
      journalPath: this.journal.filePath,
      excludeDerivedBy: mergedExclusions,
      modules: this.arbiter.getReplayModules(),
      derivedConfig: this.derivedConfig,
      goalTracker: freshGoalTracker
    });
    const goalHash = sha256Hex(stableStringify(canonicalGoalSnapshot(out.goalTracker)));

    if (apply) {
      this.store = out.store;
      this.goalTracker = out.goalTracker;
      this.paramsByModule = structuredClone(out.paramsByModule);
      this.arbiter.syncParamsFromReplay(out.paramsByModule);
      this.appliedJournalSeqs = new Set(
        this.journal.readAll()
          .filter((r) =>
            r.appliedAfterLedgerSeq <= this.store.lastSeq ||
            matchesDerivedPrefix(r.derivedBy, this.getUninstalledPrefixes())
          )
          .map((r) => r.journalSeq)
      );
      this._invalidateModulePlan();
      this._writeRedlineProjection();
    }

    return {
      store: apply ? this.store : out.store,
      goalTracker: out.goalTracker,
      hash: out.hash,
      goalHash,
      eventsProcessed: out.eventsProcessed,
      journalAppliedCount: out.journalAppliedCount,
      paramsByModule: out.paramsByModule,
      excludedPrefixes: mergedExclusions,
      applied: apply
    };
  }

  verifyReplayConsistency() {
    this._assertOpen();
    const liveHash = this.store.computeStateHash();
    const liveGoalHash = this.computeGoalHash();
    const replay = this.rebuildDerived({ apply: false });
    return deepCloneFrozen({
      consistent: liveHash === replay.hash && liveGoalHash === replay.goalHash && this.store.lastSeq === replay.store.lastSeq,
      liveDerivedHash: liveHash,
      replayDerivedHash: replay.hash,
      liveGoalHash,
      replayGoalHash: replay.goalHash,
      liveLastSeq: this.store.lastSeq,
      replayLastSeq: replay.store.lastSeq,
      ledgerLastSeq: this.eventLog.getLastSeq()
    });
  }

  getLedgerFileSha256() {
    const bytes = fs.readFileSync(this.eventLog.filePath);
    return sha256Hex(bytes);
  }

  getStateSummary() {
    this._assertOpen();
    const lastSeq = this.eventLog.getLastSeq();
    let redlineCount = 0;
    for (const e of this.store.eventsById.values()) {
      if (e.kind === 'redline' && this.store.states.get(e.id)?.status !== 'superseded') redlineCount += 1;
    }
    return deepCloneFrozen({
      rootDir: this.rootDir,
      lastSeq,
      derivedLastSeq: this.store.lastSeq,
      ledgerSha256: this.getLedgerFileSha256(),
      ledgerPrefixHash: this.eventLog.computePrefixHash(lastSeq),
      derivedHash: this.store.computeStateHash(),
      goalHash: this.computeGoalHash(),
      goalsCount: this.goalTracker.listGoals().length,
      redlineCount,
      failuresCount: this.store.failures.size,
      tagsCount: this.store.tags.size,
      retroOpsCount: this.store.retroOps.length,
      routerMode: this.effortRouter.routerMode,
      fokEnabled: this.fokEnabled,
      openEffectPromoterEnabled: this.openEffectPromoterEnabled,
      derivedConfig: this.derivedConfig,
      uninstalledPrefixes: this.getUninstalledPrefixes(),
      arbiter: this.arbiter.getTelemetry()
    });
  }

  close() {
    if (!this.closed) {
      this.eventLog.close();
      this.journal.close();
      this.closed = true;
    }
  }
}

function inputCognitiveMissing(routeInput) {
  return routeInput.cognitive_mode === undefined && routeInput.oracle_cognitive_mode === undefined;
}

export function createRuntime(options = {}) {
  return new MemoryRuntime(options);
}
