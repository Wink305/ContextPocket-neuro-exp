// M0.1.6-3 structural bridge prototypes (EXP-09 PatternCompleter, EXP-15
// EncodingSpecificityMatcher). Controlled structural slots only: task/stage/
// tool/action namespaces, never free-text semantics or lexical sparse keys.
// S3 rerankers are deterministic, ZERO_LLM and query-time only (zero writes).
import { ContractValidationError } from '../errors.js';
import { sha256Hex, sortStringsUtf8 } from '../schema/canonical.js';
import { PatternSeparator } from './write-side.js';
import { extractSparseKeysFromText } from '../retrieve/recall.js';

export const STRUCTURAL_BRIDGE_SCHEMA = 'structural-bridge/v1';
export const CONTROLLED_STRUCTURAL_PREFIXES = Object.freeze(['task:', 'stage:', 'tool:', 'action:']);

function round4(v) { return Math.round(v * 10000) / 10000; }

export function extractControlledStructuralSlots(sparseKeys = []) {
  const out = new Set();
  for (const k of Array.isArray(sparseKeys) ? sparseKeys : []) {
    if (typeof k !== 'string') continue;
    if (CONTROLLED_STRUCTURAL_PREFIXES.some((p) => k.startsWith(p) && k.length > p.length)) out.add(k);
  }
  return sortStringsUtf8([...out]);
}

function isFailureEvent(event) {
  return Boolean(event && (event.kind === 'failure_episode' || event.kind === 'failure' || event.failure));
}

function queryPseudoEvent(scope, query, maxSeq) {
  return {
    id: '__structural_query__',
    seq: maxSeq + 1,
    kind: 'query',
    scope: { project_id: scope.project_id },
    branch_id: scope.branch_id,
    perspective_id: scope.perspective_id,
    sparseKeys: extractSparseKeysFromText(query || '')
  };
}

function parseMs(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function makeTelemetry(schema) {
  return {
    schema,
    calls: 0,
    failuresSeen: 0,
    latentCandidatesSeen: 0,
    matched: 0,
    injected: 0,
    placeboScrambled: 0,
    lastSharedSlots: 0
  };
}

function baseValidate(options, fnName) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new ContractValidationError(`${fnName} options must be a plain object`);
  }
  if (typeof options.getScopedEntries !== 'function') {
    throw new ContractValidationError(`${fnName} requires getScopedEntries(scope) -> [{event,state}]`);
  }
  const minSharedSlots = options.minSharedSlots === undefined ? 2 : options.minSharedSlots;
  if (!Number.isSafeInteger(minSharedSlots) || minSharedSlots < 1) {
    throw new ContractValidationError('minSharedSlots must be a positive integer');
  }
  const windowTurns = options.windowTurns === undefined ? 50 : options.windowTurns;
  const windowMs = options.windowMs === undefined ? 30 * 60 * 1000 : options.windowMs;
  const maxInjections = options.maxInjections === undefined ? 5 : options.maxInjections;
  if (!Number.isSafeInteger(maxInjections) || maxInjections < 1) {
    throw new ContractValidationError('maxInjections must be a positive integer');
  }
  return { minSharedSlots, windowTurns, windowMs, maxInjections, scrambleSignature: options.scrambleSignature === true };
}

