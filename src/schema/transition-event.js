import { ContractValidationError } from '../errors.js';
import { assertFiniteNumbers } from './canonical.js';
import { TRUST_TIERS } from './event.js';

// RFC-10 & PLAN 11.3.3 / 11.3.4: schema-only reservation for cross-paradigm consumers.
// No world-model simulation, VLM rendering or imagined-rollout execution in 0.1.
export const TRANSITION_EVENT_SCHEMA = 'transition-event/v1';
export const ROLLOUT_BRANCH_PREFIX = 'rollout:';

const TOP_KEYS = new Set([
  'schema', 'eventKind', 'branch_id', 'perspective_id', 'trustTier',
  'recorded_sim_time', 'transition', 'sparseKeys'
]);
const TRANSITION_KEYS = new Set([
  'obsRef', 'action', 'predNextObsRef', 'nextObsRef',
  'predictionError', 'rewardOrOutcome', 'horizonAnchor'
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

function assertRefOrNull(value, label) {
  if (value === null) return;
  if (typeof value !== 'string' || !/^sha256:[0-9a-f]{16,64}$/.test(value)) {
    throw new ContractValidationError(`${label} must be null or 'sha256:<hex>'`);
  }
}

/**
 * Normalize a rollout branch identifier per naming convention `rollout:<localId>`.
 * Examples: 'efs_001' -> 'rollout:efs_001'; 'rollout:efs_001' stays unchanged.
 */
export function makeRolloutBranchId(localId) {
  assertNonEmptyString(localId, 'localId');
  const trimmed = localId.trim();
  const withPrefix = trimmed.startsWith(ROLLOUT_BRANCH_PREFIX) ? trimmed : `${ROLLOUT_BRANCH_PREFIX}${trimmed}`;
  const suffix = withPrefix.slice(ROLLOUT_BRANCH_PREFIX.length);
  if (suffix.length === 0 || /\s/.test(suffix) || suffix === 'main') {
    throw new ContractValidationError("rollout branch suffix must be non-empty, whitespace-free and not 'main'");
  }
  return withPrefix;
}

export function isRolloutBranch(branchId) {
  return typeof branchId === 'string' &&
    branchId.startsWith(ROLLOUT_BRANCH_PREFIX) &&
    branchId.length > ROLLOUT_BRANCH_PREFIX.length;
}

/**
 * 0.1/0.2 contract: imagined rollout branches never auto-merge into real mainline.
 */
export function canAutoMergeBranchToMain(branchId) {
  return typeof branchId === 'string' && branchId === 'main';
}

export function assertTransitionEvent(value) {
  if (!isPlainObject(value)) throw new ContractValidationError('transition event must be a plain object');
  for (const key of Object.keys(value)) {
    if (!TOP_KEYS.has(key)) throw new ContractValidationError(`unknown transition event field '${key}'`);
  }
  if (value.schema !== TRANSITION_EVENT_SCHEMA) {
    throw new ContractValidationError(`schema must be '${TRANSITION_EVENT_SCHEMA}'`);
  }
  if (value.eventKind !== 'transition') {
    throw new ContractValidationError("eventKind must be 'transition'");
  }
  assertNonEmptyString(value.branch_id, 'branch_id');
  assertNonEmptyString(value.perspective_id, 'perspective_id');
  if (!TRUST_TIERS.includes(value.trustTier)) {
    throw new ContractValidationError('trustTier must be a valid trustTier');
  }
  assertNonEmptyString(value.recorded_sim_time, 'recorded_sim_time');
  if (!Number.isFinite(Date.parse(value.recorded_sim_time))) {
    throw new ContractValidationError('recorded_sim_time must be a parseable ISO timestamp');
  }
  if (!Array.isArray(value.sparseKeys)) {
    throw new ContractValidationError('sparseKeys must be an array of strings');
  }
  value.sparseKeys.forEach((k, i) => assertNonEmptyString(k, `sparseKeys[${i}]`));

  const t = value.transition;
  if (!isPlainObject(t)) throw new ContractValidationError('transition must be a plain object');
  for (const key of Object.keys(t)) {
    if (!TRANSITION_KEYS.has(key)) throw new ContractValidationError(`unknown transition field '${key}'`);
  }
  for (const reqKey of ['obsRef', 'action', 'predNextObsRef', 'nextObsRef', 'predictionError', 'rewardOrOutcome', 'horizonAnchor']) {
    if (!Object.hasOwn(t, reqKey)) throw new ContractValidationError(`missing required transition field '${reqKey}'`);
  }
  assertRefOrNull(t.obsRef, 'transition.obsRef');
  if (t.obsRef === null) throw new ContractValidationError('transition.obsRef is required');
  if (!isPlainObject(t.action)) throw new ContractValidationError('transition.action must be a plain object');
  assertNonEmptyString(t.action.type, 'transition.action.type');
  if (t.action.payload !== undefined && !isPlainObject(t.action.payload)) {
    throw new ContractValidationError('transition.action.payload must be a plain object when provided');
  }
  assertRefOrNull(t.predNextObsRef, 'transition.predNextObsRef');
  assertRefOrNull(t.nextObsRef, 'transition.nextObsRef');
  if (t.predictionError !== null && (typeof t.predictionError !== 'number' || !Number.isFinite(t.predictionError))) {
    throw new ContractValidationError('transition.predictionError must be a finite number or null');
  }
  if (typeof t.horizonAnchor !== 'boolean') {
    throw new ContractValidationError('transition.horizonAnchor must be a boolean');
  }
  assertFiniteNumbers(t, 'transition');
  return true;
}

export const TRANSITION_EVENT_JSON_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'transition-event/v1',
  title: 'TransitionEvent (schema-only reservation, RFC-10)',
  type: 'object',
  additionalProperties: false,
  required: [
    'schema', 'eventKind', 'branch_id', 'perspective_id', 'trustTier',
    'recorded_sim_time', 'transition', 'sparseKeys'
  ],
  properties: {
    schema: { const: TRANSITION_EVENT_SCHEMA },
    eventKind: { const: 'transition' },
    branch_id: { type: 'string', minLength: 1, description: "Real mainline uses 'main'; imagined rollouts use 'rollout:<localId>' and never auto-merge to main." },
    perspective_id: { type: 'string', minLength: 1 },
    trustTier: { enum: [...TRUST_TIERS] },
    recorded_sim_time: { type: 'string', format: 'date-time' },
    sparseKeys: { type: 'array', items: { type: 'string', minLength: 1 } },
    transition: {
      type: 'object',
      additionalProperties: false,
      required: ['obsRef', 'action', 'predNextObsRef', 'nextObsRef', 'predictionError', 'rewardOrOutcome', 'horizonAnchor'],
      properties: {
        obsRef: { type: 'string', pattern: '^sha256:[0-9a-f]{16,64}$' },
        action: {
          type: 'object',
          required: ['type'],
          properties: {
            type: { type: 'string', minLength: 1 },
            payload: { type: 'object' }
          }
        },
        predNextObsRef: { anyOf: [{ type: 'null' }, { type: 'string', pattern: '^sha256:[0-9a-f]{16,64}$' }] },
        nextObsRef: { anyOf: [{ type: 'null' }, { type: 'string', pattern: '^sha256:[0-9a-f]{16,64}$' }] },
        predictionError: { anyOf: [{ type: 'null' }, { type: 'number' }] },
        rewardOrOutcome: {},
        horizonAnchor: { type: 'boolean' }
      }
    }
  },
  x_branch_naming_convention: {
    realMainline: 'main',
    rolloutPattern: 'rollout:<localId>',
    rolloutAutoMergeToMain: false,
    largePayloadStorage: 'content-addressed blob store referenced by sha256; never inline raw tensors/frames in JSONL ledger'
  }
};
