// M0.1.6-2 write-side encoding baseline (EXP-08 / EXP-13).
//   EventBoundarySegmenter       : deterministic episodic block boundaries
//   PredictionErrorGate          : encoding_gain-only modulation, NEVER blocks a write
//   PatternSeparator             : discriminative context signature injection
//   SpacetimeGridEncoder         : deterministic multi-scale logical spacetime coordinates
//   HabituationSensitizationFilter: fold repeated info with count/first/last refs,
//                                    sensitize protected signals; ledger never deleted
// Pure deterministic: no wall clock, no randomness, no network, no ledger writes.
// Every decision carries writeAllowed=true / ledgerWriteBlocked=false by contract.

import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, sha256Hex, sortStringsUtf8, stableStringify, utf8Compare } from '../schema/canonical.js';
import { extractEventSignature, jaccardSimilarity, computeSimHash64 } from './event-structure.js';
import { deriveSourceTag, ledgerEventSourceTag } from './source-tag.js';

export const WRITE_SIDE_CONFIG_SCHEMA = 'write-side-config/v1';
export const EVENT_BOUNDARY_SCHEMA = 'event-boundary-segmenter/v1';
export const GATE_DECISION_SCHEMA = 'prediction-error-gate/v1';
export const PATTERN_SEPARATOR_SCHEMA = 'pattern-separator/v1';
export const SPACETIME_GRID_SCHEMA = 'spacetime-grid/v1';
export const HABITUATION_SCHEMA = 'habituation-sensitization/v1';
export const WRITE_SIDE_PIPELINE_SCHEMA = 'write-side-pipeline/v1';

export const DEFAULT_WRITE_SIDE_CONFIG = Object.freeze({
  jaccardThreshold: 0.5,
  historyWindow: 16,
  predictionErrorAlpha: 0.25,
  habituationThreshold: 2,
  habituationDecay: 0.15,
  habituationFloor: 0.5,
  sensitizationBoost: 0.15,
  gridScalesMs: Object.freeze([60000, 300000, 3600000, 86400000])
});

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

export function normalizeWriteSideConfig(config = {}) {
  if (config === null || config === undefined) return DEFAULT_WRITE_SIDE_CONFIG;
  if (!isPlainObject(config)) {
    throw new ContractValidationError('writeSide config must be a plain object');
  }
  const out = {};
  for (const key of Object.keys(DEFAULT_WRITE_SIDE_CONFIG)) {
    out[key] = config[key] === undefined ? DEFAULT_WRITE_SIDE_CONFIG[key] : config[key];
  }
  const unknown = Object.keys(config).filter((k) => !Object.hasOwn(DEFAULT_WRITE_SIDE_CONFIG, k));
  if (unknown.length > 0) {
    throw new ContractValidationError(`unknown writeSide config keys: ${unknown.join(', ')}`);
  }
  if (!Number.isFinite(out.jaccardThreshold) || out.jaccardThreshold < 0 || out.jaccardThreshold > 1) {
    throw new ContractValidationError('writeSide config jaccardThreshold must be in [0, 1]');
  }
  for (const key of ['historyWindow', 'habituationThreshold']) {
    if (!Number.isSafeInteger(out[key]) || out[key] <= 0) {
      throw new ContractValidationError(`writeSide config ${key} must be a positive integer`);
    }
  }
  for (const key of ['predictionErrorAlpha', 'habituationDecay', 'habituationFloor', 'sensitizationBoost']) {
    if (!Number.isFinite(out[key]) || out[key] < 0 || out[key] > 1) {
      throw new ContractValidationError(`writeSide config ${key} must be in [0, 1]`);
    }
  }
  if (!Array.isArray(out.gridScalesMs) || out.gridScalesMs.length === 0) {
    throw new ContractValidationError('writeSide config gridScalesMs must be a non-empty array');
  }
  const scales = [];
  for (const scale of out.gridScalesMs) {
    if (!Number.isSafeInteger(scale) || scale <= 0) {
      throw new ContractValidationError('writeSide config gridScalesMs entries must be positive integers');
    }
    scales.push(scale);
  }
  const uniqueScales = [...new Set(scales)].sort((a, b) => a - b);
  out.gridScalesMs = Object.freeze(uniqueScales);
  return Object.freeze(out);
}

