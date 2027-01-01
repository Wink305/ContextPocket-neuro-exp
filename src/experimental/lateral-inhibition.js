// M0.1.6-4 (EXP-17): query-time lateral inhibition / MMR arbitration.
// Pure read-only projection: candidates are copied/frozen, never written back to
// DerivedStore, journal or ledger. The caller decides whether to enable it.
import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, utf8Compare } from '../schema/canonical.js';
import { tokenize } from '../store/bm25.js';

export const LATERAL_INHIBITION_SCHEMA = 'lateral-inhibition/v1';
export const LATERAL_INHIBITION_DEFAULTS = Object.freeze({
  lambda: 0.7,
  inhibitThreshold: 0.35,
  duplicateThreshold: 0.9
});

const CONSTRAINT_PATTERN = /禁止|严禁|不可|不得|不能|必须|务必|红线|约束|不要|勿|must not|must be|never|forbidden|prohibit/i;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function jaccard(a, b) {
  if (a.size === 0 && b.size === 0) return null;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / (a.size + b.size - inter);
}

function tokenSet(candidate) {
  return new Set(tokenize(typeof candidate.content === 'string' ? candidate.content : ''));
}

function sparseKeySet(candidate) {
  const out = new Set();
  if (Array.isArray(candidate.sparseKeys)) {
    for (const key of candidate.sparseKeys) {
      if (typeof key === 'string' && key.length > 0) out.add(key);
    }
  }
  return out;
}

function assignmentSet(candidate) {
  const out = new Set();
  const text = typeof candidate.content === 'string' ? candidate.content : '';
  const pattern = /\b([A-Za-z_][\w.-]*)\s*[:=]\s*([^\s,;]+)/g;
  let match;
  while ((match = pattern.exec(text)) !== null) out.add(`${match[1].toLowerCase()}=${match[2]}`);
  return out;
}

export function isConstraintProtected(candidate) {
  if (!isPlainObject(candidate)) return false;
  if (candidate.protected === true || candidate.protectedFromLateralInhibition === true) return true;
  if (candidate.trustTier === 'SYSTEM_REDLINE' || candidate.kind === 'redline') return true;
  if (candidate.trustTier === 'USER_VERIFIED' && typeof candidate.content === 'string' && CONSTRAINT_PATTERN.test(candidate.content)) {
    return true;
  }
  return false;
}

/**
 * Deterministic multi-signal similarity. Text-only pairs reduce to token
 * Jaccard so legacy MMR ranking stays compatible; sparse keys and explicit
 * key=value assignments contribute only when both candidates carry them.
 */
export function computeLateralSimilarity(a, b) {
  if (!isPlainObject(a) || !isPlainObject(b)) {
    throw new ContractValidationError('computeLateralSimilarity requires two candidate objects');
  }
  const textA = typeof a.content === 'string' ? a.content.trim() : '';
  const textB = typeof b.content === 'string' ? b.content.trim() : '';
  if (textA.length > 0 && textA === textB) return 1;
  const tokA = tokenSet(a);
  const tokB = tokenSet(b);
  let weighted = 0;
  let weightTotal = 0;
  const textSim = jaccard(tokA, tokB);
  if (textSim !== null) {
    weighted += 0.75 * textSim;
    weightTotal += 0.75;
  }
  const keySim = jaccard(sparseKeySet(a), sparseKeySet(b));
  if (keySim !== null) {
    weighted += 0.15 * keySim;
    weightTotal += 0.15;
  }
  const claimSim = jaccard(assignmentSet(a), assignmentSet(b));
  if (claimSim !== null) {
    weighted += 0.10 * claimSim;
    weightTotal += 0.10;
  }
  if (weightTotal === 0) return 0;
  return round4(clamp01(weighted / weightTotal));
}

function candidateKey(c, index) {
  const key = typeof c.eventId === 'string' && c.eventId.length > 0
    ? c.eventId
    : (typeof c.id === 'string' && c.id.length > 0 ? c.id : null);
  if (key === null) throw new ContractValidationError(`candidate[${index}] requires eventId or id`);
  return key;
}

function candidateScore(c) {
  if (typeof c.baseScore === 'number' && Number.isFinite(c.baseScore)) return clamp01(c.baseScore);
  if (typeof c.score === 'number' && Number.isFinite(c.score)) return clamp01(c.score);
  return 0;
}

function compareBaseline(a, b) {
  const scoreDelta = candidateScore(b.c) - candidateScore(a.c);
  if (scoreDelta !== 0) return scoreDelta;
  const seqA = Number.isSafeInteger(a.c.seq) ? a.c.seq : Number.MAX_SAFE_INTEGER;
  const seqB = Number.isSafeInteger(b.c.seq) ? b.c.seq : Number.MAX_SAFE_INTEGER;
  if (seqA !== seqB) return seqA - seqB;
  return utf8Compare(a.key, b.key);
}

