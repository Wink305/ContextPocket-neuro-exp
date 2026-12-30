// RFC-14 LSM four-layer read-only materialization (docs/14-rfc-14-lsm-four-layer.md).
//   L0  working-memory MemTable  : transient pure-memory, never persisted
//   L1  episodic blocks + grid   : immutable zero-in-place-edit blocks from WAL
//   L2  compressed bridge layer  : NREM habituation folds, REM bridge edges,
//                                  positive eligibility-trace attributions
//   L3  semantic truth lattice   : schema nodes + minimal ATMS justifications +
//                                  perspective watermarks
// Every layer is a pure deterministic function of the verified ledger (plus
// journal-driven derived tags); nothing here writes the ledger or mutates
// DerivedStore. SourceTags only stay or downgrade.

import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, sha256Hex, sortStringsUtf8, stableStringify, utf8Compare } from '../schema/canonical.js';
import { matchesDerivedPrefix } from '../schema/journal.js';
import {
  deriveSourceTag,
  ledgerEventSourceTag
} from '../experimental/source-tag.js';
import {
  normalizeWriteSideConfig,
  runWriteSidePipeline
} from '../experimental/write-side.js';

export const L0_MEMTABLE_SCHEMA = 'lsm-l0/v1';
export const L1_SCHEMA = 'lsm-l1/v1';
export const L2_SCHEMA = 'lsm-l2/v1';
export const L3_SCHEMA = 'lsm-l3/v1';
export const LSH_LAYER_HASH_SCHEMA = 'lsm-layer-hash/v1';

export const DEFAULT_LSM_CONFIG = Object.freeze({
  traceWindowMs: 6 * 3600 * 1000,
  maxTraceTargets: 2,
  minSchemaSupport: 2,
  maxSchemaNodes: 64,
  l0Capacity: 8
});

function hashOf(value) {
  return sha256Hex(stableStringify(value));
}

function shortId(prefix, value) {
  return `${prefix}_${hashOf(value).slice(0, 16)}`;
}

function scopeOf(event) {
  return {
    project_id: event.scope.project_id,
    branch_id: event.branch_id,
    perspective_id: event.perspective_id
  };
}

function scopeKeyOf(scope) {
  return `${scope.project_id}\u0000${scope.branch_id}\u0000${scope.perspective_id}`;
}

function normalizeExclude(excludeDerivedBy) {
  if (!Array.isArray(excludeDerivedBy)) {
    throw new ContractValidationError('excludeDerivedBy must be an array of prefix strings');
  }
  return excludeDerivedBy;
}

function normalizeConfig(config) {
  if (config === null || config === undefined) return DEFAULT_LSM_CONFIG;
  if (typeof config !== 'object' || Array.isArray(config)) {
    throw new ContractValidationError('lsm config must be a plain object');
  }
  const out = { ...DEFAULT_LSM_CONFIG };
  for (const key of Object.keys(DEFAULT_LSM_CONFIG)) {
    if (config[key] !== undefined) out[key] = config[key];
  }
  for (const key of ['traceWindowMs', 'maxTraceTargets', 'minSchemaSupport', 'maxSchemaNodes', 'l0Capacity']) {
    if (!Number.isSafeInteger(out[key]) || out[key] <= 0) {
      throw new ContractValidationError(`lsm config ${key} must be a positive integer`);
    }
  }
  return Object.freeze(out);
}

function normalizeMaxOps(value, label = 'maxOps') {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ContractValidationError(`${label} must be a non-negative integer`);
  }
  return value;
}

/**
 * Collect derived tags per target event, filtered by excludeDerivedBy prefix
 * segments (hard-uninstall semantics). Read-only over DerivedStore.tags.
 */
function collectDerivedTagsByEvent(derivedStore, excludeDerivedBy) {
  const byEvent = new Map();
  if (!derivedStore || !(derivedStore.tags instanceof Map)) return byEvent;
  const tags = [...derivedStore.tags.values()]
    .filter((t) => !matchesDerivedPrefix(t.derivedBy, excludeDerivedBy))
    .map((t) => ({
      derivedBy: t.derivedBy,
      targetEventId: t.targetEventId,
      key: t.key,
      value: structuredClone(t.value),
      idempotencyKey: t.idempotencyKey
    }))
    .sort((a, b) => utf8Compare(a.derivedBy, b.derivedBy) || utf8Compare(a.idempotencyKey, b.idempotencyKey));
  for (const tag of tags) {
    let list = byEvent.get(tag.targetEventId);
    if (!list) {
      list = [];
      byEvent.set(tag.targetEventId, list);
    }
    list.push(tag);
  }
  return byEvent;
}

