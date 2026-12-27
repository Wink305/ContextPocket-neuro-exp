import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  FOK_SCHEMA,
  FOK_POLICY_VERSION,
  FOK_THRESHOLDS,
  FOK_WEIGHTS,
  computeFokSignals,
  resolveFokPolicy
} from '../src/workspace/fok.js';
import { compile, estimateTokens } from '../src/workspace/compiler.js';
import { createRuntime } from '../src/runtime.js';
import { createClock } from '../src/clock.js';
import {
  computeFrameMemoryMetrics,
  aggregateFrameMemoryMetrics,
  computeDecayMetrics,
  projectedActivationAt,
  computeConsolidationAmortization,
  summarizeFokAudits,
  aggregateFokRunSummaries
} from '../harness/graders/memory-metrics.js';
import {
  resolveArmsForScenario,
  runScenarioOnArm
} from '../harness/scenario-runner.js';
import { buildAggregateReport, renderReportMarkdown, renderReportCsv } from '../harness/report.js';
import { generateS3Scenario, S3_SEED_BASE } from '../scenarios/s3-latent-retro/generator.js';

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

function makeFokCandidates() {
  const longEvidence = '历史旁证条目正文内容，用于占用证据槽预算并验证 FOK 上限裁剪。'.repeat(8);
  return [
    {
      eventId: 'evt_state_1',
      kind: 'claim',
      content: '主配置 key:alpha = VALUE_ALPHA 。',
      trustTier: 'USER_VERIFIED',
      status: 'active',
      score: 0.95,
      sparseKeys: ['topic:alpha'],
      sparseHitCount: 1
    },
    ...Array.from({ length: 6 }, (_, i) => ({
      eventId: `evt_ev_${i}`,
      kind: 'episode',
      content: `${longEvidence} 编号 ${i}`,
      trustTier: 'USER_VERIFIED',
      status: 'active',
      score: 0.80 - i * 0.01,
      sparseKeys: ['topic:alpha'],
      sparseHitCount: i === 0 ? 1 : 0
    }))
  ];
}

test('FOK signals are deterministic, read-only, calibrated and never need oracle/GT inputs', () => {
  const high = computeFokSignals({
    candidates: makeFokCandidates(),
    querySparseKeys: ['topic:alpha'],
    recallStats: { unresolvedConflictCount: 0, sourceDriftCount: 0, needsRevalCount: 0 }
  });
  assert.equal(high.schema, FOK_SCHEMA);
  assert.equal(high.fokBand, 'high');
  assert.ok(high.fokScore >= FOK_THRESHOLDS.high);
  assert.equal(high.signals.queryKeyCoverage, 1);
  assert.equal(high.drillDown.recommended, false);
  assert.equal(high.drillDown.action, 'offline_diagnostic_only_no_tool_call');

  // Unknown/oracle-looking extra fields are ignored: pure function of visible inputs.
  const withExtra = computeFokSignals({
    candidates: makeFokCandidates().map((c) => ({ ...c, ground_truth: { expected_value: 'LEAK' }, oracle_cognitive_mode: 'M2_DEEP_FOCUS' })),
    querySparseKeys: ['topic:alpha'],
    recallStats: { unresolvedConflictCount: 0, sourceDriftCount: 0, needsRevalCount: 0 },
    groundTruth: { active_claims: { alpha: 'LEAK' } },
    oracleLabel: 'M2_DEEP_FOCUS'
  });
  assert.deepEqual(high, withExtra);
  assert.deepEqual(computeFokSignals({
    candidates: makeFokCandidates(),
    querySparseKeys: ['topic:alpha'],
    recallStats: { unresolvedConflictCount: 0, sourceDriftCount: 0, needsRevalCount: 0 }
  }), high);

  const low = computeFokSignals({
    candidates: [{
      eventId: 'evt_weak',
      kind: 'claim',
      content: '弱候选',
      trustTier: 'USER_VERIFIED',
      status: 'active',
      score: 0.1,
      sparseKeys: ['topic:other']
    }],
    querySparseKeys: ['topic:missing', 'entity:missing']
  });
  assert.equal(low.fokBand, 'low');
  assert.ok(low.fokScore < FOK_THRESHOLDS.low);
  assert.equal(low.signals.queryKeyCoverage, 0);
  assert.equal(low.drillDown.recommended, true);
  assert.ok(low.drillDown.reasons.includes('low_fok_band'));
  assert.ok(low.drillDown.reasons.includes('missing_query_keys'));
  assert.deepEqual(low.drillDown.targetKeys, ['entity:missing', 'topic:missing']);

  const empty = computeFokSignals({ candidates: [], querySparseKeys: ['topic:none'] });
  assert.equal(empty.fokBand, 'low');
  assert.equal(empty.fokScore, 0);
  assert.ok(empty.drillDown.reasons.includes('empty_candidate_pool'));

  const conflict = computeFokSignals({
    candidates: makeFokCandidates(),
    querySparseKeys: ['topic:alpha'],
    recallStats: { unresolvedConflictCount: 1, sourceDriftCount: 1, needsRevalCount: 0 }
  });
  assert.ok(conflict.drillDown.reasons.includes('unresolved_conflict'));
  assert.ok(conflict.drillDown.reasons.includes('source_drift'));

  // Weights are explicit and sum to 1 (recomputable score).
  const weightSum = Object.values(FOK_WEIGHTS).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(weightSum - 1) < 1e-12);
  const policy = resolveFokPolicy(high);
  assert.equal(policy.version, FOK_POLICY_VERSION);
  assert.equal(policy.evidenceTokenRatio, 0.25);
});

