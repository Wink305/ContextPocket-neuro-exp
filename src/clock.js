import { ContractValidationError } from './errors.js';

const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function parseIsoMs(value, label) {
  if (typeof value !== 'string' || !ISO_PATTERN.test(value)) {
    throw new ContractValidationError(`${label} must be a valid ISO-8601 timestamp string`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new ContractValidationError(`${label} is not a parseable ISO timestamp`);
  }
  const rounded = Math.round(ms);
  if (!Number.isSafeInteger(rounded)) {
    throw new ContractValidationError(`${label} epoch milliseconds must be a safe integer`);
  }
  return rounded;
}

/**
 * Create a monotonic logical clock backed solely by integer milliseconds.
 * No system wall clock is read. Instances are independent and deterministic.
 */
export function createClock(startIso) {
  let currentMs = parseIsoMs(startIso, 'startIso');

  return {
    nowMs() {
      return currentMs;
    },
    nowIso() {
      return new Date(currentMs).toISOString();
    },
    advance(deltaMs) {
      if (typeof deltaMs !== 'number' || !Number.isFinite(deltaMs) || deltaMs < 0) {
        throw new ContractValidationError('advance(deltaMs) requires a non-negative finite number');
      }
      const next = Math.round(currentMs + deltaMs);
      if (!Number.isSafeInteger(next) || next < currentMs) {
        throw new ContractValidationError('advance(deltaMs) would overflow or break monotonicity');
      }
      currentMs = next;
      return currentMs;
    },
    setSimTime(iso) {
      const targetMs = parseIsoMs(iso, 'setSimTime(iso)');
      if (targetMs < currentMs) {
        throw new ContractValidationError('setSimTime(iso) must not move logical time backwards');
      }
      currentMs = targetMs;
      return currentMs;
    }
  };
}
