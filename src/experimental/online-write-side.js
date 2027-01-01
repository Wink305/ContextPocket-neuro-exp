// M0.1.6-3 online opt-in integration of write-side annotations + SourceTag +
// habituation fold metadata + query-time MMR duplicate suppression.
// Pure read-only query projection: never mutates ledger or derived state.
import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, utf8Compare } from '../schema/canonical.js';
import { runWriteSidePipeline } from './write-side.js';
import { ledgerEventSourceTag } from './source-tag.js';
import { tokenize } from '../store/bm25.js';
import { arbitrateLateralInhibition, LATERAL_INHIBITION_DEFAULTS } from './lateral-inhibition.js';

export const ONLINE_WRITE_SIDE_SCHEMA = 'online-write-side/v1';

function round4(v) { return Math.round(v * 10000) / 10000; }

function tokenSetOf(text) {
  return new Set(tokenize(typeof text === 'string' ? text : ''));
}

function jaccard(a, b) {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / (a.size + b.size - inter);
}

function isProtectedFromMmr(c) {
  return c.trustTier === 'SYSTEM_REDLINE' || c.kind === 'redline';
}

/**
 * Apply write-side annotations, SourceTag, habituation fold pointers and
 * query-time MMR duplicate suppression to an existing recall result.
 * `events` must be the scoped ledger events (already scope-filtered by caller).
 */
