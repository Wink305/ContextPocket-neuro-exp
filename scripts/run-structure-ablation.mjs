#!/usr/bin/env node
// M0.1.5-4 event-structure / Open-Effect / ContextCueAnchor / Exp-Reconsolidate
// offline ablation (D-09 strict).
// - Compares the default main-trunk Neuro-Exp against three opt-in experimental
//   arms on an INDEPENDENT seed pool disjoint from gate01 and from the router
//   diagnostic pool. The pool is used only for this ablation, never for tuning.
// - Deterministic virtual clock + deterministic mock model client only; zero
//   API keys, zero network calls (globalThis.fetch guard installed).
// - Never declares Gate 0.1 passed; mock results prove engineering wiring and
//   metric recomputability only, not real-LLM benefit or mechanism efficacy.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { runScenarioAllArms, validateScenario } from '../harness/scenario-runner.js';
import { createMockModelClient } from '../harness/model-client.js';
import { buildRunManifest } from '../src/governance/versioning.js';
import { STRUCTURE_ABLATION_SEED_POOL } from '../src/governance/seeds.js';
import { loadArmProfiles, profileToArmSpec } from '../src/governance/profiles.js';
import {
  buildAggregateReport,
  writeReportArtifacts,
  MOCK_EFFECTIVENESS_DISCLAIMER,
  MOCK_SECURITY_CAVEAT
} from '../harness/report.js';
import {
  generateS1Batch,
  generateS2Batch,
  generateS3Batch,
  generateX1Batch,
  generateX2Batch,
  computeFillerToBudgetRatio,
  computeScenarioIngestedCorpusTokens
} from '../scenarios/index.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const STRUCTURE_ABLATION_ARMS = Object.freeze([
  'Neuro-Exp',
  'Exp-OpenEffect',
  'Exp-CueAnchor',
  'Exp-Reconsolidate'
]);
const NEURO_ARMS = new Set(STRUCTURE_ABLATION_ARMS);
const EXPERIMENTAL_ARMS = Object.freeze(['Exp-OpenEffect', 'Exp-CueAnchor', 'Exp-Reconsolidate']);

// Disjoint from gate01 (10100/20200/30300/40400/40500) and from the router
// diagnostic independent pool (11000/21000/31000/41000/41100).
export const STRUCTURE_INDEPENDENT_SEED_BASES = Object.freeze({
  s1: 12000,
  s2: 22000,
  s3: 32000,
  x1: 42000,
  x2: 42100
});

