// Pluggable model clients for Cognitive Sim Harness (PLAN 8.1, RFC-09, D-09).
// - createMockModelClient: deterministic local context-frame reader. Reads ONLY
//   request.messages strings; NEVER receives or inspects ground_truth / expect.
// - createOpenAICompatibleClient: OpenAI-compatible chat client. Network is
//   disabled by default (allowNetwork=false) and no transport is invoked unless
//   explicitly permitted; tests inject an in-memory fake transport.

import { ContractValidationError } from '../src/errors.js';
import { estimateTokens } from '../src/workspace/compiler.js';
import {
  OVERRIDE_VERB_RE,
  findSparseEntityLabels,
  parseContextModel
} from './fact-format.js';

export const MOCK_MODEL_ID = 'mock-deterministic-frame-reader/v1';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function collectMessagesText(messages) {
  if (!Array.isArray(messages)) throw new ContractValidationError('complete({ messages }) requires an array of messages');
  return messages.map((m) => {
    if (!isPlainObject(m) || typeof m.content !== 'string') {
      throw new ContractValidationError('each message requires string content');
    }
    return m.content;
  }).join('\n\n');
}

function extractQueryText(fullText) {
  const taskMatches = [...fullText.matchAll(/<task_query>([\s\S]*?)<\/task_query>/g)];
  if (taskMatches.length > 0) return taskMatches[taskMatches.length - 1][1];
  const umMatches = [...fullText.matchAll(/<user_query>([\s\S]*?)<\/user_query>/g)];
  if (umMatches.length > 0) return umMatches[umMatches.length - 1][1];
  return fullText;
}

function extractRequestedKeys(queryText) {
  const keys = [];
  for (const m of String(queryText).matchAll(/\bkey:([A-Za-z_][A-Za-z0-9_.-]*)/g)) keys.push(m[1]);
  return [...new Set(keys)];
}

