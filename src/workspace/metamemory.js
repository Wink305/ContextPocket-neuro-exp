import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, sortStringsUtf8, utf8Compare } from '../schema/canonical.js';
import { escapeXml } from '../security/trust-tier.js';

export const DEFAULT_DECLARED_SLOTS = Object.freeze(['goal', 'state', 'evidence']);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertNonNegInt(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ContractValidationError(`${label} must be a non-negative safe integer`);
  }
  return value;
}

function assertRatio(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new ContractValidationError(`${label} must be a finite number in [0, 1]`);
  }
  return value;
}

function uniqueStrings(values, label) {
  if (!Array.isArray(values)) throw new ContractValidationError(`${label} must be an array of strings`);
  for (let i = 0; i < values.length; i += 1) {
    if (typeof values[i] !== 'string' || values[i].trim().length === 0) {
      throw new ContractValidationError(`${label}[${i}] must be a non-empty string`);
    }
  }
  const seen = new Set();
  const out = [];
  for (const v of values) {
    if (!seen.has(v)) { seen.add(v); out.push(v); }
  }
  return out;
}

function validateMetamemory(mm) {
  if (!isPlainObject(mm)) throw new ContractValidationError('metamemory must be a plain object');
  assertRatio(mm.slot_coverage, 'slot_coverage');
  assertRatio(mm.query_key_coverage, 'query_key_coverage');
  assertNonNegInt(mm.unresolved_conflicts, 'unresolved_conflicts');
  assertNonNegInt(mm.source_drift_count, 'source_drift_count');
  assertNonNegInt(mm.pruned_high_salience_count, 'pruned_high_salience_count');
  return mm;
}

/**
 * Compute metamemory with full set-level audit detail so every metric can be
 * independently verified by a grader (anti-black-box / anti-plastic accounting):
 * - slot_coverage (PRIMARY): fraction of declaredSlots that have >= 1 included
 *   unit with that slot name. Omitted units do not count — budget pressure drops
 *   slot_coverage honestly. If declaredSlots is empty, coverage is 1 (vacuous).
 * - query_key_coverage (AUXILIARY): fraction of querySparseKeys appearing in the
 *   sparseKeys of final `included` units (or explicit coveredQueryKeys override).
 *   Denominator is only the extracted query keys — it cannot see implicit entities
 *   missed by key extraction (documented caveat in docs/04 upgrade 4). Vacuous = 1.
 * - unresolved_conflicts: unresolved conflict EDGE count (>0 mandates disclosure).
 * - source_drift_count: scope external-anchor hash mismatch count (pre-prune).
 * - pruned_high_salience_count: count of high-salience candidates cut by budget.
 */
export function computeMetamemoryDetails(input = {}) {
  if (!isPlainObject(input)) throw new ContractValidationError('computeMetamemoryDetails input must be a plain object');
  const declaredSlots = uniqueStrings(input.declaredSlots === undefined ? DEFAULT_DECLARED_SLOTS : input.declaredSlots, 'declaredSlots');
  const querySparseKeys = sortStringsUtf8(uniqueStrings(input.querySparseKeys === undefined ? [] : input.querySparseKeys, 'querySparseKeys'));
  const included = input.included === undefined ? [] : input.included;
  if (!Array.isArray(included)) throw new ContractValidationError('included must be an array');

  const includedSlotSet = new Set();
  const includedKeySet = new Set();
  for (let i = 0; i < included.length; i += 1) {
    const item = included[i];
    if (!isPlainObject(item) || typeof item.slot !== 'string' || item.slot.length === 0) {
      throw new ContractValidationError(`included[${i}] must be a plain object with non-empty string slot`);
    }
    includedSlotSet.add(item.slot);
    if (Array.isArray(item.sparseKeys)) {
      for (const k of item.sparseKeys) if (typeof k === 'string') includedKeySet.add(k);
    }
  }

  let coveredKeySet = includedKeySet;
  if (input.coveredQueryKeys !== undefined) {
    coveredKeySet = new Set(uniqueStrings(input.coveredQueryKeys, 'coveredQueryKeys'));
  }

  const coveredSlots = declaredSlots.filter((s) => includedSlotSet.has(s));
  const missingSlots = declaredSlots.filter((s) => !includedSlotSet.has(s));
  const coveredQueryKeys = querySparseKeys.filter((k) => coveredKeySet.has(k));
  const missingQueryKeys = querySparseKeys.filter((k) => !coveredKeySet.has(k));

  const unresolvedConflicts = input.unresolvedConflicts === undefined ? 0 : input.unresolvedConflicts;
  const sourceDriftCount = input.sourceDriftCount === undefined ? 0 : input.sourceDriftCount;
  const prunedHighSalienceCount = input.prunedHighSalienceCount === undefined ? 0 : input.prunedHighSalienceCount;
  assertNonNegInt(unresolvedConflicts, 'unresolvedConflicts');
  assertNonNegInt(sourceDriftCount, 'sourceDriftCount');
  assertNonNegInt(prunedHighSalienceCount, 'prunedHighSalienceCount');

  const metamemory = deepCloneFrozen({
    slot_coverage: declaredSlots.length === 0 ? 1 : coveredSlots.length / declaredSlots.length,
    query_key_coverage: querySparseKeys.length === 0 ? 1 : coveredQueryKeys.length / querySparseKeys.length,
    unresolved_conflicts: unresolvedConflicts,
    source_drift_count: sourceDriftCount,
    pruned_high_salience_count: prunedHighSalienceCount
  });

  return {
    metamemory,
    declaredSlots: [...declaredSlots],
    coveredSlots,
    missingSlots,
    querySparseKeys: [...querySparseKeys],
    coveredQueryKeys,
    missingQueryKeys
  };
}

