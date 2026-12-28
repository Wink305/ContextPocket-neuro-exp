import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  EVENT_STRUCTURE_SCHEMA,
  OPEN_EFFECT_SCHEMA,
  extractAssignments,
  collectOpenEffects,
  applyOpenEffectPromotion,
  extractEventSignature,
  segmentEventStream,
  computeSimHash64,
  summarizeEventStructure,
  normalizeOpenEffectConfig
} from '../src/experimental/event-structure.js';
import {
  CUE_ANCHOR_SCHEMA,
  CUE_ANCHOR_MODULE_NAME,
  DEFAULT_CUE_MAX_PENALTY,
  MAX_CUE_PENALTY_CAP,
  extractCueFeatures,
  computeCueIdfTable,
  scoreCueOverlap,
  createContextCueAnchor
} from '../src/experimental/context-cue-anchor.js';
import {
  RECONSOLIDATE_SCHEMA,
  RECONSOLIDATE_FEEDBACK_SCHEMA,
  isCausalAnchorKey,
  isSystemProtectedEvent,
  buildFeedbackSignalFromEvent,
  createReconsolidateLayer
} from '../src/experimental/reconsolidate.js';
import { createRuntime } from '../src/runtime.js';
import { createClock } from '../src/clock.js';
import { normalizeBackboneDerivedConfig } from '../src/store/derived-store.js';
import { ProposalArbiter } from '../src/proposal-arbiter.js';
import { createMockModelClient } from '../harness/model-client.js';
import {
  BASE_ARM_IDS,
  EXPERIMENTAL_STRUCTURE_ARM_IDS,
  resolveArmsForScenario,
  runScenarioAllArms,
  runScenarioOnArm
} from '../harness/scenario-runner.js';
import { buildAggregateReport } from '../harness/report.js';
import { generateS3Batch } from '../scenarios/s3-latent-retro/generator.js';
import { S3_SEED_BASE } from '../scenarios/s3-latent-retro/generator.js';
import { fileURLToPath, pathToFileURL } from 'node:url';

const structureAblationScriptPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../scripts/run-structure-ablation.mjs'
);
const {
  STRUCTURE_ABLATION_ARMS,
  STRUCTURE_INDEPENDENT_SEED_BASES,
  generateIndependentPool,
  buildComparison,
  collectStructureInvariants
} = await import(pathToFileURL(structureAblationScriptPath).href);

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

function makeRuntime(t, extra = {}) {
  const dir = tmpDir(t, 'cp-exp-');
  const clock = createClock('2026-01-01T00:00:00.000Z');
  const rt = createRuntime({
    rootDir: dir,
    clock,
    budgetProfile: { budgetTokens: 4096 },
    routerMode: 'oracle',
    defaultProjectId: 'proj_exp',
    ...extra
  });
  t.after(() => { try { rt.close(); } catch { /* ignore */ } });
  return { rt, clock, dir };
}

