#!/usr/bin/env node
// M0.1.6-3 acceptance runner (D-09 strict: deterministic mock client, zero
// network/API keys, temporary fetch guard). Produces a deterministic JSON + MD
// report; no wall-clock timings are persisted. Mock/offline evidence proves
// engineering wiring/invariants only, never mechanism efficacy or Gate 0.1.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runScenarioOnArm } from '../harness/scenario-runner.js';
import { generateS3StructuralHardBatch } from '../scenarios/s3-structural-hard/generator.js';
import {
  generateS1Batch,
  generateS2Batch,
  generateS3Batch,
  generateX1Batch,
  generateX2Batch
} from '../scenarios/index.js';
import { GATE01_SEED_POOL, DUAL_VIEW_SEED_POOL } from '../src/governance/seeds.js';
import { verifyEvalLock } from './check-eval-lock.js';
import { runMutationTests } from './run-mutation-tests.js';
import { stableStringify, sha256Hex } from '../src/schema/canonical.js';
import { createRuntime } from '../src/runtime.js';
import { createClock } from '../src/clock.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GENERATED_AT_SIM_TIME_ISO = '2026-01-01T00:00:00.000Z';
const B3_FILE_REL = 'harness/baselines/bm25-state-table.js';
const HIDDEN_STRUCTURAL_SEED_BASE = 33000;
const HIDDEN_STRUCTURAL_COUNT = 8;
const PUBLIC_HARD_COUNT = 8;
const ONLINE_TIGHT_BUDGET = 2048;
const DEFAULT_SELFCHECK_EXPECTED = Object.freeze({
  totalInstanceCount: 68,
  totalArmRunCount: 516,
  totalProbeGradeCount: 7588,
  invariantCount: 29,
  neuroExpPassed: 1004,
  neuroExpTotal: 1044
});

function round6(v) {
  return Math.round(v * 1e6) / 1e6;
}

function mapPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function loop() {
    while (true) {
      const i = nextIndex;
      nextIndex += 1;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  }
  const workers = [];
  for (let i = 0; i < Math.max(1, Math.min(concurrency, items.length)); i += 1) workers.push(loop());
  return Promise.all(workers).then(() => results);
}

function extractGrades(run) {
  return (run.grades || []).map((g) => ({
    probeId: g.probeId,
    subset: g.subset || null,
    passed: g.passed === true,
    score: g.score,
    reason: g.reason || null,
    answer: g.answer || null,
    checkPassRate: g.checkPassRate
  }));
}

function summarizeRun(run) {
  const grades = extractGrades(run);
  const bySubset = {};
  for (const g of grades) {
    const key = g.subset || 'unknown';
    if (!bySubset[key]) bySubset[key] = { passed: 0, total: 0 };
    bySubset[key].total += 1;
    if (g.passed) bySubset[key].passed += 1;
  }
  return {
    scenarioKey: run.scenarioKey,
    scenarioId: run.scenarioId,
    seed: run.seed,
    subsetLabel: run.subsetLabel || null,
    armId: run.armId,
    passed: grades.filter((g) => g.passed).length,
    total: grades.length,
    bySubset,
    grades
  };
}

function deterministicSignature(run) {
  const grades = extractGrades(run);
  return sha256Hex(stableStringify({
    scenarioKey: run.scenarioKey,
    armId: run.armId,
    grades,
    tokens: run.tokens || null,
    contextBudgetViolationCount: run.contextBudgetViolationCount || 0,
    truncationObserved: run.truncationObserved === true,
    budgetCapTokens: run.budgetCapTokens
  }));
}

function signTestTwoSided(wins, losses) {
  const n = wins + losses;
  if (n === 0) return 1;
  const k = Math.min(wins, losses);
  let tail = 0;
  let comb = 1;
  for (let i = 0; i <= k; i += 1) {
    tail += comb;
    comb = comb * (n - i) / (i + 1);
  }
  const p = 2 * tail / (2 ** n);
  return Math.min(1, round6(p));
}

function comparePairedInstances(armA, armB, scenarios) {
  // Compare per-instance passed probe counts; pair by scenarioKey.
  const mapB = new Map(armB.instances.map((x) => [x.scenarioKey, x]));
  let wins = 0;
  let losses = 0;
  let ties = 0;
  let deltaSum = 0;
  let probeWins = 0;
  let probeLosses = 0;
  const pairs = [];
  for (const a of armA.instances) {
    const b = mapB.get(a.scenarioKey);
    if (!b) continue;
    const delta = a.passed - b.passed;
    deltaSum += delta;
    if (delta > 0) wins += 1;
    else if (delta < 0) losses += 1;
    else ties += 1;
    for (let i = 0; i < a.grades.length; i += 1) {
      const ga = a.grades[i];
      const gb = b.grades[i];
      if (!ga || !gb) continue;
      if (ga.passed && !gb.passed) probeWins += 1;
      if (!ga.passed && gb.passed) probeLosses += 1;
    }
    pairs.push({ scenarioKey: a.scenarioKey, passedA: a.passed, passedB: b.passed, delta });
  }
  const signTestP = signTestTwoSided(wins, losses);
  const significantPositive = signTestP < 0.05 && wins > losses;
  const significantNegative = signTestP < 0.05 && losses > wins;
  return {
    armA: armA.armId,
    armB: armB.armId,
    pairedInstances: pairs.length,
    instanceWins: wins,
    instanceLosses: losses,
    instanceTies: ties,
    meanDeltaPassedPerInstance: round6(deltaSum / Math.max(1, pairs.length)),
    exactSignTestTwoSidedP: signTestP,
    probeWins,
    probeLosses,
    verdict: significantPositive ? 'A_higher_significant' : (significantNegative ? 'B_higher_significant' : 'not_significant'),
    claimAllowed: significantPositive,
    note: 'Instance-level paired exact sign test; n=8 descriptive mock/offline evidence, not mechanism efficacy or Gate 0.1 pass evidence.'
  };
}

