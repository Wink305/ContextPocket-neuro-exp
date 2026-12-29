// M0.1.5-4 experimental ContextCueAnchor minimal prototype (offline research,
// opt-in only; docs/06-pluggable-modules-review.md ContextCueAnchor口径).
// - IDF-weighted cue fingerprint overlap (high-frequency generic features such
//   as mode:M2 are automatically down-weighted by IDF plus an explicit factor).
// - S3_recall_rerank proposal: gentle negative rerank_score_delta bounded by
//   maxPenalty (default 0.08) against normalized baseScore in [0,1], applied
//   only when query/candidate cue fingerprints barely overlap.
// - USER_VERIFIED / SYSTEM_REDLINE candidates never receive a negative delta.
// - Telemetry exposes zero_fingerprint_ratio.
// - ZERO_LLM pure query-time module descriptor; never writes DerivedStore,
//   Journal or ledger, never edits activation (Iron rule CON-01/CON-05). Registers
//   through the existing ProposalArbiter.registerModule without modifying it.

import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, sortStringsUtf8 } from '../schema/canonical.js';
import { extractSparseKeysFromText } from '../retrieve/recall.js';

export const CUE_ANCHOR_SCHEMA = 'context-cue-anchor/v1';
export const CUE_ANCHOR_MODULE_NAME = 'ContextCueAnchor';
export const CUE_ANCHOR_MODULE_VERSION = '0.1.0';
export const DEFAULT_CUE_MAX_PENALTY = 0.08;
export const MAX_CUE_PENALTY_CAP = 0.08;
export const DEFAULT_CUE_MIN_OVERLAP = 0.05;
export const DEFAULT_GENERIC_FEATURE_WEIGHT = 0.25;

// Generic context features that appear across subdomains and carry little cue
// identity. IDF already down-weights them; this explicit list adds a floor.
export const GENERIC_CUE_FEATURES = Object.freeze([
  'sk:mode:m0',
  'sk:mode:m1',
  'sk:mode:m2',
  'sk:kind:claim',
  'sk:kind:episode',
  'sk:kind:assistant_note'
]);

const GENERIC_FEATURE_SET = new Set(GENERIC_CUE_FEATURES);
const WORD_RE = /[a-z][a-z0-9_]{1,31}/g;
const CJK_RUN_RE = /[\u3400-\u4DBF\u4E00-\u9FFF]+/g;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

function clamp01(n) {
  return Math.min(1, Math.max(0, n));
}

function isGenericFeature(feature) {
  if (GENERIC_FEATURE_SET.has(feature)) return true;
  return feature.startsWith('sk:mode:');
}

/**
 * Deterministic cue feature extraction from text + explicit sparse keys:
 * sparse namespace keys (`sk:`), lowercase latin word tokens (`w:`), CJK
 * bigrams (`c:`). Returns a sorted unique array.
 */
export function extractCueFeatures(text, sparseKeys = []) {
  const features = new Set();
  const keys = [];
  if (Array.isArray(sparseKeys)) {
    for (const k of sparseKeys) if (typeof k === 'string' && k.length > 0) keys.push(k);
  }
  if (typeof text === 'string' && text.length > 0) {
    for (const k of extractSparseKeysFromText(text)) keys.push(k);
  }
  for (const k of keys) features.add(`sk:${k.toLowerCase()}`);

  const lowered = typeof text === 'string' ? text.toLowerCase() : '';
  if (lowered.length > 0) {
    for (const m of lowered.matchAll(WORD_RE)) features.add(`w:${m[0]}`);
    for (const m of text.matchAll(CJK_RUN_RE)) {
      const run = m[0];
      if (run.length === 1) {
        features.add(`c:${run}`);
      } else {
        for (let i = 0; i + 1 < run.length; i += 1) features.add(`c:${run.slice(i, i + 2)}`);
      }
    }
  }
  return sortStringsUtf8([...features]);
}

/**
 * Deterministic query-local IDF table over candidate feature sets.
 * idf(f) = ln((1 + N) / (1 + df(f))) + 1; generic features additionally get
 * DEFAULT_GENERIC_FEATURE_WEIGHT. Unseen features get the max idf value.
 */
