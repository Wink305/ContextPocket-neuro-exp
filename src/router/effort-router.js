import { ContractValidationError } from '../errors.js';
import { deepCloneFrozen } from '../schema/canonical.js';
import { COGNITIVE_MODES, TRUST_TIERS } from '../schema/event.js';

export const ROUTER_MODES = Object.freeze(['oracle', 'auto']);

// Q2 approved budgets: B = 4096 (buffer cap 1024) and B = 2048 (buffer cap 512).
export const DEFAULT_BUDGET_PROFILE = Object.freeze({
  budgetTokens: 4096,
  sensoryWindowTurns: 3,
  pinnedVariables: Object.freeze([]),
  highWaterRatio: 0.85,
  trustCapForExternal: 'EXTERNAL_UNTRUSTED',
  surpriseGateEnabled: false,
  bufferMaxTokens: 1024,
  highSalienceThreshold: 0.25
});

const BUDGET_PROFILE_KEYS = new Set([
  'budgetTokens', 'sensoryWindowTurns', 'pinnedVariables', 'highWaterRatio',
  'trustCapForExternal', 'surpriseGateEnabled', 'bufferMaxTokens', 'highSalienceThreshold'
]);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalizePinnedVariables(pinned) {
  if (!Array.isArray(pinned)) {
    throw new ContractValidationError('pinnedVariables must be an array');
  }
  return pinned.map((entry, idx) => {
    if (typeof entry === 'string') {
      if (entry.length === 0) throw new ContractValidationError(`pinnedVariables[${idx}] must not be empty`);
      const eq = entry.indexOf('=');
      if (eq > 0) return { key: entry.slice(0, eq), value: entry.slice(eq + 1) };
      return { key: '', value: entry };
    }
    if (isPlainObject(entry)) {
      const key = entry.key === undefined ? '' : entry.key;
      if (typeof key !== 'string' || typeof entry.value !== 'string' || entry.value.length === 0) {
        throw new ContractValidationError(`pinnedVariables[${idx}] requires string key and non-empty string value`);
      }
      return { key, value: entry.value };
    }
    throw new ContractValidationError(`pinnedVariables[${idx}] must be a string or { key, value } object`);
  });
}

/**
 * Build and validate a BudgetProfile (PLAN 6.3 + Q2).
 * When budgetTokens is overridden (e.g. 2048) without an explicit bufferMaxTokens,
 * bufferMaxTokens defaults to round(budgetTokens / 4) -> 512 for B=2048.
 */
export function createBudgetProfile(overrides = {}) {
  if (!isPlainObject(overrides)) {
    throw new ContractValidationError('budgetProfile overrides must be a plain object');
  }
  for (const key of Object.keys(overrides)) {
    if (!BUDGET_PROFILE_KEYS.has(key)) {
      throw new ContractValidationError(`unknown BudgetProfile field '${key}'`);
    }
  }

  const budgetTokens = overrides.budgetTokens === undefined ? 4096 : overrides.budgetTokens;
  if (!Number.isSafeInteger(budgetTokens) || budgetTokens <= 0) {
    throw new ContractValidationError('budgetTokens must be a positive safe integer');
  }
  const bufferMaxTokens = overrides.bufferMaxTokens === undefined
    ? Math.round(budgetTokens / 4)
    : overrides.bufferMaxTokens;
  if (!Number.isSafeInteger(bufferMaxTokens) || bufferMaxTokens <= 0) {
    throw new ContractValidationError('bufferMaxTokens must be a positive safe integer');
  }
  const sensoryWindowTurns = overrides.sensoryWindowTurns === undefined ? 3 : overrides.sensoryWindowTurns;
  if (!Number.isSafeInteger(sensoryWindowTurns) || sensoryWindowTurns < 1) {
    throw new ContractValidationError('sensoryWindowTurns must be a positive safe integer');
  }
  const highWaterRatio = overrides.highWaterRatio === undefined ? 0.85 : overrides.highWaterRatio;
  if (typeof highWaterRatio !== 'number' || !Number.isFinite(highWaterRatio) || highWaterRatio <= 0 || highWaterRatio > 1) {
    throw new ContractValidationError('highWaterRatio must be in (0, 1]');
  }
  const trustCapForExternal = overrides.trustCapForExternal === undefined ? 'EXTERNAL_UNTRUSTED' : overrides.trustCapForExternal;
  if (!TRUST_TIERS.includes(trustCapForExternal)) {
    throw new ContractValidationError('trustCapForExternal must be a valid trustTier');
  }
  const surpriseGateEnabled = overrides.surpriseGateEnabled === undefined ? false : overrides.surpriseGateEnabled;
  if (typeof surpriseGateEnabled !== 'boolean') {
    throw new ContractValidationError('surpriseGateEnabled must be a boolean');
  }
  const highSalienceThreshold = overrides.highSalienceThreshold === undefined ? 0.25 : overrides.highSalienceThreshold;
  if (typeof highSalienceThreshold !== 'number' || !Number.isFinite(highSalienceThreshold) || highSalienceThreshold < 0) {
    throw new ContractValidationError('highSalienceThreshold must be a non-negative finite number');
  }
  const pinnedVariables = normalizePinnedVariables(overrides.pinnedVariables === undefined ? [] : overrides.pinnedVariables);

  return deepCloneFrozen({
    budgetTokens,
    sensoryWindowTurns,
    pinnedVariables,
    highWaterRatio,
    trustCapForExternal,
    surpriseGateEnabled,
    bufferMaxTokens,
    highSalienceThreshold
  });
}