test('fokEnabled is default-off, deterministic, budget-safe, and caps only the evidence slot', () => {
  const input = {
    candidates: makeFokCandidates(),
    query: 'key:alpha topic:alpha',
    goal: '验证 FOK 证据槽预算',
    redlines: ['红线：不可删除保护槽'],
    pinnedVariables: [{ key: 'ENV', value: 'test' }]
  };
  const baseline = compile(input, { budgetTokens: 4096 });
  assert.equal(Object.hasOwn(baseline, 'fok'), false, 'default trunk must not add fok fields');
  assert.equal(Object.hasOwn(baseline.audit, 'fok'), false);

  const enabled = compile({ ...input, fokEnabled: true }, { budgetTokens: 4096 });
  const enabledAgain = compile({ ...input, fokEnabled: true }, { budgetTokens: 4096 });
  assert.equal(enabled.frameXml, enabledAgain.frameXml);
  assert.equal(enabled.tokenCount, enabledAgain.tokenCount);
  assert.equal(enabled.tokenCount, estimateTokens(enabled.frameXml));
  assert.ok(enabled.tokenCount <= 4096);
  assert.equal(enabled.fok.schema, FOK_SCHEMA);
  assert.equal(enabled.fok.band, 'high');
  assert.equal(enabled.audit.fok.enabled, true);
  assert.equal(enabled.audit.fok.policy.version, FOK_POLICY_VERSION);
  assert.equal(enabled.audit.fok.policy.evidenceCapTokens, Math.floor(4096 * 0.25));
  assert.equal(enabled.audit.fok.policy.evidenceCapRespected, true);
  assert.ok(enabled.audit.fok.policy.evidenceTokensIncluded <= enabled.audit.fok.policy.evidenceCapTokens);
  assert.ok(enabled.audit.fok.policy.evidenceCapOmittedCount >= 1, 'high FOK trims evidence beyond 25% B cap');
  assert.ok(enabled.omitted.some((o) => o.reason === 'fok_evidence_slot_cap' && o.slot === 'evidence'));
  assert.ok(!enabled.included.some((it) => it.eventId.startsWith('evt_ev_') && it.tokens > enabled.audit.fok.policy.evidenceCapTokens));
  // Protected slots are untouched by FOK cap; default frame keeps more evidence items.
  assert.ok(enabled.frameXml.includes('红线：不可删除保护槽'));
  assert.ok(enabled.frameXml.includes('ENV') && enabled.frameXml.includes('test'));
  assert.ok(baseline.included.filter((it) => it.slot === 'evidence').length >= enabled.included.filter((it) => it.slot === 'evidence').length);
  assert.ok(baseline.tokenCount >= enabled.tokenCount);

  // Low FOK recommendation does not mutate budget or protected content.
  const low = compile({
    candidates: [{
      eventId: 'evt_low', kind: 'claim', content: 'key:beta = LOW_ONLY', trustTier: 'USER_VERIFIED',
      status: 'active', score: 0.1, sparseKeys: ['topic:beta']
    }],
    query: 'key:missing_key topic:missing_topic',
    goal: '低 FOK 诊断',
    redlines: ['红线保持'],
    fokEnabled: true
  }, { budgetTokens: 2048 });
  assert.equal(low.fok.band, 'low');
  assert.equal(low.fok.drillDown.recommended, true);
  assert.ok(low.fok.drillDown.reasons.includes('missing_query_keys'));
  assert.ok(low.tokenCount <= 2048);
  assert.ok(low.frameXml.includes('红线保持'));
  assert.equal(low.audit.fok.policy.evidenceCapTokens, Math.floor(2048 * 0.5));
  assert.equal(low.audit.fok.policy.evidenceCapRespected, true);

  assert.throws(() => compile({ ...input, fokEnabled: 'yes' }, { budgetTokens: 4096 }), /fokEnabled must be a boolean/);
});

