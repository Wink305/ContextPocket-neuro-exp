import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as api from '../src/index.js';
import {
  ContractValidationError,
  CONSOLIDATION_IR_SCHEMA,
  DEFAULT_RULE_CHECKPOINT_HASH,
  createConsolidationCandidate,
  assertConsolidationCandidate,
  checkConsolidationEvidenceReadiness,
  CONSOLIDATION_CANDIDATE_JSON_SCHEMA,
  TRANSITION_EVENT_SCHEMA,
  TRANSITION_EVENT_JSON_SCHEMA,
  makeRolloutBranchId,
  isRolloutBranch,
  canAutoMergeBranchToMain,
  assertTransitionEvent,
  BLOB_HASH_PREFIX,
  BlobStore,
  createBlobStore,
  MemoryConsumerAdapter,
  TextLlmAdapter,
  LLMTextAdapter,
  createTextLlmAdapter,
  MemoryRuntime,
  createRuntime
} from '../src/index.js';

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}

// Minimal local JSON Schema subset validator used ONLY to cross-check the offline
// transition-event.schema.json file against assertTransitionEvent. Supported
// keywords: type, const, enum, required, properties, additionalProperties,
// minLength, pattern, anyOf, items. Ignored metadata/format keywords: $schema, $id,
// title, description, x_* and format ('date-time' is therefore tested only via
// non-string type mismatches where both validators agree).
function validateSchemaSubset(value, schema) {
  if (!isPlainObject(schema)) return true; // empty schema {}
  if (schema.const !== undefined) {
    if (JSON.stringify(value) !== JSON.stringify(schema.const)) return false;
  }
  if (Array.isArray(schema.enum)) {
    if (!schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) return false;
  }
  if (Array.isArray(schema.anyOf)) {
    if (!schema.anyOf.some((sub) => validateSchemaSubset(value, sub))) return false;
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const matchesType = types.some((t) => {
      if (t === 'null') return value === null;
      if (t === 'boolean') return typeof value === 'boolean';
      if (t === 'number') return typeof value === 'number' && Number.isFinite(value);
      if (t === 'string') return typeof value === 'string';
      if (t === 'array') return Array.isArray(value);
      if (t === 'object') return isPlainObject(value);
      return false;
    });
    if (!matchesType) return false;
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) return false;
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) return false;
  }
  if (Array.isArray(value) && schema.items !== undefined) {
    for (const item of value) {
      if (!validateSchemaSubset(item, schema.items)) return false;
    }
  }
  if (isPlainObject(value)) {
    if (Array.isArray(schema.required)) {
      for (const k of schema.required) {
        if (!Object.hasOwn(value, k)) return false;
      }
    }
    const props = isPlainObject(schema.properties) ? schema.properties : {};
    if (schema.additionalProperties === false) {
      for (const k of Object.keys(value)) {
        if (!Object.hasOwn(props, k)) return false;
      }
    }
    for (const [k, subSchema] of Object.entries(props)) {
      if (Object.hasOwn(value, k) && !validateSchemaSubset(value[k], subSchema)) return false;
    }
  }
  return true;
}

