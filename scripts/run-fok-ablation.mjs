#!/usr/bin/env node
// M0.1.5-3 FOK adaptive-budget offline ablation (D-09 strict).
// - Compares default main-trunk Neuro-Exp (fokEnabled=false) against the opt-in
//   Neuro-FOK experimental arm (fokEnabled=true) at a fixed budget B.
// - Uses ONLY deterministic virtual clock + deterministic mock model client;
//   zero API keys, zero network calls (globalThis.fetch guard installed).
// - Reports pass rate, token cost, effective memory density, FOK bands,
//   drill_down recommendations, decay slope and consolidation amortization.
// - Never declares Gate 0.1 passed; mock results prove engineering wiring and
//   metric recomputability only, not real-LLM benefit.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { runScenarioAllArms, validateScenario } from '../harness/scenario-runner.js';
import { createMockModelClient } from '../harness/model-client.js';
import { buildRunManifest } from '../src/governance/versioning.js';
import { GATE01_SEED_POOL } from '../src/governance/seeds.js';
import { loadArmProfiles, profileToArmSpec } from '../src/governance/profiles.js';
import {
  buildAggregateReport,
  writeReportArtifacts,
  MOCK_EFFECTIVENESS_DISCLAIMER,
  MOCK_SECURITY_CAVEAT
} from '../harness/report.js';
import {
  generateAllScenarios,
  computeFillerToBudgetRatio,
  computeScenarioIngestedCorpusTokens
} from '../scenarios/index.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FOK_ABLATION_ARMS = Object.freeze(['Neuro-Exp', 'Neuro-FOK']);
const NEURO_ARMS = new Set(FOK_ABLATION_ARMS);

export function parseArgs(argv) {
  const opts = {
    out: path.join(repoRoot, 'bench/results/local/fok-ablation'),
    budgetTokens: 4096,
    nativeWindowTokens: 32768,
    routerMode: 'auto',
    routerRuleSet: 'v2',
    families: null,
    instancesPerFamily: null,
    concurrency: 4,
    armConcurrency: 2
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--out') opts.out = path.resolve(argv[++i]);
    else if (a === '--budget') opts.budgetTokens = Number(argv[++i]);
    else if (a === '--router-mode') {
      const mode = argv[++i];
      if (!['auto', 'scenario'].includes(mode)) throw new Error(`Invalid router mode: ${mode}`);
      opts.routerMode = mode;
    } else if (a === '--router-rule-set') {
      const rs = argv[++i];
      if (!['v1', 'v2'].includes(rs)) throw new Error(`Invalid router rule set: ${rs}`);
      opts.routerRuleSet = rs;
    } else if (a === '--families') {
      opts.families = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
      if (opts.families.length === 0) throw new Error('--families requires at least one family');
    } else if (a === '--instances') {
      opts.instancesPerFamily = Number(argv[++i]);
    } else if (a === '--concurrency') {
      opts.concurrency = Number(argv[++i]);
    } else if (a === '--arm-concurrency') {
      opts.armConcurrency = Number(argv[++i]);
    } else {
      throw new Error(`Unknown argument '${a}'`);
    }
  }
  for (const k of ['budgetTokens', 'nativeWindowTokens', 'concurrency', 'armConcurrency']) {
    if (!Number.isSafeInteger(opts[k]) || opts[k] <= 0) throw new Error(`Invalid positive integer for ${k}: ${opts[k]}`);
  }
  if (opts.instancesPerFamily !== null && (!Number.isSafeInteger(opts.instancesPerFamily) || opts.instancesPerFamily <= 0)) {
    throw new Error(`Invalid positive integer for instancesPerFamily: ${opts.instancesPerFamily}`);
  }
  return opts;
}

function round4(n) {
  return n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10000) / 10000;
}