function l1EventRecord(e, tags = [], writeSide = null) {
  const record = {
    eventId: e.id,
    seq: e.seq,
    recordedSimTime: e.recorded_sim_time,
    kind: e.kind,
    trustTier: e.trustTier,
    signalSource: e.signal_source,
    sparseKeys: sortStringsUtf8(e.sparseKeys || []),
    content: e.content,
    parentIds: sortStringsUtf8(e.provenance && Array.isArray(e.provenance.parentIds) ? e.provenance.parentIds : []),
    derivedFrom: sortStringsUtf8(e.provenance && Array.isArray(e.provenance.derivedFrom) ? e.provenance.derivedFrom : []),
    sourceTag: ledgerEventSourceTag(e),
    eventHash: hashOf(e),
    derivedTags: tags
  };
  if (writeSide !== null) {
    record.writeSide = {
      contextDiscriminator: writeSide.contextDiscriminator,
      patternSignature: writeSide.patternSignature,
      baseSignature: writeSide.baseSignature,
      injectedSparseKey: writeSide.injectedSparseKey,
      spacetime: writeSide.spacetime,
      predictionError: writeSide.gateDecision.predictionError,
      encodingGainMultiplier: writeSide.gateDecision.encodingGainMultiplier,
      recommendedEncodingGain: writeSide.gateDecision.recommendedEncodingGain,
      habituationAction: writeSide.habituation.action,
      habituationRepetitionCount: writeSide.habituation.repetitionCount,
      habituationMultiplier: writeSide.habituation.sensitivityMultiplier,
      combinedEncodingGain: writeSide.combinedEncodingGain,
      writeAllowed: true,
      ledgerWriteBlocked: false
    };
  }
  return record;
}

/**
 * L1: immutable episodic blocks with spacetime grid coordinates.
 * Default (writeSide=null) keeps the M0.1.6-1 minimal boundary rule: contiguous
 * same-scope runs form a block. Passing a writeSide config opts into the full
 * EventBoundarySegmenter + PatternSeparator + SpacetimeGridEncoder +
 * PredictionErrorGate + HabituationSensitizationFilter annotations; input
 * events are never mutated and no write is ever blocked.
 */
export function materializeL1({ events, derivedStore = null, excludeDerivedBy = [], writeSide = null } = {}) {
  const excludes = normalizeExclude(excludeDerivedBy);
  if (!Array.isArray(events)) throw new ContractValidationError('events must be an array');
  const tagsByEvent = collectDerivedTagsByEvent(derivedStore, excludes);
  const sorted = [...events].sort((a, b) => (a.seq - b.seq) || utf8Compare(a.id, b.id));
  if (writeSide !== null && writeSide !== undefined && writeSide !== false) {
    const cfg = normalizeWriteSideConfig(writeSide === true ? {} : writeSide);
    const pipeline = runWriteSidePipeline({ events: sorted, config: cfg });
    const annotationById = new Map(pipeline.events.map((a) => [a.eventId, a]));
    const eventById = new Map(sorted.map((e) => [e.id, e]));
    const frozenBlocks = pipeline.blocks.map((block) => {
      const records = block.eventIds
        .map((id) => l1EventRecord(eventById.get(id), tagsByEvent.get(id) || [], annotationById.get(id) || null))
        .sort((a, b) => a.seq - b.seq);
      const core = {
        scope: block.scope,
        seqRange: { from: records[0].seq, to: records[records.length - 1].seq },
        grid: {
          project_id: block.scope.project_id,
          branch_id: block.scope.branch_id,
          perspective_id: block.scope.perspective_id,
          seqFrom: records[0].seq,
          seqTo: records[records.length - 1].seq,
          simTimeFrom: records[0].recordedSimTime,
          simTimeTo: records[records.length - 1].recordedSimTime,
          episodeIndex: block.episodeIndex,
          boundaryReasons: block.boundaryReasons,
          simHash: block.simHash,
          patternSetHash: block.patternSetHash,
          spacetime: {
            contextDiscriminator: block.contextDiscriminator,
            coordinateFrom: block.spacetimeFrom,
            coordinateTo: block.spacetimeTo,
            gridHash: block.gridHash,
            scalesMs: cfg.gridScalesMs
          }
        },
        events: records
      };
      return { blockId: shortId('l1b', core), ...core };
    });
    return deepCloneFrozen({
      schema: L1_SCHEMA,
      blockCount: frozenBlocks.length,
      eventCount: sorted.length,
      blocks: frozenBlocks
    });
  }
  const blocks = [];
  let current = null;
  for (const e of sorted) {
    const scope = scopeOf(e);
    const key = scopeKeyOf(scope);
    if (current === null || current.scopeKey !== key) {
      current = { scopeKey: key, scope, events: [] };
      blocks.push(current);
    }
    current.events.push(l1EventRecord(e, tagsByEvent.get(e.id) || []));
  }
  const frozenBlocks = blocks.map((b) => {
    const records = b.events.slice().sort((a, c) => a.seq - c.seq);
    const core = {
      scope: b.scope,
      seqRange: { from: records[0].seq, to: records[records.length - 1].seq },
      grid: {
        project_id: b.scope.project_id,
        branch_id: b.scope.branch_id,
        perspective_id: b.scope.perspective_id,
        seqFrom: records[0].seq,
        seqTo: records[records.length - 1].seq,
        simTimeFrom: records[0].recordedSimTime,
        simTimeTo: records[records.length - 1].recordedSimTime
      },
      events: records
    };
    return { blockId: shortId('l1b', core), ...core };
  });
  return deepCloneFrozen({
    schema: L1_SCHEMA,
    blockCount: frozenBlocks.length,
    eventCount: sorted.length,
    blocks: frozenBlocks
  });
}

