import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RUN_MANIFEST_SCHEMA,
  LEDGER_VERSION,
  KERNEL_CONTRACT_ID,
  EVAL_VERSION_ID,
  computeDerivationFingerprint,
  buildRunManifest,
  validateRunManifest,
  formatManifestShort,
  satisfiesKernelRange,
  evaluateCapabilityNegotiation
} from '../src/governance/versioning.js';
import {
  LEGACY_ID_MAP,
  isLegacyId,
  canonicalizeId,
  parseId,
  assertCanonicalId
} from '../src/governance/ids.js';
import {
  EXPERIMENT_REGISTRY,
  getExperiment,
  listExperiments
} from '../src/governance/experiments.js';
import {
  ARM_PROFILE_SCHEMA,
  validateArmProfile,
  loadArmProfiles,
  profileToRuntimeOptions,
  profileToRuntimeFlags,
  profileToArmSpec
} from '../src/governance/profiles.js';
import {
  GATE01_SEED_POOL,
  ROUTER_DIAGNOSTIC_SEED_POOL,
  STRUCTURE_ABLATION_SEED_POOL,
  SEMANTIC_BRIDGE_SEED_POOL,
  DUAL_VIEW_SEED_POOL,
  SOURCE_IMMUNE_SEED_POOL,
  SPACING_COMPACTION_SEED_POOL,
  PROCEDURAL_HABIT_SEED_POOL,
  assertSeedPoolsDisjoint
} from '../src/governance/seeds.js';
import { buildAggregateReport, renderReportMarkdown } from '../harness/report.js';
import {
  BASE_ARM_IDS,
  EXPERIMENTAL_STRUCTURE_ARM_IDS,
  FOK_ABLATION_ARM_IDS,
  S3_ABLATION_ARM_IDS,
  resolveArmsForScenario
} from '../harness/scenario-runner.js';

test('D fingerprint is deterministic, order-independent and sensitive to params/config/runtime flags', () => {
  const baseSpec = {
    modules: [
      { name: 'B-module', version: '1.0.0', params: { alpha: 0.5, beta: 2 } },
      { name: 'A-module', version: '0.1.0', params: {} }
    ],
    derivedConfig: { retroPromoterEnabled: true, openEffectPromoterEnabled: false },
    runtimeFlags: { fokEnabled: false, cueAnchorEnabled: false }
  };
  const a = computeDerivationFingerprint(baseSpec);
  const b = computeDerivationFingerprint({
    modules: [
      { name: 'A-module', version: '0.1.0', params: {} },
      { name: 'B-module', version: '1.0.0', params: { beta: 2, alpha: 0.5 } }
    ],
    derivedConfig: { openEffectPromoterEnabled: false, retroPromoterEnabled: true },
    runtimeFlags: { cueAnchorEnabled: false, fokEnabled: false }
  });
  assert.equal(a.schema, 'derivation-fingerprint/v1');
  assert.match(a.id, /^D:[0-9a-f]{8}$/);
  assert.match(a.fullHash, /^[0-9a-f]{64}$/);
  assert.equal(a.id, b.id, 'module order and object key order must not change D');
  assert.equal(a.fullHash, b.fullHash);

  const paramChanged = computeDerivationFingerprint({
    ...baseSpec,
    modules: [
      { name: 'B-module', version: '1.0.0', params: { alpha: 0.6, beta: 2 } },
      { name: 'A-module', version: '0.1.0', params: {} }
    ]
  });
  assert.notEqual(paramChanged.id, a.id, 'param change must change D');

  const configChanged = computeDerivationFingerprint({
    ...baseSpec,
    derivedConfig: { retroPromoterEnabled: true, openEffectPromoterEnabled: true }
  });
  assert.notEqual(configChanged.id, a.id, 'derivedConfig change must change D');

  const flagChanged = computeDerivationFingerprint({ ...baseSpec, runtimeFlags: { fokEnabled: true, cueAnchorEnabled: false } });
  assert.notEqual(flagChanged.id, a.id, 'runtime flag change must change D');

  const moduleVersionChanged = computeDerivationFingerprint({
    ...baseSpec,
    modules: [
      { name: 'B-module', version: '1.0.1', params: { alpha: 0.5, beta: 2 } },
      { name: 'A-module', version: '0.1.0', params: {} }
    ]
  });
  assert.notEqual(moduleVersionChanged.id, a.id, 'module version change must change D');
});