function assertEvent(event, label = 'event') {
  if (!isPlainObject(event)) throw new ContractValidationError(`${label} must be a plain object`);
  if (!event.scope || typeof event.scope.project_id !== 'string') {
    throw new ContractValidationError(`${label}.scope.project_id is required`);
  }
  if (typeof event.branch_id !== 'string' || typeof event.perspective_id !== 'string') {
    throw new ContractValidationError(`${label}.branch_id and perspective_id are required`);
  }
  if (!Number.isSafeInteger(event.seq)) {
    throw new ContractValidationError(`${label}.seq must be a safe integer`);
  }
  return event;
}

function assertEvents(events) {
  if (!Array.isArray(events)) throw new ContractValidationError('events must be an array');
  for (let i = 0; i < events.length; i += 1) assertEvent(events[i], `events[${i}]`);
  return events;
}

function sortedEvents(events) {
  return [...events].sort((a, b) => (a.seq - b.seq) || utf8Compare(a.id || '', b.id || ''));
}

function scopeOf(event) {
  return {
    project_id: event.scope.project_id,
    branch_id: event.branch_id,
    perspective_id: event.perspective_id
  };
}

function scopeKeyOfEvent(event) {
  return `${event.scope.project_id}\u0000${event.branch_id}\u0000${event.perspective_id}`;
}

/**
 * Write-side context signature. Context = triple scope + optional env_tags.
 * Same sparse keys in different contexts produce different discriminators.
 */
export function extractWriteSideContext(event) {
  assertEvent(event);
  const envTags = Array.isArray(event.scope.env_tags)
    ? sortStringsUtf8(event.scope.env_tags.filter((t) => typeof t === 'string' && t.length > 0))
    : [];
  const scopeKey = scopeKeyOfEvent(event);
  const hashInput = envTags.length > 0 ? `${scopeKey}\u0000${envTags.join(',')}` : scopeKey;
  const contextDiscriminator = `ctx_${sha256Hex(hashInput).slice(0, 12)}`;
  return Object.freeze({
    schema: 'write-side-context/v1',
    scopeKey,
    scope: scopeOf(event),
    envTags,
    contextDiscriminator
  });
}

/**
 * Deterministic event-boundary segmenter for episodic blocks (EXP-08).
 * Boundary reasons: stream_start, scope_change, tool_kind_shift,
 * jaccard_distance, supersession. Input order never matters (seq sorted).
 */
export class EventBoundarySegmenter {
  constructor({ jaccardThreshold = DEFAULT_WRITE_SIDE_CONFIG.jaccardThreshold } = {}) {
    if (!Number.isFinite(jaccardThreshold) || jaccardThreshold < 0 || jaccardThreshold > 1) {
      throw new ContractValidationError('EventBoundarySegmenter jaccardThreshold must be in [0, 1]');
    }
    this.jaccardThreshold = jaccardThreshold;
  }

