import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateS3Scenario } from '../scenarios/index.js';
import { runScenarioOnArm } from '../harness/scenario-runner.js';

const scriptPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/run-router-diagnostic.mjs');
const {
  parseArgs,
  computeRoutingMetrics,
  summarizeRun,
  aggregateEndToEnd
} = await import(pathToFileURL(scriptPath).href);

test('parseArgs validates pools, rule sets and numeric options', () => {
  const defaults = parseArgs([]);
  assert.deepEqual(defaults.pools, ['gate01', 'independent']);
  assert.deepEqual(defaults.ruleSets, ['v1', 'v2']);
  assert.equal(defaults.concurrency, 4);
  assert.equal(defaults.budgetTokens, 4096);
  assert.equal(defaults.nativeWindowTokens, 32768);
  assert.equal(defaults.skipEndToEnd, false);

  const parsed = parseArgs(['--pools', 'gate01', '--rule-sets', 'v2', '--concurrency', '2', '--skip-end-to-end']);
  assert.deepEqual(parsed.pools, ['gate01']);
  assert.deepEqual(parsed.ruleSets, ['v2']);
  assert.equal(parsed.concurrency, 2);
  assert.equal(parsed.skipEndToEnd, true);

  assert.throws(() => parseArgs(['--pools', 'gate01,other']), /unknown pool/);
  assert.throws(() => parseArgs(['--rule-sets', 'v9']), /unknown rule set/);
  assert.throws(() => parseArgs(['--concurrency', '0']), /invalid positive integer/);
  assert.throws(() => parseArgs(['--unknown']), /Unknown argument/);
});

test('computeRoutingMetrics separates legacy v1 from v2 on reflex, semantic deep cues and tentative episodes', () => {
  const scenarios = [{
    scenario_family: 'S3',
    seed: 1,
    steps: [
      { user_input: '好的', kind: 'claim', oracle_cognitive_mode: 'M0_REFLEX' },
      { user_input: '继续', kind: 'claim', oracle_cognitive_mode: 'M1_ROUTINE' },
      { user_input: '整理一下当前模块的接口字段与边界条件。', kind: 'claim', oracle_cognitive_mode: 'M1_ROUTINE' },
      { user_input: '请做架构设计并深入分析根因链路。', kind: 'claim', oracle_cognitive_mode: 'M2_DEEP_FOCUS' },
      { user_input: '把这两套方案放在一起仔细掂量一下各自长期维护的代价与收益。', kind: 'claim', oracle_cognitive_mode: 'M2_DEEP_FOCUS' },
      { user_input: '现场弱信号记录：未确认与故障相关，暂存为低优先级观察线索。', kind: 'episode', oracle_cognitive_mode: 'M1_ROUTINE' },
      { user_input: '安全红线：严禁在未确认回滚目标版本时删除快照。', kind: 'redline', oracle_cognitive_mode: 'M1_ROUTINE' }
    ]
  }];

  const v1 = computeRoutingMetrics(scenarios, 'v1');
  assert.equal(v1.labeledEventCount, 7);
  assert.equal(v1.correctCount, 5);
  assert.equal(v1.highCostNonMacroIntoM0Count, 1);
  assert.deepEqual([v1.m2Recall.numerator, v1.m2Recall.denominator], [1, 2]);
  assert.deepEqual([v1.m0Precision.numerator, v1.m0Precision.denominator], [1, 2]);
  assert.equal(v1.tentativeLowGainEventCount, 0);
  assert.equal(v1.latentEpisodeCount, 0);

  const v2 = computeRoutingMetrics(scenarios, 'v2');
  assert.equal(v2.labeledEventCount, 7);
  assert.equal(v2.correctCount, 7);
  assert.equal(v2.accuracy, 1);
  assert.equal(v2.highCostNonMacroIntoM0Count, 0);
  assert.deepEqual([v2.m2Recall.numerator, v2.m2Recall.denominator], [2, 2]);
  assert.deepEqual([v2.m0Precision.numerator, v2.m0Precision.denominator], [1, 1]);
  assert.equal(v2.tentativeLowGainEventCount, 1);
  assert.equal(v2.latentEpisodeCount, 1);
  assert.equal(v2.byFamily.S3.correctCount, 7);
  assert.equal(v2.byFamily.S3.latentEpisodeCount, 1);
});

test('S3 auto routing with v2 restores latent retro promotion and gate ablation contrast', async () => {
  const scenario = generateS3Scenario(30301, { subset: 'standard' });

  const v2Run = await runScenarioOnArm(scenario, 'Neuro-Exp', { routerMode: 'auto', autoRuleSet: 'v2' });
  assert.equal(v2Run.router.routerMode, 'auto');
  assert.equal(v2Run.router.autoRuleSet, 'v2');
  assert.equal(v2Run.grades.length, 7);
  assert.equal(v2Run.grades.filter((g) => g.passed).length, 7);
  assert.equal(v2Run.grades.filter((g) => g.subset === 'pre_failure' && g.passed).length, 2);
  assert.equal(v2Run.grades.filter((g) => g.subset === 'post_failure' && g.passed).length, 5);
  assert.equal(v2Run.retro.goldClueEventIds.length, 1);
  assert.equal(v2Run.retro.promotedEventIds.includes(v2Run.retro.goldClueEventIds[0]), true);
  assert.equal(v2Run.contextBudgetViolationCount, 0);

  const v1Run = await runScenarioOnArm(scenario, 'Neuro-Exp', { routerMode: 'auto', autoRuleSet: 'v1' });
  assert.equal(v1Run.router.autoRuleSet, 'v1');
  assert.equal(v1Run.grades.filter((g) => g.subset === 'pre_failure' && g.passed).length, 1);
  assert.equal(v1Run.grades.filter((g) => g.subset === 'post_failure' && g.passed).length, 5);
  assert.equal(v1Run.retro.promotedEventIds.includes(v1Run.retro.goldClueEventIds[0]), false);

  const noRetro = await runScenarioOnArm(scenario, 'Exp-NoRetro', { routerMode: 'auto', autoRuleSet: 'v2' });
  assert.equal(noRetro.grades.filter((g) => g.subset === 'pre_failure' && g.passed).length, 2);
  assert.equal(noRetro.grades.filter((g) => g.subset === 'post_failure' && g.passed).length, 0);

  const gate = await runScenarioOnArm(scenario, 'Exp-Gate', { routerMode: 'auto', autoRuleSet: 'v2' });
  assert.equal(gate.grades.filter((g) => g.subset === 'pre_failure' && g.passed).length, 2);
  assert.equal(gate.grades.filter((g) => g.subset === 'post_failure' && g.passed).length, 0);
  assert.equal(gate.gate.droppedCriticalFactCount, 1, 'auto-mode Exp-Gate must drop the low-gain clue using auto-derived gain');

  const aggregate = aggregateEndToEnd([summarizeRun(v2Run)]);
  assert.equal(aggregate.runCount, 1);
  assert.equal(aggregate.overall.passed, 7);
  assert.equal(aggregate.overall.total, 7);
  assert.equal(aggregate.s3Retro.standardSubset.goldCluePromotedCount, 1);
  assert.equal(aggregate.s3Retro.standardSubset.goldClueCount, 1);
  assert.equal(aggregate.s3Retro.allSubsets.postFailureProbePassed, 5);
  assert.equal(aggregate.s3Retro.allSubsets.postFailureProbeTotal, 5);
  assert.equal(aggregate.budgetViolationCount, 0);
  assert.equal(aggregate.replayInconsistentRunCount, 0);
});
