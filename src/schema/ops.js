import { ContractValidationError } from '../errors.js';
import { assertFiniteNumbers, deepCloneFrozen, sha256Hex, stableStringify } from './canonical.js';

export const OP_TYPES = Object.freeze(['UPSERT', 'SUPERSEDE', 'REINFORCE', 'DECAY', 'RETRO_ACTIVATE']);

const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalizeOpFields({ op, targetEventId, payload, simTime }) {
  if (!OP_TYPES.includes(op)) {
    throw new ContractValidationError(`op must be one of ${OP_TYPES.join(', ')}`);
  }
  if (typeof targetEventId !== 'string' || targetEventId.trim().length === 0) {
    throw new ContractValidationError('targetEventId must be a non-empty string');
  }
  const effectivePayload = payload === undefined ? {} : payload;
  if (!isPlainObject(effectivePayload)) {
    throw new ContractValidationError('op payload must be a plain object');
  }
  assertFiniteNumbers(effectivePayload, 'op.payload');
  if (typeof simTime !== 'string' || !ISO_PATTERN.test(simTime) || !Number.isFinite(Date.parse(simTime))) {
    throw new ContractValidationError('simTime must be a valid ISO timestamp supplied by the caller');
  }
  const normalizedSimTime = new Date(Date.parse(simTime)).toISOString();
  return { op, targetEventId, payload: effectivePayload, simTime: normalizedSimTime };
}

export function createMemoryEventOp({ op, targetEventId, payload, simTime }) {
  const normalized = normalizeOpFields({ op, targetEventId, payload, simTime });
  const provenanceHash = sha256Hex(stableStringify(normalized));
  const opId = `op_${provenanceHash.slice(0, 16)}`;
  return deepCloneFrozen({
    opId,
    op: normalized.op,
    targetEventId: normalized.targetEventId,
    payload: normalized.payload,
    simTime: normalized.simTime,
    provenanceHash
  });
}

export function assertMemoryEventOp(value) {
  if (!isPlainObject(value)) {
    throw new ContractValidationError('MemoryEventOp must be a plain object');
  }
  const allowed = new Set(['opId', 'op', 'targetEventId', 'payload', 'simTime', 'provenanceHash']);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new ContractValidationError(`Unknown op field '${key}'`);
  }
  const normalized = normalizeOpFields(value);
  const expectedHash = sha256Hex(stableStringify(normalized));
  if (value.provenanceHash !== expectedHash || value.opId !== `op_${expectedHash.slice(0, 16)}`) {
    throw new ContractValidationError('MemoryEventOp opId or provenanceHash mismatch');
  }
  return true;
}
