import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, sha256Hex, sortStringsUtf8, stableStringify } from './canonical.js';
import { TRUST_TIERS } from './event.js';

// PLAN 6.4 / 5.1: 0.1 defines and validates ConsolidationCandidate IR structure only.
// Sleep distillation, RealityAnchorVerifier and negative mining belong to 0.2.
export const CONSOLIDATION_IR_SCHEMA = 'consolidation-candidate/v1';
export const CONSOLIDATION_KINDS = Object.freeze(['semantic_rule', 'procedural_skill', 'anti_pattern_hint']);
export const CONSOLIDATION_STATUSES = Object.freeze(['Draft', 'Approved', 'Quarantined', 'Rejected']);
export const DEFAULT_RULE_CHECKPOINT_HASH = `sha256:${'0'.repeat(64)}`;

const CANDIDATE_KEYS = new Set([
  'schema', 'id', 'kind', 'statement', 'evidenceEventIds', 'counterexampleIds',
  'trustTierCap', 'branchScope', 'checkpointHash', 'status'
]);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ContractValidationError(`${label} must be a non-empty string`);
  }
}

function normalizeIdArray(value, label, defaultValue = []) {
  if (value === undefined) return [...defaultValue];
  if (!Array.isArray(value)) throw new ContractValidationError(`${label} must be an array of non-empty strings`);
  value.forEach((v, i) => assertNonEmptyString(v, `${label}[${i}]`));
  return sortStringsUtf8(value);
}

function normalizeCandidateFields(input, { allowId = true } = {}) {
  if (!isPlainObject(input)) throw new ContractValidationError('candidate must be a plain object');
  for (const key of Object.keys(input)) {
    if (!CANDIDATE_KEYS.has(key)) throw new ContractValidationError(`unknown candidate field '${key}'`);
  }
  const schema = input.schema === undefined ? CONSOLIDATION_IR_SCHEMA : input.schema;
  if (schema !== CONSOLIDATION_IR_SCHEMA) {
    throw new ContractValidationError(`schema must be '${CONSOLIDATION_IR_SCHEMA}'`);
  }
  if (!CONSOLIDATION_KINDS.includes(input.kind)) {
    throw new ContractValidationError(`kind must be one of ${CONSOLIDATION_KINDS.join(', ')}`);
  }
  assertNonEmptyString(input.statement, 'statement');
  const trustTierCap = input.trustTierCap === undefined ? 'MODEL_INFERRED' : input.trustTierCap;
  if (!TRUST_TIERS.includes(trustTierCap)) {
    throw new ContractValidationError('trustTierCap must be a valid trustTier');
  }
  const branchScope = input.branchScope === undefined ? 'main' : input.branchScope;
  assertNonEmptyString(branchScope, 'branchScope');
  const checkpointHash = input.checkpointHash === undefined ? DEFAULT_RULE_CHECKPOINT_HASH : input.checkpointHash;
  if (typeof checkpointHash !== 'string' || !/^(?:sha256:)?[0-9a-f]{64}$/.test(checkpointHash)) {
    throw new ContractValidationError('checkpointHash must be a 64-char lowercase hex SHA-256 string (optionally sha256:-prefixed)');
  }
  const status = input.status === undefined ? 'Draft' : input.status;
  if (!CONSOLIDATION_STATUSES.includes(status)) {
    throw new ContractValidationError(`status must be one of ${CONSOLIDATION_STATUSES.join(', ')}`);
  }

  const base = {
    schema,
    kind: input.kind,
    statement: input.statement,
    evidenceEventIds: normalizeIdArray(input.evidenceEventIds, 'evidenceEventIds'),
    counterexampleIds: normalizeIdArray(input.counterexampleIds, 'counterexampleIds'),
    trustTierCap,
    branchScope,
    checkpointHash,
    status
  };

  let id;
  if (allowId && input.id !== undefined) {
    assertNonEmptyString(input.id, 'id');
    if (!/^cand_[A-Za-z0-9_-]+$/.test(input.id)) {
      throw new ContractValidationError("candidate id must match 'cand_<suffix>'");
    }
    id = input.id;
  } else {
    id = `cand_${sha256Hex(stableStringify(base)).slice(0, 16)}`;
  }
  return deepCloneFrozen({ id, ...base });
}

export function createConsolidationCandidate(input = {}) {
  return normalizeCandidateFields(input, { allowId: true });
}

export function normalizeConsolidationCandidate(input = {}) {
  return normalizeCandidateFields(input, { allowId: true });
}

export function assertConsolidationCandidate(value) {
  if (!isPlainObject(value)) throw new ContractValidationError('ConsolidationCandidate must be a plain object');
  const normalized = normalizeCandidateFields(value, { allowId: true });
  if (normalized.id !== value.id) {
    throw new ContractValidationError('ConsolidationCandidate id mismatch');
  }
  // PLAN 6.4 content-addressed ids (cand_<16 hex>) must match payload hash; custom
  // non-hash suffix ids (cand_<custom>) remain allowed by the cand_<suffix> contract.
  if (/^cand_[0-9a-f]{16}$/.test(value.id)) {
    const recomputed = normalizeCandidateFields(value, { allowId: false });
    if (recomputed.id !== value.id) {
      throw new ContractValidationError('ConsolidationCandidate content-addressed id does not match payload hash');
    }
  }
  return true;
}

/**
 * Advisory 0.2-readiness check (pure; never called to auto-approve in 0.1).
 * PLAN 5.3 requires >= 2 distinct evidence events and zero unresolved counterexamples
 * before a Draft can move toward Approved.
 */
export function checkConsolidationEvidenceReadiness(candidate) {
  assertConsolidationCandidate(candidate);
  const reasons = [];
  if (candidate.evidenceEventIds.length < 2) {
    reasons.push('fewer_than_2_independent_evidence_events');
  }
  if (candidate.counterexampleIds.length > 0) {
    reasons.push('unresolved_counterexamples_present');
  }
  return deepCloneFrozen({ ready: reasons.length === 0, reasons: [...reasons] });
}

export const CONSOLIDATION_CANDIDATE_JSON_SCHEMA = Object.freeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'consolidation-candidate/v1',
  title: 'ConsolidationCandidate',
  type: 'object',
  additionalProperties: false,
  required: ['schema', 'id', 'kind', 'statement', 'evidenceEventIds', 'trustTierCap', 'branchScope', 'checkpointHash', 'status'],
  properties: {
    schema: { const: CONSOLIDATION_IR_SCHEMA },
    id: { type: 'string', pattern: '^cand_[A-Za-z0-9_-]+$' },
    kind: { enum: [...CONSOLIDATION_KINDS] },
    statement: { type: 'string', minLength: 1 },
    evidenceEventIds: { type: 'array', items: { type: 'string', minLength: 1 } },
    counterexampleIds: { type: 'array', items: { type: 'string', minLength: 1 } },
    trustTierCap: { enum: [...TRUST_TIERS] },
    branchScope: { type: 'string', minLength: 1 },
    checkpointHash: { type: 'string', pattern: '^(sha256:)?[0-9a-f]{64}$' },
    status: { enum: [...CONSOLIDATION_STATUSES] }
  }
});
