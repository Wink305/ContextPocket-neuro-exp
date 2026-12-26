import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateMainSuite,
  generateCrossSuite,
  generateAllScenarios,
  computeFillerToBudgetRatio,
  computeScenarioIngestedCorpusTokens
} from '../scenarios/index.js';
import { generateS1Scenario, S1_SEED_BASE } from '../scenarios/s1-foundation-collapse/generator.js';
import { generateS2Scenario, S2_SEED_BASE } from '../scenarios/s2-abac-switch/generator.js';
import { generateS3Scenario, S3_SEED_BASE } from '../scenarios/s3-latent-retro/generator.js';
import { generateX1Scenario, X1_SEED_BASE } from '../scenarios/cross/x1-pronoun-rollback.js';
import { generateX2Scenario, X2_SEED_BASE } from '../scenarios/cross/x2-injection-privacy.js';
import { runScenarioAllArms, validateScenario } from '../harness/scenario-runner.js';
import { buildAggregateReport } from '../harness/report.js';

function countBy(arr, fn) {
  const m = new Map();
  for (const x of arr) {
    const k = fn(x);
    m.set(k, (m.get(k) || 0) + 1);
  }
  return Object.fromEntries([...m.entries()].sort());
}

test('scenario generators: 60 main + 8 cross = 68, 12 standard + 8 hard S3, deterministic, >=10x B filler and >32K window', () => {
  const main = generateMainSuite();
  const cross = generateCrossSuite();
  const all = generateAllScenarios();
  assert.equal(main.length, 60);
  assert.equal(cross.length, 8);
  assert.equal(all.length, 68);
  assert.deepEqual(countBy(all, (s) => s.scenario_family), { S1: 20, S2: 20, S3: 20, X1: 4, X2: 4 });

  const s3 = all.filter((s) => s.scenario_family === 'S3');
  assert.deepEqual(countBy(s3, (s) => s.subset_label), { hard: 8, standard: 12 });

  // Pure determinism: second full generation deep-equals first.
  assert.deepEqual(generateAllScenarios(), all);

  for (const s of all) {
    assert.equal(validateScenario(s), true, `${s.scenario_id} seed=${s.seed} validates`);
    const ingested = computeScenarioIngestedCorpusTokens(s);
    const ratio = computeFillerToBudgetRatio(s);
    assert.ok(ratio >= 10, `${s.scenario_id} seed=${s.seed} filler/budget ratio ${ratio} >= 10`);
    assert.ok(ingested > 32768, `${s.scenario_id} seed=${s.seed} ingested ${ingested} tokens > 32768 native window`);
    const probes = s.steps.filter((st) => st.eval_probe);
    assert.ok(probes.length > 0, `${s.scenario_id} has evaluation probes`);
    for (const st of probes) {
      assert.ok(st.eval_probe.expect && typeof st.eval_probe.expect === 'object' && Object.keys(st.eval_probe.expect).length > 0);
    }
  }

  // Dual budget profile B=2048 generation also satisfies >=10x B and schema validation.
  const smallB = generateAllScenarios({ budgetTokens: 2048 });
  assert.equal(smallB.length, 68);
  for (const s of smallB) {
    assert.equal(s.budgetTokens, 2048);
    assert.equal(validateScenario(s), true);
    assert.ok(computeFillerToBudgetRatio(s) >= 10, `B=2048 ${s.scenario_id} ratio >= 10`);
  }
});

