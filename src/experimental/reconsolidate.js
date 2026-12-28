// M0.1.5-4 experimental Exp-Reconsolidate offline layer (offline research,
// opt-in only; docs/06-pluggable-modules-review.md ReconsolidationReval口径).
// Scope is deliberately minimal:
//   - Replayable feedback signal derived ONLY from ledger event fields
//     (failure_episode / structured tool_result outcome) — never from eval
//     probes, grader outcomes, oracle labels or wall-clock time.
//   - Feedback triggers `mark_needs_reval` SUGGESTIONS for recent related
//     memories, guarded by a causal anchor filter: the candidate must share at
//     least one non-generic sparse entity/file/sym anchor with the feedback, or
//     be named directly in the failure stack (referenced/parent ids).
//   - SYSTEM_REDLINE / SYSTEM / approved safety constraints and redlines never
//     enter the plastic window.
//   - Rejected by design: RIF unreferenced penalty and adjust_activation
//     multiplicative updates; the layer never writes persistent activation.
//   - Evaluation isolation: pure in-memory suggestions; never mutates
//     DerivedStore / Journal / ledger, verified by state-hash before/after.
//   - Window TTL uses an explicit caller-supplied nowMs (virtual clock), never
//     Date.now(). mark_needs_reval suggestions merge as boolean OR (idempotent).

import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, sortStringsUtf8, utf8Compare } from '../schema/canonical.js';
import { extractSparseKeysFromText } from '../retrieve/recall.js';

export const RECONSOLIDATE_SCHEMA = 'reconsolidate-layer/v1';
export const RECONSOLIDATE_FEEDBACK_SCHEMA = 'reconsolidate-feedback/v1';
export const DEFAULT_RECONSOLIDATE_WINDOW_TTL_MS = 30 * 60 * 1000;
export const DEFAULT_RECONSOLIDATE_MAX_SUGGESTIONS = 8;
export const CAUSAL_ANCHOR_PREFIXES = Object.freeze(['entity:', 'file:', 'sym:']);

// Generic anchors that do not identify a causal resource and therefore never
// satisfy the causal filter on their own.
export const GENERIC_ANCHOR_KEYS = Object.freeze([
  'entity:tool',
  'entity:cli',
  'entity:shell'
]);

const GENERIC_ANCHOR_SET = new Set(GENERIC_ANCHOR_KEYS);
const OUTCOME_FAILURE_RE = /(?:^|\s)outcome=failure(?:\s|$)/;
const OUTCOME_SUCCESS_RE = /(?:^|\s)outcome=success(?:\s|$)/;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isCausalAnchorKey(key) {
  if (typeof key !== 'string') return false;
  const idx = key.indexOf(':');
  if (idx <= 0) return false;
  const prefix = key.slice(0, idx + 1);
  if (!CAUSAL_ANCHOR_PREFIXES.includes(prefix)) return false;
  const rest = key.slice(idx + 1);
  if (rest.length < 2) return false;
  return !GENERIC_ANCHOR_SET.has(key);
}

/**
 * System safety constraints (redlines, SYSTEM tier, explicitly approved safety
 * constraints) are excluded from the automatic plastic window.
 */
export function isSystemProtectedEvent(event) {
  if (!isPlainObject(event)) return false;
  if (event.kind === 'redline') return true;
  if (event.trustTier === 'SYSTEM_REDLINE' || event.trustTier === 'SYSTEM') return true;
  const prov = isPlainObject(event.provenance) ? event.provenance : {};
  if (prov.approved === true || prov.approvalStatus === 'approved') return true;
  return false;
}

function eventCausalAnchorKeys(event) {
  const keys = new Set();
  const pushKey = (k) => {
    if (isCausalAnchorKey(k)) keys.add(k);
  };
  if (Array.isArray(event.sparseKeys)) for (const k of event.sparseKeys) pushKey(k);
  if (typeof event.content === 'string' && event.content.length > 0) {
    for (const k of extractSparseKeysFromText(event.content)) pushKey(k);
  }
  return keys;
}

/**
 * Build a replayable feedback signal from a ledger event. Returns null for
 * events that carry no structured outcome (narrative turns, tool stdout).
 */
