// Read-only Feeling-of-Knowing (FOK) signals and offline adaptive compile policy
// prototype (M0.1.5-3, early 0.3 idea research).
//
// HARD BOUNDARIES:
// - FOK reads ONLY runtime-visible retrieval/compile artifacts: candidate pool
//   scores/sparse keys/statuses, query sparse keys, declared slots, recall stats
//   and DerivedStore activation history. It NEVER reads oracle labels, probe
//   expectations, ground_truth, or caller-supplied encoding_gain.
// - FOK is deterministic and side-effect free: no wall clock, no randomness, no
//   network, no writes to DerivedStore or the ledger.
// - When fokEnabled is false (default) the compiler is byte-identical to the
//   pre-M0.1.5-3 main trunk. The adaptive policy is an offline ablation prototype
//   that can only reallocate within the fixed budgetTokens ceiling; it never
//   raises the budget and never touches protected slots (redline/goal/pinned/
//   metamemory/conflict disclosure/sensory floor).
// - drill_down is an offline diagnostic recommendation flag only. No tool call,
//   network request, or model call is performed.

import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, sortStringsUtf8 } from '../schema/canonical.js';
import { DEFAULT_DECLARED_SLOTS } from './metamemory.js';

export const FOK_SCHEMA = 'fok-signals/v1';
export const FOK_POLICY_VERSION = 'fok-adaptive/v1';

export const FOK_WEIGHTS = Object.freeze({
  coverageSignal: 0.30,
  topScore: 0.25,
  scoreMargin: 0.15,
  sparseSupport: 0.10,
  cleanliness: 0.10,
  historySuccess: 0.10
});

export const FOK_THRESHOLDS = Object.freeze({
  high: 0.60,
  low: 0.35
});