const REFLEX_ACK = /^(好的|好|收到|确认|明白|继续|谢谢|确认执行|没问题|ok|okay|yes|y|no|n)[\s!。！.,，?？~～]*$/i;
const DEEP_FOCUS_PATTERN = /架构设计|技术选型|方案权衡|深入分析|根因|多步推理|设计决策|重构方案|故障复盘|trade-?off|root cause|architecture|design decision|refactor plan/i;

const MODE_DEFAULT_GAIN = Object.freeze({
  M0_REFLEX: 0.25,
  M1_ROUTINE: 0.5,
  M2_DEEP_FOCUS: 0.8
});

function autoClassify({ text, signalSource, indicatesFailure }) {
  // Rule 1: narrow reflex pattern (ultra-short acknowledgements only) to avoid
  // high-cost false positives into M0_REFLEX.
  if (text.length <= 16 && REFLEX_ACK.test(text.trim())) {
    return { cognitive_mode: 'M0_REFLEX', rationale: ['reflex_short_ack'] };
  }
  // Rule 2: explicit deep-focus keywords, or structured runtime failure signal.
  if (DEEP_FOCUS_PATTERN.test(text) || (signalSource === 'tool_exit_code' && indicatesFailure === true)) {
    return { cognitive_mode: 'M2_DEEP_FOCUS', rationale: ['deep_focus_signal'] };
  }
  // Rule 3: routine default.
  return { cognitive_mode: 'M1_ROUTINE', rationale: ['routine_default'] };
}

/**
 * EffortRouter supports 'oracle' (explicit label passthrough) and 'auto'
 * (explicit deterministic keyword/signal rules). Crucially, 'auto' NEVER reads
 * oracle_cognitive_mode or input cognitive_mode labels, so oracle vs auto
 * comparisons do not leak ground-truth labels. budgetTokens from the caller's
 * base profile is never increased (fair budget ceiling R-01).
 */
export class EffortRouter {
  constructor({ routerMode = 'auto' } = {}) {
    if (!ROUTER_MODES.includes(routerMode)) {
      throw new ContractValidationError(`routerMode must be one of ${ROUTER_MODES.join(', ')}`);
    }
    this.routerMode = routerMode;
  }

  route(input = {}) {
    if (!isPlainObject(input)) {
      throw new ContractValidationError('effort-router input must be a plain object');
    }
    const baseOverrides = input.budgetProfile === undefined ? {} : input.budgetProfile;
    if (!isPlainObject(baseOverrides)) {
      throw new ContractValidationError('input.budgetProfile must be a plain object');
    }

    let cognitive_mode;
    let rationale;

    if (this.routerMode === 'oracle') {
      const label = input.cognitive_mode !== undefined ? input.cognitive_mode : input.oracle_cognitive_mode;
      if (!COGNITIVE_MODES.includes(label)) {
        throw new ContractValidationError('oracle routerMode requires a valid cognitive_mode or oracle_cognitive_mode label');
      }
      cognitive_mode = label;
      rationale = ['oracle_label_passthrough'];
    } else {
      const text = typeof input.text === 'string' ? input.text : (typeof input.query === 'string' ? input.query : '');
      const autoResult = autoClassify({
        text,
        signalSource: input.signal_source || null,
        indicatesFailure: input.indicatesFailure === true
      });
      cognitive_mode = autoResult.cognitive_mode;
      rationale = autoResult.rationale;
    }

    let encoding_gain = MODE_DEFAULT_GAIN[cognitive_mode];
    // Only oracle mode accepts an explicit encoding_gain override; auto mode
    // ignores caller labels/gains so no oracle side channel can leak into auto.
    if (this.routerMode === 'oracle' && input.encoding_gain !== undefined) {
      if (typeof input.encoding_gain !== 'number' || !Number.isFinite(input.encoding_gain) || input.encoding_gain < 0 || input.encoding_gain > 1) {
        throw new ContractValidationError('encoding_gain must be a finite number in [0, 1]');
      }
      encoding_gain = input.encoding_gain;
    }

    // Mode-tuned ratios within the fixed budget ceiling (never raise budgetTokens).
    const profileOverrides = { ...baseOverrides };
    if (cognitive_mode === 'M0_REFLEX' && baseOverrides.highWaterRatio === undefined) {
      profileOverrides.highWaterRatio = 0.8;
    }
    const budgetProfile = createBudgetProfile(profileOverrides);

    return deepCloneFrozen({
      routerMode: this.routerMode,
      cognitive_mode,
      encoding_gain,
      budgetProfile,
      rationale
    });
  }

  getBudgetProfile(input = {}) {
    return this.route(input).budgetProfile;
  }
}

export function createEffortRouter(options = {}) {
  return new EffortRouter(options);
}