  segment(events) {
    assertEvents(events);
    const ordered = sortedEvents(events);
    const signatures = ordered.map((e) => extractEventSignature(e));
    const episodes = [];
    const boundaries = [];
    let current = null;
    for (let i = 0; i < ordered.length; i += 1) {
      const event = ordered[i];
      const sig = signatures[i];
      const prevEvent = i > 0 ? ordered[i - 1] : null;
      const prevSig = i > 0 ? signatures[i - 1] : null;
      let reasons = null;
      let sim = null;
      if (i === 0) {
        reasons = ['stream_start'];
      } else {
        reasons = [];
        if (scopeKeyOfEvent(event) !== scopeKeyOfEvent(prevEvent)) reasons.push('scope_change');
        if (sig.toolKind !== prevSig.toolKind) reasons.push('tool_kind_shift');
        if (Array.isArray(event.supersedesIds) && event.supersedesIds.length > 0) reasons.push('supersession');
        sim = round4(jaccardSimilarity(sig.features, prevSig.features));
        if (reasons.length === 0 && sim < this.jaccardThreshold) reasons.push('jaccard_distance');
      }
      if (reasons !== null && reasons.length > 0) {
        if (i > 0) {
          boundaries.push({
            boundaryIndex: boundaries.length + 1,
            afterSeq: prevEvent.seq,
            beforeSeq: event.seq,
            reasons: sortStringsUtf8(reasons),
            jaccardSimilarity: sim,
            scopeChanged: reasons.includes('scope_change')
          });
        }
        const episodeIndex = episodes.length;
        const firstSig = sig;
        const episode = {
          episodeIndex,
          scope: scopeOf(event),
          seqFrom: event.seq,
          seqTo: event.seq,
          eventIds: [event.id],
          eventCount: 1,
          simHash: computeSimHash64(firstSig.features),
          toolKinds: [sig.toolKind],
          boundaryReasons: sortStringsUtf8(reasons),
          features: new Set(firstSig.features)
        };
        episodes.push(episode);
        current = episode;
      } else {
        current.seqTo = event.seq;
        current.eventIds.push(event.id);
        current.eventCount += 1;
        for (const f of sig.features) current.features.add(f);
        if (!current.toolKinds.includes(sig.toolKind)) current.toolKinds.push(sig.toolKind);
      }
    }
    const frozenEpisodes = episodes.map((ep) => {
      const featureList = [...ep.features].sort(utf8Compare);
      return Object.freeze({
        episodeIndex: ep.episodeIndex,
        scope: ep.scope,
        seqFrom: ep.seqFrom,
        seqTo: ep.seqTo,
        eventIds: Object.freeze(ep.eventIds),
        eventCount: ep.eventCount,
        simHash: computeSimHash64(featureList),
        toolKinds: Object.freeze(sortStringsUtf8(ep.toolKinds)),
        boundaryReasons: ep.boundaryReasons
      });
    });
    return deepCloneFrozen({
      schema: EVENT_BOUNDARY_SCHEMA,
      jaccardThreshold: this.jaccardThreshold,
      episodeCount: frozenEpisodes.length,
      boundaryCount: boundaries.length,
      episodes: frozenEpisodes,
      boundaries
    });
  }
}

export function segmentEventBlocks(events, options = {}) {
  return new EventBoundarySegmenter(options).segment(events);
}

/**
 * PatternSeparator: injects a deterministic, discriminative context signature.
 * It never changes event content and never deletes sparse keys.
 */
export class PatternSeparator {
  constructor() {
    this.schema = PATTERN_SEPARATOR_SCHEMA;
  }

  separate(event) {
    assertEvent(event);
    const ctx = extractWriteSideContext(event);
    const sparseKeys = sortStringsUtf8(Array.isArray(event.sparseKeys) ? event.sparseKeys.filter((k) => typeof k === 'string' && k.length > 0) : []);
    const baseCore = {
      contextIndependent: true,
      kind: event.kind,
      sparseKeys
    };
    const patternCore = {
      contextDiscriminator: ctx.contextDiscriminator,
      scopeKey: ctx.scopeKey,
      kind: event.kind,
      sparseKeys
    };
    return deepCloneFrozen({
      schema: PATTERN_SEPARATOR_SCHEMA,
      eventId: event.id,
      seq: event.seq,
      contextKey: ctx.scopeKey,
      contextDiscriminator: ctx.contextDiscriminator,
      baseSignature: `pbase_${sha256Hex(stableStringify(baseCore)).slice(0, 16)}`,
      patternSignature: `psep_${sha256Hex(stableStringify(patternCore)).slice(0, 16)}`,
      injectedSparseKey: ctx.contextDiscriminator,
      sparseKeys
    });
  }
}

