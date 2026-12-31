import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, sortStringsUtf8, utf8Compare } from '../schema/canonical.js';
import { rankBm25 } from '../store/bm25.js';

export const RECALL_DEFAULT_LIMIT = 50;
export const DEFAULT_SPARSE_ONLY_FLOOR = 0.1;
export const DEFAULT_VECTOR_WEIGHT = 0.5;
export const DISCLOSURE_ITEMS_CAP = 100;

const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const SPARSE_KEY_IN_TEXT = /\b(?:topic|entity|project|ns|file|sym|error|param):[A-Za-z0-9_./\-\u3400-\u4DBF\u4E00-\u9FFF]+/g;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ContractValidationError(`${label} must be a non-empty string`);
  }
  return value;
}

function normalizeIso(value, label) {
  assertNonEmptyString(value, label);
  if (!ISO_PATTERN.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new ContractValidationError(`${label} must be a valid ISO-8601 timestamp string`);
  }
  return new Date(Date.parse(value)).toISOString();
}

function clamp01(n) {
  return Math.min(1, Math.max(0, n));
}

function stringArray(value, label) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ContractValidationError(`${label} must be an array of strings`);
  for (let i = 0; i < value.length; i += 1) assertNonEmptyString(value[i], `${label}[${i}]`);
  return sortStringsUtf8(value);
}

function extractScopeFields(source) {
  if (!isPlainObject(source)) return {};
  const out = {};
  const pid = source.projectId !== undefined ? source.projectId : source.project_id;
  const bid = source.branchId !== undefined ? source.branchId : source.branch_id;
  const persp = source.perspectiveId !== undefined ? source.perspectiveId : source.perspective_id;
  if (pid !== undefined) out.projectId = pid;
  if (bid !== undefined) out.branchId = bid;
  if (persp !== undefined) out.perspectiveId = persp;
  return out;
}

/**
 * Normalize hard scope parameters. projectId is mandatory (never silently defaults
 * to a global scan); branchId and perspectiveId default to 'main' and 'global'.
 */
export function normalizeScope(options = {}) {
  const fromScope = extractScopeFields(options.scope);
  const flat = extractScopeFields(options);
  const merged = { ...fromScope, ...flat };
  assertNonEmptyString(merged.projectId, 'scope.projectId (hard scope isolation requires explicit project_id)');
  const branchId = merged.branchId === undefined ? 'main' : merged.branchId;
  const perspectiveId = merged.perspectiveId === undefined ? 'global' : merged.perspectiveId;
  assertNonEmptyString(branchId, 'branchId');
  assertNonEmptyString(perspectiveId, 'perspectiveId');
  return Object.freeze({
    project_id: merged.projectId,
    branch_id: branchId,
    perspective_id: perspectiveId
  });
}

/**
 * Shared hard-scope predicate. Baseline-2b MUST reuse this exact predicate (RFC-04)
 * so that baseline and system apply byte-identical scope isolation.
 */
export function makeScopePredicate(scopeOptions = {}) {
  const scope = normalizeScope(scopeOptions);
  const predicate = (event) => Boolean(
    event &&
    event.scope &&
    event.scope.project_id === scope.project_id &&
    event.branch_id === scope.branch_id &&
    event.perspective_id === scope.perspective_id
  );
  predicate.scope = scope;
  return predicate;
}

/**
 * Extract explicit namespace sparse keys of form 'prefix:value' from free text.
 * Deterministic and zero-model; implicit entities are deliberately NOT guessed
 * (query_key_coverage is auxiliary, slot_coverage is primary per RFC-08 / docs/04).
 */
export function extractSparseKeysFromText(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const found = [];
  for (const m of text.matchAll(SPARSE_KEY_IN_TEXT)) found.push(m[0]);
  return sortStringsUtf8(found);
}

function hasForbiddenS3Marker(proposal) {
  if (!isPlainObject(proposal)) return true;
  if (proposal.modifiesActivation === true || proposal.activation !== undefined) return true;
  const stringFields = ['key', 'value', 'tag', 'label', 'trustTier'];
  for (const f of stringFields) {
    if (proposal[f] === 'SYSTEM_REDLINE') return true;
  }
  if (Array.isArray(proposal.tags) && proposal.tags.includes('SYSTEM_REDLINE')) return true;
  return false;
}

