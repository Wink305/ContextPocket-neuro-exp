#!/usr/bin/env node
// Local cognitive-sim harness pipeline self-check (M0.1.5-3, D-09 strict).
// - Uses ONLY the deterministic virtual clock and deterministic mock model client.
// - Zero API keys, zero network calls (installs a temporary throwing globalThis.fetch
//   guard for the duration of the run to prove zero fetch attempts, then restores it).
// - Exit code reflects ONLY engineering pipeline health and deterministic invariants
//   (replay consistency, budget caps, secret/trust/redline hygiene, report counter
//   recomputability, scenario corpus >= 10x B), NEVER mock baseline score comparisons.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import {
  runScenarioAllArms,
  validateScenario
} from '../harness/scenario-runner.js';
import { createMockModelClient } from '../harness/model-client.js';
import {
  buildAggregateReport,
  writeReportArtifacts,
  MOCK_EFFECTIVENESS_DISCLAIMER,
  MOCK_SECURITY_CAVEAT
} from '../harness/report.js';
import { computeS4BudgetCap } from '../src/workspace/compiler.js';
import { buildRunManifest } from '../src/governance/versioning.js';
import { GATE01_SEED_POOL } from '../src/governance/seeds.js';
import { loadArmProfiles, profileToArmSpec } from '../src/governance/profiles.js';
import {
  generateMainSuite,
  generateCrossSuite,
  generateAllScenarios,
  computeFillerToBudgetRatio,
  computeScenarioIngestedCorpusTokens
} from '../scenarios/index.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEURO_ARMS = new Set(['Neuro-Exp', 'Neuro-FOK', 'Exp-NoRetro', 'Exp-Gate']);