export function arbitrateLateralInhibition(candidates, {
  lambda = LATERAL_INHIBITION_DEFAULTS.lambda,
  inhibitThreshold = LATERAL_INHIBITION_DEFAULTS.inhibitThreshold,
  duplicateThreshold = LATERAL_INHIBITION_DEFAULTS.duplicateThreshold
} = {}) {
  if (!Array.isArray(candidates)) throw new ContractValidationError('candidates must be an array');
  if (typeof lambda !== 'number' || !Number.isFinite(lambda) || lambda < 0 || lambda > 1) {
    throw new ContractValidationError('lambda must be in [0, 1]');
  }
  if (typeof inhibitThreshold !== 'number' || !Number.isFinite(inhibitThreshold) || inhibitThreshold < 0 || inhibitThreshold > 1) {
    throw new ContractValidationError('inhibitThreshold must be in [0, 1]');
  }
  if (typeof duplicateThreshold !== 'number' || !Number.isFinite(duplicateThreshold) || duplicateThreshold < 0 || duplicateThreshold > 1) {
    throw new ContractValidationError('duplicateThreshold must be in [0, 1]');
  }
  if (inhibitThreshold > duplicateThreshold) {
    throw new ContractValidationError('inhibitThreshold must be <= duplicateThreshold');
  }

  const items = candidates.map((c, index) => {
    if (!isPlainObject(c)) throw new ContractValidationError(`candidate[${index}] must be a plain object`);
    const key = candidateKey(c, index);
    return { c, key, score: candidateScore(c), protected: isConstraintProtected(c), index };
  });
  const seenKeys = new Set();
  for (const item of items) {
    if (seenKeys.has(item.key)) throw new ContractValidationError(`duplicate candidate key '${item.key}'`);
    seenKeys.add(item.key);
  }

  const sim = new Map();
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const s = computeLateralSimilarity(items[i].c, items[j].c);
      sim.set(`${i}|${j}`, s);
      sim.set(`${j}|${i}`, s);
    }
  }
  const similarity = (i, j) => sim.get(`${i}|${j}`) || 0;

  const baseline = [...items].sort(compareBaseline);
  const baselineRank = new Map(baseline.map((item, rank) => [item.key, rank]));
  const remaining = [...items];
  const selected = [];
  const suppressed = [];
  while (remaining.length > 0) {
    let bestAt = 0;
    let bestObjective = -Infinity;
    let bestMaxSim = 0;
    let bestNearestKey = null;
    let bestInhibition = 0;
    for (let i = 0; i < remaining.length; i += 1) {
      const item = remaining[i];
      let maxSim = 0;
      let nearestKey = null;
      for (const sel of selected) {
        const s = similarity(item.index, sel.index);
        if (s > maxSim || (s === maxSim && nearestKey === null && s > 0)) {
          maxSim = s;
          nearestKey = sel.key;
        }
      }
      const inhibition = maxSim <= inhibitThreshold
        ? 0
        : clamp01((maxSim - inhibitThreshold) / (1 - inhibitThreshold));
      const objective = lambda * item.score - (1 - lambda) * inhibition;
      let better = i === 0 || objective > bestObjective;
      if (!better && objective === bestObjective) {
        const bestItem = remaining[bestAt];
        better = item.score > bestItem.score ||
          (item.score === bestItem.score && (
            (Number.isSafeInteger(item.c.seq) ? item.c.seq : Number.MAX_SAFE_INTEGER) <
              (Number.isSafeInteger(bestItem.c.seq) ? bestItem.c.seq : Number.MAX_SAFE_INTEGER) ||
            ((item.c.seq ?? Number.MAX_SAFE_INTEGER) === (bestItem.c.seq ?? Number.MAX_SAFE_INTEGER) &&
              utf8Compare(item.key, bestItem.key) < 0)
          ));
      }
      if (better) {
        bestAt = i;
        bestObjective = objective;
        bestMaxSim = maxSim;
        bestNearestKey = nearestKey;
        bestInhibition = inhibition;
      }
    }
    const picked = remaining.splice(bestAt, 1)[0];
    if (selected.length > 0 && bestMaxSim >= duplicateThreshold && !picked.protected) {
      suppressed.push({
        ...deepCloneFrozen(picked.c),
        lateralDuplicateOf: bestNearestKey,
        lateralMaxSimilarity: round4(bestMaxSim)
      });
      continue;
    }
    const ranked = {
      ...deepCloneFrozen(picked.c),
      lateralRank: selected.length,
      lateralScore: round4(bestObjective),
      lateralMaxSimilarity: round4(bestMaxSim),
      lateralInhibition: round4(bestInhibition),
      lateralProtected: picked.protected,
      score: round4(clamp01(bestObjective))
    };
    selected.push({ c: ranked, index: picked.index, key: picked.key, score: picked.score });
  }

  const selectedKeys = new Set(selected.map((x) => x.key));
  const rankShiftCount = selected.filter((x) => {
    const br = baselineRank.get(x.key);
    const ar = selected.findIndex((s) => s.key === x.key);
    return br !== undefined && br !== ar;
  }).length;
  const protectedItems = items.filter((x) => x.protected);
  const stats = {
    schema: LATERAL_INHIBITION_SCHEMA,
    enabled: true,
    mode: 'thresholded_lateral_inhibition',
    lambda,
    inhibitThreshold,
    duplicateThreshold,
    inputCount: items.length,
    outputCount: selected.length,
    suppressedCount: suppressed.length,
    suppressedEventIds: suppressed.map((x) => x.eventId || x.id).filter((x) => typeof x === 'string').sort(utf8Compare),
    protectedCount: protectedItems.length,
    protectedRetainedCount: protectedItems.filter((x) => selectedKeys.has(x.key)).length,
    inhibitedCount: selected.filter((x, idx) => idx > 0 && x.c.lateralMaxSimilarity > inhibitThreshold).length,
    rankShiftCount
  };

  return deepCloneFrozen({
    selected: selected.map((x) => x.c),
    suppressed: suppressed.map((x) => deepCloneFrozen(x)),
    stats
  });
}
