#!/usr/bin/env node
// M0.1.6-4 acceptance runner (D-09 strict: deterministic mock client, zero
// network/API keys). Covers hidden-set FOK calibration, opt-in lateral
// inhibition on dual-view candidates, memory-event extension replay, and the
// default selfcheck regression. Produces deterministic JSON + MD reports.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runScenarioOnArm } from '../harness/scenario-runner.js';
import { generateS3StructuralHardBatch } from '../scenarios/s3-structural-hard/generator.js';
import {
  generateS1Batch,
  generateS2Batch,
  generateS3Batch
} from '../scenarios/index.js';
import { DUAL_VIEW_SEED_POOL } from '../src/governance/seeds.js';
import { verifyEvalLock } from './check-eval-lock.js';
import { evaluateFokCalibration } from '../src/workspace/fok.js';
import { applyOnlineWriteSideToRecall } from '../src/experimental/online-write-side.js';
import { arbitrateLateralInhibition } from '../src/experimental/lateral-inhibition.js';
import {
  EVENT_EXTENSION_FIELDS,
  normalizeEventDraft,
  assertMemoryEvent,
  computeEventId
} from '../src/schema/event.js';
import { createEventLog } from '../src/store/event-log.js';
import { createRuntime } from '../src/runtime.js';
import { createClock } from '../src/clock.js';
import { stableStringify, sha256Hex } from '../src/schema/canonical.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HIDDEN_STRUCTURAL_SEED_BASE = 33000;
const HIDDEN_STRUCTURAL_COUNT = 8;
const GENERATED_AT_SIM_TIME_ISO = '2027-01-01T00:00:00.000Z';
const DEFAULT_SELFCHECK_EXPECTED = Object.freeze({
  totalInstanceCount: 68,
  totalArmRunCount: 516,
  totalProbeGradeCount: 7588,
  invariantCount: 29,
  neuroExpPassed: 1004,
  neuroExpTotal: 1044
});

function round4(v) {
  return Math.round(v * 10000) / 10000;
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

async function runFokHiddenCalibration() {
  const scenarios = generateS3StructuralHardBatch({
    count: HIDDEN_STRUCTURAL_COUNT,
    seedBase: HIDDEN_STRUCTURAL_SEED_BASE
  });
  const runs = await mapPool(scenarios, 4, async (scenario) => runScenarioOnArm(scenario, 'Neuro-FOK'));
  const grades = runs.flatMap((run) => run.grades || []);
  const samples = grades
    .filter((g) => typeof g.fokScore === 'number' && Number.isFinite(g.fokScore))
    .map((g) => ({ score: g.fokScore, correct: g.passed === true }));
  const bySubset = {};
  for (const g of grades) {
    if (typeof g.fokScore !== 'number') continue;
    const key = g.subset || 'unknown';
    if (!bySubset[key]) bySubset[key] = [];
    bySubset[key].push({ score: g.fokScore, correct: g.passed === true });
  }
  const report = evaluateFokCalibration(samples);
  const repeat = evaluateFokCalibration(samples.map((s) => ({ ...s })));
  const repeatIdentical = stableStringify(report) === stableStringify(repeat);
  const signature = sha256Hex(stableStringify(report)).slice(0, 16);
  const calibratedBySubset = Object.fromEntries(
    Object.entries(bySubset).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, rows]) => {
      const r = evaluateFokCalibration(rows);
      return [k, {
        sampleCount: r.sampleCount,
        ece: r.calibration.ece,
        brier: r.calibration.brier,
        coverage: r.abstention.coverage,
        overAbstentionRate: r.abstention.overAbstentionRate,
        abstentionBenefit: r.abstention.abstentionBenefit
      }];
    })
  );
  const bandCounts = {};
  for (const g of grades) {
    if (typeof g.fokBand === 'string') bandCounts[g.fokBand] = (bandCounts[g.fokBand] || 0) + 1;
  }
  return {
    schema: 'fok-hidden-calibration/v1',
    generator: 'scenarios/s3-structural-hard/generator.js',
    seedBase: HIDDEN_STRUCTURAL_SEED_BASE,
    scenarioCount: scenarios.length,
    probeCount: grades.length,
    sampleCount: samples.length,
    repeatIdentical,
    signature,
    bandCounts,
    report,
    bySubset: calibratedBySubset
  };
}

