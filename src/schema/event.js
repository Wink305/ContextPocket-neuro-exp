import { ContractValidationError } from '../errors.js';
import { assertFiniteNumbers, sha256Hex, sortStringsUtf8, stableStringify } from './canonical.js';

export const EVENT_SCHEMA = 'memory-event/v1';
export const TRUST_TIERS = Object.freeze(['SYSTEM_REDLINE', 'USER_VERIFIED', 'MODEL_INFERRED', 'EXTERNAL_UNTRUSTED']);
export const SIGNAL_SOURCES = Object.freeze(['user_instruction', 'tool_exit_code', 'test_runner', 'assistant_inference', 'external_text']);
export const COGNITIVE_MODES = Object.freeze(['M0_REFLEX', 'M1_ROUTINE', 'M2_DEEP_FOCUS']);
export const EVENT_KINDS = Object.freeze(['episode', 'claim', 'failure_episode', 'redline', 'assistant_note', 'tool_result']);
export const FAILURE_SOURCE_KINDS = Object.freeze(['exit_code', 'test_runner', 'user_instruction']);
export const ANCHOR_KINDS = Object.freeze(['none', 'external_current', 'external_versioned', 'episodic']);
export const ACTOR_ROLES = Object.freeze(['user', 'lead_agent', 'sub_agent', 'reviewer', 'system']);
export const EVENT_VISIBILITIES = Object.freeze(['private_agent', 'task_lease', 'team_shared']);
export const CONSENT_DOMAINS = Object.freeze(['local_only', 'repo_team', 'redacted_export']);
export const EVENT_EXTENSION_FIELDS = Object.freeze([
  'actorId', 'actorRole', 'sessionId', 'parentSessionId', 'visibility', 'leaseId',
  'causalParents', 'consentDomain', 'eventTime', 'ingestTime'
]);

const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const DRAFT_FIELDS = new Set([
  'schema', 'kind', 'content', 'branch_id', 'perspective_id', 'scope',
  'trustTier', 'signal_source', 'cognitive_mode', 'encoding_gain',
  'recorded_sim_time', 'occurred_sim_time', 'validFrom', 'validTo',
  'sparseKeys', 'supersedesIds', 'provenance', 'anchor', 'failure',
  ...EVENT_EXTENSION_FIELDS
]);

const FULL_EVENT_FIELDS = new Set([...DRAFT_FIELDS, 'id', 'seq']);

const DEFAULT_TRUST_BY_SOURCE = Object.freeze({
  user_instruction: 'USER_VERIFIED',
  tool_exit_code: 'USER_VERIFIED',
  test_runner: 'USER_VERIFIED',
  assistant_inference: 'MODEL_INFERRED',
  external_text: 'EXTERNAL_UNTRUSTED'
});

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertPlainObject(value, label) {
  if (!isPlainObject(value)) {
    throw new ContractValidationError(`${label} must be a plain object`);
  }
}

function assertKnownKeys(obj, allowedSet, label) {
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      throw new ContractValidationError(`Unknown field '${key}' in ${label}`);
    }
  }
}

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ContractValidationError(`${label} must be a non-empty string`);
  }
  return value;
}

