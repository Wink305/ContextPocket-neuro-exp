import { BudgetViolationError, ContractValidationError } from '../errors.js';
import { deepCloneFrozen, sortStringsUtf8, utf8Compare } from '../schema/canonical.js';
import { TRUST_TIERS } from '../schema/event.js';
import { escapeXml, wrapContentByTrust } from '../security/trust-tier.js';
import { createBudgetProfile } from '../router/effort-router.js';
import { extractSparseKeysFromText, normalizeScope, recall } from '../retrieve/recall.js';
import {
  DEFAULT_DECLARED_SLOTS,
  computeMetamemoryDetails,
  renderConflictDisclosureXml,
  renderMetamemoryXml
} from './metamemory.js';
import { computeFokSignals, resolveFokPolicy, sortFokIds } from './fok.js';

export const DEFAULT_POINTER_SUMMARY_MAX_CHARS = 160;
export const S4_CUSTOM_SLOT_BUDGET_RATIO = 0.1;

/**
 * S4 plugin custom-slot combined token cap (docs/06 section 5): <= 10% of B,
 * rounded down to a multiple of 10 (4096 -> 400 tokens, 2048 -> 200 tokens).
 */
export function computeS4BudgetCap(budgetTokens) {
  if (!Number.isSafeInteger(budgetTokens) || budgetTokens <= 0) {
    throw new ContractValidationError('budgetTokens must be a positive safe integer');
  }
  return Math.floor((budgetTokens * S4_CUSTOM_SLOT_BUDGET_RATIO) / 10) * 10;
}

// Slots that S4 plugin proposals may never write into (RFC-11 / docs/09 3.4 check 4).
export const S4_PROTECTED_SLOTS = Object.freeze([
  'goal', 'metamemory', 'pinned', 'pinned_redlines', 'pinned_variables',
  'redline', 'redlines', 'sensory', 'sensory_buffer', 'state', 'uncertainty_disclosure'
]);

const S4_PROTECTED_SET = new Set(S4_PROTECTED_SLOTS);
const TRUST_RANK = Object.freeze({
  SYSTEM_REDLINE: 3,
  USER_VERIFIED: 2,
  MODEL_INFERRED: 1,
  EXTERNAL_UNTRUSTED: 0
});
const SLOT_RANK = Object.freeze({ custom: 0, evidence: 1, state: 2 });

const WS_CHAR = /^\s$/u;
const isCjkPunctOrFullwidth = (code) => (code >= 0x3000 && code <= 0x303F) || (code >= 0xFF00 && code <= 0xFFEF);
const isCjk = (code) => (code >= 0x3400 && code <= 0x4DBF) || (code >= 0x4E00 && code <= 0x9FFF);
const isAsciiAlnum = (code) => (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Deterministic zero-dependency conservative token estimator (no model calls):
 * - CJK ideographs: 1.25 tokens/char (common CJK chars are ~1 token in cl100k/o200k)
 * - CJK punctuation / fullwidth forms: 1.0 token/char
 * - ASCII alphanumeric/underscore runs: ceil(runLength / 3.5) per run
 * - newlines: 0.5, spaces/tabs/other whitespace: 0.2, other symbols/punctuation: 0.5
 * Result is ceil(total). It is an APPROXIMATION: compile() measures every full
 * candidate frame with `input.countTokens` (default estimateTokens) and never
 * assumes token additivity. Callers can inject an exact model tokenizer via
 * input.countTokens to enforce the real tokenizer's hard budget ceiling.
 */
export function estimateTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  let total = 0;
  let runLen = 0;
  const flushRun = () => {
    if (runLen > 0) {
      total += Math.ceil(runLen / 3.5);
      runLen = 0;
    }
  };

  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (isAsciiAlnum(code)) {
      runLen += 1;
      continue;
    }
    flushRun();
    if (ch === '\n') total += 0.5;
    else if (WS_CHAR.test(ch)) total += 0.2;
    else if (isCjk(code)) total += 1.25;
    else if (isCjkPunctOrFullwidth(code)) total += 1.0;
    else total += 0.5;
  }
  flushRun();
  return Math.ceil(total);
}

function makeMeasureFn(customCountTokens) {
  if (customCountTokens !== undefined && typeof customCountTokens !== 'function') {
    throw new ContractValidationError('input.countTokens must be a function when provided');
  }
  const fn = customCountTokens || estimateTokens;
  return (text) => {
    const raw = fn(text);
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
      throw new ContractValidationError(`countTokens must return a non-negative finite number, got ${String(raw)}`);
    }
    return Math.ceil(raw);
  };
}

function throwBudgetViolation(message, info) {
  const err = new BudgetViolationError(message);
  err.budgetTokens = info.budgetTokens;
  err.requiredTokens = info.requiredTokens;
  err.details = deepCloneFrozen(info);
  throw err;
}

function normalizePinnedList(rawList) {
  const base = createBudgetProfile({ pinnedVariables: rawList || [] }).pinnedVariables;
  const seen = new Set();
  const out = [];
  for (const p of base) {
    const k = JSON.stringify([p.key, p.value]);
    if (!seen.has(k)) { seen.add(k); out.push(p); }
  }
  out.sort((a, b) => utf8Compare(a.key, b.key) || utf8Compare(a.value, b.value));
  return out;
}

function deterministicExcerpt(text, maxChars) {
  const s = String(text || '').trim();
  if (s.length <= maxChars) return s;
  const slice = s.slice(0, maxChars);
  const sentenceEnd = Math.max(slice.lastIndexOf('。'), slice.lastIndexOf('. '), slice.lastIndexOf('；'), slice.lastIndexOf('; '));
  if (sentenceEnd >= Math.floor(maxChars * 0.4)) {
    return slice.slice(0, sentenceEnd + 1);
  }
  return `${slice}…`;
}

function normalizeAnchor(anchor) {
  const a = isPlainObject(anchor) ? anchor : {};
  const strOrNull = (v) => (typeof v === 'string' && v.length > 0 ? v : null);
  const kind = typeof a.kind === 'string' ? a.kind : 'none';
  return {
    kind,
    uri: strOrNull(a.uri),
    locator: strOrNull(a.locator),
    contentHash: strOrNull(a.contentHash),
    revision: strOrNull(a.revision)
  };
}

function localAnchorDrift(anchor, eventId, options) {
  if (anchor && anchor.contentHash !== null && anchor.contentHash !== undefined) {
    const src = options.currentAnchorHashes;
    if (src !== undefined && src !== null) {
      const lookup = (k) => (src instanceof Map ? src.get(k) : Object.hasOwn(src, k) ? src[k] : undefined);
      const byId = lookup(eventId);
      const byUri = anchor.uri !== null ? lookup(anchor.uri) : undefined;
      const cur = (typeof byId === 'string' && byId.length > 0) ? byId : byUri;
      if (typeof cur === 'string' && cur.length > 0) return cur !== anchor.contentHash;
    }
  }
  if (options.sourceDriftIds && Array.isArray(options.sourceDriftIds) && options.sourceDriftIds.includes(eventId)) {
    return true;
  }
  return false;
}

function lookupEvent(derivedStore, id) {
  if (derivedStore && derivedStore.eventsById instanceof Map) return derivedStore.eventsById.get(id) || null;
  return null;
}

function normalizeConflicts(rawConflicts, derivedStore) {
  if (!Array.isArray(rawConflicts)) return [];
  const out = [];
  for (const c of rawConflicts) {
    if (!isPlainObject(c)) continue;
    const sourceId = c.sourceId || c.source_id || null;
    const targetId = c.targetId || c.target_id || null;
    if (!sourceId || !targetId) continue;
    const se = lookupEvent(derivedStore, sourceId);
    const te = lookupEvent(derivedStore, targetId);
    out.push({
      sourceId,
      targetId,
      sourceSeq: se ? se.seq : Number(c.sourceSeq || 0),
      targetSeq: te ? te.seq : Number(c.targetSeq || 0),
      sourceContent: typeof c.sourceContent === 'string' ? c.sourceContent : (se ? se.content : '(source anchor)'),
      targetContent: typeof c.targetContent === 'string' ? c.targetContent : (te ? te.content : '(target anchor)'),
      sourceTrustTier: c.sourceTrustTier || (se ? se.trustTier : 'MODEL_INFERRED'),
      targetTrustTier: c.targetTrustTier || (te ? te.trustTier : 'MODEL_INFERRED'),
      sourceAnchor: normalizeAnchor(c.sourceAnchor || (se ? se.anchor : null)),
      targetAnchor: normalizeAnchor(c.targetAnchor || (te ? te.anchor : null)),
      reason: typeof c.reason === 'string' ? c.reason : 'conflict'
    });
  }
  return out;
}