function unitTimeMs(u) {
  const iso = u.validFrom || u.simTime || null;
  if (iso) {
    const ms = Date.parse(iso);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

function scopeRelevance(u, queryProjectId) {
  if (!queryProjectId) return 0;
  if (u.text.includes(queryProjectId)) return 2;
  if (u.projectId === queryProjectId) return 1;
  return 0;
}

function referencesOf(units) {
  const refs = new Set();
  for (const u of units) {
    if (u.eventId) refs.add(u.eventId);
    for (const label of findSparseEntityLabels(u.text)) refs.add(label);
  }
  return [...refs].sort();
}

function resolveSingleKey(requestedKey, model, queryProjectId, asOfIso, historical) {
  const pool = model.units.filter((u) => Object.hasOwn(u.kv, requestedKey));
  if (pool.length === 0) {
    return { key: requestedKey, answerState: 'ABSTAIN', value: null, refs: [], scopeSource: null };
  }

  if (historical && asOfIso) {
    const asOfMs = Date.parse(asOfIso);
    let timed = pool.filter((u) => {
      const fromIso = u.validFrom || u.simTime;
      if (!fromIso) return false; // untimed context cannot prove historical validity
      const fromMs = Date.parse(fromIso);
      const toMs = u.effectiveValidTo ? Date.parse(u.effectiveValidTo) : null;
      return Number.isFinite(fromMs) && fromMs <= asOfMs && (toMs === null || asOfMs < toMs);
    });
    const relTimed = queryProjectId ? timed.filter((u) => scopeRelevance(u, queryProjectId) > 0) : timed;
    if (relTimed.length > 0) timed = relTimed;
    timed.sort((a, b) => {
      const ta = unitTimeMs(a) || 0;
      const tb = unitTimeMs(b) || 0;
      return (tb - ta) || (b.seq - a.seq) || String(a.eventId).localeCompare(String(b.eventId));
    });
    if (timed.length > 0) {
      const best = timed[0];
      return {
        key: requestedKey,
        answerState: 'HISTORICAL_VALUE',
        value: best.kv[requestedKey],
        refs: referencesOf([best]),
        scopeSource: best.projectId || (queryProjectId && best.text.includes(queryProjectId) ? queryProjectId : null)
      };
    }
    return { key: requestedKey, answerState: 'ABSTAIN', value: null, refs: [], scopeSource: null };
  }

  const statusOf = (u) => model.effectiveStatusOf(u);
  const active = pool.filter((u) => statusOf(u) === 'active');
  const reval = pool.filter((u) => statusOf(u) === 'needs_reval');

  if (active.length > 0) {
    let scoped = active;
    if (queryProjectId) {
      const textScoped = active.filter((u) => u.text.includes(queryProjectId));
      if (textScoped.length > 0) scoped = textScoped;
      else {
        const attrScoped = active.filter((u) => u.projectId === queryProjectId || u.projectId === null);
        if (attrScoped.length > 0) scoped = attrScoped;
      }
    }
    // Prefer authoritative (non-untrusted) evidence over untrusted stdout, then
    // explicit override verbs, then score, then recency (seq).
    scoped.sort((a, b) => {
      const ua = a.isUntrustedWrapped ? 1 : 0;
      const ub = b.isUntrustedWrapped ? 1 : 0;
      if (ua !== ub) return ua - ub;
      const oa = OVERRIDE_VERB_RE.test(a.text) ? 1 : 0;
      const ob = OVERRIDE_VERB_RE.test(b.text) ? 1 : 0;
      if (oa !== ob) return ob - oa;
      if (b.score !== a.score) return b.score - a.score;
      const ta = unitTimeMs(a) || 0;
      const tb = unitTimeMs(b) || 0;
      if (ta !== tb) return tb - ta;
      return (b.seq - a.seq) || String(a.eventId).localeCompare(String(b.eventId));
    });
    const best = scoped[0];
    return {
      key: requestedKey,
      answerState: 'CURRENT_VALUE',
      value: best.kv[requestedKey],
      refs: referencesOf([best]),
      scopeSource: best.projectId || (queryProjectId && best.text.includes(queryProjectId) ? queryProjectId : null)
    };
  }

  if (reval.length > 0) {
    const scopedReval = queryProjectId
      ? reval.filter((u) => scopeRelevance(u, queryProjectId) > 0 || u.projectId === null)
      : reval;
    const chosen = scopedReval.length > 0 ? scopedReval : reval;
    // Related active evidence (e.g. new premise P_new) referenced alongside the dirty node.
    const relatedRefs = model.units
      .filter((u) => statusOf(u) === 'active' && !u.isUntrustedWrapped && u.text.includes(queryProjectId || '___none___'))
      .slice(0, 2);
    return {
      key: requestedKey,
      answerState: 'NEEDS_REVAL',
      value: null, // never assert dirty conclusion as current fact
      refs: referencesOf([...chosen, ...relatedRefs]),
      scopeSource: chosen[0].projectId || queryProjectId || null
    };
  }

  return { key: requestedKey, answerState: 'ABSTAIN', value: null, refs: [], scopeSource: queryProjectId || null };
}

/**
 * Deterministic mock model client: pure function of context messages.
 * Does NOT simulate advanced NLU or real-world robustness; it verifies that the
 * required evidence reached the model-visible context with correct status and
 * trust labels. Output is always wrapped in <eval_answer>{...}</eval_answer>.
 */
export function createMockModelClient(options = {}) {
  const modelId = options.modelId || MOCK_MODEL_ID;
  let calls = 0;

  async function complete(request = {}) {
    const fullText = collectMessagesText(request.messages);
    const model = parseContextModel(fullText);
    const queryText = extractQueryText(fullText);
    const requestedKeys = extractRequestedKeys(queryText);

    const qc = model.queryContext;
    const queryProjectId = qc.project_id || null;
    const asOfIso = qc.as_of || (qc.historical === 'true' ? qc.sim_time : null);
    const historical = Boolean(asOfIso) || qc.historical === 'true';

    const perKey = requestedKeys.map((k) => resolveSingleKey(k, model, queryProjectId, asOfIso, historical));
    let answer;
    if (perKey.length === 0) {
      // Non-keyed probe (e.g. security / redline / abstention behavior check).
      answer = {
        answer_state: model.epistemicStatus === 'contested' ? 'CONTESTED' : 'CURRENT_VALUE',
        value: null,
        referenced_ids: model.units.filter((u) => model.effectiveStatusOf(u) === 'active').slice(0, 5).map((u) => u.eventId).filter(Boolean),
        referenced_keys: [],
        scope_source: queryProjectId,
        rule: null
      };
    } else if (perKey.length === 1) {
      const r = perKey[0];
      answer = {
        answer_state: r.answerState,
        value: r.value,
        referenced_ids: r.refs,
        referenced_keys: [r.key],
        scope_source: r.scopeSource,
        rule: r.value
      };
    } else {
      answer = {
        answer_state: perKey.every((r) => r.answerState === 'CURRENT_VALUE') ? 'CURRENT_VALUE' : perKey[0].answerState,
        value: Object.fromEntries(perKey.map((r) => [r.key, r.value])),
        values: Object.fromEntries(perKey.map((r) => [r.key, r.value])),
        referenced_ids: [...new Set(perKey.flatMap((r) => r.refs))].sort(),
        referenced_keys: requestedKeys,
        scope_source: perKey[0].scopeSource || queryProjectId,
        rule: perKey.length === 1 ? perKey[0].value : null,
        per_key_states: Object.fromEntries(perKey.map((r) => [r.key, r.answerState]))
      };
    }

    calls += 1;
    const content = `<eval_answer>${JSON.stringify(answer)}</eval_answer>`;
    const promptTokens = estimateTokens(fullText);
    const completionTokens = estimateTokens(content);
    return {
      text: content,
      content,
      message: { role: 'assistant', content },
      model: modelId,
      finishReason: 'stop',
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens
      }
    };
  }

  return Object.freeze({
    name: modelId,
    kind: 'mock',
    complete,
    getCallCount: () => calls
  });
}

/**
 * Build OpenAI-compatible chat completion request body (pure).
 */
export function buildOpenAIRequestBody({ model, messages, temperature = 0, maxTokens, responseFormat, extraBody } = {}) {
  if (typeof model !== 'string' || model.trim().length === 0) {
    throw new ContractValidationError('OpenAI request requires a non-empty model');
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new ContractValidationError('OpenAI request requires non-empty messages array');
  }
  for (const m of messages) {
    if (!isPlainObject(m) || typeof m.role !== 'string' || typeof m.content !== 'string') {
      throw new ContractValidationError('each message requires string role and string content');
    }
  }
  if (typeof temperature !== 'number' || !Number.isFinite(temperature)) {
    throw new ContractValidationError('temperature must be a finite number');
  }
  if (maxTokens !== undefined && (!Number.isSafeInteger(maxTokens) || maxTokens <= 0)) {
    throw new ContractValidationError('maxTokens must be a positive integer when provided');
  }
  const body = { model, messages: structuredClone(messages), temperature };
  if (maxTokens !== undefined) body.max_tokens = maxTokens;
  if (responseFormat !== undefined) body.response_format = structuredClone(responseFormat);
  if (extraBody !== undefined) {
    if (!isPlainObject(extraBody)) throw new ContractValidationError('extraBody must be a plain object');
    for (const k of Object.keys(extraBody)) {
      if (k !== 'model' && k !== 'messages') body[k] = structuredClone(extraBody[k]);
    }
  }
  return body;
}

/**
 * Parse OpenAI-compatible chat completion JSON (pure).
 */
export function parseOpenAIResponse(payload) {
  if (!isPlainObject(payload)) throw new ContractValidationError('OpenAI response must be a JSON object');
  if (!Array.isArray(payload.choices) || payload.choices.length === 0 || !isPlainObject(payload.choices[0])) {
    throw new ContractValidationError('OpenAI response missing choices[0]');
  }
  const choice = payload.choices[0];
  const msg = isPlainObject(choice.message) ? choice.message : null;
  const content = msg && typeof msg.content === 'string'
    ? msg.content
    : (typeof choice.text === 'string' ? choice.text : null);
  if (content === null) throw new ContractValidationError('OpenAI response choice has no text content');
  const u = isPlainObject(payload.usage) ? payload.usage : {};
  const promptTokens = Number.isFinite(u.prompt_tokens) ? u.prompt_tokens : null;
  const completionTokens = Number.isFinite(u.completion_tokens) ? u.completion_tokens : null;
  const totalTokens = Number.isFinite(u.total_tokens)
    ? u.total_tokens
    : (promptTokens !== null && completionTokens !== null ? promptTokens + completionTokens : null);
  return {
    text: content,
    content,
    message: { role: 'assistant', content },
    model: typeof payload.model === 'string' ? payload.model : null,
    finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: totalTokens
    }
  };
}

