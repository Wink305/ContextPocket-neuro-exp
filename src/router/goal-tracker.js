import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen, sortStringsUtf8 } from '../schema/canonical.js';

const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

// Explicit deterministic marker for ledger-driven goal updates (docs/09 3.1 step 5.b).
export const GOAL_SPARSE_KEY = 'goal:current';

function scopeKeyOf(projectId, branchId) {
  return JSON.stringify([projectId, branchId]);
}

function normalizeSparseKeys(sparseKeys) {
  if (!Array.isArray(sparseKeys)) {
    throw new ContractValidationError('goal sparseKeys must be an array of non-empty strings');
  }
  for (const k of sparseKeys) {
    if (typeof k !== 'string' || k.trim().length === 0) {
      throw new ContractValidationError('goal sparseKeys entries must be non-empty strings');
    }
  }
  return sortStringsUtf8(sparseKeys);
}

/**
 * GoalTracker maintains the current goal per (project_id, branch_id) scope plus
 * an explicit context-switch pointer. Goals of scope A survive switching to scope
 * B and back (AB-AC scenario), and explicit goal replacements are recorded in an
 * append-only history log. Time comes from explicit simTime or an injected clock
 * (when absent, updatedSimTime is null — never wall-clock time).
 */
export class GoalTracker {
  constructor({ clock = null, defaultProjectId = null } = {}) {
    if (clock !== null && (typeof clock.nowIso !== 'function')) {
      throw new ContractValidationError('GoalTracker clock must implement nowIso()');
    }
    if (defaultProjectId !== null && (typeof defaultProjectId !== 'string' || defaultProjectId.length === 0)) {
      throw new ContractValidationError('defaultProjectId must be a non-empty string or null');
    }
    this.clock = clock;
    this.defaultProjectId = defaultProjectId;
    this.goalsByScope = new Map();
    this.history = [];
    this.activeScopeKey = null;
    this.processedEventIds = new Set();
  }

  reset() {
    this.goalsByScope.clear();
    this.history = [];
    this.activeScopeKey = null;
    this.processedEventIds.clear();
    return this;
  }

  /**
   * Deterministic ledger-driven goal update for replay: only kind='claim' events
   * carrying GOAL_SPARSE_KEY ('goal:current') update the goal. Idempotent by
   * event.id and uses e.recorded_sim_time exclusively (never clock or wall time).
   */
  applyEvent(e) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string') {
      throw new ContractValidationError('GoalTracker.applyEvent requires a MemoryEvent-like object');
    }
    if (this.processedEventIds.has(e.id)) {
      return this.getGoal({ projectId: e.scope?.project_id, branchId: e.branch_id || 'main' });
    }
    this.processedEventIds.add(e.id);
    if (e.kind !== 'claim' || !Array.isArray(e.sparseKeys) || !e.sparseKeys.includes(GOAL_SPARSE_KEY)) {
      return null;
    }
    return this.setGoal(e.content, {
      projectId: e.scope.project_id,
      branchId: e.branch_id || 'main',
      sparseKeys: e.sparseKeys.filter((k) => k !== GOAL_SPARSE_KEY),
      simTime: e.recorded_sim_time,
      sourceEventId: e.id
    });
  }

  _resolveProjectId(projectId) {
    if (projectId !== undefined && projectId !== null) {
      if (typeof projectId !== 'string' || projectId.trim().length === 0) {
        throw new ContractValidationError('projectId must be a non-empty string');
      }
      return projectId;
    }
    if (this.activeScopeKey !== null) {
      return JSON.parse(this.activeScopeKey)[0];
    }
    if (this.defaultProjectId !== null) return this.defaultProjectId;
    throw new ContractValidationError('projectId is required (no active scope or defaultProjectId set)');
  }

  _resolveBranchId(branchId) {
    if (branchId === undefined) return 'main';
    if (typeof branchId !== 'string' || branchId.length === 0) {
      throw new ContractValidationError('branchId must be a non-empty string');
    }
    return branchId;
  }

  _resolveTime(simTime) {
    if (simTime !== undefined && simTime !== null) {
      if (typeof simTime !== 'string' || !ISO_PATTERN.test(simTime) || !Number.isFinite(Date.parse(simTime))) {
        throw new ContractValidationError('simTime must be a valid ISO timestamp when provided');
      }
      return new Date(Date.parse(simTime)).toISOString();
    }
    return this.clock ? this.clock.nowIso() : null;
  }

  setGoal(text, { projectId, branchId = 'main', sparseKeys = [], simTime, sourceEventId = null } = {}) {
    if (typeof text !== 'string' || text.trim().length === 0) {
      throw new ContractValidationError('goal text must be a non-empty string');
    }
    const pid = this._resolveProjectId(projectId);
    const bid = this._resolveBranchId(branchId);
    if (sourceEventId !== null && (typeof sourceEventId !== 'string' || sourceEventId.length === 0)) {
      throw new ContractValidationError('sourceEventId must be a non-empty string or null');
    }
    const keys = normalizeSparseKeys(sparseKeys);
    const stamp = this._resolveTime(simTime);
    const key = scopeKeyOf(pid, bid);
    const prev = this.goalsByScope.get(key) || null;

    const record = {
      text,
      sparseKeys: keys,
      project_id: pid,
      branch_id: bid,
      updatedSimTime: stamp,
      sourceEventId,
      version: prev ? prev.version + 1 : 1
    };
    if (prev && prev.text !== text) {
      this.history.push(deepCloneFrozen({
        project_id: pid,
        branch_id: bid,
        previousText: prev.text,
        nextText: text,
        previousVersion: prev.version,
        version: record.version,
        simTime: stamp,
        sourceEventId
      }));
    }
    const frozen = deepCloneFrozen(record);
    this.goalsByScope.set(key, frozen);
    this.activeScopeKey = key;
    return deepCloneFrozen(frozen);
  }

  getGoal({ projectId, branchId = 'main' } = {}) {
    const pid = this._resolveProjectId(projectId);
    const bid = this._resolveBranchId(branchId);
    const record = this.goalsByScope.get(scopeKeyOf(pid, bid));
    return record ? deepCloneFrozen(record) : null;
  }

  getActiveGoal() {
    if (this.activeScopeKey === null) return null;
    const record = this.goalsByScope.get(this.activeScopeKey);
    return record ? deepCloneFrozen(record) : null;
  }

  switchContext({ projectId, branchId = 'main' } = {}) {
    const pid = this._resolveProjectId(projectId);
    const bid = this._resolveBranchId(branchId);
    this.activeScopeKey = scopeKeyOf(pid, bid);
    return this.getActiveGoal();
  }

  listGoals() {
    return [...this.goalsByScope.keys()]
      .sort()
      .map((k) => deepCloneFrozen(this.goalsByScope.get(k)));
  }
}

export function createGoalTracker(options = {}) {
  return new GoalTracker(options);
}