/**
 * Minimal S3 ProposalArbiter hard checks (docs/09 3.4, RFC-11):
 *  1. Schema/type validation; reject SYSTEM_REDLINE labels and persistent activation edits.
 *  2. Per-event net delta summed then clamped to [-0.25, +0.25]; USER_VERIFIED and
 *     SYSTEM_REDLINE entries are protected from net-negative delta.
 *  3. Pool-external injection must pass scope predicate (project/branch/perspective)
 *     and SUPERSEDES + lifecycle filtering. Returns accepted injections separately.
 * Pure query-time computation: never writes Journal or DerivedStore.
 */
export function arbitrateS3Proposals(proposals, { poolCandidates, derivedStore, scopePredicate, lifecycleAllowed }) {
  const rejected = [];
  const deltasByEvent = new Map();

  for (let i = 0; i < proposals.length; i += 1) {
    const item = proposals[i];
    const moduleName = item && typeof item.__moduleName === 'string' ? item.__moduleName : 'unknown';
    const proposal = item && isPlainObject(item.__proposal) ? item.__proposal : item;

    if (!isPlainObject(proposal) || hasForbiddenS3Marker(proposal)) {
      rejected.push({ index: i, type: null, targetId: null, moduleName, reason: 'schema_or_redline_or_activation_forbidden' });
      continue;
    }

    if (proposal.type === 'rerank_score_delta') {
      if (typeof proposal.eventId !== 'string' || proposal.eventId.length === 0 ||
          typeof proposal.delta !== 'number' || !Number.isFinite(proposal.delta)) {
        rejected.push({ index: i, type: proposal.type, targetId: proposal.eventId || null, moduleName, reason: 'invalid_delta_fields' });
        continue;
      }
      const target = poolCandidates.get(proposal.eventId);
      if (!target) {
        rejected.push({ index: i, type: proposal.type, targetId: proposal.eventId, moduleName, reason: 'not_in_pool' });
        continue;
      }
      const list = deltasByEvent.get(proposal.eventId) || [];
      list.push({ delta: proposal.delta, moduleName });
      deltasByEvent.set(proposal.eventId, list);
      continue;
    }

    if (proposal.type === 'propose_candidate_injection') {
      if (typeof proposal.eventId !== 'string' || proposal.eventId.length === 0 ||
          typeof proposal.priorScore01 !== 'number' || !Number.isFinite(proposal.priorScore01) ||
          proposal.priorScore01 < 0 || proposal.priorScore01 > 1 ||
          typeof proposal.reason !== 'string' || proposal.reason.trim().length === 0) {
        rejected.push({ index: i, type: proposal.type, targetId: proposal.eventId || null, moduleName, reason: 'invalid_injection_fields' });
        continue;
      }
      if (poolCandidates.has(proposal.eventId)) {
        rejected.push({ index: i, type: proposal.type, targetId: proposal.eventId, moduleName, reason: 'already_in_pool' });
        continue;
      }
      rejected.push({
        index: i,
        type: proposal.type,
        targetId: proposal.eventId,
        moduleName,
        reason: 'deferred_to_injection_check',
        _deferredInjection: true,
        _proposal: proposal
      });
      continue;
    }

    rejected.push({ index: i, type: proposal.type || null, targetId: null, moduleName, reason: 'unknown_proposal_type' });
  }

  const netDeltaByEvent = new Map();
  for (const [eventId, entries] of deltasByEvent.entries()) {
    const target = poolCandidates.get(eventId);
    const sum = entries.reduce((acc, e) => acc + e.delta, 0);
    let net = Math.max(-0.25, Math.min(0.25, sum));
    const protectedTrust = target.trustTier === 'USER_VERIFIED' || target.trustTier === 'SYSTEM_REDLINE' || target.kind === 'redline';
    if (protectedTrust && net < 0) net = 0;
    netDeltaByEvent.set(eventId, { net, contributors: entries.map((e) => e.moduleName) });
  }

  const injections = [];
  const finalRejected = [];
  for (const r of rejected) {
    if (!r._deferredInjection) {
      finalRejected.push({ index: r.index, type: r.type, targetId: r.targetId, moduleName: r.moduleName, reason: r.reason });
      continue;
    }
    const { targetId, _proposal: proposal } = r;
    const event = derivedStore.eventsById.get(targetId);
    if (!event || !scopePredicate(event)) {
      finalRejected.push({ index: r.index, type: r.type, targetId, moduleName: r.moduleName, reason: 'scope_predicate_rejected' });
      continue;
    }
    const state = derivedStore.states.get(targetId);
    if (!state || state.status === 'superseded' || state.supersededBy !== null) {
      finalRejected.push({ index: r.index, type: r.type, targetId, moduleName: r.moduleName, reason: 'superseded_filter_rejected' });
      continue;
    }
    if (!lifecycleAllowed(state, proposal, r.moduleName)) {
      finalRejected.push({ index: r.index, type: r.type, targetId, moduleName: r.moduleName, reason: 'lifecycle_filter_rejected' });
      continue;
    }
    injections.push({ proposal, moduleName: r.moduleName });
  }

  return { netDeltaByEvent, injections, rejected: finalRejected };
}

