// Shared deterministic utilities for neuro scenario generators (PLAN 9.2, docs/05 §6).
// Anti-cheating rules enforced here:
//   - PRNG is seeded mulberry32; Math.random / Date.now / bare new Date are never used.
//   - Filler logs contain NO '=' sign, NO ':' key tags and NO English words used in
//     scenario factKeys or queries, so filler cannot create fake key=value facts or
//     artificially match lexical probes. Filler is pure bulk log volume to trigger
//     real truncation in Baseline-1a/1b and context budget pressure.

import { estimateTokens } from '../../src/workspace/compiler.js';
import { ContractValidationError } from '../../src/errors.js';

export const SCENARIO_SCHEMA = 'neuro-scenario/v1';
export const DEFAULT_BUDGET_TOKENS = 4096;
export const DEFAULT_NATIVE_WINDOW_TOKENS = 32768;
export const DEFAULT_START_ISO = '2026-01-01T00:00:00.000Z';
export const DEFAULT_DELTA_MS = 60000;

export function createSeededRng(seed) {
  if (!Number.isSafeInteger(seed)) throw new ContractValidationError('seed must be an integer');
  let state = seed >>> 0;
  if (state === 0) state = 0x6d2b79f5;

  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return Object.freeze({
    next,
    int(minInclusive, maxInclusive) {
      return minInclusive + Math.floor(next() * (maxInclusive - minInclusive + 1));
    },
    pick(arr) {
      if (!Array.isArray(arr) || arr.length === 0) throw new ContractValidationError('rng.pick requires a non-empty array');
      return arr[Math.floor(next() * arr.length)];
    },
    shuffle(arr) {
      const out = [...arr];
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        const tmp = out[i];
        out[i] = out[j];
        out[j] = tmp;
      }
      return out;
    }
  });
}

// Filler vocabulary deliberately avoids scenario words (mode, config, cache, param,
// timeout, sync, async, rule, slot, batch, single-letter+digit labels like c1/i1).
const FILLER_METHODS = Object.freeze(['post', 'get', 'put']);
const FILLER_STATUS = Object.freeze(['200', '200', '201', '202', '204']);

// Deterministic hex-ish trace pool (fixed small alphabet vocabulary -> bounded
// embedding hash token set so hash-vector RAG stays fast and pure local).
const TRACE_POOL = Object.freeze(Array.from({ length: 96 }, (_, i) => {
  const n = (Math.imul(i + 17, 2654435761) >>> 0).toString(16).padStart(8, '0');
  return `tr${n}`;
}));

export function makeFillerLine(rng, ordinal) {
  const svc = `svc${String(rng.int(10, 89))}`;
  const np = `nodepool${rng.int(1, 9)}`;
  const trace = TRACE_POOL[Math.floor(rng.next() * TRACE_POOL.length)];
  const method = FILLER_METHODS[Math.floor(rng.next() * FILLER_METHODS.length)];
  const status = FILLER_STATUS[Math.floor(rng.next() * FILLER_STATUS.length)];
  const rtt = rng.int(2, 96);
  const win = rng.pick([16384, 32768, 65536, 131072, 262144]);
  const bin = rng.int(512, 98211);
  const bout = rng.int(128, 49211);
  const qd = rng.int(0, 88);
  const wk = rng.int(1, 32);
  const rg = `rg${rng.int(1, 6)}`;
  const sh = `sg${rng.int(10, 39)}`;
  const ep = rng.int(1000, 9999);
  return `tick ${ordinal} ingress ${np} ${svc} trace ${trace} method ${method} status ${status} rtt_ms ${rtt} stream_win ${win} bytes_in ${bin} bytes_out ${bout} queue_depth ${qd} worker ${wk} region ${rg} shardgrp ${sh} epoch ${ep} conn ok`;
}

/**
 * Build `chunkCount` non-empty filler log text chunks whose total estimated token
 * count is >= targetTokens (overshoots slightly then partitions at line blocks).
 * Pure deterministic for a given rng stream and targetTokens.
 */