async function runArmsOnScenarios(scenarios, armIds, { concurrency = 4, budgetTokens } = {}) {
  const tasks = [];
  for (const scenario of scenarios) {
    for (const armId of armIds) {
      tasks.push({ scenario, armId });
    }
  }
  return mapPool(tasks, concurrency, async ({ scenario, armId }) => {
    const run = await runScenarioOnArm(scenario, armId, {
      ...(budgetTokens !== undefined ? { budgetTokens } : {})
    });
    return { scenario, run };
  });
}

function aggregateArm(scenarioCount, results, armId) {
  const runs = results.filter((x) => x.run.armId === armId).map((x) => summarizeRun(x.run));
  const bySubset = {};
  let passed = 0;
  let total = 0;
  for (const r of runs) {
    passed += r.passed;
    total += r.total;
    for (const [subset, v] of Object.entries(r.bySubset)) {
      if (!bySubset[subset]) bySubset[subset] = { passed: 0, total: 0 };
      bySubset[subset].passed += v.passed;
      bySubset[subset].total += v.total;
    }
  }
  return {
    armId,
    scenarioCount,
    passed,
    total,
    passRate: total > 0 ? round6(passed / total) : null,
    bySubset,
    instances: runs.map((r) => ({
      scenarioKey: r.scenarioKey,
      seed: r.seed,
      subsetLabel: r.subsetLabel,
      passed: r.passed,
      total: r.total,
      bySubset: r.bySubset,
      grades: r.grades
    }))
  };
}

function buildHiddenStructuralReport(results) {
  const scenarios = [...new Map(results.map((x) => [x.run.scenarioKey, x.scenario])).values()];
  const armIds = [...new Set(results.map((x) => x.run.armId))];
  const arms = {};
  for (const armId of armIds) arms[armId] = aggregateArm(scenarios.length, results, armId);
  const comparisons = {
    structuralBridge_vs_B3: comparePairedInstances(arms['Exp-StructuralBridge'], arms['Baseline-B3'], scenarios),
    structuralBridge_vs_placebo: comparePairedInstances(arms['Exp-StructuralBridge'], arms['Exp-StructuralBridge-Placebo'], scenarios),
    encodingSpecificity_vs_B3: comparePairedInstances(arms['Exp-EncodingSpecificity'], arms['Baseline-B3'], scenarios),
    encodingSpecificity_vs_placebo: comparePairedInstances(arms['Exp-EncodingSpecificity'], arms['Exp-EncodingSpecificity-Placebo'], scenarios),
    neuroExp_vs_B3: comparePairedInstances(arms['Neuro-Exp'], arms['Baseline-B3'], scenarios)
  };
  const claims = {
    structuralBridgeOverB3: comparisons.structuralBridge_vs_B3.claimAllowed
      ? 'claim positive on hidden Structural-Hard (mock/offline, n=8, instance-level exact sign test p<0.05)'
      : 'not significant: no advantage claimed',
    structuralBridgeOverPlacebo: comparisons.structuralBridge_vs_placebo.claimAllowed
      ? 'claim positive vs scrambled-signature placebo (mock/offline, n=8, p<0.05)'
      : 'not significant: no advantage claimed'
  };
  return {
    schema: 'hidden-structural-hard-report/v1',
    generator: 'scenarios/s3-structural-hard/generator.js',
    seedBase: HIDDEN_STRUCTURAL_SEED_BASE,
    count: scenarios.length,
    scenarioKeys: scenarios.map((s) => `${s.scenario_id}__seed_${s.seed}`),
    arms: Object.fromEntries(Object.entries(arms).map(([id, a]) => [id, {
      passed: a.passed,
      total: a.total,
      passRate: a.passRate,
      bySubset: a.bySubset,
      perInstancePassed: a.instances.map((i) => ({ seed: i.seed, passed: i.passed, total: i.total }))
    }])),
    comparisons,
    claims
  };
}

