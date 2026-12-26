import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRUST_TIERS,
  SIGNAL_SOURCES,
  COGNITIVE_MODES,
  EVENT_KINDS,
  normalizeEventDraft,
  assertMemoryEvent,
  computeEventId
} from '../src/schema/event.js';
import { createMemoryEventOp, assertMemoryEventOp, OP_TYPES } from '../src/schema/ops.js';
import { stableStringify, assertFiniteNumbers } from '../src/schema/canonical.js';
import { ContractValidationError, NonFiniteStateError } from '../src/errors.js';

const ISO = '2026-12-26T10:00:00Z';

function minimalDraft(extra = {}) {
  return {
    kind: 'claim',
    content: '超时阈值定为 8000ms',
    signal_source: 'user_instruction',
    recorded_sim_time: ISO,
    scope: { project_id: 'repo_A' },
    ...extra
  };
}

test('event schema exports expected enums and applies documented defaults', () => {
  assert.deepEqual(TRUST_TIERS, ['SYSTEM_REDLINE', 'USER_VERIFIED', 'MODEL_INFERRED', 'EXTERNAL_UNTRUSTED']);
  assert.ok(SIGNAL_SOURCES.includes('external_text'));
  assert.ok(!SIGNAL_SOURCES.includes('tool_stdout'));
  assert.equal(COGNITIVE_MODES.length, 3);
  assert.equal(EVENT_KINDS.length, 6);

  const draft = normalizeEventDraft(minimalDraft());
  assert.equal(draft.schema, 'memory-event/v1');
  assert.equal(draft.branch_id, 'main');
  assert.equal(draft.perspective_id, 'global');
  assert.equal(draft.trustTier, 'USER_VERIFIED');
  assert.equal(draft.cognitive_mode, 'M1_ROUTINE');
  assert.equal(draft.encoding_gain, 0.5);
  assert.equal(draft.recorded_sim_time, '2026-12-26T10:00:00.000Z');
  assert.equal(draft.occurred_sim_time, null);
  assert.equal(draft.validFrom, draft.recorded_sim_time);
  assert.equal(draft.validTo, null);
  assert.deepEqual(draft.sparseKeys, []);
  assert.deepEqual(draft.supersedesIds, []);
  assert.deepEqual(draft.scope, { project_id: 'repo_A', env_tags: [] });
  assert.deepEqual(draft.provenance, { sourceTurn: 0, parentIds: [], derivedFrom: [], toolCallId: null });
  assert.deepEqual(draft.anchor, { kind: 'none', uri: null, locator: null, contentHash: null, revision: null });
  assert.equal(draft.failure, null);
  assert.equal('id' in draft, false);
  assert.equal('seq' in draft, false);
});

test('event schema sorts and deduplicates sparseKeys, supersedesIds and env_tags deterministically', () => {
  const a = normalizeEventDraft(minimalDraft({
    sparseKeys: ['topic:b', 'topic:a', 'topic:b'],
    supersedesIds: ['evt_z', 'evt_a'],
    scope: { project_id: 'repo_A', env_tags: ['rust', 'prod', 'rust'] }
  }));
  assert.deepEqual(a.sparseKeys, ['topic:a', 'topic:b']);
  assert.deepEqual(a.supersedesIds, ['evt_a', 'evt_z']);
  assert.deepEqual(a.scope.env_tags, ['prod', 'rust']);
});

test('event schema rejects invalid enums, out-of-range gain, validTo, unknown or id/seq fields', () => {
  const badDrafts = [
    minimalDraft({ schema: 'memory-event/v0' }),
    minimalDraft({ kind: 'not_a_kind' }),
    minimalDraft({ signal_source: 'tool_stdout' }),
    minimalDraft({ signal_source: undefined }),
    minimalDraft({ trustTier: 'SUPER_USER' }),
    minimalDraft({ cognitive_mode: 'M9' }),
    minimalDraft({ encoding_gain: -0.01 }),
    minimalDraft({ encoding_gain: 1.01 }),
    minimalDraft({ encoding_gain: Number.NaN }),
    minimalDraft({ validTo: '2026-12-26T11:00:00.000Z' }),
    minimalDraft({ unknownField: 1 }),
    minimalDraft({ id: 'evt_0123456789abcdef' }),
    minimalDraft({ seq: 1 }),
    minimalDraft({ recorded_sim_time: 'not-a-date' }),
    minimalDraft({ scope: {} }),
    minimalDraft({ anchor: { kind: 'external_current', uri: null } }),
    minimalDraft({ anchor: { kind: 'none', uri: 'file.txt' } })
  ];
  for (const draft of badDrafts) {
    assert.throws(() => normalizeEventDraft(draft), ContractValidationError);
  }
});

test('tool_result free text cannot be labeled as USER_VERIFIED', () => {
  assert.throws(
    () => normalizeEventDraft(minimalDraft({ kind: 'tool_result', signal_source: 'external_text', trustTier: 'USER_VERIFIED' })),
    ContractValidationError
  );
  const ok = normalizeEventDraft(minimalDraft({ kind: 'tool_result', signal_source: 'external_text' }));
  assert.equal(ok.trustTier, 'EXTERNAL_UNTRUSTED');
});

