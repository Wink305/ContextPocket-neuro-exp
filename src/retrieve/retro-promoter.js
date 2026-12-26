import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, sortStringsUtf8, utf8Compare } from '../schema/canonical.js';
import { createMemoryEventOp } from '../schema/ops.js';
import { canTriggerFailureEpisode } from '../security/trust-tier.js';
import { extractSparseKeysFromText } from './recall.js';

export const DEFAULT_RETRO_WINDOW_TURNS = 50;
export const DEFAULT_RETRO_WINDOW_MS = 30 * 60 * 1000;
export const DEFAULT_RETRO_PROMOTED_ACTIVATION = 0.85;
export const DEFAULT_RETRO_MIN_ASSOCIATION_SCORE = 1.0;
export const DEFAULT_RETRO_MAX_PROMOTIONS = 5;

export const RETRO_WINDOW_MODES = Object.freeze(['turns', 'time', 'both']);

// Only semantic/entity/param keys count as association evidence. Scope-only keys
// (project:, ns:, goal:) are excluded so belonging to the same project never
// promotes an unrelated latent memory.
export const RETRO_KEY_WEIGHTS = Object.freeze({
  'param:': 1.0,
  'entity:': 1.0,
  'error:': 1.0,
  'sym:': 0.8,
  'file:': 0.6,
  'topic:': 0.5
});

const RETRO_CONFIG_KEYS = new Set([
  'windowMode', 'retroWindowTurns', 'retroWindowMs',
  'promotedActivation', 'minAssociationScore', 'maxPromotionsPerTrigger'
]);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function keyWeight(key) {
  for (const [prefix, weight] of Object.entries(RETRO_KEY_WEIGHTS)) {
    if (key.startsWith(prefix) && key.length > prefix.length) return weight;
  }
  return 0;
}

function collectAssociationKeysFromEvent(event, includeSymptom) {
  if (!event || typeof event !== 'object') return [];
  const raw = [
    ...(Array.isArray(event.sparseKeys) ? event.sparseKeys : []),
    ...extractSparseKeysFromText(event.content || ''),
    ...(includeSymptom && event.failure && typeof event.failure.observed_symptom === 'string'
      ? extractSparseKeysFromText(event.failure.observed_symptom)
      : [])
  ];
  return sortStringsUtf8(raw.filter((k) => typeof k === 'string' && keyWeight(k) > 0));
}

/**
 * Validate and normalize RetroPromoter configuration (PLAN 7.3).
 */
export function normalizeRetroConfig(config = {}) {
  if (!isPlainObject(config)) {
    throw new ContractValidationError('retro config must be a plain object');
  }
  for (const key of Object.keys(config)) {
    if (!RETRO_CONFIG_KEYS.has(key)) {
      throw new ContractValidationError(`unknown retro config field '${key}'`);
    }
  }
  const windowMode = config.windowMode === undefined ? 'turns' : config.windowMode;
  if (!RETRO_WINDOW_MODES.includes(windowMode)) {
    throw new ContractValidationError(`windowMode must be one of ${RETRO_WINDOW_MODES.join(', ')}`);
  }
  const retroWindowTurns = config.retroWindowTurns === undefined ? DEFAULT_RETRO_WINDOW_TURNS : config.retroWindowTurns;
  if (!Number.isSafeInteger(retroWindowTurns) || retroWindowTurns < 1) {
    throw new ContractValidationError('retroWindowTurns must be a positive safe integer');
  }
  let retroWindowMs = config.retroWindowMs;
  if (retroWindowMs === undefined || retroWindowMs === null) {
    retroWindowMs = windowMode === 'turns' ? null : DEFAULT_RETRO_WINDOW_MS;
  } else if (typeof retroWindowMs !== 'number' || !Number.isFinite(retroWindowMs) || retroWindowMs <= 0) {
    throw new ContractValidationError('retroWindowMs must be a positive finite number when provided');
  }
  const promotedActivation = config.promotedActivation === undefined
    ? DEFAULT_RETRO_PROMOTED_ACTIVATION
    : config.promotedActivation;
  if (typeof promotedActivation !== 'number' || !Number.isFinite(promotedActivation) || promotedActivation <= 0 || promotedActivation > 1) {
    throw new ContractValidationError('promotedActivation must be in (0, 1]');
  }
  const minAssociationScore = config.minAssociationScore === undefined
    ? DEFAULT_RETRO_MIN_ASSOCIATION_SCORE
    : config.minAssociationScore;
  if (typeof minAssociationScore !== 'number' || !Number.isFinite(minAssociationScore) || minAssociationScore <= 0) {
    throw new ContractValidationError('minAssociationScore must be a positive finite number');
  }
  const maxPromotionsPerTrigger = config.maxPromotionsPerTrigger === undefined
    ? DEFAULT_RETRO_MAX_PROMOTIONS
    : config.maxPromotionsPerTrigger;
  if (!Number.isSafeInteger(maxPromotionsPerTrigger) || maxPromotionsPerTrigger < 1) {
    throw new ContractValidationError('maxPromotionsPerTrigger must be a positive safe integer');
  }
  return Object.freeze({
    windowMode,
    retroWindowTurns,
    retroWindowMs,
    promotedActivation,
    minAssociationScore,
    maxPromotionsPerTrigger
  });
}