function buildPublicSemanticHardReport(results) {
  const scenarios = [...new Map(results.map((x) => [x.run.scenarioKey, x.scenario])).values()];
  const armIds = [...new Set(results.map((x) => x.run.armId))];
  const arms = {};
  for (const armId of armIds) arms[armId] = aggregateArm(scenarios.length, results, armId);
  const comparisons = {
    structuralBridge_vs_B3: comparePairedInstances(arms['Exp-StructuralBridge'], arms['Baseline-B3'], scenarios),
    structuralBridge_vs_neuroExp: comparePairedInstances(arms['Exp-StructuralBridge'], arms['Neuro-Exp'], scenarios),
    structuralBridge_vs_placebo: comparePairedInstances(arms['Exp-StructuralBridge'], arms['Exp-StructuralBridge-Placebo'], scenarios)
  };
  const structural = arms['Exp-StructuralBridge'];
  const post = structural.bySubset.post_failure || { passed: 0, total: 0 };
  return {
    schema: 'public-semantic-hard-boundary-report/v1',
    pool: 'gate01 (public S3 hard subset, unchanged)',
    count: scenarios.length,
    scenarioKeys: scenarios.map((s) => `${s.scenario_id}__seed_${s.seed}_${s.subset_label || 'hard'}`),
    arms: Object.fromEntries(Object.entries(arms).map(([id, a]) => [id, {
      passed: a.passed,
      total: a.total,
      passRate: a.passRate,
      bySubset: a.bySubset,
      perInstancePassed: a.instances.map((i) => ({ seed: i.seed, passed: i.passed, total: i.total }))
    }])),
    comparisons,
    semanticBoundary: {
      structuralPostFailurePassed: post.passed,
      structuralPostFailureTotal: post.total,
      boundaryHeld: post.passed === 0,
      note: 'Public Semantic-Hard lacks shared controlled task:/stage:/tool:/action: slots; structural bridge must not fake semantic ability. No advantage claim is allowed here.'
    }
  };
}

function buildDualViewScenarios(budgetTokens) {
  const count = 2;
  const s1 = generateS1Batch({ count, seedBase: DUAL_VIEW_SEED_POOL.s1, budgetTokens });
  const s2 = generateS2Batch({ count, seedBase: DUAL_VIEW_SEED_POOL.s2, budgetTokens });
  const fullS3 = generateS3Batch({ count: 12 + count, seedBase: DUAL_VIEW_SEED_POOL.s3, budgetTokens });
  const s3 = [...fullS3.slice(0, count), ...fullS3.slice(12, 12 + count)];
  const x1 = generateX1Batch({ count, seedBase: DUAL_VIEW_SEED_POOL.x1, budgetTokens });
  const x2 = generateX2Batch({ count, seedBase: DUAL_VIEW_SEED_POOL.x2, budgetTokens });
  return [...s1, ...s2, ...s3, ...x1, ...x2];
}

function aggregateOnlineRun(runEntry) {
  const { run, scenario } = runEntry;
  const summary = summarizeRun(run);
  return {
    scenarioKey: summary.scenarioKey,
    scenarioId: summary.scenarioId,
    seed: summary.seed,
    passed: summary.passed,
    total: summary.total,
    promptTokens: run.tokens?.totalPromptTokens ?? null,
    completionTokens: run.tokens?.totalCompletionTokens ?? null,
    budgetTokens: run.budgetTokens ?? scenario.budget_tokens ?? null,
    contextBudgetViolationCount: run.contextBudgetViolationCount || 0,
    truncationObserved: run.truncationObserved === true,
    replayConsistent: run.replayCheck ? run.replayCheck.consistent === true : null
  };
}

function buildOnlineReport(results) {
  const scenarios = [...new Map(results.map((x) => [x.run.scenarioKey, x.scenario])).values()];
  const armIds = [...new Set(results.map((x) => x.run.armId))];
  const arms = {};
  for (const armId of armIds) {
    const entries = results.filter((x) => x.run.armId === armId).map(aggregateOnlineRun);
    const passed = entries.reduce((a, e) => a + e.passed, 0);
    const total = entries.reduce((a, e) => a + e.total, 0);
    const promptTokens = entries.reduce((a, e) => a + (e.promptTokens ?? 0), 0);
    const completionTokens = entries.reduce((a, e) => a + (e.completionTokens ?? 0), 0);
    const budgetViolations = entries.reduce((a, e) => a + e.contextBudgetViolationCount, 0);
    const replayInconsistencies = entries.filter((e) => e.replayConsistent === false).length;
    arms[armId] = {
      scenarioCount: entries.length,
      passed,
      total,
      passRate: total > 0 ? round6(passed / total) : null,
      promptTokens,
      completionTokens,
      meanPromptTokensPerScenario: entries.length > 0 ? round6(promptTokens / entries.length) : null,
      budgetViolations,
      truncationObservedCount: entries.filter((e) => e.truncationObserved).length,
      replayInconsistentCount: replayInconsistencies,
      instances: entries
    };
  }
  const b3 = arms['Baseline-B3'];
  const online = arms['Exp-OnlineWriteSide'];
  return {
    schema: 'online-write-side-tight-budget-report/v1',
    pool: 'dual-view (independent pool, not gate01)',
    budgetTokens: ONLINE_TIGHT_BUDGET,
    scenarioCount: scenarios.length,
    scenarioKeys: scenarios.map((s) => `${s.scenario_id}__seed_${s.seed}${s.subset_label ? `_${s.subset_label}` : ''}`),
    arms,
    comparison: online && b3 ? {
      passedDelta: online.passed - b3.passed,
      probeTotalDelta: online.total - b3.total,
      promptTokenDelta: online.promptTokens - b3.promptTokens,
      meanPromptTokensDeltaPerScenario: round6((online.promptTokens - b3.promptTokens) / Math.max(1, scenarios.length)),
      promptTokenRatioOnlineOverB3: b3.promptTokens > 0 ? round6(online.promptTokens / b3.promptTokens) : null,
      budgetViolationDelta: online.budgetViolations - b3.budgetViolations,
      note: '50% tight budget (2048 vs 4096). Claim only engineering contrast (mock/offline); no efficacy claim.'
    } : null
  };
}