test('failure_episode schema rules and trusted signal source coupling', () => {
  assert.throws(() => normalizeEventDraft(minimalDraft({ kind: 'failure_episode' })), ContractValidationError);
  const baseFailure = {
    trigger_signature: 'sha256:abc123',
    failure_source_kind: 'exit_code',
    observed_symptom: 'process exited with code 1',
    inferred_cause: null,
    scope_hash: 'sha256:scope1'
  };
  for (const badSource of ['tool_stdout', 'external_text']) {
    assert.throws(() => normalizeEventDraft(minimalDraft({
      kind: 'failure_episode',
      signal_source: 'external_text',
      failure: { ...baseFailure, failure_source_kind: badSource }
    })), ContractValidationError);
  }
  assert.throws(() => normalizeEventDraft(minimalDraft({
    kind: 'failure_episode',
    signal_source: 'user_instruction',
    trustTier: 'EXTERNAL_UNTRUSTED',
    failure: { ...baseFailure, failure_source_kind: 'user_instruction' }
  })), ContractValidationError);

  const ok = normalizeEventDraft(minimalDraft({
    kind: 'failure_episode',
    signal_source: 'tool_exit_code',
    failure: baseFailure
  }));
  assert.equal(ok.trustTier, 'USER_VERIFIED');
  assert.equal(ok.failure.failure_source_kind, 'exit_code');
});

test('redline rules and full MemoryEvent self-supersession guard', () => {
  assert.throws(
    () => normalizeEventDraft(minimalDraft({ kind: 'redline', trustTier: 'USER_VERIFIED', signal_source: 'user_instruction' })),
    ContractValidationError
  );
  assert.throws(
    () => normalizeEventDraft(minimalDraft({ kind: 'redline', trustTier: 'SYSTEM_REDLINE', signal_source: 'external_text' })),
    ContractValidationError
  );
  const redline = normalizeEventDraft(minimalDraft({ kind: 'redline', trustTier: 'SYSTEM_REDLINE', signal_source: 'user_instruction' }));
  assert.equal(redline.trustTier, 'SYSTEM_REDLINE');

  const base = normalizeEventDraft(minimalDraft({ supersedesIds: ['evt_self'] }));
  const id = computeEventId({ seq: 1, ...base });
  const full = { ...base, id: 'evt_0123456789abcdef', seq: 1, supersedesIds: [] };
  assert.equal(assertMemoryEvent(full), true);
  const selfFull = { ...full, supersedesIds: ['evt_0123456789abcdef'] };
  assert.throws(() => assertMemoryEvent(selfFull), ContractValidationError);
  assert.throws(() => assertMemoryEvent({ ...full, seq: 0 }), ContractValidationError);
  void id;
});

test('MemoryEventOp deterministic opId and provenanceHash with validation', () => {
  assert.equal(OP_TYPES.length, 5);
  const op1 = createMemoryEventOp({
    op: 'SUPERSEDE',
    targetEventId: 'evt_0123456789abcdef',
    payload: { from: 'evt_a', to: 'evt_b' },
    simTime: ISO
  });
  const op2 = createMemoryEventOp({
    op: 'SUPERSEDE',
    targetEventId: 'evt_0123456789abcdef',
    payload: { to: 'evt_b', from: 'evt_a' },
    simTime: '2026-12-26T10:00:00.000Z'
  });
  assert.equal(op1.provenanceHash, op2.provenanceHash);
  assert.equal(op1.opId, op2.opId);
  assert.equal(stableStringify(op1), stableStringify(op2));
  assert.equal(assertMemoryEventOp(op1), true);
  assert.throws(() => assertMemoryEventOp({ ...op1, targetEventId: 'evt_other' }), ContractValidationError);
  assert.throws(() => createMemoryEventOp({ op: 'DELETE', targetEventId: 'x', payload: {}, simTime: ISO }), ContractValidationError);
});

test('canonical serialization fixes Map/Set forms, -0 normalization and rejects non-finite/cyclic values', () => {
  // Canonical Map form is sorted [key, value] pair array; Set form is sorted array.
  const m1 = new Map([['b', 1], ['a', -0]]);
  const m2 = new Map([['a', 0], ['b', 1]]);
  assert.equal(stableStringify(m1), '[["a",0],["b",1]]');
  assert.equal(stableStringify(m1), stableStringify(m2));
  assert.equal(stableStringify(new Set(['z', 'a', 'm'])), '["a","m","z"]');
  assert.equal(stableStringify({ b: 1, a: -0 }), '{"a":0,"b":1}');

  assert.throws(() => assertFiniteNumbers({ x: Number.NaN }), NonFiniteStateError);
  assert.throws(() => assertFiniteNumbers({ x: Infinity }), NonFiniteStateError);
  assert.throws(() => assertFiniteNumbers({ x: undefined }), ContractValidationError);
  const cyclic = { name: 'root' };
  cyclic.self = cyclic;
  assert.throws(() => assertFiniteNumbers(cyclic), ContractValidationError);
  // Shared non-cyclic references are not cycles.
  const shared = { v: 1 };
  assert.equal(stableStringify({ a: shared, b: shared }), '{"a":{"v":1},"b":{"v":1}}');
});
