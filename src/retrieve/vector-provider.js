// RFC-04 / RFC-13 amendment slice (M0.1.5-6): vector-provider/v1 contract and a
// deterministic OFFLINE reference provider used only to verify interface,
// replay determinism and D-fingerprint wiring.
//
// Honesty boundary: the reference provider is signed bag-of-token hashing
// (`offline-lexical-hash`). It is NOT a semantic embedding model and makes no
// semantic-generalization claim (`semanticClaim: false`). Real embedding
// providers stay `vectorProvider = null` by default and are blocked by D-09
// (zero API key / zero network) unless explicitly enabled by a test-phase
// decision. This module never performs network I/O and never mutates state.

import { ContractValidationError } from '../errors.js';

export const VECTOR_PROVIDER_SCHEMA = 'vector-provider/v1';
export const REFERENCE_PROVIDER_NAME = 'offline-lexical-hash';
export const REFERENCE_PROVIDER_VERSION = '0.1.0';
export const REFERENCE_PROVIDER_KIND = 'offline-lexical-hash';
export const DEFAULT_VECTOR_DIMS = 64;
export const MIN_VECTOR_DIMS = 8;
export const MAX_VECTOR_DIMS = 1024;

const WORD_RE = /[a-z][a-z0-9_]{1,31}/g;
const CJK_RUN_RE = /[\u3400-\u4DBF\u4E00-\u9FFF]+/g;
const SCOPE_FILTER_KEYS = Object.freeze(['projectId', 'branchId', 'perspectiveId']);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

function clampNonNegative(n) {
  return n > 0 ? n : 0;
}

function normalizeDescriptor(raw, fallbackName = 'custom') {
  const src = isPlainObject(raw) ? raw : {};
  const name = typeof src.name === 'string' && src.name.length > 0 ? src.name : fallbackName;
  const version = typeof src.version === 'string' && src.version.length > 0 ? src.version : '0.0.0';
  const kind = typeof src.kind === 'string' && src.kind.length > 0 ? src.kind : 'unspecified';
  const dims = Number.isSafeInteger(src.dims) && src.dims > 0 ? src.dims : null;
  const costClass = typeof src.costClass === 'string' && src.costClass.length > 0 ? src.costClass : 'unknown';
  const network = src.network === true ? true : (src.network === false ? false : null);
  const semanticClaim = src.semanticClaim === true;
  return Object.freeze({ schema: VECTOR_PROVIDER_SCHEMA, name, version, kind, dims, costClass, network, semanticClaim });
}

/**
 * Describe a vector provider for manifests and D fingerprints. `null` stays
 * `null` (RFC-04 default); strings and plain `{ name, version }` objects are
 * accepted for backward compatibility with the duck-typed recall contract.
 */
export function describeVectorProvider(provider) {
  if (provider === null || provider === undefined) return null;
  if (typeof provider === 'string') return normalizeDescriptor({ name: provider }, provider);
  if (typeof provider === 'object' && typeof provider.getDescriptor === 'function') {
    return normalizeDescriptor(provider.getDescriptor(), typeof provider.name === 'string' ? provider.name : 'custom');
  }
  if (typeof provider === 'object' && provider.descriptor !== undefined) {
    return normalizeDescriptor(provider.descriptor, typeof provider.name === 'string' ? provider.name : 'custom');
  }
  if (isPlainObject(provider)) return normalizeDescriptor(provider, 'custom');
  throw new ContractValidationError('vectorProvider must be null, a string, a descriptor object or implement getDescriptor()');
}

/** Minimal `{ name, version }` spec consumed by computeDerivationFingerprint. */
export function toDerivationProviderSpec(provider) {
  const d = describeVectorProvider(provider);
  return d === null ? null : { name: d.name, version: d.version };
}

/**
 * D-09 gate: a provider that declares `network: true` is rejected unless the
 * caller explicitly opts in (test-phase decision only; never in mock runs).
 */
export function assertOfflineVectorProvider(provider, { allowNetwork = false } = {}) {
  const d = describeVectorProvider(provider);
  if (d === null) return true;
  if (d.network === true && allowNetwork !== true) {
    throw new ContractValidationError(`vector provider '${d.name}@${d.version}' declares network access; blocked by D-09 unless allowNetwork is explicitly set`);
  }
  return true;
}

/**
 * Deterministic tokenization: lowercase latin words + CJK bigrams. Matches the
 * feature style used by ContextCueAnchor so lexical-proxy comparisons stay
 * within the same deterministic feature family.
 */