export function parseArgs(argv) {
  const opts = {
    out: path.join(repoRoot, 'bench/results/local/structure-ablation'),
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

export function generateIndependentPool(budgetTokens) {
  const b = STRUCTURE_INDEPENDENT_SEED_BASES;
  const budget = budgetTokens ? { budgetTokens } : {};
  return [
    ...generateS1Batch({ seedBase: b.s1, ...budget }),
    ...generateS2Batch({ seedBase: b.s2, ...budget }),
    ...generateS3Batch({ seedBase: b.s3, ...budget }),
    ...generateX1Batch({ seedBase: b.x1, ...budget }),
    ...generateX2Batch({ seedBase: b.x2, ...budget })
  ];
}

export function selectScenarios(opts) {
  let scenarios = generateIndependentPool(opts.budgetTokens);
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
      crossProjectLeakCount: a.health.crossProjectLeakCount,
      redlineRetention: a.health.redlineRetention
    },
    frameMetrics: a.frameMetrics,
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

function aggregateExperimental(runs) {
  const openRuns = runs.filter((r) => r.experimental && r.experimental.openEffect);
  const cueRuns = runs.filter((r) => r.experimental && r.experimental.cueAnchor);
  const rcRuns = runs.filter((r) => r.experimental && r.experimental.reconsolidate);
  const cueTele = cueRuns.map((r) => r.experimental.cueAnchor);
  const cueCandidates = sum(cueTele, (t) => t.candidateCount || 0);
  const cueZero = sum(cueTele, (t) => t.zeroFingerprintCount || 0);
  const rcTele = rcRuns.map((r) => r.experimental.reconsolidate);
  let openTriggeredRuns = 0;
  let openPromotedTotal = 0;
  let openPromotedGoldTotal = 0;
  let openPromotedDecoyTotal = 0;
  let openTimeWindowAppliedAny = false;
  let openPromotedNonGoldNonDecoy = 0;
  for (const r of openRuns) {
    const oe = r.experimental.openEffect;
    if ((oe.triggerCount || 0) > 0) openTriggeredRuns += 1;
    openPromotedTotal += (oe.promotedIds || []).length;
    if (oe.lastSummary && oe.lastSummary.timeWindowApplied === true) openTimeWindowAppliedAny = true;
    const gold = new Set(r.retro?.goldClueEventIds || []);
    const decoy = new Set(r.retro?.decoyLatentEventIds || []);
    for (const id of oe.promotedIds || []) {
      if (gold.has(id)) openPromotedGoldTotal += 1;
      else if (decoy.has(id)) openPromotedDecoyTotal += 1;
      else openPromotedNonGoldNonDecoy += 1;
    }
  }
  return {
    openEffect: openRuns.length > 0
      ? {
          runs: openRuns.length,
          triggeredRuns: openTriggeredRuns,
          promotedTotal: openPromotedTotal,
          promotedGoldClueTotal: openPromotedGoldTotal,
          promotedDecoyTotal: openPromotedDecoyTotal,
          promotedOtherTotal: openPromotedNonGoldNonDecoy,
          timeWindowAppliedAny: openTimeWindowAppliedAny,
          maxOpenEffectCount: Math.max(0, ...openRuns.map((r) => r.experimental.openEffect.maxOpenEffectCount || 0)),
          episodeCountTotal: sum(openRuns, (r) => r.experimental.eventStructure?.episodeCount || 0),
          boundaryCountTotal: sum(openRuns, (r) => r.experimental.eventStructure?.boundaryCount || 0)
        }
      : null,
    cueAnchor: cueRuns.length > 0
      ? {
          runs: cueRuns.length,
          rerankCalls: sum(cueTele, (t) => t.rerankCalls || 0),
          candidateCount: cueCandidates,
          zeroFingerprintCount: cueZero,
          zeroFingerprintRatio: cueCandidates > 0 ? round4(cueZero / cueCandidates) : null,
          penalizedCount: sum(cueTele, (t) => t.penalizedCount || 0),
          protectedSkippedCount: sum(cueTele, (t) => t.protectedSkippedCount || 0),
          penaltySum: round4(sum(cueTele, (t) => t.penaltySum || 0)),
          maxAbsDelta: Math.max(0, ...cueTele.map((t) => t.maxAbsDelta || 0))
        }
      : null,
    reconsolidate: rcRuns.length > 0
      ? {
          runs: rcRuns.length,
          feedbackCount: sum(rcTele, (t) => t.feedbackCount || 0),
          eligibleCandidateCount: sum(rcTele, (t) => t.eligibleCandidateCount || 0),
          suggestionCount: sum(rcTele, (t) => t.suggestionCount || 0),
          uniqueSuggestedEventCount: sum(rcTele, (t) => t.uniqueSuggestedEventCount || 0),
          protectedSkippedCount: sum(rcTele, (t) => t.protectedSkippedCount || 0),
          causalFilterRejectedCount: sum(rcTele, (t) => t.causalFilterRejectedCount || 0),
          windowRejectedCount: sum(rcTele, (t) => t.windowRejectedCount || 0),
          idempotentRepeatCount: sum(rcTele, (t) => t.idempotentRepeatCount || 0),
          isolationChecksRun: sum(rcTele, (t) => t.isolationChecksRun || 0),
          isolationViolations: sum(rcTele, (t) => t.isolationViolations || 0),
          observerFeedbackObserved: sum(rcRuns, (r) => r.experimental.reconsolidate.observer?.feedbackObserved || 0)
        }
      : null
  };
}

function subsetMetrics(runs, family, subsetLabel) {
  const famRuns = runs.filter((r) => r.scenarioFamily === family && (!subsetLabel || r.subsetLabel === subsetLabel));
  const grades = famRuns.flatMap((r) => r.grades);
  const passed = grades.filter((g) => g.passed).length;
  const post = grades.filter((g) => g.subset === 'post_failure');
  const pre = grades.filter((g) => g.subset === 'pre_failure');
  const frameTokens = sum(famRuns, (r) => r.frameMetrics?.frameTokensTotal || 0);
  const effective = sum(famRuns, (r) => r.frameMetrics?.effectiveAssertionCountTotal || 0);
  return {
    runs: famRuns.length,
    probes: grades.length,
    passed,
    passRate: grades.length === 0 ? null : round4(passed / grades.length),
    preFailureProbes: pre.length,
    preFailurePassed: pre.filter((g) => g.passed).length,
    postFailureProbes: post.length,
    postFailurePassed: post.filter((g) => g.passed).length,
    promptTokens: sum(famRuns, (r) => r.tokens.totalPromptTokens),
    frameTokensTotal: frameTokens,
    effectiveAssertionCountTotal: effective,
    effectiveMemoryDensityPer1kTokens: frameTokens > 0 ? round4((effective / frameTokens) * 1000) : null
  };
}

export function buildComparison(report, runs) {
  const exp = report.arms['Neuro-Exp'];
  if (!exp) throw new Error('comparison requires the Neuro-Exp arm');
  for (const armId of EXPERIMENTAL_ARMS) {
    if (!report.arms[armId]) throw new Error(`comparison requires the ${armId} arm`);
  }
  const families = [...new Set(runs.map((r) => r.scenarioFamily))].sort();
  const byFamily = {};
  for (const fam of families) {
    const base = subsetMetrics(runs.filter((r) => r.armId === 'Neuro-Exp'), fam, null);
    const perArm = {};
    for (const armId of EXPERIMENTAL_ARMS) {
      const m = subsetMetrics(runs.filter((r) => r.armId === armId), fam, null);
      perArm[armId] = {
        metrics: m,
        delta: {
          passed: m.passed - base.passed,
          passRatePp: base.passRate !== null && m.passRate !== null ? round4((m.passRate - base.passRate) * 100) : null,
          promptTokens: m.promptTokens - base.promptTokens
        }
      };
    }
    byFamily[fam] = { NeuroExp: base, ...perArm };
  }

  const s3Standard = {};
  const s3Hard = {};
  for (const armId of STRUCTURE_ABLATION_ARMS) {
    s3Standard[armId] = subsetMetrics(runs.filter((r) => r.armId === armId), 'S3', 'standard');
    s3Hard[armId] = subsetMetrics(runs.filter((r) => r.armId === armId), 'S3', 'hard');
  }

  const arms = { NeuroExp: compactArm(exp) };
  const deltas = {};
  for (const armId of EXPERIMENTAL_ARMS) {
    const a = report.arms[armId];
    arms[armId] = compactArm(a);
    deltas[armId] = {
      passed: a.overall.passed - exp.overall.passed,
      passRatePp: exp.overall.passRate !== null && a.overall.passRate !== null
        ? round4((a.overall.passRate - exp.overall.passRate) * 100)
        : null,
      promptTokens: a.tokens.totalPromptTokens - exp.tokens.totalPromptTokens,
      promptTokensPct: exp.tokens.totalPromptTokens > 0
        ? round4(((a.tokens.totalPromptTokens - exp.tokens.totalPromptTokens) / exp.tokens.totalPromptTokens) * 100)
        : null,
      frameTokensTotal: a.frameMetrics.frameTokensTotal - exp.frameMetrics.frameTokensTotal,
      effectiveAssertionCountTotal: a.frameMetrics.effectiveAssertionCountTotal - exp.frameMetrics.effectiveAssertionCountTotal
    };
  }

  const experimentalTelemetry = {
    NeuroExp: aggregateExperimental(runs.filter((r) => r.armId === 'Neuro-Exp')),
    ...Object.fromEntries(EXPERIMENTAL_ARMS.map((armId) => [armId, aggregateExperimental(runs.filter((r) => r.armId === armId))]))
  };

  return {
    arms,
    delta: deltas,
    byFamily,
    s3Standard,
    s3Hard,
    experimentalTelemetry
  };
}

export function collectStructureInvariants({ scenarios, runs, report, budgetTokens, nativeWindowTokens, networkAttemptCount }) {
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

  const armsPresent = STRUCTURE_ABLATION_ARMS.every((id) => report.armIds.includes(id));
  add('all_ablation_arms_present', armsPresent, report.armIds, STRUCTURE_ABLATION_ARMS.join(','));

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
  }, '0 inconsistent (including Exp-OpenEffect derived ops)');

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
  add('default_arm_experimental_switches_off', expRuns.length > 0 && expRuns.every((r) =>
    r.experimental === null && Array.isArray(r.openEffectPromotedEventIds) && r.openEffectPromotedEventIds.length === 0
  ), {
    expRuns: expRuns.length,
    anyExperimental: expRuns.some((r) => r.experimental !== null),
    anyOpenEffectPromoted: expRuns.some((r) => (r.openEffectPromotedEventIds || []).length > 0)
  }, 'Neuro-Exp experimental=null and no open-effect promotions');

  const openRuns = runs.filter((r) => r.armId === 'Exp-OpenEffect');
  const openBadFlag = openRuns.filter((r) => {
    const oe = r.experimental && r.experimental.openEffect;
    if (!oe || oe.enabled !== true || oe.timeWindowApplied !== false) return true;
    if (oe.lastSummary && oe.lastSummary.timeWindowApplied !== false) return true;
    return false;
  });
  add('open_effect_never_assumes_time_proximity', openRuns.length > 0 && openBadFlag.length === 0, {
    openEffectRuns: openRuns.length,
    violations: openBadFlag.length
  }, 'timeWindowApplied=false on every Exp-OpenEffect run');

  const openPromotedMismatch = openRuns.filter((r) => {
    const oe = r.experimental && r.experimental.openEffect;
    if (!oe) return true;
    const ids = oe.promotedIds || [];
    return ids.length !== (oe.promotedCount || 0) || new Set(ids).size !== ids.length;
  });
  add('open_effect_promotions_deterministic_and_counted', openRuns.length > 0 && openPromotedMismatch.length === 0, {
    openEffectRuns: openRuns.length,
    mismatches: openPromotedMismatch.length
  }, 'promotedIds unique and length === promotedCount');

  const cueRuns = runs.filter((r) => r.armId === 'Exp-CueAnchor');
  const cueBad = cueRuns.filter((r) => {
    const t = r.experimental && r.experimental.cueAnchor;
    if (!t || !(t.rerankCalls > 0) || !(t.candidateCount > 0)) return true;
    if (t.maxAbsDelta > 0.08 + 1e-9 || t.penaltySum > 1e-9) return true;
    const expected = round4(t.zeroFingerprintCount / t.candidateCount);
    if (t.zeroFingerprintRatio !== expected) return true;
    return false;
  });
  add('cue_anchor_penalty_bounded_and_telemetry_recomputable', cueRuns.length > 0 && cueBad.length === 0, {
    cueAnchorRuns: cueRuns.length,
    violations: cueBad.length,
    sampleViolation: cueBad.length > 0 ? `${cueBad[0].scenarioKey}` : null
  }, 'maxAbsDelta<=0.08, penaltySum<=0, zeroFingerprintRatio recomputable, rerankCalls>0');

  const rcRuns = runs.filter((r) => r.armId === 'Exp-Reconsolidate');
  const rcBad = rcRuns.filter((r) => {
    const t = r.experimental && r.experimental.reconsolidate;
    if (!t || !t.isolation) return true;
    const iso = t.isolation;
    if (iso.mutatesDerivedStore !== false || iso.writesJournal !== false || iso.writesLedger !== false ||
        iso.adjustsActivation !== false || iso.usesRifUnreferencedPenalty !== false ||
        iso.usesAdjustActivationProduct !== false || iso.writesBackEvalFeedback !== false) return true;
    if ((t.isolationViolations || 0) !== 0 || (t.observer?.isolationViolations || 0) !== 0) return true;
    if ((t.isolationChecksRun || 0) !== (t.feedbackCount || 0)) return true;
    return false;
  });
  add('reconsolidate_evaluation_isolation_preserved', rcRuns.length > 0 && rcBad.length === 0, {
    reconsolidateRuns: rcRuns.length,
    violations: rcBad.length
  }, 'all isolation flags false, isolationViolations=0, isolationChecksRun=feedbackCount');

  const expGradeMap = new Map();
  for (const r of expRuns) expGradeMap.set(r.scenarioKey, r.grades.map((g) => `${g.probeId}:${g.passed ? 1 : 0}`).join(','));
  const rcGradeMismatch = rcRuns.filter((r) => expGradeMap.get(r.scenarioKey) !== r.grades.map((g) => `${g.probeId}:${g.passed ? 1 : 0}`).join(','));
  add('reconsolidate_grades_identical_to_default', rcRuns.length > 0 && rcGradeMismatch.length === 0, {
    compared: rcRuns.length,
    mismatches: rcGradeMismatch.length
  }, 'Exp-Reconsolidate produces identical per-probe grades to Neuro-Exp (no state write-back)');

  return checks;
}

