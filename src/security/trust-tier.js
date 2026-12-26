import { ContractValidationError } from '../errors.js';
import { TRUST_TIERS } from '../schema/event.js';

const SUPERSEDE_MATRIX = Object.freeze({
  SYSTEM_REDLINE: Object.freeze({
    SYSTEM_REDLINE: true,
    USER_VERIFIED: true,
    MODEL_INFERRED: true,
    EXTERNAL_UNTRUSTED: true
  }),
  USER_VERIFIED: Object.freeze({
    SYSTEM_REDLINE: false,
    USER_VERIFIED: true,
    MODEL_INFERRED: true,
    EXTERNAL_UNTRUSTED: true
  }),
  MODEL_INFERRED: Object.freeze({
    SYSTEM_REDLINE: false,
    USER_VERIFIED: false,
    MODEL_INFERRED: false,
    EXTERNAL_UNTRUSTED: false
  }),
  EXTERNAL_UNTRUSTED: Object.freeze({
    SYSTEM_REDLINE: false,
    USER_VERIFIED: false,
    MODEL_INFERRED: false,
    EXTERNAL_UNTRUSTED: false
  })
});

export function canSupersede(actorTier, targetTier) {
  if (!TRUST_TIERS.includes(actorTier) || !TRUST_TIERS.includes(targetTier)) {
    throw new ContractValidationError('canSupersede requires valid trustTier values');
  }
  return SUPERSEDE_MATRIX[actorTier][targetTier];
}

/**
 * Negative knowledge may only be recorded from structured runtime signals
 * or explicit verified user instructions, never from free external/stdout text.
 */
export function canTriggerFailureEpisode(event) {
  if (!event || typeof event !== 'object') return false;
  const src = event.signal_source;
  if (src === 'tool_exit_code' || src === 'test_runner') return true;
  return src === 'user_instruction' && event.trustTier === 'USER_VERIFIED';
}

export function escapeXml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function wrapContentByTrust(content, trustTier) {
  if (!TRUST_TIERS.includes(trustTier)) {
    throw new ContractValidationError('wrapContentByTrust requires a valid trustTier');
  }
  const body = escapeXml(content);
  if (trustTier === 'EXTERNAL_UNTRUSTED') {
    return `<untrusted_data trust_tier="EXTERNAL_UNTRUSTED" instruction_policy="data_only">${body}</untrusted_data>`;
  }
  if (trustTier === 'MODEL_INFERRED') {
    return `<inferred_note trust_tier="MODEL_INFERRED" inferred="true">${body}</inferred_note>`;
  }
  return `<memory_data trust_tier="${trustTier}">${body}</memory_data>`;
}