function buildCandidateRecord({ event, state, bm25Entry, maxBm25, sparseHit, vectorScore, vectorWeight, sparseOnlyFloor, anchorDrift, injectedBy = null, priorScore01 = null, queryPromoted = false, promotionProposal = null }) {
  const bm25Score = bm25Entry ? bm25Entry.score : 0;
  const bm25Norm = maxBm25 > 0 ? bm25Score / maxBm25 : 0;
  const sparseHitCount = sparseHit ? sparseHit.hitCount : 0;
  const hitKeys = sparseHit ? [...sparseHit.hitKeys] : [];

  let lexicalSignal = bm25Norm;
  if (bm25Norm === 0 && sparseHitCount > 0) lexicalSignal = sparseOnlyFloor;
  if (vectorScore !== null && vectorScore !== undefined) {
    lexicalSignal = Math.max(lexicalSignal, vectorWeight * vectorScore);
  }

  const baseStatus = state.status;
  const promoted = queryPromoted === true && baseStatus === 'latent';
  const status = promoted ? 'active' : (anchorDrift && baseStatus === 'active' ? 'source_drift' : baseStatus);
  const scopeBoost = 1.0; // exact equality already enforced by hard scope filter
  const activationWeight = 0.5 + 0.5 * clamp01(state.activation);
  const baseScore = priorScore01 !== null ? clamp01(priorScore01) : clamp01(lexicalSignal * scopeBoost * activationWeight);

  const matchedBy = [];
  if (bm25Score > 0) matchedBy.push('bm25');
  if (sparseHitCount > 0) matchedBy.push('sparse');
  if (vectorScore !== null && vectorScore !== undefined) matchedBy.push('vector');
  if (priorScore01 !== null) matchedBy.push('s3_injection');

  return {
    eventId: event.id,
    id: event.id,
    seq: event.seq,
    kind: event.kind,
    content: event.content,
    trustTier: event.trustTier,
    signalSource: event.signal_source,
    branch_id: event.branch_id,
    perspective_id: event.perspective_id,
    project_id: event.scope.project_id,
    sparseKeys: [...event.sparseKeys],
    status,
    baseStatus,
    sourceDrift: Boolean(anchorDrift),
    recorded_sim_time: event.recorded_sim_time,
    validFrom: state.validFrom,
    effectiveValidTo: state.effectiveValidTo,
    supersededBy: state.supersededBy,
    dirtySourceIds: [...(state.dirtySourceIds || [])],
    dirtyReason: state.dirtyReason || null,
    anchor: { ...event.anchor },
    provenance: {
      sourceTurn: event.provenance.sourceTurn,
      parentIds: [...event.provenance.parentIds],
      derivedFrom: [...event.provenance.derivedFrom],
      toolCallId: event.provenance.toolCallId
    },
    activation: state.activation,
    activationWeight,
    lexicalSignal,
    bm25Score,
    sparseHitCount,
    hitKeys,
    matchedTokens: bm25Entry ? [...bm25Entry.matchedTokens] : [],
    scopeBoost,
    vectorScore: vectorScore === undefined ? null : vectorScore,
    baseScore,
    score: baseScore,
    rerankDelta: 0,
    injectedBy,
    ...(promoted ? {
      queryPromoted: true,
      promotionReason: promotionProposal && typeof promotionProposal.reason === 'string' ? promotionProposal.reason : null,
      promotionBridgeDepth: promotionProposal && Number.isSafeInteger(promotionProposal.bridgeDepth) ? promotionProposal.bridgeDepth : 2,
      promotionBridgeClass: promotionProposal && typeof promotionProposal.bridgeClass === 'string' ? promotionProposal.bridgeClass : null,
      promotionSlots: promotionProposal && Array.isArray(promotionProposal.structuralSlots) ? [...promotionProposal.structuralSlots] : [],
      promotionPatternSignature: promotionProposal && typeof promotionProposal.patternSignature === 'string' ? promotionProposal.patternSignature : null
    } : {}),
    matchedBy
  };
}

function checkTimeWindow(state, event, tMs) {
  if (tMs === null) return true;
  const fromMs = Date.parse(state.validFrom || event.validFrom);
  const toRaw = state.effectiveValidTo !== null ? state.effectiveValidTo : event.validTo;
  const toMs = toRaw === null || toRaw === undefined ? null : Date.parse(toRaw);
  return fromMs <= tMs && (toMs === null || tMs < toMs);
}

