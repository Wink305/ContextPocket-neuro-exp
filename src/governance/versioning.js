// Chronicle-Matrix governance (L/D/K/E) for ContextPocket-neuro-exp.
// Adopted 2026-12-29 (docs/10-chronicle-matrix-governance.md).
//
// Four orthogonal coordinates identify a run / report / derived snapshot:
//   L  Ledger schema version        e.g. L1.0  (memory-event/v1 + journal/v1)
//   D  Derivation graph fingerprint e.g. D:9f3a21c8 (automatic hash of enabled
//      modules + versions + params + derivedConfig + runtime flags + vector provider)
//   K  Kernel contract semver       e.g. K1.0  (module/slot/arbiter/compiler contracts)
//   E  Eval bench + scorer version  e.g. E(B2.1/S1.4) plus explicit seed pool
//
// D is derived, never hand-assigned: any parameter/weight/operator change yields
// a new D fingerprint. D changes invalidate only the materialized derived view;
// the append-only ledger is replayed to rebuild. K changes are negotiated with
// each profile/module via `requiresKernel` (simple semver range).
//
// Pure deterministic: no wall clock, no randomness, no network, no model calls.

import { ContractValidationError } from '../errors.js';
import { sha256Hex, stableStringify, utf8Compare } from '../schema/canonical.js';

export const RUN_MANIFEST_SCHEMA = 'run-manifest/v1';
export const GOVERNANCE_MODEL = 'chronicle-matrix/v1';
export const LEDGER_VERSION = 'L1.0';
export const LEDGER_SCHEMA_IDS = Object.freeze({
  event: 'memory-event/v1',
  journal: 'proposal-journal/v1',
  hashChain: 'sha256-prefix/v1',
  snapshot: 'derived-snapshot/v1'
});
export const KERNEL_CONTRACT_ID = 'K1.0';
export const KERNEL_CONTRACT_VERSION = '1.0.0';
export const EVAL_BENCH_VERSION = 'B2.1';
export const EVAL_SCORER_VERSION = 'S1.4';
export const EVAL_VERSION_ID = `E(${EVAL_BENCH_VERSION}/${EVAL_SCORER_VERSION})`;

export const DEFAULT_KERNEL_REQUIREMENT = '>=1.0.0 <2.0.0';

const D_FINGERPRINT_RE = /^D:[0-9a-f]{8}$/;
const R_FINGERPRINT_RE = /^R:[0-9a-f]{8}$/;
const FULL_HASH_RE = /^[0-9a-f]{64}$/;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function stripUndefined(value) {
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map(stripUndefined);
  if (value !== null && typeof value === 'object') {
    if (!isPlainObject(value)) {
      throw new ContractValidationError('governance manifest values must be plain JSON objects');
    }
    const out = {};
    for (const key of Object.keys(value).sort(utf8Compare)) {
      if (value[key] !== undefined) out[key] = stripUndefined(value[key]);
    }
    return out;
  }
  return value;
}

function normalizeModuleSpecs(modules) {
  if (!Array.isArray(modules)) {
    throw new ContractValidationError('modules must be an array of { name, version, params }');
  }
  const out = [];
  for (let i = 0; i < modules.length; i += 1) {
    const m = modules[i];
    if (!isPlainObject(m)) throw new ContractValidationError(`modules[${i}] must be a plain object`);
    if (typeof m.name !== 'string' || m.name.length === 0) {
      throw new ContractValidationError(`modules[${i}].name must be a non-empty string`);
    }
    if (typeof m.version !== 'string' || m.version.length === 0) {
      throw new ContractValidationError(`modules[${i}].version must be a non-empty string`);
    }
    const params = m.params === undefined ? {} : m.params;
    if (!isPlainObject(params)) throw new ContractValidationError(`modules[${i}].params must be a plain object`);
    if (m.enabled === false) continue;
    const entry = {
      name: m.name,
      version: m.version,
      params: stripUndefined(params)
    };
    if (typeof m.slot === 'string' && m.slot.length > 0) entry.slot = m.slot;
    out.push(entry);
  }
  out.sort((a, b) => utf8Compare(a.name, b.name) || utf8Compare(a.version, b.version));
  return out;
}