function collectStructuralProposals(snapshot, cfg, variant) {
  const scope = snapshot && snapshot.scope;
  if (!scope || typeof scope.project_id !== 'string') return [];
  const entries = cfg.getScopedEntries(scope);
  if (!Array.isArray(entries)) return [];
  const queryMs = parseMs(snapshot.simTime);
  const maxSeq = entries.reduce((m, e) => Math.max(m, e.event && Number.isSafeInteger(e.event.seq) ? e.event.seq : 0), 0);
  const separator = new PatternSeparator();
  const queryPattern = separator.separate(queryPseudoEvent(scope, snapshot.query, maxSeq));
  const inPool = new Set((snapshot.candidates || []).map((c) => c.eventId));
  const byEvent = new Map();
  const timeBucket = (ms) => (ms === null ? null : Math.floor(ms / 3600000));

  for (const entry of entries) {
    const event = entry && entry.event;
    const state = entry && entry.state;
    if (!event || !state || !isFailureEvent(event)) continue;
    cfg.telemetry.failuresSeen += 1;
    const failureMs = parseMs(event.recorded_sim_time);
    if (queryMs !== null && failureMs !== null && failureMs > queryMs) continue;
    const failureSlots = extractControlledStructuralSlots(event.sparseKeys);
    if (failureSlots.length < cfg.minSharedSlots) continue;
    const failureBucket = timeBucket(failureMs);
    for (const candEntry of entries) {
      const cand = candEntry && candEntry.event;
      const candState = candEntry && candEntry.state;
      if (!cand || !candState || candState.status !== 'latent') continue;
      cfg.telemetry.latentCandidatesSeen += 1;
      if (inPool.has(cand.id)) continue;
      if (!(cand.seq < event.seq)) continue;
      const seqDelta = event.seq - cand.seq;
      if (seqDelta > cfg.windowTurns) continue;
      const candMs = parseMs(cand.recorded_sim_time);
      if (failureMs !== null && candMs !== null && (failureMs - candMs > cfg.windowMs || candMs > failureMs)) continue;
      let candSlots = extractControlledStructuralSlots(cand.sparseKeys);
      if (cfg.scrambleSignature) {
        candSlots = candSlots.map((s) => `scr_${sha256Hex(`placebo:${variant}:${s}:${cand.seq}`).slice(0, 12)}`);
        cfg.telemetry.placeboScrambled += 1;
      }
      const candPattern = separator.separate(cand);
      const scopeContextOk = candPattern.contextKey === queryPattern.contextKey;
      const contextOk = variant === 'PatternCompleter'
        ? scopeContextOk
        : (failureBucket !== null && timeBucket(candMs) === failureBucket && scopeContextOk);
      if (!contextOk) continue;
      const shared = candSlots.filter((s) => failureSlots.includes(s));
      if (shared.length < cfg.minSharedSlots) continue;
      const prev = byEvent.get(cand.id);
      if (prev && prev.shared.length >= shared.length) continue;
      const reasonTag = variant === 'PatternCompleter' ? 'structural_two_hop_bridge' : 'encoding_specificity_context';
      const bridgeClass = variant === 'PatternCompleter' ? 'l2_structural_two_hop' : 'encoding_specificity_context';
      byEvent.set(cand.id, {
        shared,
        proposal: {
          type: 'propose_candidate_injection',
          eventId: cand.id,
          priorScore01: round4(Math.min(0.8, 0.55 + 0.05 * shared.length)),
          reason: `${reasonTag}:${shared.join(',')}`,
          bridgeDepth: 2,
          bridgeClass,
          queryTimePromotion: true,
          structuralSlots: shared,
          patternSignature: candPattern.patternSignature
        }
      });
    }
  }
  const picked = [...byEvent.values()].sort((a, b) =>
    (b.shared.length - a.shared.length) ||
    (a.proposal.eventId < b.proposal.eventId ? -1 : a.proposal.eventId > b.proposal.eventId ? 1 : 0)
  ).slice(0, cfg.maxInjections);
  return picked.map((x) => x.proposal);
}

function buildModule(variant, moduleName, options = {}) {
  const raw = baseValidate(options, moduleName);
  const cfg = { ...raw, getScopedEntries: options.getScopedEntries };
  const telemetry = makeTelemetry(STRUCTURAL_BRIDGE_SCHEMA);
  cfg.telemetry = telemetry;
  function s3Rerank(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.candidates)) {
      throw new ContractValidationError(`${moduleName}.s3Rerank requires recall snapshot candidates`);
    }
    telemetry.calls += 1;
    const proposals = collectStructuralProposals(snapshot, cfg, variant);
    telemetry.matched += proposals.length;
    telemetry.injected += proposals.length;
    telemetry.lastSharedSlots = proposals.reduce((m, p) => Math.max(m, p.structuralSlots.length), telemetry.lastSharedSlots);
    return proposals;
  }
  const module = Object.freeze({
    name: moduleName,
    version: '0.1.0',
    costClass: 'ZERO_LLM',
    slots: Object.freeze(['S3_recall_rerank']),
    featureDeps: Object.freeze([]),
    trainedAgainstSnapshotDeps: Object.freeze([]),
    neutralDefaults: Object.freeze({}),
    initialParams: Object.freeze({ minSharedSlots: cfg.minSharedSlots, scrambleSignature: cfg.scrambleSignature }),
    s3Rerank
  });
  return {
    module,
    telemetry,
    resetTelemetry() { Object.assign(telemetry, makeTelemetry(STRUCTURAL_BRIDGE_SCHEMA)); },
    getTelemetry() { return Object.freeze({ ...telemetry }); }
  };
}

export function createPatternCompleter(options = {}) {
  return buildModule('PatternCompleter', 'PatternCompleter', options);
}

export function createEncodingSpecificityMatcher(options = {}) {
  return buildModule('EncodingSpecificity', 'EncodingSpecificityMatcher', options);
}
