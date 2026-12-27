// Paired statistical comparisons for Gate 0.1 evaluation (M0.1.5-1).
// Pure deterministic module: no wall clock, no unseeded randomness, no network.
// - McNemar exact test is a two-sided binomial test over discordant probe pairs.
// - Cluster bootstrap resamples scenario instances (scenarioKey), never individual
//   probes as independent samples; PRNG is seeded and reproducible.

export const PAIRED_STATS_SCHEMA = 'neuro-paired-stats/v1';
export const DEFAULT_BOOTSTRAP_RESAMPLES = 2000;
export const DEFAULT_BOOTSTRAP_SEED = 20261227;
export const PREREGISTERED_COMPARATORS = Object.freeze([
  'Baseline-2b',
  'Baseline-StateTable',
  'Baseline-2a',
  'Baseline-1a'
]);

function round4(n) {
  return n === null || n === undefined ? null : Math.round(n * 10000) / 10000;
}

function logGamma(x) {
  const g = 7;
  const c = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const shifted = x - 1;
  let a = c[0];
  const t = shifted + g + 0.5;
  for (let i = 1; i < c.length; i += 1) a += c[i] / (shifted + i);
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(a);
}

function logChoose(n, k) {
  if (k < 0 || k > n) return -Infinity;
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

/**
 * Two-sided exact McNemar test p-value from discordant pair counts:
 *   b = A pass / B fail, c = A fail / B pass.
 */
export function mcnemarExact({ b = 0, c = 0 } = {}) {
  const bb = Math.max(0, Math.trunc(b));
  const cc = Math.max(0, Math.trunc(c));
  const n = bb + cc;
  if (n === 0 || bb === cc) return 1;
  const m = Math.min(bb, cc);
  const log2 = Math.log(2);
  const logTerms = [];
  for (let k = 0; k <= m; k += 1) logTerms.push(logChoose(n, k) - n * log2);
  const maxLog = Math.max(...logTerms);
  let sum = 0;
  for (const lt of logTerms) sum += Math.exp(lt - maxLog);
  const logTail = maxLog + Math.log(sum);
  return Math.min(1, 2 * Math.exp(logTail));
}

export function createSeededPrng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Build paired probe outcomes between two arms keyed by scenarioKey + probeId.
 */
export function buildPairedProbeOutcomes(runResults, armA, armB) {
  const mapA = new Map();
  const mapB = new Map();
  for (const run of runResults || []) {
    if (run.armId !== armA && run.armId !== armB) continue;
    const target = run.armId === armA ? mapA : mapB;
    for (const g of run.grades || []) {
      const key = `${run.scenarioKey}::${g.probeId}`;
      if (!target.has(key)) {
        target.set(key, {
          key,
          scenarioKey: run.scenarioKey,
          scenarioFamily: run.scenarioFamily || 'unknown',
          probeId: g.probeId,
          subset: g.subset || 'default',
          passed: Boolean(g.passed)
        });
      }
    }
  }
  const keys = [...new Set([...mapA.keys(), ...mapB.keys()])].sort();
  const pairs = [];
  let unpairedA = 0;
  let unpairedB = 0;
  for (const key of keys) {
    const a = mapA.get(key);
    const b = mapB.get(key);
    if (a && b) {
      pairs.push({
        key,
        scenarioKey: a.scenarioKey,
        scenarioFamily: a.scenarioFamily,
        probeId: a.probeId,
        subset: a.subset,
        a: a.passed,
        b: b.passed
      });
    } else if (a) {
      unpairedA += 1;
    } else {
      unpairedB += 1;
    }
  }
  return { pairs, unpairedA, unpairedB, armAProbeCount: mapA.size, armBProbeCount: mapB.size };
}

/**
 * Cluster bootstrap for paired pass-rate difference (A - B), resampling scenarioKey clusters.
 */
export function clusterBootstrapPairedDiff(pairs, options = {}) {
  const resamples = Number.isSafeInteger(options.resamples) && options.resamples > 0
    ? options.resamples
    : DEFAULT_BOOTSTRAP_RESAMPLES;
  const seed = Number.isSafeInteger(options.seed) ? options.seed : DEFAULT_BOOTSTRAP_SEED;
  const alpha = typeof options.alpha === 'number' && options.alpha > 0 && options.alpha < 1 ? options.alpha : 0.05;
  const clusters = new Map();
  for (const p of pairs || []) {
    const c = clusters.get(p.scenarioKey) || { pairs: 0, aPass: 0, bPass: 0 };
    c.pairs += 1;
    if (p.a) c.aPass += 1;
    if (p.b) c.bPass += 1;
    clusters.set(p.scenarioKey, c);
  }
  const clusterList = [...clusters.entries()]
    .sort((x, y) => x[0].localeCompare(y[0]))
    .map(([key, v]) => ({ key, ...v }));
  const totalPairs = clusterList.reduce((acc, c) => acc + c.pairs, 0);
  if (totalPairs === 0) {
    return {
      clusterCount: 0,
      probePairCount: 0,
      observedDiff: null,
      ciLower: null,
      ciUpper: null,
      resamples: 0,
      seed,
      alpha
    };
  }
  const obsA = clusterList.reduce((acc, c) => acc + c.aPass, 0);
  const obsB = clusterList.reduce((acc, c) => acc + c.bPass, 0);
  const observedDiff = (obsA - obsB) / totalPairs;
  const rng = createSeededPrng(seed);
  const diffs = new Array(resamples);
  for (let r = 0; r < resamples; r += 1) {
    let n = 0;
    let aPass = 0;
    let bPass = 0;
    for (let i = 0; i < clusterList.length; i += 1) {
      const idx = Math.min(clusterList.length - 1, Math.floor(rng() * clusterList.length));
      const c = clusterList[idx];
      n += c.pairs;
      aPass += c.aPass;
      bPass += c.bPass;
    }
    diffs[r] = (aPass - bPass) / n;
  }
  diffs.sort((x, y) => x - y);
  return {
    clusterCount: clusterList.length,
    probePairCount: totalPairs,
    observedDiff: round4(observedDiff),
    ciLower: round4(percentile(diffs, alpha / 2)),
    ciUpper: round4(percentile(diffs, 1 - alpha / 2)),
    resamples,
    seed,
    alpha
  };
}

/**
 * Pre-registered paired comparisons for Neuro-Exp vs key baselines/ablations.
 */
export function buildPairedComparisons(runResults, options = {}) {
  const primaryArm = options.primaryArm || 'Neuro-Exp';
  const comparators = Array.isArray(options.comparators)
    ? options.comparators
    : [...PREREGISTERED_COMPARATORS, 'Exp-NoRetro', 'Exp-Gate'];
  const armIds = new Set((runResults || []).map((r) => r.armId));
  const comparisons = [];
  for (const armB of comparators) {
    if (!armIds.has(primaryArm) || !armIds.has(armB)) {
      comparisons.push({
        armA: primaryArm,
        armB,
        available: false,
        preregistered: PREREGISTERED_COMPARATORS.includes(armB),
        reason: 'missing_arm_runs'
      });
      continue;
    }
    const outcome = buildPairedProbeOutcomes(runResults, primaryArm, armB);
    const n = outcome.pairs.length;
    let bothPass = 0;
    let aOnly = 0;
    let bOnly = 0;
    let bothFail = 0;
    for (const p of outcome.pairs) {
      if (p.a && p.b) bothPass += 1;
      else if (p.a && !p.b) aOnly += 1;
      else if (!p.a && p.b) bOnly += 1;
      else bothFail += 1;
    }
    const passRateA = n === 0 ? null : (bothPass + aOnly) / n;
    const passRateB = n === 0 ? null : (bothPass + bOnly) / n;
    const boot = clusterBootstrapPairedDiff(outcome.pairs, options);
    const p = n === 0 ? null : mcnemarExact({ b: aOnly, c: bOnly });
    comparisons.push({
      armA: primaryArm,
      armB,
      available: true,
      preregistered: PREREGISTERED_COMPARATORS.includes(armB),
      pairedProbeCount: n,
      unpairedProbeCountA: outcome.unpairedA,
      unpairedProbeCountB: outcome.unpairedB,
      bothPassCount: bothPass,
      aOnlyPassCount: aOnly,
      bOnlyPassCount: bOnly,
      bothFailCount: bothFail,
      passRateA: round4(passRateA),
      passRateB: round4(passRateB),
      diffAminusB: round4(passRateA === null || passRateB === null ? null : passRateA - passRateB),
      mcnemarExactP: p === null ? null : Number(p.toPrecision(6)),
      clusterBootstrap: boot
    });
  }
  return {
    schema: PAIRED_STATS_SCHEMA,
    primaryArm,
    preregisteredComparators: [...PREREGISTERED_COMPARATORS],
    note: 'McNemar exact is a two-sided binomial test over discordant probe pairs; cluster bootstrap resamples scenarioKey clusters (not individual probes) with a fixed seed; p-values are descriptive evidence, not a substitute for the pre-registered Gate 0.1 decision rules.',
    comparisons
  };
}