function normalizeVectorProvider(vectorProvider) {
  if (vectorProvider === null || vectorProvider === undefined) return null;
  if (typeof vectorProvider === 'string') return { name: vectorProvider, version: '0.0.0' };
  if (isPlainObject(vectorProvider)) {
    return {
      name: typeof vectorProvider.name === 'string' && vectorProvider.name.length > 0 ? vectorProvider.name : 'custom',
      version: typeof vectorProvider.version === 'string' && vectorProvider.version.length > 0 ? vectorProvider.version : '0.0.0'
    };
  }
  throw new ContractValidationError('vectorProvider must be null, a string or a { name, version } plain object');
}

/**
 * Compute the automatic D (derivation graph) fingerprint. Module order and
 * object key order never matter; any enabled module, version, param, derived
 * config value, runtime flag or vector provider change yields a new D.
 */
export function computeDerivationFingerprint({
  modules = [],
  derivedConfig = {},
  runtimeFlags = {},
  vectorProvider = null,
  arms = null
} = {}) {
  if (!isPlainObject(derivedConfig)) throw new ContractValidationError('derivedConfig must be a plain object');
  if (!isPlainObject(runtimeFlags)) throw new ContractValidationError('runtimeFlags must be a plain object');
  const normalized = {
    schema: 'derivation-graph/v1',
    modules: normalizeModuleSpecs(modules),
    derivedConfig: stripUndefined(derivedConfig),
    runtimeFlags: stripUndefined(runtimeFlags),
    vectorProvider: normalizeVectorProvider(vectorProvider)
  };
  if (arms !== null && arms !== undefined) {
    if (!Array.isArray(arms)) throw new ContractValidationError('arms must be an array when provided');
    const armSpecs = arms.map((arm, i) => {
      if (!isPlainObject(arm)) throw new ContractValidationError(`arms[${i}] must be a plain object`);
      if (typeof arm.armId !== 'string' || arm.armId.length === 0) {
        throw new ContractValidationError(`arms[${i}].armId must be a non-empty string`);
      }
      return {
        armId: arm.armId,
        modules: normalizeModuleSpecs(arm.modules === undefined ? [] : arm.modules),
        derivedConfig: stripUndefined(arm.derivedConfig === undefined ? {} : arm.derivedConfig),
        runtimeFlags: stripUndefined(arm.runtimeFlags === undefined ? {} : arm.runtimeFlags),
        vectorProvider: normalizeVectorProvider(arm.vectorProvider === undefined ? null : arm.vectorProvider)
      };
    });
    armSpecs.sort((a, b) => utf8Compare(a.armId, b.armId));
    normalized.arms = armSpecs;
  }
  const canonical = stableStringify(normalized);
  const fullHash = sha256Hex(canonical);
  return Object.freeze({
    schema: 'derivation-fingerprint/v1',
    id: `D:${fullHash.slice(0, 8)}`,
    fullHash,
    canonical
  });
}