/** Return a new draft with ctx_<hash> injected into sparseKeys; idempotent. */
export function injectPatternContext(draft) {
  if (!isPlainObject(draft)) throw new ContractValidationError('draft must be a plain object');
  const scope = draft.scope && typeof draft.scope.project_id === 'string'
    ? draft.scope
    : { project_id: draft.context_env || draft.scope?.project_id || 'default_project' };
  const synthetic = {
    id: draft.id || null,
    seq: Number.isSafeInteger(draft.seq) ? draft.seq : 0,
    scope,
    branch_id: draft.branch_id || 'main',
    perspective_id: draft.perspective_id || 'global'
  };
  const ctx = extractWriteSideContext(synthetic);
  const existing = Array.isArray(draft.sparseKeys) ? draft.sparseKeys.filter((k) => typeof k === 'string' && k.length > 0) : [];
  const nextKeys = sortStringsUtf8([...existing, ctx.contextDiscriminator]);
  return deepCloneFrozen({
    ...draft,
    sparseKeys: nextKeys,
    injectedContextSignature: ctx.contextDiscriminator
  });
}

/**
 * SpacetimeGridEncoder: multi-scale logical time cells + seq cell + scope cell.
 * Uses recorded_sim_time (logical clock), never wall clock.
 */
export class SpacetimeGridEncoder {
  constructor({ gridScalesMs = DEFAULT_WRITE_SIDE_CONFIG.gridScalesMs, epochOriginMs = 0 } = {}) {
    if (!Array.isArray(gridScalesMs) || gridScalesMs.length === 0) {
      throw new ContractValidationError('SpacetimeGridEncoder gridScalesMs must be a non-empty array');
    }
    for (const s of gridScalesMs) {
      if (!Number.isSafeInteger(s) || s <= 0) {
        throw new ContractValidationError('SpacetimeGridEncoder gridScalesMs entries must be positive integers');
      }
    }
    if (!Number.isFinite(epochOriginMs)) {
      throw new ContractValidationError('SpacetimeGridEncoder epochOriginMs must be finite');
    }
    this.gridScalesMs = Object.freeze([...gridScalesMs].sort((a, b) => a - b));
    this.epochOriginMs = epochOriginMs;
  }

  encode(event) {
    assertEvent(event);
    const logicalTimeMs = Date.parse(event.recorded_sim_time);
    if (!Number.isFinite(logicalTimeMs)) {
      throw new ContractValidationError(`SpacetimeGridEncoder requires valid recorded_sim_time on event '${event.id}'`);
    }
    const ctx = extractWriteSideContext(event);
    const rel = logicalTimeMs - this.epochOriginMs;
    const timeCells = this.gridScalesMs.map((scaleMs) => {
      const index = Math.floor(rel / scaleMs);
      return { scaleMs, index, cell: `${scaleMs}:${index}` };
    });
    const coordinate = `sp:${ctx.contextDiscriminator}:${event.seq}:${timeCells.map((c) => c.cell).join(':')}`;
    return deepCloneFrozen({
      schema: SPACETIME_GRID_SCHEMA,
      eventId: event.id,
      seq: event.seq,
      contextKey: ctx.scopeKey,
      contextDiscriminator: ctx.contextDiscriminator,
      logicalTimeMs,
      timeCells,
      seqCell: `seq:${event.seq}`,
      coordinate,
      gridHash: sha256Hex(coordinate)
    });
  }

  encodeAll(events) {
    assertEvents(events);
    const ordered = sortedEvents(events);
    const grids = ordered.map((e) => this.encode(e));
    return deepCloneFrozen({
      schema: SPACETIME_GRID_SCHEMA,
      eventCount: grids.length,
      grids,
      gridSetHash: sha256Hex(stableStringify(grids))
    });
  }
}

/**
 * PredictionErrorGate (EXP-08). Modulates encoding_gain only:
 * recommendedEncodingGain = clamp01(baseGain * (1 + alpha*(2*error - 1))).
 * It NEVER blocks, drops, or delays a ledger write.
 */
export class PredictionErrorGate {
  constructor(config = {}) {
    this.config = normalizeWriteSideConfig(config);
  }