function cloneReplayRuntime(scenario, workDir) {
  const clock = createClock(scenario.start_sim_time_iso || GENERATED_AT_SIM_TIME_ISO);
  const rt = createRuntime({
    rootDir: workDir,
    clock,
    defaultProjectId: scenario.default_project_id,
    routerMode: 'oracle',
    budgetProfile: { budgetTokens: 2048 },
    onlineWriteSideEnabled: false
  });
  let firstProbe = null;
  for (const step of scenario.steps) {
    if (typeof step.sim_time === 'string' && step.sim_time.length > 0) clock.setSimTime(step.sim_time);
    else clock.advance(step.sim_time_delta_ms === undefined ? 60000 : step.sim_time_delta_ms);
    if (step.eval_probe) {
      firstProbe = step.eval_probe;
      break;
    }
    if (typeof step.user_input === 'string' && step.user_input.length > 0) {
      const isRedline = step.redline === true || step.kind === 'redline';
      const input = {
        text: step.user_input,
        kind: isRedline ? 'redline' : (step.kind || 'claim'),
        signal_source: step.signal_source || 'user_instruction',
        context_env: step.context_env || scenario.default_project_id,
        sparseKeys: Array.isArray(step.sparse_keys) ? step.sparse_keys : []
      };
      if (step.cognitive_mode || step.oracle_cognitive_mode) input.cognitive_mode = step.cognitive_mode || step.oracle_cognitive_mode;
      if (typeof step.encoding_gain === 'number') input.encoding_gain = step.encoding_gain;
      if (typeof step.occurred_sim_time === 'string') input.occurred_sim_time = step.occurred_sim_time;
      rt.pushTurn(input);
    }
  }
  return { rt, clock, firstProbe };
}

function protectedCandidateCount(candidates) {
  return candidates.filter((c) => c.trustTier === 'SYSTEM_REDLINE' || c.kind === 'redline').length;
}

