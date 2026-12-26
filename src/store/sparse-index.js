import { ContractValidationError } from '../errors.js';
import { sortStringsUtf8 } from '../schema/canonical.js';

/**
 * In-memory sparse-key inverted index with hard scope filtering.
 * Responsibility boundary: this primitive only handles sparse-key postings and
 * strict (project_id, branch_id, perspective_id) equality isolation.
 * Lifecycle folding (superseded exclusion, evidence-slot policy) belongs to the
 * later recall funnel (M0.1.3), not to this index.
 */
export class SparseIndex {
  constructor() {
    this.postings = new Map();
    this.metaById = new Map();
  }

  get size() {
    return this.metaById.size;
  }

  addEvent(e) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.scope || typeof e.scope.project_id !== 'string') {
      throw new ContractValidationError('SparseIndex.addEvent requires a MemoryEvent-like object');
    }
    const sparseKeys = sortStringsUtf8(e.sparseKeys || []);
    // Idempotent re-add: remove previous postings for this id first.
    if (this.metaById.has(e.id)) {
      const prev = this.metaById.get(e.id);
      for (const k of prev.sparseKeys) {
        const set = this.postings.get(k);
        if (set) {
          set.delete(e.id);
          if (set.size === 0) this.postings.delete(k);
        }
      }
    }
    this.metaById.set(e.id, {
      branch_id: e.branch_id,
      perspective_id: e.perspective_id,
      project_id: e.scope.project_id,
      sparseKeys,
      seq: e.seq,
      recorded_sim_time: e.recorded_sim_time
    });
    for (const k of sparseKeys) {
      let set = this.postings.get(k);
      if (!set) {
        set = new Set();
        this.postings.set(k, set);
      }
      set.add(e.id);
    }
  }

  removeAll() {
    this.postings.clear();
    this.metaById.clear();
  }

  queryByKeys({ keys = [], projectId, branchId = 'main', perspectiveId = 'global' } = {}) {
    if (typeof projectId !== 'string' || projectId.trim().length === 0) {
      throw new ContractValidationError('queryByKeys requires an explicit non-empty projectId (hard scope isolation)');
    }
    if (typeof branchId !== 'string' || branchId.length === 0 || typeof perspectiveId !== 'string' || perspectiveId.length === 0) {
      throw new ContractValidationError('branchId and perspectiveId must be non-empty strings');
    }
    if (!Array.isArray(keys)) {
      throw new ContractValidationError('keys must be an array of strings');
    }
    const uniqueKeys = sortStringsUtf8(keys);
    if (uniqueKeys.length === 0) return [];

    const results = [];
    // Scope-first predicate is applied on every candidate meta before hit counting.
    for (const [eventId, meta] of this.metaById.entries()) {
      if (meta.project_id !== projectId || meta.branch_id !== branchId || meta.perspective_id !== perspectiveId) {
        continue;
      }
      const hitKeys = uniqueKeys.filter((k) => meta.sparseKeys.includes(k));
      if (hitKeys.length === 0) continue;
      results.push({
        eventId,
        seq: meta.seq,
        hitKeys,
        hitCount: hitKeys.length
      });
    }

    results.sort((a, b) => (b.hitCount - a.hitCount) || (a.seq - b.seq) || (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0));
    return results;
  }
}

export function createSparseIndex() {
  return new SparseIndex();
}
