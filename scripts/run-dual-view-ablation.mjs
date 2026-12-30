#!/usr/bin/env node
// M0.1.6-2 dual-view independent-pool contrast (D-09 strict).
// - Uses the independent `dual-view` seed pool (never gate01) and a mock model
//   client only: zero API keys, zero network (globalThis.fetch guard installed).
// - Runs the default trunk arm Neuro-Exp on dual-view scenarios to report mock
//   pass rates honestly (write-side modules are opt-in/offline, so the expected
//   online pass-rate delta is 0pp).
// - Separately materializes the RFC-14 LSM four-layer snapshot over a
//   deterministic ledger reconstructed from each scenario's steps and checks
//   replay hashes, snapshot validity, budgets and ledger read-only invariants.
// - M0.1.6-2 adds paired offline write-side diagnostics (EXP-08/EXP-13):
//   EventBoundarySegmenter blocks, PredictionErrorGate never-blocks-ledger
//   regression, PatternSeparator cross-context signature collision rate
//   paired baseline vs write-side, SpacetimeGridEncoder coordinates and
//   HabituationSensitizationFilter fold count/first/last refs.
// - Mock/offline results prove engineering wiring and invariants only; they do
//   not constitute mechanism efficacy or Gate 0.1 pass evidence.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runScenarioOnArm } from '../harness/scenario-runner.js';
import { createMockModelClient } from '../harness/model-client.js';
import { DUAL_VIEW_SEED_POOL } from '../src/governance/seeds.js';
import { buildRunManifest } from '../src/governance/versioning.js';
import { loadArmProfiles, profileToArmSpec } from '../src/governance/profiles.js';
import { createEventLog } from '../src/store/event-log.js';
import { readVerifiedEvents } from '../src/store/event-log.js';
import { extractSparseKeysFromText } from '../src/retrieve/recall.js';
import {
  LsmSnapshotManager
} from '../src/experimental/sleep-batch.js';
import { materializeL1, computeL1Hash } from '../src/store/lsm-layers.js';
import { runWriteSidePipeline } from '../src/experimental/write-side.js';
import {
  generateS1Batch,
  generateS2Batch,
  generateS3Batch,
  generateX1Batch,
  generateX2Batch
} from '../scenarios/index.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DUAL_VIEW_ARMS = Object.freeze(['Neuro-Exp']);

function recomputeSnapshotDiagnostics(snapshot) {
  return {
    L1Blocks: snapshot.layers.L1.blockCount,
    L1Events: snapshot.layers.L1.eventCount,
    L2Folds: snapshot.layers.L2.nremFolds.length,
    L2Bridges: snapshot.layers.L2.remBridges.length,
    L2Attributions: snapshot.layers.L2.eligibilityAttributions.length,
    L3Schemas: snapshot.layers.L3.schemas.length,
    layerHashes: snapshot.head.layerHashes
  };
}

function parseArgs(argv) {
  const opts = {
    out: path.join(repoRoot, 'bench/results/local/dual-view'),
    instances: 2,
    budgetTokens: 4096,
    nativeWindowTokens: 32768,
    routerMode: 'auto',
    routerRuleSet: 'v2'
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--out') opts.out = path.resolve(argv[++i]);
    else if (a === '--instances') opts.instances = Number(argv[++i]);
    else if (a === '--budget') opts.budgetTokens = Number(argv[++i]);
    else if (a === '--router-mode') opts.routerMode = argv[++i];
    else if (a === '--router-rule-set') opts.routerRuleSet = argv[++i];
    else throw new Error(`Unknown argument '${a}'`);
  }
  if (!Number.isSafeInteger(opts.instances) || opts.instances <= 0) throw new Error('--instances must be a positive integer');
  if (!Number.isSafeInteger(opts.budgetTokens) || opts.budgetTokens <= 0) throw new Error('--budget must be a positive integer');
  return opts;
}

