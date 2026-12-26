import { ContractValidationError } from '../errors.js';
import { assertFiniteNumbers } from './canonical.js';

export const PROPOSAL_KINDS = Object.freeze(['PARAM_SNAPSHOT', 'EXTERNAL_NONDET']);

export function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Prefix-segment matching: 'Mod' matches 'Mod', 'Mod:sub', 'Mod/sub',
 * but never 'ModuleB'. Shared by Journal readFiltered and module exclusion.
 */
export function matchesDerivedPrefix(derivedBy, prefixes = []) {
  if (typeof derivedBy !== 'string') return false;
  if (!Array.isArray(prefixes)) {
    throw new ContractValidationError('prefixes must be an array of non-empty strings');
  }
  for (const prefix of prefixes) {
    if (typeof prefix !== 'string' || prefix.length === 0) {
      throw new ContractValidationError('excludeDerivedBy entries must be non-empty strings');
    }
    if (derivedBy === prefix || derivedBy.startsWith(`${prefix}:`) || derivedBy.startsWith(`${prefix}/`)) {
      return true;
    }
  }
  return false;
}

export function normalizeProposalDraft(input) {
  if (!isPlainObject(input)) {
    throw new ContractValidationError('proposal input must be a plain object');
  }
  if (Object.prototype.hasOwnProperty.call(input, 'journalSeq')) {
    throw new ContractValidationError('journalSeq is assigned by ProposalJournal storage and must not be passed by callers');
  }
  const allowed = new Set(['derivedBy', 'kind', 'payload', 'appliedAfterLedgerSeq']);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) throw new ContractValidationError(`Unknown proposal field '${key}'`);
  }
  if (typeof input.derivedBy !== 'string' || input.derivedBy.trim().length === 0) {
    throw new ContractValidationError('derivedBy must be a non-empty string');
  }
  if (!PROPOSAL_KINDS.includes(input.kind)) {
    throw new ContractValidationError(`proposal kind must be one of ${PROPOSAL_KINDS.join(', ')}`);
  }
  if (!Number.isSafeInteger(input.appliedAfterLedgerSeq) || input.appliedAfterLedgerSeq < 0) {
    throw new ContractValidationError('appliedAfterLedgerSeq must be a non-negative integer');
  }
  if (!isPlainObject(input.payload)) {
    throw new ContractValidationError('proposal payload must be a plain JSON-serializable object');
  }
  assertFiniteNumbers(input.payload, 'payload');
  return {
    derivedBy: input.derivedBy,
    kind: input.kind,
    payload: structuredClone(input.payload),
    appliedAfterLedgerSeq: input.appliedAfterLedgerSeq
  };
}

export function assertProposalJournalRecord(record) {
  if (!isPlainObject(record)) {
    throw new ContractValidationError('proposal journal record must be a plain object');
  }
  const allowed = new Set(['journalSeq', 'derivedBy', 'kind', 'payload', 'appliedAfterLedgerSeq']);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) throw new ContractValidationError(`Unknown proposal journal field '${key}'`);
  }
  if (!Number.isSafeInteger(record.journalSeq) || record.journalSeq < 1) {
    throw new ContractValidationError('journalSeq must be an integer >= 1');
  }
  normalizeProposalDraft({
    derivedBy: record.derivedBy,
    kind: record.kind,
    payload: record.payload,
    appliedAfterLedgerSeq: record.appliedAfterLedgerSeq
  });
  return true;
}