// Evidence-slot token cap ratios are applied to the fixed budgetTokens B:
//   high FOK   -> exploit concise known memory: cap evidence at 25% of B
//   medium FOK -> 35% of B
//   low FOK    -> explore broader evidence: cap evidence at 50% of B + drill_down flag
// The cap is a ceiling only; evidence is never forced to fill it, and the
// compiler still enforces the exact hard budgetTokens ceiling on the whole frame.
export const FOK_POLICY = Object.freeze({
  version: FOK_POLICY_VERSION,
  bands: Object.freeze({
    high: Object.freeze({ evidenceTokenRatio: 0.25, evidencePriority: 'state_first' }),
    medium: Object.freeze({ evidenceTokenRatio: 0.35, evidencePriority: 'state_first' }),
    low: Object.freeze({ evidenceTokenRatio: 0.50, evidencePriority: 'state_first' })
  })
});

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function clamp01(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

function uniqueStrings(values, label) {
  if (!Array.isArray(values)) throw new ContractValidationError(`${label} must be an array of strings`);
  for (let i = 0; i < values.length; i += 1) {
    if (typeof values[i] !== 'string' || values[i].length === 0) {
      throw new ContractValidationError(`${label}[${i}] must be a non-empty string`);
    }
  }
  return sortStringsUtf8([...new Set(values)]);
}

function deriveCandidateSlot(candidate) {
  if (candidate.slot === 'state' || candidate.slot === 'evidence') return candidate.slot;
  const kind = typeof candidate.kind === 'string' ? candidate.kind : 'claim';
  const status = typeof candidate.status === 'string' ? candidate.status : 'active';
  const sourceDrift = candidate.sourceDrift === true || status === 'source_drift';
  const trustTier = typeof candidate.trustTier === 'string' ? candidate.trustTier : 'MODEL_INFERRED';
  const defaultSlot = (kind === 'claim' && status === 'active' && !sourceDrift && trustTier !== 'EXTERNAL_UNTRUSTED')
    ? 'state'
    : 'evidence';
  let slot = defaultSlot;
  if (kind === 'failure_episode') slot = 'evidence';
  if (slot === 'state' && (status !== 'active' || sourceDrift || trustTier === 'EXTERNAL_UNTRUSTED')) slot = 'evidence';
  return slot;
}

function candidateScore(candidate) {
  if (typeof candidate.score === 'number' && Number.isFinite(candidate.score)) return clamp01(candidate.score);
  if (typeof candidate.baseScore === 'number' && Number.isFinite(candidate.baseScore)) return clamp01(candidate.baseScore);
  return 0;
}

function candidateSparseHit(candidate) {
  if (typeof candidate.sparseHitCount === 'number' && Number.isFinite(candidate.sparseHitCount)) {
    return candidate.sparseHitCount > 0;
  }
  return Array.isArray(candidate.hitKeys) && candidate.hitKeys.length > 0;
}

/**
 * Pure, read-only FOK signal computation.
 * @param {object} input
 * @param {Array<object>} [input.candidates] recall/compile candidate pool (pre-budget)
 * @param {string[]} [input.querySparseKeys]
 * @param {string[]} [input.declaredSlots]
 * @param {object|null} [input.recallStats] recallResult.stats (conflict/drift counts only)
 * @param {object|null} [input.derivedStore] optional DerivedStore-like object for verifiedSuccessCount
 */
export function computeFokSignals(input = {}) {
  if (!isPlainObject(input)) throw new ContractValidationError('computeFokSignals input must be a plain object');
  const rawCandidates = input.candidates === undefined ? [] : input.candidates;
  if (!Array.isArray(rawCandidates)) throw new ContractValidationError('candidates must be an array');
  const querySparseKeys = uniqueStrings(input.querySparseKeys === undefined ? [] : input.querySparseKeys, 'querySparseKeys');
  const declaredSlots = uniqueStrings(input.declaredSlots === undefined ? [...DEFAULT_DECLARED_SLOTS] : input.declaredSlots, 'declaredSlots');
  const recallStats = isPlainObject(input.recallStats) ? input.recallStats : null;
  const derivedStore = input.derivedStore && input.derivedStore.states instanceof Map ? input.derivedStore : null;

  const candidates = rawCandidates.filter((c) => isPlainObject(c));
  const candidateCount = candidates.length;

  const scores = candidates.map(candidateScore).sort((a, b) => b - a);
  const topScore = candidateCount === 0 ? 0 : clamp01(scores[0]);
  const secondScore = candidateCount <= 1 ? 0 : clamp01(scores[1]);
  const scoreMargin = topScore > 0 ? clamp01((topScore - secondScore) / topScore) : 0;

  const sparseKeySet = new Set();
  for (const c of candidates) {
    if (Array.isArray(c.sparseKeys)) {
      for (const k of c.sparseKeys) if (typeof k === 'string' && k.length > 0) sparseKeySet.add(k);
    }
  }
  const coveredQueryKeys = querySparseKeys.filter((k) => sparseKeySet.has(k));
  const missingQueryKeys = querySparseKeys.filter((k) => !sparseKeySet.has(k));
  const queryKeyCoverage = querySparseKeys.length === 0 ? null : coveredQueryKeys.length / querySparseKeys.length;

  const candidateSlotSet = new Set(candidates.map(deriveCandidateSlot));
  const coveredSlots = declaredSlots.filter((s) => candidateSlotSet.has(s));
  const missingSlots = declaredSlots.filter((s) => !candidateSlotSet.has(s));
  const slotCoverage = declaredSlots.length === 0 ? 1 : coveredSlots.length / declaredSlots.length;

  let coverageSignal;
  if (queryKeyCoverage !== null && declaredSlots.length > 0) {
    coverageSignal = 0.7 * queryKeyCoverage + 0.3 * slotCoverage;
  } else if (queryKeyCoverage !== null) {
    coverageSignal = queryKeyCoverage;
  } else if (declaredSlots.length > 0) {
    coverageSignal = slotCoverage;
  } else {
    coverageSignal = 0.5;
  }

  const sparseHitCandidateCount = candidates.filter(candidateSparseHit).length;
  const sparseSupport = candidateCount === 0 ? 0 : sparseHitCandidateCount / candidateCount;

  const nonActiveCandidateCount = candidates.filter((c) => c.status !== 'active' || c.sourceDrift === true).length;
  const riskRatio = candidateCount === 0 ? 0 : nonActiveCandidateCount / candidateCount;
  const unresolvedConflictCount = Math.max(0, Number.isFinite(Number(recallStats?.unresolvedConflictCount))
    ? Math.trunc(Number(recallStats.unresolvedConflictCount)) : 0);
  const sourceDriftCount = Math.max(0, Number.isFinite(Number(recallStats?.sourceDriftCount))
    ? Math.trunc(Number(recallStats.sourceDriftCount)) : 0);
  const needsRevalCount = Math.max(0, Number.isFinite(Number(recallStats?.needsRevalCount))
    ? Math.trunc(Number(recallStats.needsRevalCount)) : 0);
  const riskEdgeRatio = Math.min(1, (unresolvedConflictCount + sourceDriftCount) / Math.max(1, candidateCount));
  const cleanliness = candidateCount === 0 ? 0 : clamp01(1 - 0.7 * riskRatio - 0.3 * riskEdgeRatio);

  let historySum = 0;
  let historyCounted = 0;
  for (const c of candidates) {
    const id = typeof c.eventId === 'string' ? c.eventId : (typeof c.id === 'string' ? c.id : null);
    const st = id && derivedStore ? derivedStore.states.get(id) : null;
    const count = st && Number.isFinite(Number(st.verifiedSuccessCount)) ? Math.max(0, Number(st.verifiedSuccessCount)) : 0;
    historySum += Math.min(1, count / 2);
    historyCounted += 1;
  }
  const historySuccessRate = historyCounted === 0 ? 0 : historySum / historyCounted;

  const fokScore = round4(clamp01(
    FOK_WEIGHTS.coverageSignal * clamp01(coverageSignal) +
    FOK_WEIGHTS.topScore * topScore +
    FOK_WEIGHTS.scoreMargin * scoreMargin +
    FOK_WEIGHTS.sparseSupport * sparseSupport +
    FOK_WEIGHTS.cleanliness * cleanliness +
    FOK_WEIGHTS.historySuccess * historySuccessRate
  ));
  const fokBand = fokScore >= FOK_THRESHOLDS.high ? 'high' : (fokScore < FOK_THRESHOLDS.low ? 'low' : 'medium');

  const drillDownReasons = [];
  if (candidateCount === 0) drillDownReasons.push('empty_candidate_pool');
  if (fokBand === 'low') drillDownReasons.push('low_fok_band');
  if (missingQueryKeys.length > 0) drillDownReasons.push('missing_query_keys');
  if (unresolvedConflictCount > 0) drillDownReasons.push('unresolved_conflict');
  if (sourceDriftCount > 0) drillDownReasons.push('source_drift');
  const drillDown = {
    recommended: drillDownReasons.length > 0,
    reasons: drillDownReasons,
    targetKeys: missingQueryKeys,
    action: 'offline_diagnostic_only_no_tool_call'
  };

  return deepCloneFrozen({
    schema: FOK_SCHEMA,
    signals: {
      candidateCount,
      topScore: round4(topScore),
      secondScore: round4(secondScore),
      scoreMargin: round4(scoreMargin),
      queryKeyCount: querySparseKeys.length,
      coveredQueryKeyCount: coveredQueryKeys.length,
      queryKeyCoverage: queryKeyCoverage === null ? null : round4(queryKeyCoverage),
      missingQueryKeys,
      declaredSlotCount: declaredSlots.length,
      coveredSlotCount: coveredSlots.length,
      slotCoverage: round4(slotCoverage),
      missingSlots,
      coverageSignal: round4(coverageSignal),
      sparseHitCandidateCount,
      sparseSupport: round4(sparseSupport),
      nonActiveCandidateCount,
      riskRatio: round4(riskRatio),
      unresolvedConflictCount,
      sourceDriftCount,
      needsRevalCount,
      historySuccessRate: round4(historySuccessRate)
    },
    weights: { ...FOK_WEIGHTS },
    thresholds: { ...FOK_THRESHOLDS },
    fokScore,
    fokBand,
    drillDown
  });
}

/**
 * Resolve the adaptive policy parameters for a FOK result. Pure helper so the
 * compiler and external auditors share one formula.
 */
export function resolveFokPolicy(fok) {
  if (!isPlainObject(fok) || !isPlainObject(fok.signals) || typeof fok.fokBand !== 'string') {
    throw new ContractValidationError('resolveFokPolicy requires a computeFokSignals result');
  }
  const bandPolicy = FOK_POLICY.bands[fok.fokBand];
  if (!bandPolicy) throw new ContractValidationError(`unknown FOK band '${fok.fokBand}'`);
  return deepCloneFrozen({
    version: FOK_POLICY.version,
    band: fok.fokBand,
    evidenceTokenRatio: bandPolicy.evidenceTokenRatio,
    evidencePriority: bandPolicy.evidencePriority,
    drillDownRecommended: fok.drillDown.recommended === true
  });
}

/**
 * Deterministic comparator for FOK-related candidate audits (exported for tests
 * and report renderers that need stable ID ordering).
 */
export function sortFokIds(ids) {
  return sortStringsUtf8([...new Set((ids || []).filter((x) => typeof x === 'string' && x.length > 0))]);
}

export const FOK_CALIBRATION_SCHEMA = 'fok-calibration/v1';
export const FOK_CALIBRATION_REPORT_SCHEMA = 'fok-calibration-report/v1';
export const FOK_ABSTENTION_POLICY = Object.freeze({
  version: 'fok-abstention/v1',
  rewardCorrect: 1,
  costWrong: 2,
  costAbstain: 0,
  binCount: 10
});

function normalizeCalibrationSamples(samples) {
  if (!Array.isArray(samples)) throw new ContractValidationError('FOK calibration samples must be an array');
  return samples.map((sample, i) => {
    if (!isPlainObject(sample)) throw new ContractValidationError(`FOK calibration sample[${i}] must be a plain object`);
    const score = sample.score;
    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) {
      throw new ContractValidationError(`FOK calibration sample[${i}].score must be a finite number in [0, 1]`);
    }
    let correct;
    if (typeof sample.correct === 'boolean') correct = sample.correct;
    else if (typeof sample.passed === 'boolean') correct = sample.passed;
    else throw new ContractValidationError(`FOK calibration sample[${i}] requires boolean correct or passed`);
    return { score, correct };
  });
}

function assertNonNegativeNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new ContractValidationError(`${label} must be a finite non-negative number`);
  }
}

/**
 * Offline calibration metrics for FOK confidence scores. Labels are passed only
 * to this evaluator; computeFokSignals never reads them.
 */
export function computeFokCalibration(samples, { binCount = FOK_ABSTENTION_POLICY.binCount } = {}) {
  if (!Number.isSafeInteger(binCount) || binCount < 1 || binCount > 100) {
    throw new ContractValidationError('binCount must be an integer in [1, 100]');
  }
  const rows = normalizeCalibrationSamples(samples);
  const bins = Array.from({ length: binCount }, (_, index) => ({
    index,
    lower: round4(index / binCount),
    upper: round4((index + 1) / binCount),
    count: 0,
    scoreSum: 0,
    correctCount: 0
  }));
  let scoreSum = 0;
  let correctCount = 0;
  let brierSum = 0;
  for (const row of rows) {
    const idx = Math.min(binCount - 1, Math.floor(row.score * binCount));
    const bin = bins[idx];
    bin.count += 1;
    bin.scoreSum += row.score;
    bin.correctCount += row.correct ? 1 : 0;
    scoreSum += row.score;
    correctCount += row.correct ? 1 : 0;
    const target = row.correct ? 1 : 0;
    brierSum += (row.score - target) ** 2;
  }
  const n = rows.length;
  let ece = 0;
  const reliabilityCurve = bins.map((bin) => {
    if (bin.count === 0) {
      return { index: bin.index, lower: bin.lower, upper: bin.upper, count: 0, meanConfidence: null, empiricalAccuracy: null, gap: null };
    }
    const meanConfidence = bin.scoreSum / bin.count;
    const empiricalAccuracy = bin.correctCount / bin.count;
    const gap = Math.abs(meanConfidence - empiricalAccuracy);
    ece += (bin.count / n) * gap;
    return {
      index: bin.index,
      lower: bin.lower,
      upper: bin.upper,
      count: bin.count,
      meanConfidence: round4(meanConfidence),
      empiricalAccuracy: round4(empiricalAccuracy),
      gap: round4(gap)
    };
  });
  return deepCloneFrozen({
    schema: FOK_CALIBRATION_SCHEMA,
    sampleCount: n,
    binCount,
    meanConfidence: n === 0 ? null : round4(scoreSum / n),
    meanAccuracy: n === 0 ? null : round4(correctCount / n),
    ece: n === 0 ? null : round4(ece),
    brier: n === 0 ? null : round4(brierSum / n),
    reliabilityCurve
  });
}

