// M0.1.5-4 experimental event-structure prototype (offline research, opt-in only).
// Provides:
//   1) Pure deterministic event-boundary segmentation (adjacent-step context
//      signature Jaccard distance / tool-kind shift -> EpisodeNode with SimHash).
//   2) Open-Effect table: events that record an explicit key = value change to a
//      shared config/env/constraint target and are never overwritten, rolled back
//      or superseded before a structured failure event.
//   3) applyOpenEffectPromotion: on structured USER_VERIFIED failures, promote
//      latent unclosed effects in the same triple scope via RETRO_ACTIVATE ops.
//      It deliberately applies NO turn/time proximity window (S3 hard gold clue is
//      temporally farther from failure than decoys) and NEVER reads oracle/GT fields.
// Pure deterministic: no wall clock, no randomness, no network, no model calls.
// Default main trunk is untouched: openEffectPromoterEnabled defaults to false in
// normalizeBackboneDerivedConfig / MemoryRuntime.

import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, sha256Hex, sortStringsUtf8, utf8Compare } from '../schema/canonical.js';
import { createMemoryEventOp } from '../schema/ops.js';
import { extractSparseKeysFromText } from '../retrieve/recall.js';
import { isRetroTriggerEvent } from '../retrieve/retro-promoter.js';

export const EVENT_STRUCTURE_SCHEMA = 'event-structure/v1';
export const OPEN_EFFECT_SCHEMA = 'open-effect-table/v1';
export const DEFAULT_OPEN_EFFECT_ACTIVATION = 0.85;
export const DEFAULT_OPEN_EFFECT_MAX_PROMOTIONS = 3;
export const DEFAULT_EPISODE_JACCARD_THRESHOLD = 0.5;

export const OPEN_EFFECT_ALLOWED_KINDS = Object.freeze(['episode', 'claim', 'assistant_note']);

// Telemetry-style assignments that appear in structured tool summaries and must
// never be mistaken for a config/env change recorded by a narrative event.
export const RESERVED_ASSIGNMENT_KEYS = Object.freeze([
  'signal_source', 'outcome', 'exit_code', 'command', 'status', 'trust_tier',
  'project_id', 'branch_id', 'perspective_id', 'encoding_gain', 'cognitive_mode'
]);

const RESERVED_KEY_SET = new Set(RESERVED_ASSIGNMENT_KEYS);
const ASSIGNMENT_RE = /(^|[^A-Za-z0-9_.-])([A-Za-z_][A-Za-z0-9_.-]*)[ \t]*=[ \t]*(?!=)("[^"]*"|[^\s。，；,;、（）()]+)/g;
const COMMAND_RE = /\bcommand=([A-Za-z0-9_-]+)/;
const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF]+/g;

const OPEN_EFFECT_CONFIG_KEYS = new Set(['promotedActivation', 'maxPromotionsPerTrigger']);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

/**
 * Validate open-effect promoter configuration (opt-in; defaults are safe).
 */
export function normalizeOpenEffectConfig(config = {}) {
  if (!isPlainObject(config)) {
    throw new ContractValidationError('openEffect config must be a plain object');
  }
  for (const key of Object.keys(config)) {
    if (!OPEN_EFFECT_CONFIG_KEYS.has(key)) {
      throw new ContractValidationError(`unknown openEffect config field '${key}'`);
    }
  }
  const promotedActivation = config.promotedActivation === undefined
    ? DEFAULT_OPEN_EFFECT_ACTIVATION
    : config.promotedActivation;
  if (typeof promotedActivation !== 'number' || !Number.isFinite(promotedActivation) || promotedActivation <= 0 || promotedActivation > 1) {
    throw new ContractValidationError('promotedActivation must be in (0, 1]');
  }
  const maxPromotionsPerTrigger = config.maxPromotionsPerTrigger === undefined
    ? DEFAULT_OPEN_EFFECT_MAX_PROMOTIONS
    : config.maxPromotionsPerTrigger;
  if (!Number.isSafeInteger(maxPromotionsPerTrigger) || maxPromotionsPerTrigger < 1) {
    throw new ContractValidationError('maxPromotionsPerTrigger must be a positive safe integer');
  }
  return Object.freeze({ promotedActivation, maxPromotionsPerTrigger });
}