export function tokenizeForVector(text) {
  const tokens = [];
  if (typeof text !== 'string' || text.length === 0) return tokens;
  const lowered = text.toLowerCase();
  for (const m of lowered.matchAll(WORD_RE)) tokens.push(`w:${m[0]}`);
  for (const m of text.matchAll(CJK_RUN_RE)) {
    const run = m[0];
    if (run.length === 1) {
      tokens.push(`c:${run}`);
    } else {
      for (let i = 0; i + 1 < run.length; i += 1) tokens.push(`c:${run.slice(i, i + 2)}`);
    }
  }
  return tokens;
}

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function embedText(text, dims) {
  const vec = new Float64Array(dims);
  const tokens = tokenizeForVector(text);
  for (const token of tokens) {
    const h = fnv1a32(token);
    const idx = (h >>> 1) % dims;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign;
  }
  let norm = 0;
  for (let i = 0; i < dims; i += 1) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  const out = new Array(dims);
  for (let i = 0; i < dims; i += 1) out[i] = norm > 0 ? round6(vec[i] / norm) : 0;
  return out;
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
    throw new ContractValidationError('cosineSimilarity requires two vectors of equal length');
  }
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i];
  return clampNonNegative(round6(dot));
}

function normalizeEventRecord(record) {
  if (!record || typeof record !== 'object') throw new ContractValidationError('events must be objects');
  const eventId = typeof record.eventId === 'string' ? record.eventId : (typeof record.id === 'string' ? record.id : null);
  if (eventId === null || eventId.length === 0) throw new ContractValidationError('each event needs a non-empty id or eventId');
  return {
    eventId,
    text: typeof record.content === 'string' ? record.content : (typeof record.text === 'string' ? record.text : ''),
    projectId: typeof record.project_id === 'string' ? record.project_id : null,
    branchId: typeof record.branch_id === 'string' ? record.branch_id : null,
    perspectiveId: typeof record.perspective_id === 'string' ? record.perspective_id : null
  };
}

/**
 * Create the deterministic offline reference provider. The index is built once
 * from the supplied events (snapshot in, snapshot out; no persistence, no
 * clock, no randomness). `search()` matches the RFC-04 duck-typed contract:
 * `search(queryText, filter) -> Promise<Array<{ eventId, score }>>`.
 */
export function createHashedLexicalVectorProvider({
  events = [],
  dims = DEFAULT_VECTOR_DIMS,
  name = REFERENCE_PROVIDER_NAME,
  version = REFERENCE_PROVIDER_VERSION
} = {}) {
  if (!Number.isSafeInteger(dims) || dims < MIN_VECTOR_DIMS || dims > MAX_VECTOR_DIMS) {
    throw new ContractValidationError(`dims must be an integer in [${MIN_VECTOR_DIMS}, ${MAX_VECTOR_DIMS}]`);
  }
  if (!Array.isArray(events)) throw new ContractValidationError('events must be an array');

  const records = events.map(normalizeEventRecord);
  const index = new Map();
  for (const rec of records) {
    index.set(rec.eventId, { ...rec, vector: embedText(rec.text, dims) });
  }

  const descriptor = Object.freeze({
    schema: VECTOR_PROVIDER_SCHEMA,
    name,
    version,
    kind: REFERENCE_PROVIDER_KIND,
    dims,
    costClass: 'ZERO_LLM',
    network: false,
    semanticClaim: false
  });

  function embed(text) {
    if (typeof text !== 'string') throw new ContractValidationError('embed text must be a string');
    return embedText(text, dims);
  }

  async function search(queryText, filter = {}) {
    const q = typeof queryText === 'string' ? queryText : '';
    if (q.trim().length === 0) return [];
    const queryVec = embedText(q, dims);
    const f = isPlainObject(filter) ? filter : {};
    for (const key of SCOPE_FILTER_KEYS) {
      if (f[key] !== undefined && f[key] !== null && typeof f[key] !== 'string') {
        throw new ContractValidationError(`filter.${key} must be a string when provided`);
      }
    }
    const limit = f.limit === undefined ? 20 : f.limit;
    if (!Number.isSafeInteger(limit) || limit < 1) throw new ContractValidationError('filter.limit must be a positive safe integer');

    const hits = [];
    for (const rec of index.values()) {
      if (typeof f.projectId === 'string' && rec.projectId !== null && rec.projectId !== f.projectId) continue;
      if (typeof f.branchId === 'string' && rec.branchId !== null && rec.branchId !== f.branchId) continue;
      if (typeof f.perspectiveId === 'string' && rec.perspectiveId !== null && rec.perspectiveId !== f.perspectiveId) continue;
      const score = cosineSimilarity(queryVec, rec.vector);
      if (score <= 0) continue;
      hits.push({ eventId: rec.eventId, score });
    }
    hits.sort((a, b) => (b.score - a.score) || (a.eventId < b.eventId ? -1 : (a.eventId > b.eventId ? 1 : 0)));
    return hits.slice(0, limit);
  }

  return Object.freeze({
    name,
    version,
    search,
    embed,
    cosineSimilarity,
    size: records.length,
    getDescriptor() {
      return descriptor;
    }
  });
}
