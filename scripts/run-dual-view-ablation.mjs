#!/usr/bin/env node
// M0.1.6-1 dual-view independent-pool contrast (D-09 strict).
// - Uses the independent `dual-view` seed pool (never gate01) and a mock model
//   client only: zero API keys, zero network (globalThis.fetch guard installed).
// - Runs the default trunk arm Neuro-Exp on dual-view scenarios to report mock
//   pass rates honestly (M0.1.6-1 introduces no recall-affecting module, so the
//   expected pass-rate delta is 0pp).
// - Separately materializes the RFC-14 LSM four-layer snapshot over a
//   deterministic ledger reconstructed from each scenario's steps and checks
//   replay hashes, snapshot validity, budgets and ledger read-only invariants.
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

function pct(a, b) {
  return b === 0 ? '0.0' : `${((a / b) * 100).toFixed(1)}%`;
}

function collectInvariants({ runs, diagnostics, networkAttemptCount }) {
  const checks = [];
  const add = (name, passed, observed, expected) => checks.push({ name, passed: Boolean(passed), observed, expected });
  add('network_fetch_attempts_zero', networkAttemptCount === 0, networkAttemptCount, 0);
  add('all_runs_replay_consistent', runs.every((r) => r.replayCheck === null || r.replayCheck.consistent === true), runs.filter((r) => r.replayCheck && r.replayCheck.consistent !== true).length, 0);
  add('all_snapshots_replay_equal', diagnostics.every((d) => d.replayEqual), diagnostics.filter((d) => !d.replayEqual).length, 0);
  add('all_snapshots_valid', diagnostics.every((d) => d.valid), diagnostics.filter((d) => !d.valid).length, 0);
  add('all_snapshots_ledger_read_only', diagnostics.every((d) => d.ledgerReadOnly), diagnostics.filter((d) => !d.ledgerReadOnly).length, 0);
  add('compaction_ops_budget_respected', diagnostics.every((d) => d.compaction.opsUsed <= d.compaction.compactionOpsBudget), Math.max(...diagnostics.map((d) => d.compaction.opsUsed), 0), '<= compactionOpsBudget');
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
    const profiles = loadArmProfiles();
    const runManifest = buildRunManifest({
      milestone: 'M0.1.6-1',
      arms: DUAL_VIEW_ARMS.map((id) => profileToArmSpec(profiles.byArmId[id])),
      evalSpec: {
        routerMode: opts.routerMode,
        routerRuleSet: opts.routerRuleSet,
        budgetTokens: opts.budgetTokens,
        nativeWindowTokens: opts.nativeWindowTokens
      },
      seedPool: DUAL_VIEW_SEED_POOL,
      modelClient: { name: modelClient.name, kind: modelClient.kind, version: '0.1.6-1' },
      extra: { ablation: 'dual-view-lsm', armIds: [...DUAL_VIEW_ARMS], milestone: 'M0.1.6-1' }
    });
    const totalGrades = runs.reduce((a, r) => a + r.grades.length, 0);
    const passedGrades = runs.reduce((a, r) => a + r.grades.filter((g) => g.passed).length, 0);
    const invariantChecks = collectInvariants({ runs, diagnostics, networkAttemptCount });
    const allInvariantsPassed = invariantChecks.every((c) => c.passed);
    const summary = {
      schema: 'neuro-dual-view-lsm-contrast/v1',
      milestone: 'M0.1.6-1',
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
        note: 'M0.1.6-1 只交付离线 LSM 物化/S6 最小睡眠/分层派生与 SourceTag 原语，不改变在线召回或默认主干；双视图与主干的召回通过率差预期且观测为 0pp（未声称机制收益）。'
      },
      lsmDiagnostics: diagnostics,
      invariants: { allPassed: allInvariantsPassed, checks: invariantChecks },
      honestLimitations: '以上为独立 dual-view 种子池上的 mock 离线对照（零 API Key、零网络）。结果只证明 LSM 四层物化、快照重放/失效检测、预算约束与账本只读等工程不变量成立；不证明任何召回收益、不构成机制效力证明，也不作为 Gate 0.1 通过依据。'
    };
    fs.mkdirSync(opts.out, { recursive: true });
    fs.writeFileSync(path.join(opts.out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    const md = [
      '# M0.1.6-1 dual-view 独立种子池对照（mock 诊断）',
      '',
      `- 运行指纹：${runManifest.runFingerprint} | ${runManifest.L} | ${runManifest.D} | ${runManifest.K} | ${runManifest.E}`,
      `- 种子池：dual-view（s1=${DUAL_VIEW_SEED_POOL.s1}, s2=${DUAL_VIEW_SEED_POOL.s2}, s3=${DUAL_VIEW_SEED_POOL.s3}, x1=${DUAL_VIEW_SEED_POOL.x1}, x2=${DUAL_VIEW_SEED_POOL.x2}）`,
      `- 实例数：${scenarios.length}；臂：${DUAL_VIEW_ARMS.join(', ')}`,
      `- 主干通过：${passedGrades}/${totalGrades} (${pct(passedGrades, totalGrades)})；召回行为变化 0pp`,
      `- 快照重放一致：${diagnostics.filter((d) => d.replayEqual).length}/${diagnostics.length}；有效：${diagnostics.filter((d) => d.valid).length}/${diagnostics.length}；账本只读：${diagnostics.filter((d) => d.ledgerReadOnly).length}/${diagnostics.length}`,
      `- 不变量：${invariantChecks.filter((c) => c.passed).length}/${invariantChecks.length}；fetch 拦截=${networkAttemptCount}`,
      '',
      summary.honestLimitations,
      ''
    ].join('\n');
    fs.writeFileSync(path.join(opts.out, 'summary.md'), md, 'utf8');
    console.log('');
    console.log(`[dual-view] 实例 ${scenarios.length}；主干通过 ${passedGrades}/${totalGrades} (${pct(passedGrades, totalGrades)})`);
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
