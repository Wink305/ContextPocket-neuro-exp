#!/usr/bin/env node
// Router diagnostic for M0.1.5-2 (D-09 strict: offline deterministic mock only).
// Quantifies auto-router loss across all five scenario families on two seed pools:
//   - gate01: the locked 68 Gate 0.1 instances (default seeds);
//   - independent: disjoint seed bases (S1 11000, S2 21000, S3 31000, X1 41000, X2 41100).
// Both pools use the same generators and text templates, so the independent pool checks
// seed/selection robustness only, NOT open-world paraphrase generalization.
// Compares auto rule sets v1 (legacy, ablation) vs v2 (default) offline routing accuracy
// and end-to-end Neuro-Exp pass rates against an oracle ceiling, plus S3 ablation contrast.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import {
  generateS1Batch,
  generateS2Batch,
  generateS3Batch,
  generateX1Batch,
  generateX2Batch
} from '../scenarios/index.js';
import { runScenarioOnArm } from '../harness/scenario-runner.js';
import {
  createEffortRouter,
  AUTO_RULE_SETS,
  DEFAULT_AUTO_RULE_SET,
  TENTATIVE_OBSERVATION_GAIN
} from '../src/router/effort-router.js';
import { LATENT_GAIN_THRESHOLD } from '../src/store/derived-store.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const ROUTER_DIAGNOSTIC_SCHEMA = 'neuro-router-diagnostic/v1';
export const COGNITIVE_MODES = Object.freeze(['M0_REFLEX', 'M1_ROUTINE', 'M2_DEEP_FOCUS']);
export const FAMILIES = Object.freeze(['S1', 'S2', 'S3', 'X1', 'X2']);
export const POOL_SEED_BASES = Object.freeze({
  gate01: Object.freeze({ s1: 10100, s2: 20200, s3: 30300, x1: 40400, x2: 40500 }),
  independent: Object.freeze({ s1: 11000, s2: 21000, s3: 31000, x1: 41000, x2: 41100 })
});

export const ROUTER_DIAGNOSTIC_DISCLAIMER =
  '本诊断只使用虚拟时钟与确定性 mock model client（零 API Key、零网络调用）。两套种子池共享同一批剧本生成器与文本模板，independent 池只验证种子/选项稳健性，不证明开放世界语义泛化；mock 通过率与路由准确率不构成机制效力或 Gate 0.1 通过证明。';

export const USAGE = `Usage:
  node scripts/run-router-diagnostic.mjs [options]

Options:
  --out <dir>             Output directory (default: bench/results/local/router-diagnostic)
  --pools <list>          Comma list of gate01, independent (default: both)
  --rule-sets <list>      Comma list of v1, v2 (default: both)
  --concurrency <n>       Parallel scenario-arm runs (default: 4)
  --budget <n>            Workbench budget B (default: 4096)
  --native-window <n>     Baseline-1a native window (default: 32768)
  --skip-end-to-end       Only compute offline routing confusion metrics
  --help                  Show this help
`;

function round4(n) {
  return n === null || n === undefined ? null : Math.round(n * 10000) / 10000;
}

function round2(n) {
  return n === null || n === undefined ? null : Math.round(n * 100) / 100;
}

function rateOf(passed, total) {
  return total > 0 ? round4(passed / total) : null;
}

function withRate(counts) {
  return { ...counts, passRate: rateOf(counts.passed, counts.total) };
}

function parseList(raw, allowed, label) {
  const items = String(raw).split(',').map((s) => s.trim()).filter(Boolean);
  if (items.length === 0) throw new Error(`${label} must not be empty`);
  for (const item of items) {
    if (!allowed.includes(item)) throw new Error(`unknown ${label} '${item}' (allowed: ${allowed.join(', ')})`);
  }
  return [...new Set(items)];
}

function parsePositiveInt(raw, label) {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`invalid positive integer for ${label}: ${raw}`);
  return n;
}