function buildDualViewScenarios(instances, budgetTokens) {
  const s1 = generateS1Batch({ count: instances, seedBase: DUAL_VIEW_SEED_POOL.s1, budgetTokens });
  const s2 = generateS2Batch({ count: instances, seedBase: DUAL_VIEW_SEED_POOL.s2, budgetTokens });
  // S3: mix standard and hard instances from the same independent pool base.
  const fullS3 = generateS3Batch({ count: 12 + instances, seedBase: DUAL_VIEW_SEED_POOL.s3, budgetTokens });
  const s3 = [...fullS3.slice(0, instances), ...fullS3.slice(12, 12 + instances)];
  const x1 = generateX1Batch({ count: instances, seedBase: DUAL_VIEW_SEED_POOL.x1, budgetTokens });
  const x2 = generateX2Batch({ count: instances, seedBase: DUAL_VIEW_SEED_POOL.x2, budgetTokens });
  return [...s1, ...s2, ...s3, ...x1, ...x2];
}

function scenarioToLedger(scenario, dir) {
  const logPath = path.join(dir, 'events.jsonl');
  const log = createEventLog({ filePath: logPath });
  const projectId = `dualview_${scenario.seed}`;
  const startMs = Date.parse(scenario.start_sim_time_iso || '2026-01-01T00:00:00.000Z');
  let simMs = startMs;
  let count = 0;
  for (const step of scenario.steps) {
    if (typeof step.sim_time === 'string' && step.sim_time.length > 0) simMs = Date.parse(step.sim_time); else simMs += 60000;
    if (typeof step.user_input !== 'string' || step.user_input.trim().length === 0) continue;
    const isRedline = step.redline === true || step.kind === 'redline';
    count += 1;
    log.append({
      kind: isRedline ? 'redline' : 'claim',
      content: step.user_input,
      signal_source: isRedline ? 'user_instruction' : 'user_instruction',
      ...(isRedline ? { trustTier: 'SYSTEM_REDLINE' } : {}),
      recorded_sim_time: new Date(simMs + count).toISOString(),
      scope: { project_id: projectId },
      branch_id: 'main',
      perspective_id: 'global',
      sparseKeys: extractSparseKeysFromText(step.user_input).slice(0, 8)
    });
  }
  log.close();
  return { logPath, projectId, eventCount: count };
}