/**
 * PLAN 7.3 trigger whitelist: structured tool_exit_code / test_runner failures or
 * explicit USER_VERIFIED user fault instructions. Free stdout text, untrusted
 * external text and inferred notes can NEVER trigger retro scanning.
 */
export function isRetroTriggerEvent(event) {
  if (!event || typeof event !== 'object') return false;
  if (event.kind !== 'failure_episode') return false;
  if (!canTriggerFailureEpisode(event)) return false;
  if (!event.failure || typeof event.failure !== 'object') return false;
  const kind = event.failure.failure_source_kind;
  if (kind === 'exit_code') return event.signal_source === 'tool_exit_code';
  if (kind === 'test_runner') return event.signal_source === 'test_runner';
  if (kind === 'user_instruction') {
    return event.signal_source === 'user_instruction' && event.trustTier === 'USER_VERIFIED';
  }
  return false;
}

/**
 * Pure deterministic association score between failure keys and latent keys.
 * Returns { score, matchedKeys } (sorted UTF-8). No model calls, token delta = 0.
 */
export function scoreRetroAssociation(failureKeys, candidateKeys) {
  const a = new Set(Array.isArray(failureKeys) ? failureKeys : []);
  const matchedKeys = [];
  let score = 0;
  for (const key of new Set(Array.isArray(candidateKeys) ? candidateKeys : [])) {
    if (!a.has(key)) continue;
    const w = keyWeight(key);
    if (w > 0) {
      matchedKeys.push(key);
      score += w;
    }
  }
  matchedKeys.sort(utf8Compare);
  return { score, matchedKeys };
}

/**
 * Read-only scan of latent assertions in the same (project_id, branch_id,
 * perspective_id) scope inside the configured retro lookback window.
 * Never mutates derivedStore.
 */
export function findRetroCandidates({ derivedStore, failureEvent, config = {} } = {}) {
  if (!derivedStore || !(derivedStore.states instanceof Map) || !(derivedStore.eventsById instanceof Map)) {
    throw new ContractValidationError('findRetroCandidates requires a DerivedStore-like derivedStore');
  }
  if (!isPlainObject(failureEvent) || typeof failureEvent.id !== 'string') {
    throw new ContractValidationError('findRetroCandidates requires failureEvent');
  }
  const cfg = normalizeRetroConfig(config);
  const failureMs = Date.parse(failureEvent.recorded_sim_time);
  const failureKeys = collectAssociationKeysFromEvent(failureEvent, true);

  const allStates = [...derivedStore.states.values()]
    .sort((a, b) => (a.seq - b.seq) || utf8Compare(a.eventId, b.eventId));

  let scannedCount = 0;
  let latentInScopeCount = 0;
  let inWindowCount = 0;
  const matched = [];

  for (const state of allStates) {
    scannedCount += 1;
    if (state.status !== 'latent') continue;
    const event = derivedStore.eventsById.get(state.eventId);
    if (!event) continue;
    if (
      event.scope.project_id !== failureEvent.scope.project_id ||
      event.branch_id !== failureEvent.branch_id ||
      event.perspective_id !== failureEvent.perspective_id
    ) {
      continue;
    }
    latentInScopeCount += 1;

    if (event.seq >= failureEvent.seq) continue;
    const deltaSeq = failureEvent.seq - event.seq;
    const eventMs = Date.parse(event.recorded_sim_time);
    const deltaMs = failureMs - eventMs;
    if (deltaMs < 0) continue;

    let inWindow = true;
    if (cfg.windowMode === 'turns' || cfg.windowMode === 'both') {
      if (deltaSeq > cfg.retroWindowTurns) inWindow = false;
    }
    if (inWindow && (cfg.windowMode === 'time' || cfg.windowMode === 'both')) {
      if (cfg.retroWindowMs === null || deltaMs > cfg.retroWindowMs) inWindow = false;
    }
    if (!inWindow) continue;
    inWindowCount += 1;

    const candKeys = collectAssociationKeysFromEvent(event, false);
    const { score, matchedKeys } = scoreRetroAssociation(failureKeys, candKeys);
    if (score >= cfg.minAssociationScore && matchedKeys.length > 0) {
      matched.push({
        eventId: event.id,
        seq: event.seq,
        score,
        matchedKeys,
        currentActivation: state.activation
      });
    }
  }

  matched.sort((a, b) => (b.score - a.score) || (b.seq - a.seq) || utf8Compare(a.eventId, b.eventId));
  const selected = matched.slice(0, cfg.maxPromotionsPerTrigger);

  return deepCloneFrozen({
    scannedCount,
    latentInScopeCount,
    inWindowCount,
    matchedCount: matched.length,
    candidates: selected
  });
}