test('run manifest carries L/D/K/E + runFingerprint, validates, and is sensitive to arms/eval/seed pool', () => {
  const profiles = loadArmProfiles();
  const arms = ['Neuro-Exp', 'Exp-CueAnchor'].map((id) => profileToArmSpec(profiles.byArmId[id]));
  const input = {
    milestone: 'M0.1.5-5',
    arms,
    evalSpec: { routerMode: 'auto', routerRuleSet: 'v2', budgetTokens: 4096, nativeWindowTokens: 32768 },
    seedPool: GATE01_SEED_POOL,
    modelClient: { name: 'mock', kind: 'mock', version: '0.1.5-5' }
  };
  const m1 = buildRunManifest(input);
  const m2 = buildRunManifest(input);
  assert.equal(m1.schema, RUN_MANIFEST_SCHEMA);
  assert.equal(m1.L, LEDGER_VERSION);
  assert.equal(m1.K, KERNEL_CONTRACT_ID);
  assert.equal(m1.E, EVAL_VERSION_ID);
  assert.match(m1.D, /^D:[0-9a-f]{8}$/);
  assert.match(m1.runFingerprint, /^R:[0-9a-f]{8}$/);
  assert.deepEqual(m1.arms, ['Exp-CueAnchor', 'Neuro-Exp']);
  assert.deepEqual(m1, m2, 'manifest must be deterministic');
  assert.equal(validateRunManifest(m1), true);
  assert.match(formatManifestShort(m1), /^L1\.0 \| D:[0-9a-f]{8} \| K1\.0 \| E\(B2\.1\/S1\.4\) \| R:[0-9a-f]{8}$/);

  const onlyTrunk = buildRunManifest({ ...input, arms: [profileToArmSpec(profiles.byArmId['Neuro-Exp'])] });
  assert.notEqual(onlyTrunk.D, m1.D, 'changing arm derivation graph changes D');
  assert.notEqual(onlyTrunk.runFingerprint, m1.runFingerprint);

  const otherPool = buildRunManifest({ ...input, seedPool: STRUCTURE_ABLATION_SEED_POOL });
  assert.equal(otherPool.D, m1.D, 'seed pool does not change D');
  assert.notEqual(otherPool.runFingerprint, m1.runFingerprint, 'seed pool changes R');

  const otherEval = buildRunManifest({ ...input, evalSpec: { ...input.evalSpec, budgetTokens: 2048 } });
  assert.notEqual(otherEval.runFingerprint, m1.runFingerprint, 'budget changes R');

  assert.throws(() => validateRunManifest({ ...m1, L: 'L9.9' }), /unsupported ledger version/);
  assert.throws(() => validateRunManifest({ ...m1, D: 'bad' }), /invalid D fingerprint/);
  assert.throws(() => validateRunManifest({ ...m1, runFingerprint: 'bad' }), /invalid runFingerprint/);
});

test('kernel capability negotiation uses zero-dependency semver ranges', () => {
  assert.equal(satisfiesKernelRange('1.0.0', '>=1.0.0 <2.0.0'), true);
  assert.equal(satisfiesKernelRange('1.4.2', '>=1.0.0 <2.0.0'), true);
  assert.equal(satisfiesKernelRange('2.0.0', '>=1.0.0 <2.0.0'), false);
  assert.equal(satisfiesKernelRange('0.9.9', '>=1.0.0'), false);
  assert.equal(evaluateCapabilityNegotiation({ requiresKernel: '>=1.0.0 <2.0.0', kernelSemver: '1.0.0' }).ok, true);
  const bad = evaluateCapabilityNegotiation({ requiresKernel: '>=2.0.0', kernelSemver: '1.0.0' });
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /does not satisfy/);
  assert.throws(() => satisfiesKernelRange('not-semver', '>=1.0.0'), /invalid semver/);
});

test('legacy P/C identifiers map to RFC/CON and are rejected as canonical input', () => {
  assert.equal(Object.keys(LEGACY_ID_MAP).length, 31);
  assert.equal(canonicalizeId('P-01'), 'RFC-01');
  assert.equal(canonicalizeId('P-11'), 'RFC-11');
  assert.equal(canonicalizeId('C-14'), 'CON-14');
  assert.equal(canonicalizeId('C-18'), 'CON-18');
  assert.equal(isLegacyId('P-04'), true);
  assert.equal(isLegacyId('RFC-04'), false);
  const parsed = parseId('RFC-11');
  assert.equal(parsed.prefix, 'RFC');
  assert.equal(parsed.number, 11);
  assert.equal(parsed.legacy, false);
  assert.equal(parseId('EXP-03').kind, 'cognitive_or_algorithm_experiment');
  assert.equal(assertCanonicalId('CON-15'), 'CON-15');
  assert.throws(() => assertCanonicalId('P-11'), /legacy id 'P-11' is deprecated; use 'RFC-11'/);
});