test('event segmentation is deterministic and emits EpisodeNode boundaries on tool-kind shift / jaccard drop', () => {
  const events = [
    { id: 'e1', seq: 1, kind: 'episode', content: '巡检记录 label:A topic:alpha param:knob_a = v1', sparseKeys: ['topic:alpha'], trustTier: 'USER_VERIFIED', signal_source: 'user_instruction', branch_id: 'main', perspective_id: 'global', scope: { project_id: 'p1' }, recorded_sim_time: '2026-01-01T00:00:00.000Z' },
    { id: 'e2', seq: 2, kind: 'claim', content: '巡检记录 label:B topic:alpha 设备运行正常', sparseKeys: ['topic:alpha'], trustTier: 'USER_VERIFIED', signal_source: 'user_instruction', branch_id: 'main', perspective_id: 'global', scope: { project_id: 'p1' }, recorded_sim_time: '2026-01-01T00:01:00.000Z' },
    { id: 'e3', seq: 3, kind: 'tool_result', content: 'signal_source=tool_exit_code outcome=success exit_code=0 command=status-check', sparseKeys: [], trustTier: 'USER_VERIFIED', signal_source: 'tool_exit_code', branch_id: 'main', perspective_id: 'global', scope: { project_id: 'p1' }, recorded_sim_time: '2026-01-01T00:02:00.000Z' },
    { id: 'e4', seq: 4, kind: 'failure_episode', content: 'signal_source=tool_exit_code outcome=failure exit_code=1 command=status-check', sparseKeys: ['error:E1'], trustTier: 'USER_VERIFIED', signal_source: 'tool_exit_code', branch_id: 'main', perspective_id: 'global', scope: { project_id: 'p1' }, recorded_sim_time: '2026-01-01T00:03:00.000Z', supersedesIds: [] }
  ];
  const a = segmentEventStream(events);
  const b = segmentEventStream([...events].reverse());
  assert.equal(a.schema, EVENT_STRUCTURE_SCHEMA);
  assert.deepEqual(a, b, 'order-independent deterministic segmentation');
  assert.equal(a.episodes.length, a.boundaries.length + 1);
  assert.ok(a.episodes.length >= 3);
  const reasons = a.boundaries.flatMap((x) => x.reasons);
  assert.ok(reasons.includes('tool_kind_shift'));
  for (const ep of a.episodes) {
    assert.match(ep.simHash, /^[0-9a-f]{16}$/);
    assert.ok(ep.startSeq <= ep.endSeq);
  }
  assert.equal(computeSimHash64(['a', 'b']), computeSimHash64(['a', 'b']));
  assert.notEqual(computeSimHash64(['a', 'b']), computeSimHash64(['a', 'c']));
  assert.equal(segmentEventStream([]).episodes.length, 0);
});

test('Open-Effect table opens on explicit assignments, closes on overwrite/supersede and ignores reserved or external text', (t) => {
  const { rt } = makeRuntime(t, { retroPromoterEnabled: false });
  const scope = { project_id: 'proj_exp', branch_id: 'main', perspective_id: 'global' };
  rt.pushTurn({ text: '弱信号 topic:alpha param:knob_a = v1', kind: 'episode', encoding_gain: 0.15, sparseKeys: ['topic:alpha'] });
  // stdout free text goes through external_text and must never open an effect.
  rt.onToolResult({ command: 'check', exitCode: 0, stdout: '外部输出 param:knob_b = vX', stderr: '', simTime: '2026-01-01T00:01:00.000Z' });
  rt.onToolResult({ command: 'check', exitCode: 1, stdout: '', stderr: '', simTime: '2026-01-01T00:02:00.000Z' });

  assert.deepEqual(extractAssignments({ kind: 'episode', content: 'param:knob_a = v1', trustTier: 'USER_VERIFIED', signal_source: 'user_instruction' }), [{ key: 'knob_a', value: 'v1' }]);
  assert.deepEqual(extractAssignments({ kind: 'tool_result', content: 'param:knob_c = v9', trustTier: 'USER_VERIFIED', signal_source: 'external_text' }), []);
  assert.deepEqual(extractAssignments({ kind: 'failure_episode', content: 'exit_code=1', trustTier: 'USER_VERIFIED', signal_source: 'tool_exit_code' }), []);

  const beforeOverwrite = collectOpenEffects(rt.store, { scope });
  assert.equal(beforeOverwrite.schema, OPEN_EFFECT_SCHEMA);
  assert.equal(beforeOverwrite.open.length, 1);
  assert.equal(beforeOverwrite.open[0].targetKey, 'knob_a');
  assert.equal(beforeOverwrite.open[0].provisional, true);
  assert.equal(beforeOverwrite.open[0].status, 'open');

  const update = rt.pushTurn({ text: '更新 param:knob_a = v2', kind: 'episode', encoding_gain: 0.6 });
  const afterOverwrite = collectOpenEffects(rt.store, { scope });
  const closedA = afterOverwrite.closed.find((e) => e.targetKey === 'knob_a');
  assert.ok(closedA);
  assert.equal(closedA.closeReason, 'overwritten');
  assert.equal(closedA.closedByEventId, update.event.id);
  const openA = afterOverwrite.open.find((e) => e.targetKey === 'knob_a');
  assert.equal(openA.effectId, update.event.id);
  assert.equal(openA.provisional, false);
  // knob_b (external_text) never entered the table.
  assert.equal([...afterOverwrite.open, ...afterOverwrite.closed].some((e) => e.targetKey === 'knob_b'), false);

  const summary = summarizeEventStructure(rt.store);
  assert.ok(summary.episodeCount >= 1);
  assert.equal(summary.openEffects.closedCount, 1);
});