export function computeL1Hash(l1) {
  return hashOf({ schema: 'lsm-l1-hash/v1', blocks: l1.blocks });
}

/** Flatten L1 events sorted by seq. */
export function listL1Events(l1) {
  const out = [];
  for (const block of l1.blocks) {
    for (const ev of block.events) out.push({ ...ev, blockId: block.blockId, scope: block.scope });
  }
  out.sort((a, b) => (a.seq - b.seq) || utf8Compare(a.eventId, b.eventId));
  return out;
}

function eventRef(ev) {
  return { eventId: ev.eventId, seq: ev.seq, recordedSimTime: ev.recordedSimTime };
}

/**
 * NREM habituation fold: one fold node per scope with count, first/last refs,
 * full eventId pointer list and per-sparse-key first/last fold records.
 * Never deletes ledger data; sourceTag is capped at NREM_ABSTRACT.
 */
export function buildNremFolds({ l1, maxOps = Number.MAX_SAFE_INTEGER } = {}) {
  const cap = normalizeMaxOps(maxOps, 'maxOps');
  const events = listL1Events(l1);
  const byScope = new Map();
  for (const ev of events) {
    const sk = scopeKeyOf(ev.scope);
    let g = byScope.get(sk);
    if (!g) {
      g = { scope: ev.scope, events: [] };
      byScope.set(sk, g);
    }
    g.events.push(ev);
  }
  const scopeKeys = [...byScope.keys()].sort(utf8Compare);
  const truncated = scopeKeys.length > cap;
  const folds = [];
  for (const sk of scopeKeys.slice(0, cap)) {
    const g = byScope.get(sk);
    const list = g.events.slice().sort((a, b) => a.seq - b.seq);
    const keyFold = new Map();
    for (const ev of list) {
      for (const key of ev.sparseKeys) {
        let kf = keyFold.get(key);
        if (!kf) {
          kf = { key, count: 0, firstEventId: ev.eventId, firstSeq: ev.seq, lastEventId: ev.eventId, lastSeq: ev.seq };
          keyFold.set(key, kf);
        }
        kf.count += 1;
        if (ev.seq >= kf.lastSeq) {
          kf.lastEventId = ev.eventId;
          kf.lastSeq = ev.seq;
        }
        if (ev.seq <= kf.firstSeq) {
          kf.firstEventId = ev.eventId;
          kf.firstSeq = ev.seq;
        }
      }
    }
    const foldedKeys = [...keyFold.values()].sort((a, b) => utf8Compare(a.key, b.key));
    const sourceTag = deriveSourceTag(list.map((ev) => ev.sourceTag), { cap: 'NREM_ABSTRACT' });
    const core = {
      scope: g.scope,
      count: list.length,
      firstRef: eventRef(list[0]),
      lastRef: eventRef(list[list.length - 1]),
      eventIds: list.map((ev) => ev.eventId),
      foldedKeys,
      sourceTag,
      supportEventIds: list.map((ev) => ev.eventId)
    };
    folds.push({ foldId: shortId('nrem', core), ...core });
  }
  return { folds, truncated, opsUsed: folds.length };
}