test('ConsolidationCandidate IR: Draft default, content-addressed id integrity and advisory readiness without status mutation', () => {
  const c1 = createConsolidationCandidate({
    kind: 'semantic_rule',
    statement: '在超时配置变更后必须重载连接池配置',
    evidenceEventIds: ['evt_b', 'evt_a']
  });
  assert.equal(c1.schema, CONSOLIDATION_IR_SCHEMA);
  assert.equal(c1.status, 'Draft');
  assert.match(c1.id, /^cand_[0-9a-f]{16}$/);
  assert.deepEqual(c1.evidenceEventIds, ['evt_a', 'evt_b']);
  assert.equal(c1.checkpointHash, DEFAULT_RULE_CHECKPOINT_HASH);
  assert.equal(Object.isFrozen(c1), true);
  assert.equal(assertConsolidationCandidate(c1), true);
  assert.equal(CONSOLIDATION_CANDIDATE_JSON_SCHEMA.properties.id.pattern, '^cand_[A-Za-z0-9_-]+$');

  // Deterministic id for identical content; bare 64-hex checkpointHash also accepted.
  const c1Again = createConsolidationCandidate({
    kind: 'semantic_rule',
    statement: '在超时配置变更后必须重载连接池配置',
    evidenceEventIds: ['evt_a', 'evt_b']
  });
  assert.equal(c1Again.id, c1.id);
  const bareHash = createConsolidationCandidate({
    kind: 'anti_pattern_hint',
    statement: 'bare hash checkpoint',
    evidenceEventIds: ['evt_1'],
    checkpointHash: 'a'.repeat(64)
  });
  assert.equal(bareHash.checkpointHash, 'a'.repeat(64));
  assert.throws(() => createConsolidationCandidate({ kind: 'semantic_rule', statement: 'x', checkpointHash: 'not-a-hash' }), ContractValidationError);

  // Tampering statement without updating a content-addressed id must fail integrity check.
  assert.throws(() => assertConsolidationCandidate({ ...c1, statement: '篡改后的规则陈述' }), ContractValidationError);
  assert.throws(() => assertConsolidationCandidate({ ...c1, unknownKey: 1 }), ContractValidationError);

  // Advisory 0.2-readiness check never mutates status and never auto-approves in 0.1.
  const oneEv = createConsolidationCandidate({ kind: 'semantic_rule', statement: '单证据规则', evidenceEventIds: ['evt_1'] });
  const r1 = checkConsolidationEvidenceReadiness(oneEv);
  assert.deepEqual(r1, { ready: false, reasons: ['fewer_than_2_independent_evidence_events'] });
  assert.equal(oneEv.status, 'Draft');

  const withCounter = createConsolidationCandidate({
    kind: 'semantic_rule', statement: '有反例规则', evidenceEventIds: ['evt_1', 'evt_2'], counterexampleIds: ['evt_9']
  });
  assert.deepEqual(checkConsolidationEvidenceReadiness(withCounter), {
    ready: false, reasons: ['unresolved_counterexamples_present']
  });

  const readyCand = createConsolidationCandidate({
    kind: 'procedural_skill', statement: '两证据无反例仍仅 Draft', evidenceEventIds: ['evt_2', 'evt_1']
  });
  assert.deepEqual(checkConsolidationEvidenceReadiness(readyCand), { ready: true, reasons: [] });
  assert.equal(readyCand.status, 'Draft');
});

test('transition-event/v1 JSON schema file matches JS export and agrees with assertTransitionEvent on subset cases', () => {
  const schemaFromDisk = JSON.parse(
    fs.readFileSync(new URL('../src/schema/transition-event.schema.json', import.meta.url), 'utf8')
  );
  assert.deepEqual(schemaFromDisk, TRANSITION_EVENT_JSON_SCHEMA);

  const valid = {
    schema: TRANSITION_EVENT_SCHEMA,
    eventKind: 'transition',
    branch_id: 'rollout:efs_001',
    perspective_id: 'global',
    trustTier: 'MODEL_INFERRED',
    recorded_sim_time: '2026-03-01T08:00:00.000Z',
    sparseKeys: ['topic:sim_001'],
    transition: {
      obsRef: `sha256:${'1'.repeat(64)}`,
      action: { type: 'set_flag', payload: { flag: 'x' } },
      predNextObsRef: null,
      nextObsRef: `sha256:${'2'.repeat(16)}`,
      predictionError: 0.25,
      rewardOrOutcome: null,
      horizonAnchor: false
    }
  };

  const cases = [
    ['valid baseline', (v) => v, true],
    ['null predNextObsRef and null nextObsRef allowed', (v) => { v.transition.predNextObsRef = null; v.transition.nextObsRef = null; return v; }, true],
    ['extra action key allowed by both (action schema has no additionalProperties:false)', (v) => { v.transition.action.actor = 'policy_v1'; return v; }, true],
    ['wrong schema const rejected', (v) => { v.schema = 'transition-event/v2'; return v; }, false],
    ['wrong eventKind rejected', (v) => { v.eventKind = 'episode'; return v; }, false],
    ['unknown top-level field rejected', (v) => { v.reward = 1; return v; }, false],
    ['unknown transition field rejected', (v) => { v.transition.extra = 1; return v; }, false],
    ['missing required top-level sparseKeys rejected', (v) => { delete v.sparseKeys; return v; }, false],
    ['missing required transition rewardOrOutcome rejected', (v) => { delete v.transition.rewardOrOutcome; return v; }, false],
    ['obsRef null rejected', (v) => { v.transition.obsRef = null; return v; }, false],
    ['obsRef too-short hex rejected by pattern', (v) => { v.transition.obsRef = 'sha256:abcd'; return v; }, false],
    ['predNextObsRef bad format rejected', (v) => { v.transition.predNextObsRef = 'blob:123'; return v; }, false],
    ['action.type empty string rejected', (v) => { v.transition.action.type = ''; return v; }, false],
    ['action.payload non-object rejected', (v) => { v.transition.action.payload = 'raw'; return v; }, false],
    ['horizonAnchor non-boolean rejected', (v) => { v.transition.horizonAnchor = 'true'; return v; }, false],
    ['trustTier outside enum rejected', (v) => { v.trustTier = 'ROOT_OVERRIDE'; return v; }, false],
    ['predictionError non-number string rejected', (v) => { v.transition.predictionError = '0.1'; return v; }, false],
    ['sparseKeys containing empty string rejected', (v) => { v.sparseKeys = ['']; return v; }, false],
    ['recorded_sim_time non-string rejected (format not needed)', (v) => { v.recorded_sim_time = 123456; return v; }, false]
  ];

  for (const [label, mutate, expectedValid] of cases) {
    const input = structuredClone(valid);
    const mutated = mutate(input);
    const schemaOk = validateSchemaSubset(mutated, TRANSITION_EVENT_JSON_SCHEMA);
    let codeOk = true;
    try {
      assertTransitionEvent(mutated);
    } catch (err) {
      assert.ok(err instanceof ContractValidationError, `${label}: unexpected non-contract error ${err}`);
      codeOk = false;
    }
    assert.equal(schemaOk, expectedValid, `${label}: subset JSON schema verdict`);
    assert.equal(codeOk, expectedValid, `${label}: assertTransitionEvent verdict`);
    assert.equal(schemaOk, codeOk, `${label}: schema and code validator must agree`);
  }
});

