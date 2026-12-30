// RFC-15 layered Merkle derivation governance (docs/15-rfc-15-layered-merkle.md).
// Adds module-independent refs (subsystem/module@semver) and per-layer
// fingerprints D_L1 / D_L2 / D_L3 / D_cartridge plus
//   D_root = sha256(utf8(D_L1) + "|" + utf8(D_L2) + "|" + utf8(D_L3) + "|" + utf8(D_cartridge))
// where each D_* is the 64-char fullHash. The existing flat D calculation in
// versioning.js is UNCHANGED and remains the default fingerprint.

import { ContractValidationError } from '../errors.js';
import { sha256Hex, stableStringify, utf8Compare } from '../schema/canonical.js';
import { computeDerivationFingerprint } from './versioning.js';

export const LAYERED_MERKLE_SCHEMA = 'layered-merkle/v1';
export const MODULE_REF_SCHEMA = 'module-ref/v1';
export const LAYER_FINGERPRINT_SCHEMA = 'layer-fingerprint/v1';
export const LAYER_CHAIN = Object.freeze(['L1', 'L2', 'L3', 'cartridge']);
export const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
export const MODULE_REF_RE = /^([a-z][a-z0-9_-]*)\/([a-z][a-z0-9_-]*)@(\d+\.\d+\.\d+)$/;

function assertSemver(version, label = 'version') {
  if (typeof version !== 'string' || !SEMVER_RE.test(version)) {
    throw new ContractValidationError(`${label} must be semver MAJOR.MINOR.PATCH (got ${String(version)})`);
  }
  return version;
}

export function parseModuleRef(ref) {
  if (typeof ref !== 'string') throw new ContractValidationError('module ref must be a string');
  const m = MODULE_REF_RE.exec(ref);
  if (!m) {
    throw new ContractValidationError(`module ref must be 'subsystem/module@MAJOR.MINOR.PATCH' (got '${ref}')`);
  }
  return Object.freeze({
    schema: MODULE_REF_SCHEMA,
    subsystem: m[1],
    module: m[2],
    version: m[3],
    id: ref
  });
}

export function formatModuleRef({ subsystem, module, version } = {}) {
  if (typeof subsystem !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(subsystem)) {
    throw new ContractValidationError(`invalid module subsystem '${String(subsystem)}'`);
  }
  if (typeof module !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(module)) {
    throw new ContractValidationError(`invalid module name '${String(module)}'`);
  }
  assertSemver(version);
  return `${subsystem}/${module}@${version}`;
}

/** Compare two semver strings by MAJOR/MINOR/PATCH. */
export function classifyModuleVersionBump(previousVersion, nextVersion) {
  assertSemver(previousVersion, 'previousVersion');
  assertSemver(nextVersion, 'nextVersion');
  const prev = previousVersion.split('.').map(Number);
  const next = nextVersion.split('.').map(Number);
  if (next[0] !== prev[0]) return 'major';
  if (next[1] !== prev[1]) return 'minor';
  if (next[2] !== prev[2]) return 'patch';
  return 'equal';
}

/**
 * RFC-15 compatibility rules:
 *  - PATCH  : must be bit-exact replay-equivalent; no layer refresh, no D change.
 *  - MINOR  : default params keep D unchanged; only explicit non-default params
 *             refresh that layer (handled by the layer fingerprint input).
 *  - MAJOR  : refreshes the changed layer and every downstream layer.
 * Returns the ordered list of layers that MUST be refreshed.
 */
export function affectedLayersForBump(layer, bump) {
  if (!LAYER_CHAIN.includes(layer)) {
    throw new ContractValidationError(`layer must be one of ${LAYER_CHAIN.join(', ')}`);
  }
  if (!['equal', 'patch', 'minor', 'major'].includes(bump)) {
    throw new ContractValidationError(`unknown version bump '${bump}'`);
  }
  if (bump === 'equal' || bump === 'patch' || bump === 'minor') return Object.freeze([]);
  return Object.freeze(LAYER_CHAIN.slice(LAYER_CHAIN.indexOf(layer)));
}