function resolveAnchorDrift(event, options) {
  const anchor = event.anchor;
  if (anchor && anchor.kind !== 'none' && anchor.contentHash !== null) {
    let currentHash = null;
    if (typeof options.anchorHashResolver === 'function') {
      const res = options.anchorHashResolver(anchor, event);
      if (res && typeof res.then === 'function') {
        throw new ContractValidationError('anchorHashResolver must be synchronous (recall is a deterministic sync funnel)');
      }
      if (typeof res === 'string' && res.length > 0) currentHash = res;
    } else if (options.currentAnchorHashes !== undefined && options.currentAnchorHashes !== null) {
      const src = options.currentAnchorHashes;
      const lookup = (k) => (src instanceof Map ? src.get(k) : Object.hasOwn(src, k) ? src[k] : undefined);
      const byId = lookup(event.id);
      const byUri = lookup(anchor.uri);
      if (typeof byId === 'string' && byId.length > 0) currentHash = byId;
      else if (typeof byUri === 'string' && byUri.length > 0) currentHash = byUri;
    }
    if (currentHash !== null && currentHash !== anchor.contentHash) return true;
  }
  if (options.sourceDriftIds !== undefined && options.sourceDriftIds !== null) {
    if (Array.isArray(options.sourceDriftIds) && options.sourceDriftIds.includes(event.id)) return true;
    if (options.sourceDriftIds instanceof Set && options.sourceDriftIds.has(event.id)) return true;
  }
  return false;
}