/**
 * Apply deterministic RETRO_ACTIVATE MemoryEventOps to matching latent entries.
 * Writes ONLY derived state (never ledger originals). Timestamp comes exclusively
 * from failureEvent.recorded_sim_time. If timer ({ nowMs() }) is injected, real
 * wall-clock scan duration is measured for audit; modelTokensUsed is always 0.
 */
export function applyRetroPromotion({ derivedStore, failureEvent, config = {}, timer = null } = {}) {
  if (timer !== null && (typeof timer !== 'object' || typeof timer.nowMs !== 'function')) {
    throw new ContractValidationError('timer, when provided, must implement nowMs()');
  }
  if (!isRetroTriggerEvent(failureEvent)) {
    return deepCloneFrozen({
      triggered: false,
      triggerEventId: failureEvent && typeof failureEvent.id === 'string' ? failureEvent.id : null,
      simTime: failureEvent && typeof failureEvent.recorded_sim_time === 'string' ? failureEvent.recorded_sim_time : null,
      scannedCount: 0,
      latentInScopeCount: 0,
      inWindowCount: 0,
      matchedCount: 0,
      promotedIds: [],
      promotions: [],
      modelTokensUsed: 0,
      scanDurationMs: null
    });
  }

  const cfg = normalizeRetroConfig(config);
  const startMs = timer ? timer.nowMs() : null;
  const scan = findRetroCandidates({ derivedStore, failureEvent, config: cfg });
  const promotions = [];
  const promotedIds = [];

  for (const cand of scan.candidates) {
    const op = createMemoryEventOp({
      op: 'RETRO_ACTIVATE',
      targetEventId: cand.eventId,
      payload: {
        activation: cfg.promotedActivation,
        retroScore: cand.score,
        matchedKeys: cand.matchedKeys,
        triggerEventId: failureEvent.id,
        triggerSeq: failureEvent.seq
      },
      simTime: failureEvent.recorded_sim_time
    });
    derivedStore.applyOp(op);
    promotedIds.push(cand.eventId);
    promotions.push({
      eventId: cand.eventId,
      opId: op.opId,
      score: cand.score,
      matchedKeys: [...cand.matchedKeys],
      activationFrom: cand.currentActivation,
      activationTo: cfg.promotedActivation
    });
  }

  const endMs = timer ? timer.nowMs() : null;

  return deepCloneFrozen({
    triggered: true,
    triggerEventId: failureEvent.id,
    simTime: failureEvent.recorded_sim_time,
    scannedCount: scan.scannedCount,
    latentInScopeCount: scan.latentInScopeCount,
    inWindowCount: scan.inWindowCount,
    matchedCount: scan.matchedCount,
    promotedIds,
    promotions,
    modelTokensUsed: 0,
    scanDurationMs: startMs !== null && endMs !== null ? Math.max(0, endMs - startMs) : null
  });
}

export function createRetroPromoter(defaultConfig = {}) {
  const baseConfig = normalizeRetroConfig(defaultConfig);
  return Object.freeze({
    config: baseConfig,
    findCandidates({ derivedStore, failureEvent }) {
      return findRetroCandidates({ derivedStore, failureEvent, config: baseConfig });
    },
    apply({ derivedStore, failureEvent, timer = null }) {
      return applyRetroPromotion({ derivedStore, failureEvent, config: baseConfig, timer });
    }
  });
}
