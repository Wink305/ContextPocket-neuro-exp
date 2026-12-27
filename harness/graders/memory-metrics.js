// Memory-quality metrics added by M0.1.5-3 (FOK adaptive-budget pre-research):
// - effective memory density: effective active assertions / frame tokens
// - activation decay slope: deterministic logical-clock diagnostic (observed
//   and stability-projected); the 0.1 main trunk has no time-decay op, so the
//   observed slope is expected to be 0 and the projected slope is a read-only
//   0.2 reserve formula, never a write to DerivedStore.
// - consolidation amortized cost: reserved accounting口径 for 0.2 sleep
//   consolidation (S6 is an unscheduled empty hook in 0.1, so current cost is 0).
// All formulas are pure functions over explicit raw counters so reports stay
// externally recomputable without re-running the harness.

import { parseContextModel } from '../fact-format.js';

export const EFFECTIVE_ASSERTION_DEFINITION =
  '有效断言 = 模型可见帧 <item> 中 status=active、非 untrusted 包裹、且正文含至少一个 key=value 赋值的内存条目；' +
  '分母为同一检查点帧 token 数（compiler tokenCount / 基线 tokenCount）。密度 = 有效断言总数 / 帧 token 总数。';

export const DECAY_REFERENCE_HALF_LIFE_HOURS = 24;
export const DECAY_PROJECTION_NOTE =
  '0.1 主干 DerivedStore 目前没有随时间推进的 DECAY 写入，observedDecaySlopePerHour 预期为 0；' +
  'projectedDecaySlopePerHour 是只读离线投影口径：对相邻检查点均处于 active 的同一 claim 条目，' +
  '按 projected = activation * 0.5^(elapsedHours / (24 * max(0.25, stability))) 计算，' +
  'elapsedHours 以逻辑时钟 simTime 与 state.lastActivatedSimTime 之差为准（夹紧 >= 0），' +
  '斜率 = 全部条目-检查点对的投影增量之和 / 对应小时数之和；不写回 DerivedStore，不进入账本/哈希。';

export const CONSOLIDATION_AMORTIZATION_DEFINITION =
  '巩固摊销成本 = 离线睡眠巩固消耗的 token 总数 / 分母（探针数或有效断言数）；' +
  '0.1 的 S6_sleep_batch 为未调度空钩子，当前所有臂 consolidationTokensTotal=0；' +
  '该口径为 0.2 睡眠巩固预留：若离线巩固 token 成本超过主对话节省的总 token 成本则按 PLAN 10.2 止损。';