function hasForbiddenS4Marker(p) {
  if (!isPlainObject(p)) return true;
  if (p.modifiesActivation === true || p.activation !== undefined) return true;
  for (const f of ['key', 'value', 'tag', 'label', 'trustTier']) {
    if (p[f] === 'SYSTEM_REDLINE') return true;
  }
  if (Array.isArray(p.tags) && p.tags.includes('SYSTEM_REDLINE')) return true;
  if (Array.isArray(p.labels) && p.labels.includes('SYSTEM_REDLINE')) return true;
  return false;
}

/**
 * Minimal S4 ProposalArbiter hard checks (docs/09 3.4 check 4 + RFC-11):
 * - Only non-protected custom slots (or 'evidence') may receive proposals; redline,
 *   goal core, pinned variables, sensory buffer and metamemory slots are off-limits.
 * - No SYSTEM_REDLINE labels/keys/values and no persistent activation mutations.
 * - Slot trustTier is capped to MODEL_INFERRED or EXTERNAL_UNTRUSTED.
 */
export function arbitrateS4Proposals(entries, { occupiedIds = new Set() } = {}) {
  const accepted = [];
  const rejected = [];
  const usedIds = new Set(occupiedIds);

  for (let i = 0; i < entries.length; i += 1) {
    const { moduleName, proposal } = entries[i];
    if (hasForbiddenS4Marker(proposal)) {
      rejected.push({ index: i, moduleName, reason: 'redline_label_or_activation_forbidden' });
      continue;
    }
    if (typeof proposal.slot !== 'string' || proposal.slot.trim().length === 0 ||
        S4_PROTECTED_SET.has(proposal.slot) || proposal.slot.toLowerCase().startsWith('redline')) {
      rejected.push({ index: i, moduleName, slot: proposal.slot || null, reason: 'protected_or_invalid_slot' });
      continue;
    }
    if (typeof proposal.content !== 'string' || proposal.content.trim().length === 0) {
      rejected.push({ index: i, moduleName, slot: proposal.slot, reason: 'empty_or_non_string_content' });
      continue;
    }
    const trustTier = proposal.trustTier === undefined ? 'MODEL_INFERRED' : proposal.trustTier;
    if (trustTier !== 'MODEL_INFERRED' && trustTier !== 'EXTERNAL_UNTRUSTED') {
      rejected.push({ index: i, moduleName, slot: proposal.slot, reason: 'trust_tier_above_s4_cap' });
      continue;
    }
    const priorScore01 = proposal.priorScore01 === undefined ? 0.5 : proposal.priorScore01;
    if (typeof priorScore01 !== 'number' || !Number.isFinite(priorScore01) || priorScore01 < 0 || priorScore01 > 1) {
      rejected.push({ index: i, moduleName, slot: proposal.slot, reason: 'invalid_priorScore01' });
      continue;
    }
    let eventId = typeof proposal.eventId === 'string' && proposal.eventId.length > 0
      ? proposal.eventId
      : `s4_${proposal.slot}_${i}`;
    let suffix = 0;
    while (usedIds.has(eventId)) {
      suffix += 1;
      eventId = `s4_${proposal.slot}_${i}_${suffix}`;
    }
    usedIds.add(eventId);
    const sparseKeys = Array.isArray(proposal.sparseKeys)
      ? sortStringsUtf8(proposal.sparseKeys.filter((k) => typeof k === 'string' && k.length > 0))
      : [];

    accepted.push({
      eventId,
      content: proposal.content,
      trustTier,
      status: 'active',
      baseStatus: 'active',
      sourceDrift: false,
      kind: 's4_custom',
      slot: proposal.slot,
      isCustomSlot: true,
      isCandidate: false,
      score: priorScore01,
      salience: priorScore01,
      sparseKeys,
      anchor: normalizeAnchor(null),
      seq: Number.MAX_SAFE_INTEGER,
      compressed: false,
      excerpt: null,
      moduleName
    });
  }

  return { accepted, rejected };
}

function normalizeCandidate(raw, index, options) {
  if (!isPlainObject(raw)) {
    throw new ContractValidationError(`candidate at index ${index} must be a plain object`);
  }
  const eventId = typeof raw.eventId === 'string' && raw.eventId.length > 0
    ? raw.eventId
    : (typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : null);
  if (eventId === null) {
    throw new ContractValidationError(`candidate at index ${index} requires string eventId or id`);
  }
  const content = typeof raw.content === 'string' ? raw.content : (typeof raw.text === 'string' ? raw.text : '');
  const trustTier = TRUST_TIERS.includes(raw.trustTier) ? raw.trustTier : 'MODEL_INFERRED';
  const kind = typeof raw.kind === 'string' ? raw.kind : 'claim';
  const anchor = normalizeAnchor(raw.anchor);
  const sourceDrift = raw.sourceDrift === true || raw.status === 'source_drift' || localAnchorDrift(anchor, eventId, options);
  let status = typeof raw.status === 'string' ? raw.status : (typeof raw.baseStatus === 'string' ? raw.baseStatus : 'active');
  if (sourceDrift && status === 'active') status = 'source_drift';

  const rawScore = typeof raw.score === 'number' && Number.isFinite(raw.score) ? raw.score
    : (typeof raw.baseScore === 'number' && Number.isFinite(raw.baseScore) ? raw.baseScore : 0);
  const salience = typeof raw.salience === 'number' && Number.isFinite(raw.salience) && raw.salience >= 0 && raw.salience <= 1
    ? raw.salience
    : (rawScore >= 0 && rawScore <= 1 ? rawScore : rawScore / (rawScore + 1));

  // Slot assignment: only active, non-drifted, non-external claims enter current state slot.
  const requested = raw.slot === 'state' || raw.slot === 'evidence' ? raw.slot : null;
  const defaultSlot = (kind === 'claim' && status === 'active' && !sourceDrift && trustTier !== 'EXTERNAL_UNTRUSTED')
    ? 'state'
    : 'evidence';
  let slot = requested || defaultSlot;
  if (kind === 'failure_episode') slot = 'evidence'; // L6: never default high-priority state slot
  if (slot === 'state' && (status !== 'active' || sourceDrift || trustTier === 'EXTERNAL_UNTRUSTED')) {
    slot = 'evidence';
  }

  const sparseKeys = Array.isArray(raw.sparseKeys)
    ? sortStringsUtf8(raw.sparseKeys.filter((k) => typeof k === 'string'))
    : [];
  const dirtySourceIds = Array.isArray(raw.dirtySourceIds)
    ? sortStringsUtf8(raw.dirtySourceIds.filter((k) => typeof k === 'string'))
    : [];
  const sourceTag = typeof raw.sourceTag === 'string' && raw.sourceTag.length > 0 ? raw.sourceTag : null;
  const foldId = typeof raw.foldId === 'string' && raw.foldId.length > 0 ? raw.foldId : null;
  const foldCount = Number.isSafeInteger(raw.foldCount) && raw.foldCount >= 2 ? raw.foldCount : null;
  const foldEventIds = Array.isArray(raw.foldEventIds)
    ? raw.foldEventIds.filter((x) => typeof x === 'string')
    : [];
  const hasMmr = Number.isFinite(raw.mmrRank) && Number.isFinite(raw.mmrScore);
  const hasWriteSide = typeof raw.writeSidePatternSignature === 'string';

  return {
    eventId,
    content,
    trustTier,
    kind,
    projectId: typeof raw.project_id === 'string' ? raw.project_id
      : (typeof raw.projectId === 'string' ? raw.projectId
        : (isPlainObject(raw.scope) && typeof raw.scope.project_id === 'string' ? raw.scope.project_id : null)),
    branchId: typeof raw.branch_id === 'string' ? raw.branch_id
      : (typeof raw.branchId === 'string' ? raw.branchId : null),
    validFrom: typeof raw.validFrom === 'string' ? raw.validFrom : null,
    effectiveValidTo: typeof raw.effectiveValidTo === 'string' ? raw.effectiveValidTo : null,
    status,
    baseStatus: typeof raw.baseStatus === 'string' ? raw.baseStatus : status,
    sourceDrift,
    dirtySourceIds,
    anchor,
    slot,
    isCustomSlot: false,
    isCandidate: true,
    score: rawScore,
    salience,
    sparseKeys,
    seq: Number.isSafeInteger(raw.seq) ? raw.seq : Number.MAX_SAFE_INTEGER,
    compressed: false,
    excerpt: null,
    ...(sourceTag ? { sourceTag } : {}),
    ...(foldId && foldCount ? {
      foldId,
      foldCount,
      foldFirstRef: raw.foldFirstRef || null,
      foldLastRef: raw.foldLastRef || null,
      foldEventIds,
      foldProtected: raw.foldProtected === true,
      foldSourceTag: typeof raw.foldSourceTag === 'string' ? raw.foldSourceTag : 'NREM_ABSTRACT'
    } : {}),
    ...(raw.queryPromoted === true ? {
      queryPromoted: true,
      promotionReason: typeof raw.promotionReason === 'string' ? raw.promotionReason : null,
      promotionBridgeDepth: Number.isSafeInteger(raw.promotionBridgeDepth) ? raw.promotionBridgeDepth : 2,
      promotionBridgeClass: typeof raw.promotionBridgeClass === 'string' ? raw.promotionBridgeClass : null,
      promotionPatternSignature: typeof raw.promotionPatternSignature === 'string' ? raw.promotionPatternSignature : null
    } : {}),
    ...(hasMmr ? { mmrRank: raw.mmrRank, mmrScore: raw.mmrScore, mmrMaxSimilarity: Number.isFinite(raw.mmrMaxSimilarity) ? raw.mmrMaxSimilarity : 0 } : {}),
    ...(hasWriteSide ? {
      writeSidePatternSignature: raw.writeSidePatternSignature,
      writeSideContextDiscriminator: typeof raw.writeSideContextDiscriminator === 'string' ? raw.writeSideContextDiscriminator : null,
      writeSideEncodingGain: Number.isFinite(raw.writeSideEncodingGain) ? raw.writeSideEncodingGain : null
    } : {})
  };
}