export function buildFeedbackSignalFromEvent(event) {
  if (!isPlainObject(event) || typeof event.id !== 'string' || !Number.isSafeInteger(event.seq)) {
    throw new ContractValidationError('buildFeedbackSignalFromEvent requires a ledger event');
  }
  let outcome = null;
  if (event.kind === 'failure_episode') outcome = 'failure';
  else if (event.kind === 'tool_result' && typeof event.content === 'string') {
    if (OUTCOME_FAILURE_RE.test(event.content)) outcome = 'failure';
    else if (OUTCOME_SUCCESS_RE.test(event.content)) outcome = 'success';
  }
  if (outcome === null) return null;

  const sparseKeys = new Set();
  if (Array.isArray(event.sparseKeys)) for (const k of event.sparseKeys) if (typeof k === 'string' && k.length > 0) sparseKeys.add(k);
  if (typeof event.content === 'string' && event.content.length > 0) {
    for (const k of extractSparseKeysFromText(event.content)) sparseKeys.add(k);
  }
  if (isPlainObject(event.failure) && typeof event.failure.observed_symptom === 'string') {
    for (const k of extractSparseKeysFromText(event.failure.observed_symptom)) sparseKeys.add(k);
  }
  const anchorKeys = [...sparseKeys].filter(isCausalAnchorKey);
  const referenced = isPlainObject(event.provenance) && Array.isArray(event.provenance.parentIds)
    ? event.provenance.parentIds.filter((id) => typeof id === 'string' && id.length > 0)
    : [];
  return deepCloneFrozen({
    schema: RECONSOLIDATE_FEEDBACK_SCHEMA,
    feedbackEventId: event.id,
    triggerSeq: event.seq,
    outcome,
    feedbackSource: typeof event.signal_source === 'string' ? event.signal_source : 'unknown',
    simTime: typeof event.recorded_sim_time === 'string' ? event.recorded_sim_time : null,
    scope: {
      project_id: event.scope.project_id,
      branch_id: event.branch_id,
      perspective_id: event.perspective_id
    },
    sparseKeys: sortStringsUtf8([...sparseKeys]),
    causalAnchorKeys: sortStringsUtf8(anchorKeys),
    referencedEventIds: sortStringsUtf8([...new Set(referenced)])
  });
}

function sameScope(event, scope) {
  if (!scope) return true;
  return event.scope.project_id === scope.project_id &&
    event.branch_id === scope.branch_id &&
    event.perspective_id === scope.perspective_id;
}

function validateLayerOptions(options) {
  if (!isPlainObject(options)) throw new ContractValidationError('ReconsolidateLayer options must be a plain object');
  const windowTtlMs = options.windowTtlMs === undefined ? DEFAULT_RECONSOLIDATE_WINDOW_TTL_MS : options.windowTtlMs;
  if (typeof windowTtlMs !== 'number' || !Number.isFinite(windowTtlMs) || windowTtlMs < 0) {
    throw new ContractValidationError('windowTtlMs must be a non-negative finite number');
  }
  const maxSuggestions = options.maxSuggestions === undefined ? DEFAULT_RECONSOLIDATE_MAX_SUGGESTIONS : options.maxSuggestions;
  if (!Number.isSafeInteger(maxSuggestions) || maxSuggestions < 1) {
    throw new ContractValidationError('maxSuggestions must be a positive safe integer');
  }
  return { windowTtlMs, maxSuggestions };
}

const ISOLATION_FLAGS = Object.freeze({
  mutatesDerivedStore: false,
  writesJournal: false,
  writesLedger: false,
  adjustsActivation: false,
  usesRifUnreferencedPenalty: false,
  usesAdjustActivationProduct: false,
  writesBackEvalFeedback: false
});

/**
 * Create the pure in-memory Exp-Reconsolidate layer. `propose()` reads a
 * DerivedStore-like object and returns mark_needs_reval suggestions; it never
 * calls applyOp/applyEvent and never writes any file.
 */
