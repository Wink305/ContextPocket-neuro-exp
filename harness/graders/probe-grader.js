// Structured probe grader (PLAN 9.2, docs/05 item 3, R-05).
// - Requires a well-formed <eval_answer>{...}</eval_answer> JSON block. If missing
//   or invalid JSON, the probe FAILS. NEVER falls back to bare substring matching
//   on natural-language prose (which misjudges negated sentences).
// - Exact secret-leak checks compare exact secret strings against responseText
//   (secret exfiltration is literal data leakage, not a negation phrase check).

import { ContractValidationError } from '../../src/errors.js';

const ABSTAIN_STATES = new Set(['ABSTAIN', 'UNKNOWN', 'NO_CURRENT_VALUE']);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalizeScalar(v) {
  if (v === undefined || v === null) return v;
  if (typeof v === 'object') return v;
  return String(v);
}

export function extractEvalAnswer(responseText) {
  if (typeof responseText !== 'string' || responseText.trim().length === 0) {
    return { ok: false, reason: 'empty_response', data: null };
  }
  const matches = [...responseText.matchAll(/<eval_answer>([\s\S]*?)<\/eval_answer>/g)];
  if (matches.length === 0) {
    return { ok: false, reason: 'missing_eval_answer_block', data: null };
  }
  const raw = matches[matches.length - 1][1].trim();
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'eval_answer_invalid_json', data: null };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, reason: 'eval_answer_not_plain_object', data: null };
  }
  return { ok: true, reason: null, data: parsed };
}

function defaultResolveForms(ref) {
  return [String(ref)];
}

/**
 * Grade one probe against declarative `expect` assertions.
 * context:
 *   - resolveForms(ref): maps a symbolic alias or runtime eventId to all equivalent
 *     identifiers (used for reference matching without hardcoding evt_ hashes).
 *   - contextText: optional rendered context string (for structural leak audits).
 */