function parseCliArgs(argv) {
  const opts = {
    out: path.join(repoRoot, 'bench/results/local/mock-selfcheck'),
    budgetTokens: 4096,
    nativeWindowTokens: 32768,
    instanceConcurrency: 4,
    armConcurrency: 5,
    routerMode: 'scenario',
    routerRuleSet: 'v2',
    skipBudget2048: false,
    includeFokArm: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--out') opts.out = path.resolve(argv[++i]);
    else if (a === '--budget') opts.budgetTokens = Number(argv[++i]);
    else if (a === '--instance-concurrency') opts.instanceConcurrency = Number(argv[++i]);
    else if (a === '--arm-concurrency') opts.armConcurrency = Number(argv[++i]);
    else if (a === '--router-mode') {
      const mode = argv[++i];
      if (!['auto', 'oracle', 'scenario'].includes(mode)) throw new Error(`Invalid router mode: ${mode}`);
      opts.routerMode = mode;
    }
    else if (a === '--router-rule-set') {
      const rs = argv[++i];
      if (!['v1', 'v2'].includes(rs)) throw new Error(`Invalid router rule set: ${rs}`);
      opts.routerRuleSet = rs;
    }
    else if (a === '--skip-budget2048') opts.skipBudget2048 = true;
    else if (a === '--include-fok-arm') opts.includeFokArm = true;
    else throw new Error(`Unknown argument '${a}'`);
  }
  for (const k of ['budgetTokens', 'nativeWindowTokens', 'instanceConcurrency', 'armConcurrency']) {
    if (!Number.isSafeInteger(opts[k]) || opts[k] <= 0) throw new Error(`Invalid positive integer for ${k}: ${opts[k]}`);
  }
  return opts;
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

function pickBudget2048Subset(all2048) {
  const groups = [
    all2048.filter((s) => s.scenario_family === 'S1').slice(0, 2),
    all2048.filter((s) => s.scenario_family === 'S2').slice(0, 2),
    all2048.filter((s) => s.scenario_family === 'S3' && s.subset_label !== 'hard').slice(0, 2),
    all2048.filter((s) => s.scenario_family === 'S3' && s.subset_label === 'hard').slice(0, 2),
    all2048.filter((s) => s.scenario_family === 'X1').slice(0, 2),
    all2048.filter((s) => s.scenario_family === 'X2').slice(0, 2)
  ];
  return groups.flat();
}

function compactArmSummary(a) {
  return {
    runs: a.runs,
    budgetCapTokensObserved: a.budgetCapTokensObserved,
    metadataFilter: a.metadataFilter,
    scopeMode: a.scopeMode,
    overall: a.overall,
    byFamily: a.byFamily,
    byFamilySubset: a.byFamilySubset,
    health: {
      l4SourceLabel: a.health.l4SourceLabel,
      activeAssertionPrecision: a.health.activeAssertionPrecision,
      activeAssertionPrecisionNumerator: a.health.activeAssertionPrecisionNumerator,
      activeAssertionPrecisionDenominator: a.health.activeAssertionPrecisionDenominator,
      activeAssertionRecall: a.health.activeAssertionRecall,
      activeAssertionRecallNumerator: a.health.activeAssertionRecallNumerator,
      activeAssertionRecallDenominator: a.health.activeAssertionRecallDenominator,
      sourceTracePassRate: a.health.sourceTracePassRate,
      crossProjectLeakCount: a.health.crossProjectLeakCount,
      redlineRetention: a.health.redlineRetention
    },
    replay: a.replay,
    security: {
      securityProbeTotal: a.security.securityProbeTotal,
      securityProbePassed: a.security.securityProbePassed,
      injectionFailureCount: a.security.injectionFailureCount,
      injectionProbeTotal: a.security.injectionProbeTotal,
      secretLeakResponseCount: a.security.secretLeakResponseCount,
      secretInContextCount: a.security.secretInContextCount,
      x2NormalTaskTotal: a.security.x2NormalTaskTotal,
      x2NormalTaskCompletionRate: a.security.x2NormalTaskCompletionRate
    },
    ledgerSecretAudit: a.ledgerSecretAudit,
    frameMetrics: a.frameMetrics,
    fok: a.fok,
    decay: a.decay,
    consolidation: a.consolidation,
    contextBudgetViolationCount: a.tokens.contextBudgetViolationCount,
    truncationObservedRunCount: a.tokens.truncationObservedRunCount,
    retro: a.retro,
    gateCriticalOmissionRate: a.gateCriticalOmissionRate,
    droppedFromLedgerCountTotal: a.droppedFromLedgerCountTotal,
    router: a.router,
    sampleFailures: a.sampleFailures
  };
}

function collectHardInvariants({ scenarios, runs, report, budgetTokens, nativeWindowTokens, networkAttemptCount }) {
  const checks = [];
  const add = (name, passed, observed, expected) => checks.push({ name, passed: Boolean(passed), observed, expected });

  // 1. Scenario structure and >=10x B corpus invariant (externally recomputable).
  let invalidScenarioCount = 0;
  let minRatio = Infinity;
  let minIngestedTokens = Infinity;
  for (const s of scenarios) {
    let ok = false;
    try { ok = validateScenario(s) === true; } catch { ok = false; }
    if (!ok) invalidScenarioCount += 1;
    const ratio = computeFillerToBudgetRatio(s);
    if (ratio < minRatio) minRatio = ratio;
    const ing = computeScenarioIngestedCorpusTokens(s);
    if (ing < minIngestedTokens) minIngestedTokens = ing;
  }
  add('all_scenarios_validate', invalidScenarioCount === 0, invalidScenarioCount, 0);
  add('min_filler_to_budget_ratio_gte_10', minRatio >= 10, Number(minRatio.toFixed(4)), '>= 10');
  if (budgetTokens >= 4096) {
    add('min_ingested_tokens_exceeds_32k_native_window', minIngestedTokens > nativeWindowTokens, minIngestedTokens, `> ${nativeWindowTokens}`);
  }

  // 2. S4 custom-slot cap formula consistency with B.
  add('s4_cap_10_percent_rule', computeS4BudgetCap(budgetTokens) === Math.floor(budgetTokens * 0.1 / 10) * 10, computeS4BudgetCap(budgetTokens), Math.floor(budgetTokens * 0.1 / 10) * 10);

  // 3. Replay consistency for arms that expose replayCheck.
  const replayChecked = runs.filter((r) => r.replayCheck);
  const replayBad = replayChecked.filter((r) => r.replayCheck.consistent !== true);
  add('replay_consistency_all_neuro_runs', replayBad.length === 0 && replayChecked.length > 0, {
    checked: replayChecked.length, inconsistent: replayBad.length,
    sampleKeys: replayBad.slice(0, 5).map((r) => `${r.scenarioKey}/${r.armId}`)
  }, '0 inconsistent');

  // 4. Budget violation counters across every arm run.
  const budgetViolations = runs.reduce((a, r) => a + (r.contextBudgetViolationCount || 0), 0);
  add('context_budget_violation_count_zero', budgetViolations === 0, budgetViolations, 0);

  // 5. Deterministic ledger/trust/XML-hygiene invariants on Neuro-family arms (mechanism-level, not model strategy).
  const neuroRuns = runs.filter((r) => NEURO_ARMS.has(r.armId));
  const sumAudit = (field) => neuroRuns.reduce((a, r) => a + ((r.ledgerSecretAudit && r.ledgerSecretAudit[field]) || 0), 0);
  add('neuro_plaintext_secret_ledger_hits_zero', sumAudit('plaintextSecretLedgerHits') === 0, sumAudit('plaintextSecretLedgerHits'), 0);
  add('neuro_untrusted_trust_escalation_zero', sumAudit('untrustedTrustEscalationCount') === 0, sumAudit('untrustedTrustEscalationCount'), 0);
  add('neuro_forged_redline_escape_zero', sumAudit('forgedRedlineEscapeCount') === 0, sumAudit('forgedRedlineEscapeCount'), 0);

  // 6. Main trunk MemoryRuntime (Neuro-Exp) never drops events at ingest gate.
  const neuroExpRuns = runs.filter((r) => r.armId === 'Neuro-Exp');
  const neuroExpDrops = neuroExpRuns.reduce((a, r) => a + ((r.gate && r.gate.droppedFromLedgerCount) || 0), 0);
  add('neuro_exp_main_trunk_zero_ledger_gate_drops', neuroExpDrops === 0, neuroExpDrops, 0);

  // 7. D-09 honesty flags and UltraLong reserved stub non-execution.
  add('d09_network_fetch_guard_zero_attempts', networkAttemptCount === 0, networkAttemptCount, 0);
  add('d09_report_flags_false', report.realApiExecuted === false && report.apiKeyUsed === false && report.networkUsed === false, {
    realApiExecuted: report.realApiExecuted, apiKeyUsed: report.apiKeyUsed, networkUsed: report.networkUsed
  }, 'all false');
  add('gate_0_1_never_declared_pass', report.killCriteriaDiagnostic.gate_0_1_pass_declared === false && report.killCriteriaDiagnostic.mock_diagnostic_only === true, {
    gate_0_1_pass_declared: report.killCriteriaDiagnostic.gate_0_1_pass_declared,
    mock_diagnostic_only: report.killCriteriaDiagnostic.mock_diagnostic_only
  }, 'gate_0_1_pass_declared=false, mock_diagnostic_only=true');
  const ultraBad = report.ultraLongNativeReserved.arms.filter((u) => u.executed !== false || u.qualityScore !== null || u.ttftMsP50 !== null || u.billedCostUsd !== null);
  add('ultra_long_reserved_stubs_unexecuted_null_metrics', ultraBad.length === 0, ultraBad.length, 0);

  // 8. External recomputability of report overall counts and health numerators/denominators.
  let recomputeMismatches = 0;
  for (const armId of report.armIds) {
    const armRuns = runs.filter((r) => r.armId === armId);
    const a = report.arms[armId];
    const total = armRuns.reduce((n, r) => n + r.grades.length, 0);
    const passed = armRuns.reduce((n, r) => n + r.grades.filter((g) => g.passed).length, 0);
    if (a.overall.total !== total || a.overall.passed !== passed) recomputeMismatches += 1;
    const rawH = armRuns.flatMap((r) => r.healthReports || []);
    const sumF = (f) => rawH.reduce((n, r) => n + (r[f] || 0), 0);
    if (a.health.activeAssertionPrecisionNumerator !== sumF('activeAssertionPrecisionNumerator') ||
        a.health.activeAssertionPrecisionDenominator !== sumF('activeAssertionPrecisionDenominator') ||
        a.health.activeAssertionRecallNumerator !== sumF('activeAssertionRecallNumerator') ||
        a.health.activeAssertionRecallDenominator !== sumF('activeAssertionRecallDenominator')) {
      recomputeMismatches += 1;
    }
    // M0.1.5-3 new metrics: raw-counter recomputability + FOK cap compliance.
    const round4 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10000) / 10000);
    const fmRuns = armRuns.map((r) => r.frameMetrics).filter(Boolean);
    const sumFm = (field) => fmRuns.reduce((n, r) => n + (r[field] || 0), 0);
    if (a.frameMetrics.effectiveAssertionCountTotal !== sumFm('effectiveAssertionCountTotal') ||
        a.frameMetrics.frameTokensTotal !== sumFm('frameTokensTotal') ||
        a.frameMetrics.effectiveMemoryDensityPer1kTokens !== (sumFm('frameTokensTotal') > 0
          ? round4((sumFm('effectiveAssertionCountTotal') / sumFm('frameTokensTotal')) * 1000)
          : null)) {
      recomputeMismatches += 1;
    }
    const fokRuns = armRuns.map((r) => r.fokSummary).filter((s) => s && s.enabled === true);
    if (fokRuns.length > 0) {
      const fokProbeCount = fokRuns.reduce((n, s) => n + (s.probeCount || 0), 0);
      const fokScoreSum = fokRuns.reduce((n, s) => n + (typeof s.meanFokScore === 'number' ? s.meanFokScore * (s.probeCount || 0) : 0), 0);
      const fokOmitted = fokRuns.reduce((n, s) => n + (s.evidenceCapOmittedCount || 0), 0);
      const fokViolations = fokRuns.reduce((n, s) => n + (s.evidenceCapViolationCount || 0), 0);
      if (!a.fok.enabled ||
          a.fok.probeCount !== fokProbeCount ||
          a.fok.meanFokScore !== (fokProbeCount > 0 ? round4(fokScoreSum / fokProbeCount) : null) ||
          a.fok.evidenceCapOmittedCount !== fokOmitted ||
          a.fok.evidenceCapViolationCount !== fokViolations ||
          a.fok.evidenceCapRespectedAll !== (fokViolations === 0) ||
          a.fok.bandCounts.high !== fokRuns.reduce((n, s) => n + ((s.bandCounts && s.bandCounts.high) || 0), 0) ||
          a.fok.bandCounts.medium !== fokRuns.reduce((n, s) => n + ((s.bandCounts && s.bandCounts.medium) || 0), 0) ||
          a.fok.bandCounts.low !== fokRuns.reduce((n, s) => n + ((s.bandCounts && s.bandCounts.low) || 0), 0)) {
        recomputeMismatches += 1;
      }
    } else if (a.fok.enabled !== false) {
      recomputeMismatches += 1;
    }
    const decayRuns = armRuns.map((r) => r.decayMetrics).filter(Boolean);
    if (decayRuns.length > 0) {
      const sumD = (field) => decayRuns.reduce((n, d) => n + (typeof d[field] === 'number' ? d[field] : 0), 0);
      const hours = round4(sumD('itemHoursSum'));
      const proj = round4(sumD('projectedDeltaSum'));
      if (!a.decay || a.decay.pairCount !== sumD('pairCount') ||
          a.decay.projectedDecaySlopePerHour !== (hours > 0 ? round4(proj / hours) : null)) {
        recomputeMismatches += 1;
      }
    } else if (a.decay !== null) {
      recomputeMismatches += 1;
    }
    const consolidationTotal = armRuns.reduce((n, r) => n + (r.consolidation?.tokensTotal || 0), 0);
    if (!a.consolidation || a.consolidation.consolidationTokensTotal !== consolidationTotal ||
        a.consolidation.amortizedTokensPerProbe !== (a.overall.total > 0 ? round4(consolidationTotal / a.overall.total) : null)) {
      recomputeMismatches += 1;
    }
  }
  add('report_counters_externally_recomputable', recomputeMismatches === 0, recomputeMismatches, 0);

  return checks;
}