/**
 * REM cross-episode bridge: only explicit shared sparse keys across DIFFERENT
 * L1 episodic blocks in the same scope. No lexical/semantic guessing.
 */
export function buildRemBridges({ l1, maxOps = Number.MAX_SAFE_INTEGER } = {}) {
  const cap = normalizeMaxOps(maxOps, 'maxOps');
  const events = listL1Events(l1);
  const byKey = new Map();
  for (const ev of events) {
    for (const key of ev.sparseKeys) {
      let list = byKey.get(key);
      if (!list) {
        list = [];
        byKey.set(key, list);
      }
      list.push(ev);
    }
  }
  const candidateByPair = new Map();
  for (const key of [...byKey.keys()].sort(utf8Compare)) {
    const list = byKey.get(key);
    if (list.length < 2) continue;
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i];
        const b = list[j];
        if (a.blockId === b.blockId) continue;
        if (scopeKeyOf(a.scope) !== scopeKeyOf(b.scope)) continue;
        const [from, to] = a.seq <= b.seq ? [a, b] : [b, a];
        const pairKey = `${from.eventId}\u0000${to.eventId}`;
        let entry = candidateByPair.get(pairKey);
        if (!entry) {
          entry = { from, to, sharedKeys: new Set() };
          candidateByPair.set(pairKey, entry);
        }
        entry.sharedKeys.add(key);
      }
    }
  }
  const candidates = [...candidateByPair.values()].map((c) => ({
    from: c.from,
    to: c.to,
    sharedKeys: sortStringsUtf8([...c.sharedKeys])
  }));
  candidates.sort((a, b) => (b.sharedKeys.length - a.sharedKeys.length)
    || utf8Compare(a.from.eventId, b.from.eventId)
    || utf8Compare(a.to.eventId, b.to.eventId));
  const truncated = candidates.length > cap;
  const bridges = candidates.slice(0, cap).map((c) => {
    const sourceTag = deriveSourceTag([c.from.sourceTag, c.to.sourceTag], { cap: 'REM_BRIDGE' });
    const core = {
      fromEventId: c.from.eventId,
      toEventId: c.to.eventId,
      fromSeq: c.from.seq,
      toSeq: c.to.seq,
      scope: c.from.scope,
      sharedKeys: c.sharedKeys,
      weight: c.sharedKeys.length,
      basis: 'shared_sparse_key',
      sourceTag
    };
    return { edgeId: shortId('rem', core), ...core };
  });
  return { bridges, truncated, opsUsed: bridges.length };
}

function isPositiveStructuredSuccess(ev) {
  return ev.kind === 'tool_result'
    && ev.trustTier === 'USER_VERIFIED'
    && (ev.signalSource === 'tool_exit_code' || ev.signalSource === 'test_runner')
    && /(?:^|\s)outcome=success(?:\s|$)/.test(ev.content);
}

/**
 * Positive-only eligibility trace attribution: a structured USER_VERIFIED
 * success event attributes trace weight to earlier same-scope events (explicit
 * parentIds first, then nearest prior same-scope events within traceWindowMs).
 * Never produces negative weights or punishment records.
 */