async function runDualViewLateralDiagnostic() {
  const budgetTokens = 2048;
  const s1 = generateS1Batch({ count: 1, seedBase: DUAL_VIEW_SEED_POOL.s1, budgetTokens });
  const s2 = generateS2Batch({ count: 1, seedBase: DUAL_VIEW_SEED_POOL.s2, budgetTokens });
  const fullS3 = generateS3Batch({ count: 13, seedBase: DUAL_VIEW_SEED_POOL.s3, budgetTokens });
  const s3Hard = fullS3.slice(12, 13);
  const scenarios = [...s1, ...s2, ...s3Hard];
  const instances = [];
  for (const scenario of scenarios) {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpn-m0164-lateral-'));
    const { rt, firstProbe } = cloneReplayRuntime(scenario, workDir);
    try {
      const probe = firstProbe || scenario.steps.find((s) => s.eval_probe)?.eval_probe;
      const projectId = scenario.default_project_id;
      const query = probe?.query || scenario.ground_truth_meta?.clue_fact_key || 'state';
      const recallResult = rt.recall({ query, projectId, context_env: projectId, limit: 100 });
      const events = [...rt.store.eventsById.values()].filter((e) =>
        e.scope.project_id === projectId && e.branch_id === 'main' && e.perspective_id === 'global'
      );
      const beforeInput = JSON.stringify(recallResult);
      const stateHashBefore = rt.store.computeStateHash();
      const ledgerBefore = fs.readFileSync(rt.logPath, 'utf8');
      const replayBefore = rt.verifyReplayConsistency().consistent;
      const legacy = applyOnlineWriteSideToRecall(recallResult, {
        events,
        mmrEnabled: true,
        mmrLambda: 0.7,
        mmrDuplicateThreshold: 0.9
      });
      const full = applyOnlineWriteSideToRecall(recallResult, {
        events,
        mmrEnabled: true,
        mmrLambda: 0.7,
        mmrDuplicateThreshold: 0.9,
        lateralInhibitionEnabled: true,
        mmrInhibitThreshold: 0.35
      });
      const ledgerAfter = fs.readFileSync(rt.logPath, 'utf8');
      const protectedInput = protectedCandidateCount(recallResult.candidates);
      const protectedLegacy = protectedCandidateCount(legacy.candidates);
      const protectedFull = protectedCandidateCount(full.candidates);
      const legacyMmr = legacy.stats.onlineWriteSide.mmr;
      const fullMmr = full.stats.onlineWriteSide.mmr;
      instances.push({
        scenarioKey: `${scenario.scenario_id}__seed_${scenario.seed}`,
        candidateCount: recallResult.candidates.length,
        legacyKept: legacy.candidates.length,
        legacySuppressed: legacyMmr.suppressedCount,
        fullKept: full.candidates.length,
        fullSuppressed: fullMmr.suppressedCount,
        fullInhibited: fullMmr.lateralInhibition?.inhibitedCount ?? 0,
        rankShiftCount: fullMmr.lateralInhibition?.rankShiftCount ?? 0,
        protectedInput,
        protectedLegacy,
        protectedFull,
        inputReadOnly: beforeInput === JSON.stringify(recallResult),
        stateHashUnchanged: stateHashBefore === rt.store.computeStateHash(),
        ledgerBytesUnchanged: ledgerBefore === ledgerAfter,
        replayConsistent: replayBefore && rt.verifyReplayConsistency().consistent === true,
        legacyModeAbsent: !Object.hasOwn(legacyMmr, 'mode') && !Object.hasOwn(legacyMmr, 'lateralInhibition'),
        fullModePresent: fullMmr.mode === 'thresholded_lateral_inhibition' && fullMmr.lateralInhibition?.schema === 'lateral-inhibition/v1'
      });
    } finally {
      rt.close();
      fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 5 });
    }
  }
  const totals = instances.reduce((acc, x) => {
    acc.candidateCount += x.candidateCount;
    acc.legacyKept += x.legacyKept;
    acc.legacySuppressed += x.legacySuppressed;
    acc.fullKept += x.fullKept;
    acc.fullSuppressed += x.fullSuppressed;
    acc.fullInhibited += x.fullInhibited;
    acc.rankShiftCount += x.rankShiftCount;
    acc.protectedInput += x.protectedInput;
    acc.protectedLegacy += x.protectedLegacy;
    acc.protectedFull += x.protectedFull;
    return acc;
  }, {
    candidateCount: 0, legacyKept: 0, legacySuppressed: 0, fullKept: 0, fullSuppressed: 0,
    fullInhibited: 0, rankShiftCount: 0, protectedInput: 0, protectedLegacy: 0, protectedFull: 0
  });
  const allProjectionReadOnly = instances.every((x) => x.inputReadOnly && x.stateHashUnchanged && x.ledgerBytesUnchanged && x.replayConsistent);
  const protectedRetained = totals.protectedLegacy === totals.protectedInput && totals.protectedFull === totals.protectedInput;
  const modeBoundaryHeld = instances.every((x) => x.legacyModeAbsent && x.fullModePresent);
  const fixture = [
    { eventId: 'f1', seq: 1, score: 0.9, baseScore: 0.9, content: 'alpha beta gamma delta', trustTier: 'MODEL_INFERRED', kind: 'claim' },
    { eventId: 'f2', seq: 2, score: 0.85, baseScore: 0.85, content: 'alpha beta gamma delta', trustTier: 'MODEL_INFERRED', kind: 'claim' },
    { eventId: 'f3', seq: 3, score: 0.8, baseScore: 0.8, content: 'alpha beta gamma epsilon', trustTier: 'MODEL_INFERRED', kind: 'claim' },
    { eventId: 'f4', seq: 4, score: 0.64, baseScore: 0.64, content: 'omega sigma tau', trustTier: 'MODEL_INFERRED', kind: 'claim' }
  ];
  const arb = arbitrateLateralInhibition(fixture);
  return {
    schema: 'lateral-inhibition-dual-view-diagnostic/v1',
    scenarioCount: scenarios.length,
    budgetTokens,
    totals,
    instances,
    allProjectionReadOnly,
    protectedRetained,
    modeBoundaryHeld,
    microFixture: {
      order: arb.selected.map((x) => x.eventId),
      suppressedEventIds: arb.stats.suppressedEventIds,
      inhibitedCount: arb.stats.inhibitedCount,
      rankShiftCount: arb.stats.rankShiftCount
    }
  };
}