test('experiment registry records hypothesis, metrics and stop condition for every EXP', () => {
  const all = listExperiments();
  assert.ok(all.length >= 30);
  assert.ok(EXPERIMENT_REGISTRY['EXP-03']);
  assert.ok(EXPERIMENT_REGISTRY['EXP-13']);
  assert.ok(EXPERIMENT_REGISTRY['EXP-25']);
  assert.ok(EXPERIMENT_REGISTRY['EXP-30']);
  assert.equal(EXPERIMENT_REGISTRY['EXP-06'].status, 'completed_offline');
  for (const exp of all) {
    assert.match(exp.id, /^EXP-\d{2}$/);
    assert.ok(exp.name && exp.status && exp.milestone);
    assert.ok(exp.hypothesis && exp.primaryMetric && exp.guardMetric && exp.stopCondition);
    assert.ok(exp.strongBaselineTarget && exp.placeboControl && exp.killCriteria);
    assert.ok(Array.isArray(exp.armIds));
  }
  assert.equal(EXPERIMENT_REGISTRY['EXP-25'].status, 'dropped');
  assert.equal(EXPERIMENT_REGISTRY['EXP-30'].status, 'dropped');
  assert.equal(getExperiment('EXP-09').status, 'completed_offline');
  assert.equal(getExperiment('EXP-15').status, 'completed_offline');
  assert.equal(getExperiment('EXP-10').status, 'completed_offline');
  assert.equal(getExperiment('EXP-17').status, 'completed_offline');
  assert.equal(getExperiment('EXP-21').status, 'dropped');
  assert.ok(getExperiment('EXP-03').armIds.includes('Exp-OpenEffect'));
  assert.throws(() => getExperiment('EXP-99'), /unknown experiment id/);
});

test('declarative arm profiles load, keep trunk experimental switches off, and map to runtime options', () => {
  const { byArmId, files } = loadArmProfiles();
  assert.equal(files.length, 12);
  for (const armId of [...BASE_ARM_IDS.filter((id) => id.startsWith('Neuro-')), ...S3_ABLATION_ARM_IDS, ...FOK_ABLATION_ARM_IDS, ...EXPERIMENTAL_STRUCTURE_ARM_IDS]) {
    assert.ok(byArmId[armId], `missing profile for ${armId}`);
  }
  const trunk = byArmId['Neuro-Exp'];
  assert.equal(trunk.schema, ARM_PROFILE_SCHEMA);
  assert.equal(trunk.kind, 'trunk');
  assert.equal(trunk.expId, null);
  const trunkOpts = profileToRuntimeOptions(trunk);
  assert.equal(trunkOpts.gateEnabled, false);
  assert.equal(trunkOpts.fokEnabled, false);
  assert.equal(trunkOpts.openEffectPromoterEnabled, false);
  assert.equal(trunkOpts.cueAnchorEnabled, false);
  assert.equal(trunkOpts.reconsolidateEnabled, false);
  assert.equal(trunkOpts.retroPromoterEnabled, true);

  assert.equal(profileToRuntimeOptions(byArmId['Exp-OpenEffect']).openEffectPromoterEnabled, true);
  assert.equal(profileToRuntimeOptions(byArmId['Exp-NoRetro']).retroPromoterEnabled, false);
  assert.equal(profileToRuntimeOptions(byArmId['Neuro-FOK']).fokEnabled, true);
  assert.equal(profileToRuntimeOptions(byArmId['Exp-CueAnchor']).cueAnchorEnabled, true);
  assert.equal(byArmId['Exp-CueAnchor'].modules[0].name, 'ContextCueAnchor');
  assert.equal(profileToRuntimeOptions(byArmId['Exp-Reconsolidate']).reconsolidateEnabled, true);
  assert.equal(trunkOpts.structuralBridgeEnabled, false);
  assert.equal(trunkOpts.encodingSpecificityEnabled, false);
  assert.equal(trunkOpts.onlineWriteSideEnabled, false);
  assert.equal('structuralBridgeEnabled' in profileToRuntimeFlags(trunk), false);
  assert.equal(profileToRuntimeOptions(byArmId['Exp-StructuralBridge']).structuralBridgeEnabled, true);
  assert.equal(profileToRuntimeOptions(byArmId['Exp-EncodingSpecificity']).encodingSpecificityEnabled, true);
  assert.equal(profileToRuntimeOptions(byArmId['Exp-OnlineWriteSide']).onlineWriteSideEnabled, true);
  assert.equal(byArmId['Exp-StructuralBridge'].modules[0].name, 'PatternCompleter');
  assert.equal(byArmId['Exp-StructuralBridge-Placebo'].modules[0].params.scrambleSignature, true);
  assert.equal(byArmId['Exp-EncodingSpecificity'].modules[0].name, 'EncodingSpecificityMatcher');
  assert.equal(byArmId['Exp-EncodingSpecificity-Placebo'].modules[0].params.scrambleSignature, true);
  assert.throws(() => validateArmProfile({ ...trunk, runtime: { ...trunk.runtime, structuralBridgeEnabled: true } }), /trunk profile must keep structuralBridgeEnabled=false/);
  assert.throws(() => validateArmProfile({ ...trunk, runtime: { ...trunk.runtime, onlineWriteSideEnabled: true } }), /trunk profile must keep onlineWriteSideEnabled=false/);

  assert.throws(() => validateArmProfile({ ...trunk, runtime: { ...trunk.runtime, fokEnabled: true } }), /trunk profile must keep fokEnabled=false/);
  assert.throws(() => validateArmProfile({ ...trunk, expId: 'EXP-02' }), /trunk profile must not reference an EXP id/);
  assert.throws(() => validateArmProfile({ ...byArmId['Neuro-FOK'], requiresKernel: '>=2.0.0' }), /does not satisfy/);

  const specA = profileToArmSpec(byArmId['Exp-CueAnchor']);
  const specB = profileToArmSpec(byArmId['Exp-CueAnchor']);
  assert.deepEqual(specA, specB);
});