function parseSemver(version) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(version).trim());
  if (!m) throw new ContractValidationError(`invalid semver '${version}'`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/**
 * Minimal zero-dependency semver range check: space-separated comparators
 * (`>=1.0.0 <2.0.0`). Supports >=, >, <=, <, = (default).
 */
export function satisfiesKernelRange(version, range = DEFAULT_KERNEL_REQUIREMENT) {
  parseSemver(version);
  if (typeof range !== 'string' || range.trim().length === 0) {
    throw new ContractValidationError('requiresKernel must be a non-empty range string');
  }
  const parts = range.trim().split(/\s+/);
  for (const part of parts) {
    const m = /^(>=|>|<=|<|=)?v?(\d+\.\d+\.\d+)$/.exec(part);
    if (!m) throw new ContractValidationError(`invalid requiresKernel comparator '${part}'`);
    const op = m[1] || '=';
    const cmp = compareSemver(version, m[2]);
    let ok = false;
    if (op === '>=') ok = cmp >= 0;
    else if (op === '>') ok = cmp > 0;
    else if (op === '<=') ok = cmp <= 0;
    else if (op === '<') ok = cmp < 0;
    else ok = cmp === 0;
    if (!ok) return false;
  }
  return true;
}

export function evaluateCapabilityNegotiation({
  requiresKernel = DEFAULT_KERNEL_REQUIREMENT,
  kernelSemver = KERNEL_CONTRACT_VERSION
} = {}) {
  const ok = satisfiesKernelRange(kernelSemver, requiresKernel);
  return Object.freeze({
    ok,
    requiresKernel,
    kernelSemver,
    reason: ok ? 'compatible' : `kernel ${kernelSemver} does not satisfy ${requiresKernel}`
  });
}

/**
 * Build the deterministic run manifest recorded in reports and ablation summaries.
 */
export function buildRunManifest({
  milestone = null,
  modules = [],
  derivedConfig = {},
  runtimeFlags = {},
  vectorProvider = null,
  arms = null,
  evalSpec = {},
  seedPool = null,
  modelClient = null,
  kernelSemver = KERNEL_CONTRACT_VERSION,
  extra = null
} = {}) {
  if (!isPlainObject(evalSpec)) throw new ContractValidationError('evalSpec must be a plain object');
  const derivation = computeDerivationFingerprint({ modules, derivedConfig, runtimeFlags, vectorProvider, arms });
  const bench = typeof evalSpec.bench === 'string' && evalSpec.bench.length > 0 ? evalSpec.bench : EVAL_BENCH_VERSION;
  const scorer = typeof evalSpec.scorer === 'string' && evalSpec.scorer.length > 0 ? evalSpec.scorer : EVAL_SCORER_VERSION;
  const evalBlock = {
    bench,
    scorer,
    seedPool: seedPool !== null ? stripUndefined(seedPool) : (evalSpec.seedPool === undefined ? null : stripUndefined(evalSpec.seedPool)),
    routerMode: evalSpec.routerMode === undefined ? null : evalSpec.routerMode,
    routerRuleSet: evalSpec.routerRuleSet === undefined ? null : evalSpec.routerRuleSet,
    budgetTokens: evalSpec.budgetTokens === undefined ? null : evalSpec.budgetTokens,
    nativeWindowTokens: evalSpec.nativeWindowTokens === undefined ? null : evalSpec.nativeWindowTokens
  };
  const armIds = Array.isArray(arms) ? arms.map((a) => a.armId).sort(utf8Compare) : [];
  const core = {
    schema: RUN_MANIFEST_SCHEMA,
    governanceModel: GOVERNANCE_MODEL,
    L: LEDGER_VERSION,
    D: derivation.id,
    K: KERNEL_CONTRACT_ID,
    E: `E(${bench}/${scorer})`,
    kernelSemver,
    derivationFullHash: derivation.fullHash,
    arms: armIds,
    eval: evalBlock,
    milestone,
    modelClient: modelClient === null ? null : stripUndefined(modelClient),
    extra: extra === null ? null : stripUndefined(extra)
  };
  const runFingerprint = `R:${sha256Hex(stableStringify(core)).slice(0, 8)}`;
  return stripUndefined({ ...core, runFingerprint });
}

export function validateRunManifest(manifest) {
  if (!isPlainObject(manifest)) throw new ContractValidationError('run manifest must be a plain object');
  if (manifest.schema !== RUN_MANIFEST_SCHEMA) {
    throw new ContractValidationError(`run manifest schema must be '${RUN_MANIFEST_SCHEMA}'`);
  }
  if (manifest.L !== LEDGER_VERSION) {
    throw new ContractValidationError(`unsupported ledger version '${manifest.L}' (expected ${LEDGER_VERSION})`);
  }
  if (typeof manifest.D !== 'string' || !D_FINGERPRINT_RE.test(manifest.D)) {
    throw new ContractValidationError(`invalid D fingerprint '${manifest.D}'`);
  }
  if (typeof manifest.derivationFullHash !== 'string' || !FULL_HASH_RE.test(manifest.derivationFullHash)) {
    throw new ContractValidationError('derivationFullHash must be a 64-char sha256 hex');
  }
  if (typeof manifest.K !== 'string' || manifest.K.length === 0) {
    throw new ContractValidationError('K (kernel contract) must be a non-empty string');
  }
  if (typeof manifest.E !== 'string' || !/^E\([^/]+\/[^)]+\)$/.test(manifest.E)) {
    throw new ContractValidationError(`invalid E version '${manifest.E}'`);
  }
  if (typeof manifest.runFingerprint !== 'string' || !R_FINGERPRINT_RE.test(manifest.runFingerprint)) {
    throw new ContractValidationError(`invalid runFingerprint '${manifest.runFingerprint}'`);
  }
  return true;
}

export function formatManifestShort(manifest) {
  if (!isPlainObject(manifest)) return 'n/a';
  return `${manifest.L} | ${manifest.D} | ${manifest.K} | ${manifest.E} | ${manifest.runFingerprint}`;
}
