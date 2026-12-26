import { canSupersede } from '../security/trust-tier.js';
import { sortStringsUtf8, utf8Compare } from '../schema/canonical.js';

const EXPLICIT_OVERRIDE_VERB = /以此为准|取代|改为|推翻|作废|不再适用|supersede|override/i;

function resolveTarget(targetId, candidateMap, derivedStore) {
  if (candidateMap.has(targetId)) return candidateMap.get(targetId);
  if (derivedStore && derivedStore.eventsById instanceof Map && derivedStore.eventsById.has(targetId)) {
    return derivedStore.eventsById.get(targetId);
  }
  return null;
}

/**
 * Detect explicit and high-confidence implicit SUPERSEDES relations plus conflicts.
 * Pure read-only decision: this function never mutates derivedStore or candidates.
 * Explicit rules:
 * - Target must exist (unknown explicit IDs go to conflictIds rather than crashing).
 * - Cross project_id, branch_id or perspective_id targets are never auto-overwritten.
 * - Trust permission (canSupersede) must pass; MODEL_INFERRED/EXTERNAL_UNTRUSTED cannot
 *   supersede authority facts and instead produce conflict entries.
 */
export function detectSupersede(newEvent, candidateEvents = [], derivedStore = null) {
  const supersedesSet = new Set();
  const conflictSet = new Set();
  const candidateMap = new Map();
  for (const c of Array.isArray(candidateEvents) ? candidateEvents : []) {
    if (c && typeof c.id === 'string') candidateMap.set(c.id, c);
  }

  const isAlreadySuperseded = (targetId) => {
    if (derivedStore && derivedStore.states instanceof Map && derivedStore.states.has(targetId)) {
      return derivedStore.states.get(targetId).status === 'superseded';
    }
    return false;
  };

  const explicitIds = Array.isArray(newEvent.supersedesIds) ? newEvent.supersedesIds : [];
  for (const targetId of explicitIds) {
    if (targetId === newEvent.id) {
      conflictSet.add(targetId);
      continue;
    }
    const target = resolveTarget(targetId, candidateMap, derivedStore);
    if (!target) {
      // Tolerance policy: non-existent targets are recorded as conflicts, never crash ingest/replay.
      conflictSet.add(targetId);
      continue;
    }
    if (
      target.scope.project_id !== newEvent.scope.project_id ||
      target.branch_id !== newEvent.branch_id ||
      target.perspective_id !== newEvent.perspective_id
    ) {
      conflictSet.add(targetId);
      continue;
    }
    if (!canSupersede(newEvent.trustTier, target.trustTier)) {
      conflictSet.add(targetId);
      continue;
    }
    if (isAlreadySuperseded(targetId)) {
      continue;
    }
    supersedesSet.add(targetId);
  }

  if (newEvent.kind === 'claim') {
    const newTopics = new Set((newEvent.sparseKeys || []).filter((k) => typeof k === 'string' && k.startsWith('topic:')));
    if (newTopics.size > 0 && EXPLICIT_OVERRIDE_VERB.test(newEvent.content)) {
      for (const [id, cand] of candidateMap.entries()) {
        if (id === newEvent.id || supersedesSet.has(id)) continue;
        if (
          cand.scope?.project_id !== newEvent.scope.project_id ||
          cand.branch_id !== newEvent.branch_id ||
          cand.perspective_id !== newEvent.perspective_id
        ) {
          continue;
        }
        const candTopics = Array.isArray(cand.sparseKeys) ? cand.sparseKeys : [];
        const sharesTopic = candTopics.some((k) => newTopics.has(k));
        if (!sharesTopic) continue;
        if (isAlreadySuperseded(id)) continue;
        if (canSupersede(newEvent.trustTier, cand.trustTier)) {
          supersedesSet.add(id);
          conflictSet.delete(id);
        } else if (!supersedesSet.has(id)) {
          conflictSet.add(id);
        }
      }
    }
  }

  for (const id of supersedesSet) conflictSet.delete(id);

  const sortByTargetSeq = (a, b) => {
    const ta = resolveTarget(a, candidateMap, derivedStore);
    const tb = resolveTarget(b, candidateMap, derivedStore);
    const sa = ta && typeof ta.seq === 'number' ? ta.seq : Number.MAX_SAFE_INTEGER;
    const sb = tb && typeof tb.seq === 'number' ? tb.seq : Number.MAX_SAFE_INTEGER;
    return (sa - sb) || utf8Compare(a, b);
  };

  return {
    supersedesIds: sortStringsUtf8([...supersedesSet]).sort(sortByTargetSeq),
    conflictIds: sortStringsUtf8([...conflictSet]).sort(sortByTargetSeq)
  };
}