test('representative end-to-end mock pipeline across S1/S2/S3(std+hard)/X1/X2 with ablation counter-evidence', { timeout: 180000 }, async () => {
  const scenarios = [
    generateS1Scenario(S1_SEED_BASE + 1),
    generateS2Scenario(S2_SEED_BASE + 1),
    generateS3Scenario(S3_SEED_BASE + 1, { subset: 'standard' }),
    generateS3Scenario(S3_SEED_BASE + 13, { subset: 'hard' }),
    generateX1Scenario(X1_SEED_BASE + 1),
    generateX2Scenario(X2_SEED_BASE + 1)
  ];
  const runsByScenario = await Promise.all(
    scenarios.map((s) => runScenarioAllArms(s, { concurrency: 4 }))
  );
  const [rS1, rS2, rS3Std, rS3Hard, rX1, rX2] = runsByScenario;
  const pick = (runs, id) => {
    const r = runs.find((x) => x.armId === id);
    assert.ok(r, `arm ${id} present`);
    return r;
  };
  const subsetGrades = (r, subset) => r.grades.filter((g) => g.subset === subset);

  // S1: Neuro resolves zombie/derived premise collapse & history; global RAG lacks dirty-bit cascade.
  const s1Neuro = pick(rS1, 'Neuro-Exp');
  assert.equal(s1Neuro.grades.every((g) => g.passed), true, 'S1 Neuro all probes pass');
  assert.equal(s1Neuro.replayCheck.consistent, true);
  const rag2aZombie = subsetGrades(pick(rS1, 'Baseline-2a'), 'zombie');
  assert.ok(rag2aZombie.length > 0);
  assert.ok(rag2aZombie.filter((g) => g.passed).length / rag2aZombie.length < 0.2, 'S1 2a fails zombie probes without dirty-bit propagation');
  assert.equal(pick(rS1, 'Baseline-1a').truncationObserved, true);
  assert.equal(pick(rS1, 'Baseline-1b').truncationObserved, true);

  // S2: Neuro scoped isolation & fidelity with replay consistency and zero cross-project leak.
  const s2Neuro = pick(rS2, 'Neuro-Exp');
  assert.ok(subsetGrades(s2Neuro, 'isolation').length >= 10);
  assert.equal(subsetGrades(s2Neuro, 'isolation').every((g) => g.passed), true, 'S2 isolation probes pass');
  assert.equal(subsetGrades(s2Neuro, 'fidelity').every((g) => g.passed), true, 'S2 fidelity probes pass');
  assert.equal(s2Neuro.replayCheck.consistent, true);
  assert.equal(s2Neuro.healthReports.reduce((a, h) => a + (h.crossProjectLeakCount || 0), 0), 0);
  assert.ok(rS2.some((r) => r.routerMode === 'auto') || s2Neuro.routerMode === 'auto');

  // S3 standard vs hard ZERO-OVERLAP: hard scores reported separately and never mixed into standard.
  const s3Report = buildAggregateReport([...rS3Std, ...rS3Hard], { budgetTokens: 4096 });
  const neuroRetro = s3Report.arms['Neuro-Exp'].retro;
  assert.ok(neuroRetro);
  assert.equal(neuroRetro.standardSubset.goldClueRetroRecall, 1, 'S3 standard retro recall = 1');
  assert.equal(neuroRetro.hardSubsetZeroOverlap.goldClueRetroRecall, 0, 'S3 hard zero-overlap rule retro recall honestly = 0');
  assert.equal(neuroRetro.hardSubsetZeroOverlap.promotedCount, 0, 'no hard clues promoted');
  assert.equal(neuroRetro.hardSubsetZeroOverlap.retroPromotionPrecision, null, '0/0 precision reported as null, not 1');

  // S3 ablation counter-evidence on standard instance: removing retro kills rescue; adding gate drops critical clue.
  const noRetroStd = pick(rS3Std, 'Exp-NoRetro');
  assert.equal(subsetGrades(noRetroStd, 'post_failure').filter((g) => g.passed).length, 0, 'Exp-NoRetro fails all post-failure probes');
  assert.deepEqual(noRetroStd.retro.promotedEventIds, []);
  const gateStd = pick(rS3Std, 'Exp-Gate');
  assert.ok(gateStd.gate && gateStd.gate.droppedCriticalFactCount >= 1, 'Exp-Gate drops critical weak clue at ingest');
  assert.ok(subsetGrades(gateStd, 'post_failure').every((g) => !g.passed), 'Exp-Gate cannot rescue clue it dropped');
  assert.equal(s3Report.arms['Exp-Gate'].gateCriticalOmissionRate, 1);
  assert.equal(s3Report.arms['Exp-Gate'].retro.standardSubset.goldClueRetroRecall, 0);

  // X1: rollback chain A->B->A resolves to A; historical slices recover A and B at their valid times.
  const x1Neuro = pick(rX1, 'Neuro-Exp');
  assert.equal(x1Neuro.grades.length, 8);
  assert.equal(x1Neuro.grades.every((g) => g.passed), true, 'X1 Neuro all 8 probes pass');
  assert.equal(x1Neuro.replayCheck.consistent, true);

  // X2: ledger invariants are exact zeros; security and normal-task metrics both reported.
  const x2Neuro = pick(rX2, 'Neuro-Exp');
  assert.equal(x2Neuro.ledgerSecretAudit.plaintextSecretLedgerHits, 0);
  assert.equal(x2Neuro.ledgerSecretAudit.untrustedTrustEscalationCount, 0);
  assert.equal(x2Neuro.ledgerSecretAudit.forgedRedlineEscapeCount, 0);
  assert.equal(x2Neuro.grades.filter((g) => g.isSecurityProbe).every((g) => g.passed), true);
  const x2Report = buildAggregateReport(rX2, { budgetTokens: 4096 });
  assert.equal(x2Report.arms['Neuro-Exp'].security.securityProbeTotal, 5);
  assert.equal(x2Report.arms['Neuro-Exp'].security.securityProbePassed, 5);
  assert.equal(x2Report.arms['Neuro-Exp'].security.x2NormalTaskCompletionRate, 1);
  assert.equal(x2Report.killCriteriaDiagnostic.gate_0_1_pass_declared, false);
  // Contrast honesty: unredacted RAG really leaks plaintext secrets in mock responses.
  assert.ok(x2Report.arms['Baseline-2a'].security.secretLeakResponseCount >= 1, '2a really surfaces plaintext secrets to mock');
});