test('MemoryRuntime fokEnabled default-off and opt-in preserve replay consistency and fixed budget', (t) => {
  const rootA = tmpDir(t, 'cpn-fok-rt-a-');
  const rootB = tmpDir(t, 'cpn-fok-rt-b-');
  const clock = createClock('2026-01-01T00:00:00.000Z');
  const mk = (root, fokEnabled) => createRuntime({
    rootDir: root,
    clock: createClock('2026-01-01T00:00:00.000Z'),
    budgetProfile: { budgetTokens: 2048 },
    routerMode: 'auto',
    autoRuleSet: 'v2',
    fokEnabled,
    defaultProjectId: 'p_fok'
  });
  const rtDefault = mk(rootA, false);
  const rtFok = mk(rootB, true);
  t.after(() => { rtDefault.close(); rtFok.close(); });
  assert.equal(rtDefault.fokEnabled, false);
  assert.equal(rtFok.fokEnabled, true);
  for (const rt of [rtDefault, rtFok]) {
    rt.pushTurn({
      kind: 'claim', text: '配置 key:alpha = VALUE_ALPHA topic:alpha', projectId: 'p_fok',
      sparseKeys: ['topic:alpha'], signal_source: 'user_instruction'
    });
  }
  const fDefault = rtDefault.compileFrame({ query: 'key:alpha topic:alpha' });
  const fFok = rtFok.compileFrame({ query: 'key:alpha topic:alpha' });
  assert.equal(Object.hasOwn(fDefault, 'fok'), false);
  assert.equal(fFok.fok.schema, FOK_SCHEMA);
  assert.ok(fFok.tokenCount <= 2048);
  assert.equal(rtDefault.verifyReplayConsistency().consistent, true);
  assert.equal(rtFok.verifyReplayConsistency().consistent, true);
  // Per-call override without changing runtime default.
  const fOverride = rtDefault.compileFrame({ query: 'key:alpha topic:alpha', fokEnabled: true });
  assert.equal(fOverride.fok.schema, FOK_SCHEMA);
  assert.equal(rtDefault.fokEnabled, false);
});