  evaluate(event, priorEvents = []) {
    assertEvent(event);
    if (!Array.isArray(priorEvents)) throw new ContractValidationError('priorEvents must be an array');
    const cfg = this.config;
    const currentSig = extractEventSignature(event);
    const priorSameScope = priorEvents
      .filter((p) => p && isPlainObject(p) && Number.isSafeInteger(p.seq) && p.seq < event.seq
        && p.scope && p.scope.project_id === event.scope.project_id
        && p.branch_id === event.branch_id && p.perspective_id === event.perspective_id)
      .sort((a, b) => a.seq - b.seq)
      .slice(-cfg.historyWindow);
    let bestSimilarity = 0;
    for (const prev of priorSameScope) {
      const sim = jaccardSimilarity(currentSig.features, extractEventSignature(prev).features);
      if (sim > bestSimilarity) bestSimilarity = sim;
    }
    let predictionError = round4(clamp01(1 - bestSimilarity));
    const protectedSignal = event.kind === 'failure_episode'
      || event.kind === 'redline'
      || event.trustTier === 'SYSTEM_REDLINE'
      || (Array.isArray(event.supersedesIds) && event.supersedesIds.length > 0);
    if (event.kind === 'failure_episode') predictionError = Math.max(predictionError, 0.75);
    if (event.kind === 'redline' || event.trustTier === 'SYSTEM_REDLINE') predictionError = 1;
    if (Array.isArray(event.supersedesIds) && event.supersedesIds.length > 0) predictionError = Math.max(predictionError, 0.85);
    const rawBase = Number(event.encoding_gain);
    const baseEncodingGain = Number.isFinite(rawBase) ? clamp01(rawBase) : 0.5;
    const multiplier = round4(1 + cfg.predictionErrorAlpha * (2 * predictionError - 1));
    const recommendedEncodingGain = round4(clamp01(baseEncodingGain * multiplier));
    return deepCloneFrozen({
      schema: GATE_DECISION_SCHEMA,
      eventId: event.id ?? null,
      seq: event.seq,
      writeAllowed: true,
      ledgerWriteBlocked: false,
      decision: 'write',
      modulationScope: 'encoding_gain_only',
      priorComparableCount: priorSameScope.length,
      expectedSimilarity: round4(bestSimilarity),
      predictionError,
      protectedSignal,
      baseEncodingGain,
      encodingGainMultiplier: multiplier,
      recommendedEncodingGain,
      reason: protectedSignal ? 'protected_signal_high_error' : (priorSameScope.length === 0 ? 'no_prior_same_scope' : 'prediction_error_modulation')
    });
  }

  applyToDraft(draft, priorEvents = []) {
    if (!isPlainObject(draft)) throw new ContractValidationError('draft must be a plain object');
    const probe = {
      ...draft,
      id: draft.id || null,
      seq: Number.isSafeInteger(draft.seq) ? draft.seq : Number.MAX_SAFE_INTEGER,
      scope: draft.scope && typeof draft.scope.project_id === 'string'
        ? draft.scope
        : { project_id: draft.context_env || 'default_project' },
      branch_id: draft.branch_id || 'main',
      perspective_id: draft.perspective_id || 'global'
    };
    const decision = this.evaluate(probe, priorEvents);
    return deepCloneFrozen({
      draft: {
        ...draft,
        encoding_gain: decision.recommendedEncodingGain
      },
      decision
    });
  }
}

function contentFingerprint(event) {
  const content = typeof event.content === 'string' ? event.content.trim().replace(/\s+/g, ' ') : '';
  const sparseKeys = sortStringsUtf8(Array.isArray(event.sparseKeys) ? event.sparseKeys.filter((k) => typeof k === 'string' && k.length > 0) : []);
  return sha256Hex(stableStringify({ kind: event.kind, content, sparseKeys }));
}

function isProtectedSignal(event) {
  return event.kind === 'redline'
    || event.kind === 'failure_episode'
    || event.trustTier === 'SYSTEM_REDLINE'
    || (Array.isArray(event.supersedesIds) && event.supersedesIds.length > 0);
}

/**
 * HabituationSensitizationFilter (EXP-13). Repeated non-protected events are
 * folded into count + first/last reference pointers (all eventIds retained);
 * protected signals are sensitized (gain boosted) and never habituated.
 */
export class HabituationSensitizationFilter {
  constructor(config = {}) {
    this.config = normalizeWriteSideConfig(config);
  }