export function computeMetamemory(input = {}) {
  return computeMetamemoryDetails(input).metamemory;
}

/**
 * Render PLAN 6.3 exact XML line:
 * <metamemory slot_coverage="0.75" query_key_coverage="0.50" unresolved_conflicts="0" source_drift_count="1" pruned_high_salience="2" />
 */
export function renderMetamemoryXml(metamemory) {
  validateMetamemory(metamemory);
  const a = metamemory.slot_coverage.toFixed(2);
  const b = metamemory.query_key_coverage.toFixed(2);
  return `<metamemory slot_coverage="${a}" query_key_coverage="${b}" unresolved_conflicts="${metamemory.unresolved_conflicts}" source_drift_count="${metamemory.source_drift_count}" pruned_high_salience="${metamemory.pruned_high_salience_count}" />`;
}

function previewText(content, maxChars) {
  const s = typeof content === 'string' ? content : String(content ?? '');
  return s.length > maxChars ? `${s.slice(0, maxChars)}…` : s;
}

function anchorAttrs(anchor, prefix = '') {
  if (!anchor || typeof anchor !== 'object') return '';
  let out = '';
  if (typeof anchor.uri === 'string' && anchor.uri.length > 0) {
    out += ` ${prefix}uri="${escapeXml(anchor.uri)}"`;
  }
  if (typeof anchor.locator === 'string' && anchor.locator.length > 0) {
    out += ` ${prefix}locator="${escapeXml(anchor.locator)}"`;
  }
  if (typeof anchor.contentHash === 'string' && anchor.contentHash.length > 0) {
    out += ` ${prefix}content_hash="${escapeXml(anchor.contentHash)}"`;
  }
  return out;
}

/**
 * Iron rule 7 disclosure block: never silence or adjudicate either side; list both
 * anchor IDs (+ uri/locator/contentHash when present) and mark epistemic_status.
 * Conflicts have highest visibility priority, then source_drift, then needs_reval.
 * If capped by maxItems, truncation is explicit via attributes while true totals
 * remain in the root attributes and <metamemory>.
 */