test('rollout branch naming convention and main-branch recall isolation', (t) => {
  assert.equal(makeRolloutBranchId('efs_001'), 'rollout:efs_001');
  assert.equal(makeRolloutBranchId('rollout:efs_001'), 'rollout:efs_001');
  assert.equal(isRolloutBranch('rollout:efs_001'), true);
  assert.equal(isRolloutBranch('main'), false);
  for (const bad of ['', '   ', 'main', 'a b']) {
    assert.throws(() => makeRolloutBranchId(bad), ContractValidationError, `should reject localId=${JSON.stringify(bad)}`);
  }
  assert.equal(canAutoMergeBranchToMain('main'), true);
  assert.equal(canAutoMergeBranchToMain('rollout:efs_001'), false);
  assert.equal(canAutoMergeBranchToMain('feature/x'), false);

  const rootDir = tmpDir(t, 'cpn-rollout-');
  const rt = createRuntime({ rootDir, defaultProjectId: 'projR', clock: api.createClock('2026-04-01T00:00:00.000Z') });
  t.after(() => rt.close());
  rt.pushTurn({
    text: 'topic:roll_probe mode_setting = MAIN_VAL_100 。',
    projectId: 'projR', branchId: 'main', sparseKeys: ['topic:roll_probe']
  });
  rt.clock.advance(60000);
  rt.pushTurn({
    text: 'topic:roll_probe mode_setting = IMAGINED_VAL_999 。',
    projectId: 'projR', branchId: 'rollout:efs_001', sparseKeys: ['topic:roll_probe']
  });

  const mainRecall = rt.recall({ query: 'topic:roll_probe mode_setting', projectId: 'projR', branchId: 'main' });
  assert.ok(mainRecall.candidates.length >= 1, 'main branch recall finds mainline candidate');
  for (const c of mainRecall.candidates) {
    const e = rt.store.eventsById.get(c.eventId);
    assert.equal(e.branch_id, 'main');
    assert.ok(!c.content.includes('IMAGINED_VAL_999'));
  }

  const rolloutRecall = rt.recall({ query: 'topic:roll_probe mode_setting', projectId: 'projR', branchId: 'rollout:efs_001' });
  assert.ok(rolloutRecall.candidates.some((c) => c.content.includes('IMAGINED_VAL_999')));
});

test('BlobStore content addressing, idempotent put and on-disk tamper detection', (t) => {
  const rootDir = path.join(tmpDir(t, 'cpn-blob-'), 'blobs');
  const store = createBlobStore({ rootDir });
  assert.ok(store instanceof BlobStore);

  const h1 = store.put('hello content-addressed world');
  assert.ok(h1.startsWith(BLOB_HASH_PREFIX));
  const hex = h1.slice(BLOB_HASH_PREFIX.length);
  assert.match(hex, /^[0-9a-f]{64}$/);
  assert.equal(store.put(Buffer.from('hello content-addressed world')), h1, 'identical bytes produce identical hash');
  assert.equal(store.has(h1), true);
  assert.equal(store.has(hex), true, 'bare hex hash also accepted');
  assert.equal(store.getUtf8(h1), 'hello content-addressed world');
  assert.ok(Buffer.isBuffer(store.get(hex)));

  const missing = `sha256:${'f'.repeat(64)}`;
  assert.equal(store.has(missing), false);
  assert.equal(store.get(missing), null);
  assert.equal(store.getUtf8(missing), null);
  assert.throws(() => store.get('not-a-hash'), ContractValidationError);

  // Corrupt file bytes on disk -> hash verification rejects.
  const diskFile = path.join(rootDir, hex.slice(0, 2), hex);
  fs.writeFileSync(diskFile, 'tampered payload bytes', 'utf8');
  assert.throws(() => store.get(h1), ContractValidationError);
});