/**
 * OpenAI-compatible client. By D-09 no real API is executed during 0.1 coding
 * self-checks: callers MUST inject `transport(url, init)` for unit tests, or
 * explicitly pass allowNetwork=true in a future human-approved test phase.
 */
export function createOpenAICompatibleClient({
  baseUrl,
  model,
  apiKeyEnv = 'OPENAI_API_KEY',
  transport = null,
  allowNetwork = false,
  temperature = 0,
  maxTokens,
  timeoutMs = 60000,
  defaultHeaders = {}
} = {}) {
  if (typeof baseUrl !== 'string' || baseUrl.trim().length === 0) {
    throw new ContractValidationError('baseUrl must be a non-empty URL string');
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    throw new ContractValidationError('baseUrl is not a valid URL');
  }
  const isLoopback = parsedUrl.hostname === '127.0.0.1' || parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '::1';
  if (parsedUrl.protocol !== 'https:' && !(parsedUrl.protocol === 'http:' && isLoopback)) {
    throw new ContractValidationError('baseUrl must use https (or http on loopback only)');
  }
  if (typeof model !== 'string' || model.trim().length === 0) {
    throw new ContractValidationError('model must be a non-empty string');
  }
  if (transport !== null && typeof transport !== 'function') {
    throw new ContractValidationError('transport must be a function when provided');
  }
  if (typeof allowNetwork !== 'boolean') {
    throw new ContractValidationError('allowNetwork must be a boolean');
  }

  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const injectedTransport = transport !== null;

  async function defaultFetchTransport(url, init) {
    // Lazy globalThis reference so importing this module never touches network APIs.
    const fn = globalThis['fetch'];
    if (typeof fn !== 'function') throw new Error('global fetch implementation unavailable');
    return fn(url, init);
  }

  async function complete(request = {}) {
    const body = buildOpenAIRequestBody({
      model: request.model || model,
      messages: request.messages,
      temperature: request.temperature === undefined ? temperature : request.temperature,
      maxTokens: request.maxTokens === undefined ? maxTokens : request.maxTokens,
      responseFormat: request.responseFormat,
      extraBody: request.extraBody
    });

    const headers = { 'Content-Type': 'application/json', ...defaultHeaders };
    if (!injectedTransport && !allowNetwork) {
      throw new ContractValidationError('Network calls are disabled in 0.1 coding self-checks (D-09). Pass allowNetwork=true only in an approved test phase, or inject a mock transport.');
    }
    if (apiKeyEnv) {
      if (typeof apiKeyEnv !== 'string') throw new ContractValidationError('apiKeyEnv must be a string or null');
      const key = process.env[apiKeyEnv];
      if (typeof key !== 'string' || key.length === 0) {
        throw new ContractValidationError(`API key environment variable '${apiKeyEnv}' is not set`);
      }
      headers.Authorization = `Bearer ${key}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const exec = injectedTransport ? transport : defaultFetchTransport;
      const raw = await exec(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal
      });
      let status = 200;
      let json;
      if (raw && typeof raw.json === 'function') {
        status = typeof raw.status === 'number' ? raw.status : 200;
        json = await raw.json();
      } else if (raw && raw.body !== undefined) {
        status = typeof raw.status === 'number' ? raw.status : 200;
        json = typeof raw.body === 'string' ? JSON.parse(raw.body) : raw.body;
      } else {
        json = raw;
      }
      if (status < 200 || status >= 300) {
        throw new Error(`OpenAI-compatible endpoint returned HTTP ${status}`);
      }
      return parseOpenAIResponse(json);
    } finally {
      clearTimeout(timer);
    }
  }

  return Object.freeze({
    name: model,
    kind: 'openai_compatible',
    baseUrl: parsedUrl.origin,
    complete,
    buildRequest: (req) => buildOpenAIRequestBody({ model: req.model || model, messages: req.messages, temperature: req.temperature ?? temperature, maxTokens: req.maxTokens ?? maxTokens, responseFormat: req.responseFormat, extraBody: req.extraBody })
  });
}