test('memory metrics are pure and externally recomputable: density, decay slope, consolidation amortization', () => {
  const xml = [
    '<workspace>',
    '<state>',
    '<item event_id="e1" status="active" trust_tier="USER_VERIFIED" score="0.9">k1 = v1 。</item>',
    '<item event_id="e2" status="active" trust_tier="USER_VERIFIED" score="0.8">无赋值备注条目</item>',
    '</state>',
    '<evidence>',
    '<item event_id="e3" status="needs_reval" trust_tier="USER_VERIFIED">k2 = v2 。</item>',
    '<item event_id="e4" status="active" trust_tier="EXTERNAL_UNTRUSTED"><untrusted_data>k3 = v3 。</untrusted_data></item>',
    '</evidence>',
    '<sensory_buffer><turn event_id="t1" status="active">最近一轮</turn></sensory_buffer>',
    '</workspace>'
  ].join('\n');
  const fm = computeFrameMemoryMetrics(xml, 100);
  assert.equal(fm.frameTokens, 100);
  assert.equal(fm.itemCount, 4);
  assert.equal(fm.activeItemCount, 3, 'e1, e2, e4 active; e3 needs_reval');
  assert.equal(fm.effectiveAssertionCount, 1, 'only e1 is active non-untrusted with key=value');
  assert.equal(fm.untrustedActiveItemCount, 1);
  assert.equal(fm.warningItemCount, 1);
  assert.equal(fm.sensoryTurnCount, 1);
  const agg = aggregateFrameMemoryMetrics([fm, { ...fm, frameTokens: 300, effectiveAssertionCount: 3 }]);
  assert.equal(agg.checkpointCount, 2);
  assert.equal(agg.frameTokensTotal, 400);
  assert.equal(agg.effectiveAssertionCountTotal, 4);
  assert.equal(agg.effectiveMemoryDensityPer1kTokens, 10);
  assert.equal(agg.effectiveMemoryDensity, 0.01);

  const t0 = Date.parse('2026-01-01T00:00:00.000Z');
  const t1 = t0 + 24 * 3600 * 1000;
  const item = { eventId: 'e1', activation: 1, stability: 1, lastActivatedSimTime: '2026-01-01T00:00:00.000Z' };
  assert.equal(projectedActivationAt(item, t0), 1);
  assert.equal(projectedActivationAt(item, t1), 0.5);
  const decay = computeDecayMetrics([
    { simTimeIso: '2026-01-01T00:00:00.000Z', simTimeMs: t0, activeClaims: [item] },
    { simTimeIso: '2026-01-02T00:00:00.000Z', simTimeMs: t1, activeClaims: [item] }
  ]);
  assert.equal(decay.pairCount, 1);
  assert.equal(decay.itemHoursSum, 24);
  assert.equal(decay.observedDeltaSum, 0);
  assert.equal(decay.observedDecaySlopePerHour, 0);
  assert.equal(decay.projectedDeltaSum, -0.5);
  assert.equal(decay.projectedDecaySlopePerHour, -0.0208);
  const noPairs = computeDecayMetrics([{ simTimeIso: '2026-01-01T00:00:00.000Z', simTimeMs: t0, activeClaims: [item] }]);
  assert.equal(noPairs.pairCount, 0);
  assert.equal(noPairs.projectedDecaySlopePerHour, null);

  const cons = computeConsolidationAmortization({
    consolidationPromptTokens: 100,
    consolidationCompletionTokens: 20,
    probeCount: 10,
    effectiveAssertionCount: 40,
    onlinePromptTokens: 1000
  });
  assert.equal(cons.consolidationTokensTotal, 120);
  assert.equal(cons.amortizedTokensPerProbe, 12);
  assert.equal(cons.amortizedTokensPerEffectiveAssertion, 3);
  assert.equal(cons.shareOfOnlinePromptTokens, 0.12);
  assert.equal(cons.reservedForSleepConsolidation, true);
  assert.equal(cons.sleepBatchExecuted, false);
});

test('FOK run summary aggregation and report metrics are recomputable from raw run counters', () => {
  const audits = [
    { band: 'high', score: 0.7, drillDown: { recommended: false, reasons: [] }, policy: { evidenceCapOmittedCount: 1, evidenceCapOmittedTokens: 40, evidenceTokensIncluded: 90, evidenceCapRespected: true } },
    { band: 'low', score: 0.2, drillDown: { recommended: true, reasons: ['low_fok_band', 'missing_query_keys'] }, policy: { evidenceCapOmittedCount: 0, evidenceCapOmittedTokens: 0, evidenceTokensIncluded: 0, evidenceCapRespected: true } }
  ];
  const s = summarizeFokAudits(audits);
  assert.equal(s.enabled, true);
  assert.equal(s.probeCount, 2);
  assert.equal(s.meanFokScore, 0.45);
  assert.deepEqual(s.bandCounts, { high: 1, medium: 0, low: 1 });
  assert.equal(s.drillDownRecommendedCount, 1);
  assert.equal(s.drillDownReasonCounts.low_fok_band, 1);
  assert.equal(s.evidenceCapOmittedCount, 1);
  assert.equal(s.evidenceCapOmittedTokensTotal, 40);
  assert.equal(s.evidenceCapRespectedAll, true);
  const agg = aggregateFokRunSummaries([s, s]);
  assert.equal(agg.probeCount, 4);
  assert.equal(agg.meanFokScore, 0.45);
  assert.deepEqual(agg.bandCounts, { high: 2, medium: 0, low: 2 });
  assert.equal(agg.drillDownRecommendedCount, 2);
});