test('open-effect promotion has no time-proximity assumption and is opt-in (default trunk off)', (t) => {
  // Default runtime: no open-effect summary, latent clue stays latent.
  const off = makeRuntime(t);
  off.rt.pushTurn({ text: '弱信号 label:CLUE topic:clue_a param:knob_a = v1', kind: 'episode', encoding_gain: 0.15, sparseKeys: ['topic:clue_a'] });
  const offFail = off.rt.onToolResult({
    command: 'verify', exitCode: 1, stdout: '', stderr: '',
    errorSparseKeys: ['error:E99'], simTime: '2026-01-01T06:00:00.000Z'
  });
  assert.equal(off.rt.getStateSummary().openEffectPromoterEnabled, false);
  assert.equal(offFail.openEffectSummary, null);
  assert.equal(off.rt.getStateSummary().retroOpsCount, 0);

  // Opt-in runtime: far-future failure with zero shared sparse keys still promotes.
  const on = makeRuntime(t, { openEffectPromoterEnabled: true, retroPromoterEnabled: false });
  const clue = on.rt.pushTurn({ text: '弱信号 label:CLUE topic:clue_a param:knob_a = v1', kind: 'episode', encoding_gain: 0.15, sparseKeys: ['topic:clue_a'] });
  // Add 60 filler turns and advance sim clock by 5 hours (far outside any retro turn/time window).
  for (let i = 0; i < 60; i += 1) {
    on.clock.advance(300000);
    on.rt.pushTurn({ text: `巡检记录第 ${i} 条，设备运行平稳。`, kind: 'claim', encoding_gain: 0.55 });
  }
  const failRes = on.rt.onToolResult({
    command: 'relayctl verify', exitCode: 1, stdout: '', stderr: '',
    errorSparseKeys: ['error:E99', 'sym:relay_fault_99'], simTime: on.clock.nowIso()
  });
  const oe = failRes.openEffectSummary;
  assert.ok(oe && oe.triggered === true);
  assert.equal(oe.timeWindowApplied, false);
  assert.deepEqual(oe.promotedIds, [clue.event.id]);
  assert.equal(on.rt.store.getState(clue.event.id).status, 'active');
  assert.equal(on.rt.store.getState(clue.event.id).activation, 0.85);
  const promo = oe.promotions[0];
  assert.equal(promo.targetKey, 'knob_a');
  assert.equal(on.rt.store.retroOps.length, 1);
  assert.equal(on.rt.store.retroOps[0].targetEventId, clue.event.id);
  // Online/replay byte consistency holds with the opt-in derived operator.
  assert.equal(on.rt.verifyReplayConsistency().consistent, true);
});

