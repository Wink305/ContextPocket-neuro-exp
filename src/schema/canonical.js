import crypto from 'node:crypto';
import { ContractValidationError, NonFiniteStateError } from '../errors.js';

export function utf8Compare(a, b) {
  return Buffer.from(String(a), 'utf8').compare(Buffer.from(String(b), 'utf8'));
}

export function sortStringsUtf8(values) {
  return [...new Set(values)].sort(utf8Compare);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Recursively validate JSON-expressible values.
 * Non-finite numbers throw NonFiniteStateError; undefined/function/Symbol/BigInt,
 * non-plain objects and circular references throw ContractValidationError.
 */
export function assertFiniteNumbers(value, pathLabel = '$') {
  const ancestors = new Set();

  function walk(node, path) {
    if (typeof node === 'number') {
      if (!Number.isFinite(node)) {
        throw new NonFiniteStateError(`Non-finite number at ${path}: ${String(node)}`);
      }
      return;
    }
    if (node === null || typeof node === 'string' || typeof node === 'boolean') {
      return;
    }
    if (typeof node === 'undefined' || typeof node === 'function' || typeof node === 'symbol' || typeof node === 'bigint') {
      throw new ContractValidationError(`Non-JSON-serializable value of type ${typeof node} at ${path}`);
    }
    if (typeof node !== 'object') {
      throw new ContractValidationError(`Unsupported value type at ${path}`);
    }
    if (ancestors.has(node)) {
      throw new ContractValidationError(`Circular reference detected at ${path}`);
    }
    ancestors.add(node);
    try {
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i += 1) {
          walk(node[i], `${path}[${i}]`);
        }
      } else if (node instanceof Map) {
        let idx = 0;
        for (const [k, v] of node.entries()) {
          walk(k, `${path}.MapKey(${idx})`);
          walk(v, `${path}.MapValue(${idx})`);
          idx += 1;
        }
      } else if (node instanceof Set) {
        let idx = 0;
        for (const item of node.values()) {
          walk(item, `${path}.Set(${idx})`);
          idx += 1;
        }
      } else if (isPlainObject(node)) {
        for (const key of Object.keys(node)) {
          walk(node[key], `${path}.${key}`);
        }
      } else {
        throw new ContractValidationError(`Unsupported object type at ${path}; convert Map/Set or plain data first`);
      }
    } finally {
      ancestors.delete(node);
    }
  }

  walk(value, pathLabel);
}

function serialize(node) {
  if (node === null) return 'null';
  if (typeof node === 'number') {
    const normalized = Object.is(node, -0) ? 0 : node;
    return Number.prototype.toString.call(normalized);
  }
  if (typeof node === 'string') return JSON.stringify(node);
  if (typeof node === 'boolean') return node ? 'true' : 'false';
  if (Array.isArray(node)) {
    return `[${node.map(serialize).join(',')}]`;
  }
  if (node instanceof Map) {
    // Canonical Map form: array of [key, value] pairs sorted by canonical key bytes.
    const entries = [...node.entries()].map(([k, v]) => [k, v]);
    entries.sort((a, b) => utf8Compare(stableStringify(a[0]), stableStringify(b[0])));
    return `[${entries.map(serialize).join(',')}]`;
  }
  if (node instanceof Set) {
    // Canonical Set form: array of elements sorted by canonical element bytes.
    const items = [...node.values()].sort((a, b) => utf8Compare(stableStringify(a), stableStringify(b)));
    return `[${items.map(serialize).join(',')}]`;
  }
  const keys = Object.keys(node).sort(utf8Compare);
  const parts = [];
  for (const key of keys) {
    parts.push(`${JSON.stringify(key)}:${serialize(node[key])}`);
  }
  return `{${parts.join(',')}}`;
}

/**
 * Compact canonical JSON: UTF-8 byte-sorted object keys, -0 normalized to 0,
 * finite-number check enforced, Map/Set converted to deterministic sorted arrays.
 */
export function stableStringify(value) {
  assertFiniteNumbers(value);
  return serialize(value);
}

export function sha256Hex(input) {
  const hash = crypto.createHash('sha256');
  if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
    hash.update(input);
  } else {
    hash.update(String(input), 'utf8');
  }
  return hash.digest('hex');
}

/**
 * Deep clone into plain data structures and recursively Object.freeze every node.
 * Also used for detached immutable snapshots and caller-input isolation.
 */
export function deepCloneFrozen(value) {
  const seen = new WeakMap();

  function clone(node) {
    if (node === null || typeof node !== 'object') return node;
    if (seen.has(node)) {
      throw new ContractValidationError('deepCloneFrozen does not accept circular references');
    }
    seen.set(node, true);
    let result;
    if (Array.isArray(node)) {
      result = node.map(clone);
    } else if (node instanceof Map) {
      result = {};
      for (const [k, v] of node.entries()) {
        result[String(k)] = clone(v);
      }
    } else if (node instanceof Set) {
      result = [...node.values()].map(clone);
    } else {
      result = {};
      for (const key of Object.keys(node)) {
        if (node[key] === undefined) continue;
        result[key] = clone(node[key]);
      }
    }
    seen.delete(node);
    return Object.freeze(result);
  }

  return clone(value);
}