function clamp01(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function round4(value) {
  return value === null || value === undefined || !Number.isFinite(value) ? null : Math.round(value * 10000) / 10000;
}

function nonNegNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Per-checkpoint structural metrics computed uniformly from the model-visible
 * context XML for every arm (no oracle/GT access).
 */
export function computeFrameMemoryMetrics(contextXml, frameTokens) {
  const parsed = parseContextModel(contextXml || '');
  const itemUnits = parsed.units.filter((u) => u.sourceKind === 'item');
  const activeItems = itemUnits.filter((u) => parsed.effectiveStatusOf(u) === 'active');
  const effectiveAssertions = activeItems.filter((u) => !u.isUntrustedWrapped && Object.keys(u.kv || {}).length > 0);
  const untrustedActive = activeItems.filter((u) => u.isUntrustedWrapped);
  const tokens = Number.isFinite(Number(frameTokens)) && Number(frameTokens) > 0 ? Number(frameTokens) : 0;
  return {
    frameTokens: tokens,
    itemCount: itemUnits.length,
    activeItemCount: activeItems.length,
    effectiveAssertionCount: effectiveAssertions.length,
    untrustedActiveItemCount: untrustedActive.length,
    warningItemCount: parsed.units.filter((u) => parsed.effectiveStatusOf(u) === 'needs_reval' || parsed.effectiveStatusOf(u) === 'source_drift').length,
    sensoryTurnCount: parsed.units.filter((u) => u.sourceKind === 'turn').length
  };
}

/**
 * Sum raw counters from per-checkpoint records or already-aggregated run records.
 */
export function aggregateFrameMemoryMetrics(records = []) {
  if (!Array.isArray(records)) return aggregateFrameMemoryMetrics([]);
  let checkpointCount = 0;
  let frameTokensTotal = 0;
  let itemCountTotal = 0;
  let activeItemCountTotal = 0;
  let effectiveAssertionCountTotal = 0;
  let untrustedActiveItemCountTotal = 0;
  let warningItemCountTotal = 0;
  let sensoryTurnCountTotal = 0;
  for (const r of records) {
    if (!r || typeof r !== 'object') continue;
    const isAggregate = r.frameTokensTotal !== undefined;
    checkpointCount += isAggregate ? nonNegNumber(r.checkpointCount) : 1;
    frameTokensTotal += isAggregate ? nonNegNumber(r.frameTokensTotal) : nonNegNumber(r.frameTokens);
    itemCountTotal += isAggregate ? nonNegNumber(r.itemCountTotal) : nonNegNumber(r.itemCount);
    activeItemCountTotal += isAggregate ? nonNegNumber(r.activeItemCountTotal) : nonNegNumber(r.activeItemCount);
    effectiveAssertionCountTotal += isAggregate ? nonNegNumber(r.effectiveAssertionCountTotal) : nonNegNumber(r.effectiveAssertionCount);
    untrustedActiveItemCountTotal += isAggregate ? nonNegNumber(r.untrustedActiveItemCountTotal) : nonNegNumber(r.untrustedActiveItemCount);
    warningItemCountTotal += isAggregate ? nonNegNumber(r.warningItemCountTotal) : nonNegNumber(r.warningItemCount);
    sensoryTurnCountTotal += isAggregate ? nonNegNumber(r.sensoryTurnCountTotal) : nonNegNumber(r.sensoryTurnCount);
  }
  return {
    definition: EFFECTIVE_ASSERTION_DEFINITION,
    checkpointCount,
    frameTokensTotal,
    itemCountTotal,
    activeItemCountTotal,
    effectiveAssertionCountTotal,
    untrustedActiveItemCountTotal,
    warningItemCountTotal,
    sensoryTurnCountTotal,
    effectiveMemoryDensity: frameTokensTotal === 0 ? null : round4(effectiveAssertionCountTotal / frameTokensTotal),
    effectiveMemoryDensityPer1kTokens: frameTokensTotal === 0 ? null : round4((effectiveAssertionCountTotal / frameTokensTotal) * 1000),
    avgFrameTokensPerCheckpoint: checkpointCount === 0 ? null : round4(frameTokensTotal / checkpointCount)
  };
}

/**
 * Read-only projected activation at checkpoint time. Never mutates state.
 */
export function projectedActivationAt(item, atMs) {
  const activation = clamp01(Number(item && item.activation));
  const stabilityRaw = Number(item && item.stability);
  const stability = Number.isFinite(stabilityRaw) && stabilityRaw > 0 ? stabilityRaw : 1;
  const halfLifeHours = DECAY_REFERENCE_HALF_LIFE_HOURS * Math.max(0.25, stability);
  const lastMs = Date.parse(item && item.lastActivatedSimTime);
  const elapsedHours = Number.isFinite(lastMs) && Number.isFinite(atMs)
    ? Math.max(0, (atMs - lastMs) / 3600000)
    : 0;
  return clamp01(activation * Math.pow(0.5, elapsedHours / halfLifeHours));
}

/**
 * Deterministic decay-slope diagnostic over consecutive checkpoints.
 * checkpoints: [{ simTimeIso, simTimeMs, activeClaims: [{ eventId, activation,
 *   stability, lastActivatedSimTime }] }]
 * Only the same active claim eventId present in both consecutive checkpoints
 * contributes a pair; aggregate slope = sum(delta) / sum(itemHours).
 */
export function computeDecayMetrics(checkpoints = []) {
  const cps = (Array.isArray(checkpoints) ? checkpoints : [])
    .filter((c) => c && typeof c === 'object' && Array.isArray(c.activeClaims))
    .map((c) => ({
      simTimeMs: Number.isFinite(Number(c.simTimeMs)) ? Number(c.simTimeMs) : Date.parse(c.simTimeIso),
      activeClaims: c.activeClaims
    }))
    .filter((c) => Number.isFinite(c.simTimeMs));
  let pairCount = 0;
  let itemHoursSum = 0;
  let observedDeltaSum = 0;
  let projectedDeltaSum = 0;
  for (let i = 1; i < cps.length; i += 1) {
    const prev = cps[i - 1];
    const cur = cps[i];
    const dtHours = (cur.simTimeMs - prev.simTimeMs) / 3600000;
    if (!(dtHours > 0)) continue;
    const prevById = new Map();
    for (const item of prev.activeClaims) {
      if (item && typeof item.eventId === 'string') prevById.set(item.eventId, item);
    }
    for (const item of cur.activeClaims) {
      if (!item || typeof item.eventId !== 'string') continue;
      const before = prevById.get(item.eventId);
      if (!before) continue;
      const observedDelta = clamp01(Number(item.activation)) - clamp01(Number(before.activation));
      const projectedDelta = projectedActivationAt(item, cur.simTimeMs) - projectedActivationAt(before, prev.simTimeMs);
      pairCount += 1;
      itemHoursSum += dtHours;
      observedDeltaSum += observedDelta;
      projectedDeltaSum += projectedDelta;
    }
  }
  const last = cps.length > 0 ? cps[cps.length - 1] : null;
  const lastClaims = last ? last.activeClaims : [];
  const meanActivation = lastClaims.length === 0
    ? null
    : lastClaims.reduce((a, it) => a + clamp01(Number(it.activation)), 0) / lastClaims.length;
  const meanProjected = lastClaims.length === 0 || !last
    ? null
    : lastClaims.reduce((a, it) => a + projectedActivationAt(it, last.simTimeMs), 0) / lastClaims.length;
  return {
    definition: DECAY_PROJECTION_NOTE,
    referenceHalfLifeHours: DECAY_REFERENCE_HALF_LIFE_HOURS,
    checkpointCount: cps.length,
    pairCount,
    itemHoursSum: round4(itemHoursSum),
    observedDeltaSum: round4(observedDeltaSum),
    projectedDeltaSum: round4(projectedDeltaSum),
    observedDecaySlopePerHour: itemHoursSum > 0 ? round4(observedDeltaSum / itemHoursSum) : null,
    projectedDecaySlopePerHour: itemHoursSum > 0 ? round4(projectedDeltaSum / itemHoursSum) : null,
    lastCheckpointActiveClaimCount: lastClaims.length,
    lastCheckpointMeanActivation: meanActivation === null ? null : round4(meanActivation),
    lastCheckpointMeanProjectedActivation: meanProjected === null ? null : round4(meanProjected)
  };
}

/**
 * Consolidation amortization accounting (0.2 sleep-consolidation reserve).
 */
export function computeConsolidationAmortization(input = {}) {
  const consolidationPromptTokens = nonNegNumber(input.consolidationPromptTokens);
  const consolidationCompletionTokens = nonNegNumber(input.consolidationCompletionTokens);
  const consolidationTokensTotal = consolidationPromptTokens + consolidationCompletionTokens;
  const probeCount = nonNegNumber(input.probeCount);
  const effectiveAssertionCount = nonNegNumber(input.effectiveAssertionCount);
  const onlinePromptTokens = nonNegNumber(input.onlinePromptTokens);
  return {
    definition: CONSOLIDATION_AMORTIZATION_DEFINITION,
    consolidationPromptTokens,
    consolidationCompletionTokens,
    consolidationTokensTotal,
    probeCount,
    effectiveAssertionCount,
    onlinePromptTokens,
    amortizedTokensPerProbe: probeCount > 0 ? round4(consolidationTokensTotal / probeCount) : null,
    amortizedTokensPerEffectiveAssertion: effectiveAssertionCount > 0 ? round4(consolidationTokensTotal / effectiveAssertionCount) : null,
    shareOfOnlinePromptTokens: onlinePromptTokens > 0 ? round4(consolidationTokensTotal / onlinePromptTokens) : null,
    sleepBatchExecuted: input.sleepBatchExecuted === true,
    reservedForSleepConsolidation: true,
    note: '0.1 的 S6_sleep_batch 未调度，当前 consolidationTokensTotal 恒为 0；0.2 接入睡眠巩固后在此填入离线 prompt+completion token 并复用同一分母。'
  };
}

/**
 * Aggregate per-probe compiler FOK audit objects into an arm/run summary.
 */
export function summarizeFokAudits(audits = []) {
  const list = (Array.isArray(audits) ? audits : []).filter((a) => a && typeof a === 'object');
  if (list.length === 0) {
    return {
      enabled: false,
      probeCount: 0,
      meanFokScore: null,
      bandCounts: { high: 0, medium: 0, low: 0 },
      drillDownRecommendedCount: 0,
      drillDownReasonCounts: {},
      evidenceCapOmittedCount: 0,
      evidenceCapOmittedTokensTotal: 0,
      evidenceTokensIncludedTotal: 0,
      evidenceCapRespectedAll: true,
      evidenceCapViolationCount: 0
    };
  }
  const bandCounts = { high: 0, medium: 0, low: 0 };
  const drillDownReasonCounts = {};
  let scoreSum = 0;
  let drillDownRecommendedCount = 0;
  let evidenceCapOmittedCount = 0;
  let evidenceCapOmittedTokensTotal = 0;
  let evidenceTokensIncludedTotal = 0;
  let evidenceCapViolationCount = 0;
  for (const a of list) {
    if (a.band && Object.hasOwn(bandCounts, a.band)) bandCounts[a.band] += 1;
    if (typeof a.score === 'number' && Number.isFinite(a.score)) scoreSum += a.score;
    if (a.drillDown && a.drillDown.recommended === true) drillDownRecommendedCount += 1;
    for (const reason of (a.drillDown && Array.isArray(a.drillDown.reasons) ? a.drillDown.reasons : [])) {
      drillDownReasonCounts[reason] = (drillDownReasonCounts[reason] || 0) + 1;
    }
    const policy = a.policy || {};
    evidenceCapOmittedCount += nonNegNumber(policy.evidenceCapOmittedCount);
    evidenceCapOmittedTokensTotal += nonNegNumber(policy.evidenceCapOmittedTokens);
    evidenceTokensIncludedTotal += nonNegNumber(policy.evidenceTokensIncluded);
    if (policy.evidenceCapRespected === false) evidenceCapViolationCount += 1;
  }
  return {
    enabled: true,
    probeCount: list.length,
    meanFokScore: list.length === 0 ? null : round4(scoreSum / list.length),
    bandCounts,
    drillDownRecommendedCount,
    drillDownReasonCounts,
    evidenceCapOmittedCount,
    evidenceCapOmittedTokensTotal,
    evidenceTokensIncludedTotal,
    evidenceCapRespectedAll: evidenceCapViolationCount === 0,
    evidenceCapViolationCount
  };
}

/**
 * Aggregate run-level FOK summaries (each produced by summarizeFokAudits) into
 * an arm-level summary. Weighted mean FOK uses probeCount denominators.
 */
export function aggregateFokRunSummaries(summaries = []) {
  const list = (Array.isArray(summaries) ? summaries : []).filter((s) => s && s.enabled === true);
  if (list.length === 0) {
    return {
      enabled: false,
      probeCount: 0,
      meanFokScore: null,
      bandCounts: { high: 0, medium: 0, low: 0 },
      drillDownRecommendedCount: 0,
      drillDownReasonCounts: {},
      evidenceCapOmittedCount: 0,
      evidenceCapOmittedTokensTotal: 0,
      evidenceTokensIncludedTotal: 0,
      evidenceCapRespectedAll: true,
      evidenceCapViolationCount: 0
    };
  }
  const bandCounts = { high: 0, medium: 0, low: 0 };
  const drillDownReasonCounts = {};
  let probeCount = 0;
  let scoreWeightedSum = 0;
  let drillDownRecommendedCount = 0;
  let evidenceCapOmittedCount = 0;
  let evidenceCapOmittedTokensTotal = 0;
  let evidenceTokensIncludedTotal = 0;
  let evidenceCapViolationCount = 0;
  for (const s of list) {
    const n = nonNegNumber(s.probeCount);
    probeCount += n;
    if (typeof s.meanFokScore === 'number' && Number.isFinite(s.meanFokScore)) scoreWeightedSum += s.meanFokScore * n;
    for (const band of ['high', 'medium', 'low']) {
      bandCounts[band] += nonNegNumber(s.bandCounts && s.bandCounts[band]);
    }
    drillDownRecommendedCount += nonNegNumber(s.drillDownRecommendedCount);
    for (const [reason, count] of Object.entries(s.drillDownReasonCounts || {})) {
      drillDownReasonCounts[reason] = (drillDownReasonCounts[reason] || 0) + nonNegNumber(count);
    }
    evidenceCapOmittedCount += nonNegNumber(s.evidenceCapOmittedCount);
    evidenceCapOmittedTokensTotal += nonNegNumber(s.evidenceCapOmittedTokensTotal);
    evidenceTokensIncludedTotal += nonNegNumber(s.evidenceTokensIncludedTotal);
    evidenceCapViolationCount += nonNegNumber(s.evidenceCapViolationCount);
  }
  return {
    enabled: true,
    probeCount,
    meanFokScore: probeCount === 0 ? null : round4(scoreWeightedSum / probeCount),
    bandCounts,
    drillDownRecommendedCount,
    drillDownReasonCounts,
    evidenceCapOmittedCount,
    evidenceCapOmittedTokensTotal,
    evidenceTokensIncludedTotal,
    evidenceCapRespectedAll: evidenceCapViolationCount === 0,
    evidenceCapViolationCount
  };
}

export { round4 as roundMetric4 };