test('open-effect promotion ignores closed effects and latent events without assignments', (t) => {
  const on = makeRuntime(t, { openEffectPromoterEnabled: true, retroPromoterEnabled: false });
  const clue = on.rt.pushTurn({ text: '弱信号 label:CLUE topic:clue_a param:knob_a = v1', kind: 'episode', encoding_gain: 0.15, sparseKeys: ['topic:clue_a'] });
  on.rt.pushTurn({ text: '更新 param:knob_a = v2 已确认', kind: 'episode', encoding_gain: 0.6 });
  const decoy = on.rt.pushTurn({ text: '背景观察 topic:other 暂存', kind: 'episode', encoding_gain: 0.1, sparseKeys: ['topic:other'] });
  const failRes = on.rt.onToolResult({
    command: 'relayctl verify', exitCode: 1, stdout: '', stderr: '', errorSparseKeys: ['error:E99'], simTime: '2026-01-02T00:00:00.000Z'
  });
  assert.equal(failRes.openEffectSummary.triggered, true);
  assert.equal(failRes.openEffectSummary.promotedIds.length, 0);
  assert.equal(failRes.openEffectSummary.closedEffectCount, 1);
  assert.equal(on.rt.store.getState(clue.event.id).status, 'latent');
  assert.equal(on.rt.store.getState(decoy.event.id).status, 'latent');
  assert.throws(() => normalizeOpenEffectConfig({ unknownKey: 1 }), /unknown openEffect config field/);
  assert.throws(() => normalizeOpenEffectConfig({ promotedActivation: 0 }), /promotedActivation/);
});

test('ContextCueAnchor registers as ZERO_LLM S3 module, down-weights generic features and bounds penalty', () => {
  const anchor = createContextCueAnchor();
  assert.equal(anchor.module.name, CUE_ANCHOR_MODULE_NAME);
  assert.equal(anchor.module.costClass, 'ZERO_LLM');
  assert.deepEqual([...anchor.module.slots], ['S3_recall_rerank']);
  assert.equal(DEFAULT_CUE_MAX_PENALTY, 0.08);
  assert.equal(MAX_CUE_PENALTY_CAP, 0.08);
  assert.throws(() => createContextCueAnchor({ maxPenalty: 0.09 }), /maxPenalty/);

  // Registers through the existing arbiter without touching ProposalArbiter code.
  const arbiter = new ProposalArbiter();
  arbiter.registerModule(anchor.module);
  const rerankers = arbiter.buildS3Rerankers();
  assert.equal(rerankers.length, 1);
  assert.equal(rerankers[0].name, CUE_ANCHOR_MODULE_NAME);

  // IDF: generic mode:M2 feature weight is lower than a rare feature.
  const docs = [
    ['sk:mode:m2', 'w:alpha'],
    ['sk:mode:m2', 'w:beta'],
    ['sk:mode:m2', 'w:gamma']
  ];
  const idf = computeCueIdfTable(docs);
  assert.ok(idf.table.get('sk:mode:m2') < idf.table.get('w:alpha'));
  assert.equal(extractCueFeatures('', ['mode:M2']).includes('sk:mode:m2'), true);
  const overlap = scoreCueOverlap(extractCueFeatures('alpha topic:alpha'), new Set(['w:alpha', 'sk:topic:alpha']), idf);
  assert.ok(overlap.overlap > 0 && overlap.zero === false);
  assert.equal(scoreCueOverlap(extractCueFeatures('alpha'), new Set(['w:omega']), idf).zero, true);

  // Snapshot: protected candidates get no delta; low-overlap normal candidate gets bounded penalty.
  const snapshot = {
    query: '当前配置 alpha topic:alpha',
    scope: { project_id: 'p1', branch_id: 'main', perspective_id: 'global' },
    simTime: '2026-01-01T00:00:00.000Z',
    candidates: [
      { eventId: 'evt_match', baseScore: 0.9, score: 0.9, status: 'active', trustTier: 'MODEL_INFERRED', sparseKeys: ['topic:alpha'] },
      { eventId: 'evt_far', baseScore: 0.8, score: 0.8, status: 'active', trustTier: 'MODEL_INFERRED', sparseKeys: ['topic:omega'] },
      { eventId: 'evt_verified_far', baseScore: 0.8, score: 0.8, status: 'active', trustTier: 'USER_VERIFIED', sparseKeys: ['topic:omega'] },
      { eventId: 'evt_redline_far', baseScore: 0.8, score: 0.8, status: 'active', trustTier: 'SYSTEM_REDLINE', sparseKeys: ['topic:omega'] }
    ]
  };
  const proposals = anchor.module.s3Rerank(snapshot, { params: anchor.module.initialParams });
  assert.equal(proposals.some((p) => p.eventId === 'evt_verified_far'), false);
  assert.equal(proposals.some((p) => p.eventId === 'evt_redline_far'), false);
  assert.equal(proposals.some((p) => p.eventId === 'evt_match'), false);
  const far = proposals.find((p) => p.eventId === 'evt_far');
  assert.ok(far);
  assert.equal(far.type, 'rerank_score_delta');
  assert.ok(far.delta < 0 && far.delta >= -DEFAULT_CUE_MAX_PENALTY - 1e-9);
  assert.equal(anchor.telemetry.rerankCalls, 1);
  assert.equal(anchor.telemetry.candidateCount, 4);
  assert.ok(anchor.telemetry.zeroFingerprintCount >= 1);
  assert.equal(anchor.telemetry.zeroFingerprintRatio, Math.round((anchor.telemetry.zeroFingerprintCount / 4) * 10000) / 10000);
  assert.ok(anchor.telemetry.protectedSkippedCount >= 2);
  assert.ok(anchor.telemetry.maxAbsDelta <= DEFAULT_CUE_MAX_PENALTY);
  assert.equal(anchor.getTelemetry().schema, CUE_ANCHOR_SCHEMA);
});