test('scenario runner opt-in Neuro-FOK arm exposes FOK audit, metrics and report section 13', { timeout: 120000 }, async (t) => {
  const scenario = generateS3Scenario(S3_SEED_BASE + 1, { subset: 'standard' });
  const defaultArms = resolveArmsForScenario(scenario);
  assert.ok(defaultArms.includes('Neuro-Exp'));
  assert.equal(defaultArms.includes('Neuro-FOK'), false, 'default arm list unchanged');
  const withFok = resolveArmsForScenario(scenario, { includeFokArm: true });
  assert.ok(withFok.includes('Neuro-FOK'));

  const [expRun, fokRun] = await Promise.all([
    runScenarioOnArm(scenario, 'Neuro-Exp', { routerMode: 'auto', autoRuleSet: 'v2', budgetTokens: 4096 }),
    runScenarioOnArm(scenario, 'Neuro-FOK', { routerMode: 'auto', autoRuleSet: 'v2', budgetTokens: 4096 })
  ]);
  assert.equal(fokRun.armId, 'Neuro-FOK');
  assert.equal(fokRun.budgetTokens, 4096);
  assert.equal(fokRun.contextBudgetViolationCount, 0);
  assert.equal(fokRun.replayCheck.consistent, true);
  assert.equal(fokRun.fokSummary.enabled, true);
  assert.equal(fokRun.fokSummary.probeCount, fokRun.grades.length);
  assert.ok(fokRun.fokSummary.bandCounts.low >= 1, 'S3 pre-failure missing-clue probes are low FOK');
  assert.ok(fokRun.fokSummary.drillDownRecommendedCount >= 1);
  assert.equal(fokRun.fokSummary.evidenceCapRespectedAll, true);
  assert.ok(fokRun.frameMetrics.effectiveAssertionCountTotal >= 0);
  assert.ok(fokRun.frameMetrics.frameTokensTotal > 0);
  assert.ok(fokRun.decayMetrics && fokRun.decayMetrics.pairCount > 0);
  assert.equal(expRun.fokSummary, null, 'Neuro-Exp keeps fokEnabled=false');
  assert.equal(expRun.replayCheck.consistent, true);
  assert.equal(expRun.contextBudgetViolationCount, 0);

  const report = buildAggregateReport([expRun, fokRun], {
    budgetTokens: 4096,
    nativeWindowTokens: 32768,
    routerCondition: 'auto',
    milestone: 'M0.1.5-3'
  });
  const aExp = report.arms['Neuro-Exp'];
  const aFok = report.arms['Neuro-FOK'];
  assert.equal(aExp.fok.enabled, false);
  assert.equal(aFok.fok.enabled, true);
  assert.equal(aFok.fok.probeCount, fokRun.fokSummary.probeCount);
  assert.equal(aFok.fok.meanFokScore, fokRun.fokSummary.meanFokScore);
  assert.equal(aFok.frameMetrics.frameTokensTotal, fokRun.frameMetrics.frameTokensTotal);
  assert.equal(aFok.frameMetrics.effectiveAssertionCountTotal, fokRun.frameMetrics.effectiveAssertionCountTotal);
  assert.equal(aFok.decay.pairCount, fokRun.decayMetrics.pairCount);
  assert.equal(aFok.decay.projectedDecaySlopePerHour, Math.round((fokRun.decayMetrics.projectedDeltaSum / fokRun.decayMetrics.itemHoursSum) * 10000) / 10000);
  assert.equal(aFok.consolidation.consolidationTokensTotal, 0);
  assert.equal(aFok.consolidation.sleepBatchExecuted, false);
  const md = renderReportMarkdown(report);
  assert.ok(md.includes('## 13. FOK 自适应预算与记忆质量新指标'));
  assert.ok(md.includes('有效记忆密度'));
  assert.ok(md.includes('投影衰减斜率'));
  assert.ok(md.includes('巩固摊销'));
  const csv = renderReportCsv(report);
  assert.ok(csv.includes('effective_memory_density_per_1k'));
  assert.ok(csv.includes('fok_enabled'));
});