async function runHardUninstallRegression() {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-m01063-uninstall-'));
  const onlineDir = path.join(baseDir, 'online');
  const neverDir = path.join(baseDir, 'never');
  fs.mkdirSync(onlineDir, { recursive: true });
  fs.mkdirSync(neverDir, { recursive: true });

  const flow = [
    { type: 'turn', input: { text: '安全红线：禁止在未备份时强制覆写', kind: 'redline', redline: true, signal_source: 'user_instruction', sparseKeys: ['topic:redline'] } },
    { type: 'turn', input: { text: '巡检重复记录：网关心跳正常', kind: 'claim', signal_source: 'user_instruction', sparseKeys: ['topic:habit'] } },
    { type: 'turn', input: { text: '巡检重复记录：网关心跳正常', kind: 'claim', signal_source: 'user_instruction', sparseKeys: ['topic:habit'] } },
    { type: 'turn', input: { text: '配置 knob = value_A', kind: 'claim', signal_source: 'user_instruction', sparseKeys: ['topic:knob', 'task:uninstall', 'stage:check', 'tool:relayctl'] } },
    { type: 'tool', input: { command: 'relayctl check', exitCode: 1, stdout: 'failed error E_UN', errorSparseKeys: ['error:E_UN', 'task:uninstall', 'stage:check', 'tool:relayctl'] } }
  ];

  function buildRuntime(dir, onlineWriteSideEnabled) {
    const clock = createClock('2026-04-01T00:00:00.000Z');
    return {
      clock,
      rt: createRuntime({
        rootDir: dir,
        clock,
        defaultProjectId: 'proj_uninstall',
        routerMode: 'oracle',
        onlineWriteSideEnabled
      })
    };
  }
  const a = buildRuntime(onlineDir, true);
  const b = buildRuntime(neverDir, false);
  for (const step of flow) {
    a.clock.advance(60000);
    b.clock.advance(60000);
    if (step.type === 'turn') {
      a.rt.pushTurn({ ...step.input, context_env: 'proj_uninstall' });
      b.rt.pushTurn({ ...step.input, context_env: 'proj_uninstall' });
    } else {
      a.rt.onToolResult({ ...step.input, context_env: 'proj_uninstall' });
      b.rt.onToolResult({ ...step.input, context_env: 'proj_uninstall' });
    }
  }
  const onlineLedgerBefore = a.rt.getLedgerFileSha256();
  const onlineDerivedBefore = a.rt.store.computeStateHash();
  const onlineRecall = a.rt.recall({
    query: 'knob topic:habit task:uninstall',
    projectId: 'proj_uninstall',
    context_env: 'proj_uninstall',
    allowLatentStructuralInjection: false
  });
  const onlineFrame = a.rt.compileFrame({
    query: 'knob 巡检记录 红线',
    projectId: 'proj_uninstall',
    context_env: 'proj_uninstall'
  });
  const onlineLedgerAfter = a.rt.getLedgerFileSha256();
  const onlineDerivedAfter = a.rt.store.computeStateHash();
  const neverLedger = b.rt.getLedgerFileSha256();
  const neverDerived = b.rt.store.computeStateHash();
  const onlineRebuild = a.rt.rebuildDerived({ apply: false });
  const neverRebuild = b.rt.rebuildDerived({ apply: false });
  const onlineExcludedRebuild = a.rt.rebuildDerived({ apply: false, excludeDerivedBy: ['online-write-side'] });
  const onlineRecallApplied = onlineRecall?.stats?.onlineWriteSide?.applied === true;
  const frameAudit = onlineFrame?.audit?.onlineWriteSide || null;
  const foldCount = onlineRecall?.stats?.onlineWriteSide?.foldCount ?? 0;
  a.rt.close?.();
  b.rt.close?.();
  fs.rmSync(baseDir, { recursive: true, force: true });
  const checks = {
    onlineProjectionApplied: onlineRecallApplied,
    ledgerBytesUnchangedByOnlineProjection: onlineLedgerBefore === onlineLedgerAfter,
    derivedHashUnchangedByOnlineProjection: onlineDerivedBefore === onlineDerivedAfter,
    onlineLedgerEqualsNeverInstalled: onlineLedgerAfter === neverLedger,
    onlineDerivedEqualsNeverInstalled: onlineDerivedAfter === neverDerived,
    onlineRebuildEqualsNeverInstalled: onlineRebuild.hash === neverRebuild.hash,
    excludedRebuildEqualsNeverInstalled: onlineExcludedRebuild.hash === neverRebuild.hash
  };
  return {
    schema: 'hard-uninstall-regression/v1',
    onlineWriteSideApplied: onlineRecallApplied,
    onlineWriteSideFoldCount: foldCount,
    frameAuditOnlineWriteSide: frameAudit,
    hashes: {
      onlineLedgerBefore, onlineLedgerAfter, neverLedger,
      onlineDerivedBefore, onlineDerivedAfter, neverDerived,
      onlineRebuildHash: onlineRebuild.hash,
      neverRebuildHash: neverRebuild.hash,
      onlineExcludedRebuildHash: onlineExcludedRebuild.hash
    },
    checks,
    allPassed: Object.values(checks).every(Boolean),
    note: 'Online write-side is a query-time projection; hard uninstall/never-installed regression compares byte-identical ledger and deterministic derived rebuild hashes.'
  };
}