export function buildEligibilityAttributions({
  l1,
  config = DEFAULT_LSM_CONFIG,
  maxOps = Number.MAX_SAFE_INTEGER
} = {}) {
  const cfg = normalizeConfig(config);
  const cap = normalizeMaxOps(maxOps, 'maxOps');
  const events = listL1Events(l1);
  const byId = new Map(events.map((ev) => [ev.eventId, ev]));
  const candidates = [];
  for (const trigger of events) {
    if (!isPositiveStructuredSuccess(trigger)) continue;
    const triggerMs = Date.parse(trigger.recordedSimTime);
    const targets = [];
    const seen = new Set();
    for (const pid of trigger.parentIds) {
      const target = byId.get(pid);
      if (!target || target.seq >= trigger.seq) continue;
      if (scopeKeyOf(target.scope) !== scopeKeyOf(trigger.scope)) continue;
      if (seen.has(target.eventId)) continue;
      seen.add(target.eventId);
      targets.push(target);
    }
    if (targets.length === 0) {
      const prior = events
        .filter((ev) => ev.seq < trigger.seq
          && scopeKeyOf(ev.scope) === scopeKeyOf(trigger.scope)
          && Math.abs(triggerMs - Date.parse(ev.recordedSimTime)) <= cfg.traceWindowMs)
        .sort((a, b) => b.seq - a.seq);
      for (const target of prior.slice(0, cfg.maxTraceTargets)) {
        if (seen.has(target.eventId)) continue;
        seen.add(target.eventId);
        targets.push(target);
      }
    }
    for (const target of targets.slice(0, cfg.maxTraceTargets)) {
      const deltaMs = Math.max(0, triggerMs - Date.parse(target.recordedSimTime));
      const rawWeight = 1 / (1 + deltaMs / cfg.traceWindowMs);
      const traceWeight = Math.round(rawWeight * 1e6) / 1e6;
      const sourceTag = deriveSourceTag([trigger.sourceTag, target.sourceTag], { cap: 'NREM_ABSTRACT' });
      const core = {
        triggerEventId: trigger.eventId,
        targetEventId: target.eventId,
        traceWeight,
        deltaMs,
        reason: 'positive_outcome_eligibility',
        sourceTag
      };
      candidates.push({ attributionId: shortId('elig', core), ...core });
    }
  }
  candidates.sort((a, b) => (b.traceWeight - a.traceWeight)
    || utf8Compare(a.triggerEventId, b.triggerEventId)
    || utf8Compare(a.targetEventId, b.targetEventId));
  const truncated = candidates.length > cap;
  return { attributions: candidates.slice(0, cap), truncated, opsUsed: Math.min(candidates.length, cap) };
}

/**
 * L2: compressed bridge and procedural layer. Operations across fold/bridge/
 * attribution stages are strictly bounded by maxOps (compactionOpsBudget).
 */
export function buildL2({
  l1,
  maxOps = 64,
  config = DEFAULT_LSM_CONFIG
} = {}) {
  const cap = normalizeMaxOps(maxOps, 'compactionOpsBudget');
  const nrem = buildNremFolds({ l1, maxOps: cap });
  let remaining = cap - nrem.opsUsed;
  const rem = buildRemBridges({ l1, maxOps: remaining });
  remaining -= rem.opsUsed;
  const elig = buildEligibilityAttributions({ l1, config, maxOps: remaining });
  const opsUsed = nrem.opsUsed + rem.opsUsed + elig.opsUsed;
  const truncated = nrem.truncated || rem.truncated || elig.truncated;
  const core = {
    schema: L2_SCHEMA,
    nremFolds: nrem.folds,
    remBridges: rem.bridges,
    eligibilityAttributions: elig.attributions,
    proceduralSkills: [],
    opsUsed,
    truncated
  };
  return Object.freeze({ ...core, layerHash: computeL2Hash(core) });
}

export function computeL2Hash(l2) {
  return hashOf({
    schema: 'lsm-l2-hash/v1',
    nremFolds: l2.nremFolds,
    remBridges: l2.remBridges,
    eligibilityAttributions: l2.eligibilityAttributions,
    proceduralSkills: l2.proceduralSkills
  });
}

/**
 * L3: canonical semantic schemas from repeated sparse keys across episodes.
 * Every schema carries explicit evidence pointers and a SourceTag capped at
 * NREM_ABSTRACT; derived defaults are always empty (schemas are never ledger
 * facts). Includes minimal ATMS-lite justifications and perspective watermarks.
 */