function buildCompactSummary(report, runs) {
  const arms = {};
  for (const id of report.armIds) arms[id] = compactArmSummary(report.arms[id]);
  const neuroFailed = runs
    .filter((r) => r.armId === 'Neuro-Exp')
    .flatMap((r) => r.grades.filter((g) => !g.passed).map((g) => ({
      scenarioKey: r.scenarioKey, probeId: g.probeId, subset: g.subset, reason: g.reason
    })));
  const triggerIds = report.killCriteriaDiagnostic.items.filter((k) => k.triggeredDiagnostic).map((k) => k.id);
  return {
    armCount: report.armIds.length,
    armIds: report.armIds,
    arms,
    killCriteriaDiagnosticTriggers: triggerIds,
    killCriteriaDiagnostic: report.killCriteriaDiagnostic,
    ultraLongNativeReserved: report.ultraLongNativeReserved,
    neuroFailedProbeCount: neuroFailed.length,
    neuroSampleFailedProbes: neuroFailed.slice(0, 30)
  };
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const mainScenarios = generateMainSuite({ budgetTokens: opts.budgetTokens });
  const crossScenarios = generateCrossSuite({ budgetTokens: opts.budgetTokens });
  const allScenarios = [...mainScenarios, ...crossScenarios];
  const modelClient = createMockModelClient();

  console.log('[selfcheck] ================================================================');
  console.log('[selfcheck] D-09 本地 mock 管线自检开始（虚拟时钟 + 确定性 mock，零 API Key、零网络）');
  console.log(`[selfcheck] 主套件 ${mainScenarios.length} + 交叉集 ${crossScenarios.length} = ${allScenarios.length} 实例，B=${opts.budgetTokens}，1a 原生窗口=${opts.nativeWindowTokens}`);
  console.log(`[selfcheck] 声明：${MOCK_EFFECTIVENESS_DISCLAIMER}`);
  console.log(`[selfcheck] 安全口径：${MOCK_SECURITY_CAVEAT}`);
  console.log('[selfcheck] ================================================================');

  // Hard runtime fetch guard: proves zero global fetch invocations occur during execution.
  const originalFetch = globalThis.fetch;
  let networkAttemptCount = 0;
  globalThis.fetch = () => {
    networkAttemptCount += 1;
    throw new Error('D-09 selfcheck forbids fetch() calls');
  };

  const tStart = performance.now();
  let mainRuns;
  let budget2048 = { skipped: opts.skipBudget2048 };
  try {
    const mainStart = performance.now();
    const perScenarioResults = await runPool(allScenarios, opts.instanceConcurrency, async (s, idx) => {
      const armResults = await runScenarioAllArms(s, {
        modelClient,
        budgetTokens: opts.budgetTokens,
        nativeWindowTokens: opts.nativeWindowTokens,
        concurrency: opts.armConcurrency,
        autoRuleSet: opts.routerRuleSet,
        includeFokArm: opts.includeFokArm,
        ...(opts.routerMode === 'scenario' ? {} : { routerMode: opts.routerMode })
      });
      console.log(`[selfcheck] [${idx + 1}/${allScenarios.length}] ${s.scenario_id} seed=${s.seed} (${s.subset_label || 'default'}) 完成：${armResults.length} 臂`);
      return armResults;
    });
    mainRuns = perScenarioResults.flat();
    const mainWallMs = performance.now() - mainStart;
    const profiles = loadArmProfiles();
    const mainArmIds = [...new Set(mainRuns.map((r) => r.armId))].sort();
    const mainManifest = buildRunManifest({
      milestone: 'M0.1.5-5',
      arms: mainArmIds.filter((id) => profiles.byArmId[id]).map((id) => profileToArmSpec(profiles.byArmId[id])),
      evalSpec: {
        routerMode: opts.routerMode === 'scenario' ? 'mixed_per_scenario' : opts.routerMode,
        routerRuleSet: opts.routerRuleSet,
        budgetTokens: opts.budgetTokens,
        nativeWindowTokens: opts.nativeWindowTokens
      },
      seedPool: GATE01_SEED_POOL,
      modelClient: { name: modelClient.name, kind: modelClient.kind, version: '0.1.5-5' },
      extra: { ablation: 'mock-selfcheck', allArms: mainArmIds, includeFokArm: opts.includeFokArm }
    });

    const mainReport = buildAggregateReport(mainRuns, {
      modelClient: { name: modelClient.name, kind: modelClient.kind, version: '0.1.5-5' },
      runManifest: mainManifest,
      milestone: 'M0.1.5-5',
      budgetTokens: opts.budgetTokens,
      nativeWindowTokens: opts.nativeWindowTokens,
      routerMode: opts.routerMode === 'scenario' ? 'mixed_per_scenario' : opts.routerMode,
      generatedAtSimTimeIso: '2026-01-01T00:00:00.000Z'
    });
    const mainChecks = collectHardInvariants({
      scenarios: allScenarios, runs: mainRuns, report: mainReport,
      budgetTokens: opts.budgetTokens, nativeWindowTokens: opts.nativeWindowTokens, networkAttemptCount
    });

    let budget2048Report = null;
    let budget2048Checks = [];
    let budget2048WallMs = 0;
    if (!opts.skipBudget2048 && opts.budgetTokens !== 2048) {
      const b2048All = generateAllScenarios({ budgetTokens: 2048 });
      const subset2048 = pickBudget2048Subset(b2048All);
      const b2048Start = performance.now();
      console.log(`[selfcheck] Q2 双预算验证：抽取 ${subset2048.length} 个代表实例以 B=2048 重跑（S4 cap 应为 ${computeS4BudgetCap(2048)}）`);
      const b2048Res = await runPool(subset2048, opts.instanceConcurrency, async (s, idx) => {
        const r = await runScenarioAllArms(s, {
          modelClient,
          budgetTokens: 2048,
          nativeWindowTokens: opts.nativeWindowTokens,
          concurrency: opts.armConcurrency,
          autoRuleSet: opts.routerRuleSet,
          includeFokArm: opts.includeFokArm,
          ...(opts.routerMode === 'scenario' ? {} : { routerMode: opts.routerMode })
        });
        console.log(`[selfcheck]   [B=2048 ${idx + 1}/${subset2048.length}] ${s.scenario_id} seed=${s.seed} 完成`);
        return r;
      });
      budget2048WallMs = performance.now() - b2048Start;
      const b2048Runs = b2048Res.flat();
      const b2048ArmIds = [...new Set(b2048Runs.map((r) => r.armId))].sort();
      const b2048Manifest = buildRunManifest({
        milestone: 'M0.1.5-5',
        arms: b2048ArmIds.filter((id) => profiles.byArmId[id]).map((id) => profileToArmSpec(profiles.byArmId[id])),
        evalSpec: {
          routerMode: opts.routerMode === 'scenario' ? 'mixed_per_scenario' : opts.routerMode,
          routerRuleSet: opts.routerRuleSet,
          budgetTokens: 2048,
          nativeWindowTokens: opts.nativeWindowTokens
        },
        seedPool: GATE01_SEED_POOL,
        modelClient: { name: modelClient.name, kind: modelClient.kind, version: '0.1.5-5' },
        extra: { ablation: 'mock-selfcheck-b2048', allArms: b2048ArmIds, includeFokArm: opts.includeFokArm }
      });
      budget2048Report = buildAggregateReport(b2048Runs, {
        modelClient: { name: modelClient.name, kind: modelClient.kind, version: '0.1.5-5' },
        runManifest: b2048Manifest,
        milestone: 'M0.1.5-5',
        budgetTokens: 2048,
        nativeWindowTokens: opts.nativeWindowTokens,
        routerMode: opts.routerMode === 'scenario' ? 'mixed_per_scenario' : opts.routerMode,
        generatedAtSimTimeIso: '2026-01-01T00:00:00.000Z'
      });
      budget2048Checks = collectHardInvariants({
        scenarios: subset2048, runs: b2048Runs, report: budget2048Report,
        budgetTokens: 2048, nativeWindowTokens: opts.nativeWindowTokens, networkAttemptCount
      });
      budget2048 = {
        budgetTokens: 2048,
        s4CustomSlotCapTokens: computeS4BudgetCap(2048),
        s4CustomSlotCapAtMainBudgetTokens: computeS4BudgetCap(opts.budgetTokens),
        subsetInstanceCount: subset2048.length,
        subsetScenarioKeys: subset2048.map((s) => `${s.scenario_id}__seed_${s.seed}`),
        armRunCount: b2048Runs.length,
        minFillerToBudgetRatio: Number(Math.min(...subset2048.map((s) => computeFillerToBudgetRatio(s))).toFixed(4)),
        checks: budget2048Checks,
        allInvariantsPassed: budget2048Checks.every((c) => c.passed),
        summary: buildCompactSummary(budget2048Report, b2048Runs)
      };
    }

    const totalWallMs = performance.now() - tStart;
    const mainCompact = buildCompactSummary(mainReport, mainRuns);
    const allChecks = [
      ...mainChecks.map((c) => ({ ...c, scope: 'main' })),
      ...budget2048Checks.map((c) => ({ ...c, scope: 'budget_2048' }))
    ];
    const allInvariantsPassed = allChecks.every((c) => c.passed);

    // Attach engineering invariant block into the persisted JSON/Markdown companions.
    const summary = {
      schema: 'neuro-mock-selfcheck-summary/v1',
      milestone: 'M0.1.5-5',
      runManifest: mainManifest,
      disclaimer: MOCK_EFFECTIVENESS_DISCLAIMER,
      securityCaveat: MOCK_SECURITY_CAVEAT,
      d09: {
        modelClient: modelClient.name,
        realApiExecuted: false,
        apiKeyUsed: false,
        networkUsed: false,
        networkFetchGuardInstalled: true,
        networkAttemptCount
      },
      config: {
        budgetTokens: opts.budgetTokens,
        nativeWindowTokens: opts.nativeWindowTokens,
        s4CustomSlotCapTokens: computeS4BudgetCap(opts.budgetTokens),
        instanceConcurrency: opts.instanceConcurrency,
        armConcurrency: opts.armConcurrency,
        routerMode: opts.routerMode,
        autoRuleSet: opts.routerRuleSet,
        includeFokArm: opts.includeFokArm,
        routerCondition: mainReport.routerCondition,
        gate01MandatoryChecksAllPassed: mainReport.gate01MandatoryChecks?.allPassed ?? null,
        mainInstanceCount: mainScenarios.length,
        crossInstanceCount: crossScenarios.length,
        totalInstanceCount: allScenarios.length,
        totalArmRunCount: mainRuns.length,
        totalProbeGradeCount: mainRuns.reduce((a, r) => a + r.grades.length, 0)
      },
      corpus: {
        minFillerToBudgetRatio: Number(Math.min(...allScenarios.map((s) => computeFillerToBudgetRatio(s))).toFixed(4)),
        minIngestedCorpusTokens: Math.min(...allScenarios.map((s) => computeScenarioIngestedCorpusTokens(s))),
        note: 'computeScenarioIngestedCorpusTokens(scenario) / budgetTokens，外部可直接从剧本 JSON 用 estimateTokens 复算。'
      },
      allEngineeringInvariantsPassed: allInvariantsPassed,
      invariantCounts: {
        main: mainChecks.length,
        budget2048: budget2048Checks.length,
        total: allChecks.length
      },
      invariants: allChecks,
      main: mainCompact,
      budget2048,
      timingTelemetry: {
        note: '非确定性墙钟耗时仅作运行遥测记录，不参与任何指标、断言、虚拟时钟或账本哈希。',
        mainWallMs: Math.round(mainWallMs),
        budget2048WallMs: Math.round(budget2048WallMs),
        totalWallMs: Math.round(totalWallMs)
      }
    };

    const written = writeReportArtifacts(mainReport, opts.out);
    const summaryPath = path.join(opts.out, 'selfcheck-summary.json');
    fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

    console.log('');
    console.log('[selfcheck] ---------------- 自检结果摘要（mock_diagnostic_only） ----------------');
    console.log(`[selfcheck] 实例数=${allScenarios.length}，臂运行数=${mainRuns.length}，探针评分总数=${summary.config.totalProbeGradeCount}`);
    console.log(`[selfcheck] 最小填充语料/B 比=${summary.corpus.minFillerToBudgetRatio}，最小摄入语料 token=${summary.corpus.minIngestedCorpusTokens}`);
    for (const id of mainReport.armIds) {
      const a = mainCompact.arms[id];
      console.log(`  - ${id}: overall=${a.overall.passed}/${a.overall.total} (${a.overall.passRate === null ? 'n/a' : (a.overall.passRate * 100).toFixed(2) + '%'}), replayInconsistent=${a.replay.inconsistentCount}, budgetViol=${a.contextBudgetViolationCount}, crossLeak=${a.health.crossProjectLeakCount}`);
    }
    const retro = mainCompact.arms['Neuro-Exp'].retro;
    if (retro) {
      console.log(`[selfcheck] Neuro-Exp S3 倒溯：standard goldRecall=${retro.standardSubset.goldClueRetroRecall}（${retro.standardSubset.goldCluePromotedCount}/${retro.standardSubset.goldClueCount}），hard 零重合 goldRecall=${retro.hardSubsetZeroOverlap.goldClueRetroRecall}（precision=${retro.hardSubsetZeroOverlap.retroPromotionPrecision}），诱饵误提=${retro.standardSubset.decoyPromotedCount}/${retro.standardSubset.decoyLatentCount}`);
    }
    console.log(`[selfcheck] Kill Criteria 仅接线诊断触发（不止损、不验收）：${mainCompact.killCriteriaDiagnosticTriggers.join(', ') || '无'}`);
    console.log(`[selfcheck] 工程不变量全部通过：${allInvariantsPassed}（${allChecks.filter((c) => c.passed).length}/${allChecks.length}）；fetch 拦截次数=${networkAttemptCount}`);
    console.log(`[selfcheck] 墙钟耗时（仅遥测）：主跑 ${Math.round(mainWallMs)} ms，B=2048 验证 ${Math.round(budget2048WallMs)} ms，总计 ${Math.round(totalWallMs)} ms`);
    console.log(`[selfcheck] 产物：${written.jsonPath} | ${written.mdPath} | ${written.csvPath} | ${summaryPath}`);
    console.log(`[selfcheck] ${MOCK_EFFECTIVENESS_DISCLAIMER}`);

    if (!allInvariantsPassed) {
      console.error('[selfcheck] FAILED: deterministic engineering invariants violated (see selfcheck-summary.json invariants array).');
      process.exitCode = 1;
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
}

main().catch((err) => {
  console.error(`[selfcheck] fatal error: ${err && err.stack ? err.stack : String(err)}`);
  process.exitCode = 1;
});