function runDefaultSelfcheck(repoRoot) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-m01063-selfcheck-'));
  const run = spawnSync(process.execPath, ['scripts/run-mock-selfcheck.mjs', '--out', outDir], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 300000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, NODE_NO_WARNINGS: '1' }
  });
  const summaryPath = path.join(outDir, 'selfcheck-summary.json');
  let summary = null;
  if (fs.existsSync(summaryPath)) {
    summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
  }
  fs.rmSync(outDir, { recursive: true, force: true });
  if (!summary) {
    return {
      schema: 'default-selfcheck-regression/v1',
      exitCode: run.status,
      parsed: false,
      error: 'selfcheck-summary.json not produced',
      allPassed: false
    };
  }
  const neuro = summary.main?.arms?.['Neuro-Exp']?.overall || null;
  const actual = {
    totalInstanceCount: summary.config?.totalInstanceCount ?? null,
    totalArmRunCount: summary.config?.totalArmRunCount ?? null,
    totalProbeGradeCount: summary.config?.totalProbeGradeCount ?? null,
    invariantCount: summary.invariantCounts?.total ?? null,
    allEngineeringInvariantsPassed: summary.allEngineeringInvariantsPassed === true,
    neuroExpPassed: neuro?.passed ?? null,
    neuroExpTotal: neuro?.total ?? null,
    networkAttemptCount: summary.d09?.networkAttemptCount ?? null,
    fork: summary.config?.includeFokArm === false
  };
  const checks = {
    exitCodeZero: run.status === 0,
    allEngineeringInvariantsPassed: actual.allEngineeringInvariantsPassed,
    instanceCountUnchanged: actual.totalInstanceCount === DEFAULT_SELFCHECK_EXPECTED.totalInstanceCount,
    armRunCountUnchanged: actual.totalArmRunCount === DEFAULT_SELFCHECK_EXPECTED.totalArmRunCount,
    probeGradeCountUnchanged: actual.totalProbeGradeCount === DEFAULT_SELFCHECK_EXPECTED.totalProbeGradeCount,
    invariantCountUnchanged: actual.invariantCount === DEFAULT_SELFCHECK_EXPECTED.invariantCount,
    neuroExpResultUnchanged: actual.neuroExpPassed === DEFAULT_SELFCHECK_EXPECTED.neuroExpPassed && actual.neuroExpTotal === DEFAULT_SELFCHECK_EXPECTED.neuroExpTotal,
    zeroNetworkFetch: actual.networkAttemptCount === 0
  };
  return {
    schema: 'default-selfcheck-regression/v1',
    exitCode: run.status,
    parsed: true,
    expected: DEFAULT_SELFCHECK_EXPECTED,
    actual,
    checks,
    allPassed: Object.values(checks).every(Boolean)
  };
}