test('seed pools are disjoint across all eight registered pools', () => {
  assert.equal(assertSeedPoolsDisjoint(
    GATE01_SEED_POOL,
    ROUTER_DIAGNOSTIC_SEED_POOL,
    STRUCTURE_ABLATION_SEED_POOL,
    SEMANTIC_BRIDGE_SEED_POOL,
    DUAL_VIEW_SEED_POOL,
    SOURCE_IMMUNE_SEED_POOL,
    SPACING_COMPACTION_SEED_POOL,
    PROCEDURAL_HABIT_SEED_POOL
  ), true);
  assert.throws(() => assertSeedPoolsDisjoint(GATE01_SEED_POOL, { ...ROUTER_DIAGNOSTIC_SEED_POOL, s3: GATE01_SEED_POOL.s3 }), /reused/);
  assert.throws(() => assertSeedPoolsDisjoint(SOURCE_IMMUNE_SEED_POOL, { ...PROCEDURAL_HABIT_SEED_POOL, x1: SOURCE_IMMUNE_SEED_POOL.x1 }), /reused/);
});

test('aggregate report embeds runManifest and markdown renders the L/D/K/E fingerprint', () => {
  const profiles = loadArmProfiles();
  const manifest = buildRunManifest({
    milestone: 'M0.1.5-5',
    arms: [profileToArmSpec(profiles.byArmId['Neuro-Exp'])],
    evalSpec: { routerMode: 'auto', routerRuleSet: 'v2', budgetTokens: 4096, nativeWindowTokens: 32768 },
    seedPool: GATE01_SEED_POOL,
    modelClient: { name: 'mock', kind: 'mock', version: '0.1.5-5' }
  });
  const report = buildAggregateReport([], {
    mode: 'mock_local_governance_test',
    milestone: 'M0.1.5-5',
    runManifest: manifest,
    budgetTokens: 4096,
    nativeWindowTokens: 32768,
    routerMode: 'auto',
    routerCondition: 'auto',
    generatedAtSimTimeIso: '2026-01-01T00:00:00.000Z'
  });
  assert.deepEqual(report.runManifest, manifest);
  const md = renderReportMarkdown(report);
  assert.ok(md.includes('运行指纹（编年史矩阵 L/D/K/E）'));
  assert.ok(md.includes(manifest.D));
  assert.ok(md.includes(manifest.runFingerprint));
});

test('default arm resolution is unchanged by profile migration', () => {
  const scenario = { scenario_family: 'S3', scenario_id: 'S3-profile-test' };
  const defaultArms = resolveArmsForScenario(scenario);
  for (const expArm of EXPERIMENTAL_STRUCTURE_ARM_IDS) {
    assert.equal(defaultArms.includes(expArm), false);
  }
  for (const base of BASE_ARM_IDS) assert.ok(defaultArms.includes(base));
  for (const arm of S3_ABLATION_ARM_IDS) assert.ok(defaultArms.includes(arm));
  const withExp = resolveArmsForScenario(scenario, { includeExperimentalStructureArms: true, includeFokArm: true });
  for (const expArm of [...EXPERIMENTAL_STRUCTURE_ARM_IDS, ...FOK_ABLATION_ARM_IDS]) assert.ok(withExp.includes(expArm));
});