function buildSnapshotDiagnostics(scenario) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpn-dualview-'));
  try {
    const { logPath, eventCount } = scenarioToLedger(scenario, dir);
    const before = fs.readFileSync(logPath);
    const events = readVerifiedEvents(logPath);
    const logicalNowMs = events.length > 0 ? Date.parse(events[events.length - 1].recorded_sim_time) + 24 * 3600 * 1000 : 0;
    const manager = new LsmSnapshotManager({ D: 'D:64000001' });
    const first = manager.refresh({ events, logicalNowMs });
    const second = new LsmSnapshotManager({ D: 'D:64000001' });
    const replay = second.refresh({ events, logicalNowMs });
    const after = fs.readFileSync(logPath);
    const valid = manager.checkActiveValidity({ events });
    const layerNames = ['L1', 'L2', 'L3'];
    const layerHashesMatch = layerNames.every((k) => first.head.layerHashes[k] === replay.head.layerHashes[k]);
    return {
      scenario_id: scenario.scenario_id,
      seed: scenario.seed,
      eventCount,
      snapshotHash: first.snapshotHash,
      contentAddress: first.head.contentAddress,
      replayEqual: first.snapshotHash === replay.snapshotHash && layerHashesMatch,
      valid: valid.valid,
      ledgerReadOnly: Buffer.compare(before, after) === 0,
      sleepEpoch: first.head.sleep_epoch,
      layers: recomputeSnapshotDiagnostics(manager.getActiveSnapshot()),
      compaction: manager.getActiveSnapshot().sleepCycle.compaction,
      labelsUsed: manager.getActiveSnapshot().sleepCycle.labelsUsed
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

function scenarioToContextLedger(scenario, dir) {
  const logPath = path.join(dir, 'events-context.jsonl');
  const log = createEventLog({ filePath: logPath });
  const fallbackProject = `dualview_${scenario.seed}`;
  const startMs = Date.parse(scenario.start_sim_time_iso || '2026-01-01T00:00:00.000Z');
  let simMs = startMs;
  let count = 0;
  for (const step of scenario.steps) {
    if (typeof step.sim_time === 'string' && step.sim_time.length > 0) simMs = Date.parse(step.sim_time); else simMs += 60000;
    if (typeof step.user_input !== 'string' || step.user_input.trim().length === 0) continue;
    const isRedline = step.redline === true || step.kind === 'redline';
    count += 1;
    log.append({
      kind: isRedline ? 'redline' : 'claim',
      content: step.user_input,
      signal_source: 'user_instruction',
      ...(isRedline ? { trustTier: 'SYSTEM_REDLINE' } : {}),
      recorded_sim_time: new Date(simMs + count).toISOString(),
      scope: { project_id: step.context_env || fallbackProject },
      branch_id: step.branch_id || 'main',
      perspective_id: step.perspective_id || 'global',
      sparseKeys: extractSparseKeysFromText(step.user_input).slice(0, 8)
    });
  }
  log.close();
  return { logPath, eventCount: count };
}

function pairSignatureStats(events, annotations) {
  const annByEvent = new Map(annotations.map((a) => [a.eventId, a]));
  const keyOf = (e) => [...new Set(e.sparseKeys || [])].sort().join('|');
  let crossEligible = 0;
  let baseCross = 0;
  let wsCross = 0;
  let intraEligible = 0;
  let baseIntra = 0;
  let wsIntra = 0;
  for (let i = 0; i < events.length; i += 1) {
    for (let j = i + 1; j < events.length; j += 1) {
      const a = events[i];
      const b = events[j];
      const ka = keyOf(a);
      const kb = keyOf(b);
      if (ka.length === 0 || kb.length === 0) continue;
      const aa = annByEvent.get(a.id);
      const bb = annByEvent.get(b.id);
      const sameContext = aa.contextKey === bb.contextKey;
      const baseEqual = ka === kb;
      const wsEqual = baseEqual && aa.contextDiscriminator === bb.contextDiscriminator;
      if (sameContext) {
        intraEligible += 1;
        if (baseEqual) baseIntra += 1;
        if (wsEqual) wsIntra += 1;
      } else {
        crossEligible += 1;
        if (baseEqual) baseCross += 1;
        if (wsEqual) wsCross += 1;
      }
    }
  }
  const rate = (n, d) => (d === 0 ? 0 : Math.round((n / d) * 10000) / 10000);
  return {
    crossContextEligiblePairs: crossEligible,
    baselineCrossContextCollisionPairs: baseCross,
    writeSideCrossContextCollisionPairs: wsCross,
    baselineCrossContextCollisionRate: rate(baseCross, crossEligible),
    writeSideCrossContextCollisionRate: rate(wsCross, crossEligible),
    intraContextEligiblePairs: intraEligible,
    baselineIntraContextCollisionPairs: baseIntra,
    writeSideIntraContextCollisionPairs: wsIntra,
    baselineIntraContextCollisionRate: rate(baseIntra, intraEligible),
    writeSideIntraContextCollisionRate: rate(wsIntra, intraEligible)
  };
}

function buildWriteSideDiagnostics(scenario) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpn-dualview-ws-'));
  try {
    const { logPath, eventCount } = scenarioToContextLedger(scenario, dir);
    const before = fs.readFileSync(logPath);
    const events = readVerifiedEvents(logPath);
    const logicalNowMs = events.length > 0 ? Date.parse(events[events.length - 1].recorded_sim_time) + 24 * 3600 * 1000 : 0;
    const defaultL1a = materializeL1({ events });
    const defaultL1b = materializeL1({ events: [...events].reverse() });
    const defaultL1Deterministic = computeL1Hash(defaultL1a) === computeL1Hash(defaultL1b);
    const pipelineA = runWriteSidePipeline({ events });
    const pipelineB = runWriteSidePipeline({ events: [...events].reverse() });
    const deterministic = pipelineA.pipelineHash === pipelineB.pipelineHash;
    const wsL1a = materializeL1({ events, writeSide: {} });
    const wsL1b = materializeL1({ events: [...events].reverse(), writeSide: {} });
    const wsL1ReplayEqual = computeL1Hash(wsL1a) === computeL1Hash(wsL1b);
    const annotations = pipelineA.events;
    const writeAllowed = annotations.every((a) => a.writeAllowed === true && a.ledgerWriteBlocked === false);
    const foldPreserved = pipelineA.habituation.folds.every((f) => f.count === f.eventIds.length
      && f.eventIds.length > 0
      && f.firstRef.eventId === f.eventIds[0]
      && f.lastRef.eventId === f.eventIds[f.eventIds.length - 1]
      && f.firstRef.seq <= f.lastRef.seq);
    const signatureStats = pairSignatureStats(events, annotations);
    const manager = new LsmSnapshotManager({ D: 'D:64000002', writeSide: {} });
    const first = manager.refresh({ events, logicalNowMs });
    const replayManager = new LsmSnapshotManager({ D: 'D:64000002', writeSide: {} });
    const replay = replayManager.refresh({ events, logicalNowMs });
    const valid = manager.checkActiveValidity({ events });
    const after = fs.readFileSync(logPath);
    const errs = annotations.map((a) => a.gateDecision.predictionError);
    const gains = annotations.map((a) => a.combinedEncodingGain);
    return {
      scenario_id: scenario.scenario_id,
      seed: scenario.seed,
      ledgerEventCount: eventCount,
      inputEventCount: pipelineA.metrics.inputEventCount,
      retainedEventCount: pipelineA.metrics.retainedEventCount,
      blockedWriteCount: pipelineA.metrics.blockedWriteCount,
      criticalFactOmissionCount: pipelineA.metrics.criticalFactOmissionCount,
      allWriteAllowed: writeAllowed,
      deterministic,
      defaultL1Deterministic,
      baseL1Blocks: defaultL1a.blockCount,
      writeSideL1Blocks: wsL1a.blockCount,
      wsL1ReplayEqual,
      foldCount: pipelineA.habituation.folds.length,
      foldPreserved,
      habituatedCount: pipelineA.metrics.habituatedCount,
      sensitizedCount: pipelineA.metrics.sensitizedCount,
      avgPredictionError: errs.length === 0 ? null : Math.round((errs.reduce((x, y) => x + y, 0) / errs.length) * 10000) / 10000,
      avgCombinedEncodingGain: gains.length === 0 ? null : Math.round((gains.reduce((x, y) => x + y, 0) / gains.length) * 10000) / 10000,
      signatureStats,
      writeSideSnapshot: {
        snapshotHash: first.snapshotHash,
        replayEqual: first.snapshotHash === replay.snapshotHash
          && ['L1', 'L2', 'L3'].every((k) => first.head.layerHashes[k] === replay.head.layerHashes[k]),
        valid: valid.valid,
        ledgerReadOnly: Buffer.compare(before, after) === 0
      }
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

function pct(a, b) {
  return b === 0 ? '0.0' : `${((a / b) * 100).toFixed(1)}%`;
}

function collectInvariants({ runs, diagnostics, writeSideDiagnostics, networkAttemptCount }) {
  const checks = [];
  const add = (name, passed, observed, expected) => checks.push({ name, passed: Boolean(passed), observed, expected });
  add('network_fetch_attempts_zero', networkAttemptCount === 0, networkAttemptCount, 0);
  add('all_runs_replay_consistent', runs.every((r) => r.replayCheck === null || r.replayCheck.consistent === true), runs.filter((r) => r.replayCheck && r.replayCheck.consistent !== true).length, 0);
  add('all_snapshots_replay_equal', diagnostics.every((d) => d.replayEqual), diagnostics.filter((d) => !d.replayEqual).length, 0);
  add('all_snapshots_valid', diagnostics.every((d) => d.valid), diagnostics.filter((d) => !d.valid).length, 0);
  add('all_snapshots_ledger_read_only', diagnostics.every((d) => d.ledgerReadOnly), diagnostics.filter((d) => !d.ledgerReadOnly).length, 0);
  add('compaction_ops_budget_respected', diagnostics.every((d) => d.compaction.opsUsed <= d.compaction.compactionOpsBudget), Math.max(...diagnostics.map((d) => d.compaction.opsUsed), 0), '<= compactionOpsBudget');
  add('write_side_pipeline_deterministic', writeSideDiagnostics.every((d) => d.deterministic && d.defaultL1Deterministic && d.wsL1ReplayEqual), writeSideDiagnostics.filter((d) => !(d.deterministic && d.defaultL1Deterministic && d.wsL1ReplayEqual)).length, 0);
  add('write_side_gate_never_blocks_ledger_write', writeSideDiagnostics.every((d) => d.allWriteAllowed && d.blockedWriteCount === 0 && d.criticalFactOmissionCount === 0), writeSideDiagnostics.reduce((a, d) => a + d.blockedWriteCount + d.criticalFactOmissionCount, 0), 0);
  add('write_side_all_events_retained', writeSideDiagnostics.every((d) => d.inputEventCount === d.retainedEventCount && d.retainedEventCount === d.ledgerEventCount), writeSideDiagnostics.filter((d) => !(d.inputEventCount === d.retainedEventCount && d.retainedEventCount === d.ledgerEventCount)).length, 0);
  add('write_side_folds_preserve_count_and_refs', writeSideDiagnostics.every((d) => d.foldPreserved), writeSideDiagnostics.filter((d) => !d.foldPreserved).length, 0);
  add('write_side_snapshots_replay_equal_valid_readonly', writeSideDiagnostics.every((d) => d.writeSideSnapshot.replayEqual && d.writeSideSnapshot.valid && d.writeSideSnapshot.ledgerReadOnly), writeSideDiagnostics.filter((d) => !(d.writeSideSnapshot.replayEqual && d.writeSideSnapshot.valid && d.writeSideSnapshot.ledgerReadOnly)).length, 0);
  add('write_side_cross_context_signature_collision_not_increased', writeSideDiagnostics.every((d) => d.signatureStats.writeSideCrossContextCollisionRate <= d.signatureStats.baselineCrossContextCollisionRate
    && d.signatureStats.writeSideIntraContextCollisionPairs === d.signatureStats.baselineIntraContextCollisionPairs), writeSideDiagnostics.filter((d) => d.signatureStats.writeSideCrossContextCollisionRate > d.signatureStats.baselineCrossContextCollisionRate).length, 0);
  return checks;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const originalFetch = globalThis.fetch;
  let networkAttemptCount = 0;
  globalThis.fetch = async () => {
    networkAttemptCount += 1;
    throw new Error('network disabled under D-09');
  };
  try {
    const scenarios = buildDualViewScenarios(opts.instances, opts.budgetTokens);
    const modelClient = createMockModelClient();
    const runs = [];
    for (const scenario of scenarios) {
      const res = await runScenarioOnArm(scenario, 'Neuro-Exp', {
        modelClient,
        budgetTokens: opts.budgetTokens,
        nativeWindowTokens: opts.nativeWindowTokens,
        routerMode: opts.routerMode,
        autoRuleSet: opts.routerRuleSet
      });
      runs.push(res);
      console.log(`[dual-view] ${scenario.scenario_id} seed=${scenario.seed} (${scenario.subset_label || 'default'}) passed=${res.grades.filter((g) => g.passed).length}/${res.grades.length}`);
    }
    const diagnostics = scenarios.map(buildSnapshotDiagnostics);
    const writeSideDiagnostics = scenarios.map(buildWriteSideDiagnostics);
    const sumWs = (fn) => writeSideDiagnostics.reduce((a, d) => a + fn(d), 0);
    const crossEligible = sumWs((d) => d.signatureStats.crossContextEligiblePairs);
    const baseCrossPairs = sumWs((d) => d.signatureStats.baselineCrossContextCollisionPairs);
    const wsCrossPairs = sumWs((d) => d.signatureStats.writeSideCrossContextCollisionPairs);
    const intraEligible = sumWs((d) => d.signatureStats.intraContextEligiblePairs);
    const baseIntraPairs = sumWs((d) => d.signatureStats.baselineIntraContextCollisionPairs);
    const wsIntraPairs = sumWs((d) => d.signatureStats.writeSideIntraContextCollisionPairs);
    const rate4 = (n, d) => (d === 0 ? 0 : Math.round((n / d) * 10000) / 10000);
    const writeSideContrast = {
      schema: 'write-side-contrast/v1',
      scenarioCount: writeSideDiagnostics.length,
      totalInputEvents: sumWs((d) => d.inputEventCount),
      totalRetainedEvents: sumWs((d) => d.retainedEventCount),
      totalBlockedWrites: sumWs((d) => d.blockedWriteCount),
      totalCriticalFactOmissions: sumWs((d) => d.criticalFactOmissionCount),
      totalFoldCount: sumWs((d) => d.foldCount),
      totalHabituatedEvents: sumWs((d) => d.habituatedCount),
      totalSensitizedEvents: sumWs((d) => d.sensitizedCount),
      allWriteAllowed: writeSideDiagnostics.every((d) => d.allWriteAllowed),
      allFoldsPreserved: writeSideDiagnostics.every((d) => d.foldPreserved),
      signatureCollision: {
        crossContextEligiblePairs: crossEligible,
        baselineCrossContextCollisionPairs: baseCrossPairs,
        writeSideCrossContextCollisionPairs: wsCrossPairs,
        baselineCrossContextCollisionRate: rate4(baseCrossPairs, crossEligible),
        writeSideCrossContextCollisionRate: rate4(wsCrossPairs, crossEligible),
        deltaPp: Math.round((rate4(wsCrossPairs, crossEligible) - rate4(baseCrossPairs, crossEligible)) * 10000) / 100,
        intraContextEligiblePairs: intraEligible,
        baselineIntraContextCollisionPairs: baseIntraPairs,
        writeSideIntraContextCollisionPairs: wsIntraPairs,
        baselineIntraContextCollisionRate: rate4(baseIntraPairs, intraEligible),
        writeSideIntraContextCollisionRate: rate4(wsIntraPairs, intraEligible),
        note: '成对指标：仅统计具有非空 sparseKeys 的事件对的签名碰撞；baseline 用上下文无关 sparseKeys 集合，write-side 用 PatternSeparator 注入上下文签名后的集合。这是离线签名级代理指标，不代表在线召回串味变化（本轮不接入在线召回，实际召回行为差 0pp）。'
      },
      perScenario: writeSideDiagnostics
    };
    const profiles = loadArmProfiles();
    const runManifest = buildRunManifest({
      milestone: 'M0.1.6-2',
      arms: DUAL_VIEW_ARMS.map((id) => profileToArmSpec(profiles.byArmId[id])),
      evalSpec: {
        routerMode: opts.routerMode,
        routerRuleSet: opts.routerRuleSet,
        budgetTokens: opts.budgetTokens,
        nativeWindowTokens: opts.nativeWindowTokens
      },
      seedPool: DUAL_VIEW_SEED_POOL,
      modelClient: { name: modelClient.name, kind: modelClient.kind, version: '0.1.6-2' },
      extra: { ablation: 'dual-view-lsm-writeside', armIds: [...DUAL_VIEW_ARMS], milestone: 'M0.1.6-2' }
    });
    const totalGrades = runs.reduce((a, r) => a + r.grades.length, 0);
    const passedGrades = runs.reduce((a, r) => a + r.grades.filter((g) => g.passed).length, 0);
    const invariantChecks = collectInvariants({ runs, diagnostics, writeSideDiagnostics, networkAttemptCount });
    const allInvariantsPassed = invariantChecks.every((c) => c.passed);
    const summary = {
      schema: 'neuro-dual-view-writeside-contrast/v2',
      milestone: 'M0.1.6-2',
      runManifest,
      d09: {
        modelClient: modelClient.name,
        realApiExecuted: false,
        apiKeyUsed: false,
        networkUsed: false,
        networkFetchGuardInstalled: true,
        networkAttemptCount
      },
      config: {
        seedPool: DUAL_VIEW_SEED_POOL,
        instancesPerFamily: opts.instances,
        scenarioCount: scenarios.length,
        arms: [...DUAL_VIEW_ARMS],
        budgetTokens: opts.budgetTokens,
        nativeWindowTokens: opts.nativeWindowTokens,
        routerMode: opts.routerMode,
        routerRuleSet: opts.routerRuleSet
      },
      trunkContrast: {
        arms: [...DUAL_VIEW_ARMS],
        passRates: {
          'Neuro-Exp': { passed: passedGrades, total: totalGrades, rate: totalGrades === 0 ? 0 : passedGrades / totalGrades }
        },
        deltaPp: 0,
        note: 'M0.1.6-2 只交付离线 opt-in 写入侧模块（EventBoundarySegmenter/PredictionErrorGate/PatternSeparator/SpacetimeGridEncoder/HabituationSensitizationFilter），不改变在线召回或默认主干；双视图与主干的召回通过率差预期且观测为 0pp（未声称机制收益）。'
      },
      lsmDiagnostics: diagnostics,
      writeSideContrast,
      invariants: { allPassed: allInvariantsPassed, checks: invariantChecks },
      honestLimitations: '以上为独立 dual-view 种子池上的 mock 离线对照（零 API Key、零网络）。结果只证明写入侧边界切分/时空坐标/模式分离签名/预测误差门控不阻断落盘/习惯化折叠指针与写侧 LSM 快照等工程不变量成立；签名级跨语境碰撞率变化只是离线代理指标，不代表在线召回串味下降，也不证明任何召回收益、机制效力或 Gate 0.1 通过。'
    };
    fs.mkdirSync(opts.out, { recursive: true });
    fs.writeFileSync(path.join(opts.out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    const diagLine = `- 主干通过：${passedGrades}/${totalGrades} (${pct(passedGrades, totalGrades)})；召回行为变化 0pp`;
    const wsLine = `- 写侧对照：事件保留 ${writeSideContrast.totalRetainedEvents}/${writeSideContrast.totalInputEvents}；门控阻断 ${writeSideContrast.totalBlockedWrites}；关键事实漏记 ${writeSideContrast.totalCriticalFactOmissions}；折叠组 ${writeSideContrast.totalFoldCount}（首末引用保留 ${writeSideContrast.allFoldsPreserved}）；跨语境签名碰撞率 ${writeSideContrast.signatureCollision.baselineCrossContextCollisionRate} -> ${writeSideContrast.signatureCollision.writeSideCrossContextCollisionRate}（成对代理指标，非在线召回串味）`;
    const md = [
      '# M0.1.6-2 dual-view 独立种子池对照（mock 诊断）',
      '',
      `- 运行指纹：${runManifest.runFingerprint} | ${runManifest.L} | ${runManifest.D} | ${runManifest.K} | ${runManifest.E}`,
      `- 种子池：dual-view（s1=${DUAL_VIEW_SEED_POOL.s1}, s2=${DUAL_VIEW_SEED_POOL.s2}, s3=${DUAL_VIEW_SEED_POOL.s3}, x1=${DUAL_VIEW_SEED_POOL.x1}, x2=${DUAL_VIEW_SEED_POOL.x2}）`,
      `- 实例数：${scenarios.length}；臂：${DUAL_VIEW_ARMS.join(', ')}`,
      diagLine,
      wsLine,
      `- 快照重放一致：${diagnostics.filter((d) => d.replayEqual).length}/${diagnostics.length}；有效：${diagnostics.filter((d) => d.valid).length}/${diagnostics.length}；账本只读：${diagnostics.filter((d) => d.ledgerReadOnly).length}/${diagnostics.length}`,
      `- 不变量：${invariantChecks.filter((c) => c.passed).length}/${invariantChecks.length}；fetch 拦截=${networkAttemptCount}`,
      '',
      summary.honestLimitations,
      ''
    ].join('\n');
    fs.writeFileSync(path.join(opts.out, 'summary.md'), md, 'utf8');
    console.log('');
    console.log(`[dual-view] 实例 ${scenarios.length}；主干通过 ${passedGrades}/${totalGrades} (${pct(passedGrades, totalGrades)})`);
    console.log(`[dual-view] 写侧：事件保留 ${writeSideContrast.totalRetainedEvents}/${writeSideContrast.totalInputEvents}，阻断 ${writeSideContrast.totalBlockedWrites}，漏记 ${writeSideContrast.totalCriticalFactOmissions}，跨语境签名碰撞率 ${writeSideContrast.signatureCollision.baselineCrossContextCollisionRate} -> ${writeSideContrast.signatureCollision.writeSideCrossContextCollisionRate}`);
    console.log(`[dual-view] 快照诊断：重放一致 ${diagnostics.filter((d) => d.replayEqual).length}/${diagnostics.length}，有效 ${diagnostics.filter((d) => d.valid).length}/${diagnostics.length}，账本只读 ${diagnostics.filter((d) => d.ledgerReadOnly).length}/${diagnostics.length}`);
    console.log(`[dual-view] 不变量：${invariantChecks.filter((c) => c.passed).length}/${invariantChecks.length}；fetch 拦截=${networkAttemptCount}`);
    console.log(`[dual-view] 产物：${opts.out}`);
    if (!allInvariantsPassed) process.exitCode = 1;
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (invokedPath === import.meta.url) {
  main().catch((err) => {
    console.error(`[dual-view] fatal error: ${err && err.stack ? err.stack : String(err)}`);
    process.exitCode = 1;
  });
}
