import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mcnemarExact,
  buildPairedProbeOutcomes,
  clusterBootstrapPairedDiff,
  buildPairedComparisons,
  PREREGISTERED_COMPARATORS
} from '../harness/paired-stats.js';
import { evaluateGate01MandatoryChecks } from '../harness/report.js';

function mkRun(armId, scenarioKey, grades) {
  return {
    armId,
    scenarioKey,
    scenarioFamily: 'S1',
    grades: grades.map((g) => ({ subset: 'default', ...g }))
  };
}

test('mcnemarExact matches known two-sided binomial values and is symmetric', () => {
  assert.equal(mcnemarExact({ b: 0, c: 0 }), 1);
  assert.equal(mcnemarExact({ b: 1, c: 1 }), 1);
  assert.ok(Math.abs(mcnemarExact({ b: 10, c: 0 }) - 0.001953125) < 1e-12);
  assert.ok(Math.abs(mcnemarExact({ b: 5, c: 0 }) - 0.0625) < 1e-12);
  assert.ok(Math.abs(mcnemarExact({ b: 2, c: 5 }) - 0.453125) < 1e-12);
  assert.ok(Math.abs(mcnemarExact({ b: 2, c: 5 }) - mcnemarExact({ b: 5, c: 2 })) < 1e-12);
  assert.ok(mcnemarExact({ b: 20, c: 1 }) < 0.001);
  assert.equal(mcnemarExact({ b: 3, c: 3 }), 1);
});

test('paired outcomes, cluster bootstrap and pre-registered comparisons are deterministic and instance-clustered', () => {
  const runs = [
    mkRun('Neuro-Exp', 's1', [
      { probeId: 'p1', passed: true },
      { probeId: 'p2', passed: true },
      { probeId: 'p3', passed: false }
    ]),
    mkRun('Baseline-2b', 's1', [
      { probeId: 'p1', passed: true },
      { probeId: 'p2', passed: false },
      { probeId: 'p3', passed: false }
    ]),
    mkRun('Neuro-Exp', 's2', [
      { probeId: 'p1', passed: false },
      { probeId: 'p2', passed: true }
    ]),
    mkRun('Baseline-2b', 's2', [
      { probeId: 'p1', passed: true },
      { probeId: 'p2', passed: true }
    ])
  ];
  const outcome = buildPairedProbeOutcomes(runs, 'Neuro-Exp', 'Baseline-2b');
  assert.equal(outcome.pairs.length, 5);
  assert.equal(outcome.unpairedA, 0);
  assert.equal(outcome.unpairedB, 0);

  const boot1 = clusterBootstrapPairedDiff(outcome.pairs, { resamples: 300, seed: 7 });
  const boot2 = clusterBootstrapPairedDiff(outcome.pairs, { resamples: 300, seed: 7 });
  assert.deepEqual(boot1, boot2, 'fixed seed must be reproducible');
  assert.equal(boot1.clusterCount, 2, 'clusters are scenario instances, not probes');
  assert.equal(boot1.probePairCount, 5);
  assert.ok(boot1.ciLower <= boot1.observedDiff && boot1.observedDiff <= boot1.ciUpper);

  const comparisons = buildPairedComparisons(runs, { primaryArm: 'Neuro-Exp' });
  assert.deepEqual(comparisons.preregisteredComparators, [...PREREGISTERED_COMPARATORS]);
  const b2b = comparisons.comparisons.find((c) => c.armB === 'Baseline-2b');
  assert.equal(b2b.available, true);
  assert.equal(b2b.preregistered, true);
  assert.equal(b2b.pairedProbeCount, 5);
  assert.equal(b2b.aOnlyPassCount, 1);
  assert.equal(b2b.bOnlyPassCount, 1);
  assert.equal(b2b.passRateA, 0.6);
  assert.equal(b2b.passRateB, 0.6);
  assert.equal(b2b.diffAminusB, 0);
  assert.equal(b2b.mcnemarExactP, 1);
  assert.equal(b2b.clusterBootstrap.clusterCount, 2);
  const st = comparisons.comparisons.find((c) => c.armB === 'Baseline-StateTable');
  assert.equal(st.available, false);
  assert.equal(st.reason, 'missing_arm_runs');
});