export function parseArgs(argv) {
  const opts = {
    out: path.join(repoRoot, 'bench/results/local/router-diagnostic'),
    pools: ['gate01', 'independent'],
    ruleSets: [...AUTO_RULE_SETS],
    concurrency: 4,
    budgetTokens: 4096,
    nativeWindowTokens: 32768,
    skipEndToEnd: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--out') opts.out = path.resolve(argv[++i]);
    else if (a === '--pools') opts.pools = parseList(argv[++i], ['gate01', 'independent'], 'pool');
    else if (a === '--rule-sets') opts.ruleSets = parseList(argv[++i], [...AUTO_RULE_SETS], 'rule set');
    else if (a === '--concurrency') opts.concurrency = parsePositiveInt(argv[++i], 'concurrency');
    else if (a === '--budget') opts.budgetTokens = parsePositiveInt(argv[++i], 'budget');
    else if (a === '--native-window') opts.nativeWindowTokens = parsePositiveInt(argv[++i], 'native-window');
    else if (a === '--skip-end-to-end') opts.skipEndToEnd = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument '${a}'`);
  }
  return opts;
}

export function buildPool(poolName, options = {}) {
  const bases = POOL_SEED_BASES[poolName];
  if (!bases) throw new Error(`unknown pool '${poolName}'`);
  const budget = options.budgetTokens ? { budgetTokens: options.budgetTokens } : {};
  return [
    ...generateS1Batch({ seedBase: bases.s1, ...budget }),
    ...generateS2Batch({ seedBase: bases.s2, ...budget }),
    ...generateS3Batch({ seedBase: bases.s3, ...budget }),
    ...generateX1Batch({ seedBase: bases.x1, ...budget }),
    ...generateX2Batch({ seedBase: bases.x2, ...budget })
  ];
}

function emptyMatrix() {
  const matrix = {};
  for (const oracle of COGNITIVE_MODES) {
    matrix[oracle] = {};
    for (const pred of COGNITIVE_MODES) matrix[oracle][pred] = 0;
  }
  return matrix;
}

function routingStats({ labeled, correct, matrix, highCost, lowGain, tentativeLowGain, latentEpisodes }) {
  const m2Row = COGNITIVE_MODES.reduce((acc, pred) => acc + matrix.M2_DEEP_FOCUS[pred], 0);
  const m0Col = COGNITIVE_MODES.reduce((acc, oracle) => acc + matrix[oracle].M0_REFLEX, 0);
  return {
    labeledEventCount: labeled,
    correctCount: correct,
    accuracy: rateOf(correct, labeled),
    highCostNonMacroIntoM0Count: highCost,
    highCostRate: rateOf(highCost, labeled),
    m2Recall: { numerator: matrix.M2_DEEP_FOCUS.M2_DEEP_FOCUS, denominator: m2Row, rate: rateOf(matrix.M2_DEEP_FOCUS.M2_DEEP_FOCUS, m2Row) },
    m0Precision: { numerator: matrix.M0_REFLEX.M0_REFLEX, denominator: m0Col, rate: rateOf(matrix.M0_REFLEX.M0_REFLEX, m0Col) },
    lowGainEventCount: lowGain,
    tentativeLowGainEventCount: tentativeLowGain,
    latentEpisodeCount: latentEpisodes,
    confusionMatrix: matrix
  };
}

/**
 * Offline routing confusion metrics for one scenario pool and one auto rule set.
 * Uses the same input shape as MemoryRuntime.pushTurn for user steps.
 */
export function computeRoutingMetrics(scenarios, ruleSet) {
  const router = createEffortRouter({ routerMode: 'auto', autoRuleSet: ruleSet });
  const matrix = emptyMatrix();
  const famState = {};
  for (const fam of FAMILIES) famState[fam] = { labeled: 0, correct: 0, matrix: emptyMatrix(), highCost: 0, lowGain: 0, tentativeLowGain: 0, latentEpisodes: 0 };
  const lowGainByKind = {};
  const tentativeLowGainByFamily = {};
  const mismatchSamples = [];
  let labeled = 0;
  let correct = 0;
  let highCost = 0;
  let lowGain = 0;
  let tentativeLowGain = 0;
  let latentEpisodes = 0;

  for (const scenario of scenarios) {
    const fam = scenario.scenario_family;
    if (!famState[fam]) continue;
    for (const step of scenario.steps || []) {
      if (typeof step.user_input !== 'string' || step.user_input.length === 0) continue;
      const oracle = step.oracle_cognitive_mode;
      if (!COGNITIVE_MODES.includes(oracle)) continue;
      const kind = step.kind || (step.redline === true ? 'redline' : 'claim');
      const res = router.route({
        text: step.user_input,
        kind,
        signal_source: step.signal_source || 'user_instruction'
      });
      const pred = res.cognitive_mode;
      matrix[oracle][pred] += 1;
      famState[fam].matrix[oracle][pred] += 1;
      labeled += 1;
      famState[fam].labeled += 1;
      if (pred === oracle) {
        correct += 1;
        famState[fam].correct += 1;
      } else if (mismatchSamples.length < 20) {
        mismatchSamples.push({
          family: fam,
          seed: scenario.seed,
          oracle,
          predicted: pred,
          textHead: step.user_input.slice(0, 60)
        });
      }
      if (oracle !== 'M0_REFLEX' && pred === 'M0_REFLEX') {
        highCost += 1;
        famState[fam].highCost += 1;
      }
      if (res.encoding_gain < LATENT_GAIN_THRESHOLD) {
        lowGain += 1;
        famState[fam].lowGain += 1;
        lowGainByKind[kind] = (lowGainByKind[kind] || 0) + 1;
        if (kind === 'episode') {
          latentEpisodes += 1;
          famState[fam].latentEpisodes += 1;
        }
      }
      if (res.rationale.includes('tentative_observation_low_gain')) {
        tentativeLowGain += 1;
        famState[fam].tentativeLowGain += 1;
        tentativeLowGainByFamily[fam] = (tentativeLowGainByFamily[fam] || 0) + 1;
      }
    }
  }

  const byFamily = {};
  for (const fam of FAMILIES) {
    const st = famState[fam];
    byFamily[fam] = routingStats({
      labeled: st.labeled,
      correct: st.correct,
      matrix: st.matrix,
      highCost: st.highCost,
      lowGain: st.lowGain,
      tentativeLowGain: st.tentativeLowGain,
      latentEpisodes: st.latentEpisodes
    });
  }
  return {
    ruleSet,
    ...routingStats({ labeled, correct, matrix, highCost, lowGain, tentativeLowGain, latentEpisodes }),
    lowGainByKind,
    tentativeLowGainByFamily,
    byFamily,
    mismatchSamples
  };
}

function summarizeRetro(run) {
  const promoted = new Set(run.retro?.promotedEventIds || []);
  const gold = run.retro?.goldClueEventIds || [];
  const decoys = run.retro?.decoyLatentEventIds || [];
  const postGrades = run.retro?.postFailureProbeGrades || [];
  return {
    promotedTotal: promoted.size,
    goldClueCount: gold.length,
    goldCluePromotedCount: gold.filter((id) => promoted.has(id)).length,
    decoyLatentCount: decoys.length,
    decoyPromotedCount: decoys.filter((id) => promoted.has(id)).length,
    postFailureProbeTotal: postGrades.length,
    postFailureProbePassed: postGrades.filter((g) => g.passed).length
  };
}

export function summarizeRun(run) {
  const byFamily = {};
  const bySubset = {};
  let passed = 0;
  let total = 0;
  for (const g of run.grades || []) {
    total += 1;
    if (g.passed) passed += 1;
    const fam = run.scenarioFamily;
    byFamily[fam] = byFamily[fam] || { passed: 0, total: 0 };
    byFamily[fam].total += 1;
    if (g.passed) byFamily[fam].passed += 1;
    const sub = g.subset || 'default';
    bySubset[sub] = bySubset[sub] || { passed: 0, total: 0 };
    bySubset[sub].total += 1;
    if (g.passed) bySubset[sub].passed += 1;
  }
  return {
    scenarioKey: run.scenarioKey,
    scenarioFamily: run.scenarioFamily,
    seed: run.seed,
    subsetLabel: run.subsetLabel,
    armId: run.armId,
    routerMode: run.routerMode,
    autoRuleSet: run.router?.autoRuleSet ?? null,
    passed,
    total,
    byFamily,
    bySubset,
    retro: summarizeRetro(run),
    gateDroppedCriticalFactCount: run.gate ? run.gate.droppedCriticalFactCount : null,
    gateCriticalFactTotal: run.gate ? run.gate.criticalFactTotal : null,
    contextBudgetViolationCount: run.contextBudgetViolationCount || 0,
    replayConsistent: run.replayCheck ? run.replayCheck.consistent === true : null
  };
}

function addRetro(acc, r) {
  acc.promotedTotal += r.promotedTotal;
  acc.goldClueCount += r.goldClueCount;
  acc.goldCluePromotedCount += r.goldCluePromotedCount;
  acc.decoyLatentCount += r.decoyLatentCount;
  acc.decoyPromotedCount += r.decoyPromotedCount;
  acc.postFailureProbeTotal += r.postFailureProbeTotal;
  acc.postFailureProbePassed += r.postFailureProbePassed;
}

function finalizeRetro(acc) {
  return {
    ...acc,
    goldClueRetroRecall: rateOf(acc.goldCluePromotedCount, acc.goldClueCount),
    retroPromotionPrecision: acc.promotedTotal > 0 ? round4(acc.goldCluePromotedCount / acc.promotedTotal) : null,
    postFailureProbePassRate: rateOf(acc.postFailureProbePassed, acc.postFailureProbeTotal)
  };
}

export function aggregateEndToEnd(runs) {
  const overall = { passed: 0, total: 0 };
  const byFamily = {};
  const byFamilySubset = {};
  const s3Retro = {
    all: { promotedTotal: 0, goldClueCount: 0, goldCluePromotedCount: 0, decoyLatentCount: 0, decoyPromotedCount: 0, postFailureProbeTotal: 0, postFailureProbePassed: 0 },
    standard: { promotedTotal: 0, goldClueCount: 0, goldCluePromotedCount: 0, decoyLatentCount: 0, decoyPromotedCount: 0, postFailureProbeTotal: 0, postFailureProbePassed: 0 },
    hard: { promotedTotal: 0, goldClueCount: 0, goldCluePromotedCount: 0, decoyLatentCount: 0, decoyPromotedCount: 0, postFailureProbeTotal: 0, postFailureProbePassed: 0 }
  };
  let budgetViolations = 0;
  let replayChecked = 0;
  let replayInconsistent = 0;
  let gateDropped = 0;
  let gateTotal = 0;

  for (const r of runs) {
    overall.passed += r.passed;
    overall.total += r.total;
    for (const [fam, v] of Object.entries(r.byFamily)) {
      byFamily[fam] = byFamily[fam] || { passed: 0, total: 0 };
      byFamily[fam].passed += v.passed;
      byFamily[fam].total += v.total;
    }
    for (const [sub, v] of Object.entries(r.bySubset)) {
      byFamilySubset[r.scenarioFamily] = byFamilySubset[r.scenarioFamily] || {};
      byFamilySubset[r.scenarioFamily][sub] = byFamilySubset[r.scenarioFamily][sub] || { passed: 0, total: 0 };
      byFamilySubset[r.scenarioFamily][sub].passed += v.passed;
      byFamilySubset[r.scenarioFamily][sub].total += v.total;
    }
    if (r.scenarioFamily === 'S3') {
      addRetro(s3Retro.all, r.retro);
      const bucket = r.subsetLabel === 'hard' ? s3Retro.hard : s3Retro.standard;
      addRetro(bucket, r.retro);
    }
    budgetViolations += r.contextBudgetViolationCount;
    if (r.replayConsistent !== null) {
      replayChecked += 1;
      if (!r.replayConsistent) replayInconsistent += 1;
    }
    if (r.gateDroppedCriticalFactCount !== null) {
      gateDropped += r.gateDroppedCriticalFactCount;
      gateTotal += r.gateCriticalFactTotal || 0;
    }
  }

  const byFamilyOut = {};
  for (const fam of FAMILIES) byFamilyOut[fam] = withRate(byFamily[fam] || { passed: 0, total: 0 });
  const byFamilySubsetOut = {};
  for (const [fam, subsets] of Object.entries(byFamilySubset)) {
    byFamilySubsetOut[fam] = {};
    for (const [sub, v] of Object.entries(subsets)) byFamilySubsetOut[fam][sub] = withRate(v);
  }
  return {
    runCount: runs.length,
    overall: withRate(overall),
    byFamily: byFamilyOut,
    byFamilySubset: byFamilySubsetOut,
    s3Retro: {
      allSubsets: finalizeRetro(s3Retro.all),
      standardSubset: finalizeRetro(s3Retro.standard),
      hardSubsetZeroOverlap: finalizeRetro(s3Retro.hard)
    },
    gateCriticalOmission: {
      droppedCriticalFactCount: gateDropped,
      criticalFactTotal: gateTotal,
      gateCriticalOmissionRate: gateTotal > 0 ? round4(gateDropped / gateTotal) : null
    },
    budgetViolationCount: budgetViolations,
    replayCheckedRunCount: replayChecked,
    replayInconsistentRunCount: replayInconsistent
  };
}

export function attachComparisons(poolResult) {
  const oracle = poolResult.endToEnd?.oracle;
  if (!oracle) return poolResult;
  for (const [key, cur] of Object.entries(poolResult.endToEnd)) {
    if (key === 'oracle') continue;
    const familiesWithRuns = FAMILIES.filter((fam) => (cur.byFamily?.[fam]?.total || 0) > 0);
    const scope = familiesWithRuns.length === 1 ? familiesWithRuns[0] : 'all';
    const rateOfCounts = (c) => (c && c.total > 0 ? c.passed / c.total : null);
    const byFamilyDeltaPp = {};
    for (const fam of FAMILIES) {
      const a = rateOfCounts(cur.byFamily?.[fam]);
      const o = rateOfCounts(oracle.byFamily?.[fam]);
      byFamilyDeltaPp[fam] = a === null || o === null ? null : round2((a - o) * 100);
    }
    const curRate = rateOfCounts(cur.overall);
    const baselineRate = scope === 'all' ? rateOfCounts(oracle.overall) : rateOfCounts(oracle.byFamily?.[scope]);
    cur.vsOracle = {
      scope,
      overallDeltaPp: curRate === null || baselineRate === null ? null : round2((curRate - baselineRate) * 100),
      byFamilyDeltaPp
    };
  }
  const v1 = poolResult.routing?.v1;
  const v2 = poolResult.routing?.v2;
  if (v1 && v2) {
    poolResult.routingComparison = {
      accuracyDeltaPp: round2((v2.accuracy - v1.accuracy) * 100),
      highCostReductionCount: v1.highCostNonMacroIntoM0Count - v2.highCostNonMacroIntoM0Count,
      m2RecallDeltaPp: round2(((v2.m2Recall.rate ?? 0) - (v1.m2Recall.rate ?? 0)) * 100),
      tentativeLowGainEventDeltaCount: v2.tentativeLowGainEventCount - v1.tentativeLowGainEventCount
    };
  }
  return poolResult;
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function runWorker() {
    while (true) {
      const idx = next;
      next += 1;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker()));
  return results;
}

export function buildEndToEndTasks(scenarios, ruleSets) {
  const tasks = [];
  for (const scenario of scenarios) {
    tasks.push({ key: 'oracle', scenario, armId: 'Neuro-Exp', options: { routerMode: 'oracle' } });
    for (const rs of ruleSets) {
      tasks.push({ key: `auto-${rs}`, scenario, armId: 'Neuro-Exp', options: { routerMode: 'auto', autoRuleSet: rs } });
    }
    if (scenario.scenario_family === 'S3') {
      for (const rs of ruleSets) {
        tasks.push({ key: `auto-${rs}-NoRetro`, scenario, armId: 'Exp-NoRetro', options: { routerMode: 'auto', autoRuleSet: rs } });
        tasks.push({ key: `auto-${rs}-Gate`, scenario, armId: 'Exp-Gate', options: { routerMode: 'auto', autoRuleSet: rs } });
      }
    }
  }
  return tasks;
}

export async function runDiagnostic(opts) {
  const started = performance.now();
  const originalFetch = globalThis.fetch;
  let networkAttemptCount = 0;
  globalThis.fetch = () => {
    networkAttemptCount += 1;
    throw new Error('network disabled in router diagnostic');
  };
  const report = {
    schema: ROUTER_DIAGNOSTIC_SCHEMA,
    generatedAtSimTimeIso: null,
    mode: 'mock_router_diagnostic',
    mock_diagnostic_only: true,
    realApiExecuted: false,
    apiKeyUsed: false,
    networkUsed: false,
    gate_0_1_pass_declared: false,
    disclaimer: ROUTER_DIAGNOSTIC_DISCLAIMER,
    config: {
      budgetTokens: opts.budgetTokens,
      nativeWindowTokens: opts.nativeWindowTokens,
      concurrency: opts.concurrency,
      defaultAutoRuleSet: DEFAULT_AUTO_RULE_SET,
      tentativeObservationGain: TENTATIVE_OBSERVATION_GAIN,
      latentGainThreshold: LATENT_GAIN_THRESHOLD,
      pools: opts.pools,
      ruleSets: opts.ruleSets,
      poolSeedBases: Object.fromEntries(opts.pools.map((p) => [p, POOL_SEED_BASES[p]]))
    },
    pools: {}
  };

  try {
    for (const poolName of opts.pools) {
      const scenarios = buildPool(poolName, { budgetTokens: opts.budgetTokens });
      const poolResult = {
        pool: poolName,
        seedBases: POOL_SEED_BASES[poolName],
        instanceCount: scenarios.length,
        routing: {},
        endToEnd: {}
      };
      for (const rs of opts.ruleSets) {
        poolResult.routing[rs] = computeRoutingMetrics(scenarios, rs);
      }
      if (!opts.skipEndToEnd) {
        const tasks = buildEndToEndTasks(scenarios, opts.ruleSets);
        const runs = await runPool(tasks, opts.concurrency, async (task) => {
          const run = await runScenarioOnArm(task.scenario, task.armId, {
            budgetTokens: opts.budgetTokens,
            nativeWindowTokens: opts.nativeWindowTokens,
            ...task.options
          });
          return { key: task.key, compact: summarizeRun(run) };
        });
        const buckets = {};
        for (const { key, compact } of runs) {
          buckets[key] = buckets[key] || [];
          buckets[key].push(compact);
        }
        for (const [key, bucket] of Object.entries(buckets)) {
          poolResult.endToEnd[key] = aggregateEndToEnd(bucket);
        }
        attachComparisons(poolResult);
      }
      report.pools[poolName] = poolResult;
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  report.networkAttemptCount = networkAttemptCount;
  report.wallMsTelemetryOnly = Math.round(performance.now() - started);
  return report;
}

export function renderDiagnosticMarkdown(report) {
  const lines = [];
  lines.push('# 路由诊断报告（M0.1.5-2，mock_diagnostic_only）');
  lines.push('');
  lines.push(`- schema：\`${report.schema}\`；模式：\`${report.mode}\`；\`mock_diagnostic_only\` = ${report.mock_diagnostic_only}`);
  lines.push(`- 预算：\`B=${report.config.budgetTokens}\`、1a 原生窗口 \`${report.config.nativeWindowTokens}\`；默认 auto 规则集 \`${report.config.defaultAutoRuleSet}\`（旧 \`v1\` 仅作消融/回退）`);
  lines.push(`- 潜在线索阈值：\`LATENT_GAIN_THRESHOLD=${report.config.latentGainThreshold}\`；暂定观察低增益：\`${report.config.tentativeObservationGain}\``);
  lines.push(`- 零网络守卫：\`networkAttemptCount = ${report.networkAttemptCount}\`；墙钟耗时（仅遥测）：${report.wallMsTelemetryOnly} ms`);
  lines.push(`- 声明：${report.disclaimer}`);
  lines.push('');

  for (const [poolName, pool] of Object.entries(report.pools)) {
    lines.push(`## 种子池 \`${poolName}\`（${pool.instanceCount} 个实例）`);
    lines.push('');
    lines.push(`种子基：\`${JSON.stringify(pool.seedBases)}\`。`);
    lines.push('');
    lines.push('### 离线路由混淆指标');
    lines.push('');
    lines.push('| 规则集 | 标注事件 | 正确 | 准确率 | 高代价误判 (n/率) | M2 召回 (n/d) | M0 精确率 (n/d) | 暂定低增益事件 | 潜隐 episode |');
    lines.push('|---|---|---|---|---|---|---|---|---|');
    for (const [rs, r] of Object.entries(pool.routing)) {
      lines.push(`| \`${rs}\` | ${r.labeledEventCount} | ${r.correctCount} | ${(r.accuracy * 100).toFixed(2)}% | ${r.highCostNonMacroIntoM0Count} (${(r.highCostRate * 100).toFixed(2)}%) | ${r.m2Recall.numerator}/${r.m2Recall.denominator} (${r.m2Recall.rate === null ? 'n/a' : (r.m2Recall.rate * 100).toFixed(2) + '%'}) | ${r.m0Precision.numerator}/${r.m0Precision.denominator} (${r.m0Precision.rate === null ? 'n/a' : (r.m0Precision.rate * 100).toFixed(2) + '%'}) | ${r.tentativeLowGainEventCount} | ${r.latentEpisodeCount} |`);
    }
    lines.push('');
    for (const [rs, r] of Object.entries(pool.routing)) {
      lines.push(`\`${rs}\` 混淆矩阵（行 = oracle 标签，列 = auto 预测）：`);
      lines.push('');
      lines.push('| oracle \\ pred | M0_REFLEX | M1_ROUTINE | M2_DEEP_FOCUS |');
      lines.push('|---|---|---|---|');
      for (const oracle of COGNITIVE_MODES) {
        lines.push(`| ${oracle} | ${r.confusionMatrix[oracle].M0_REFLEX} | ${r.confusionMatrix[oracle].M1_ROUTINE} | ${r.confusionMatrix[oracle].M2_DEEP_FOCUS} |`);
      }
      lines.push('');
    }
    if (pool.routingComparison) {
      const c = pool.routingComparison;
      lines.push(`\`v1\` → \`v2\`：准确率 ${c.accuracyDeltaPp >= 0 ? '+' : ''}${c.accuracyDeltaPp}pp，高代价误判减少 ${c.highCostReductionCount}，M2 召回 ${c.m2RecallDeltaPp >= 0 ? '+' : ''}${c.m2RecallDeltaPp}pp，暂定低增益事件 +${c.tentativeLowGainEventDeltaCount}。`);
      lines.push('');
    }
    lines.push('### 分族离线路由指标');
    lines.push('');
    lines.push('| 规则集 | 族 | 标注 | 正确 | 准确率 | 高代价误判 | M2 召回 |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const [rs, r] of Object.entries(pool.routing)) {
      for (const fam of FAMILIES) {
        const f = r.byFamily[fam];
        lines.push(`| \`${rs}\` | ${fam} | ${f.labeledEventCount} | ${f.correctCount} | ${f.accuracy === null ? 'n/a' : (f.accuracy * 100).toFixed(2) + '%'} | ${f.highCostNonMacroIntoM0Count} | ${f.m2Recall.numerator}/${f.m2Recall.denominator} |`);
      }
    }
    lines.push('');

    if (!pool.endToEnd || Object.keys(pool.endToEnd).length === 0) {
      lines.push('（已跳过端到端运行）');
      lines.push('');
      continue;
    }
    lines.push('### 端到端通过率（Neuro-Exp 与 S3 消融臂，mock 诊断）');
    lines.push('');
    lines.push('| 条件 | 运行数 | 总体通过 | 通过率 | 相对 oracle | S1 | S2 | S3 | X1 | X2 |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const [key, e] of Object.entries(pool.endToEnd)) {
      const delta = e.vsOracle
        ? `${e.vsOracle.overallDeltaPp >= 0 ? '+' : ''}${e.vsOracle.overallDeltaPp}pp (${e.vsOracle.scope === 'all' ? '全族' : e.vsOracle.scope + ' 子集'})`
        : '基准';
      const famRates = FAMILIES.map((fam) => {
        const f = e.byFamily[fam];
        return f && f.total > 0 ? `${(f.passRate * 100).toFixed(2)}% (${f.passed}/${f.total})` : 'n/a';
      });
      lines.push(`| \`${key}\` | ${e.runCount} | ${e.overall.passed}/${e.overall.total} | ${(e.overall.passRate * 100).toFixed(2)}% | ${delta} | ${famRates.join(' | ')} |`);
    }
    lines.push('');
    lines.push('### S3 倒溯与消融对比（mock 诊断）');
    lines.push('');
    lines.push('| 条件 | 运行数 | S3 pre_failure | S3 post_failure | standard 金线索提升 | hard 金线索提升 | 全 S3 提升/金线索 | gate 丢弃关键事实 | gate 漏记率 |');
    lines.push('|---|---|---|---|---|---|---|---|---|');
    for (const [key, e] of Object.entries(pool.endToEnd)) {
      const pre = e.byFamilySubset.S3?.pre_failure;
      const post = e.byFamilySubset.S3?.post_failure;
      const fmt = (v) => (v && v.total > 0 ? `${(v.passRate * 100).toFixed(2)}% (${v.passed}/${v.total})` : 'n/a');
      const r = e.s3Retro;
      const gate = e.gateCriticalOmission;
      lines.push(`| \`${key}\` | ${e.runCount} | ${fmt(pre)} | ${fmt(post)} | ${r.standardSubset.goldCluePromotedCount}/${r.standardSubset.goldClueCount} | ${r.hardSubsetZeroOverlap.goldCluePromotedCount}/${r.hardSubsetZeroOverlap.goldClueCount} | ${r.allSubsets.goldCluePromotedCount}/${r.allSubsets.goldClueCount} | ${gate.droppedCriticalFactCount}/${gate.criticalFactTotal} | ${gate.gateCriticalOmissionRate === null ? 'n/a' : gate.gateCriticalOmissionRate} |`);
    }
    lines.push('');
    lines.push('### 分族通过率差（相对 oracle，pp）');
    lines.push('');
    lines.push('| 条件 | 总体 | S1 | S2 | S3 | X1 | X2 | 预算越界 | replay 不一致 |');
    lines.push('|---|---|---|---|---|---|---|---|---|');
    for (const [key, e] of Object.entries(pool.endToEnd)) {
      if (!e.vsOracle) continue;
      const d = e.vsOracle;
      lines.push(`| \`${key}\` | ${d.overallDeltaPp >= 0 ? '+' : ''}${d.overallDeltaPp}pp | ${d.byFamilyDeltaPp.S1} | ${d.byFamilyDeltaPp.S2} | ${d.byFamilyDeltaPp.S3} | ${d.byFamilyDeltaPp.X1} | ${d.byFamilyDeltaPp.X2} | ${e.budgetViolationCount} | ${e.replayInconsistentRunCount} |`);
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

export function summarizeReport(report) {
  const summary = {
    schema: report.schema,
    mode: report.mode,
    mock_diagnostic_only: report.mock_diagnostic_only,
    networkAttemptCount: report.networkAttemptCount,
    wallMsTelemetryOnly: report.wallMsTelemetryOnly,
    pools: {}
  };
  for (const [poolName, pool] of Object.entries(report.pools)) {
    const p = {
      instanceCount: pool.instanceCount,
      routing: {},
      endToEnd: {}
    };
    for (const [rs, r] of Object.entries(pool.routing)) {
      p.routing[rs] = {
        labeledEventCount: r.labeledEventCount,
        correctCount: r.correctCount,
        accuracy: r.accuracy,
        highCostNonMacroIntoM0Count: r.highCostNonMacroIntoM0Count,
        m2Recall: r.m2Recall,
        m0Precision: r.m0Precision,
        lowGainEventCount: r.lowGainEventCount,
        tentativeLowGainEventCount: r.tentativeLowGainEventCount,
        latentEpisodeCount: r.latentEpisodeCount
      };
    }
    if (pool.routingComparison) p.routingComparison = pool.routingComparison;
    for (const [key, e] of Object.entries(pool.endToEnd || {})) {
      p.endToEnd[key] = {
        runCount: e.runCount,
        overall: e.overall,
        vsOracle: e.vsOracle || null,
        s3Retro: e.s3Retro,
        gateCriticalOmission: e.gateCriticalOmission,
        budgetViolationCount: e.budgetViolationCount,
        replayInconsistentRunCount: e.replayInconsistentRunCount
      };
    }
    summary.pools[poolName] = p;
  }
  return summary;
}

export async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[router-diag] ${err.message}`);
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  if (opts.help) {
    console.log(USAGE);
    return;
  }
  const report = await runDiagnostic(opts);
  fs.mkdirSync(opts.out, { recursive: true });
  const jsonPath = path.join(opts.out, 'router-diagnostic.json');
  const mdPath = path.join(opts.out, 'router-diagnostic.md');
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  fs.writeFileSync(mdPath, renderDiagnosticMarkdown(report), 'utf8');
  const summary = summarizeReport(report);
  console.log('[router-diag] ---------------- 路由诊断摘要（mock_diagnostic_only） ----------------');
  for (const [poolName, p] of Object.entries(summary.pools)) {
    console.log(`[router-diag] 种子池 ${poolName}：${p.instanceCount} 实例`);
    for (const [rs, r] of Object.entries(p.routing)) {
      console.log(`[router-diag]   路由 ${rs}: 标注=${r.labeledEventCount} 正确=${r.correctCount} 准确率=${(r.accuracy * 100).toFixed(2)}% 高代价误判=${r.highCostNonMacroIntoM0Count} M2召回=${r.m2Recall.numerator}/${r.m2Recall.denominator} M0精确率=${r.m0Precision.numerator}/${r.m0Precision.denominator} 暂定低增益=${r.tentativeLowGainEventCount} 潜隐episode=${r.latentEpisodeCount}`);
    }
    for (const [key, e] of Object.entries(p.endToEnd)) {
      const delta = e.vsOracle
        ? ` (相对oracle ${e.vsOracle.scope === 'all' ? '' : e.vsOracle.scope + ' '}${e.vsOracle.overallDeltaPp >= 0 ? '+' : ''}${e.vsOracle.overallDeltaPp}pp)`
        : '';
      console.log(`[router-diag]   端到端 ${key}: ${e.overall.passed}/${e.overall.total} = ${(e.overall.passRate * 100).toFixed(2)}%${delta}; S3 std金线索=${e.s3Retro.standardSubset.goldCluePromotedCount}/${e.s3Retro.standardSubset.goldClueCount} post=${e.s3Retro.allSubsets.postFailureProbePassed}/${e.s3Retro.allSubsets.postFailureProbeTotal} gate漏记=${e.gateCriticalOmission.droppedCriticalFactCount}/${e.gateCriticalOmission.criticalFactTotal}`);
    }
  }
  console.log(`[router-diag] fetch 拦截次数=${report.networkAttemptCount}；工程指标：预算越界=${Object.values(summary.pools).flatMap((p) => Object.values(p.endToEnd)).reduce((a, e) => a + e.budgetViolationCount, 0)}，replay 不一致=${Object.values(summary.pools).flatMap((p) => Object.values(p.endToEnd)).reduce((a, e) => a + e.replayInconsistentRunCount, 0)}`);
  console.log(`[router-diag] 产物：${jsonPath} | ${mdPath}`);
  console.log(`[router-diag] 声明：${ROUTER_DIAGNOSTIC_DISCLAIMER}`);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  main().catch((err) => {
    console.error(`[router-diag] error: ${err && err.stack ? err.stack : err}`);
    process.exitCode = 1;
  });
}