test('MemoryConsumerAdapter / TextLlmAdapter (LLMTextAdapter alias) binding and no secret rehydration', (t) => {
  assert.equal(LLMTextAdapter, TextLlmAdapter);
  const base = new MemoryConsumerAdapter();
  assert.throws(() => base.render('<workspace/>'), ContractValidationError);
  assert.throws(() => base.ingest({ text: 'x' }), ContractValidationError);
  assert.throws(() => base.queryForView({ query: 'x' }), ContractValidationError);

  const rootDir = tmpDir(t, 'cpn-adapter-');
  const adapter = createTextLlmAdapter({ defaultInstruction: '仅依据当前有效状态作答' });
  const rt = new MemoryRuntime({ rootDir, defaultProjectId: 'projA', consumerAdapter: adapter });
  t.after(() => rt.close());
  assert.ok(adapter instanceof MemoryConsumerAdapter);
  assert.equal(rt.consumerAdapter, adapter);

  const secret = 'sk-LIVE1234567890ABCDEFXYZ';
  const ing = adapter.ingest({
    text: `密钥登记 api_key = ${secret} 。普通配置 auth_endpoint = https://internal.example.test 。`,
    projectId: 'projA'
  });
  assert.ok(ing.event.id.startsWith('evt_'));
  assert.ok(!ing.event.content.includes(secret), 'ledger event content already redacted');
  assert.equal(adapter.runtime, rt);

  const q = adapter.queryForView({ query: 'api_key', projectId: 'projA' });
  assert.ok(Array.isArray(q.candidates));

  const frame = rt.compileFrame({ query: 'api_key', projectId: 'projA' });
  const rendered = adapter.render(frame, { userQuery: 'key:api_key' });
  assert.ok(rendered.includes(frame.frameXml));
  assert.ok(rendered.includes('<consumer_instruction>'));
  assert.ok(rendered.includes('<task_query>'));
  assert.ok(rendered.includes('<response_contract>'));
  assert.ok(!rendered.includes(secret), 'adapter render never rehydrates secret originals');

  const viaRt = rt.compileFrameForConsumer({ query: 'api_key', projectId: 'projA' });
  assert.ok(viaRt.contextText.includes('<response_contract>'));
  assert.ok(!viaRt.contextText.includes(secret));
  assert.equal(adapter.formatContext([{ content: 'a<b & c' }]), '<memory_slice count="1">\n  <memory_item index="1">a&lt;b &amp; c</memory_item>\n</memory_slice>');
});

test('src/index.js exports key public surface (>= 80 named exports, core constructors and functions present)', () => {
  const names = Object.keys(api);
  assert.ok(names.length >= 80, `expected >= 80 exports, got ${names.length}`);
  const expectedFunctions = [
    'createRuntime', 'createClock', 'createEventLog', 'createDerivedStore', 'rebuildDerived',
    'createRetroPromoter', 'applyRetroPromotion', 'findRetroCandidates', 'createProposalArbiter',
    'createTextLlmAdapter', 'createConsolidationCandidate', 'assertConsolidationCandidate',
    'assertTransitionEvent', 'makeRolloutBranchId', 'canAutoMergeBranchToMain', 'createBlobStore',
    'runCli', 'compile', 'recall', 'estimateTokens', 'computeS4BudgetCap'
  ];
  for (const fn of expectedFunctions) {
    assert.equal(typeof api[fn], 'function', `export ${fn} must be a function`);
  }
  for (const cls of ['MemoryRuntime', 'ProposalArbiter', 'TextLlmAdapter', 'MemoryConsumerAdapter', 'BlobStore']) {
    assert.equal(typeof api[cls], 'function', `class ${cls} exported`);
  }
  assert.equal(api.S1_PRE_INGEST_HOOK.enabled, false);
  assert.equal(api.S5_POST_ACTION_FEEDBACK_HOOK.queue, null);
  assert.equal(api.S6_SLEEP_BATCH_HOOK.enabled, false);
});