test('Exp-Reconsolidate applies causal anchor filter, protects system constraints and never writes back state', (t) => {
  assert.equal(isCausalAnchorKey('entity:sensor_a'), true);
  assert.equal(isCausalAnchorKey('file:src/app.js'), true);
  assert.equal(isCausalAnchorKey('sym:relay_fault'), true);
  assert.equal(isCausalAnchorKey('entity:tool'), false);
  assert.equal(isCausalAnchorKey('topic:alpha'), false);
  assert.equal(isSystemProtectedEvent({ kind: 'redline', trustTier: 'SYSTEM_REDLINE' }), true);
  assert.equal(isSystemProtectedEvent({ kind: 'claim', trustTier: 'SYSTEM' }), true);
  assert.equal(isSystemProtectedEvent({ kind: 'claim', trustTier: 'USER_VERIFIED' }), false);

  const { rt, clock } = makeRuntime(t);
  rt.addRedline('安全红线：禁止覆写生产存储 entity:sensor_a', { sparseKeys: ['entity:sensor_a'] });
  const related = rt.pushTurn({ text: '现场记录：entity:sensor_a 当前处于校准状态', kind: 'claim', sparseKeys: ['entity:sensor_a'], encoding_gain: 0.6 });
  const unrelated = rt.pushTurn({ text: '现场记录：entity:sensor_b 运行正常', kind: 'claim', sparseKeys: ['entity:sensor_b'], encoding_gain: 0.6 });
  const genericOnly = rt.pushTurn({ text: '工具调用记录 entity:tool 已执行', kind: 'claim', sparseKeys: ['entity:tool'], encoding_gain: 0.6 });
  clock.advance(60000);
  const failRes = rt.onToolResult({
    command: 'sensorctl probe', exitCode: 1, stdout: '', stderr: '',
    errorSparseKeys: ['entity:sensor_a', 'entity:tool', 'error:E42'], simTime: clock.nowIso()
  });
  const feedback = buildFeedbackSignalFromEvent(failRes.outcomeEvent);
  assert.equal(feedback.schema, RECONSOLIDATE_FEEDBACK_SCHEMA);
  assert.equal(feedback.outcome, 'failure');
  assert.ok(feedback.causalAnchorKeys.includes('entity:sensor_a'));
  assert.equal(feedback.causalAnchorKeys.includes('entity:tool'), false);

  const layer = createReconsolidateLayer();
  const hashBefore = rt.store.computeStateHash();
  const res = layer.propose({ derivedStore: rt.store, feedback, nowMs: clock.nowMs() });
  assert.equal(res.schema, RECONSOLIDATE_SCHEMA);
  const suggestedIds = res.suggestions.map((s) => s.eventId);
  assert.ok(suggestedIds.includes(related.event.id));
  assert.equal(suggestedIds.includes(unrelated.event.id), false);
  assert.equal(suggestedIds.includes(genericOnly.event.id), false, 'generic entity:tool alone never satisfies causal filter');
  assert.equal(res.suggestions.find((s) => s.eventId === related.event.id).reason, 'shared_causal_anchor');
  assert.equal(layer.isSuggestedNeedsReval(related.event.id), true);
  assert.equal(layer.isSuggestedNeedsReval(unrelated.event.id), false);
  assert.equal(res.isolation.mutatesDerivedStore, false);
  assert.equal(res.isolation.writesJournal, false);
  assert.equal(res.isolation.writesLedger, false);
  assert.equal(res.isolation.adjustsActivation, false);
  assert.equal(res.isolation.usesRifUnreferencedPenalty, false);
  assert.equal(res.isolation.usesAdjustActivationProduct, false);
  assert.equal(res.isolation.writesBackEvalFeedback, false);
  assert.equal(res.isolation.stateHashPreserved, true);
  assert.equal(rt.store.computeStateHash(), hashBefore);
  assert.ok(res.telemetry.protectedSkippedCount >= 1, 'redline skipped from plastic window');
  assert.ok(res.telemetry.causalFilterRejectedCount >= 1);

  // Idempotent boolean-OR merge: repeated feedback does not duplicate suggestions.
  const again = layer.propose({ derivedStore: rt.store, feedback, nowMs: clock.nowMs() });
  assert.deepEqual(again.suggestions.map((s) => s.eventId), suggestedIds);
  assert.ok(again.telemetry.idempotentRepeatCount >= 1);
  assert.equal(again.telemetry.suggestionCount, res.telemetry.suggestionCount);
  assert.equal(layer.getIsolationReport().isolationViolations, 0);
  assert.equal(layer.getIsolationReport().isolationChecksRun, 2);

  // Window TTL uses explicit nowMs: far-future feedback rejects old candidates.
  const lateRes = layer.propose({ derivedStore: rt.store, feedback, nowMs: clock.nowMs() + 24 * 60 * 60 * 1000 });
  assert.equal(lateRes.suggestions.length, 0);
  assert.ok(lateRes.telemetry.windowRejectedCount >= 2);
});

