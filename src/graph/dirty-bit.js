import { ContractValidationError } from '../errors.js';
import { sortStringsUtf8 } from '../schema/canonical.js';

/**
 * Propagate NEEDS_REVAL along derived_from reverse edges (dependentsOf).
 * Explicit FIFO queue + visited Set prevents infinite loops on dependency cycles.
 * - Only existing states are mutated; nodes already 'superseded' are skipped and
 *   not traversed through.
 * - Independent conclusions with no dependency path from startEventId are untouched.
 * - Never deletes nodes and never touches original ledger events.
 * Returns affected event IDs sorted by state.seq ascending.
 */
export function propagateInvalidation(derivedStore, startEventId, { simTime, dirtyReason } = {}) {
  if (!derivedStore || !(derivedStore.states instanceof Map) || !(derivedStore.dependentsOf instanceof Map)) {
    throw new ContractValidationError('propagateInvalidation requires a DerivedStore instance');
  }
  if (typeof startEventId !== 'string' || startEventId.length === 0) {
    throw new ContractValidationError('startEventId must be a non-empty string');
  }
  if (simTime !== undefined && (typeof simTime !== 'string' || !Number.isFinite(Date.parse(simTime)))) {
    throw new ContractValidationError('simTime, when supplied, must be a valid ISO timestamp');
  }

  const visited = new Set([startEventId]);
  const enqueueNeighbors = (nodeId, queue) => {
    const neighbors = derivedStore.dependentsOf.get(nodeId);
    if (!neighbors) return;
    const sorted = sortStringsUtf8([...neighbors]);
    for (const next of sorted) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  };

  const queue = [];
  enqueueNeighbors(startEventId, queue);
  const affectedIds = [];
  const reason = dirtyReason || `upstream invalidated: ${startEventId}`;

  for (let head = 0; head < queue.length; head += 1) {
    const cur = queue[head];
    const state = derivedStore.states.get(cur);
    if (!state) continue;
    if (state.status === 'superseded') continue;

    state.status = 'needs_reval';
    state.dirtyReason = reason;
    state.dirtySourceIds = sortStringsUtf8([...(state.dirtySourceIds || []), startEventId]);
    affectedIds.push(cur);

    enqueueNeighbors(cur, queue);
  }

  affectedIds.sort((a, b) => {
    const sa = derivedStore.states.get(a);
    const sb = derivedStore.states.get(b);
    return (sa.seq - sb.seq) || (a < b ? -1 : a > b ? 1 : 0);
  });
  return affectedIds;
}