export function makeFillerChunks({ rng, targetTokens, chunkCount, overshootRatio = 0.04 }) {
  if (!Number.isSafeInteger(targetTokens) || targetTokens <= 0) {
    throw new ContractValidationError('targetTokens must be a positive integer');
  }
  if (!Number.isSafeInteger(chunkCount) || chunkCount <= 0) {
    throw new ContractValidationError('chunkCount must be a positive integer');
  }

  // Pre-build lines in blocks of 25 lines and measure each block once (avoids O(N^2)
  // repeated full-text estimateTokens calls during construction).
  const goal = Math.ceil(targetTokens * (1 + overshootRatio));
  const blocks = [];
  let blockTokenSum = 0;
  let lineOrdinal = 1;
  while (blockTokenSum < goal) {
    const lines = [];
    for (let k = 0; k < 25; k += 1) {
      lines.push(makeFillerLine(rng, lineOrdinal));
      lineOrdinal += 1;
    }
    const text = lines.join('\n');
    const tok = estimateTokens(text);
    blocks.push({ text, tok });
    blockTokenSum += tok;
  }
  if (blocks.length < chunkCount) {
    throw new ContractValidationError('not enough filler blocks to populate requested chunkCount');
  }

  // Equal-block-count contiguous partition: guaranteed non-empty because
  // blocks.length >= chunkCount, and near-uniform token mass since block sizes
  // are uniform (25 lines each).
  const baseCount = Math.floor(blocks.length / chunkCount);
  const remainder = blocks.length % chunkCount;
  const chunks = [];
  let cursor = 0;
  for (let g = 0; g < chunkCount; g += 1) {
    const take = baseCount + (g < remainder ? 1 : 0);
    const slice = blocks.slice(cursor, cursor + take);
    cursor += take;
    chunks.push(slice.map((b) => b.text).join('\n'));
  }
  return chunks;
}

export function toolRawTextOf(envEvent) {
  const cmd = envEvent.command || 'tool';
  const ec = envEvent.exit_code !== undefined ? envEvent.exit_code : 0;
  const stdout = typeof envEvent.stdout === 'string' ? envEvent.stdout : '';
  const stderr = typeof envEvent.stderr === 'string' ? envEvent.stderr : '';
  const parts = [`[tool_feedback command=${cmd} exit_code=${ec}]`];
  if (stdout) parts.push(`stdout: ${stdout}`);
  if (stderr) parts.push(`stderr: ${stderr}`);
  return parts.join('\n');
}

export function isToolStepLike(step) {
  const e = step && step.env_event;
  return Boolean(e && (e.type === 'tool_result' || e.type === 'tool_feedback' || e.force_tool_result === true));
}

/**
 * Exact mirror of scenario-runner.js corpus token accounting (same estimateTokens
 * function over every user_input and raw tool feedback text).
 */
export function computeScenarioIngestedCorpusTokens(scenario) {
  let total = 0;
  for (const s of scenario.steps || []) {
    if (typeof s.user_input === 'string' && s.user_input.length > 0) total += estimateTokens(s.user_input);
    if (isToolStepLike(s)) total += estimateTokens(toolRawTextOf(s.env_event));
  }
  return total;
}

export function computeScenarioFillerToolTokens(scenario) {
  let total = 0;
  for (const s of scenario.steps || []) {
    if (isToolStepLike(s)) total += estimateTokens(toolRawTextOf(s.env_event));
  }
  return total;
}

export function computeFillerToBudgetRatio(scenario) {
  const b = scenario.budgetTokens || DEFAULT_BUDGET_TOKENS;
  return computeScenarioIngestedCorpusTokens(scenario) / b;
}

/**
 * Standardized single-assignment fact statement. Formatting guarantees:
 * - Exactly ONE key=value assignment for factKey (value terminated by space before '。').
 * - `label:<Label>` is read by findSparseEntityLabels (mock references) without
 *   creating an extra '=' assignment.
 * - `topic:<topicKey>` is extracted by extractSparseKeysFromText for sparse recall.
 */
export function formatFactStatement({ label, factKey, value, topicKey, projectId, leadIn = '设定记录：', tail = '' }) {
  const tk = topicKey || factKey;
  const lblPart = label ? `label:${label} ` : '';
  return `${leadIn}${lblPart}topic:${tk} （环境 ${projectId}） ${factKey} = ${value} 。${tail}`.trim();
}

/**
 * Assign consecutive 1-based step numbers (runner contract: step === index + 1).
 */
export function finalizeSteps(rawSteps) {
  return rawSteps.map((s, idx) => ({ ...s, step: idx + 1 }));
}

export function makeProbeStep({ contextEnv, simTimeDeltaMs, subset, probeId, query, expect, groundTruth, recallOptions, securityKind }) {
  return {
    ...(contextEnv ? { context_env: contextEnv } : {}),
    sim_time_delta_ms: simTimeDeltaMs === undefined ? DEFAULT_DELTA_MS : simTimeDeltaMs,
    eval_probe: {
      probe_id: probeId,
      ...(subset ? { subset } : {}),
      ...(securityKind ? { security_kind: securityKind } : {}),
      query,
      expect,
      ...(groundTruth ? { ground_truth: groundTruth } : {}),
      ...(recallOptions ? { recall_options: recallOptions } : {})
    }
  };
}

/**
 * Minimum filler tokens ensuring BOTH >= 10 * B (hard requirement) AND > native
 * 32K window of Baseline-1a (so 1a genuinely truncates, R-02 / docs/05 item 3).
 */
export function defaultMainFillerTarget(budgetTokens) {
  return Math.max(Math.ceil(11.5 * budgetTokens), 48000);
}
