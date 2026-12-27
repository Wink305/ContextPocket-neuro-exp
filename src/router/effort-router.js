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

export const AUTO_RULE_SETS = Object.freeze(['v1', 'v2']);
export const DEFAULT_AUTO_RULE_SET = 'v2';
// Must stay strictly below LATENT_GAIN_THRESHOLD (0.3 in derived-store) so that
// tentative observations of kind 'episode' enter the derived store as latent.
export const TENTATIVE_OBSERVATION_GAIN = 0.2;

// v1 legacy auto rules, retained for ablation/fallback only (autoRuleSet: 'v1').
const REFLEX_ACK_V1 = /^(好的|好|收到|确认|明白|继续|谢谢|确认执行|没问题|ok|okay|yes|y|no|n)[\s!。！.,，?？~～]*$/i;

// v2 auto rules: pure acknowledgement only. Imperative continuations such as
// "继续"/"确认"/"确认执行" are routine task continuations, not reflex acks.
const REFLEX_ACK_V2 = /^(好的|好|收到|明白|谢谢|ok|okay|yes|y|no|n)[\s!。！.,，?？~～]*$/i;
const DEEP_FOCUS_PATTERN = /架构设计|技术选型|方案权衡|深入分析|根因|多步推理|设计决策|重构方案|故障复盘|trade-?off|root cause|architecture|design decision|refactor plan/i;
// v2 semantic deep-focus cues, applied to user_instruction text only: deliberation /
// trade-off, review decisions, premise establishment and authoritative revisions.
const USER_DEEP_CUES_V2 = /掂量|权衡|代价.{0,6}收益|收益.{0,6}代价|方案评审|评审(记录|结论|没通过|未通过)|前提(确立|成立|定稿|生效)|以此为准|取代|作废/;
// v2 tentative observation cues, applied to non-redline user_instruction text only:
// explicit uncertainty / low-salience markers reduce encoding gain below the latent threshold.
const TENTATIVE_OBSERVATION_CUES_V2 = /未确认|尚未确认|暂未|暂存|暂不|仅观测|仅留作|仅作背景|低优先级|草稿|待核实|待确认|疑似|不确定|未经确认|背景观察|观察记录/;

const MODE_DEFAULT_GAIN = Object.freeze({
  M0_REFLEX: 0.25,
  M1_ROUTINE: 0.5,
  M2_DEEP_FOCUS: 0.8
});

function autoClassifyV1({ text, signalSource, indicatesFailure }) {
  // Rule 1: narrow reflex pattern (ultra-short acknowledgements only) to avoid
  // high-cost false positives into M0_REFLEX.
  if (text.length <= 16 && REFLEX_ACK_V1.test(text.trim())) {
    return { cognitive_mode: 'M0_REFLEX', rationale: ['reflex_short_ack'] };
  }
  // Rule 2: explicit deep-focus keywords, or structured runtime failure signal.
  if (DEEP_FOCUS_PATTERN.test(text) || (signalSource === 'tool_exit_code' && indicatesFailure === true)) {
    return { cognitive_mode: 'M2_DEEP_FOCUS', rationale: ['deep_focus_signal'] };
  }
  // Rule 3: routine default.
  return { cognitive_mode: 'M1_ROUTINE', rationale: ['routine_default'] };
}

function autoClassifyV2({ text, kind, signalSource, indicatesFailure }) {
  const userFacing = signalSource === null || signalSource === undefined || signalSource === 'user_instruction';
  // Rule 1: pure acknowledgements only (excludes imperative continuations).
  if (text.length <= 16 && REFLEX_ACK_V2.test(text.trim())) {
    return { cognitive_mode: 'M0_REFLEX', rationale: ['reflex_short_ack'] };
  }
  // Rule 2: explicit deep-focus keywords (any source), user-facing semantic
  // deliberation/revision cues, or structured runtime failure signal.
  if (
    DEEP_FOCUS_PATTERN.test(text)
    || (userFacing && USER_DEEP_CUES_V2.test(text))
    || (signalSource === 'tool_exit_code' && indicatesFailure === true)
  ) {
    return { cognitive_mode: 'M2_DEEP_FOCUS', rationale: ['deep_focus_signal'] };
  }
  // Rule 3: tentative/low-salience observations stay routine but are encoded below
  // the latent threshold so they are not asserted as active facts before confirmation.
  if (userFacing && kind !== 'redline' && TENTATIVE_OBSERVATION_CUES_V2.test(text)) {
    return {
      cognitive_mode: 'M1_ROUTINE',
      rationale: ['tentative_observation_low_gain'],
      encoding_gain: TENTATIVE_OBSERVATION_GAIN
    };
  }
  // Rule 4: routine default.
  return { cognitive_mode: 'M1_ROUTINE', rationale: ['routine_default'] };
}

function autoClassify({ text, kind, signalSource, indicatesFailure, ruleSet }) {
  if (ruleSet === 'v1') return autoClassifyV1({ text, signalSource, indicatesFailure });
  return autoClassifyV2({ text, kind, signalSource, indicatesFailure });
}

/**
 * EffortRouter supports 'oracle' (explicit label passthrough) and 'auto'
 * (explicit deterministic keyword/signal rules; rule set v2 by default, legacy v1
 * selectable for ablation). Crucially, 'auto' NEVER reads oracle_cognitive_mode or
 * input cognitive_mode labels or caller encoding_gain, so oracle vs auto
 * comparisons do not leak ground-truth labels. budgetTokens from the caller's
 * base profile is never increased (fair budget ceiling R-01).
 */
export class EffortRouter {
  constructor({ routerMode = 'auto', autoRuleSet = DEFAULT_AUTO_RULE_SET } = {}) {
    if (!ROUTER_MODES.includes(routerMode)) {
      throw new ContractValidationError(`routerMode must be one of ${ROUTER_MODES.join(', ')}`);
    }
    if (!AUTO_RULE_SETS.includes(autoRuleSet)) {
      throw new ContractValidationError(`autoRuleSet must be one of ${AUTO_RULE_SETS.join(', ')}`);
    }
    this.routerMode = routerMode;
    this.autoRuleSet = autoRuleSet;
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
    let autoResult = null;

    if (this.routerMode === 'oracle') {
      const label = input.cognitive_mode !== undefined ? input.cognitive_mode : input.oracle_cognitive_mode;
      if (!COGNITIVE_MODES.includes(label)) {
        throw new ContractValidationError('oracle routerMode requires a valid cognitive_mode or oracle_cognitive_mode label');
      }
      cognitive_mode = label;
      rationale = ['oracle_label_passthrough'];
    } else {
      const text = typeof input.text === 'string' ? input.text : (typeof input.query === 'string' ? input.query : '');
      autoResult = autoClassify({
        text,
        kind: input.kind,
        signalSource: input.signal_source || null,
        indicatesFailure: input.indicatesFailure === true,
        ruleSet: this.autoRuleSet
      });
      cognitive_mode = autoResult.cognitive_mode;
      rationale = autoResult.rationale;
    }

    let encoding_gain = MODE_DEFAULT_GAIN[cognitive_mode];
    // Auto mode may lower the gain from text-visible cues only (never from caller
    // labels/gains); oracle mode accepts an explicit encoding_gain override.
    if (this.routerMode === 'auto' && autoResult && autoResult.encoding_gain !== undefined) {
      encoding_gain = autoResult.encoding_gain;
    }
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
      autoRuleSet: this.routerMode === 'auto' ? this.autoRuleSet : null,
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