export function buildL3({
  l1,
  maxOps = 64,
  config = DEFAULT_LSM_CONFIG
} = {}) {
  const cfg = normalizeConfig(config);
  const cap = normalizeMaxOps(maxOps, 'compactionOpsBudget');
  const events = listL1Events(l1);
  const watermarkByScope = new Map();
  for (const ev of events) {
    const sk = scopeKeyOf(ev.scope);
    watermarkByScope.set(sk, Math.max(watermarkByScope.get(sk) || 0, ev.seq));
  }
  const keyStats = new Map();
  for (const ev of events) {
    const sk = scopeKeyOf(ev.scope);
    for (const key of ev.sparseKeys) {
      const statKey = `${sk}\u0000${key}`;
      let stat = keyStats.get(statKey);
      if (!stat) {
        stat = { scope: ev.scope, key, eventIds: new Set(), blockIds: new Set(), lastSeq: 0, tags: [] };
        keyStats.set(statKey, stat);
      }
      stat.eventIds.add(ev.eventId);
      stat.blockIds.add(ev.blockId);
      stat.lastSeq = Math.max(stat.lastSeq, ev.seq);
      stat.tags.push(ev.sourceTag);
    }
  }
  const candidates = [...keyStats.values()]
    .filter((stat) => stat.eventIds.size >= cfg.minSchemaSupport)
    .map((stat) => ({
      scope: stat.scope,
      key: stat.key,
      supportEventIds: sortStringsUtf8([...stat.eventIds]),
      supportBlockIds: sortStringsUtf8([...stat.blockIds]),
      supportCount: stat.eventIds.size,
      tags: stat.tags
    }));
  candidates.sort((a, b) => (b.supportCount - a.supportCount)
    || utf8Compare(scopeKeyOf(a.scope), scopeKeyOf(b.scope))
    || utf8Compare(a.key, b.key));
  const bounded = Math.min(cap, cfg.maxSchemaNodes);
  const truncated = candidates.length > bounded;
  const schemas = [];
  const justifications = [];
  for (const c of candidates.slice(0, bounded)) {
    const sourceTag = deriveSourceTag(c.tags, { cap: 'NREM_ABSTRACT' });
    const core = {
      scope: c.scope,
      key: c.key,
      supportCount: c.supportCount,
      supportEventIds: c.supportEventIds,
      supportBlockIds: c.supportBlockIds,
      sourceTag,
      truthState: 'supported',
      premiseIds: c.supportEventIds,
      evidencePointers: c.supportEventIds,
      derivedDefaults: [],
      perspectiveWatermark: {
        perspective_id: c.scope.perspective_id,
        lastSeq: watermarkByScope.get(scopeKeyOf(c.scope))
      }
    };
    const schemaNode = { schemaId: shortId('schema', core), ...core };
    schemas.push(schemaNode);
    justifications.push({
      justificationId: shortId('atms', { schemaId: schemaNode.schemaId, premises: c.supportEventIds }),
      schemaId: schemaNode.schemaId,
      premises: c.supportEventIds,
      conclusion: `schema:${c.key}`,
      state: 'supported',
      sourceTag
    });
  }
  const perspectiveWatermarks = [...watermarkByScope.entries()]
    .map(([sk, lastSeq]) => {
      const [project_id, branch_id, perspective_id] = sk.split('\u0000');
      return { scope: { project_id, branch_id, perspective_id }, lastSeq };
    })
    .sort((a, b) => utf8Compare(scopeKeyOf(a.scope), scopeKeyOf(b.scope)));
  const core = {
    schema: L3_SCHEMA,
    schemas,
    justifications,
    perspectiveWatermarks,
    opsUsed: schemas.length,
    truncated
  };
  return Object.freeze({ ...core, layerHash: computeL3Hash(core) });
}

export function computeL3Hash(l3) {
  return hashOf({
    schema: 'lsm-l3-hash/v1',
    schemas: l3.schemas,
    justifications: l3.justifications,
    perspectiveWatermarks: l3.perspectiveWatermarks
  });
}

/**
 * L0 working-memory MemTable: transient, bounded, pure in-memory view over
 * the most recent L1 events for the active request. Never persisted and never
 * fed back into the ledger. `clearL0` empties it.
 */
export function buildL0MemTable({ l1, capacity } = {}) {
  const cap = Number.isSafeInteger(capacity) && capacity > 0
    ? capacity
    : DEFAULT_LSM_CONFIG.l0Capacity;
  const events = listL1Events(l1);
  const entries = events.slice(-cap).map((ev) => ({
    eventId: ev.eventId,
    seq: ev.seq,
    scope: ev.scope,
    sparseKeys: ev.sparseKeys,
    sourceTag: ev.sourceTag
  }));
  const core = { schema: L0_MEMTABLE_SCHEMA, transient: true, capacity: cap, entries };
  return { ...core, memTableHash: hashOf(core) };
}

export function clearL0MemTable(memTable) {
  if (memTable === null || typeof memTable !== 'object') {
    throw new ContractValidationError('clearL0MemTable requires an L0 memtable object');
  }
  memTable.entries = [];
  memTable.cleared = true;
  return memTable;
}