export function applyOnlineWriteSideToRecall(recallResult, {
  events = [],
  config = {},
  mmrEnabled = true,
  mmrLambda = 0.7,
  mmrDuplicateThreshold = 0.9,
  lateralInhibitionEnabled = false,
  mmrInhibitThreshold = LATERAL_INHIBITION_DEFAULTS.inhibitThreshold
} = {}) {
  if (!recallResult || !Array.isArray(recallResult.candidates)) {
    throw new ContractValidationError('recallResult with candidates is required');
  }
  if (!Array.isArray(events)) throw new ContractValidationError('events must be an array');
  if (typeof mmrLambda !== 'number' || !Number.isFinite(mmrLambda) || mmrLambda < 0 || mmrLambda > 1) {
    throw new ContractValidationError('mmrLambda must be in [0, 1]');
  }
  if (typeof mmrDuplicateThreshold !== 'number' || !Number.isFinite(mmrDuplicateThreshold) || mmrDuplicateThreshold < 0 || mmrDuplicateThreshold > 1) {
    throw new ContractValidationError('mmrDuplicateThreshold must be in [0, 1]');
  }
  if (typeof lateralInhibitionEnabled !== 'boolean') {
    throw new ContractValidationError('lateralInhibitionEnabled must be a boolean');
  }
  if (typeof mmrInhibitThreshold !== 'number' || !Number.isFinite(mmrInhibitThreshold) || mmrInhibitThreshold < 0 || mmrInhibitThreshold > mmrDuplicateThreshold) {
    throw new ContractValidationError('mmrInhibitThreshold must be in [0, mmrDuplicateThreshold]');
  }

  const pipeline = events.length > 0 ? runWriteSidePipeline({ events, config }) : null;
  const annById = new Map((pipeline ? pipeline.events : []).map((a) => [a.eventId, a]));
  const foldByCandidate = new Map();
  for (const fold of pipeline ? pipeline.habituation.folds : []) {
    for (const id of fold.eventIds) {
      if (!foldByCandidate.has(id)) foldByCandidate.set(id, fold);
    }
  }

  const annotated = recallResult.candidates.map((c) => {
    const ann = annById.get(c.eventId) || null;
    const fold = foldByCandidate.get(c.eventId) || null;
    const sourceTag = ledgerEventSourceTag({
      trustTier: typeof c.trustTier === 'string' ? c.trustTier : 'DIRECT_LEDGER'
    });
    const out = {
      ...c,
      sourceTag,
      ...(ann ? {
        writeSidePatternSignature: ann.patternSignature,
        writeSideContextDiscriminator: ann.contextDiscriminator,
        writeSideEncodingGain: ann.combinedEncodingGain
      } : {}),
      ...(fold ? {
        foldId: fold.foldId,
        foldCount: fold.count,
        foldFirstRef: fold.firstRef,
        foldLastRef: fold.lastRef,
        foldEventIds: [...fold.eventIds],
        foldProtected: fold.protected === true,
        foldSourceTag: fold.sourceTag
      } : {})
    };
    return { c: out, tokens: tokenSetOf(out.content), origScore: typeof out.baseScore === 'number' ? out.baseScore : (Number.isFinite(out.score) ? out.score : 0) };
  });

  const selected = [];
  const suppressed = [];
  let lateralStats = null;
  if (mmrEnabled && lateralInhibitionEnabled) {
    const arbitrated = arbitrateLateralInhibition(annotated.map((x) => x.c), {
      lambda: mmrLambda,
      inhibitThreshold: mmrInhibitThreshold,
      duplicateThreshold: mmrDuplicateThreshold
    });
    for (const c of arbitrated.selected) {
      selected.push({
        c: {
          ...c,
          mmrRank: c.lateralRank,
          mmrScore: c.lateralScore,
          mmrMaxSimilarity: c.lateralMaxSimilarity
        }
      });
    }
    for (const c of arbitrated.suppressed) {
      suppressed.push({
        ...c,
        mmrDuplicateOf: c.lateralDuplicateOf,
        mmrMaxSimilarity: c.lateralMaxSimilarity
      });
    }
    lateralStats = arbitrated.stats;
  } else {
    const remaining = [...annotated];
    while (remaining.length > 0) {
      let bestAt = 0;
      let bestObjective = -Infinity;
      let bestMaxSim = 0;
      let bestNearestId = null;
      for (let i = 0; i < remaining.length; i += 1) {
        const item = remaining[i];
        let maxSim = 0;
        let nearestId = null;
        for (const sel of selected) {
          const sim = jaccard(item.tokens, sel.tokens);
          if (sim > maxSim || (sim === maxSim && nearestId === null && sim > 0)) {
            maxSim = sim;
            nearestId = sel.c.eventId;
          }
        }
        const score = Number.isFinite(item.origScore) ? Math.max(0, Math.min(1, item.origScore)) : 0;
        const objective = mmrEnabled ? (mmrLambda * score - (1 - mmrLambda) * maxSim) : score;
        const better = objective > bestObjective ||
          (objective === bestObjective && (
            (item.origScore > remaining[bestAt].origScore) ||
            (item.origScore === remaining[bestAt].origScore &&
              ((item.c.seq ?? Number.MAX_SAFE_INTEGER) < (remaining[bestAt].c.seq ?? Number.MAX_SAFE_INTEGER)) ||
              (item.c.seq === remaining[bestAt].c.seq && utf8Compare(item.c.eventId, remaining[bestAt].c.eventId) < 0))
          ));
        if (bestAt === 0 && i === 0) { bestObjective = objective; bestMaxSim = maxSim; bestNearestId = nearestId; bestAt = 0; continue; }
        if (better) { bestObjective = objective; bestMaxSim = maxSim; bestNearestId = nearestId; bestAt = i; }
      }
      const picked = remaining.splice(bestAt, 1)[0];
      if (mmrEnabled && selected.length > 0 && bestMaxSim >= mmrDuplicateThreshold && !isProtectedFromMmr(picked.c)) {
        suppressed.push({ ...picked.c, mmrDuplicateOf: bestNearestId, mmrMaxSimilarity: round4(bestMaxSim) });
        continue;
      }
      const ranked = {
        ...picked.c,
        ...(mmrEnabled ? {
          mmrRank: selected.length,
          mmrScore: round4(bestObjective),
          mmrMaxSimilarity: round4(bestMaxSim),
          score: round4(Math.max(0, Math.min(1, bestObjective)))
        } : {})
      };
      selected.push({ c: ranked, tokens: picked.tokens, origScore: picked.origScore });
    }
  }

  const tagCounts = {};
  for (const item of selected) tagCounts[item.c.sourceTag] = (tagCounts[item.c.sourceTag] || 0) + 1;
  const sortedTagCounts = Object.fromEntries(Object.entries(tagCounts).sort(([a], [b]) => utf8Compare(a, b)));
  const stats = {
    ...(recallResult.stats || {}),
    onlineWriteSide: {
      schema: ONLINE_WRITE_SIDE_SCHEMA,
      applied: true,
      pipelineHash: pipeline ? pipeline.pipelineHash : null,
      annotatedCount: annotated.length,
      foldCount: pipeline ? pipeline.habituation.folds.length : 0,
      foldMemberCount: foldByCandidate.size,
      sourceTagCounts: sortedTagCounts,
      mmr: {
        enabled: mmrEnabled,
        lambda: mmrLambda,
        duplicateThreshold: mmrDuplicateThreshold,
        inputCount: annotated.length,
        outputCount: selected.length,
        suppressedCount: suppressed.length,
        suppressedEventIds: suppressed.map((x) => x.eventId).filter((x) => typeof x === 'string').sort(utf8Compare),
        ...(lateralStats ? {
          mode: lateralStats.mode,
          inhibitThreshold: lateralStats.inhibitThreshold,
          lateralInhibition: lateralStats
        } : {})
      }
    }
  };

  return deepCloneFrozen({
    ...recallResult,
    candidates: selected.map((x) => x.c),
    stats
  });
}