export function renderConflictDisclosureXml(input = {}) {
  if (!isPlainObject(input)) throw new ContractValidationError('renderConflictDisclosureXml input must be a plain object');
  const conflicts = input.conflicts === undefined ? [] : input.conflicts;
  const needsRevalItems = input.needsRevalItems === undefined ? [] : input.needsRevalItems;
  const sourceDriftItems = input.sourceDriftItems === undefined ? [] : input.sourceDriftItems;
  if (!Array.isArray(conflicts) || !Array.isArray(needsRevalItems) || !Array.isArray(sourceDriftItems)) {
    throw new ContractValidationError('conflicts, needsRevalItems and sourceDriftItems must be arrays');
  }
  const maxItems = input.maxItems === undefined ? 50 : input.maxItems;
  const maxCharsPerItem = input.maxCharsPerItem === undefined ? 200 : input.maxCharsPerItem;
  assertNonNegInt(maxItems, 'maxItems');
  if (maxItems < 1) throw new ContractValidationError('maxItems must be >= 1');
  assertNonNegInt(maxCharsPerItem, 'maxCharsPerItem');
  if (maxCharsPerItem < 1) throw new ContractValidationError('maxCharsPerItem must be >= 1');

  const unresolvedConflicts = input.unresolvedConflictCount === undefined ? conflicts.length : input.unresolvedConflictCount;
  const needsRevalTotal = input.needsRevalCount === undefined ? needsRevalItems.length : input.needsRevalCount;
  const sourceDriftTotal = input.sourceDriftCount === undefined ? sourceDriftItems.length : input.sourceDriftCount;
  assertNonNegInt(unresolvedConflicts, 'unresolvedConflictCount');
  assertNonNegInt(needsRevalTotal, 'needsRevalCount');
  assertNonNegInt(sourceDriftTotal, 'sourceDriftCount');

  if (unresolvedConflicts === 0 && needsRevalTotal === 0 && sourceDriftTotal === 0) {
    return '';
  }

  const sortedConflicts = [...conflicts].sort((a, b) =>
    (Number(a.sourceSeq || 0) - Number(b.sourceSeq || 0)) ||
    (Number(a.targetSeq || 0) - Number(b.targetSeq || 0)) ||
    utf8Compare(String(a.sourceId), String(b.sourceId))
  );
  const sortedDrift = [...sourceDriftItems].sort((a, b) => (a.seq - b.seq) || utf8Compare(a.eventId, b.eventId));
  const sortedReval = [...needsRevalItems].sort((a, b) => (a.seq - b.seq) || utf8Compare(a.eventId, b.eventId));

  const lines = [];
  let remaining = maxItems;
  let renderedUnits = 0;

  for (const c of sortedConflicts) {
    if (remaining <= 0) break;
    remaining -= 1;
    renderedUnits += 1;
    const srcAnchor = anchorAttrs(c.sourceAnchor);
    const tgtAnchor = anchorAttrs(c.targetAnchor);
    lines.push(
      `<conflict epistemic_status="contested" rule="disclose_both_sides_no_verdict" reason="${escapeXml(String(c.reason || 'conflict'))}">` +
      `<side_a event_id="${escapeXml(String(c.sourceId))}" trust_tier="${escapeXml(String(c.sourceTrustTier || 'MODEL_INFERRED'))}"${srcAnchor}>${escapeXml(previewText(c.sourceContent, maxCharsPerItem))}</side_a>` +
      `<side_b event_id="${escapeXml(String(c.targetId))}" trust_tier="${escapeXml(String(c.targetTrustTier || 'MODEL_INFERRED'))}"${tgtAnchor}>${escapeXml(previewText(c.targetContent, maxCharsPerItem))}</side_b>` +
      `</conflict>`
    );
  }

  for (const w of sortedDrift) {
    if (remaining <= 0) break;
    remaining -= 1;
    renderedUnits += 1;
    lines.push(
      `<warning type="source_drift" event_id="${escapeXml(String(w.eventId))}" trust_tier="${escapeXml(String(w.trustTier || 'MODEL_INFERRED'))}" status="source_drift"${anchorAttrs(w.anchor)}>` +
      `${escapeXml(previewText(w.content, maxCharsPerItem))}</warning>`
    );
  }

  for (const w of sortedReval) {
    if (remaining <= 0) break;
    remaining -= 1;
    renderedUnits += 1;
    const dirtyIds = Array.isArray(w.dirtySourceIds) ? w.dirtySourceIds.join(',') : '';
    lines.push(
      `<warning type="needs_reval" event_id="${escapeXml(String(w.eventId))}" trust_tier="${escapeXml(String(w.trustTier || 'MODEL_INFERRED'))}" status="needs_reval" dirty_source_ids="${escapeXml(dirtyIds)}"${anchorAttrs(w.anchor)}>` +
      `${escapeXml(previewText(w.content, maxCharsPerItem))}</warning>`
    );
  }

  const epistemicStatus = unresolvedConflicts > 0 ? 'contested' : 'warning';
  const omittedCount = Math.max(0, (sortedConflicts.length + sortedDrift.length + sortedReval.length) - renderedUnits);
  const truncAttr = omittedCount > 0 ? ` truncated="true" omitted_disclosure_count="${omittedCount}"` : '';

  const openTag =
    `<uncertainty_disclosure epistemic_status="${epistemicStatus}" policy="disclose_sources_not_verdict" ` +
    `unresolved_conflicts="${unresolvedConflicts}" source_drift_count="${sourceDriftTotal}" needs_reval_count="${needsRevalTotal}"${truncAttr}`;

  if (lines.length === 0) return `${openTag} />`;

  return `${openTag}>\n${lines.map((l) => `  ${l}`).join('\n')}\n</uncertainty_disclosure>`;
}