function runExtensionReplayCheck() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpn-m0164-ext-'));
  const logPath = path.join(dir, 'events.jsonl');
  try {
    const log = createEventLog({ filePath: logPath });
    const e1 = log.append({
      kind: 'claim', content: '旧版账本形状 alpha = VALUE_1', signal_source: 'user_instruction',
      recorded_sim_time: GENERATED_AT_SIM_TIME_ISO, scope: { project_id: 'proj_ext' }
    });
    const e2 = log.append({
      kind: 'claim', content: '旧版账本第二行 alpha = VALUE_2', signal_source: 'user_instruction',
      recorded_sim_time: GENERATED_AT_SIM_TIME_ISO, scope: { project_id: 'proj_ext' },
      actorId: 'sub_7', actorRole: 'sub_agent', sessionId: 's_child', parentSessionId: 's_0',
      visibility: 'task_lease', leaseId: 'lease_7', consentDomain: 'repo_team'
    });
    log.close();
    const legacyLines = fs.readFileSync(logPath, 'utf8').trimEnd().split('\n').map((line) => {
      const event = JSON.parse(line);
      for (const field of EVENT_EXTENSION_FIELDS) delete event[field];
      assertMemoryEvent(event);
      return stableStringify(event);
    });
    const legacyBytes = `${legacyLines.join('\n')}\n`;
    fs.writeFileSync(logPath, legacyBytes, 'utf8');
    const reopened = createEventLog({ filePath: logPath });
    const legacyHash = reopened.computePrefixHash(legacyLines.length);
    const readLegacy = reopened.readAll();
    const oldShapeRead = readLegacy.every((e) => !Object.hasOwn(e, 'actorId'));
    const oldBytesUnchanged = fs.readFileSync(logPath, 'utf8') === legacyBytes;
    reopened.close();
    const appendedLog = createEventLog({ filePath: logPath });
    const e3 = appendedLog.append({
      kind: 'claim', content: '新字段事件 alpha = VALUE_3', signal_source: 'user_instruction',
      recorded_sim_time: GENERATED_AT_SIM_TIME_ISO, scope: { project_id: 'proj_ext' }
    });
    const appendedCausalOk = Array.isArray(e3.causalParents) && e3.causalParents.length === 1 &&
      e3.causalParents[0] === computeEventId({ seq: 2, branch_id: e2.branch_id, perspective_id: e2.perspective_id, content: e2.content, recorded_sim_time: e2.recorded_sim_time });
    appendedLog.close();
    const reopenedAgain = createEventLog({ filePath: logPath });
    const newRecord = reopenedAgain.readAll()[2];
    const newFieldsPersisted = newRecord.actorId === 'default_agent' && newRecord.actorRole === 'lead_agent' &&
      newRecord.visibility === 'team_shared' && newRecord.consentDomain === 'local_only' &&
      newRecord.eventTime === GENERATED_AT_SIM_TIME_ISO && newRecord.ingestTime === GENERATED_AT_SIM_TIME_ISO;
    reopenedAgain.close();
    const prefixHashStable = (() => {
      const logA = createEventLog({ filePath: logPath });
      const h1 = logA.computePrefixHash(3);
      logA.close();
      const logB = createEventLog({ filePath: logPath });
      const h2 = logB.computePrefixHash(3);
      logB.close();
      return h1 === h2;
    })();
    return {
      schema: 'memory-event-extension-check/v1',
      eventCountBeforeAppend: legacyLines.length,
      oldShapeRead,
      oldBytesUnchanged,
      legacyHash,
      appendedCausalOk,
      newFieldsPersisted,
      prefixHashStable,
      legacyEventId: e1.id
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

function runDefaultSelfcheck(repoRootDir) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-m0164-selfcheck-'));
  const run = spawnSync(process.execPath, ['scripts/run-mock-selfcheck.mjs', '--out', outDir], {
    cwd: repoRootDir,
    encoding: 'utf8',
    timeout: 300000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, NODE_NO_WARNINGS: '1' }
  });
  const summaryPath = path.join(outDir, 'selfcheck-summary.json');
  let summary = null;
  if (fs.existsSync(summaryPath)) summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
  fs.rmSync(outDir, { recursive: true, force: true, maxRetries: 5 });
  if (!summary) {
    return { parsed: false, exitCode: run.status, allPassed: false };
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
    networkAttemptCount: summary.d09?.networkAttemptCount ?? null
  };
  const checks = {
    exitCodeZero: run.status === 0,
    parsed: true,
    invariantCountUnchanged: actual.invariantCount === DEFAULT_SELFCHECK_EXPECTED.invariantCount,
    instanceCountUnchanged: actual.totalInstanceCount === DEFAULT_SELFCHECK_EXPECTED.totalInstanceCount,
    armRunCountUnchanged: actual.totalArmRunCount === DEFAULT_SELFCHECK_EXPECTED.totalArmRunCount,
    probeGradeCountUnchanged: actual.totalProbeGradeCount === DEFAULT_SELFCHECK_EXPECTED.totalProbeGradeCount,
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
  lines.push('# M0.1.6-4 验收报告（工程量级，mock/offline）');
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
    lines.push(`| ${c.id} | ${c.passed ? 'PASS' : 'FAIL'} | ${String(c.detail).replace(/\|/g, '\\|')} |`);
  }
  lines.push('');
  lines.push('## 2. FOK 校准（隐藏 Structural-Hard，Neuro-FOK）');
  lines.push('');
  const fok = report.fokHiddenCalibration;
  lines.push(`- 场景数=${fok.scenarioCount}，探针=${fok.probeCount}，样本=${fok.sampleCount}；重复计算一致=${fok.repeatIdentical}，signature=${fok.signature}`);
  lines.push(`- ECE=${fok.report.calibration.ece}，Brier=${fok.report.calibration.brier}，均值置信=${fok.report.calibration.meanConfidence}，均值准确=${fok.report.calibration.meanAccuracy}`);
  lines.push(`- 弃答阈值=${fok.report.abstention.threshold}（${fok.report.abstention.thresholdSource}），覆盖=${fok.report.abstention.coverage}，答对率=${fok.report.abstention.answeredAccuracy}，过度弃答=${fok.report.abstention.overAbstentionRate}`);
  lines.push(`- 弃答收益=${fok.report.abstention.abstentionBenefit}（策略效用 ${fok.report.abstention.utility} vs 全答 ${fok.report.abstention.alwaysAnswerUtility}），按样本=${fok.report.abstention.benefitPerSample}`);
  lines.push(`- 档位计数：${JSON.stringify(fok.bandCounts)}`);
  lines.push('');
  lines.push('| bin | 区间 | count | meanConfidence | empiricalAccuracy | gap |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const row of fok.report.calibration.reliabilityCurve) {
    lines.push(`| ${row.index} | [${row.lower}, ${row.upper}) | ${row.count} | ${row.meanConfidence ?? 'null'} | ${row.empiricalAccuracy ?? 'null'} | ${row.gap ?? 'null'} |`);
  }
  lines.push('');
  lines.push('## 3. EXP-17 瞬时侧抑制（dual-view 派生候选，只读投影）');
  lines.push('');
  const lat = report.lateralDualView;
  lines.push(`- 场景数=${lat.scenarioCount}，预算=${lat.budgetTokens}；候选=${lat.totals.candidateCount}，legacy 保留/抑制=${lat.totals.legacyKept}/${lat.totals.legacySuppressed}，full 保留/抑制=${lat.totals.fullKept}/${lat.totals.fullSuppressed}`);
  lines.push(`- full 受抑候选=${lat.totals.fullInhibited}，排名变化=${lat.totals.rankShiftCount}；受保护输入/legacy/full=${lat.totals.protectedInput}/${lat.totals.protectedLegacy}/${lat.totals.protectedFull}`);
  lines.push(`- 查询只读（输入/状态哈希/账本字节/重放）全过=${lat.allProjectionReadOnly}，受保护保留=${lat.protectedRetained}，legacy/full 边界=${lat.modeBoundaryHeld}`);
  lines.push(`- 合成微夹具：顺序=${lat.microFixture.order.join(' > ')}，抑制=${lat.microFixture.suppressedEventIds.join(',')}，受抑=${lat.microFixture.inhibitedCount}，排名变化=${lat.microFixture.rankShiftCount}`);
  lines.push('');
  lines.push('| 场景 | 候选 | legacy 保留 | legacy 抑制 | full 保留 | full 抑制 | full 受抑 | rankShift | 只读 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const inst of lat.instances) {
    lines.push(`| ${inst.scenarioKey} | ${inst.candidateCount} | ${inst.legacyKept} | ${inst.legacySuppressed} | ${inst.fullKept} | ${inst.fullSuppressed} | ${inst.fullInhibited} | ${inst.rankShiftCount} | ${inst.inputReadOnly && inst.stateHashUnchanged && inst.ledgerBytesUnchanged && inst.replayConsistent} |`);
  }
  lines.push('');
  lines.push('## 4. memory-event/v1 多 Agent / 双时间可选字段预留');
  lines.push('');
  const ext = report.eventExtension;
  lines.push(`- 旧账本形状读取=${ext.oldShapeRead}，旧账本字节未改=${ext.oldBytesUnchanged}，新事件追加因果前驱=${ext.appendedCausalOk}，默认字段持久化=${ext.newFieldsPersisted}，前缀哈希可复现=${ext.prefixHashStable}`);
  lines.push('');
  lines.push('## 5. 默认自检回归（默认 selfcheck:mock）');
  lines.push('');
  const sc = report.defaultSelfcheck;
  if (sc.parsed) {
    lines.push(`- 实例=${sc.actual.totalInstanceCount}，臂运行=${sc.actual.totalArmRunCount}，探针=${sc.actual.totalProbeGradeCount}，不变量=${sc.actual.invariantCount}，通过=${sc.actual.allEngineeringInvariantsPassed}`);
    lines.push(`- Neuro-Exp：${sc.actual.neuroExpPassed}/${sc.actual.neuroExpTotal}；fetch 拦截=${sc.actual.networkAttemptCount}`);
  } else {
    lines.push(`- 未解析到摘要（exit=${sc.exitCode}）`);
  }
  lines.push('');
  lines.push('## 6. 口径说明');
  lines.push('');
  lines.push('- 全部为本地 mock/离线工程量级验证，不证明机制效力、真实 LLM 收益或 Gate 0.1 通过。');
  lines.push('- FOK 校准样本来自隐藏 Structural-Hard 探针的“FOK 分数 vs 评分器通过与否”离线配对；标签只进入评估器，不进入 computeFokSignals；弃答阈值为成本矩阵推导的固定 Bayes 阈值 0.6667，未在隐藏集上反调参。');
  lines.push('- 侧抑制为查询时只读投影；legacy MMR 路径与 `Exp-OnlineWriteSide` 默认行为保持 M0.1.6-3 不变，完整侧抑制需显式 `lateralInhibitionEnabled:true`。');
  lines.push('- 多 Agent / 双时间字段仅做 schema 预留、默认值与确定性持久化，未实现权限过滤、租约调度或团队视图运行时。');
  lines.push('');
  return `${lines.join('\n')}\n`;
}