test('runtime derived config defaults keep experimental switches off and reject unknown fields', (t) => {
  const cfg = normalizeBackboneDerivedConfig({});
  assert.equal(cfg.openEffectPromoterEnabled, false);
  assert.deepEqual(cfg.openEffectOptions, { promotedActivation: 0.85, maxPromotionsPerTrigger: 3 });
  assert.throws(() => normalizeBackboneDerivedConfig({ openEffectPromoterEnabled: 'yes' }), /must be booleans/);
  assert.throws(() => normalizeBackboneDerivedConfig({ unknownSwitch: true }), /unknown derivedConfig field/);
  assert.throws(() => normalizeBackboneDerivedConfig({ openEffectOptions: { bogus: 1 } }), /unknown openEffect config field/);
  const { rt } = makeRuntime(t);
  assert.equal(rt.getStateSummary().openEffectPromoterEnabled, false);
  assert.equal(rt.getStateSummary().derivedConfig.openEffectPromoterEnabled, false);
});

test('experimental arms are opt-in only and default Neuro-Exp run stays untouched', async (t) => {
  const s3 = generateS3Batch({ count: 20, seedBase: S3_SEED_BASE, budgetTokens: 4096 });
  const std = s3.find((s) => s.subset_label === 'standard');
  const armsDefault = resolveArmsForScenario(std);
  for (const arm of EXPERIMENTAL_STRUCTURE_ARM_IDS) {
    assert.equal(armsDefault.includes(arm), false, `${arm} must not be in default arms`);
    assert.equal(BASE_ARM_IDS.includes(arm), false);
  }
  const armsOptIn = resolveArmsForScenario(std, { includeExperimentalStructureArms: true });
  for (const arm of EXPERIMENTAL_STRUCTURE_ARM_IDS) assert.ok(armsOptIn.includes(arm));
  assert.ok(STRUCTURE_ABLATION_ARMS.includes('Neuro-Exp'));

  const run = await runScenarioOnArm(std, 'Neuro-Exp', {
    modelClient: createMockModelClient(),
    budgetTokens: 4096,
    routerMode: 'auto',
    autoRuleSet: 'v2'
  });
  assert.equal(run.experimental, null);
  assert.deepEqual(run.openEffectPromotedEventIds, []);
  assert.equal(run.replayCheck.consistent, true);
});