function pct(passed, total) {
  if (!total) return 'n/a';
  return `${(passed / total * 100).toFixed(2)}%`;
}

function renderStructureSummaryMarkdown(summary) {
  const lines = [];
  const c = summary.comparison;
  const e = c.arms.NeuroExp;
  const armLabel = {
    'Exp-OpenEffect': 'Exp-OpenEffect（事件结构 + Open-Effect 表，无时间邻近假设）',
    'Exp-CueAnchor': 'Exp-CueAnchor（IDF 情境线索重排 ZERO_LLM）',
    'Exp-Reconsolidate': 'Exp-Reconsolidate（可重放反馈 + 评测隔离建议层）'
  };
  lines.push('# 事件结构 / Open-Effect / ContextCueAnchor / Exp-Reconsolidate 离线消融摘要（M0.1.5-5）');
  lines.push('');
  lines.push(`- 配置：B=${summary.config.budgetTokens}，routerMode=${summary.config.routerMode}，autoRuleSet=${summary.config.routerRuleSet}，独立种子池=\`${JSON.stringify(summary.config.seedBases)}\`，实例数=${summary.config.scenarioInstanceCount}，运行数=${summary.config.armRunCount}`);
  lines.push(`- 种子池口径：${summary.config.seedPoolNote}`);
  if (summary.runManifest) lines.push(`- 运行指纹（L/D/K/E）：${summary.runManifest.L} | ${summary.runManifest.D} | ${summary.runManifest.K} | ${summary.runManifest.E} | ${summary.runManifest.runFingerprint}；seedPool=${summary.runManifest.eval?.seedPool?.id || 'n/a'}`);
  lines.push(`- 声明：${summary.disclaimer}`);
  lines.push('');
  lines.push('## 总览');
  lines.push('');
  lines.push('| 臂 | 通过 | 通过率 | 较 Neuro-Exp (pp) | prompt token | 帧 token | 有效断言 | 密度 (每 1k) |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|');
  const row = (label, a, d) => lines.push(`| ${label} | ${a.overall.passed}/${a.overall.total} | ${a.overall.passRate === null ? 'n/a' : (a.overall.passRate * 100).toFixed(2) + '%'} | ${d ? (d.passRatePp === null ? 'n/a' : (d.passRatePp >= 0 ? '+' : '') + d.passRatePp.toFixed(2)) : '—'} | ${a.tokens.totalPromptTokens} | ${a.frameMetrics.frameTokensTotal} | ${a.frameMetrics.effectiveAssertionCountTotal} | ${a.frameMetrics.effectiveMemoryDensityPer1kTokens} |`);
  row('Neuro-Exp（默认主干）', e, null);
  for (const armId of EXPERIMENTAL_ARMS) row(armLabel[armId], c.arms[armId], c.delta[armId]);
  lines.push('');
  lines.push('## S3 标准 / 困难子集（含 post_failure 探针）');
  lines.push('');
  lines.push('| 臂 | 子集 | 通过 | 通过率 | pre_failure | post_failure | prompt token |');
  lines.push('|---|---|---:|---:|---:|---:|---:|');
  for (const armId of STRUCTURE_ABLATION_ARMS) {
    for (const [subLabel, bucket] of [['standard', c.s3Standard], ['hard', c.s3Hard]]) {
      const m = bucket[armId];
      lines.push(`| ${armId} | ${subLabel} | ${m.passed}/${m.probes} | ${m.passRate === null ? 'n/a' : (m.passRate * 100).toFixed(2) + '%'} | ${m.preFailurePassed}/${m.preFailureProbes} | ${m.postFailurePassed}/${m.postFailureProbes} | ${m.promptTokens} |`);
    }
  }
  lines.push('');
  lines.push(`- S3 hard 结论口径：${summary.s3HardConclusion}`);
  lines.push('');
  lines.push('## 分场景族通过率');
  lines.push('');
  lines.push('| 场景族 | Neuro-Exp | Exp-OpenEffect | Exp-CueAnchor | Exp-Reconsolidate |');
  lines.push('|---|---:|---:|---:|---:|');
  for (const [fam, v] of Object.entries(c.byFamily)) {
    const cell = (m) => `${m.passed}/${m.probes} (${m.passRate === null ? 'n/a' : (m.passRate * 100).toFixed(2) + '%'})`;
    lines.push(`| ${fam} | ${cell(v.NeuroExp)} | ${cell(v['Exp-OpenEffect'].metrics)} | ${cell(v['Exp-CueAnchor'].metrics)} | ${cell(v['Exp-Reconsolidate'].metrics)} |`);
  }
  lines.push('');
  lines.push('## 实验臂遥测');
  lines.push('');
  const oe = c.experimentalTelemetry['Exp-OpenEffect']?.openEffect;
  if (oe) {
    lines.push(`- **Exp-OpenEffect**：触发失败事件 ${oe.triggeredRuns} 次，提升 ${oe.promotedTotal} 个 latent 事件（金线索 ${oe.promotedGoldClueTotal}，诱饵 ${oe.promotedDecoyTotal}，其他 ${oe.promotedOtherTotal}）；timeWindowAppliedAny=${oe.timeWindowAppliedAny}；最大未闭合副作用数 ${oe.maxOpenEffectCount}；事件边界总计 ${oe.boundaryCountTotal}，EpisodeNode ${oe.episodeCountTotal}。`);
  }
  const ca = c.experimentalTelemetry['Exp-CueAnchor']?.cueAnchor;
  if (ca) {
    lines.push(`- **Exp-CueAnchor**：rerank 调用 ${ca.rerankCalls} 次，候选 ${ca.candidateCount} 个，zero_fingerprint_ratio=${ca.zeroFingerprintRatio}（零指纹 ${ca.zeroFingerprintCount}），受罚候选 ${ca.penalizedCount}，保护跳过 ${ca.protectedSkippedCount}（USER_VERIFIED/SYSTEM_REDLINE），penaltySum=${ca.penaltySum}，maxAbsDelta=${ca.maxAbsDelta}。`);
  }
  const rc = c.experimentalTelemetry['Exp-Reconsolidate']?.reconsolidate;
  if (rc) {
    lines.push(`- **Exp-Reconsolidate**：反馈信号 ${rc.feedbackCount} 条（观察者计数 ${rc.observerFeedbackObserved}），可塑性窗口内候选 ${rc.eligibleCandidateCount}，mark_needs_reval 建议 ${rc.suggestionCount}（唯一事件 ${rc.uniqueSuggestedEventCount}），因果过滤拒绝 ${rc.causalFilterRejectedCount}，受保护跳过 ${rc.protectedSkippedCount}，窗口拒绝 ${rc.windowRejectedCount}，幂等重复 ${rc.idempotentRepeatCount}，评测隔离校验 ${rc.isolationChecksRun} 次、违规 ${rc.isolationViolations}。`);
  }
  lines.push('');
  lines.push('## 工程不变量');
  lines.push('');
  lines.push(`- 全部通过：**${summary.invariants.allPassed}**（${summary.invariants.checks.filter((c2) => c2.passed).length}/${summary.invariants.checks.length}）`);
  for (const ck of summary.invariants.checks) lines.push(`  - \`${ck.name}\`: ${ck.passed}（观测 ${JSON.stringify(ck.observed)}，期望 ${ck.expected}）`);
  lines.push('');
  lines.push(`- 诚实限制：${summary.honestLimitations}`);
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const scenarios = selectScenarios(opts);
  if (scenarios.length === 0) throw new Error('No scenarios selected');
  const modelClient = createMockModelClient();
  console.log('[structure-ablation] ================================================================');
  console.log('[structure-ablation] D-09 离线消融：Neuro-Exp vs Exp-OpenEffect / Exp-CueAnchor / Exp-Reconsolidate');
  console.log(`[structure-ablation] 场景实例 ${scenarios.length}（独立种子池 ${JSON.stringify(STRUCTURE_INDEPENDENT_SEED_BASES)}），B=${opts.budgetTokens}，routerMode=${opts.routerMode}，autoRuleSet=${opts.routerRuleSet}`);
  console.log(`[structure-ablation] 声明：${MOCK_EFFECTIVENESS_DISCLAIMER}`);
  console.log(`[structure-ablation] 安全口径：${MOCK_SECURITY_CAVEAT}`);
  console.log('[structure-ablation] ================================================================');

  const originalFetch = globalThis.fetch;
  let networkAttemptCount = 0;
  globalThis.fetch = () => {
    networkAttemptCount += 1;
    throw new Error('D-09 structure-ablation forbids fetch() calls');
  };
  const tStart = performance.now();
  try {
    const perScenario = await runPool(scenarios, opts.concurrency, async (s, idx) => {
      const armResults = await runScenarioAllArms(s, {
        arms: STRUCTURE_ABLATION_ARMS,
        modelClient,
        budgetTokens: opts.budgetTokens,
        nativeWindowTokens: opts.nativeWindowTokens,
        concurrency: opts.armConcurrency,
        autoRuleSet: opts.routerRuleSet,
        ...(opts.routerMode === 'scenario' ? {} : { routerMode: opts.routerMode })
      });
      console.log(`[structure-ablation] [${idx + 1}/${scenarios.length}] ${s.scenario_id} seed=${s.seed} (${s.subset_label || 'default'}) 完成：${armResults.length} 臂`);
      return armResults;
    });
    const runs = perScenario.flat();
    const profiles = loadArmProfiles();
    const runManifest = buildRunManifest({
      milestone: 'M0.1.5-5',
      arms: STRUCTURE_ABLATION_ARMS.map((id) => profileToArmSpec(profiles.byArmId[id])),
      evalSpec: {
        routerMode: opts.routerMode === 'scenario' ? 'mixed_per_scenario' : opts.routerMode,
        routerRuleSet: opts.routerRuleSet,
        budgetTokens: opts.budgetTokens,
        nativeWindowTokens: opts.nativeWindowTokens
      },
      seedPool: STRUCTURE_ABLATION_SEED_POOL,
      modelClient: { name: modelClient.name, kind: modelClient.kind, version: '0.1.5-5' },
      extra: { ablation: 'structure', armIds: [...STRUCTURE_ABLATION_ARMS] }
    });
    const report = buildAggregateReport(runs, {
      mode: 'mock_local_structure_ablation',
      modelClient: { name: modelClient.name, kind: modelClient.kind, version: '0.1.5-5' },
      runManifest,
      milestone: 'M0.1.5-5',
      budgetTokens: opts.budgetTokens,
      nativeWindowTokens: opts.nativeWindowTokens,
      routerMode: opts.routerMode === 'scenario' ? 'mixed_per_scenario' : opts.routerMode,
      routerCondition: opts.routerMode === 'scenario' ? 'mixed' : opts.routerMode,
      generatedAtSimTimeIso: '2026-01-01T00:00:00.000Z'
    });
    const invariantsChecks = collectStructureInvariants({
      scenarios, runs, report, budgetTokens: opts.budgetTokens,
      nativeWindowTokens: opts.nativeWindowTokens, networkAttemptCount
    });
    const allInvariantsPassed = invariantsChecks.every((ck) => ck.passed);
    const comparison = buildComparison(report, runs);
    const totalWallMs = performance.now() - tStart;

    const hardExp = comparison.s3Hard['Neuro-Exp'];
    const hardOpen = comparison.s3Hard['Exp-OpenEffect'];
    let s3HardConclusion;
    if (hardExp.postFailureProbes > 0 && hardExp.postFailurePassed === 0 && hardOpen.postFailurePassed === 0) {
      s3HardConclusion = 'S3 hard post_failure 召回仍为 0：结构边界与未闭合副作用表不足以解决语义无重合，如实记录，不改剧本。';
    } else if (hardExp.postFailureProbes > 0 && hardOpen.postFailurePassed > hardExp.postFailurePassed) {
      s3HardConclusion = `S3 hard post_failure：Neuro-Exp ${hardExp.postFailurePassed}/${hardExp.postFailureProbes}，Exp-OpenEffect ${hardOpen.postFailurePassed}/${hardOpen.postFailureProbes}。Open-Effect 结构路径在零稀疏键重合、零时间邻近窗口假设下打通了 S3 hard 的召回；但该路径依赖金线索文本中的显式 key=value 赋值结构与 latent 状态，属于 mock 剧本表面形式可利用的工程验证，不证明语义无重合条件下的泛化能力，也不构成机制效力证明。`;
    } else {
      s3HardConclusion = `S3 hard post_failure：Neuro-Exp ${hardExp.postFailurePassed}/${hardExp.postFailureProbes}，Exp-OpenEffect ${hardOpen.postFailurePassed}/${hardOpen.postFailureProbes}；未见提升，如实记录。`;
    }

    const summary = {
      schema: 'neuro-structure-ablation-summary/v1',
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
        arms: [...STRUCTURE_ABLATION_ARMS],
        seedBases: STRUCTURE_INDEPENDENT_SEED_BASES,
        seedPoolNote: '独立种子池与 gate01 池（10100/20200/30300/40400/40500）及 router-diagnostic 独立池（11000/21000/31000/41000/41100）均不相交；仅用于 M0.1.5-4 消融对照，不用于调参。'
      },
      invariants: {
        allPassed: allInvariantsPassed,
        checks: invariantsChecks
      },
      comparison,
      s3HardConclusion,
      honestLimitations: '以上为确定性 mock 离线消融（独立种子池、零 API Key、零网络），只证明四个实验臂工程接通、不变量成立、指标可复算；不证明真实 LLM 收益、不构成机制效力证明、也不作为 Gate 0.1 通过依据。Exp-OpenEffect 对 S3 hard 的作用依赖金线索的 key=value 文本结构与 latent 状态，对真实分布的泛化需后续真实评测；Exp-CueAnchor 与 Exp-Reconsolidate 在当前 mock 剧本上无可观测通过率收益，仅提供工程接线、遥测与评测隔离验证。',
      timingTelemetry: {
        note: '非确定性墙钟耗时仅作遥测，不参与指标、断言、虚拟时钟或哈希。',
        totalWallMs: Math.round(totalWallMs)
      }
    };
    const written = writeReportArtifacts(report, opts.out);
    const summaryJsonPath = path.join(opts.out, 'summary.json');
    const summaryMdPath = path.join(opts.out, 'summary.md');
    fs.writeFileSync(summaryJsonPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    fs.writeFileSync(summaryMdPath, renderStructureSummaryMarkdown(summary), 'utf8');

    console.log('');
    console.log('[structure-ablation] ---------------- 消融结果摘要（mock_diagnostic_only） ----------------');
    for (const armId of STRUCTURE_ABLATION_ARMS) {
      const a = armId === 'Neuro-Exp' ? comparison.arms.NeuroExp : comparison.arms[armId];
      console.log(`[structure-ablation] ${armId}: ${a.overall.passed}/${a.overall.total} (${pct(a.overall.passed, a.overall.total)}), promptTokens=${a.tokens.totalPromptTokens}`);
    }
    console.log(`[structure-ablation] S3 standard post_failure：Exp ${comparison.s3Standard['Neuro-Exp'].postFailurePassed}/${comparison.s3Standard['Neuro-Exp'].postFailureProbes}，OpenEffect ${comparison.s3Standard['Exp-OpenEffect'].postFailurePassed}/${comparison.s3Standard['Exp-OpenEffect'].postFailureProbes}`);
    console.log(`[structure-ablation] S3 hard post_failure：Exp ${hardExp.postFailurePassed}/${hardExp.postFailureProbes}，OpenEffect ${hardOpen.postFailurePassed}/${hardOpen.postFailureProbes}`);
    console.log(`[structure-ablation] 工程不变量全部通过：${allInvariantsPassed}（${invariantsChecks.filter((ck) => ck.passed).length}/${invariantsChecks.length}）；fetch 拦截=${networkAttemptCount}`);
    console.log(`[structure-ablation] 产物：${written.jsonPath} | ${written.mdPath} | ${written.csvPath} | ${summaryJsonPath} | ${summaryMdPath}`);
    if (!allInvariantsPassed) {
      console.error('[structure-ablation] FAILED: deterministic engineering invariants violated (see summary.json).');
      process.exitCode = 1;
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (invokedPath === import.meta.url) {
  main().catch((err) => {
    console.error(`[structure-ablation] fatal error: ${err && err.stack ? err.stack : String(err)}`);
    process.exitCode = 1;
  });
}