function normalizeLayerModules(modules, layer) {
  if (!Array.isArray(modules)) throw new ContractValidationError('modules must be an array');
  const assigned = [];
  for (let i = 0; i < modules.length; i += 1) {
    const m = modules[i];
    if (m === null || typeof m !== 'object' || Array.isArray(m)) {
      throw new ContractValidationError(`modules[${i}] must be an object`);
    }
    const moduleLayer = m.layer === undefined ? (layer === 'L1' ? 'L1' : null) : m.layer;
    if (moduleLayer !== layer) continue;
    if (m.ref !== undefined) parseModuleRef(m.ref);
    assigned.push(m);
  }
  assigned.sort((a, b) => utf8Compare(a.name, b.name) || utf8Compare(String(a.version), String(b.version)));
  return assigned;
}

/**
 * Per-layer derivation fingerprint. Schema/config inputs are identical to the
 * flat computeDerivationFingerprint, scoped to modules assigned to this layer
 * plus the layer id; layer namespace keeps layer hashes independent.
 */
export function computeLayerFingerprint({
  layer,
  modules = [],
  derivedConfig = {},
  runtimeFlags = {},
  vectorProvider = null
} = {}) {
  if (!LAYER_CHAIN.includes(layer)) {
    throw new ContractValidationError(`layer must be one of ${LAYER_CHAIN.join(', ')}`);
  }
  const assigned = normalizeLayerModules(modules, layer);
  const base = computeDerivationFingerprint({ modules: assigned, derivedConfig, runtimeFlags, vectorProvider });
  const canonical = stableStringify({
    schema: 'layer-derivation/v1',
    layer,
    derivation: base.canonical
  });
  const fullHash = sha256Hex(canonical);
  return Object.freeze({
    schema: LAYER_FINGERPRINT_SCHEMA,
    layer,
    id: `D_${layer}:${fullHash.slice(0, 8)}`,
    fullHash,
    flatId: base.id,
    flatFullHash: base.fullHash,
    canonical
  });
}

function layerFullHash(value) {
  if (typeof value === 'string') {
    if (!/^[0-9a-f]{64}$/.test(value)) throw new ContractValidationError('layer hash string must be 64-char sha256 hex');
    return value;
  }
  if (value !== null && typeof value === 'object' && typeof value.fullHash === 'string' && /^[0-9a-f]{64}$/.test(value.fullHash)) {
    return value.fullHash;
  }
  throw new ContractValidationError('each layer entry must be a layer fingerprint or 64-char sha256 hex');
}

/** D_root = H(D_L1 ‖ D_L2 ‖ D_L3 ‖ D_cartridge); concat uses '|' separators. */
export function computeLayeredMerkleRoot(layerFingerprints = {}) {
  if (layerFingerprints === null || typeof layerFingerprints !== 'object') {
    throw new ContractValidationError('layerFingerprints must be an object');
  }
  const hashes = LAYER_CHAIN.map((layer) => layerFullHash(layerFingerprints[layer]));
  const concat = hashes.join('|');
  const fullHash = sha256Hex(concat);
  return Object.freeze({
    schema: LAYERED_MERKLE_SCHEMA,
    algorithm: 'sha256(D_L1|D_L2|D_L3|D_cartridge)',
    concat,
    id: `D_root:${fullHash.slice(0, 8)}`,
    fullHash
  });
}

/** Compute all layer fingerprints plus the layered Merkle root in one call. */
export function buildLayeredDerivation({
  modules = [],
  derivedConfig = {},
  runtimeFlags = {},
  vectorProvider = null
} = {}) {
  const layers = {};
  for (const layer of LAYER_CHAIN) {
    layers[layer] = computeLayerFingerprint({ layer, modules, derivedConfig, runtimeFlags, vectorProvider });
  }
  const root = computeLayeredMerkleRoot(layers);
  const flat = computeDerivationFingerprint({ modules, derivedConfig, runtimeFlags, vectorProvider });
  return Object.freeze({
    schema: 'layered-derivation/v1',
    flatId: flat.id,
    flatFullHash: flat.fullHash,
    layers: Object.freeze(layers),
    root
  });
}
