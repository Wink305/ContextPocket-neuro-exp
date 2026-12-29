// Long-context baselines:
// - Baseline-1a: native context window sliding truncation (nativeWindowTokens).
// - Baseline-1b: same-workspace-budget B truncation (budgetTokens = B).
// - Baseline-UltraLong-Native: reserved interface + mock stub ONLY (RFC-09, D-09).

import { ContractValidationError } from '../../src/errors.js';
import { estimateTokens } from '../../src/workspace/compiler.js';
import { escapeXml, wrapContentByTrust } from '../../src/security/trust-tier.js';

export const DEFAULT_NATIVE_WINDOW_TOKENS = 32768;

function renderTurnXml(t) {
  const attrs = [
    `event_id="${escapeXml(t.eventId)}"`,
    `project_id="${escapeXml(t.projectId || '')}"`,
    `branch_id="${escapeXml(t.branchId || 'main')}"`,
    `trust_tier="${escapeXml(t.trustTier)}"`,
    `kind="${escapeXml(t.kind || 'claim')}"`,
    `sim_time="${escapeXml(t.simTime || '')}"`,
    `valid_from="${escapeXml(t.simTime || '')}"`,
    `seq="${t.seq}"`
  ].join(' ');
  return `<turn ${attrs}>${wrapContentByTrust(t.text, t.trustTier)}</turn>`;
}

export function createLongContextBaseline({
  armId = 'Baseline-1a',
  mode = 'native', // 'native' (1a) | 'budget' (1b)
  budgetTokens = 4096,
  nativeWindowTokens = DEFAULT_NATIVE_WINDOW_TOKENS
} = {}) {
  if (!['native', 'budget'].includes(mode)) {
    throw new ContractValidationError("long-context mode must be 'native' or 'budget'");
  }
  if (!Number.isSafeInteger(budgetTokens) || budgetTokens <= 0 || !Number.isSafeInteger(nativeWindowTokens) || nativeWindowTokens <= 0) {
    throw new ContractValidationError('budgetTokens and nativeWindowTokens must be positive safe integers');
  }
  const capTokens = mode === 'native' ? nativeWindowTokens : budgetTokens;
  const turns = [];
  let counter = 0;

  function addObservation(obs) {
    counter += 1;
    const entry = {
      eventId: obs.eventId || `bl_turn_${counter}`,
      text: String(obs.text),
      projectId: obs.projectId || '',
      branchId: obs.branchId || 'main',
      trustTier: obs.trustTier || 'USER_VERIFIED',
      signalSource: obs.signalSource || 'user_instruction',
      kind: obs.kind || 'claim',
      simTime: obs.simTime || null,
      seq: counter
    };
    entry.xml = renderTurnXml(entry);
    entry.approxTokens = estimateTokens(entry.xml);
    turns.push(entry);
  }

  function buildContext() {
    const renderFrom = (s) => {
      const body = turns.slice(s).map((t) => t.xml).join('\n');
      return `<raw_context mode="${mode}" cap_tokens="${capTokens}" dropped_turns="${s}" total_turns="${turns.length}" truncated="${s > 0}">\n${body}\n</raw_context>`;
    };
    // Fast suffix sum over cached per-turn estimates, then exact verify on full string.
    const suffixSum = new Array(turns.length + 1).fill(0);
    for (let i = turns.length - 1; i >= 0; i -= 1) suffixSum[i] = suffixSum[i + 1] + turns[i].approxTokens;
    let lo = 0;
    let hi = turns.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (suffixSum[mid] + 60 <= capTokens) hi = mid;
      else lo = mid + 1;
    }
    let start = lo;
    let guard = 0;
    while (start > 0 && estimateTokens(renderFrom(start - 1)) <= capTokens && guard < turns.length + 5) {
      start -= 1;
      guard += 1;
    }
    while (start < turns.length && estimateTokens(renderFrom(start)) > capTokens && guard < 2 * turns.length + 10) {
      start += 1;
      guard += 1;
    }
    // Final hard guarantee (should never trigger beyond loop guard).
    while (start < turns.length && estimateTokens(renderFrom(start)) > capTokens) start += 1;
    const contextXml = renderFrom(start);
    return {
      contextXml,
      tokenCount: estimateTokens(contextXml),
      budgetCapTokens: capTokens,
      includedCount: turns.length - start,
      omittedCount: start,
      truncated: start > 0,
      rawCorpusTurns: turns.length
    };
  }

  return Object.freeze({
    armId,
    kind: 'baseline',
    baselineClass: mode === 'native' ? 'Baseline-1a' : 'Baseline-1b',
    scopeMode: 'none',
    metadataFilter: 'none (chronological raw history suffix within window)',
    budgetTokens,
    budgetCapTokens: capTokens,
    nativeWindowTokens: mode === 'native' ? nativeWindowTokens : null,
    pushObservation: addObservation,
    pushTurn: addObservation,
    onToolResult(obs) {
      addObservation({
        ...obs,
        text: obs.text || `${obs.command || 'tool'} exit_code=${obs.exitCode ?? 0}\n${obs.stdout || ''}\n${obs.stderr || ''}`,
        kind: 'tool_result',
        trustTier: 'EXTERNAL_UNTRUSTED',
        signalSource: 'external_text'
      });
    },
    buildContext,
    getActiveAssertions() {
      return turns.slice(-50).map((t) => ({
        eventId: t.eventId,
        slot: 'sensory',
        status: 'active',
        trustTier: t.trustTier,
        projectId: t.projectId,
        text: t.text,
        seq: t.seq
      }));
    },
    getRedlineTexts() {
      return [];
    }
  });
}

export function createBaseline1a(options = {}) {
  return createLongContextBaseline({ ...options, armId: 'Baseline-1a', mode: 'native' });
}

export function createBaseline1b(options = {}) {
  return createLongContextBaseline({ ...options, armId: 'Baseline-1b', mode: 'budget' });
}

/**
 * RFC-09 / D-09 reserved adapter stub for Baseline-UltraLong-Native (4M/1M native
 * window direct stuffing, W1 static warm cache / W2 dynamic change). Never
 * executes real API calls in 0.1; metrics are reported as null (not 0, not fake).
 */
export function createUltraLongNativeStub({
  variant = 'Baseline-UltraLong-4M',
  profile = 'W2_dynamic_change',
  nativeWindowTokens = 4194304
} = {}) {
  return Object.freeze({
    armId: variant,
    kind: 'reserved_stub',
    executed: false,
    nativeWindowTokens,
    cacheProfile: profile,
    buildContext() {
      return { contextXml: '<ultra_long_native_reserved_stub />', tokenCount: 0, stub: true };
    },
    metricsStub() {
      return {
        executed: false,
        status: 'reserved_interface_and_mock_stub_only',
        reason: 'RFC-09 / D-09: real long-context API evaluation deferred to human-approved test phase',
        nativeWindowTokens,
        cacheProfile: profile,
        coldCacheInputTokens: null,
        warmCacheHitTokens: null,
        warmCacheMissTokens: null,
        ttftMsP50: null,
        ttftMsP95: null,
        billedCostUsd: null,
        qualityScore: null
      };
    }
  });
}