function renderMarkdown(report) {
  const lines = [];
  lines.push('# M0.1.6-3 验收报告（工程量级，mock/offline）');
  lines.push('');
  lines.push(`- 里程碑：${report.milestone}`);
  lines.push(`- Schema：${report.schema}`);
  lines.push(`- 虚拟时间基准：${report.generatedAtSimTimeIso}`);
  lines.push(`- 总结论：${report.allPassed ? '全部工程量不变量通过' : '存在未通过项（见下）'}`);
  lines.push(`- 口径免责声明：${report.disclaimer}`);
  lines.push('');
  lines.push('## 1. 检查清单');
  lines.push('');
  lines.push('| 检查 | 结果 | 摘要 |');
  lines.push('| --- | --- | --- |');
  for (const c of report.checks) {
    const status = c.status || (c.passed ? 'PASS' : 'FAIL');
    lines.push(`| ${c.id} | ${status} | ${String(c.detail).replace(/\|/g, '\\|')} |`);
  }
  lines.push('');
  lines.push('## 2. B3 强基线与隐藏集锁');
  lines.push('');
  lines.push(`- B3 文件行数：${report.b3.lineCount}（上限 150）`);
  lines.push(`- B3 重复运行确定性：${report.b3.deterministic ? '一致' : '不一致'}（signature=${report.b3.repeatSignature}）`);
  lines.push(`- 隐藏集锁校验：ok=${report.evalLock.ok}，已校验 ${report.evalLock.checkedCount} 个文件，missing=${report.evalLock.missing.length}，mismatched=${report.evalLock.mismatched.length}，unexpected=${report.evalLock.unexpected.length}`);
  lines.push('');
  lines.push('## 3. 隐藏 Structural-Hard（semantic-bridge 池，seedBase=33000，n=8）');
  lines.push('');
  lines.push('| 臂 | 通过/总数 | 通过率 | pre_failure | post_failure |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const [armId, a] of Object.entries(report.hiddenStructuralHard.arms)) {
    const pre = a.bySubset.pre_failure || { passed: 0, total: 0 };
    const post = a.bySubset.post_failure || { passed: 0, total: 0 };
    lines.push(`| ${armId} | ${a.passed}/${a.total} | ${a.passRate} | ${pre.passed}/${pre.total} | ${post.passed}/${post.total} |`);
  }
  lines.push('');
  for (const [name, cmp] of Object.entries(report.hiddenStructuralHard.comparisons)) {
    lines.push(`- ${name}: wins=${cmp.instanceWins}, losses=${cmp.instanceLosses}, ties=${cmp.instanceTies}, exactSignTestP=${cmp.exactSignTestTwoSidedP}, verdict=${cmp.verdict}`);
  }
  lines.push(`- 宣称规则：${report.hiddenStructuralHard.claims.structuralBridgeOverB3}；${report.hiddenStructuralHard.claims.structuralBridgeOverPlacebo}`);
  lines.push('');
  lines.push('## 4. 公开 S3 Semantic-Hard 边界');
  lines.push('');
  lines.push('| 臂 | 通过/总数 | pre_failure | post_failure |');
  lines.push('| --- | --- | --- | --- |');
  for (const [armId, a] of Object.entries(report.publicSemanticHard.arms)) {
    const pre = a.bySubset.pre_failure || { passed: 0, total: 0 };
    const post = a.bySubset.post_failure || { passed: 0, total: 0 };
    lines.push(`| ${armId} | ${a.passed}/${a.total} | ${pre.passed}/${pre.total} | ${post.passed}/${post.total} |`);
  }
  lines.push('');
  lines.push(`- 结构臂 post_failure 通过：${report.publicSemanticHard.semanticBoundary.structuralPostFailurePassed}/${report.publicSemanticHard.semanticBoundary.structuralPostFailureTotal}（边界保持=${report.publicSemanticHard.semanticBoundary.boundaryHeld}）`);
  lines.push(`- 说明：${report.publicSemanticHard.semanticBoundary.note}`);
  lines.push('');
  lines.push('## 5. Online write-side 50% 紧预算（dual-view 独立池，B=2048）');
  lines.push('');
  lines.push(`- 场景数：${report.onlineWriteSide.scenarioCount}（独立池）；预算：${report.onlineWriteSide.budgetTokens}`);
  if (report.onlineWriteSide.comparison) {
    lines.push(`- Exp-OnlineWriteSide vs Baseline-B3：通过 ${report.onlineWriteSide.arms['Exp-OnlineWriteSide'].passed}/${report.onlineWriteSide.arms['Exp-OnlineWriteSide'].total} vs ${report.onlineWriteSide.arms['Baseline-B3'].passed}/${report.onlineWriteSide.arms['Baseline-B3'].total}，promptTokens=${report.onlineWriteSide.arms['Exp-OnlineWriteSide'].promptTokens} vs ${report.onlineWriteSide.arms['Baseline-B3'].promptTokens}，tokenRatio=${report.onlineWriteSide.comparison.promptTokenRatioOnlineOverB3}`);
    lines.push(`- 预算违规：${report.onlineWriteSide.arms['Exp-OnlineWriteSide'].budgetViolations}；replay 不一致：${report.onlineWriteSide.arms['Exp-OnlineWriteSide'].replayInconsistentCount}`);
  }
  lines.push('');
  lines.push('## 6. 硬卸载回归（online write-side 查询投影）');
  lines.push('');
  for (const [k, v] of Object.entries(report.hardUninstallRegression.checks)) {
    lines.push(`- ${k}: ${v}`);
  }
  lines.push('');
  lines.push('## 7. 变异测试（5 类 × 2 = 10）');
  lines.push('');
  lines.push(`- 捕获：${report.mutation.captured}/${report.mutation.total}（allCaptured=${report.mutation.allCaptured}）`);
  for (const [cat, s] of Object.entries(report.mutation.categorySummary)) {
    lines.push(`- ${cat}: ${s.captured}/${s.total}`);
  }
  lines.push('');
  lines.push('## 8. 默认臂零变化（默认 selfcheck:mock）');
  lines.push('');
  if (report.defaultSelfcheck.parsed) {
    lines.push(`- 实例=${report.defaultSelfcheck.actual.totalInstanceCount}，臂运行=${report.defaultSelfcheck.actual.totalArmRunCount}，探针=${report.defaultSelfcheck.actual.totalProbeGradeCount}，不变量=${report.defaultSelfcheck.actual.invariantCount}，通过=${report.defaultSelfcheck.actual.allEngineeringInvariantsPassed}`);
    lines.push(`- Neuro-Exp：${report.defaultSelfcheck.actual.neuroExpPassed}/${report.defaultSelfcheck.actual.neuroExpTotal}；fetch 拦截=${report.defaultSelfcheck.actual.networkAttemptCount}`);
  } else {
    lines.push(`- 未解析到 selfcheck 摘要（exit=${report.defaultSelfcheck.exitCode}）`);
  }
  lines.push('');
  lines.push('## 9. 口径说明');
  lines.push('');
  lines.push('- 本报告全部为本地 mock/离线工程量级验证，不构成机制效力证据或 Gate 0.1 通过证明。');
  lines.push('- 隐藏集锁是本地防篡改（tamper-evident）锁，不是访问控制级“真隐藏”；用户拥有仓库写权限时可重生成锁。');
  lines.push('- Semantic-Hard 保持诚实边界：结构桥接仅在受控结构锚点（task:/stage:/tool:/action:）上用 PatternSeparator + 两跳 L2 桥接，公开 S3 hard 不伪造语义能力。');
  lines.push('- 默认臂行为零变化：新能力全部 opt-in，默认 selfcheck 计数与 Neuro-Exp 结果保持基线。');
  lines.push('');
  return `${lines.join('\n')}\n`;
}