export function createReconsolidateLayer(options = {}) {
  const { windowTtlMs, maxSuggestions } = validateLayerOptions(options);
  const suggestedByEventId = new Map(); // eventId -> Set<feedbackEventId>
  const telemetry = {
    feedbackCount: 0,
    eligibleCandidateCount: 0,
    suggestionCount: 0,
    uniqueSuggestedEventCount: 0,
    protectedSkippedCount: 0,
    causalFilterRejectedCount: 0,
    windowRejectedCount: 0,
    outOfScopeCount: 0,
    idempotentRepeatCount: 0,
    isolationChecksRun: 0,
    isolationViolations: 0
  };

  function reset() {
    suggestedByEventId.clear();
    telemetry.feedbackCount = 0;
    telemetry.eligibleCandidateCount = 0;
    telemetry.suggestionCount = 0;
    telemetry.uniqueSuggestedEventCount = 0;
    telemetry.protectedSkippedCount = 0;
    telemetry.causalFilterRejectedCount = 0;
    telemetry.windowRejectedCount = 0;
    telemetry.outOfScopeCount = 0;
    telemetry.idempotentRepeatCount = 0;
    telemetry.isolationChecksRun = 0;
    telemetry.isolationViolations = 0;
  }

  function propose({ derivedStore, feedback, nowMs, scope = null } = {}) {
    if (!derivedStore || !(derivedStore.eventsById instanceof Map) || !(derivedStore.states instanceof Map)) {
      throw new ContractValidationError('reconsolidate propose requires a DerivedStore-like derivedStore');
    }
    if (!isPlainObject(feedback) || feedback.schema !== RECONSOLIDATE_FEEDBACK_SCHEMA) {
      throw new ContractValidationError('reconsolidate propose requires a normalized feedback signal');
    }
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
      throw new ContractValidationError('reconsolidate propose requires a finite nowMs (virtual clock)');
    }
    const effectiveScope = scope || feedback.scope || null;
    const stateHashBefore = typeof derivedStore.computeStateHash === 'function' ? derivedStore.computeStateHash() : null;

    telemetry.feedbackCount += 1;
    const feedbackAnchorSet = new Set(feedback.causalAnchorKeys || []);
    const namedIds = new Set(feedback.referencedEventIds || []);
    const eligible = [];

    for (const event of derivedStore.eventsById.values()) {
      if (event.id === feedback.feedbackEventId) continue;
      if (!sameScope(event, effectiveScope)) {
        telemetry.outOfScopeCount += 1;
        continue;
      }
      if (event.seq >= feedback.triggerSeq) continue;
      const state = derivedStore.states.get(event.id);
      if (!state) continue;
      if (isSystemProtectedEvent(event)) {
        telemetry.protectedSkippedCount += 1;
        continue;
      }
      const eventMs = Date.parse(event.recorded_sim_time);
      if (!Number.isFinite(eventMs) || eventMs > nowMs || (nowMs - eventMs) > windowTtlMs) {
        telemetry.windowRejectedCount += 1;
        continue;
      }
      const directlyNamed = namedIds.has(event.id);
      const sharedKeys = sortStringsUtf8(
        [...eventCausalAnchorKeys(event)].filter((k) => feedbackAnchorSet.has(k))
      );
      if (!directlyNamed && sharedKeys.length === 0) {
        telemetry.causalFilterRejectedCount += 1;
        continue;
      }
      eligible.push({
        eventId: event.id,
        seq: event.seq,
        status: state.status,
        sharedKeys,
        directlyNamed,
        reason: directlyNamed ? 'failed_stack_named' : 'shared_causal_anchor'
      });
    }

    eligible.sort((a, b) => (b.seq - a.seq) || utf8Compare(a.eventId, b.eventId));
    const selected = eligible.slice(0, maxSuggestions);
    telemetry.eligibleCandidateCount += eligible.length;

    const suggestions = [];
    for (const cand of selected) {
      let set = suggestedByEventId.get(cand.eventId);
      const already = set ? set.has(feedback.feedbackEventId) : false;
      if (!set) {
        set = new Set();
        suggestedByEventId.set(cand.eventId, set);
      }
      if (already) {
        telemetry.idempotentRepeatCount += 1;
      } else {
        set.add(feedback.feedbackEventId);
        telemetry.suggestionCount += 1;
      }
      suggestions.push({
        eventId: cand.eventId,
        seq: cand.seq,
        suggestedMarkNeedsReval: true,
        reason: cand.reason,
        sharedKeys: cand.sharedKeys,
        directlyNamed: cand.directlyNamed
      });
    }
    telemetry.uniqueSuggestedEventCount = suggestedByEventId.size;

    const stateHashAfter = typeof derivedStore.computeStateHash === 'function' ? derivedStore.computeStateHash() : null;
    const preserved = stateHashBefore === stateHashAfter;
    telemetry.isolationChecksRun += 1;
    if (!preserved) telemetry.isolationViolations += 1;

    return deepCloneFrozen({
      schema: RECONSOLIDATE_SCHEMA,
      feedbackEventId: feedback.feedbackEventId,
      feedbackOutcome: feedback.outcome,
      windowTtlMs,
      nowMs,
      suggestionCount: suggestions.length,
      suggestions,
      isolation: {
        ...ISOLATION_FLAGS,
        stateHashBefore,
        stateHashAfter,
        stateHashPreserved: preserved
      },
      telemetry: { ...telemetry }
    });
  }

  return {
    schema: RECONSOLIDATE_SCHEMA,
    windowTtlMs,
    maxSuggestions,
    propose,
    isSuggestedNeedsReval(eventId) {
      const set = suggestedByEventId.get(eventId);
      return Boolean(set && set.size > 0);
    },
    suggestedEventIds() {
      return sortStringsUtf8([...suggestedByEventId.keys()]);
    },
    getTelemetry() {
      return deepCloneFrozen({ ...telemetry });
    },
    getIsolationReport() {
      return deepCloneFrozen({
        ...ISOLATION_FLAGS,
        isolationChecksRun: telemetry.isolationChecksRun,
        isolationViolations: telemetry.isolationViolations
      });
    },
    reset
  };
}