test('independent seed pool is disjoint and structure ablation invariants pass on an S3 hard instance', async (t) => {
  const gatePool = generateS3Batch({ count: 20, seedBase: S3_SEED_BASE, budgetTokens: 4096 });
  const gateSeeds = new Set(gatePool.map((s) => s.seed));
  const indep = generateIndependentPool(4096);
  assert.equal(indep.length, 68);
  for (const s of indep) assert.equal(gateSeeds.has(s.seed), false, `seed ${s.seed} overlaps gate01 pool`);
  assert.equal(STRUCTURE_INDEPENDENT_SEED_BASES.s3, 32000);
  for (const v of Object.values(STRUCTURE_INDEPENDENT_SEED_BASES)) {
    for (const gateBase of [10100, 20200, 30300, 40400, 40500]) {
      assert.notEqual(v, gateBase);
    }
  }

  const hard = generateS3Batch({ count: 20, seedBase: STRUCTURE_INDEPENDENT_SEED_BASES.s3, budgetTokens: 4096 })
    .find((s) => s.subset_label === 'hard');
  const runs = await runScenarioAllArms(hard, {
    arms: STRUCTURE_ABLATION_ARMS,
    modelClient: createMockModelClient(),
    budgetTokens: 4096,
    routerMode: 'auto',
    autoRuleSet: 'v2',
    concurrency: 2
  });
  const report = buildAggregateReport(runs, {
    mode: 'mock_local_structure_ablation',
    modelClient: { name: 'deterministic-mock', kind: 'mock', version: '0.1.5-4' },
    milestone: 'M0.1.5-4',
    budgetTokens: 4096,
    nativeWindowTokens: 32768,
    routerMode: 'auto',
    routerCondition: 'auto',
    generatedAtSimTimeIso: '2026-01-01T00:00:00.000Z'
  });
  const checks = collectStructureInvariants({
    scenarios: [hard], runs, report, budgetTokens: 4096, nativeWindowTokens: 32768, networkAttemptCount: 0
  });
  const failed = checks.filter((c) => !c.passed).map((c) => c.name);
  assert.deepEqual(failed, [], `invariants failed: ${failed.join(', ')}`);
  const comparison = buildComparison(report, runs);
  assert.ok(comparison.s3Hard['Neuro-Exp']);
  assert.ok(comparison.experimentalTelemetry['Exp-OpenEffect'].openEffect);
  assert.ok(comparison.experimentalTelemetry['Exp-CueAnchor'].cueAnchor);
  assert.ok(comparison.experimentalTelemetry['Exp-Reconsolidate'].reconsolidate);

  // S3 hard gold clue is zero-key-overlap with failure; open-effect path is structural.
  const oeRun = runs.find((r) => r.armId === 'Exp-OpenEffect');
  assert.equal(oeRun.experimental.openEffect.timeWindowApplied, false);
  const expRun = runs.find((r) => r.armId === 'Neuro-Exp');
  const rcRun = runs.find((r) => r.armId === 'Exp-Reconsolidate');
  assert.deepEqual(
    rcRun.grades.map((g) => g.passed),
    expRun.grades.map((g) => g.passed),
    'reconsolidate never changes per-probe grades'
  );
});