function refToString(ref) {
  if (!ref || typeof ref !== 'object') return '';
  if (typeof ref.eventId === 'string') return `${ref.eventId}:${ref.seq !== undefined ? ref.seq : ''}`;
  return '';
}

function renderCandidateUnit(unit) {
  const body = unit.compressed && unit.excerpt !== null ? unit.excerpt : unit.content;
  const scoreStr = Number.isFinite(unit.score) ? unit.score.toFixed(4) : '0.0000';
  let attrs = `event_id="${escapeXml(unit.eventId)}" slot="${escapeXml(unit.slot)}" status="${escapeXml(unit.status)}" trust_tier="${escapeXml(unit.trustTier)}" score="${scoreStr}"`;
  if (Number.isSafeInteger(unit.seq) && unit.seq !== Number.MAX_SAFE_INTEGER) attrs += ` seq="${unit.seq}"`;
  if (unit.compressed) attrs += ' compressed="true" summary_kind="deterministic_excerpt"';
  if (unit.sourceDrift) attrs += ' source_drift="true"';
  if (Array.isArray(unit.dirtySourceIds) && unit.dirtySourceIds.length > 0) {
    attrs += ` dirty_source_ids="${escapeXml(unit.dirtySourceIds.join(','))}"`;
  }
  if (unit.projectId !== null && unit.projectId !== undefined) attrs += ` project_id="${escapeXml(unit.projectId)}"`;
  if (unit.branchId !== null && unit.branchId !== undefined) attrs += ` branch_id="${escapeXml(unit.branchId)}"`;
  if (unit.kind) attrs += ` kind="${escapeXml(unit.kind)}"`;
  if (unit.validFrom) attrs += ` valid_from="${escapeXml(unit.validFrom)}"`;
  if (unit.effectiveValidTo) attrs += ` effective_valid_to="${escapeXml(unit.effectiveValidTo)}"`;
  if (unit.anchor && unit.anchor.kind && unit.anchor.kind !== 'none') attrs += ` anchor_kind="${escapeXml(unit.anchor.kind)}"`;
  if (unit.anchor) {
    if (unit.anchor.uri !== null) attrs += ` uri="${escapeXml(unit.anchor.uri)}"`;
    if (unit.anchor.locator !== null) attrs += ` locator="${escapeXml(unit.anchor.locator)}"`;
    if (unit.anchor.contentHash !== null) attrs += ` content_hash="${escapeXml(unit.anchor.contentHash)}"`;
  }
  if (unit.sourceTag) attrs += ` source_tag="${escapeXml(unit.sourceTag)}"`;
  if (unit.foldId) {
    attrs += ` fold_id="${escapeXml(unit.foldId)}" fold_count="${unit.foldCount}"`;
    const first = refToString(unit.foldFirstRef);
    const last = refToString(unit.foldLastRef);
    if (first) attrs += ` fold_first_ref="${escapeXml(first)}"`;
    if (last) attrs += ` fold_last_ref="${escapeXml(last)}"`;
    if (Array.isArray(unit.foldEventIds) && unit.foldEventIds.length > 0) {
      attrs += ` fold_event_ids="${escapeXml(unit.foldEventIds.join(','))}"`;
    }
    if (unit.foldProtected) attrs += ' fold_protected="true"';
  }
  if (unit.queryPromoted) {
    attrs += ` query_promoted="true" promotion_bridge_depth="${unit.promotionBridgeDepth}"`;
    if (unit.promotionBridgeClass) attrs += ` promotion_bridge_class="${escapeXml(unit.promotionBridgeClass)}"`;
  }
  if (Number.isFinite(unit.mmrRank)) attrs += ` mmr_rank="${unit.mmrRank}"`;
  return `<item ${attrs}>${wrapContentByTrust(body, unit.trustTier)}</item>`;
}

function renderS4Unit(unit) {
  const attrs = `event_id="${escapeXml(unit.eventId)}" slot="${escapeXml(unit.slot)}" status="${escapeXml(unit.status)}" trust_tier="${escapeXml(unit.trustTier)}" score="${unit.score.toFixed(4)}" module="${escapeXml(unit.moduleName)}"`;
  return `<item ${attrs}>${wrapContentByTrust(unit.content, unit.trustTier)}</item>`;
}

function renderUnitXml(unit) {
  return unit.isCustomSlot ? renderS4Unit(unit) : renderCandidateUnit(unit);
}

function compactAnchorAttrs(anchor) {
  if (!anchor || typeof anchor !== 'object') return '';
  let s = '';
  if (anchor.uri) s += ` uri="${escapeXml(anchor.uri)}"`;
  if (anchor.locator) s += ` locator="${escapeXml(anchor.locator)}"`;
  if (anchor.contentHash) s += ` content_hash="${escapeXml(anchor.contentHash)}"`;
  return s;
}

function renderSensoryUnit(turn) {
  const truncAttr = turn.truncated ? ' truncated="true"' : '';
  return `<turn event_id="${escapeXml(turn.eventId)}" trust_tier="${escapeXml(turn.trustTier)}"${truncAttr}>${wrapContentByTrust(turn.content, turn.trustTier)}</turn>`;
}

function slotRankOf(u) {
  return u.isCustomSlot ? SLOT_RANK.custom : (SLOT_RANK[u.slot] ?? SLOT_RANK.evidence);
}

function compareAllocationOrder(a, b) {
  const ra = slotRankOf(a);
  const rb = slotRankOf(b);
  if (ra !== rb) return rb - ra; // higher priority rank allocated first
  if (a.score !== b.score) return b.score - a.score; // higher score first
  const ta = TRUST_RANK[a.trustTier] || 0;
  const tb = TRUST_RANK[b.trustTier] || 0;
  if (ta !== tb) return tb - ta; // higher trust first on score tie
  if (a.seq !== b.seq) return a.seq - b.seq; // earlier seq first on tie
  return utf8Compare(a.eventId, b.eventId);
}

function compareEvictionOrder(a, b) {
  const ra = slotRankOf(a);
  const rb = slotRankOf(b);
  if (ra !== rb) return ra - rb; // lowest priority rank evicted first
  if (a.score !== b.score) return a.score - b.score; // lowest score evicted first
  const ta = TRUST_RANK[a.trustTier] || 0;
  const tb = TRUST_RANK[b.trustTier] || 0;
  if (ta !== tb) return ta - tb; // lowest trust evicted first
  if (a.seq !== b.seq) return b.seq - a.seq;
  return utf8Compare(a.eventId, b.eventId);
}