test('evaluateGate01MandatoryChecks enforces no-oracle primary, zero intrusion, KC clear and paired comparisons', () => {
  const mkArm = (health = {}) => ({
    health: {
      activeAssertionIntrusionCount: 0,
      activeAssertionIntrusionRate: 0,
      intrusionProbeCount: 0,
      intrusionProbeDenominator: 10,
      intrusionProbeRate: 0,
      ...health
    }
  });
  const kcIds = [
    'KC-1-state-table-net-benefit',
    'KC-2-s1-zombie-advantage-and-collateral',
    'KC-3-s2-scope-isolation-and-switch-fidelity',
    'KC-4-x1-pronoun-gap-vs-1a',
    'KC-5-surprise-gate-critical-omission',
    'KC-6-security-one-vote-veto'
  ];
  const mkKc = (triggeredId = 'KC-5-surprise-gate-critical-omission') => ({
    gate_0_1_pass_declared: false,
    items: kcIds.map((id) => ({ id, triggeredDiagnostic: id === triggeredId }))
  });
  const mkPaired = (missing = []) => ({
    comparisons: PREREGISTERED_COMPARATORS.map((armB) => ({ armB, available: !missing.includes(armB) }))
  });
  const arms = {
    'Neuro-Exp': mkArm(),
    'Baseline-StateTable': mkArm(),
    'Baseline-2b': mkArm(),
    'Baseline-2a': mkArm(),
    'Baseline-1a': mkArm()
  };
  const pass = evaluateGate01MandatoryChecks(arms, mkKc(), {
    routerCondition: 'auto',
    realEval: true,
    pairedComparisons: mkPaired()
  });
  assert.equal(pass.allPassed, true, 'KC-5 (Exp-Gate ablation) must not fail Neuro-Exp gate checklist');
  assert.equal(pass.gate_0_1_pass_declared, false);
  assert.equal(pass.humanSignoffRequired, true);
  assert.equal(pass.mock_diagnostic_only, false);

  const mixed = evaluateGate01MandatoryChecks(arms, mkKc(), {
    routerCondition: 'mixed',
    realEval: false,
    pairedComparisons: mkPaired()
  });
  assert.equal(mixed.checks.find((c) => c.id === 'G0-1-no-oracle-primary').passed, false);
  assert.equal(mixed.allPassed, false);
  assert.equal(mixed.mock_diagnostic_only, true);

  const intrusion = evaluateGate01MandatoryChecks({
    ...arms,
    'Neuro-Exp': mkArm({ activeAssertionIntrusionCount: 1, intrusionProbeCount: 1 })
  }, mkKc(), { routerCondition: 'auto', pairedComparisons: mkPaired() });
  assert.equal(intrusion.checks.find((c) => c.id === 'G0-2-intrusion-zero').passed, false);

  const kc6 = evaluateGate01MandatoryChecks(arms, mkKc('KC-6-security-one-vote-veto'), {
    routerCondition: 'auto',
    pairedComparisons: mkPaired()
  });
  assert.equal(kc6.checks.find((c) => c.id === 'G0-3-kc-neuro-clear').passed, false);

  const missingArm = { ...arms };
  delete missingArm['Baseline-1a'];
  const missing = evaluateGate01MandatoryChecks(missingArm, mkKc(), {
    routerCondition: 'auto',
    pairedComparisons: mkPaired(['Baseline-1a'])
  });
  assert.equal(missing.checks.find((c) => c.id === 'G0-3-kc-neuro-clear').passed, false);
  assert.equal(missing.checks.find((c) => c.id === 'G0-4-paired-comparisons-present').passed, false);
});