  evaluateAll(events) {
    assertEvents(events);
    const cfg = this.config;
    const ordered = sortedEvents(events);
    const groups = new Map();
    const decisions = [];
    for (const event of ordered) {
      const contextKey = scopeKeyOfEvent(event);
      const fingerprint = contentFingerprint(event);
      const key = `${contextKey}\u0000${fingerprint}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          contextKey,
          scope: scopeOf(event),
          contentFingerprint: fingerprint,
          kind: event.kind,
          count: 0,
          firstRef: { eventId: event.id, seq: event.seq },
          lastRef: { eventId: event.id, seq: event.seq },
          eventIds: [],
          sourceTags: [],
          protected: false
        };
        groups.set(key, group);
      }
      group.count += 1;
      group.eventIds.push(event.id);
      group.lastRef = { eventId: event.id, seq: event.seq };
      group.sourceTags.push(ledgerEventSourceTag(event));
      const protectedSignal = isProtectedSignal(event);
      if (protectedSignal) group.protected = true;
      let action = 'neutral';
      let sensitivityMultiplier = 1;
      if (protectedSignal) {
        action = 'sensitize';
        sensitivityMultiplier = 1 + cfg.sensitizationBoost;
      } else if (group.count >= cfg.habituationThreshold) {
        action = 'habituate';
        const steps = group.count - cfg.habituationThreshold + 1;
        sensitivityMultiplier = Math.max(cfg.habituationFloor, 1 - cfg.habituationDecay * steps);
      }
      decisions.push(deepCloneFrozen({
        eventId: event.id,
        seq: event.seq,
        contextKey,
        contentFingerprint: fingerprint,
        repetitionCount: group.count,
        action,
        sensitivityMultiplier: round4(sensitivityMultiplier),
        writeAllowed: true,
        ledgerWriteBlocked: false
      }));
    }
    const folds = [];
    for (const group of [...groups.values()].sort((a, b) => (b.count - a.count) || utf8Compare(a.contextKey, b.contextKey) || utf8Compare(a.contentFingerprint, b.contentFingerprint))) {
      if (group.count < cfg.habituationThreshold) continue;
      const core = {
        foldId: `hfold_${sha256Hex(stableStringify({
          contextKey: group.contextKey,
          contentFingerprint: group.contentFingerprint,
          count: group.count,
          eventIds: group.eventIds
        })).slice(0, 16)}`,
        contextKey: group.contextKey,
        scope: group.scope,
        contentFingerprint: group.contentFingerprint,
        kind: group.kind,
        count: group.count,
        firstRef: group.firstRef,
        lastRef: group.lastRef,
        eventIds: group.eventIds,
        protected: group.protected,
        sourceTag: deriveSourceTag(group.sourceTags, { cap: 'NREM_ABSTRACT' })
      };
      folds.push(Object.freeze(core));
    }
    const counts = { neutral: 0, habituate: 0, sensitize: 0 };
    for (const d of decisions) counts[d.action] += 1;
    return deepCloneFrozen({
      schema: HABITUATION_SCHEMA,
      decisions,
      folds,
      metrics: {
        inputCount: ordered.length,
        neutralCount: counts.neutral,
        habituatedCount: counts.habituate,
        sensitizedCount: counts.sensitize,
        foldCount: folds.length,
        ledgerDeletes: 0,
        writesBlocked: 0
      }
    });
  }
}

export function computeWriteSidePipelineSummary(pipeline) {
  if (!pipeline || pipeline.schema !== WRITE_SIDE_PIPELINE_SCHEMA) {
    throw new ContractValidationError('computeWriteSidePipelineSummary requires a write-side pipeline result');
  }
  return deepCloneFrozen({
    schema: 'write-side-pipeline-summary/v1',
    inputEventCount: pipeline.metrics.inputEventCount,
    retainedEventCount: pipeline.metrics.retainedEventCount,
    blockedWriteCount: pipeline.metrics.blockedWriteCount,
    criticalFactOmissionCount: pipeline.metrics.criticalFactOmissionCount,
    episodeCount: pipeline.blocks.length,
    foldCount: pipeline.habituation.folds.length,
    pipelineHash: pipeline.pipelineHash
  });
}

/**
 * Full offline write-side pipeline over a ledger event array. Pure annotation:
 * returns frozen read-only results; the caller's events and ledger are untouched.
 */
export function runWriteSidePipeline({ events, config = {} } = {}) {
  assertEvents(events);
  const cfg = normalizeWriteSideConfig(config);
  const ordered = sortedEvents(events);
  const segmenter = new EventBoundarySegmenter({ jaccardThreshold: cfg.jaccardThreshold });
  const segmentation = segmenter.segment(ordered);
  const patternSeparator = new PatternSeparator();
  const gridEncoder = new SpacetimeGridEncoder({ gridScalesMs: cfg.gridScalesMs });
  const gate = new PredictionErrorGate(cfg);
  const habituation = new HabituationSensitizationFilter(cfg);
  const habResult = habituation.evaluateAll(ordered);
  const habByEvent = new Map(habResult.decisions.map((d) => [d.eventId, d]));
  const priorByScope = new Map();
  const annotations = [];
  for (const event of ordered) {
    const scopeKey = scopeKeyOfEvent(event);
    let prior = priorByScope.get(scopeKey);
    if (!prior) {
      prior = [];
      priorByScope.set(scopeKey, prior);
    }
    const gateDecision = gate.evaluate(event, prior);
    const pattern = patternSeparator.separate(event);
    const spacetime = gridEncoder.encode(event);
    const habDecision = habByEvent.get(event.id);
    const combinedEncodingGain = round4(clamp01(gateDecision.recommendedEncodingGain * habDecision.sensitivityMultiplier));
    annotations.push(deepCloneFrozen({
      eventId: event.id,
      seq: event.seq,
      contextKey: scopeKey,
      contextDiscriminator: pattern.contextDiscriminator,
      patternSignature: pattern.patternSignature,
      baseSignature: pattern.baseSignature,
      injectedSparseKey: pattern.injectedSparseKey,
      spacetime,
      gateDecision,
      habituation: habDecision,
      combinedEncodingGain,
      writeAllowed: true,
      ledgerWriteBlocked: false
    }));
    prior.push(event);
  }
  const blocks = segmentation.episodes.map((ep) => {
    const blockAnnotations = annotations.filter((a) => ep.eventIds.includes(a.eventId));
    const first = blockAnnotations[0];
    const last = blockAnnotations[blockAnnotations.length - 1];
    const patternSignatures = sortStringsUtf8(blockAnnotations.map((a) => a.patternSignature));
    return Object.freeze({
      episodeIndex: ep.episodeIndex,
      scope: ep.scope,
      seqFrom: ep.seqFrom,
      seqTo: ep.seqTo,
      eventIds: ep.eventIds,
      eventCount: ep.eventCount,
      simHash: ep.simHash,
      toolKinds: ep.toolKinds,
      boundaryReasons: ep.boundaryReasons,
      contextDiscriminator: first ? first.contextDiscriminator : null,
      spacetimeFrom: first ? first.spacetime.coordinate : null,
      spacetimeTo: last ? last.spacetime.coordinate : null,
      gridHash: sha256Hex(stableStringify(blockAnnotations.map((a) => a.spacetime.coordinate))),
      patternSetHash: sha256Hex(stableStringify(patternSignatures))
    });
  });
  const metrics = {
    inputEventCount: ordered.length,
    retainedEventCount: ordered.length,
    blockedWriteCount: 0,
    criticalFactOmissionCount: 0,
    criticalFactOmissionRate: 0,
    episodeCount: blocks.length,
    boundaryCount: segmentation.boundaryCount,
    habituatedCount: habResult.metrics.habituatedCount,
    sensitizedCount: habResult.metrics.sensitizedCount,
    foldCount: habResult.folds.length
  };
  const core = {
    schema: WRITE_SIDE_PIPELINE_SCHEMA,
    config: cfg,
    events: annotations,
    blocks,
    habituation: {
      schema: habResult.schema,
      folds: habResult.folds,
      metrics: habResult.metrics
    },
    segmentation: {
      schema: segmentation.schema,
      episodeCount: segmentation.episodeCount,
      boundaryCount: segmentation.boundaryCount
    },
    metrics
  };
  return deepCloneFrozen({
    ...core,
    pipelineHash: sha256Hex(stableStringify(core))
  });
}