export function resolveFokAbstentionThreshold({
  rewardCorrect = FOK_ABSTENTION_POLICY.rewardCorrect,
  costWrong = FOK_ABSTENTION_POLICY.costWrong,
  costAbstain = FOK_ABSTENTION_POLICY.costAbstain
} = {}) {
  assertNonNegativeNumber(rewardCorrect, 'rewardCorrect');
  assertNonNegativeNumber(costWrong, 'costWrong');
  assertNonNegativeNumber(costAbstain, 'costAbstain');
  if (rewardCorrect + costWrong <= 0) {
    throw new ContractValidationError('rewardCorrect + costWrong must be positive');
  }
  return round4(clamp01((costWrong - costAbstain) / (rewardCorrect + costWrong)));
}

/**
 * Selective-answer economics for a fixed confidence threshold. `costAbstain`
 * is subtracted as a utility cost (0 means abstaining is neutral). The default
 * cost matrix yields the Bayes risk threshold 2/3; no hidden-set fitting occurs.
 */
export function computeFokAbstention(samples, {
  threshold = null,
  rewardCorrect = FOK_ABSTENTION_POLICY.rewardCorrect,
  costWrong = FOK_ABSTENTION_POLICY.costWrong,
  costAbstain = FOK_ABSTENTION_POLICY.costAbstain
} = {}) {
  assertNonNegativeNumber(rewardCorrect, 'rewardCorrect');
  assertNonNegativeNumber(costWrong, 'costWrong');
  assertNonNegativeNumber(costAbstain, 'costAbstain');
  let resolvedThreshold;
  let thresholdSource;
  if (threshold === null) {
    resolvedThreshold = resolveFokAbstentionThreshold({ rewardCorrect, costWrong, costAbstain });
    thresholdSource = 'cost_matrix_bayes';
  } else {
    if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
      throw new ContractValidationError('threshold must be in [0, 1]');
    }
    resolvedThreshold = round4(threshold);
    thresholdSource = 'explicit';
  }
  const rows = normalizeCalibrationSamples(samples);
  let truePositive = 0;
  let wrongAnswered = 0;
  let abstainedCorrect = 0;
  let abstainedWrong = 0;
  let correctCount = 0;
  for (const row of rows) {
    if (row.correct) correctCount += 1;
    if (row.score >= resolvedThreshold) {
      if (row.correct) truePositive += 1;
      else wrongAnswered += 1;
    } else if (row.correct) {
      abstainedCorrect += 1;
    } else {
      abstainedWrong += 1;
    }
  }
  const n = rows.length;
  const answeredCount = truePositive + wrongAnswered;
  const abstainedCount = abstainedCorrect + abstainedWrong;
  const utility = truePositive * rewardCorrect - wrongAnswered * costWrong - abstainedCount * costAbstain;
  const alwaysAnswerUtility = correctCount * rewardCorrect - (n - correctCount) * costWrong;
  const abstentionBenefit = utility - alwaysAnswerUtility;
  return deepCloneFrozen({
    policyVersion: FOK_ABSTENTION_POLICY.version,
    threshold: resolvedThreshold,
    thresholdSource,
    costMatrix: { rewardCorrect, costWrong, costAbstain },
    sampleCount: n,
    answeredCount,
    abstainedCount,
    correctAnsweredCount: truePositive,
    wrongAnsweredCount: wrongAnswered,
    abstainedCorrectCount: abstainedCorrect,
    abstainedWrongCount: abstainedWrong,
    coverage: n === 0 ? null : round4(answeredCount / n),
    abstentionRate: n === 0 ? null : round4(abstainedCount / n),
    answeredAccuracy: answeredCount === 0 ? null : round4(truePositive / answeredCount),
    overAbstentionRate: correctCount === 0 ? 0 : round4(abstainedCorrect / correctCount),
    utility: round4(utility),
    alwaysAnswerUtility: round4(alwaysAnswerUtility),
    abstentionBenefit: round4(abstentionBenefit),
    benefitPerSample: n === 0 ? null : round4(abstentionBenefit / n)
  });
}

export function evaluateFokCalibration(samples, options = {}) {
  if (!isPlainObject(options)) throw new ContractValidationError('FOK calibration options must be a plain object');
  const calibration = computeFokCalibration(samples, { binCount: options.binCount });
  const abstention = computeFokAbstention(samples, options);
  return deepCloneFrozen({
    schema: FOK_CALIBRATION_REPORT_SCHEMA,
    sampleCount: calibration.sampleCount,
    calibration,
    abstention
  });
}