async function main() {
  let fetchAttempts = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchAttempts += 1;
    throw new Error('network disabled in M0.1.6-4 acceptance');
  };
  try {
    const evalLock = verifyEvalLock(repoRoot);
    const fok = await runFokHiddenCalibration();
    const lateral = await runDualViewLateralDiagnostic();
    const extension = runExtensionReplayCheck();
    const selfcheck = runDefaultSelfcheck(repoRoot);
    const checks = [
      {
        id: 'eval_lock',
        passed: evalLock.ok,
        detail: `locked=${evalLock.checkedCount}, missing=${evalLock.missing.length}, mismatched=${evalLock.mismatched.length}, unexpected=${evalLock.unexpected.length}`
      },
      {
        id: 'fok_hidden_calibration_reproducible',
        passed: fok.sampleCount === 56 && fok.repeatIdentical && fok.report.calibration.ece !== null && fok.report.calibration.brier !== null,
        detail: `samples=${fok.sampleCount}, ece=${fok.report.calibration.ece}, brier=${fok.report.calibration.brier}, signature=${fok.signature}`
      },
      {
        id: 'fok_abstention_threshold_reproducible',
        passed: fok.report.abstention.threshold === 0.6667 && fok.report.abstention.thresholdSource === 'cost_matrix_bayes',
        detail: `threshold=${fok.report.abstention.threshold}, benefit=${fok.report.abstention.abstentionBenefit}, coverage=${fok.report.abstention.coverage}, overAbstention=${fok.report.abstention.overAbstentionRate}`
      },
      {
        id: 'lateral_inhibition_readonly',
        passed: lateral.allProjectionReadOnly,
        detail: `scenarios=${lateral.scenarioCount}, candidates=${lateral.totals.candidateCount}, fullSuppressed=${lateral.totals.fullSuppressed}, fullInhibited=${lateral.totals.fullInhibited}`
      },
      {
        id: 'lateral_inhibition_constraint_protection',
        passed: lateral.protectedRetained,
        detail: `protectedInput=${lateral.totals.protectedInput}, legacy=${lateral.totals.protectedLegacy}, full=${lateral.totals.protectedFull}`
      },
      {
        id: 'lateral_inhibition_opt_in_boundary',
        passed: lateral.modeBoundaryHeld && lateral.microFixture.order.join('>') === 'f1>f4>f3' && lateral.microFixture.suppressedEventIds.join(',') === 'f2',
        detail: `legacy/full boundary=${lateral.modeBoundaryHeld}, fixtureOrder=${lateral.microFixture.order.join('>')}`
      },
      {
        id: 'memory_event_extension_legacy_safe',
        passed: extension.oldShapeRead && extension.oldBytesUnchanged && extension.appendedCausalOk && extension.newFieldsPersisted && extension.prefixHashStable,
        detail: `oldShapeRead=${extension.oldShapeRead}, oldBytesUnchanged=${extension.oldBytesUnchanged}, causal=${extension.appendedCausalOk}, newFields=${extension.newFieldsPersisted}`
      },
      {
        id: 'memory_event_extension_deterministic_replay',
        passed: extension.prefixHashStable && extension.newFieldsPersisted,
        detail: `legacyHash=${extension.legacyHash.slice(0, 16)}, prefixHashStable=${extension.prefixHashStable}`
      },
      {
        id: 'default_arms_zero_change',
        passed: selfcheck.allPassed === true,
        detail: selfcheck.parsed
          ? `instance=${selfcheck.actual.totalInstanceCount}, arms=${selfcheck.actual.totalArmRunCount}, probes=${selfcheck.actual.totalProbeGradeCount}, invariants=${selfcheck.actual.invariantCount}, Neuro-Exp=${selfcheck.actual.neuroExpPassed}/${selfcheck.actual.neuroExpTotal}`
          : `not parsed (exit=${selfcheck.exitCode})`
      },
      {
        id: 'zero_network_fetch',
        passed: fetchAttempts === 0,
        detail: `fetchAttempts=${fetchAttempts}`
      }
    ];
    const report = {
      schema: 'm0164-acceptance/v1',
      milestone: 'M0.1.6-4',
      generatedAtSimTimeIso: GENERATED_AT_SIM_TIME_ISO,
      disclaimer: 'Mock/offline engineering-wiring evidence only; no mechanism efficacy, real-LLM benefit, or Gate 0.1 pass claim. Hidden-set lock is tamper-evident local, not access control.',
      allPassed: checks.every((c) => c.passed),
      checks,
      evalLock: {
        ok: evalLock.ok,
        checkedCount: evalLock.checkedCount,
        missing: evalLock.missing,
        mismatched: evalLock.mismatched,
        unexpected: evalLock.unexpected
      },
      fokHiddenCalibration: fok,
      lateralDualView: lateral,
      eventExtension: extension,
      defaultSelfcheck: selfcheck,
      fetchAttempts
    };
    const outJson = path.join(repoRoot, 'eval/reports/m0-1-6-4-acceptance.json');
    const outMd = path.join(repoRoot, 'eval/reports/m0-1-6-4-acceptance.md');
    fs.mkdirSync(path.dirname(outJson), { recursive: true });
    fs.writeFileSync(outJson, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    fs.writeFileSync(outMd, renderMarkdown(report), 'utf8');
    process.stdout.write(`${renderMarkdown(report)}\n`);
    if (!report.allPassed) process.exitCode = 1;
  } finally {
    globalThis.fetch = realFetch;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