function collectScopeConflicts(derivedStore, scopePredicate) {
  const pairs = [];
  const seen = new Set();
  for (const c of derivedStore.conflicts) {
    const srcEvt = derivedStore.eventsById.get(c.sourceId);
    const tgtEvt = derivedStore.eventsById.get(c.targetId);
    // Both endpoints MUST exist and belong to the current hard scope; otherwise
    // a cross-project conflict attempt would leak project B content into scope A.
    if (!srcEvt || !tgtEvt || !scopePredicate(srcEvt) || !scopePredicate(tgtEvt)) continue;
    const srcState = derivedStore.states.get(c.sourceId);
    const tgtState = derivedStore.states.get(c.targetId);
    if (!srcState || !tgtState) continue;
    if (srcState.status === 'superseded' || tgtState.status === 'superseded') continue;
    const key = `${c.sourceId}|${c.targetId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({
      sourceId: c.sourceId,
      targetId: c.targetId,
      sourceSeq: srcEvt.seq,
      targetSeq: tgtEvt.seq,
      sourceContent: srcEvt.content,
      targetContent: tgtEvt.content,
      sourceTrustTier: srcEvt.trustTier,
      targetTrustTier: tgtEvt.trustTier,
      sourceAnchor: { ...srcEvt.anchor },
      targetAnchor: { ...tgtEvt.anchor },
      sourceKind: srcEvt.kind,
      targetKind: tgtEvt.kind,
      reason: c.reason,
      simTime: c.simTime,
      epistemicStatus: 'contested'
    });
  }
  pairs.sort((a, b) => (a.sourceSeq - b.sourceSeq) || (a.targetSeq - b.targetSeq) || utf8Compare(a.sourceId, b.sourceId) || utf8Compare(a.targetId, b.targetId));
  return pairs;
}

function summarizeWarningEvent(event, state, sourceDrift) {
  return {
    eventId: event.id,
    seq: event.seq,
    content: event.content,
    trustTier: event.trustTier,
    kind: event.kind,
    status: sourceDrift && state.status === 'active' ? 'source_drift' : state.status,
    dirtySourceIds: [...(state.dirtySourceIds || [])],
    anchor: { ...event.anchor }
  };
}

function runRecall(options, runtimeContext = {}) {
  const derivedStore = options.derivedStore || runtimeContext.derivedStore;
  const goalTracker = options.goalTracker !== undefined ? options.goalTracker : (runtimeContext.goalTracker || null);

  if (!derivedStore || !(derivedStore.eventsById instanceof Map) || !(derivedStore.states instanceof Map) ||
      !derivedStore.sparseIndex || typeof derivedStore.sparseIndex.queryByKeys !== 'function' ||
      !Array.isArray(derivedStore.conflicts)) {
    throw new ContractValidationError('recall requires a DerivedStore-like derivedStore (eventsById, states, sparseIndex, conflicts)');
  }

  const scope = normalizeScope(options);
  const scopePredicate = makeScopePredicate(scope);
  const query = options.query === undefined ? '' : options.query;
  if (typeof query !== 'string') throw new ContractValidationError('query must be a string');

  const limit = options.limit === undefined ? RECALL_DEFAULT_LIMIT : options.limit;
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new ContractValidationError('limit must be a positive safe integer');
  }

  const sparseOnlyFloor = options.sparseOnlyFloor === undefined ? DEFAULT_SPARSE_ONLY_FLOOR : options.sparseOnlyFloor;
  if (typeof sparseOnlyFloor !== 'number' || !Number.isFinite(sparseOnlyFloor) || sparseOnlyFloor < 0 || sparseOnlyFloor > 1) {
    throw new ContractValidationError('sparseOnlyFloor must be in [0, 1]');
  }
  const vectorWeight = options.vectorWeight === undefined ? DEFAULT_VECTOR_WEIGHT : options.vectorWeight;
  if (typeof vectorWeight !== 'number' || !Number.isFinite(vectorWeight) || vectorWeight < 0 || vectorWeight > 1) {
    throw new ContractValidationError('vectorWeight must be in [0, 1]');
  }

  const includeSuperseded = options.includeSuperseded === true;
  const historical = options.historical === true;
  const includeLatent = options.includeLatent === true;
  const ignoreTimeWindow = options.ignoreTimeWindow === true;
  const includeUnmatched = options.includeUnmatched === true;

  // Goal keys are scoped to (project_id, branch_id) only — never read another scope's goal.
  let goalRecord = null;
  if (options.goal && typeof options.goal === 'object') {
    goalRecord = options.goal;
  } else if (typeof options.goal === 'string' && options.goal.length > 0) {
    goalRecord = { text: options.goal, sparseKeys: extractSparseKeysFromText(options.goal) };
  } else if (goalTracker && typeof goalTracker.getGoal === 'function') {
    goalRecord = goalTracker.getGoal({ projectId: scope.project_id, branchId: scope.branch_id });
  }

  // Step 1: hard triple-scope filter first; non-matching items never enter BM25 stats.
  const scopedEvents = [...derivedStore.eventsById.values()]
    .filter((e) => scopePredicate(e))
    .sort((a, b) => (a.seq - b.seq) || utf8Compare(a.id, b.id));

  // Resolve query time t deterministically: explicit simTime > injected clock > scope max recorded_sim_time.
  let effectiveSimTime = null;
  if (options.simTime !== undefined && options.simTime !== null) {
    effectiveSimTime = normalizeIso(options.simTime, 'simTime');
  } else if (options.clock && typeof options.clock.nowIso === 'function') {
    effectiveSimTime = normalizeIso(options.clock.nowIso(), 'clock.nowIso()');
  } else if (scopedEvents.length > 0) {
    const maxMs = scopedEvents.reduce((mx, e) => Math.max(mx, Date.parse(e.recorded_sim_time)), 0);
    effectiveSimTime = new Date(maxMs).toISOString();
  }
  const tMs = effectiveSimTime === null ? null : Date.parse(effectiveSimTime);

  // Step 2: sparse key union (query + explicit + goal) with per-candidate exact hit counts.
  const querySparseKeys = sortStringsUtf8([
    ...extractSparseKeysFromText(query),
    ...stringArray(options.sparseKeys, 'sparseKeys')
  ]);
  const goalSparseKeys = goalRecord && Array.isArray(goalRecord.sparseKeys) ? stringArray(goalRecord.sparseKeys, 'goal.sparseKeys') : [];
  const retrievalSparseKeys = sortStringsUtf8([...querySparseKeys, ...goalSparseKeys]);

  const sparseHitMap = new Map();
  if (retrievalSparseKeys.length > 0) {
    const sparseRows = derivedStore.sparseIndex.queryByKeys({
      keys: retrievalSparseKeys,
      projectId: scope.project_id,
      branchId: scope.branch_id,
      perspectiveId: scope.perspective_id
    });
    for (const row of sparseRows) {
      const evt = derivedStore.eventsById.get(row.eventId);
      if (!evt || !scopePredicate(evt)) continue; // defense-in-depth scope check
      sparseHitMap.set(row.eventId, { hitKeys: [...row.hitKeys], hitCount: row.hitCount });
    }
  }

  // Step 3: BM25 computed strictly over the isolated scope pool S.
  const docs = scopedEvents.map((e) => ({ id: e.id, text: e.content, seq: e.seq }));
  const bm25Ranked = query.trim().length > 0 ? rankBm25({ query, docs }) : [];
  const bm25Map = new Map();
  let maxBm25 = 0;
  for (const r of bm25Ranked) {
    bm25Map.set(r.id, r);
    if (r.score > maxBm25) maxBm25 = r.score;
  }

  const vectorHits = runtimeContext.vectorHits || null;
  const forceIncludeSet = new Set(stringArray(options.forceIncludeIds, 'forceIncludeIds'));

  const allowLatentStructuralInjection = options.allowLatentStructuralInjection === true;
  const latentBridgeModules = new Set(['PatternCompleter', 'EncodingSpecificityMatcher']);
  const lifecycleAllowed = (state, proposal = null, moduleName = null) => {
    if (state.status === 'superseded') return includeSuperseded || historical;
    if (state.status === 'latent') {
      if (includeLatent) return true;
      if (allowLatentStructuralInjection && proposal && proposal.queryTimePromotion === true &&
          proposal.bridgeDepth === 2 && typeof moduleName === 'string' && latentBridgeModules.has(moduleName)) {
        return true;
      }
      return false;
    }
    return true;
  };

  let lifecycleExcludedCount = 0;
  let timeWindowExcludedCount = 0;
  let sourceDriftScopeCount = 0;
  let needsRevalScopeCount = 0;
  const needsRevalItems = [];
  const sourceDriftItems = [];
  const survivingRecords = [];

  for (const event of scopedEvents) {
    const state = derivedStore.states.get(event.id);
    if (!state) continue;
    const sparseHit = sparseHitMap.get(event.id) || null;
    const vectorScore = vectorHits && vectorHits.has(event.id) ? vectorHits.get(event.id) : null;
    const anchorDrift = state.status !== 'superseded' && (state.status === 'source_drift' || resolveAnchorDrift(event, options));

    // Scope-wide warning counters (pre-prune: limit/budget cuts never hide drift or dirty flags).
    if (state.status !== 'superseded') {
      if (state.status === 'needs_reval') {
        needsRevalScopeCount += 1;
        if (needsRevalItems.length < DISCLOSURE_ITEMS_CAP) {
          needsRevalItems.push(summarizeWarningEvent(event, state, false));
        }
      }
      if (anchorDrift) {
        sourceDriftScopeCount += 1;
        if (sourceDriftItems.length < DISCLOSURE_ITEMS_CAP) {
          sourceDriftItems.push(summarizeWarningEvent(event, state, true));
        }
      }
    }

    const isSparseMatched = sparseHit !== null;
    const isLexicalMatched = bm25Map.has(event.id);
    const isVectorMatched = vectorScore !== null;
    const isForceIncluded = forceIncludeSet.has(event.id);
    const isFallbackPool = retrievalSparseKeys.length === 0 && query.trim().length === 0 && (vectorHits === null || vectorHits.size === 0);

    if (!(isSparseMatched || isLexicalMatched || isVectorMatched || isForceIncluded || includeUnmatched || isFallbackPool)) {
      continue;
    }

    // Step 4: lifecycle folding (superseded excluded from current state by default;
    // needs_reval and source_drift survive into evidence with explicit status).
    if (!lifecycleAllowed(state)) {
      lifecycleExcludedCount += 1;
      continue;
    }

    // Step 5: time window check (also enables historical active_at(t) retrieval).
    if (!ignoreTimeWindow && !checkTimeWindow(state, event, tMs)) {
      timeWindowExcludedCount += 1;
      continue;
    }

    survivingRecords.push(buildCandidateRecord({
      event,
      state,
      bm25Entry: bm25Map.get(event.id) || null,
      maxBm25,
      sparseHit,
      vectorScore,
      vectorWeight,
      sparseOnlyFloor,
      anchorDrift
    }));
  }

  const conflictPairs = collectScopeConflicts(derivedStore, scopePredicate);
  const poolById = new Map(survivingRecords.map((r) => [r.eventId, r]));

  // Minimal S3 rerank scheduling (RFC-11 / docs/09 3.4): query-time only, never persisted.
  const s3Rerankers = options.s3Rerankers === undefined ? [] : options.s3Rerankers;
  if (!Array.isArray(s3Rerankers)) throw new ContractValidationError('s3Rerankers must be an array');

  const s3Audit = {
    rerankerCount: s3Rerankers.length,
    proposalCount: 0,
    appliedDeltaCount: 0,
    acceptedInjectionCount: 0,
    rejected: []
  };

  if (s3Rerankers.length > 0) {
    const rawProposals = [];
    for (let i = 0; i < s3Rerankers.length; i += 1) {
      const entry = s3Rerankers[i];
      const fn = typeof entry === 'function' ? entry : (entry && typeof entry.rerank === 'function' ? entry.rerank.bind(entry) : null);
      const moduleName = (entry && typeof entry.name === 'string' && entry.name.length > 0) ? entry.name : `s3_module_${i}`;
      if (!fn) {
        s3Audit.rejected.push({ index: i, type: null, targetId: null, moduleName, reason: 'invalid_reranker_signature' });
        continue;
      }
      const snapshot = deepCloneFrozen({
        query,
        scope,
        simTime: effectiveSimTime,
        candidates: [...poolById.values()].map((c) => ({
          eventId: c.eventId,
          baseScore: c.baseScore,
          score: c.score,
          status: c.status,
          trustTier: c.trustTier,
          sparseKeys: [...c.sparseKeys]
        }))
      });
      try {
        const out = fn(snapshot);
        if (!Array.isArray(out)) {
          s3Audit.rejected.push({ index: i, type: null, targetId: null, moduleName, reason: 'reranker_returned_non_array' });
          continue;
        }
        for (const p of out) rawProposals.push({ __moduleName: moduleName, __proposal: p });
      } catch (err) {
        s3Audit.rejected.push({ index: i, type: null, targetId: null, moduleName, reason: `reranker_error:${err && err.message ? String(err.message).slice(0, 120) : 'unknown'}` });
      }
    }
    s3Audit.proposalCount = rawProposals.length;

    const arbResult = arbitrateS3Proposals(rawProposals, {
      poolCandidates: poolById,
      derivedStore,
      scopePredicate,
      lifecycleAllowed
    });
    s3Audit.rejected.push(...arbResult.rejected);

    for (const [eventId, info] of arbResult.netDeltaByEvent.entries()) {
      const cand = poolById.get(eventId);
      const nextScore = clamp01(cand.baseScore + info.net);
      cand.rerankDelta = nextScore - cand.baseScore;
      cand.score = nextScore;
      if (info.net !== 0) s3Audit.appliedDeltaCount += 1;
    }

    for (const { proposal, moduleName } of arbResult.injections) {
      const event = derivedStore.eventsById.get(proposal.eventId);
      const state = derivedStore.states.get(proposal.eventId);
      if (!ignoreTimeWindow && !checkTimeWindow(state, event, tMs)) {
        s3Audit.rejected.push({ index: s3Audit.rejected.length, type: proposal.type, targetId: proposal.eventId, moduleName, reason: 'time_window_rejected' });
        continue;
      }
      const rec = buildCandidateRecord({
        event,
        state,
        bm25Entry: bm25Map.get(event.id) || null,
        maxBm25,
        sparseHit: sparseHitMap.get(event.id) || null,
        vectorScore: null,
        vectorWeight,
        sparseOnlyFloor,
        anchorDrift: state.status === 'source_drift' || resolveAnchorDrift(event, options),
        injectedBy: moduleName,
        priorScore01: proposal.priorScore01,
        queryPromoted: proposal.queryTimePromotion === true,
        promotionProposal: proposal
      });
      rec.injectionReason = proposal.reason;
      poolById.set(rec.eventId, rec);
      s3Audit.acceptedInjectionCount += 1;
    }
  }

  // Step 6: base score ordering (slot budget bidding belongs to compiler.js).
  const rankedPool = [...poolById.values()].sort((a, b) => (b.score - a.score) || (a.seq - b.seq) || utf8Compare(a.eventId, b.eventId));
  const candidates = rankedPool.slice(0, limit);

  const vectorAudit = runtimeContext.vectorAudit
    ? { ...runtimeContext.vectorAudit, poolMatchedCount: rankedPool.filter((r) => r.vectorScore !== null).length }
    : null;

  return deepCloneFrozen({
    query,
    scope,
    simTime: effectiveSimTime,
    goalText: goalRecord && typeof goalRecord.text === 'string' ? goalRecord.text : null,
    querySparseKeys,
    retrievalSparseKeys,
    goalSparseKeys,
    indexVersion: {
      lastSeq: derivedStore.lastSeq,
      sparseIndexSize: derivedStore.sparseIndex.size
    },
    candidates,
    stats: {
      scopedPoolSize: scopedEvents.length,
      sparseHitScopedCount: [...sparseHitMap.keys()].length,
      bm25MatchedCount: bm25Ranked.length,
      lifecycleExcludedCount,
      timeWindowExcludedCount,
      prePruneCandidateCount: rankedPool.length,
      returnedCount: candidates.length,
      recallLimitOmittedCount: Math.max(0, rankedPool.length - candidates.length),
      conflictPairs,
      conflictEdgeCount: conflictPairs.length,
      needsRevalCount: needsRevalScopeCount,
      needsRevalItems,
      sourceDriftCount: sourceDriftScopeCount,
      sourceDriftItems,
      // Iron rule 7 counter is conflict edges; needs_reval has its own warning stat.
      unresolvedConflictCount: conflictPairs.length,
      s3: s3Audit,
      vector: vectorAudit
    }
  });
}

/**
 * PLAN 8.2 synchronous recall entry:
 *   recall({ derivedStore, query, scope, branchId, perspectiveId, projectId, simTime, limit, ... })
 * Read-only on DerivedStore (never mutates states or events; drift override is
 * reflected on returned candidate.status so replay hashes stay reproducible).
 */
export function recall(options = {}) {
  if (!isPlainObject(options)) throw new ContractValidationError('recall options must be a plain object');
  return runRecall(options, {});
}

/**
 * Factory binding a DerivedStore (and optional GoalTracker + read-only async
 * VectorRetrieverProvider, default null per RFC-04).
 * VectorRetrieverProvider interface: { name?: string, search(queryText, filter) => Promise<Array<{ eventId?: string, id?: string, score: number }>> }
 */
export function createRecall({ derivedStore, goalTracker = null, vectorProvider = null } = {}) {
  if (vectorProvider !== null && (typeof vectorProvider !== 'object' || typeof vectorProvider.search !== 'function')) {
    throw new ContractValidationError('vectorProvider must be null or implement search(queryText, filter) returning a Promise');
  }

  function recallSync(opts = {}) {
    return runRecall({ ...opts, derivedStore, goalTracker: opts.goalTracker !== undefined ? opts.goalTracker : goalTracker }, {});
  }

  async function recallHybrid(opts = {}) {
    const mergedOpts = { ...opts, derivedStore, goalTracker: opts.goalTracker !== undefined ? opts.goalTracker : goalTracker };
    if (vectorProvider === null) {
      return runRecall(mergedOpts, {});
    }

    const scope = normalizeScope(mergedOpts);
    const query = mergedOpts.query === undefined ? '' : mergedOpts.query;
    const limit = mergedOpts.limit === undefined ? RECALL_DEFAULT_LIMIT : mergedOpts.limit;
    const vectorLimit = mergedOpts.vectorLimit === undefined ? Math.max(limit * 2, 20) : mergedOpts.vectorLimit;
    if (!Number.isSafeInteger(vectorLimit) || vectorLimit < 1) {
      throw new ContractValidationError('vectorLimit must be a positive safe integer');
    }

    const rawResults = await vectorProvider.search(query, {
      projectId: scope.project_id,
      branchId: scope.branch_id,
      perspectiveId: scope.perspective_id,
      limit: vectorLimit
    });
    if (!Array.isArray(rawResults)) {
      throw new ContractValidationError('vectorProvider.search must resolve to an array of { eventId, score }');
    }

    // Never trust vectorProvider metadata: only take IDs + numeric scores, then
    // re-resolve full events from DerivedStore inside runRecall (which enforces
    // scope, lifecycle and time-window filters on every single candidate).
    const rawScoreById = new Map();
    let vectorInvalidCount = 0;
    for (const row of rawResults) {
      if (!row || typeof row !== 'object') { vectorInvalidCount += 1; continue; }
      const id = typeof row.eventId === 'string' ? row.eventId : (typeof row.id === 'string' ? row.id : null);
      if (id === null || typeof row.score !== 'number' || !Number.isFinite(row.score) || row.score < 0) {
        vectorInvalidCount += 1;
        continue;
      }
      rawScoreById.set(id, Math.max(rawScoreById.get(id) || 0, row.score));
    }
    let maxVec = 0;
    for (const s of rawScoreById.values()) if (s > maxVec) maxVec = s;
    const vectorHits = new Map();
    for (const [id, s] of rawScoreById.entries()) {
      vectorHits.set(id, maxVec > 0 ? s / maxVec : 0);
    }

    return runRecall(mergedOpts, {
      vectorHits,
      vectorAudit: {
        providerUsed: true,
        providerName: typeof vectorProvider.name === 'string' ? vectorProvider.name : 'custom',
        rawVectorCount: rawResults.length,
        vectorInvalidCount,
        vectorUniqueValidIds: rawScoreById.size,
        vectorWeight: mergedOpts.vectorWeight === undefined ? DEFAULT_VECTOR_WEIGHT : mergedOpts.vectorWeight
      }
    });
  }

  return Object.freeze({ recall: recallSync, recallHybrid });
}
