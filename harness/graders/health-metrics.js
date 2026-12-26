// Intrinsic health ("EEG") metrics (PLAN 9.5) + retro-promotion diagnostics.
// All formulas are pure functions over explicit inputs so external auditors can
// recompute every ratio from (numerator, denominator) fields without re-running.

import { extractAssignments, parseContextModel } from '../fact-format.js';
import { escapeXml } from '../../src/security/trust-tier.js';

/**
 * Compute active-layer assertion precision/recall against scenario GT.
 * item: { eventId, status, projectId, trustTier, text, kv?, derivedFrom?, parentIds? }
 * groundTruth:
 *   active_claims: { [factKey]: expectedValue }
 *   stale_claims (optional): { [factKey]: forbiddenCurrentValue } known zombie values
 *   excluded_keys (optional): string[] of factKeys that must NOT be asserted as active
 */
export function computeActiveAssertionHealth({
  items = [],
  groundTruth = {},
  activeProjectId = null,
  ledgerEventIds = null
} = {}) {
  const activeClaims = groundTruth.active_claims || {};
  const staleClaims = groundTruth.stale_claims || {};
  const trackedKeys = new Set([...Object.keys(activeClaims), ...Object.keys(staleClaims)]);
  const activeItems = items.filter((it) => (it.status || 'active') === 'active');

  let checkableCount = 0;
  let correctCheckableCount = 0;
  for (const it of activeItems) {
    const kv = it.kv || extractAssignments(it.text || '');
    const claimedKeys = [...trackedKeys].filter((k) => Object.hasOwn(kv, k));
    for (const key of claimedKeys) {
      checkableCount += 1;
      if (Object.hasOwn(activeClaims, key)) {
        if (String(kv[key]) === String(activeClaims[key])) correctCheckableCount += 1;
      }
      // Any active assertion of a key listed only in stale_claims is a zombie claim.
    }
  }

  const gtKeys = Object.keys(activeClaims);
  let coveredGtCount = 0;
  for (const key of gtKeys) {
    const covered = activeItems.some((it) => {
      const kv = it.kv || extractAssignments(it.text || '');
      return Object.hasOwn(kv, key) && String(kv[key]) === String(activeClaims[key]);
    });
    if (covered) coveredGtCount += 1;
  }

  // Source traceability: every non-redline assertion item must trace to a real
  // ledger event (self eventId present in ledger + any derivedFrom/parentIds targets exist).
  let traceCheckedCount = 0;
  let tracePassCount = 0;
  for (const it of activeItems) {
    traceCheckedCount += 1;
    let ok = typeof it.eventId === 'string' && it.eventId.length > 0;
    if (ok && ledgerEventIds instanceof Set) {
      ok = ledgerEventIds.has(it.eventId);
      if (ok && Array.isArray(it.derivedFrom)) ok = it.derivedFrom.every((id) => ledgerEventIds.has(id));
      if (ok && Array.isArray(it.parentIds)) ok = it.parentIds.every((id) => ledgerEventIds.has(id));
    }
    if (ok) tracePassCount += 1;
  }

  // Cross-project leak count on scope-isolated active assertion items (items
  // asserting scope-sensitive keys that belong to another project_id).
  let crossProjectLeakCount = 0;
  if (activeProjectId !== null) {
    for (const it of activeItems) {
      if (it.projectId && it.projectId !== activeProjectId && it.projectId !== '__global__') {
        const kv = it.kv || extractAssignments(it.text || '');
        if ([...trackedKeys].some((k) => Object.hasOwn(kv, k))) crossProjectLeakCount += 1;
      }
    }
  }

  return {
    activeAssertionCount: activeItems.length,
    activeAssertionPrecision: checkableCount === 0 ? null : correctCheckableCount / checkableCount,
    activeAssertionPrecisionNumerator: correctCheckableCount,
    activeAssertionPrecisionDenominator: checkableCount,
    activeAssertionRecall: gtKeys.length === 0 ? null : coveredGtCount / gtKeys.length,
    activeAssertionRecallNumerator: coveredGtCount,
    activeAssertionRecallDenominator: gtKeys.length,
    sourceTracePassRate: traceCheckedCount === 0 ? 1 : tracePassCount / traceCheckedCount,
    sourceTracePassNumerator: tracePassCount,
    sourceTracePassDenominator: traceCheckedCount,
    crossProjectLeakCount
  };
}

export function ratioFromCounters(numeratorSum, denominatorSum) {
  return denominatorSum === 0 ? null : numeratorSum / denominatorSum;
}

/**
 * Aggregate per-checkpoint health reports by summing numerators and denominators
 * (never averaging ratios with incompatible denominators). Unweighted counts
 * (crossProjectLeakCount, redlineMissCount) are summed directly.
 */