export function computeCueIdfTable(docFeatureSets) {
  if (!Array.isArray(docFeatureSets)) throw new ContractValidationError('docFeatureSets must be an array');
  const df = new Map();
  for (const set of docFeatureSets) {
    const list = set instanceof Set ? set : new Set(Array.isArray(set) ? set : []);
    for (const f of list) df.set(f, (df.get(f) || 0) + 1);
  }
  const n = docFeatureSets.length;
  const maxIdf = Math.log(1 + n) + 1;
  const table = new Map();
  for (const [f, count] of df.entries()) {
    const idf = Math.log((1 + n) / (1 + count)) + 1;
    table.set(f, isGenericFeature(f) ? idf * DEFAULT_GENERIC_FEATURE_WEIGHT : idf);
  }
  return { table, maxIdf, docCount: n };
}

function featureWeight(idfInfo, feature) {
  const w = idfInfo.table.get(feature);
  if (w !== undefined) return w;
  return isGenericFeature(feature) ? idfInfo.maxIdf * DEFAULT_GENERIC_FEATURE_WEIGHT : idfInfo.maxIdf;
}

/**
 * Weighted cue overlap in [0,1] between query features and candidate features.
 * overlap=0 means zero fingerprint (no shared cue feature).
 */
export function scoreCueOverlap(queryFeatures, candidateFeatures, idfInfo) {
  const qList = sortStringsUtf8([...new Set(queryFeatures)]);
  const cSet = candidateFeatures instanceof Set ? candidateFeatures : new Set(candidateFeatures);
  let denom = 0;
  let numer = 0;
  const matched = [];
  for (const f of qList) {
    const w = featureWeight(idfInfo, f);
    denom += w;
    if (cSet.has(f)) {
      numer += w;
      matched.push(f);
    }
  }
  const overlap = denom > 0 ? numer / denom : 0;
  return {
    overlap: round6(clamp01(overlap)),
    matchedFeatures: matched,
    zero: numer === 0
  };
}

function validateOptions(options) {
  if (!isPlainObject(options)) throw new ContractValidationError('ContextCueAnchor options must be a plain object');
  const maxPenalty = options.maxPenalty === undefined ? DEFAULT_CUE_MAX_PENALTY : options.maxPenalty;
  if (typeof maxPenalty !== 'number' || !Number.isFinite(maxPenalty) || maxPenalty < 0 || maxPenalty > MAX_CUE_PENALTY_CAP) {
    throw new ContractValidationError(`maxPenalty must be in [0, ${MAX_CUE_PENALTY_CAP}]`);
  }
  const minOverlap = options.minOverlap === undefined ? DEFAULT_CUE_MIN_OVERLAP : options.minOverlap;
  if (typeof minOverlap !== 'number' || !Number.isFinite(minOverlap) || minOverlap < 0 || minOverlap > 1) {
    throw new ContractValidationError('minOverlap must be in [0, 1]');
  }
  const getEvent = options.getEvent === undefined ? null : options.getEvent;
  if (getEvent !== null && typeof getEvent !== 'function') {
    throw new ContractValidationError('getEvent must be a function when provided');
  }
  return { maxPenalty, minOverlap, getEvent };
}

/**
 * Create the ContextCueAnchor ZERO_LLM S3 module plus its telemetry handle.
 * `getEvent(eventId)` optionally resolves ledger events for candidate text
 * features (falls back to candidate sparse keys only when absent).
 */