/**
 * PLAN 8.2: compile(input, budgetProfile) -> WorkspaceCompileResult.
 *
 * Hard budget discipline:
 * - Every budget decision measures the COMPLETE rendered frameXml through
 *   `input.countTokens` (default estimateTokens). No token-additivity assumption.
 * - Protected Fail-Safe core = metamemory header + uncertainty disclosure (both
 *   sides' anchors, Iron rule 7) + SYSTEM_REDLINE slot + current goal core +
 *   PinnedVariables. If this core alone exceeds budgetTokens, throw
 *   BudgetViolationError (PLAN 7.4). Nothing in this core is ever pruned.
 * - Sensory hard floor: last K window turns are allocated BEFORE state/evidence
 *   and S4 bidding, never evicted by candidate or plugin budgets, and capped at
 *   `min(bufferMaxTokens, remaining budget)` per Q2 (4096->1024, 2048->512).
 * - High-water compression (PLAN 7.4): dedupe same-slot duplicates, compress
 *   external-pointer inline snapshots into excerpt + uri + locator + contentHash
 *   (Iron rule 8, deterministic excerpt, never fabricated LLM summaries), then
 *   prune non-protected slots from lowest priority / lowest score upward.
 */
export function compile(input = {}, budgetProfile = undefined) {
  if (!isPlainObject(input)) throw new ContractValidationError('compile input must be a plain object');
  const fokEnabled = input.fokEnabled === undefined ? false : input.fokEnabled;
  if (typeof fokEnabled !== 'boolean') {
    throw new ContractValidationError('input.fokEnabled must be a boolean when provided');
  }
  const rawProfile = budgetProfile !== undefined ? budgetProfile : (input.budgetProfile || {});
  const profile = createBudgetProfile(rawProfile);
  const B = profile.budgetTokens;
  const bufferCap = profile.bufferMaxTokens;
  const K = profile.sensoryWindowTurns;
  const measure = makeMeasureFn(input.countTokens);
  const pointerSummaryMaxChars = input.pointerSummaryMaxChars === undefined
    ? DEFAULT_POINTER_SUMMARY_MAX_CHARS
    : input.pointerSummaryMaxChars;
  if (!Number.isSafeInteger(pointerSummaryMaxChars) || pointerSummaryMaxChars < 16) {
    throw new ContractValidationError('pointerSummaryMaxChars must be an integer >= 16');
  }

  const derivedStore = input.derivedStore || null;
  const hasScopeInfo = Boolean(
    (input.scope && typeof input.scope === 'object') ||
    typeof input.projectId === 'string'
  );
  const scope = hasScopeInfo ? normalizeScope({
    scope: input.scope || undefined,
    ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
    ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
    ...(input.perspectiveId !== undefined ? { perspectiveId: input.perspectiveId } : {})
  }) : null;

  let goalRecord = null;
  if (typeof input.goal === 'string' && input.goal.trim().length > 0) {
    goalRecord = { text: input.goal, sparseKeys: extractSparseKeysFromText(input.goal) };
  } else if (isPlainObject(input.goal) && typeof input.goal.text === 'string' && input.goal.text.length > 0) {
    goalRecord = input.goal;
  } else if (input.goalTracker && typeof input.goalTracker.getGoal === 'function') {
    goalRecord = input.goalTracker.getGoal(scope ? { projectId: scope.project_id, branchId: scope.branch_id } : {});
  }

  let recallResult = input.recallResult || null;
  if (!recallResult && derivedStore && scope) {
    recallResult = recall({
      derivedStore,
      query: input.query !== undefined ? input.query : (goalRecord && goalRecord.text ? goalRecord.text : ''),
      projectId: scope.project_id,
      branchId: scope.branch_id,
      perspectiveId: scope.perspective_id,
      simTime: input.simTime,
      limit: input.recallLimit === undefined ? 100 : input.recallLimit,
      goalTracker: input.goalTracker || null,
      goal: goalRecord || undefined,
      includeSuperseded: input.includeSuperseded === true,
      includeLatent: input.includeLatent === true,
      currentAnchorHashes: input.currentAnchorHashes,
      anchorHashResolver: input.anchorHashResolver,
      sourceDriftIds: input.sourceDriftIds,
      s3Rerankers: input.s3Rerankers
    });
  }
  if (!goalRecord && recallResult && typeof recallResult.goalText === 'string' && recallResult.goalText.length > 0) {
    goalRecord = { text: recallResult.goalText, sparseKeys: Array.isArray(recallResult.goalSparseKeys) ? recallResult.goalSparseKeys : [] };
  }

  const stats = recallResult && isPlainObject(recallResult.stats) ? recallResult.stats : null;

  const conflicts = normalizeConflicts(
    input.conflicts !== undefined ? input.conflicts : (stats ? stats.conflictPairs : []),
    derivedStore
  );
  const unresolvedConflicts = input.unresolvedConflictCount !== undefined
    ? input.unresolvedConflictCount
    : (typeof input.unresolvedConflicts === 'number' ? input.unresolvedConflicts : (stats ? stats.unresolvedConflictCount : conflicts.length));
  const disclosureCap = input.maxDisclosureItems === undefined ? 20 : input.maxDisclosureItems;

  if (input.candidates !== undefined && !Array.isArray(input.candidates)) {
    throw new ContractValidationError('input.candidates must be an array when provided');
  }
  if (recallResult !== null && !isPlainObject(recallResult)) {
    throw new ContractValidationError('input.recallResult must be a plain object when provided');
  }
  const rawCandidates = Array.isArray(input.candidates)
    ? input.candidates
    : (recallResult && Array.isArray(recallResult.candidates) ? recallResult.candidates : []);

  // Protected redlines (explicit + scoped redline events + redline candidates routed up).
  const redlineEntries = [];
  const redlineSeenText = new Set();
  const addRedline = ({ eventId, text, trustTier = 'SYSTEM_REDLINE' }) => {
    const norm = text.trim();
    if (redlineSeenText.has(norm)) return false;
    redlineSeenText.add(norm);
    redlineEntries.push({ eventId: eventId || `redline_${redlineEntries.length + 1}`, content: text, trustTier });
    return true;
  };

  if (input.redlines !== undefined) {
    if (!Array.isArray(input.redlines)) throw new ContractValidationError('input.redlines must be an array');
    for (let i = 0; i < input.redlines.length; i += 1) {
      const r = input.redlines[i];
      if (typeof r === 'string') {
        if (r.trim().length > 0) addRedline({ eventId: `redline_${i + 1}`, text: r });
      } else if (isPlainObject(r)) {
        const text = typeof r.content === 'string' ? r.content : (typeof r.text === 'string' ? r.text : '');
        if (text.trim().length > 0) addRedline({ eventId: r.eventId || r.id || `redline_${i + 1}`, text });
      } else {
        throw new ContractValidationError(`redlines[${i}] must be a string or object`);
      }
    }
  } else if (derivedStore && derivedStore.eventsById instanceof Map && derivedStore.states instanceof Map && scope) {
    const redEvents = [...derivedStore.eventsById.values()]
      .filter((e) => e.kind === 'redline' && e.scope.project_id === scope.project_id &&
        e.branch_id === scope.branch_id && e.perspective_id === scope.perspective_id &&
        derivedStore.states.get(e.id)?.status !== 'superseded')
      .sort((a, b) => a.seq - b.seq);
    for (const e of redEvents) addRedline({ eventId: e.id, text: e.content });
  }

  const seenCandidateIds = new Set();
  let duplicateCandidateCount = 0;
  const normalizedCandidates = [];
  const staticOmitted = []; // non-budget omissions (superseded folded, folded duplicates, sensory window)
  const foldedDuplicateIds = [];
  const supersededFoldedIds = [];
  const aliasRedlineIds = new Map(); // merged redline eventId -> kept redline eventId

  for (let i = 0; i < rawCandidates.length; i += 1) {
    const c = normalizeCandidate(rawCandidates[i], i, input);
    if (c.kind === 'redline' || c.trustTier === 'SYSTEM_REDLINE') {
      if (!addRedline({ eventId: c.eventId, text: c.content })) {
        const existing = redlineEntries.find((r) => r.content.trim() === c.content.trim());
        if (existing && existing.eventId !== c.eventId) aliasRedlineIds.set(c.eventId, existing.eventId);
      }
      continue;
    }
    if (seenCandidateIds.has(c.eventId)) {
      duplicateCandidateCount += 1;
      continue;
    }
    seenCandidateIds.add(c.eventId);
    if (c.content.trim().length === 0) {
      staticOmitted.push({ eventId: c.eventId, reason: 'empty_content', slot: c.slot });
      continue;
    }
    if (c.status === 'superseded' && input.includeSuperseded !== true) {
      supersededFoldedIds.push(c.eventId);
      staticOmitted.push({ eventId: c.eventId, reason: 'superseded_folded', slot: c.slot });
      continue;
    }
    normalizedCandidates.push(c);
  }

  // M0.1.6-3 opt-in online write-side integration: expand habituation folds as
  // one representative item carrying count/firstRef/lastRef/eventIds and a
  // derived SourceTag capped at NREM_ABSTRACT. Never touches the ledger.
  const usingOnlineWriteSide = rawCandidates.some((c) => c && typeof c === 'object' && (typeof c.foldId === 'string' || typeof c.sourceTag === 'string' || typeof c.writeSidePatternSignature === 'string'));
  let onlineWriteSideFoldGroupCount = 0;
  let onlineWriteSideFoldedMemberCount = 0;
  if (usingOnlineWriteSide) {
    const foldGroups = new Map();
    for (const c of normalizedCandidates) {
      if (c.foldId && c.foldCount >= 2 && !c.foldProtected) {
        if (!foldGroups.has(c.foldId)) foldGroups.set(c.foldId, []);
        foldGroups.get(c.foldId).push(c);
      }
    }
    for (const foldId of [...foldGroups.keys()].sort(utf8Compare)) {
      const members = foldGroups.get(foldId).sort(compareAllocationOrder);
      const rep = members[0];
      rep.sourceTag = rep.foldSourceTag || 'NREM_ABSTRACT';
      rep.foldExpanded = true;
      if (members.length > 1) {
        onlineWriteSideFoldGroupCount += 1;
        const omittedIds = new Set(members.slice(1).map((m) => m.eventId));
        for (const m of members.slice(1)) {
          onlineWriteSideFoldedMemberCount += 1;
          staticOmitted.push({ eventId: m.eventId, reason: 'habituation_fold_member', slot: m.slot });
        }
        for (let i = normalizedCandidates.length - 1; i >= 0; i -= 1) {
          if (omittedIds.has(normalizedCandidates[i].eventId)) normalizedCandidates.splice(i, 1);
        }
      }
    }
  }

  const declaredSlots = input.declaredSlots === undefined ? DEFAULT_DECLARED_SLOTS : input.declaredSlots;
  let querySparseKeys;
  if (input.querySparseKeys !== undefined) querySparseKeys = input.querySparseKeys;
  else if (recallResult && Array.isArray(recallResult.querySparseKeys)) querySparseKeys = recallResult.querySparseKeys;
  else {
    querySparseKeys = sortStringsUtf8([
      ...extractSparseKeysFromText(input.query || ''),
      ...(goalRecord && Array.isArray(goalRecord.sparseKeys) ? goalRecord.sparseKeys : [])
    ]);
  }

  // M0.1.5-3 read-only FOK prototype: disabled by default; when enabled it can
  // only reallocate within the fixed B ceiling (evidence slot cap) and records
  // an offline drill_down recommendation. It never reads oracle labels/GT.
  let fokResult = null;
  let fokPolicy = null;
  let fokEvidenceCapTokens = null;
  if (fokEnabled) {
    fokResult = computeFokSignals({
      candidates: normalizedCandidates,
      querySparseKeys,
      declaredSlots,
      recallStats: stats,
      derivedStore
    });
    fokPolicy = resolveFokPolicy(fokResult);
    fokEvidenceCapTokens = Math.floor(B * fokPolicy.evidenceTokenRatio);
  }

  const derivedDriftItems = normalizedCandidates
    .filter((c) => c.sourceDrift || c.status === 'source_drift')
    .map((c) => ({ eventId: c.eventId, seq: c.seq, content: c.content, trustTier: c.trustTier, anchor: c.anchor }));
  const derivedRevalItems = normalizedCandidates
    .filter((c) => c.status === 'needs_reval')
    .map((c) => ({ eventId: c.eventId, seq: c.seq, content: c.content, trustTier: c.trustTier, anchor: c.anchor, dirtySourceIds: [] }));

  const sourceDriftItems = Array.isArray(input.sourceDriftItems)
    ? input.sourceDriftItems
    : (stats && Array.isArray(stats.sourceDriftItems) ? stats.sourceDriftItems : derivedDriftItems);
  const needsRevalItems = Array.isArray(input.needsRevalItems)
    ? input.needsRevalItems
    : (stats && Array.isArray(stats.needsRevalItems) ? stats.needsRevalItems : derivedRevalItems);

  const sourceDriftCount = input.sourceDriftCount !== undefined
    ? input.sourceDriftCount
    : (stats ? stats.sourceDriftCount : Math.max(sourceDriftItems.length, derivedDriftItems.length));
  const needsRevalCount = stats ? stats.needsRevalCount : (input.needsRevalCount === undefined ? needsRevalItems.length : input.needsRevalCount);

  // Protected uncertainty disclosure is strictly for Iron rule 7 unresolved
  // conflicts (both sides' anchors). needs_reval / source_drift live on <item status>
  // tags and in the compact budget-eligible <status_warnings> index below, so
  // warning volume can never falsely blow up the Fail-Safe protected core.
  const disclosureXml = renderConflictDisclosureXml({
    conflicts,
    needsRevalItems: [],
    sourceDriftItems: [],
    maxItems: disclosureCap,
    maxCharsPerItem: input.maxDisclosureCharsPerItem === undefined ? 120 : input.maxDisclosureCharsPerItem,
    unresolvedConflictCount: unresolvedConflicts,
    needsRevalCount: 0,
    sourceDriftCount: 0
  });

  const statusWarningsXml = (() => {
    if (needsRevalCount === 0 && sourceDriftCount === 0) return '';
    const lines = [];
    const cap = 30;
    let shown = 0;
    const driftSorted = [...sourceDriftItems].sort((a, b) => (Number(a.seq || 0) - Number(b.seq || 0)) || utf8Compare(String(a.eventId), String(b.eventId)));
    const revalSorted = [...needsRevalItems].sort((a, b) => (Number(a.seq || 0) - Number(b.seq || 0)) || utf8Compare(String(a.eventId), String(b.eventId)));
    for (const w of driftSorted) {
      if (shown >= cap) break;
      shown += 1;
      lines.push(`<warning type="source_drift" event_id="${escapeXml(String(w.eventId))}" status="source_drift"${compactAnchorAttrs(w.anchor)} />`);
    }
    for (const w of revalSorted) {
      if (shown >= cap) break;
      shown += 1;
      const dirty = Array.isArray(w.dirtySourceIds) ? w.dirtySourceIds.join(',') : '';
      lines.push(`<warning type="needs_reval" event_id="${escapeXml(String(w.eventId))}" status="needs_reval" dirty_source_ids="${escapeXml(dirty)}"${compactAnchorAttrs(w.anchor)} />`);
    }
    const totalListed = driftSorted.length + revalSorted.length;
    const truncAttr = totalListed > shown ? ` listed_truncated="true" listed_total="${totalListed}"` : '';
    const body = lines.map((l) => `  ${l}`).join('\n');
    return `<status_warnings needs_reval="${needsRevalCount}" source_drift="${sourceDriftCount}"${truncAttr}>\n${body}\n</status_warnings>`;
  })();

  const redlineBlockInner = redlineEntries.map((r) =>
    `<redline id="${escapeXml(r.eventId)}">${wrapContentByTrust(r.content, r.trustTier)}</redline>`
  );
  const redlinesXml = redlineBlockInner.length > 0
    ? `<pinned_redlines count="${redlineEntries.length}">\n  ${redlineBlockInner.join('\n  ')}\n</pinned_redlines>`
    : '<pinned_redlines count="0" />';

  const goalTrust = goalRecord && TRUST_TIERS.includes(goalRecord.trustTier) ? goalRecord.trustTier : 'USER_VERIFIED';
  let goalXml = '<goal status="unset" />';
  if (goalRecord) {
    let gAttrs = 'status="active"';
    if (Number.isSafeInteger(goalRecord.version)) gAttrs += ` version="${goalRecord.version}"`;
    if (typeof goalRecord.updatedSimTime === 'string' && goalRecord.updatedSimTime.length > 0) {
      gAttrs += ` updated_sim_time="${escapeXml(goalRecord.updatedSimTime)}"`;
    }
    goalXml = `<goal ${gAttrs}>${wrapContentByTrust(goalRecord.text, goalTrust)}</goal>`;
  }

  if (input.pinnedVariables !== undefined && !Array.isArray(input.pinnedVariables)) {
    throw new ContractValidationError('input.pinnedVariables must be an array');
  }
  const pinnedList = normalizePinnedList([
    ...profile.pinnedVariables,
    ...(input.pinnedVariables === undefined ? [] : input.pinnedVariables)
  ]);
  const pinnedXml = pinnedList.length > 0
    ? `<pinned_variables count="${pinnedList.length}">\n  ${pinnedList.map((p) => p.key.length > 0
      ? `<var key="${escapeXml(p.key)}">${escapeXml(p.value)}</var>`
      : `<var>${escapeXml(p.value)}</var>`).join('\n  ')}\n</pinned_variables>`
    : '<pinned_variables count="0" />';

  // Sensory turns (chronological order -> last K window).
  const rawSensory = input.sensoryTurns !== undefined ? input.sensoryTurns : (input.sensoryBuffer || []);
  if (!Array.isArray(rawSensory)) throw new ContractValidationError('input.sensoryTurns must be an array');
  const sensoryAll = rawSensory.map((t, idx) => {
    if (!isPlainObject(t)) throw new ContractValidationError(`sensoryTurns[${idx}] must be a plain object`);
    const content = typeof t.content === 'string' ? t.content : (typeof t.text === 'string' ? t.text : String(t.content ?? ''));
    let trustTier;
    if (TRUST_TIERS.includes(t.trustTier)) trustTier = t.trustTier;
    else if (t.signal_source === 'external_text' || t.role === 'tool' || t.kind === 'tool_result') trustTier = 'EXTERNAL_UNTRUSTED';
    else if (t.role === 'assistant') trustTier = 'MODEL_INFERRED';
    else trustTier = 'USER_VERIFIED';
    const numericOrder = Number.isFinite(t.turn) ? t.turn
      : (Number.isFinite(t.turnIndex) ? t.turnIndex : (Number.isFinite(t.seq) ? t.seq : idx));
    const eventId = String(t.eventId || t.id || t.turnId || `sensory_turn_${idx + 1}`);
    return { eventId, content, trustTier, orderKey: numericOrder, originalIndex: idx, truncated: false };
  });
  sensoryAll.sort((a, b) => (a.orderKey - b.orderKey) || (a.originalIndex - b.originalIndex));

  const windowTurns = sensoryAll.slice(Math.max(0, sensoryAll.length - K));
  const olderTurns = sensoryAll.slice(0, Math.max(0, sensoryAll.length - K));
  for (const t of olderTurns) {
    staticOmitted.push({ eventId: t.eventId, reason: 'outside_sensory_window', slot: 'sensory' });
  }

  // S4 custom proposals (default [] -> pure backbone).
  const s4Providers = input.s4SlotProviders === undefined ? [] : input.s4SlotProviders;
  if (!Array.isArray(s4Providers)) throw new ContractValidationError('input.s4SlotProviders must be an array');
  const s4RawEntries = [];
  const s4ProviderRejected = [];
  for (let i = 0; i < s4Providers.length; i += 1) {
    const prov = s4Providers[i];
    const fn = typeof prov === 'function' ? prov : (prov && typeof prov.propose === 'function' ? prov.propose.bind(prov) : null);
    const moduleName = prov && typeof prov.name === 'string' && prov.name.length > 0 ? prov.name : `s4_module_${i}`;
    if (!fn) {
      s4ProviderRejected.push({ index: i, moduleName, reason: 'invalid_provider_signature' });
      continue;
    }
    try {
      const out = fn(deepCloneFrozen({
        budgetTokens: B,
        declaredSlots: input.declaredSlots === undefined ? DEFAULT_DECLARED_SLOTS : input.declaredSlots,
        goal: goalRecord ? goalRecord.text : null
      }));
      if (!Array.isArray(out)) {
        s4ProviderRejected.push({ index: i, moduleName, reason: 'provider_returned_non_array' });
      } else {
        for (const p of out) s4RawEntries.push({ moduleName, proposal: p });
      }
    } catch (err) {
      s4ProviderRejected.push({ index: i, moduleName, reason: `provider_error:${err && err.message ? String(err.message).slice(0, 120) : 'unknown'}` });
    }
  }
  const occupiedIds = new Set(normalizedCandidates.map((c) => c.eventId));
  const s4Arb = arbitrateS4Proposals(s4RawEntries, { occupiedIds });

  // docs/06 section 5: combined plugin custom-slot tokens are capped at <= 10% of B.
  // Items are admitted whole or dropped whole (never half-cut text); budget overflow
  // is excluded before memory bidding so it never inflates pruned_high_salience_count.
  const s4BudgetTokens = input.s4BudgetTokens === undefined
    ? computeS4BudgetCap(B)
    : input.s4BudgetTokens;
  if (!Number.isSafeInteger(s4BudgetTokens) || s4BudgetTokens < 0) {
    throw new ContractValidationError('input.s4BudgetTokens must be a non-negative safe integer');
  }
  const s4PriorityOf = (u) => {
    const s = String(u.slot || '').toLowerCase();
    if (s.startsWith('lineage')) return 3;
    if (s.includes('failure')) return 2;
    if (s.includes('preplay')) return 1;
    return 0;
  };
  const newlineTokens = measure('\n');
  const s4Indexed = s4Arb.accepted.map((u, i) => ({
    unit: u,
    index: i,
    tokens: measure(renderUnitXml(u)) + newlineTokens
  })).sort((a, b) =>
    (s4PriorityOf(b.unit) - s4PriorityOf(a.unit)) ||
    (b.unit.score - a.unit.score) ||
    (a.index - b.index)
  );
  const s4Accepted = [];
  const s4BudgetRejected = [];
  let s4BudgetUsedTokens = 0;
  for (const item of s4Indexed) {
    if (s4BudgetUsedTokens + item.tokens <= s4BudgetTokens) {
      s4BudgetUsedTokens += item.tokens;
      s4Accepted.push(item.unit);
    } else {
      s4BudgetRejected.push({
        moduleName: item.unit.moduleName,
        eventId: item.unit.eventId,
        slot: item.unit.slot,
        tokens: item.tokens,
        reason: 's4_budget_cap'
      });
    }
  }

  // Mutable per-compile pool state (all inside closure, zero cross-call state).
  let biddingPool = [];
  const omittedExcludedIds = new Set(); // IDs handled via staticOmitted (e.g. folded duplicates)

  // Single source of truth: builds frameXml + matching metamemory + included/omitted lists.
  function buildFrame(sensorySelected, includedUnits, includeStatusWarnings = true) {
    const sortedSensory = [...sensorySelected].sort((a, b) => (a.orderKey - b.orderKey) || (a.originalIndex - b.originalIndex));
    const sensoryInner = sortedSensory.map(renderSensoryUnit);
    const sensoryXml = sensoryInner.length > 0
      ? `<sensory_buffer max_tokens="${bufferCap}" count="${sensoryInner.length}">\n  ${sensoryInner.join('\n  ')}\n</sensory_buffer>`
      : `<sensory_buffer max_tokens="${bufferCap}" count="0" />`;

    const stateUnits = includedUnits.filter((u) => !u.isCustomSlot && u.slot === 'state');
    const evidenceUnits = includedUnits.filter((u) => !u.isCustomSlot && u.slot === 'evidence');
    const customUnits = includedUnits.filter((u) => u.isCustomSlot || (u.slot !== 'state' && u.slot !== 'evidence'));

    const stateXml = stateUnits.length > 0
      ? `<state count="${stateUnits.length}">\n  ${stateUnits.map(renderUnitXml).join('\n  ')}\n</state>`
      : '<state count="0" />';
    const evidenceXml = evidenceUnits.length > 0
      ? `<evidence count="${evidenceUnits.length}">\n  ${evidenceUnits.map(renderUnitXml).join('\n  ')}\n</evidence>`
      : '<evidence count="0" />';

    const customGroups = new Map();
    for (const u of customUnits) {
      const list = customGroups.get(u.slot) || [];
      list.push(u);
      customGroups.set(u.slot, list);
    }
    const customSlotNames = [...customGroups.keys()].sort(utf8Compare);
    const customXmlBlocks = customSlotNames.map((name) => {
      const arr = customGroups.get(name);
      return `<custom_slot name="${escapeXml(name)}" count="${arr.length}">\n  ${arr.map(renderUnitXml).join('\n  ')}\n</custom_slot>`;
    });

    const omittedAll = [...staticOmitted];
    const selectedSensoryIds = new Set(sortedSensory.map((s) => s.eventId));
    for (const t of windowTurns) {
      if (!selectedSensoryIds.has(t.eventId)) {
        omittedAll.push({ eventId: t.eventId, reason: 'sensory_buffer_cap', slot: 'sensory' });
      }
    }
    const includedUnitIds = new Set(includedUnits.map((u) => u.eventId));
    const nonSelectedPool = [];
    for (const c of biddingPool) {
      if (!includedUnitIds.has(c.eventId) && !omittedExcludedIds.has(c.eventId)) {
        nonSelectedPool.push(c);
      }
    }
    for (const c of nonSelectedPool) {
      omittedAll.push({
        eventId: c.eventId,
        reason: c.isCandidate === false ? 'budget_exceeded_custom_slot' : 'budget_exceeded',
        slot: c.slot,
        score: c.score,
        salience: c.salience
      });
    }

    const prunedHighSalienceIds = nonSelectedPool
      .filter((c) => c.isCandidate !== false && c.salience >= profile.highSalienceThreshold)
      .map((c) => c.eventId)
      .sort(utf8Compare);

    const includedList = [];
    for (const r of redlineEntries) {
      const rendered = `<redline id="${escapeXml(r.eventId)}">${wrapContentByTrust(r.content, r.trustTier)}</redline>`;
      includedList.push({ eventId: r.eventId, slot: 'redline', tokens: measure(rendered), trustTier: r.trustTier, sparseKeys: [] });
    }
    for (const [aliasId, keptId] of [...aliasRedlineIds.entries()].sort((a, b) => utf8Compare(a[0], b[0]))) {
      const target = redlineEntries.find((r) => r.eventId === keptId);
      includedList.push({
        eventId: aliasId,
        slot: 'redline',
        tokens: target ? measure(wrapContentByTrust(target.content, target.trustTier)) : 0,
        trustTier: 'SYSTEM_REDLINE',
        sparseKeys: [],
        mergedInto: keptId
      });
    }
    if (goalRecord) {
      includedList.push({
        eventId: goalRecord.sourceEventId || 'goal_current',
        slot: 'goal',
        tokens: measure(goalXml),
        trustTier: goalTrust,
        status: 'active',
        sparseKeys: Array.isArray(goalRecord.sparseKeys) ? [...goalRecord.sparseKeys] : []
      });
    }
    for (let i = 0; i < pinnedList.length; i += 1) {
      includedList.push({ eventId: `pinned_${i}`, slot: 'pinned', tokens: measure(pinnedXml), trustTier: 'USER_VERIFIED', sparseKeys: [] });
    }
    for (const s of sortedSensory) {
      includedList.push({ eventId: s.eventId, slot: 'sensory', tokens: measure(renderSensoryUnit(s)), trustTier: s.trustTier, status: 'active', sparseKeys: [] });
    }
    for (const u of includedUnits) {
      includedList.push({
        eventId: u.eventId,
        slot: u.slot,
        tokens: measure(renderUnitXml(u)),
        trustTier: u.trustTier,
        status: u.status,
        score: u.score,
        compressed: Boolean(u.compressed),
        sparseKeys: [...u.sparseKeys]
      });
    }

    const mmDetails = computeMetamemoryDetails({
      declaredSlots,
      querySparseKeys,
      included: includedList,
      unresolvedConflicts,
      sourceDriftCount,
      prunedHighSalienceCount: prunedHighSalienceIds.length
    });

    const epistemicStatus = unresolvedConflicts > 0 ? 'contested' : 'clear';
    const blocks = [
      `<working_memory epistemic_status="${epistemicStatus}" budget_tokens="${B}">`,
      renderMetamemoryXml(mmDetails.metamemory)
    ];
    if (disclosureXml.length > 0) blocks.push(disclosureXml);
    blocks.push(redlinesXml, goalXml, pinnedXml);
    if (includeStatusWarnings && statusWarningsXml.length > 0) blocks.push(statusWarningsXml);
    blocks.push(sensoryXml, stateXml, evidenceXml, ...customXmlBlocks, '</working_memory>');

    return {
      frameXml: blocks.join('\n'),
      metamemory: mmDetails.metamemory,
      metamemoryAudit: mmDetails,
      includedList,
      omittedList: omittedAll.sort((a, b) => utf8Compare(a.eventId, b.eventId) || utf8Compare(a.reason, b.reason)),
      prunedHighSalienceIds
    };
  }

  // Fail-Safe pre-check (before sensory hard floor and bidding): protected core must fit B.
  biddingPool = [...normalizedCandidates, ...s4Accepted];
  const protectedOnlyFrame = buildFrame([], []);
  const protectedOnlyTokens = measure(protectedOnlyFrame.frameXml);
  if (protectedOnlyTokens > B) {
    throwBudgetViolation(
      `Protected workspace core (redlines + goal + pinned variables + metamemory + conflict disclosure) requires ${protectedOnlyTokens} tokens, exceeding budgetTokens=${B}`,
      {
        budgetTokens: B,
        requiredTokens: protectedOnlyTokens,
        components: {
          redlines: measure(redlinesXml),
          goal: measure(goalXml),
          pinned: measure(pinnedXml),
          metamemory: measure(renderMetamemoryXml(protectedOnlyFrame.metamemory)),
          uncertaintyDisclosure: measure(disclosureXml)
        }
      }
    );
  }

  // Sensory hard floor allocation: newest-first inside K window; never evicted by
  // candidate/S4 bidding; inner XML capped by bufferMaxTokens (Q2: 1024 / 512).
  const selectedSensory = [];
  const sensoryTruncatedIds = [];
  const sensoryInnerBlockXml = (arr) => {
    if (arr.length === 0) return '';
    const inner = [...arr].sort((a, b) => (a.orderKey - b.orderKey) || (a.originalIndex - b.originalIndex)).map(renderSensoryUnit);
    return `<sensory_buffer max_tokens="${bufferCap}" count="${inner.length}">\n  ${inner.join('\n  ')}\n</sensory_buffer>`;
  };
  const sensoryInnerTokensOf = (arr) => arr.length === 0 ? 0 : measure(sensoryInnerBlockXml(arr));

  const newestFirstWindow = [...windowTurns].reverse();
  for (const turn of newestFirstWindow) {
    const verbatimUnit = { ...turn, truncated: false };
    const candidateArr = [...selectedSensory, verbatimUnit];
    if (sensoryInnerTokensOf(candidateArr) <= bufferCap && measure(buildFrame(candidateArr, []).frameXml) <= B) {
      selectedSensory.push(verbatimUnit);
      continue;
    }
    if (selectedSensory.length === 0 && turn.content.length > 0) {
      // Only the newest turn gets a deterministic verbatim prefix excerpt fallback
      // when it alone exceeds the remaining cap; older turns stay omitted honestly.
      let lo = 1;
      let hi = turn.content.length;
      let bestLen = 0;
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const testUnit = { ...turn, content: `${turn.content.slice(0, mid)}…`, truncated: true };
        const testArr = [...selectedSensory, testUnit];
        if (sensoryInnerTokensOf(testArr) <= bufferCap && measure(buildFrame(testArr, []).frameXml) <= B) {
          bestLen = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (bestLen >= 1) {
        selectedSensory.push({ ...turn, content: `${turn.content.slice(0, bestLen)}…`, truncated: true });
        sensoryTruncatedIds.push(turn.eventId);
      }
    }
  }

  // High-water rolling compression (PLAN 7.4): only non-sensory pool compressed;
  // recent K raw sensory turns are NOT compressed by rolling summary (RFC-06).
  let workingCandidates = normalizedCandidates.map((c) => ({ ...c }));
  const baseUnitsForHighWater = [...workingCandidates, ...s4Accepted];
  const uncompressedBuild = buildFrame(selectedSensory, baseUnitsForHighWater);
  const uncompressedTokens = measure(uncompressedBuild.frameXml);
  const highWaterTriggered = uncompressedTokens > B * profile.highWaterRatio;
  const compressedPointerIds = [];

  if (highWaterTriggered) {
    const sortedForDedup = [...workingCandidates].sort(compareAllocationOrder);
    const seenSlotContent = new Set();
    const deduped = [];
    for (const u of sortedForDedup) {
      const key = JSON.stringify([u.slot, u.content.trim()]);
      if (seenSlotContent.has(key)) {
        foldedDuplicateIds.push(u.eventId);
        omittedExcludedIds.add(u.eventId);
        staticOmitted.push({ eventId: u.eventId, reason: 'folded_duplicate', slot: u.slot });
        continue;
      }
      seenSlotContent.add(key);
      deduped.push(u);
    }
    workingCandidates = deduped;

    for (const u of workingCandidates) {
      if (u.anchor && u.anchor.uri !== null && u.content.length > pointerSummaryMaxChars) {
        u.compressed = true;
        u.excerpt = deterministicExcerpt(u.content, pointerSummaryMaxChars);
        compressedPointerIds.push(u.eventId);
      }
    }
  }

  biddingPool = [...workingCandidates, ...s4Accepted];
  const allocationOrdered = [...biddingPool].sort(compareAllocationOrder);
  const includedUnits = [];
  const fokEvidenceCapOmitted = [];
  let fokEvidenceTokensUsed = 0;
  for (const u of allocationOrdered) {
    const isRegularEvidence = !u.isCustomSlot && u.slot === 'evidence';
    const itemTokens = isRegularEvidence ? measure(renderUnitXml(u)) : 0;
    if (fokEnabled && isRegularEvidence && fokEvidenceTokensUsed + itemTokens > fokEvidenceCapTokens) {
      fokEvidenceCapOmitted.push({ eventId: u.eventId, slot: u.slot, score: u.score, salience: u.salience, tokens: itemTokens });
      omittedExcludedIds.add(u.eventId);
      staticOmitted.push({ eventId: u.eventId, reason: 'fok_evidence_slot_cap', slot: u.slot, score: u.score, salience: u.salience });
      continue;
    }
    const trial = [...includedUnits, u];
    const built = buildFrame(selectedSensory, trial);
    if (measure(built.frameXml) <= B) {
      includedUnits.push(u);
      if (fokEnabled && isRegularEvidence) fokEvidenceTokensUsed += itemTokens;
    }
  }

  // Final exact guarantee loop: never return a frame exceeding countTokens budget.
  // status_warnings index (non-protected) is shed only after all candidate units.
  let includeStatusWarnings = true;
  while (true) {
    const built = buildFrame(selectedSensory, includedUnits, includeStatusWarnings);
    if (measure(built.frameXml) <= B) break;
    if (includedUnits.length > 0) {
      includedUnits.sort(compareEvictionOrder);
      includedUnits.shift();
      continue;
    }
    if (includeStatusWarnings && statusWarningsXml.length > 0) {
      includeStatusWarnings = false;
      continue;
    }
    throwBudgetViolation(
      `Workspace frame exceeds hard budget (${measure(built.frameXml)} > ${B}) even with all non-protected units pruned`,
      { budgetTokens: B, requiredTokens: measure(built.frameXml) }
    );
  }

  const finalBuild = buildFrame(selectedSensory, includedUnits, includeStatusWarnings);
  const tokenCount = measure(finalBuild.frameXml);
  if (tokenCount > B) {
    throwBudgetViolation(`Internal budget invariant violated: ${tokenCount} > ${B}`, { budgetTokens: B, requiredTokens: tokenCount });
  }

  const includedFinal = [...finalBuild.includedList].sort((a, b) => utf8Compare(a.eventId, b.eventId));
  const omittedFinal = finalBuild.omittedList;
  const sensorySelectedIds = selectedSensory.map((s) => s.eventId).sort(utf8Compare);
  const windowIdSet = new Set(windowTurns.map((t) => t.eventId));
  const sensoryOmittedIds = omittedFinal
    .map((o) => o.eventId)
    .filter((id) => windowIdSet.has(id))
    .sort(utf8Compare);

  let fokAudit = null;
  let fokTopLevel = null;
  if (fokEnabled) {
    const evidenceIncluded = includedFinal.filter((it) => it.slot === 'evidence');
    const evidenceTokensIncluded = evidenceIncluded.reduce((acc, it) => acc + (Number.isFinite(it.tokens) ? it.tokens : 0), 0);
    const evidenceCapOmittedIds = sortFokIds(fokEvidenceCapOmitted.map((x) => x.eventId));
    const evidenceCapOmittedTokens = fokEvidenceCapOmitted.reduce((acc, x) => acc + (Number.isFinite(x.tokens) ? x.tokens : 0), 0);
    const appliedPolicy = {
      version: fokPolicy.version,
      band: fokPolicy.band,
      evidenceTokenRatio: fokPolicy.evidenceTokenRatio,
      evidenceCapTokens: fokEvidenceCapTokens,
      evidencePriority: fokPolicy.evidencePriority,
      evidenceTokensIncluded,
      evidenceCapOmittedCount: evidenceCapOmittedIds.length,
      evidenceCapOmittedIds,
      evidenceCapOmittedTokens,
      evidenceCapRespected: evidenceTokensIncluded <= fokEvidenceCapTokens
    };
    fokAudit = {
      schema: fokResult.schema,
      enabled: true,
      score: fokResult.fokScore,
      band: fokResult.fokBand,
      signals: fokResult.signals,
      weights: fokResult.weights,
      thresholds: fokResult.thresholds,
      drillDown: fokResult.drillDown,
      policy: appliedPolicy,
      finalMetamemory: finalBuild.metamemory
    };
    fokTopLevel = {
      schema: fokResult.schema,
      score: fokResult.fokScore,
      band: fokResult.fokBand,
      signals: fokResult.signals,
      weights: fokResult.weights,
      thresholds: fokResult.thresholds,
      drillDown: fokResult.drillDown,
      policy: appliedPolicy
    };
  }

  const audit = {
    budgetTokens: B,
    countTokensMode: input.countTokens !== undefined ? 'injected' : 'default_conservative_estimate',
    highWaterRatio: profile.highWaterRatio,
    highWaterTriggered,
    uncompressedTokens,
    postCompressionTokens: measure(buildFrame(selectedSensory, biddingPool).frameXml),
    bufferMaxTokens: bufferCap,
    highSalienceThreshold: profile.highSalienceThreshold,
    prunedHighSalienceIds: finalBuild.prunedHighSalienceIds,
    declaredSlots: [...finalBuild.metamemoryAudit.declaredSlots],
    coveredSlots: [...finalBuild.metamemoryAudit.coveredSlots],
    missingSlots: [...finalBuild.metamemoryAudit.missingSlots],
    querySparseKeys: [...finalBuild.metamemoryAudit.querySparseKeys],
    coveredQueryKeys: [...finalBuild.metamemoryAudit.coveredQueryKeys],
    coveredQueryKeySources: Object.fromEntries(
      finalBuild.metamemoryAudit.coveredQueryKeys.map((k) => [
        k,
        includedFinal.filter((it) => Array.isArray(it.sparseKeys) && it.sparseKeys.includes(k)).map((it) => it.eventId)
      ])
    ),
    missingQueryKeys: [...finalBuild.metamemoryAudit.missingQueryKeys],
    compressedPointerIds: [...compressedPointerIds].sort(utf8Compare),
    foldedDuplicateIds: [...foldedDuplicateIds].sort(utf8Compare),
    supersededFoldedIds: [...supersededFoldedIds].sort(utf8Compare),
    duplicateCandidateCount,
    sensory: {
      windowTurns: K,
      windowTurnCount: windowTurns.length,
      selectedIds: sensorySelectedIds,
      omittedIds: sensoryOmittedIds,
      truncatedIds: [...sensoryTruncatedIds].sort(utf8Compare),
      innerTokens: sensoryInnerTokensOf(selectedSensory)
    },
    s3Summary: stats && stats.s3 ? stats.s3 : null,
    s4: {
      providerCount: s4Providers.length,
      proposalCount: s4RawEntries.length,
      admittedAfterCapCount: s4Accepted.length,
      budgetTokens: s4BudgetTokens,
      budgetUsedTokens: s4BudgetUsedTokens,
      acceptedCount: includedUnits.filter((u) => u.isCustomSlot).length,
      rejected: [...s4ProviderRejected, ...s4Arb.rejected, ...s4BudgetRejected]
    },
    needsRevalCount,
    statusWarningsIncluded: includeStatusWarnings && statusWarningsXml.length > 0,
    unresolvedConflictCount: unresolvedConflicts,
    sourceDriftCount,
    ...(usingOnlineWriteSide ? {
      onlineWriteSide: {
        foldGroupCount: onlineWriteSideFoldGroupCount,
        foldedMemberCount: onlineWriteSideFoldedMemberCount
      }
    } : {}),
    ...(fokEnabled ? { fok: fokAudit } : {})
  };

  return deepCloneFrozen({
    frameXml: finalBuild.frameXml,
    metamemory: finalBuild.metamemory,
    included: includedFinal,
    omitted: omittedFinal,
    tokenCount,
    audit,
    ...(fokEnabled ? { fok: fokTopLevel } : {})
  });
}
