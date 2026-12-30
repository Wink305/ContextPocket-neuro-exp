// SourceTag orthogonal output primitive (docs/13 §2, PLAN §3.6).
// Monotone provenance lattice: USER_VERIFIED / DIRECT_LEDGER > NREM_ABSTRACT
// > REM_BRIDGE > ANALOGY. Derived / sleep-constructed nodes may only keep or
// LOWER their SourceTag; upgrading a derived node to direct ledger fact is a
// contract violation ("血缘只降不升"). Pure deterministic, zero I/O.

import { ContractValidationError } from '../errors.js';

export const SOURCE_TAG_SCHEMA = 'source-tag/v1';

/** All valid SourceTag labels in canonical declaration order. */
export const SOURCE_TAGS = Object.freeze([
  'USER_VERIFIED',
  'DIRECT_LEDGER',
  'NREM_ABSTRACT',
  'REM_BRIDGE',
  'ANALOGY'
]);

/** Monotone rank: higher = closer to direct evidence. */
export const SOURCE_TAG_RANK = Object.freeze({
  USER_VERIFIED: 4,
  DIRECT_LEDGER: 4,
  NREM_ABSTRACT: 3,
  REM_BRIDGE: 2,
  ANALOGY: 1
});

export function isSourceTag(tag) {
  return typeof tag === 'string' && Object.prototype.hasOwnProperty.call(SOURCE_TAG_RANK, tag);
}

export function assertSourceTag(tag, label = 'sourceTag') {
  if (!isSourceTag(tag)) {
    throw new ContractValidationError(`${label} must be one of ${SOURCE_TAGS.join(', ')}`);
  }
  return tag;
}

export function sourceTagRank(tag) {
  assertSourceTag(tag);
  return SOURCE_TAG_RANK[tag];
}

/**
 * True only when `to` is the same tag or strictly lower in the lattice.
 * Relabeling between the two top-tier tags (USER_VERIFIED <-> DIRECT_LEDGER)
 * is not a downgrade and is rejected.
 */
export function canDowngradeSourceTag(from, to) {
  assertSourceTag(from, 'from');
  assertSourceTag(to, 'to');
  if (from === to) return true;
  return SOURCE_TAG_RANK[to] < SOURCE_TAG_RANK[from];
}

export function assertSourceTagDowngrade(from, to) {
  assertSourceTag(from, 'from');
  assertSourceTag(to, 'to');
  if (!canDowngradeSourceTag(from, to)) {
    throw new ContractValidationError(`SourceTag may only stay or downgrade: ${from} -> ${to} is an upgrade`);
  }
  return to;
}

/** Re-label a node only downward (or unchanged); upgrades throw. */
export function downgradeSourceTag(from, to) {
  return assertSourceTagDowngrade(from, to);
}

/**
 * Clamp a tag to a ceiling tag (for example NREM_ABSTRACT for sleep folds):
 * tags already at or below the ceiling are returned unchanged, higher tags are
 * downgraded to the ceiling. Never upgrades.
 */
export function capSourceTag(tag, ceilingTag) {
  assertSourceTag(tag, 'tag');
  assertSourceTag(ceilingTag, 'ceilingTag');
  if (SOURCE_TAG_RANK[tag] <= SOURCE_TAG_RANK[ceilingTag]) return tag;
  return assertSourceTagDowngrade(tag, ceilingTag);
}

/**
 * Combine several input tags: the derived result is the lowest-ranked input
 * (ties broken deterministically by UTF-8 byte order), so synthesis can never
 * exceed any of its inputs.
 */
export function combineSourceTags(tags) {
  if (!Array.isArray(tags) || tags.length === 0) {
    throw new ContractValidationError('combineSourceTags requires a non-empty array of SourceTags');
  }
  let best = null;
  for (const tag of tags) {
    assertSourceTag(tag);
    if (best === null) {
      best = tag;
    } else if (SOURCE_TAG_RANK[tag] < SOURCE_TAG_RANK[best]) {
      best = tag;
    } else if (SOURCE_TAG_RANK[tag] === SOURCE_TAG_RANK[best] && tag < best) {
      best = tag;
    }
  }
  return best;
}

/** Derive a node tag from inputs and clamp it to an explicit ceiling. */
export function deriveSourceTag(inputTags, { cap } = {}) {
  const combined = combineSourceTags(inputTags);
  return cap === undefined ? combined : capSourceTag(combined, cap);
}

/** Map a ledger event to its direct SourceTag (redline is USER_VERIFIED). */
export function ledgerEventSourceTag(event) {
  if (event === null || typeof event !== 'object' || typeof event.trustTier !== 'string') {
    throw new ContractValidationError('ledgerEventSourceTag requires a ledger event with trustTier');
  }
  return event.trustTier === 'USER_VERIFIED' ? 'USER_VERIFIED' : 'DIRECT_LEDGER';
}

/** Assert an update never raises the provenance rank. */
export function assertNoSourceUpgrade(previousTag, nextTag, label = 'sourceTag') {
  assertSourceTag(previousTag, `${label}.previous`);
  assertSourceTag(nextTag, `${label}.next`);
  if (SOURCE_TAG_RANK[nextTag] > SOURCE_TAG_RANK[previousTag]) {
    throw new ContractValidationError(`SourceTag upgrade forbidden at ${label}: ${previousTag} -> ${nextTag}`);
  }
  return nextTag;
}