/**
 * Extract explicit `key = value` assignments from a narrative event. Structured
 * tool summaries, untrusted external text, redlines and failure events are
 * excluded so only recorded config/env/constraint observations qualify.
 */
export function extractAssignments(event) {
  if (!isPlainObject(event)) return [];
  if (!OPEN_EFFECT_ALLOWED_KINDS.includes(event.kind)) return [];
  if (event.signal_source === 'external_text') return [];
  if (event.trustTier === 'SYSTEM_REDLINE') return [];
  const content = typeof event.content === 'string' ? event.content : '';
  if (content.length === 0) return [];
  const out = [];
  const seen = new Set();
  for (const m of content.matchAll(ASSIGNMENT_RE)) {
    const key = m[2];
    let value = m[3];
    if (key.length < 2 || RESERVED_KEY_SET.has(key)) continue;
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = value.slice(1, -1);
    if (value.length === 0) continue;
    const dedupe = `${key}\u0000${value}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    out.push({ key, value });
  }
  out.sort((a, b) => utf8Compare(a.key, b.key) || utf8Compare(a.value, b.value));
  return out;
}

function sameScope(event, scope) {
  if (scope === null || scope === undefined) return true;
  return event.scope.project_id === scope.project_id &&
    event.branch_id === scope.branch_id &&
    event.perspective_id === scope.perspective_id;
}

function scopeOfEvent(event) {
  return {
    project_id: event.scope.project_id,
    branch_id: event.branch_id,
    perspective_id: event.perspective_id
  };
}

/**
 * Build the Open-Effect table over events strictly before `beforeSeq` (all events
 * when beforeSeq is null) in an optional triple scope. An entry opens when a
 * narrative event records `targetKey = value` and closes when a later event
 * assigns the same target key (overwrite/rollback) or supersedes the source event.
 * Returns { schema, open, closed, totalEntries, eventsScanned }.
 */
export function collectOpenEffects(derivedStore, { scope = null, beforeSeq = null } = {}) {
  if (!derivedStore || !(derivedStore.eventsById instanceof Map) || !(derivedStore.states instanceof Map)) {
    throw new ContractValidationError('collectOpenEffects requires a DerivedStore-like derivedStore');
  }
  const events = [...derivedStore.eventsById.values()]
    .filter((e) => sameScope(e, scope))
    .filter((e) => beforeSeq === null || e.seq < beforeSeq)
    .sort((a, b) => (a.seq - b.seq) || utf8Compare(a.id, b.id));

  const entries = [];
  const openByKey = new Map();
  let eventsScanned = 0;

  for (const event of events) {
    eventsScanned += 1;
    const state = derivedStore.states.get(event.id);
    if (!state) continue;
    const assignments = extractAssignments(event);
    if (assignments.length === 0) continue;
    for (const { key, value } of assignments) {
      const previous = openByKey.get(key);
      if (previous) {
        previous.status = 'closed';
        previous.closeReason = 'overwritten';
        previous.closedByEventId = event.id;
        previous.closedBySeq = event.seq;
        openByKey.delete(key);
      }
      if (state.status === 'superseded') continue;
      const entry = {
        schema: OPEN_EFFECT_SCHEMA,
        effectId: event.id,
        targetKey: key,
        value,
        seq: event.seq,
        recordedSimTime: event.recorded_sim_time,
        stateStatus: state.status,
        provisional: state.status === 'latent',
        trustTier: event.trustTier,
        kind: event.kind,
        status: 'open',
        closeReason: null,
        closedByEventId: null,
        closedBySeq: null
      };
      entries.push(entry);
      openByKey.set(key, entry);
    }
  }

  // Pass 2: close entries whose source event became superseded afterwards.
  for (const entry of entries) {
    if (entry.status !== 'open') continue;
    const state = derivedStore.states.get(entry.effectId);
    if (state && state.status === 'superseded') {
      entry.status = 'closed';
      entry.closeReason = 'superseded';
      entry.closedByEventId = state.supersededBy || null;
    }
  }

  const open = entries.filter((e) => e.status === 'open').sort((a, b) => (a.seq - b.seq) || utf8Compare(a.effectId, b.effectId));
  const closed = entries.filter((e) => e.status === 'closed').sort((a, b) => (a.seq - b.seq) || utf8Compare(a.effectId, b.effectId) || utf8Compare(a.targetKey, b.targetKey));
  return deepCloneFrozen({
    schema: OPEN_EFFECT_SCHEMA,
    open,
    closed,
    totalEntries: entries.length,
    eventsScanned
  });
}

/**
 * Structural promotion operator: on a structured USER_VERIFIED failure event,
 * promote latent unclosed Open-Effect entries in the same triple scope. No turn or
 * time window is applied (timeWindowApplied=false): the path is built purely from
 * the unclosed-effect structure, never from temporal proximity. Emits the same
 * RETRO_ACTIVATE MemoryEventOp as the lexical retro promoter so DerivedStore state
 * and replay snapshots stay canonical; timestamp comes only from the failure event.
 */
export function applyOpenEffectPromotion({ derivedStore, failureEvent, config = {} } = {}) {
  if (!derivedStore || !(derivedStore.states instanceof Map) || !(derivedStore.eventsById instanceof Map)) {
    throw new ContractValidationError('applyOpenEffectPromotion requires a DerivedStore-like derivedStore');
  }
  if (!isPlainObject(failureEvent) || typeof failureEvent.id !== 'string') {
    throw new ContractValidationError('applyOpenEffectPromotion requires failureEvent');
  }
  const cfg = normalizeOpenEffectConfig(config);
  const baseSummary = {
    triggered: false,
    triggerEventId: failureEvent.id,
    simTime: typeof failureEvent.recorded_sim_time === 'string' ? failureEvent.recorded_sim_time : null,
    scannedCount: 0,
    openEffectCount: 0,
    latentOpenEffectCount: 0,
    closedEffectCount: 0,
    candidateCount: 0,
    promotedIds: [],
    promotions: [],
    timeWindowApplied: false,
    modelTokensUsed: 0
  };
  if (!isRetroTriggerEvent(failureEvent)) {
    return deepCloneFrozen(baseSummary);
  }

  const scope = scopeOfEvent(failureEvent);
  const table = collectOpenEffects(derivedStore, { scope, beforeSeq: failureEvent.seq });
  const latentOpen = table.open.filter((e) => e.provisional && e.stateStatus === 'latent');
  const selected = latentOpen.slice(0, cfg.maxPromotionsPerTrigger);

  const promotions = [];
  const promotedIds = [];
  for (const entry of selected) {
    const state = derivedStore.states.get(entry.effectId);
    if (!state || state.status !== 'latent') continue;
    const op = createMemoryEventOp({
      op: 'RETRO_ACTIVATE',
      targetEventId: entry.effectId,
      payload: {
        activation: cfg.promotedActivation,
        retroScore: 1,
        matchedKeys: [entry.targetKey],
        triggerEventId: failureEvent.id,
        triggerSeq: failureEvent.seq,
        structuralReason: 'unclosed_open_effect',
        openEffectTargetKey: entry.targetKey,
        timeProximityAssumed: false
      },
      simTime: failureEvent.recorded_sim_time
    });
    derivedStore.applyOp(op);
    promotedIds.push(entry.effectId);
    promotions.push({
      eventId: entry.effectId,
      opId: op.opId,
      targetKey: entry.targetKey,
      score: 1,
      activationFrom: state.activation,
      activationTo: cfg.promotedActivation,
      seq: entry.seq
    });
  }

  return deepCloneFrozen({
    ...baseSummary,
    triggered: true,
    scannedCount: table.eventsScanned,
    openEffectCount: table.open.length,
    latentOpenEffectCount: latentOpen.length,
    closedEffectCount: table.closed.length,
    candidateCount: latentOpen.length,
    promotedIds,
    promotions
  });
}

/**
 * Derive the sliding context signature of one event (active entities/sparse keys,
 * tool kind, command prefix, assignment targets and resource prefixes).
 */
export function extractEventSignature(event) {
  if (!isPlainObject(event)) throw new ContractValidationError('extractEventSignature requires an event object');
  const content = typeof event.content === 'string' ? event.content : '';
  const sparseKeys = sortStringsUtf8([
    ...(Array.isArray(event.sparseKeys) ? event.sparseKeys.filter((k) => typeof k === 'string' && k.length > 0) : []),
    ...extractSparseKeysFromText(content)
  ]);
  const assignments = extractAssignments(event);
  const assignmentTargets = sortStringsUtf8([...new Set(assignments.map((a) => a.key))]);

  let toolKind = 'user_narrative';
  if (event.kind === 'tool_result') {
    toolKind = event.signal_source === 'external_text' ? 'tool_output' : 'tool_outcome';
  } else if (event.kind === 'failure_episode') {
    toolKind = 'tool_failure';
  } else if (event.kind === 'redline') {
    toolKind = 'redline';
  }
  const cmdMatch = content.match(COMMAND_RE);
  const commandPrefix = cmdMatch ? cmdMatch[1].toLowerCase() : null;

  const resourcePrefixes = new Set();
  for (const key of sparseKeys) {
    const idx = key.indexOf(':');
    if (idx > 0) resourcePrefixes.add(`${key.slice(0, idx)}:${key.slice(idx + 1).split(/[/.]/)[0]}`);
  }
  for (const key of assignmentTargets) {
    resourcePrefixes.add(`asg:${key.split('.')[0]}`);
  }

  const features = new Set();
  for (const k of sparseKeys) features.add(`sk:${k}`);
  for (const k of assignmentTargets) features.add(`asg:${k}`);
  features.add(`kind:${event.kind}`);
  features.add(`tool:${toolKind}`);
  if (commandPrefix) features.add(`cmd:${commandPrefix}`);
  for (const rp of resourcePrefixes) features.add(`res:${rp}`);

  return {
    eventId: event.id,
    seq: event.seq,
    kind: event.kind,
    toolKind,
    commandPrefix,
    sparseKeys,
    assignmentTargets,
    resourcePrefixes: sortStringsUtf8([...resourcePrefixes]),
    features: sortStringsUtf8([...features])
  };
}

export function jaccardSimilarity(a, b) {
  const setA = a instanceof Set ? a : new Set(Array.isArray(a) ? a : []);
  const setB = b instanceof Set ? b : new Set(Array.isArray(b) ? b : []);
  if (setA.size === 0 && setB.size === 0) return 1;
  let inter = 0;
  for (const x of setA) if (setB.has(x)) inter += 1;
  const union = setA.size + setB.size - inter;
  return union === 0 ? 1 : inter / union;
}

/**
 * Deterministic 64-bit SimHash over a sorted feature list (feature-hash sign
 * aggregation; no randomness). Returns 16 lowercase hex characters.
 */
export function computeSimHash64(featureList) {
  const vector = new Array(64).fill(0);
  for (const feature of featureList) {
    const hex = sha256Hex(String(feature)).slice(0, 16);
    for (let i = 0; i < 64; i += 1) {
      const nibble = parseInt(hex[Math.floor(i / 4)], 16);
      const bit = (nibble >> (i % 4)) & 1;
      vector[i] += bit === 1 ? 1 : -1;
    }
  }
  let out = '';
  for (let nibbleIdx = 0; nibbleIdx < 16; nibbleIdx += 1) {
    let value = 0;
    for (let b = 0; b < 4; b += 1) {
      if (vector[nibbleIdx * 4 + b] > 0) value |= (1 << b);
    }
    out += value.toString(16);
  }
  return out;
}

function buildEpisodeNode({ episodeIndex, signatures, events, derivedStore }) {
  const first = signatures[0];
  const last = signatures[signatures.length - 1];
  const resources = new Set();
  const featureUnion = new Set();
  const statusCounts = { active: 0, latent: 0, superseded: 0, needs_reval: 0, source_drift: 0, cold_pointer: 0 };
  const openedEffectTargets = new Set();
  for (let i = 0; i < signatures.length; i += 1) {
    const sig = signatures[i];
    for (const k of sig.sparseKeys) resources.add(k);
    for (const k of sig.assignmentTargets) {
      resources.add(k);
      openedEffectTargets.add(k);
    }
    for (const f of sig.features) featureUnion.add(f);
    const state = derivedStore ? derivedStore.states.get(sig.eventId) : null;
    if (state && Object.hasOwn(statusCounts, state.status)) statusCounts[state.status] += 1;
  }
  return {
    episodeIndex,
    startSeq: first.seq,
    endSeq: last.seq,
    eventCount: events.length,
    resources: sortStringsUtf8([...resources]),
    openedEffectTargets: sortStringsUtf8([...openedEffectTargets]),
    toolKinds: sortStringsUtf8([...new Set(signatures.map((s) => s.toolKind))]),
    stateDiffSummary: statusCounts,
    simHash: computeSimHash64(sortStringsUtf8([...featureUnion]))
  };
}

/**
 * Segment an ordered event stream into episodes. A boundary is inserted before an
 * event when the adjacent-step context signature Jaccard similarity drops below
 * `jaccardThreshold`, the tool kind shifts, or the event supersedes an earlier one.
 * Pure deterministic; works on any EventLog stream.
 */
export function segmentEventStream(events, { derivedStore = null, jaccardThreshold = DEFAULT_EPISODE_JACCARD_THRESHOLD } = {}) {
  if (!Array.isArray(events)) throw new ContractValidationError('segmentEventStream requires an events array');
  if (typeof jaccardThreshold !== 'number' || !Number.isFinite(jaccardThreshold) || jaccardThreshold < 0 || jaccardThreshold > 1) {
    throw new ContractValidationError('jaccardThreshold must be in [0, 1]');
  }
  const ordered = [...events].sort((a, b) => (a.seq - b.seq) || utf8Compare(a.id, b.id));
  if (ordered.length === 0) {
    return deepCloneFrozen({ schema: EVENT_STRUCTURE_SCHEMA, episodes: [], boundaries: [] });
  }
  const signatures = ordered.map((e) => extractEventSignature(e));
  const episodes = [];
  const boundaries = [];
  let startIdx = 0;

  for (let i = 1; i < ordered.length; i += 1) {
    const prev = signatures[i - 1];
    const cur = signatures[i];
    const similarity = jaccardSimilarity(prev.features, cur.features);
    const reasons = [];
    if (prev.toolKind !== cur.toolKind) reasons.push('tool_kind_shift');
    if (similarity < jaccardThreshold) reasons.push('jaccard_distance');
    if (Array.isArray(ordered[i].supersedesIds) && ordered[i].supersedesIds.length > 0) reasons.push('supersession');
    if (reasons.length === 0) continue;
    episodes.push(buildEpisodeNode({
      episodeIndex: episodes.length,
      signatures: signatures.slice(startIdx, i),
      events: ordered.slice(startIdx, i),
      derivedStore
    }));
    boundaries.push({
      boundaryIndex: boundaries.length,
      afterSeq: prev.seq,
      beforeSeq: cur.seq,
      reasons,
      jaccardSimilarity: round4(similarity),
      previousToolKind: prev.toolKind,
      nextToolKind: cur.toolKind
    });
    startIdx = i;
  }
  episodes.push(buildEpisodeNode({
    episodeIndex: episodes.length,
    signatures: signatures.slice(startIdx),
    events: ordered.slice(startIdx),
    derivedStore
  }));

  return deepCloneFrozen({
    schema: EVENT_STRUCTURE_SCHEMA,
    episodes,
    boundaries
  });
}

/**
 * Read-only summary helper for run telemetry: segmentation + open-effect table.
 */
export function summarizeEventStructure(derivedStore, { scope = null } = {}) {
  if (!derivedStore || !(derivedStore.eventsById instanceof Map)) {
    throw new ContractValidationError('summarizeEventStructure requires a DerivedStore-like derivedStore');
  }
  const events = [...derivedStore.eventsById.values()].sort((a, b) => (a.seq - b.seq) || utf8Compare(a.id, b.id));
  const scoped = scope === null ? events : events.filter((e) => sameScope(e, scope));
  const segmentation = segmentEventStream(scoped, { derivedStore });
  const openEffects = collectOpenEffects(derivedStore, { scope, beforeSeq: null });
  return deepCloneFrozen({
    schema: EVENT_STRUCTURE_SCHEMA,
    episodeCount: segmentation.episodes.length,
    boundaryCount: segmentation.boundaries.length,
    episodes: segmentation.episodes,
    boundaries: segmentation.boundaries,
    openEffects: {
      openCount: openEffects.open.length,
      closedCount: openEffects.closed.length,
      latentOpenCount: openEffects.open.filter((e) => e.provisional).length,
      open: openEffects.open,
      closed: openEffects.closed
    }
  });
}