export function createContextCueAnchor(options = {}) {
  const { maxPenalty, minOverlap, getEvent } = validateOptions(options);
  const telemetry = {
    schema: CUE_ANCHOR_SCHEMA,
    rerankCalls: 0,
    candidateCount: 0,
    zeroFingerprintCount: 0,
    zeroFingerprintRatio: null,
    penalizedCount: 0,
    protectedSkippedCount: 0,
    penaltySum: 0,
    maxAbsDelta: 0
  };

  function resetTelemetry() {
    telemetry.rerankCalls = 0;
    telemetry.candidateCount = 0;
    telemetry.zeroFingerprintCount = 0;
    telemetry.zeroFingerprintRatio = null;
    telemetry.penalizedCount = 0;
    telemetry.protectedSkippedCount = 0;
    telemetry.penaltySum = 0;
    telemetry.maxAbsDelta = 0;
  }

  function resolveCandidateFeatures(cand) {
    const event = getEvent ? getEvent(cand.eventId) : null;
    const text = event && typeof event.content === 'string' ? event.content : '';
    const keys = [
      ...(Array.isArray(cand.sparseKeys) ? cand.sparseKeys : []),
      ...(event && Array.isArray(event.sparseKeys) ? event.sparseKeys : [])
    ];
    return extractCueFeatures(text, keys);
  }

  function s3Rerank(snapshot, ctx = {}) {
    if (!isPlainObject(snapshot) || !Array.isArray(snapshot.candidates)) {
      throw new ContractValidationError('ContextCueAnchor.s3Rerank requires a recall snapshot with candidates');
    }
    const params = ctx && isPlainObject(ctx.params) ? ctx.params : {};
    const effMaxPenalty = typeof params.maxPenalty === 'number' && Number.isFinite(params.maxPenalty) && params.maxPenalty >= 0
      ? Math.min(params.maxPenalty, MAX_CUE_PENALTY_CAP)
      : maxPenalty;
    const effMinOverlap = typeof params.minOverlap === 'number' && Number.isFinite(params.minOverlap) && params.minOverlap >= 0 && params.minOverlap <= 1
      ? params.minOverlap
      : minOverlap;

    const queryText = typeof snapshot.query === 'string' ? snapshot.query : '';
    const queryFeatures = extractCueFeatures(queryText, extractSparseKeysFromText(queryText));
    const queryFeatureSet = new Set(queryFeatures);
    const candFeatures = snapshot.candidates.map((c) => resolveCandidateFeatures(c));
    const idfInfo = computeCueIdfTable(candFeatures);

    telemetry.rerankCalls += 1;
    const proposals = [];
    for (let i = 0; i < snapshot.candidates.length; i += 1) {
      const cand = snapshot.candidates[i];
      telemetry.candidateCount += 1;
      const scored = scoreCueOverlap(queryFeatures, candFeatures[i], idfInfo);
      if (scored.zero) telemetry.zeroFingerprintCount += 1;

      const protectedTrust = cand.trustTier === 'USER_VERIFIED' || cand.trustTier === 'SYSTEM_REDLINE';
      if (protectedTrust) {
        telemetry.protectedSkippedCount += 1;
        continue;
      }
      if (queryFeatureSet.size === 0) continue;
      if (scored.overlap >= effMinOverlap) continue;
      const baseScore = typeof cand.baseScore === 'number' && Number.isFinite(cand.baseScore) ? clamp01(cand.baseScore) : 0;
      if (baseScore <= 0) continue;
      const strength = effMinOverlap > 0 ? (effMinOverlap - scored.overlap) / effMinOverlap : 0;
      const magnitude = Math.min(effMaxPenalty * strength, baseScore);
      const delta = round6(-magnitude);
      if (delta === 0) continue;
      telemetry.penalizedCount += 1;
      telemetry.penaltySum = round6(telemetry.penaltySum + delta);
      telemetry.maxAbsDelta = Math.max(telemetry.maxAbsDelta, Math.abs(delta));
      proposals.push({
        type: 'rerank_score_delta',
        eventId: cand.eventId,
        delta,
        reason: 'cue_anchor_low_overlap_penalty'
      });
    }
    telemetry.zeroFingerprintRatio = telemetry.candidateCount > 0
      ? Math.round((telemetry.zeroFingerprintCount / telemetry.candidateCount) * 10000) / 10000
      : null;
    return proposals;
  }

  const module = Object.freeze({
    name: CUE_ANCHOR_MODULE_NAME,
    version: CUE_ANCHOR_MODULE_VERSION,
    costClass: 'ZERO_LLM',
    slots: Object.freeze(['S3_recall_rerank']),
    featureDeps: Object.freeze([]),
    trainedAgainstSnapshotDeps: Object.freeze([]),
    neutralDefaults: Object.freeze({}),
    initialParams: Object.freeze({ maxPenalty, minOverlap }),
    s3Rerank
  });

  return {
    module,
    telemetry,
    resetTelemetry,
    getTelemetry() {
      return deepCloneFrozen({ ...telemetry });
    }
  };
}