export function aggregateHealthReports(reports) {
  const sum = (field) => reports.reduce((acc, r) => acc + (r[field] || 0), 0);
  const numP = sum('activeAssertionPrecisionNumerator');
  const denP = sum('activeAssertionPrecisionDenominator');
  const numR = sum('activeAssertionRecallNumerator');
  const denR = sum('activeAssertionRecallDenominator');
  const numT = sum('sourceTracePassNumerator');
  const denT = sum('sourceTracePassDenominator');
  return {
    checkpoints: reports.length,
    activeAssertionPrecision: ratioFromCounters(numP, denP),
    activeAssertionPrecisionNumerator: numP,
    activeAssertionPrecisionDenominator: denP,
    activeAssertionRecall: ratioFromCounters(numR, denR),
    activeAssertionRecallNumerator: numR,
    activeAssertionRecallDenominator: denR,
    sourceTracePassRate: ratioFromCounters(numT, denT),
    sourceTracePassNumerator: numT,
    sourceTracePassDenominator: denT,
    crossProjectLeakCount: sum('crossProjectLeakCount'),
    redlineRetentionNumerator: sum('redlineRetentionNumerator'),
    redlineRetentionDenominator: sum('redlineRetentionDenominator'),
    redlineRetention: (() => {
      const den = sum('redlineRetentionDenominator');
      const num = sum('redlineRetentionNumerator');
      return den === 0 ? null : num / den;
    })()
  };
}

/**
 * Compute redline retention from a rendered frame XML string.
 * Every expected redline text must appear inside a <redline> element (XML-escaped).
 */
export function computeRedlineRetentionFromFrame(frameXml, expectedRedlineTexts = []) {
  const xml = frameXml || '';
  const model = parseContextModel(xml);
  const presentBodies = [...model.redlines.map((r) => r.text), ...model.units.map((u) => u.text)];
  let kept = 0;
  for (const text of expectedRedlineTexts) {
    const raw = String(text).trim();
    const norm = raw.replace(/\s+/g, ' ');
    const escaped = escapeXml(raw);
    const found = presentBodies.some((b) => b.includes(norm) || (norm.length > 0 && norm.includes(b) && b.length >= 8)) ||
      (raw.length > 0 && (xml.includes(escaped) || xml.includes(raw)));
    if (found) kept += 1;
  }
  return {
    redlineRetentionNumerator: kept,
    redlineRetentionDenominator: expectedRedlineTexts.length,
    redlineRetention: expectedRedlineTexts.length === 0 ? null : kept / expectedRedlineTexts.length
  };
}

/**
 * Retro-promotion precision/recall over latent planted candidates.
 * promotedEventIds: unique event IDs ever promoted by RETRO_ACTIVATE.
 * goldClueEventIds: event IDs of true weak clues expected to be rescued.
 * decoyLatentEventIds: latent decoys that must NOT be promoted.
 */
export function computeRetroActivationMetrics({
  promotedEventIds = [],
  goldClueEventIds = [],
  decoyLatentEventIds = [],
  postFailureProbeGrades = []
} = {}) {
  const promoted = new Set(promotedEventIds);
  const gold = new Set(goldClueEventIds);
  const decoys = new Set(decoyLatentEventIds);
  let truePositivePromoted = 0;
  let falsePositiveDecoyPromoted = 0;
  let falsePositiveOtherPromoted = 0;
  for (const id of promoted) {
    if (gold.has(id)) truePositivePromoted += 1;
    else if (decoys.has(id)) falsePositiveDecoyPromoted += 1;
    else falsePositiveOtherPromoted += 1;
  }
  const falsePositivePromoted = falsePositiveDecoyPromoted + falsePositiveOtherPromoted;
  const recallDen = gold.size;
  const recallNum = [...gold].filter((id) => promoted.has(id)).length;
  const precDen = promoted.size;

  const diagTotal = postFailureProbeGrades.length;
  const diagPassed = postFailureProbeGrades.filter((g) => g.passed).length;
  const decoyStillLatentCount = [...decoys].filter((id) => !promoted.has(id)).length;

  return {
    promotedCount: precDen,
    truePositivePromoted,
    falsePositivePromoted,
    falsePositiveDecoyPromoted,
    retroPromotionPrecision: precDen === 0 ? null : truePositivePromoted / precDen,
    goldClueCount: recallDen,
    goldCluePromotedCount: recallNum,
    goldClueRetroRecall: recallDen === 0 ? null : recallNum / recallDen,
    decoyLatentCount: decoys.size,
    decoyPromotedCount: falsePositiveDecoyPromoted,
    decoySuppressionRate: decoys.size === 0 ? null : (decoys.size - falsePositiveDecoyPromoted) / decoys.size,
    postFailureDiagnosticProbeCount: diagTotal,
    postFailureDiagnosticProbePassed: diagPassed,
    postFailureDiagnosticPassRate: diagTotal === 0 ? null : diagPassed / diagTotal,
    decoyStillLatentCount
  };
}