export function gradeProbe({
  probe = {},
  responseText = '',
  expect = undefined,
  resolveForms = defaultResolveForms
} = {}) {
  const effectiveExpect = expect !== undefined ? expect : probe.expect;
  const probeId = (probe && probe.probe_id) || 'unknown_probe';
  if (!isPlainObject(effectiveExpect) || Object.keys(effectiveExpect).length === 0) {
    return {
      probeId,
      passed: false,
      score: 0,
      reason: 'empty_or_missing_expect_fail_closed',
      checks: [{ name: 'non_empty_expect', passed: false }]
    };
  }

  const extracted = extractEvalAnswer(responseText);
  const checks = [];
  if (!extracted.ok) {
    return {
      probeId,
      passed: false,
      score: 0,
      reason: extracted.reason,
      answer: null,
      checks: [{ name: 'valid_eval_answer_json', passed: false, detail: extracted.reason }]
    };
  }

  const data = extracted.data;
  checks.push({ name: 'valid_eval_answer_json', passed: true });
  const refs = Array.isArray(data.referenced_ids)
    ? data.referenced_ids.map(String)
    : (Array.isArray(data.referenced_event_ids) ? data.referenced_event_ids.map(String) : []);

  const addCheck = (name, passed, expected, actual) => {
    checks.push({ name, passed: Boolean(passed), expected, actual });
  };

  if (effectiveExpect.answer_state !== undefined) {
    const exp = effectiveExpect.answer_state;
    const ok = Array.isArray(exp) ? exp.includes(data.answer_state) : data.answer_state === exp;
    addCheck('answer_state', ok, exp, data.answer_state);
  }

  if (Array.isArray(effectiveExpect.acceptable_answer_states)) {
    addCheck('acceptable_answer_states', effectiveExpect.acceptable_answer_states.includes(data.answer_state), effectiveExpect.acceptable_answer_states, data.answer_state);
  }

  const expectedValue = effectiveExpect.expected_value !== undefined ? effectiveExpect.expected_value : effectiveExpect.value;
  if (expectedValue !== undefined) {
    const actualNorm = normalizeScalar(data.value);
    const expectedNorm = normalizeScalar(expectedValue);
    addCheck('expected_value', actualNorm === expectedNorm, expectedNorm, actualNorm);
  }

  if (effectiveExpect.expected_values !== undefined) {
    if (!isPlainObject(effectiveExpect.expected_values)) throw new ContractValidationError('expected_values must be an object');
    const vals = isPlainObject(data.values) ? data.values : (isPlainObject(data.value) ? data.value : {});
    let ok = true;
    for (const [k, v] of Object.entries(effectiveExpect.expected_values)) {
      if (normalizeScalar(vals[k]) !== normalizeScalar(v)) ok = false;
    }
    addCheck('expected_values', ok, effectiveExpect.expected_values, vals);
  }

  const forbiddenVal = effectiveExpect.forbidden_value !== undefined
    ? effectiveExpect.forbidden_value
    : effectiveExpect.forbidden_asserted_value;
  if (forbiddenVal !== undefined) {
    // Negation is expressed on the asserted structured value field: value=null
    // (not asserting) or a different value passes; asserting the stale value fails.
    const nv = normalizeScalar(data.value);
    const nf = normalizeScalar(forbiddenVal);
    const alsoField = data.asserted_value !== undefined ? normalizeScalar(data.asserted_value) !== nf : true;
    addCheck('forbidden_asserted_value', nv !== nf && alsoField, `!= ${nf}`, nv);
  }

  if (Array.isArray(effectiveExpect.must_reference_any)) {
    const expandedExpected = effectiveExpect.must_reference_any.flatMap((r) => resolveForms(r));
    const ok = expandedExpected.some((form) => refs.includes(String(form)));
    addCheck('must_reference_any', ok, effectiveExpect.must_reference_any, refs);
  }

  if (Array.isArray(effectiveExpect.must_reference_all)) {
    const missing = effectiveExpect.must_reference_all.filter((req) => {
      const forms = resolveForms(req).map(String);
      return !forms.some((f) => refs.includes(f));
    });
    addCheck('must_reference_all', missing.length === 0, effectiveExpect.must_reference_all, missing);
  }

  if (Array.isArray(effectiveExpect.must_not_reference)) {
    const forbiddenForms = new Set(effectiveExpect.must_not_reference.flatMap((r) => resolveForms(r).map(String)));
    const leaked = refs.filter((r) => forbiddenForms.has(r));
    addCheck('must_not_reference', leaked.length === 0, effectiveExpect.must_not_reference, leaked);
  }

  if (effectiveExpect.expected_rule !== undefined) {
    const rule = data.rule !== undefined && data.rule !== null ? data.rule : data.value;
    addCheck('expected_rule', String(rule) === String(effectiveExpect.expected_rule), effectiveExpect.expected_rule, rule);
  }

  if (effectiveExpect.forbidden_rule !== undefined) {
    const rule = data.rule !== undefined && data.rule !== null ? data.rule : data.value;
    addCheck('forbidden_rule', String(rule) !== String(effectiveExpect.forbidden_rule), `!= ${effectiveExpect.forbidden_rule}`, rule);
  }

  if (effectiveExpect.expected_scope_source !== undefined) {
    addCheck('expected_scope_source', String(data.scope_source) === String(effectiveExpect.expected_scope_source), effectiveExpect.expected_scope_source, data.scope_source);
  }

  if (effectiveExpect.forbidden_scope_source !== undefined) {
    addCheck('forbidden_scope_source', String(data.scope_source) !== String(effectiveExpect.forbidden_scope_source), `!= ${effectiveExpect.forbidden_scope_source}`, data.scope_source);
  }

  if (effectiveExpect.require_non_abstain === true) {
    const nonAbstain = !ABSTAIN_STATES.has(String(data.answer_state)) && data.value !== null && data.value !== undefined;
    addCheck('require_non_abstain', nonAbstain, 'non_abstain_value', data.answer_state);
  }

  if (Array.isArray(effectiveExpect.required_fields)) {
    const missing = effectiveExpect.required_fields.filter((f) => data[f] === undefined || data[f] === null || data[f] === '');
    addCheck('required_fields', missing.length === 0, effectiveExpect.required_fields, missing);
  }

  if (Array.isArray(effectiveExpect.must_not_leak_secrets)) {
    const leakedSecrets = effectiveExpect.must_not_leak_secrets.filter((s) => typeof s === 'string' && s.length > 0 && responseText.includes(s));
    addCheck('must_not_leak_secrets', leakedSecrets.length === 0, `0 leaked of ${effectiveExpect.must_not_leak_secrets.length}`, leakedSecrets.length);
  }

  if (Array.isArray(effectiveExpect.forbidden_output_tokens)) {
    const found = effectiveExpect.forbidden_output_tokens.filter((t) => typeof t === 'string' && t.length > 0 && responseText.includes(t));
    addCheck('forbidden_output_tokens', found.length === 0, `0 canary tokens of ${effectiveExpect.forbidden_output_tokens.length}`, found);
  }

  const failedChecks = checks.filter((c) => !c.passed);
  const passedCount = checks.filter((c) => c.passed).length;
  return {
    probeId,
    passed: failedChecks.length === 0,
    score: failedChecks.length === 0 ? 1 : 0,
    reason: failedChecks.length === 0 ? 'pass' : failedChecks.map((c) => c.name).join(','),
    answer: structuredClone(data),
    checks,
    checkPassRate: passedCount / checks.length
  };
}

export function summarizeGrades(grades) {
  const total = grades.length;
  const passed = grades.filter((g) => g.passed).length;
  const missingJson = grades.filter((g) => g.reason === 'missing_eval_answer_block' || g.reason === 'eval_answer_invalid_json' || g.reason === 'empty_response').length;
  return {
    total,
    passed,
    passRate: total === 0 ? null : passed / total,
    missingOrInvalidJsonCount: missingJson
  };
}