function normalizeIso(value, label) {
  assertNonEmptyString(value, label);
  if (!ISO_PATTERN.test(value)) {
    throw new ContractValidationError(`${label} must be an ISO-8601 timestamp string`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new ContractValidationError(`${label} is not a parseable timestamp`);
  }
  return new Date(ms).toISOString();
}

function stringArraySorted(value, label, { defaultValue = [] } = {}) {
  if (value === undefined) return [...defaultValue];
  if (!Array.isArray(value)) {
    throw new ContractValidationError(`${label} must be an array of strings`);
  }
  for (let i = 0; i < value.length; i += 1) {
    assertNonEmptyString(value[i], `${label}[${i}]`);
  }
  return sortStringsUtf8(value);
}

export function computeEventId({ seq, branch_id, perspective_id, content, recorded_sim_time }) {
  const canonical = stableStringify({ seq, branch_id, perspective_id, content, recorded_sim_time });
  return `evt_${sha256Hex(canonical).slice(0, 16)}`;
}

/**
 * Validate and fill defaults for a memory-event/v1 draft.
 * Drafts must not carry caller-assigned id or seq. Returns a new canonical object.
 */
export function normalizeEventDraft(input, { previousEventId = null } = {}) {
  assertPlainObject(input, 'event draft');
  assertKnownKeys(input, DRAFT_FIELDS, 'event draft');
  if (previousEventId !== null) assertNonEmptyString(previousEventId, 'previousEventId');

  const schema = input.schema === undefined ? EVENT_SCHEMA : input.schema;
  if (schema !== EVENT_SCHEMA) {
    throw new ContractValidationError(`schema must be '${EVENT_SCHEMA}'`);
  }

  if (!EVENT_KINDS.includes(input.kind)) {
    throw new ContractValidationError(`kind must be one of ${EVENT_KINDS.join(', ')}`);
  }
  const kind = input.kind;

  assertNonEmptyString(input.content, 'content');
  const content = input.content;

  if (input.signal_source === undefined || !SIGNAL_SOURCES.includes(input.signal_source)) {
    throw new ContractValidationError(`signal_source must be one of ${SIGNAL_SOURCES.join(', ')} (free stdout text uses external_text)`);
  }
  const signal_source = input.signal_source;

  const trustTier = input.trustTier === undefined ? DEFAULT_TRUST_BY_SOURCE[signal_source] : input.trustTier;
  if (!TRUST_TIERS.includes(trustTier)) {
    throw new ContractValidationError(`trustTier must be one of ${TRUST_TIERS.join(', ')}`);
  }

  if (kind === 'redline' && (trustTier !== 'SYSTEM_REDLINE' || signal_source !== 'user_instruction')) {
    throw new ContractValidationError("kind 'redline' requires trustTier 'SYSTEM_REDLINE' and signal_source 'user_instruction'");
  }
  // Free-text tool output (including stdout) can never masquerade as verified authority.
  if (kind === 'tool_result' && signal_source === 'external_text' && trustTier !== 'EXTERNAL_UNTRUSTED') {
    throw new ContractValidationError("kind 'tool_result' with signal_source 'external_text' must keep trustTier 'EXTERNAL_UNTRUSTED'");
  }

  const branch_id = input.branch_id === undefined ? 'main' : input.branch_id;
  const perspective_id = input.perspective_id === undefined ? 'global' : input.perspective_id;
  assertNonEmptyString(branch_id, 'branch_id');
  assertNonEmptyString(perspective_id, 'perspective_id');

  assertPlainObject(input.scope, 'scope');
  assertKnownKeys(input.scope, new Set(['project_id', 'env_tags']), 'scope');
  assertNonEmptyString(input.scope.project_id, 'scope.project_id');
  const env_tags = stringArraySorted(input.scope.env_tags, 'scope.env_tags');
  const scope = { project_id: input.scope.project_id, env_tags };

  const cognitive_mode = input.cognitive_mode === undefined ? 'M1_ROUTINE' : input.cognitive_mode;
  if (!COGNITIVE_MODES.includes(cognitive_mode)) {
    throw new ContractValidationError(`cognitive_mode must be one of ${COGNITIVE_MODES.join(', ')}`);
  }

  const encoding_gain = input.encoding_gain === undefined ? 0.5 : input.encoding_gain;
  if (typeof encoding_gain !== 'number' || !Number.isFinite(encoding_gain) || encoding_gain < 0 || encoding_gain > 1) {
    throw new ContractValidationError('encoding_gain must be a finite number in [0, 1]');
  }

  const recorded_sim_time = normalizeIso(input.recorded_sim_time, 'recorded_sim_time');
  const occurred_sim_time = input.occurred_sim_time === undefined || input.occurred_sim_time === null
    ? null
    : normalizeIso(input.occurred_sim_time, 'occurred_sim_time');
  const validFrom = input.validFrom === undefined ? recorded_sim_time : normalizeIso(input.validFrom, 'validFrom');
  if (input.validTo !== undefined && input.validTo !== null) {
    throw new ContractValidationError('validTo on ledger events must always be null; window closing lives in derived state');
  }
  const validTo = null;

  const sparseKeys = stringArraySorted(input.sparseKeys, 'sparseKeys');
  const supersedesIds = stringArraySorted(input.supersedesIds, 'supersedesIds');

  const provenanceInput = input.provenance === undefined ? {} : input.provenance;
  assertPlainObject(provenanceInput, 'provenance');
  assertKnownKeys(provenanceInput, new Set(['sourceTurn', 'parentIds', 'derivedFrom', 'toolCallId']), 'provenance');
  const sourceTurn = provenanceInput.sourceTurn === undefined ? 0 : provenanceInput.sourceTurn;
  if (!Number.isSafeInteger(sourceTurn) || sourceTurn < 0) {
    throw new ContractValidationError('provenance.sourceTurn must be a non-negative integer');
  }
  const parentIds = stringArraySorted(provenanceInput.parentIds, 'provenance.parentIds');
  const derivedFrom = stringArraySorted(provenanceInput.derivedFrom, 'provenance.derivedFrom');
  let toolCallId = null;
  if (provenanceInput.toolCallId !== undefined && provenanceInput.toolCallId !== null) {
    assertNonEmptyString(provenanceInput.toolCallId, 'provenance.toolCallId');
    toolCallId = provenanceInput.toolCallId;
  }
  const provenance = { sourceTurn, parentIds, derivedFrom, toolCallId };

  const anchorInput = input.anchor === undefined ? {} : input.anchor;
  assertPlainObject(anchorInput, 'anchor');
  assertKnownKeys(anchorInput, new Set(['kind', 'uri', 'locator', 'contentHash', 'revision']), 'anchor');
  const anchorKind = anchorInput.kind === undefined ? 'none' : anchorInput.kind;
  if (!ANCHOR_KINDS.includes(anchorKind)) {
    throw new ContractValidationError(`anchor.kind must be one of ${ANCHOR_KINDS.join(', ')}`);
  }
  const anchorOptional = (key) => {
    const v = anchorInput[key];
    if (v === undefined || v === null) return null;
    assertNonEmptyString(v, `anchor.${key}`);
    return v;
  };
  const uri = anchorOptional('uri');
  const locator = anchorOptional('locator');
  const contentHash = anchorOptional('contentHash');
  const revision = anchorOptional('revision');
  if (anchorKind === 'none') {
    if (uri !== null || locator !== null || contentHash !== null || revision !== null) {
      throw new ContractValidationError("anchor subfields must all be null when anchor.kind is 'none'");
    }
  } else if (uri === null) {
    throw new ContractValidationError("anchor.uri is required when anchor.kind is not 'none'");
  }
  const anchor = { kind: anchorKind, uri, locator, contentHash, revision };

  let failure = null;
  if (kind === 'failure_episode') {
    assertPlainObject(input.failure, 'failure (required for failure_episode)');
    assertKnownKeys(
      input.failure,
      new Set(['trigger_signature', 'failure_source_kind', 'observed_symptom', 'inferred_cause', 'scope_hash']),
      'failure'
    );
    assertNonEmptyString(input.failure.trigger_signature, 'failure.trigger_signature');
    const failureSource = input.failure.failure_source_kind;
    if (!FAILURE_SOURCE_KINDS.includes(failureSource)) {
      throw new ContractValidationError(`failure.failure_source_kind must be one of ${FAILURE_SOURCE_KINDS.join(', ')}`);
    }
    if (typeof input.failure.observed_symptom !== 'string') {
      throw new ContractValidationError('failure.observed_symptom must be a string');
    }
    const inferredCause = input.failure.inferred_cause === undefined || input.failure.inferred_cause === null
      ? null
      : input.failure.inferred_cause;
    if (inferredCause !== null && typeof inferredCause !== 'string') {
      throw new ContractValidationError('failure.inferred_cause must be a string or null');
    }
    assertNonEmptyString(input.failure.scope_hash, 'failure.scope_hash');

    if (failureSource === 'user_instruction' && (signal_source !== 'user_instruction' || trustTier !== 'USER_VERIFIED')) {
      throw new ContractValidationError("failure_source_kind 'user_instruction' requires signal_source 'user_instruction' and trustTier 'USER_VERIFIED'");
    }
    if (failureSource === 'exit_code' && signal_source !== 'tool_exit_code') {
      throw new ContractValidationError("failure_source_kind 'exit_code' requires signal_source 'tool_exit_code'");
    }
    if (failureSource === 'test_runner' && signal_source !== 'test_runner') {
      throw new ContractValidationError("failure_source_kind 'test_runner' requires signal_source 'test_runner'");
    }

    failure = {
      trigger_signature: input.failure.trigger_signature,
      failure_source_kind: failureSource,
      observed_symptom: input.failure.observed_symptom,
      inferred_cause: inferredCause,
      scope_hash: input.failure.scope_hash
    };
  } else if (input.failure !== undefined && input.failure !== null) {
    throw new ContractValidationError("failure must be null unless kind is 'failure_episode'");
  }

  const actorId = input.actorId === undefined ? 'default_agent' : input.actorId;
  assertNonEmptyString(actorId, 'actorId');
  const actorRole = input.actorRole === undefined ? 'lead_agent' : input.actorRole;
  if (!ACTOR_ROLES.includes(actorRole)) {
    throw new ContractValidationError(`actorRole must be one of ${ACTOR_ROLES.join(', ')}`);
  }
  const sessionId = input.sessionId === undefined ? 's_0' : input.sessionId;
  assertNonEmptyString(sessionId, 'sessionId');
  let parentSessionId = null;
  if (input.parentSessionId !== undefined && input.parentSessionId !== null) {
    assertNonEmptyString(input.parentSessionId, 'parentSessionId');
    parentSessionId = input.parentSessionId;
  }
  const visibility = input.visibility === undefined ? 'team_shared' : input.visibility;
  if (!EVENT_VISIBILITIES.includes(visibility)) {
    throw new ContractValidationError(`visibility must be one of ${EVENT_VISIBILITIES.join(', ')}`);
  }
  let leaseId = null;
  if (input.leaseId !== undefined && input.leaseId !== null) {
    assertNonEmptyString(input.leaseId, 'leaseId');
    leaseId = input.leaseId;
  }
  const causalParents = input.causalParents === undefined
    ? (previousEventId === null ? [] : [previousEventId])
    : stringArraySorted(input.causalParents, 'causalParents');
  const consentDomain = input.consentDomain === undefined ? 'local_only' : input.consentDomain;
  if (!CONSENT_DOMAINS.includes(consentDomain)) {
    throw new ContractValidationError(`consentDomain must be one of ${CONSENT_DOMAINS.join(', ')}`);
  }
  const eventTime = input.eventTime === undefined
    ? (occurred_sim_time === null ? recorded_sim_time : occurred_sim_time)
    : normalizeIso(input.eventTime, 'eventTime');
  const ingestTime = input.ingestTime === undefined ? recorded_sim_time : normalizeIso(input.ingestTime, 'ingestTime');

  const draft = {
    schema,
    kind,
    content,
    branch_id,
    perspective_id,
    scope,
    trustTier,
    signal_source,
    cognitive_mode,
    encoding_gain,
    recorded_sim_time,
    occurred_sim_time,
    validFrom,
    validTo,
    sparseKeys,
    supersedesIds,
    provenance,
    anchor,
    failure,
    actorId,
    actorRole,
    sessionId,
    parentSessionId,
    visibility,
    leaseId,
    causalParents,
    consentDomain,
    eventTime,
    ingestTime
  };
  assertFiniteNumbers(draft);
  return draft;
}

/**
 * Validate a full persisted MemoryEvent (including assigned seq and id).
 * Throws ContractValidationError on any contract violation.
 */
export function assertMemoryEvent(event) {
  assertPlainObject(event, 'MemoryEvent');
  assertKnownKeys(event, FULL_EVENT_FIELDS, 'MemoryEvent');
  if (!Number.isSafeInteger(event.seq) || event.seq < 1) {
    throw new ContractValidationError('MemoryEvent.seq must be a positive safe integer');
  }
  if (typeof event.id !== 'string' || !/^evt_[0-9a-f]{16}$/.test(event.id)) {
    throw new ContractValidationError('MemoryEvent.id must match evt_<16 lowercase hex>');
  }
  const draft = {};
  for (const key of Object.keys(event)) {
    if (key !== 'id' && key !== 'seq') draft[key] = event[key];
  }
  const normalized = normalizeEventDraft(draft);
  if (normalized.supersedesIds.includes(event.id)) {
    throw new ContractValidationError('supersedesIds must not contain the event itself');
  }
  return true;
}