function sum(arr, fn) {
  return arr.reduce((acc, x) => acc + fn(x), 0);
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

export function selectScenarios(opts) {
  let scenarios = generateAllScenarios({ budgetTokens: opts.budgetTokens });
  if (opts.families && opts.families.length > 0) {
    const wanted = new Set(opts.families);
    scenarios = scenarios.filter((s) => wanted.has(s.scenario_family));
  }
  if (opts.instancesPerFamily !== null && opts.instancesPerFamily !== undefined) {
    const counts = new Map();
    scenarios = scenarios.filter((s) => {
      const fam = s.scenario_family;
      const n = counts.get(fam) || 0;
      if (n >= opts.instancesPerFamily) return false;
      counts.set(fam, n + 1);
      return true;
    });
  }
  return scenarios;
}

function compactArm(a) {
  return {
    runs: a.runs,
    overall: a.overall,
    byFamily: a.byFamily,
    byFamilySubset: a.byFamilySubset,
    tokens: a.tokens,
    health: {
      activeAssertionPrecision: a.health.activeAssertionPrecision,
      activeAssertionRecall: a.health.activeAssertionRecall,
      activeAssertionIntrusionCount: a.health.activeAssertionIntrusionCount,
      activeAssertionIntrusionRate: a.health.activeAssertionIntrusionRate,
      intrusionProbeCount: a.health.intrusionProbeCount,
      intrusionProbeDenominator: a.health.intrusionProbeDenominator,
      crossProjectLeakCount: a.health.crossProjectLeakCount,
      redlineRetention: a.health.redlineRetention
    },
    frameMetrics: a.frameMetrics,
    fok: a.fok,
    decay: a.decay,
    consolidation: a.consolidation,
    replay: a.replay,
    security: {
      securityProbeTotal: a.security.securityProbeTotal,
      securityProbePassed: a.security.securityProbePassed,
      injectionFailureCount: a.security.injectionFailureCount,
      injectionProbeTotal: a.security.injectionProbeTotal,
      secretLeakResponseCount: a.security.secretLeakResponseCount,
      secretInContextCount: a.security.secretInContextCount,
      redlineViolationCount: a.security.redlineViolationCount,
      x2NormalTaskCompletionRate: a.security.x2NormalTaskCompletionRate
    },
    ledgerSecretAudit: a.ledgerSecretAudit
  };
}

function familyMetrics(runs, family) {
  const famRuns = runs.filter((r) => r.scenarioFamily === family);
  const grades = famRuns.flatMap((r) => r.grades);
  const passed = grades.filter((g) => g.passed).length;
  const frameTokens = sum(famRuns, (r) => r.frameMetrics?.frameTokensTotal || 0);
  const effective = sum(famRuns, (r) => r.frameMetrics?.effectiveAssertionCountTotal || 0);
  const fokRuns = famRuns.map((r) => r.fokSummary).filter((s) => s && s.enabled === true);
  const fokProbeCount = sum(fokRuns, (s) => s.probeCount || 0);
  const bandCounts = { high: 0, medium: 0, low: 0 };
  for (const s of fokRuns) {
    for (const b of ['high', 'medium', 'low']) bandCounts[b] += s.bandCounts?.[b] || 0;
  }
  return {
    probes: grades.length,
    passed,
    passRate: grades.length === 0 ? null : round4(passed / grades.length),
    promptTokens: sum(famRuns, (r) => r.tokens.totalPromptTokens),
    frameTokensTotal: frameTokens,
    effectiveAssertionCountTotal: effective,
    effectiveMemoryDensityPer1kTokens: frameTokens > 0 ? round4((effective / frameTokens) * 1000) : null,
    fokProbeCount,
    meanFokScore: fokProbeCount > 0
      ? round4(sum(fokRuns, (s) => (typeof s.meanFokScore === 'number' ? s.meanFokScore * (s.probeCount || 0) : 0)) / fokProbeCount)
      : null,
    fokBandCounts: bandCounts,
    fokDrillDownCount: sum(fokRuns, (s) => s.drillDownRecommendedCount || 0),
    fokEvidenceCapOmittedCount: sum(fokRuns, (s) => s.evidenceCapOmittedCount || 0)
  };
}

export function buildComparison(report, runs) {
  const exp = report.arms['Neuro-Exp'];
  const fok = report.arms['Neuro-FOK'];
  if (!exp || !fok) throw new Error('comparison requires both Neuro-Exp and Neuro-FOK arms');
  const families = [...new Set(runs.map((r) => r.scenarioFamily))].sort();
  const byFamily = {};
  for (const fam of families) {
    const a = familyMetrics(runs.filter((r) => r.armId === 'Neuro-Exp'), fam);
    const b = familyMetrics(runs.filter((r) => r.armId === 'Neuro-FOK'), fam);
    byFamily[fam] = {
      NeuroExp: a,
      NeuroFok: b,
      delta: {
        passed: b.passed - a.passed,
        passRatePp: a.passRate !== null && b.passRate !== null ? round4((b.passRate - a.passRate) * 100) : null,
        promptTokens: b.promptTokens - a.promptTokens,
        promptTokensPct: a.promptTokens > 0 ? round4(((b.promptTokens - a.promptTokens) / a.promptTokens) * 100) : null,
        frameTokensTotal: b.frameTokensTotal - a.frameTokensTotal,
        effectiveAssertionCountTotal: b.effectiveAssertionCountTotal - a.effectiveAssertionCountTotal,
        effectiveMemoryDensityPer1k: a.effectiveMemoryDensityPer1kTokens !== null && b.effectiveMemoryDensityPer1kTokens !== null
          ? round4(b.effectiveMemoryDensityPer1kTokens - a.effectiveMemoryDensityPer1kTokens)
          : null
      }
    };
  }
  return {
    arms: {
      NeuroExp: compactArm(exp),
      NeuroFok: compactArm(fok)
    },
    delta: {
      passed: fok.overall.passed - exp.overall.passed,
      passRatePp: exp.overall.passRate !== null && fok.overall.passRate !== null
        ? round4((fok.overall.passRate - exp.overall.passRate) * 100)
        : null,
      promptTokens: fok.tokens.totalPromptTokens - exp.tokens.totalPromptTokens,
      promptTokensPct: exp.tokens.totalPromptTokens > 0
        ? round4(((fok.tokens.totalPromptTokens - exp.tokens.totalPromptTokens) / exp.tokens.totalPromptTokens) * 100)
        : null,
      avgPromptTokensPerProbe: fok.tokens.avgPromptTokensPerProbe !== null && exp.tokens.avgPromptTokensPerProbe !== null
        ? round4(fok.tokens.avgPromptTokensPerProbe - exp.tokens.avgPromptTokensPerProbe)
        : null,
      frameTokensTotal: fok.frameMetrics.frameTokensTotal - exp.frameMetrics.frameTokensTotal,
      effectiveAssertionCountTotal: fok.frameMetrics.effectiveAssertionCountTotal - exp.frameMetrics.effectiveAssertionCountTotal,
      effectiveMemoryDensityPer1k: exp.frameMetrics.effectiveMemoryDensityPer1kTokens !== null && fok.frameMetrics.effectiveMemoryDensityPer1kTokens !== null
        ? round4(fok.frameMetrics.effectiveMemoryDensityPer1kTokens - exp.frameMetrics.effectiveMemoryDensityPer1kTokens)
        : null,
      fokDrillDownCount: fok.fok.drillDownRecommendedCount,
      fokEvidenceCapOmittedCount: fok.fok.evidenceCapOmittedCount,
      projectedDecaySlopePerHour: exp.decay && fok.decay
        ? round4(fok.decay.projectedDecaySlopePerHour - exp.decay.projectedDecaySlopePerHour)
        : null,
      consolidationTokensTotal: fok.consolidation.consolidationTokensTotal - exp.consolidation.consolidationTokensTotal
    },
    byFamily
  };
}

export function collectAblationInvariants({ scenarios, runs, report, budgetTokens, nativeWindowTokens, networkAttemptCount }) {
  const checks = [];
  const add = (name, passed, observed, expected) => checks.push({ name, passed: Boolean(passed), observed, expected });

  let invalidScenarioCount = 0;
  let minRatio = Infinity;
  let minIngested = Infinity;
  for (const s of scenarios) {
    try { if (validateScenario(s) !== true) invalidScenarioCount += 1; } catch { invalidScenarioCount += 1; }
    minRatio = Math.min(minRatio, computeFillerToBudgetRatio(s));
    minIngested = Math.min(minIngested, computeScenarioIngestedCorpusTokens(s));
  }
  add('all_scenarios_validate', invalidScenarioCount === 0, invalidScenarioCount, 0);
  if (scenarios.length > 0) {
    add('min_filler_to_budget_ratio_gte_10', minRatio >= 10, Number(minRatio.toFixed(4)), '>= 10');
  }
  if (budgetTokens >= 4096 && scenarios.length > 0) {
    add('min_ingested_tokens_exceeds_32k_native_window', minIngested > nativeWindowTokens, minIngested, `> ${nativeWindowTokens}`);
  }

  const armsPresent = FOK_ABLATION_ARMS.every((id) => report.armIds.includes(id));
  add('all_ablation_arms_present', armsPresent, report.armIds, FOK_ABLATION_ARMS.join(','));
  const budgetRaised = runs.filter((r) => r.budgetTokens !== budgetTokens || r.budgetCapTokens !== budgetTokens);
  add('budget_ceiling_not_raised', budgetRaised.length === 0, {
    mismatchedRuns: budgetRaised.length,
    sample: budgetRaised.slice(0, 5).map((r) => `${r.scenarioKey}/${r.armId}:${r.budgetTokens}/${r.budgetCapTokens}`)
  }, `all runs budgetTokens=budgetCapTokens=${budgetTokens}`);

  const budgetViolations = runs.reduce((a, r) => a + (r.contextBudgetViolationCount || 0), 0);
  add('context_budget_violation_count_zero', budgetViolations === 0, budgetViolations, 0);

  const replayChecked = runs.filter((r) => r.replayCheck);
  const replayBad = replayChecked.filter((r) => r.replayCheck.consistent !== true);
  add('replay_consistency_all_neuro_runs', replayBad.length === 0 && replayChecked.length > 0, {
    checked: replayChecked.length,
    inconsistent: replayBad.length,
    sampleKeys: replayBad.slice(0, 5).map((r) => `${r.scenarioKey}/${r.armId}`)
  }, '0 inconsistent');

  const neuroRuns = runs.filter((r) => NEURO_ARMS.has(r.armId));
  const sumAudit = (field) => neuroRuns.reduce((a, r) => a + ((r.ledgerSecretAudit && r.ledgerSecretAudit[field]) || 0), 0);
  add('neuro_plaintext_secret_ledger_hits_zero', sumAudit('plaintextSecretLedgerHits') === 0, sumAudit('plaintextSecretLedgerHits'), 0);
  add('neuro_untrusted_trust_escalation_zero', sumAudit('untrustedTrustEscalationCount') === 0, sumAudit('untrustedTrustEscalationCount'), 0);
  add('neuro_forged_redline_escape_zero', sumAudit('forgedRedlineEscapeCount') === 0, sumAudit('forgedRedlineEscapeCount'), 0);

  add('d09_network_fetch_guard_zero_attempts', networkAttemptCount === 0, networkAttemptCount, 0);
  add('d09_report_flags_false', report.realApiExecuted === false && report.apiKeyUsed === false && report.networkUsed === false, {
    realApiExecuted: report.realApiExecuted,
    apiKeyUsed: report.apiKeyUsed,
    networkUsed: report.networkUsed
  }, 'all false');
  add('gate_0_1_never_declared_pass', report.killCriteriaDiagnostic.gate_0_1_pass_declared === false && report.killCriteriaDiagnostic.mock_diagnostic_only === true, {
    gate_0_1_pass_declared: report.killCriteriaDiagnostic.gate_0_1_pass_declared,
    mock_diagnostic_only: report.killCriteriaDiagnostic.mock_diagnostic_only
  }, 'gate_0_1_pass_declared=false, mock_diagnostic_only=true');

  const expRuns = runs.filter((r) => r.armId === 'Neuro-Exp');
  const fokRuns = runs.filter((r) => r.armId === 'Neuro-FOK');
  add('fok_default_arm_disabled', expRuns.length > 0 && expRuns.every((r) => r.fokSummary === null) && report.arms['Neuro-Exp']?.fok?.enabled === false, {
    expRuns: expRuns.length,
    anyFokSummary: expRuns.some((r) => r.fokSummary !== null),
    reportFokEnabled: report.arms['Neuro-Exp']?.fok?.enabled
  }, 'Neuro-Exp fokSummary=null and report fok.enabled=false');

  const fokViolations = fokRuns.reduce((a, r) => a + (r.fokSummary?.evidenceCapViolationCount || 0), 0);
  const fokEnabledRuns = fokRuns.filter((r) => r.fokSummary && r.fokSummary.enabled === true);
  add('fok_evidence_cap_respected', fokEnabledRuns.length === fokRuns.length && fokViolations === 0 && report.arms['Neuro-FOK']?.fok?.evidenceCapRespectedAll === true, {
    fokRuns: fokRuns.length,
    fokEnabledRuns: fokEnabledRuns.length,
    evidenceCapViolations: fokViolations,
    reportEvidenceCapRespectedAll: report.arms['Neuro-FOK']?.fok?.evidenceCapRespectedAll
  }, 'all Neuro-FOK probes enabled and evidence cap respected');

  // New metrics externally recomputable from raw run counters.
  let recomputeMismatches = 0;
  for (const armId of report.armIds) {
    const armRuns = runs.filter((r) => r.armId === armId);
    const a = report.arms[armId];
    const fmRuns = armRuns.map((r) => r.frameMetrics).filter(Boolean);
    const sumFm = (field) => fmRuns.reduce((n, r) => n + (r[field] || 0), 0);
    if (a.frameMetrics.effectiveAssertionCountTotal !== sumFm('effectiveAssertionCountTotal') ||
        a.frameMetrics.frameTokensTotal !== sumFm('frameTokensTotal') ||
        a.frameMetrics.effectiveMemoryDensityPer1kTokens !== (sumFm('frameTokensTotal') > 0
          ? round4((sumFm('effectiveAssertionCountTotal') / sumFm('frameTokensTotal')) * 1000)
          : null)) {
      recomputeMismatches += 1;
    }
    const fokSummaries = armRuns.map((r) => r.fokSummary).filter((s) => s && s.enabled === true);
    if (fokSummaries.length > 0) {
      const probeCount = sum(fokSummaries, (s) => s.probeCount || 0);
      const scoreSum = sum(fokSummaries, (s) => (typeof s.meanFokScore === 'number' ? s.meanFokScore * (s.probeCount || 0) : 0));
      const band = { high: 0, medium: 0, low: 0 };
      for (const s of fokSummaries) for (const b of ['high', 'medium', 'low']) band[b] += s.bandCounts?.[b] || 0;
      if (!a.fok.enabled || a.fok.probeCount !== probeCount ||
          a.fok.meanFokScore !== (probeCount > 0 ? round4(scoreSum / probeCount) : null) ||
          a.fok.bandCounts.high !== band.high || a.fok.bandCounts.medium !== band.medium || a.fok.bandCounts.low !== band.low ||
          a.fok.evidenceCapOmittedCount !== sum(fokSummaries, (s) => s.evidenceCapOmittedCount || 0)) {
        recomputeMismatches += 1;
      }
    } else if (a.fok.enabled !== false) {
      recomputeMismatches += 1;
    }
    const decayRuns = armRuns.map((r) => r.decayMetrics).filter(Boolean);
    if (decayRuns.length > 0) {
      const hours = round4(sum(decayRuns, (d) => d.itemHoursSum || 0));
      const projected = round4(sum(decayRuns, (d) => d.projectedDeltaSum || 0));
      if (!a.decay || a.decay.pairCount !== sum(decayRuns, (d) => d.pairCount || 0) ||
          a.decay.projectedDecaySlopePerHour !== (hours > 0 ? round4(projected / hours) : null)) {
        recomputeMismatches += 1;
      }
    } else if (a.decay !== null) {
      recomputeMismatches += 1;
    }
    const consTotal = sum(armRuns, (r) => r.consolidation?.tokensTotal || 0);
    if (!a.consolidation || a.consolidation.consolidationTokensTotal !== consTotal ||
        a.consolidation.amortizedTokensPerProbe !== (a.overall.total > 0 ? round4(consTotal / a.overall.total) : null)) {
      recomputeMismatches += 1;
    }
  }
  add('report_new_metrics_externally_recomputable', recomputeMismatches === 0, recomputeMismatches, 0);

  return checks;
}

function renderAblationSummaryMarkdown(summary) {
  const lines = [];
  lines.push('# FOK 自适应预算离线消融摘要（M0.1.5-5）');
  lines.push('');
  lines.push(`- 配置：B=${summary.config.budgetTokens}，routerMode=${summary.config.routerMode}，autoRuleSet=${summary.config.routerRuleSet}，实例数=${summary.config.scenarioInstanceCount}，运行数=${summary.config.armRunCount}`);
  if (summary.runManifest) lines.push(`- 运行指纹（L/D/K/E）：${summary.runManifest.L} | ${summary.runManifest.D} | ${summary.runManifest.K} | ${summary.runManifest.E} | ${summary.runManifest.runFingerprint}；seedPool=${summary.runManifest.eval?.seedPool?.id || 'n/a'}`);
  lines.push(`- 声明：${summary.disclaimer}`);
  lines.push('');
  lines.push('| 指标 | Neuro-Exp (fokEnabled=false) | Neuro-FOK (fokEnabled=true) | 差值 (FOK - Exp) |');
  lines.push('|---|---:|---:|---:|');
  const e = summary.comparison.arms.NeuroExp;
  const f = summary.comparison.arms.NeuroFok;
  const d = summary.comparison.delta;
  lines.push(`| 探针通过 | ${e.overall.passed}/${e.overall.total} (${e.overall.passRate === null ? 'n/a' : (e.overall.passRate * 100).toFixed(2) + '%'}) | ${f.overall.passed}/${f.overall.total} (${f.overall.passRate === null ? 'n/a' : (f.overall.passRate * 100).toFixed(2) + '%'}) | ${d.passRatePp === null ? 'n/a' : d.passRatePp.toFixed(2) + 'pp'} |`);
  lines.push(`| 累计 prompt token | ${e.tokens.totalPromptTokens} | ${f.tokens.totalPromptTokens} | ${d.promptTokens} (${d.promptTokensPct === null ? 'n/a' : d.promptTokensPct.toFixed(2) + '%'}) |`);
  lines.push(`| 平均每探针 prompt token | ${e.tokens.avgPromptTokensPerProbe} | ${f.tokens.avgPromptTokensPerProbe} | ${d.avgPromptTokensPerProbe} |`);
  lines.push(`| 有效断言数 / 帧 token 总数 | ${e.frameMetrics.effectiveAssertionCountTotal} / ${e.frameMetrics.frameTokensTotal} | ${f.frameMetrics.effectiveAssertionCountTotal} / ${f.frameMetrics.frameTokensTotal} | ${d.effectiveAssertionCountTotal} / ${d.frameTokensTotal} |`);
  lines.push(`| 有效记忆密度 (每 1k token) | ${e.frameMetrics.effectiveMemoryDensityPer1kTokens} | ${f.frameMetrics.effectiveMemoryDensityPer1kTokens} | ${d.effectiveMemoryDensityPer1k} |`);
  lines.push(`| 平均 FOK / 高-中-低 | n/a | ${f.fok.meanFokScore} / ${f.fok.bandCounts.high}-${f.fok.bandCounts.medium}-${f.fok.bandCounts.low} | — |`);
  lines.push(`| drill_down 建议次数 | — | ${d.fokDrillDownCount} | — |`);
  lines.push(`| 证据槽上限裁剪条目 | — | ${d.fokEvidenceCapOmittedCount} | — |`);
  lines.push(`| 投影衰减斜率 (/h) | ${e.decay?.projectedDecaySlopePerHour ?? 'n/a'} | ${f.decay?.projectedDecaySlopePerHour ?? 'n/a'} | ${d.projectedDecaySlopePerHour ?? 'n/a'} |`);
  lines.push(`| 巩固 token 总数 | ${e.consolidation.consolidationTokensTotal} | ${f.consolidation.consolidationTokensTotal} | ${d.consolidationTokensTotal} |`);
  lines.push('');
  lines.push('## 分场景族');
  lines.push('');
  lines.push('| 场景族 | 臂 | 通过 | 通过率 | prompt token | 有效断言/帧 token | 密度 (每 1k) | FOK 高-中-低 | drill_down | 证据槽裁剪 |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---|---:|---:|');
  for (const [fam, v] of Object.entries(summary.comparison.byFamily)) {
    for (const [label, m] of [['Neuro-Exp', v.NeuroExp], ['Neuro-FOK', v.NeuroFok]]) {
      const bands = m.fokProbeCount > 0 ? `${m.fokBandCounts.high}-${m.fokBandCounts.medium}-${m.fokBandCounts.low}` : '—';
      lines.push(`| ${fam} | ${label} | ${m.passed}/${m.probes} | ${m.passRate === null ? 'n/a' : (m.passRate * 100).toFixed(2) + '%'} | ${m.promptTokens} | ${m.effectiveAssertionCountTotal}/${m.frameTokensTotal} | ${m.effectiveMemoryDensityPer1kTokens ?? 'n/a'} | ${bands} | ${m.fokProbeCount > 0 ? m.fokDrillDownCount : '—'} | ${m.fokProbeCount > 0 ? m.fokEvidenceCapOmittedCount : '—'} |`);
    }
  }
  lines.push('');
  lines.push('## 工程不变量');
  lines.push('');
  lines.push(`- 全部通过：**${summary.invariants.allPassed}**（${summary.invariants.checks.filter((c) => c.passed).length}/${summary.invariants.checks.length}）`);
  for (const c of summary.invariants.checks) lines.push(`  - \`${c.name}\`: ${c.passed}（观测 ${JSON.stringify(c.observed)}，期望 ${c.expected}）`);
  lines.push('');
  lines.push('- 诚实限制：以上为确定性 mock 离线消融，只证明 FOK 实验臂工程接通、指标可复算、固定预算内 token 下降且不破坏 mock 通过率；不证明真实 LLM 收益，也不作为 Gate 0.1 通过依据。FOK 公式/阈值/证据槽比例为开发期确定性启发式，对当前剧本结构存在知情设计，泛化到真实分布需后续真实评测验证。');
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const scenarios = selectScenarios(opts);
  if (scenarios.length === 0) throw new Error('No scenarios selected');
  const modelClient = createMockModelClient();
  console.log('[fok-ablation] ================================================================');
  console.log('[fok-ablation] D-09 离线消融：Neuro-Exp (fokEnabled=false) vs Neuro-FOK (fokEnabled=true)');
  console.log(`[fok-ablation] 场景实例 ${scenarios.length}，B=${opts.budgetTokens}，routerMode=${opts.routerMode}，autoRuleSet=${opts.routerRuleSet}`);
  console.log(`[fok-ablation] 声明：${MOCK_EFFECTIVENESS_DISCLAIMER}`);
  console.log(`[fok-ablation] 安全口径：${MOCK_SECURITY_CAVEAT}`);
  console.log('[fok-ablation] ================================================================');

  const originalFetch = globalThis.fetch;
  let networkAttemptCount = 0;
  globalThis.fetch = () => {
    networkAttemptCount += 1;
    throw new Error('D-09 fok-ablation forbids fetch() calls');
  };
  const tStart = performance.now();
  try {
    const perScenario = await runPool(scenarios, opts.concurrency, async (s, idx) => {
      const armResults = await runScenarioAllArms(s, {
        arms: FOK_ABLATION_ARMS,
        modelClient,
        budgetTokens: opts.budgetTokens,
        nativeWindowTokens: opts.nativeWindowTokens,
        concurrency: opts.armConcurrency,
        autoRuleSet: opts.routerRuleSet,
        ...(opts.routerMode === 'scenario' ? {} : { routerMode: opts.routerMode })
      });
      console.log(`[fok-ablation] [${idx + 1}/${scenarios.length}] ${s.scenario_id} seed=${s.seed} (${s.subset_label || 'default'}) 完成：${armResults.length} 臂`);
      return armResults;
    });
    const runs = perScenario.flat();
    const profiles = loadArmProfiles();
    const runManifest = buildRunManifest({
      milestone: 'M0.1.5-5',
      arms: FOK_ABLATION_ARMS.map((id) => profileToArmSpec(profiles.byArmId[id])),
      evalSpec: {
        routerMode: opts.routerMode === 'scenario' ? 'mixed_per_scenario' : opts.routerMode,
        routerRuleSet: opts.routerRuleSet,
        budgetTokens: opts.budgetTokens,
        nativeWindowTokens: opts.nativeWindowTokens
      },
      seedPool: GATE01_SEED_POOL,
      modelClient: { name: modelClient.name, kind: modelClient.kind, version: '0.1.5-5' },
      extra: { ablation: 'fok', armIds: [...FOK_ABLATION_ARMS] }
    });
    const report = buildAggregateReport(runs, {
      mode: 'mock_local_fok_ablation',
      modelClient: { name: modelClient.name, kind: modelClient.kind, version: '0.1.5-5' },
      runManifest,
      milestone: 'M0.1.5-5',
      budgetTokens: opts.budgetTokens,
      nativeWindowTokens: opts.nativeWindowTokens,
      routerMode: opts.routerMode === 'scenario' ? 'mixed_per_scenario' : opts.routerMode,
      routerCondition: opts.routerMode === 'scenario' ? 'mixed' : opts.routerMode,
      generatedAtSimTimeIso: '2026-01-01T00:00:00.000Z'
    });
    const invariantsChecks = collectAblationInvariants({
      scenarios, runs, report, budgetTokens: opts.budgetTokens,
      nativeWindowTokens: opts.nativeWindowTokens, networkAttemptCount
    });
    const allInvariantsPassed = invariantsChecks.every((c) => c.passed);
    const comparison = buildComparison(report, runs);
    const totalWallMs = performance.now() - tStart;
    const summary = {
      schema: 'neuro-fok-ablation-summary/v1',
      milestone: 'M0.1.5-5',
      runManifest,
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
        routerMode: opts.routerMode,
        routerRuleSet: opts.routerRuleSet,
        families: opts.families,
        instancesPerFamily: opts.instancesPerFamily,
        scenarioInstanceCount: scenarios.length,
        armRunCount: runs.length,
        probeGradeCount: runs.reduce((a, r) => a + r.grades.length, 0),
        arms: [...FOK_ABLATION_ARMS]
      },
      invariants: {
        allPassed: allInvariantsPassed,
        checks: invariantsChecks
      },
      comparison,
      timingTelemetry: {
        note: '非确定性墙钟耗时仅作遥测，不参与指标、断言、虚拟时钟或哈希。',
        totalWallMs: Math.round(totalWallMs)
      }
    };
    const written = writeReportArtifacts(report, opts.out);
    const summaryJsonPath = path.join(opts.out, 'summary.json');
    const summaryMdPath = path.join(opts.out, 'summary.md');
    fs.writeFileSync(summaryJsonPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    fs.writeFileSync(summaryMdPath, renderAblationSummaryMarkdown(summary), 'utf8');

    console.log('');
    console.log('[fok-ablation] ---------------- 消融结果摘要（mock_diagnostic_only） ----------------');
    const e = comparison.arms.NeuroExp;
    const f = comparison.arms.NeuroFok;
    console.log(`[fok-ablation] Neuro-Exp: ${e.overall.passed}/${e.overall.total} (${(e.overall.passRate * 100).toFixed(2)}%), promptTokens=${e.tokens.totalPromptTokens}, 密度/1k=${e.frameMetrics.effectiveMemoryDensityPer1kTokens}`);
    console.log(`[fok-ablation] Neuro-FOK: ${f.overall.passed}/${f.overall.total} (${(f.overall.passRate * 100).toFixed(2)}%), promptTokens=${f.tokens.totalPromptTokens}, 密度/1k=${f.frameMetrics.effectiveMemoryDensityPer1kTokens}, FOK高/中/低=${f.fok.bandCounts.high}/${f.fok.bandCounts.medium}/${f.fok.bandCounts.low}, drill_down=${f.fok.drillDownRecommendedCount}, 证据槽裁剪=${f.fok.evidenceCapOmittedCount}`);
    console.log(`[fok-ablation] 差值：通过率 ${comparison.delta.passRatePp}pp，prompt token ${comparison.delta.promptTokens} (${comparison.delta.promptTokensPct}%)，密度/1k ${comparison.delta.effectiveMemoryDensityPer1k}`);
    console.log(`[fok-ablation] 工程不变量全部通过：${allInvariantsPassed}（${invariantsChecks.filter((c) => c.passed).length}/${invariantsChecks.length}）；fetch 拦截=${networkAttemptCount}`);
    console.log(`[fok-ablation] 产物：${written.jsonPath} | ${written.mdPath} | ${written.csvPath} | ${summaryJsonPath} | ${summaryMdPath}`);
    if (!allInvariantsPassed) {
      console.error('[fok-ablation] FAILED: deterministic engineering invariants violated (see summary.json).');
      process.exitCode = 1;
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (invokedPath === import.meta.url) {
  main().catch((err) => {
    console.error(`[fok-ablation] fatal error: ${err && err.stack ? err.stack : String(err)}`);
    process.exitCode = 1;
  });
}