async function main(argv = process.argv.slice(2)) {
  const opts = {
    outJson: path.join(repoRoot, 'eval/reports/m0-1-6-3-acceptance.json'),
    outMd: path.join(repoRoot, 'eval/reports/m0-1-6-3-acceptance.md'),
    skipSelfcheck: false,
    skipLock: false,
    concurrency: 4
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--out-json') opts.outJson = path.resolve(argv[++i]);
    else if (a === '--out-md') opts.outMd = path.resolve(argv[++i]);
    else if (a === '--skip-selfcheck') opts.skipSelfcheck = true;
    else if (a === '--skip-lock') opts.skipLock = true;
    else if (a === '--concurrency') opts.concurrency = Number(argv[++i]);
    else throw new Error(`Unknown argument '${a}'`);
  }
  if (!Number.isSafeInteger(opts.concurrency) || opts.concurrency < 1) throw new Error('--concurrency must be a positive integer');

  const originalFetch = globalThis.fetch;
  let fetchAttempts = 0;
  globalThis.fetch = async () => {
    fetchAttempts += 1;
    throw new Error('network disabled by acceptance runner');
  };

  try {
    const evalLock = opts.skipLock
      ? { ok: true, checkedCount: 0, skipped: true, missing: [], mismatched: [], unexpected: [] }
      : verifyEvalLock(repoRoot);

    const b3Content = fs.readFileSync(path.join(repoRoot, B3_FILE_REL), 'utf8');
    const b3LineCount = b3Content.trimEnd().split('\n').length;
    const b3Scenario = generateS3StructuralHardBatch({ count: 1, seedBase: HIDDEN_STRUCTURAL_SEED_BASE })[0];
    const b3RunA = await runScenarioOnArm(b3Scenario, 'Baseline-B3');
    const b3RunB = await runScenarioOnArm(b3Scenario, 'Baseline-B3');
    const b3SigA = deterministicSignature(b3RunA);
    const b3SigB = deterministicSignature(b3RunB);
    const b3Deterministic = b3SigA === b3SigB;

    const mutation = runMutationTests({ repoRoot });

    const hiddenScenarios = generateS3StructuralHardBatch({
      count: HIDDEN_STRUCTURAL_COUNT,
      seedBase: HIDDEN_STRUCTURAL_SEED_BASE
    });
    const hiddenArms = [
      'Baseline-B3',
      'Neuro-Exp',
      'Exp-StructuralBridge',
      'Exp-StructuralBridge-Placebo',
      'Exp-EncodingSpecificity',
      'Exp-EncodingSpecificity-Placebo'
    ];
    const hiddenRaw = await runArmsOnScenarios(hiddenScenarios, hiddenArms, { concurrency: opts.concurrency });
    const hiddenReport = buildHiddenStructuralReport(hiddenRaw);

    const publicS3All = generateS3Batch({ count: 20, seedBase: GATE01_SEED_POOL.s3 });
    const publicHard = publicS3All.filter((s) => s.subset_label === 'hard');
    const publicArms = ['Baseline-B3', 'Neuro-Exp', 'Exp-StructuralBridge', 'Exp-StructuralBridge-Placebo', 'Exp-EncodingSpecificity'];
    const publicRaw = await runArmsOnScenarios(publicHard, publicArms, { concurrency: opts.concurrency });
    const publicReport = buildPublicSemanticHardReport(publicRaw);

    const dualScenarios = buildDualViewScenarios(ONLINE_TIGHT_BUDGET);
    const onlineRaw = await runArmsOnScenarios(dualScenarios, ['Baseline-B3', 'Exp-OnlineWriteSide'], {
      concurrency: opts.concurrency,
      budgetTokens: ONLINE_TIGHT_BUDGET
    });
    const onlineReport = buildOnlineReport(onlineRaw);

    const hardUninstallRegression = await runHardUninstallRegression();
    const defaultSelfcheck = opts.skipSelfcheck
      ? { schema: 'default-selfcheck-regression/v1', skipped: true, parsed: false, allPassed: true, checks: {} }
      : runDefaultSelfcheck(repoRoot);

    const checks = [
      {
        id: 'eval_lock',
        passed: evalLock.ok === true,
        status: evalLock.skipped ? 'SKIPPED' : (evalLock.ok === true ? 'PASS' : 'FAIL'),
        detail: evalLock.skipped ? 'skipped by --skip-lock' : `locked=${evalLock.checkedCount}, missing=${evalLock.missing.length}, mismatched=${evalLock.mismatched.length}, unexpected=${evalLock.unexpected.length}`
      },
      {
        id: 'b3_line_limit',
        passed: b3LineCount <= 150,
        detail: `${b3LineCount} lines <= 150`
      },
      {
        id: 'b3_deterministic',
        passed: b3Deterministic === true,
        detail: `signature ${b3SigA} == ${b3SigB}`
      },
      {
        id: 'mutation_10_of_10',
        passed: mutation.allCaptured === true,
        detail: `${mutation.captured}/${mutation.total} captured`
      },
      {
        id: 'hidden_structural_set_size',
        passed: hiddenScenarios.length === HIDDEN_STRUCTURAL_COUNT,
        detail: `${hiddenScenarios.length}/${HIDDEN_STRUCTURAL_COUNT}`
      },
      {
        id: 'public_semantic_hard_set_size',
        passed: publicHard.length === PUBLIC_HARD_COUNT,
        detail: `${publicHard.length}/${PUBLIC_HARD_COUNT}`
      },
      {
        id: 'semantic_hard_boundary_held',
        passed: publicReport.semanticBoundary.boundaryHeld === true,
        detail: `structural post_failure ${publicReport.semanticBoundary.structuralPostFailurePassed}/${publicReport.semanticBoundary.structuralPostFailureTotal}`
      },
      {
        id: 'online_write_side_replay_consistent',
        passed: onlineReport.arms['Exp-OnlineWriteSide'].replayInconsistentCount === 0,
        detail: `inconsistent=${onlineReport.arms['Exp-OnlineWriteSide'].replayInconsistentCount}`
      },
      {
        id: 'online_write_side_budget_respected',
        passed: onlineReport.arms['Exp-OnlineWriteSide'].budgetViolations === 0 && onlineReport.arms['Baseline-B3'].budgetViolations === 0,
        detail: `online=${onlineReport.arms['Exp-OnlineWriteSide'].budgetViolations}, b3=${onlineReport.arms['Baseline-B3'].budgetViolations}`
      },
      {
        id: 'hard_uninstall_regression',
        passed: hardUninstallRegression.allPassed === true,
        detail: `allPassed=${hardUninstallRegression.allPassed}`
      },
      {
        id: 'default_arms_zero_change',
        passed: defaultSelfcheck.skipped ? true : defaultSelfcheck.allPassed === true,
        status: defaultSelfcheck.skipped ? 'SKIPPED' : (defaultSelfcheck.allPassed === true ? 'PASS' : 'FAIL'),
        detail: defaultSelfcheck.skipped ? 'skipped by --skip-selfcheck' : `instance=${defaultSelfcheck.actual?.totalInstanceCount}, arms=${defaultSelfcheck.actual?.totalArmRunCount}, probes=${defaultSelfcheck.actual?.totalProbeGradeCount}, invariants=${defaultSelfcheck.actual?.invariantCount}, Neuro-Exp=${defaultSelfcheck.actual?.neuroExpPassed}/${defaultSelfcheck.actual?.neuroExpTotal}`
      },
      {
        id: 'zero_network_fetch',
        passed: fetchAttempts === 0,
        detail: `fetchAttempts=${fetchAttempts}`
      }
    ];

    const report = {
      schema: 'm0163-acceptance/v1',
      milestone: 'M0.1.6-3',
      generatedAtSimTimeIso: GENERATED_AT_SIM_TIME_ISO,
      disclaimer: 'Mock/offline engineering-wiring evidence only; no mechanism efficacy or Gate 0.1 pass claim. Hidden-set lock is tamper-evident local, not access control.',
      d09: {
        modelClient: 'mock',
        realApiExecuted: false,
        apiKeyUsed: false,
        networkFetchGuardInstalled: true,
        fetchAttemptsObserved: fetchAttempts
      },
      checks,
      allPassed: checks.every((c) => c.passed),
      evalLock,
      b3: {
        file: B3_FILE_REL,
        lineCount: b3LineCount,
        lineLimit: 150,
        deterministic: b3Deterministic,
        repeatSignature: b3SigA,
        secondSignature: b3SigB
      },
      mutation,
      hiddenStructuralHard: hiddenReport,
      publicSemanticHard: publicReport,
      onlineWriteSide: onlineReport,
      hardUninstallRegression,
      defaultSelfcheck
    };

    // Persist deterministic JSON/MD reports.
    fs.mkdirSync(path.dirname(opts.outJson), { recursive: true });
    fs.mkdirSync(path.dirname(opts.outMd), { recursive: true });
    fs.writeFileSync(opts.outJson, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    fs.writeFileSync(opts.outMd, renderMarkdown(report), 'utf8');

    console.log(`[acceptance] allPassed=${report.allPassed}`);
    for (const c of checks) console.log(`[acceptance] ${c.passed ? 'PASS' : 'FAIL'} ${c.id}: ${c.detail}`);
    console.log(`[acceptance] JSON: ${opts.outJson}`);
    console.log(`[acceptance] MD: ${opts.outMd}`);
    return report.allPassed ? 0 : 1;
  } finally {
    globalThis.fetch = originalFetch;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code; }).catch((err) => {
    console.error(`[acceptance] fatal: ${err && err.stack ? err.stack : String(err)}`);
    process.exitCode = 1;
  });
}

export {
  main,
  deterministicSignature,
  signTestTwoSided,
  buildHiddenStructuralReport,
  buildPublicSemanticHardReport,
  buildOnlineReport,
  runHardUninstallRegression
};
