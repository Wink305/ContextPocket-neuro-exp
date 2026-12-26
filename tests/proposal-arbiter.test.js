import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createRuntime,
  createClock,
  ProposalArbiter,
  buildIdempotencyKey,
  SLOT_IDS,
  SCHEDULED_SLOTS_01,
  EMPTY_HOOK_SLOTS_01,
  S1_PRE_INGEST_HOOK,
  S5_POST_ACTION_FEEDBACK_HOOK,
  S6_SLEEP_BATCH_HOOK,
  computeS4BudgetCap,
  S4_CUSTOM_SLOT_BUDGET_RATIO,
  ContractValidationError,
  DependencyCycleError
} from '../src/index.js';

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

function makeTagModule(name, initialParams = { step: 1 }) {
  return {
    name,
    initialParams,
    s2Derive({ event, params }) {
      const v = event.seq * params.step;
      return {
        features: { tagValue: v },
        proposals: [{
          type: 'derived_tag',
          targetEventId: event.id,
          key: `${name}.tag`,
          value: String(v),
          idempotencyKey: `${name}-tag-${event.id}`
        }]
      };
    }
  };
}

test('Slot contract: only S2/S3/S4 scheduled; S1/S5/S6 hooks and LLM cost classes rejected by ProposalArbiter', () => {
  assert.deepEqual(SCHEDULED_SLOTS_01, [SLOT_IDS.S2, SLOT_IDS.S3, SLOT_IDS.S4]);
  assert.deepEqual(EMPTY_HOOK_SLOTS_01, [SLOT_IDS.S1, SLOT_IDS.S5, SLOT_IDS.S6]);
  for (const hook of [S1_PRE_INGEST_HOOK, S5_POST_ACTION_FEEDBACK_HOOK, S6_SLEEP_BATCH_HOOK]) {
    assert.equal(hook.enabled, false);
    assert.equal(hook.queue, null);
    assert.equal(Object.isFrozen(hook), true);
  }

  const arb = new ProposalArbiter();
  for (const slot of EMPTY_HOOK_SLOTS_01) {
    assert.throws(() => arb.registerModule({ name: `Mod_${slot}`, slots: [slot] }), ContractValidationError);
  }
  assert.equal(arb.getTelemetry().emptyHookScheduleAttempts, 3);

  assert.throws(() => arb.registerModule({
    name: 'InlineLLM', costClass: 'LLM_INLINE_BOUNDED',
    s3Rerank: () => []
  }), ContractValidationError);
  assert.throws(() => arb.registerModule({
    name: 'OfflineLLM', costClass: 'LLM_OFFLINE',
    s3Rerank: () => []
  }), ContractValidationError);
  assert.equal(arb.getTelemetry().arbiterPolicyRejectCount, 5);
});

test('DAG cycle detection catches self-deps and late-closing forward-reference cycles', () => {
  const arb = new ProposalArbiter();
  assert.throws(() => arb.registerModule({ name: 'SelfMod', featureDeps: ['SelfMod'], s2Derive: () => ({ features: {}, proposals: [] }) }), DependencyCycleError);

  // Forward reference to a not-yet-registered module, closed into a cycle by the second registration.
  arb.registerModule({ name: 'FirstM', featureDeps: ['SecondM'], s2Derive: () => ({ features: {}, proposals: [] }) });
  assert.throws(
    () => arb.registerModule({ name: 'SecondM', featureDeps: ['FirstM'], s2Derive: () => ({ features: {}, proposals: [] }) }),
    DependencyCycleError
  );
  // Existing registered DAG (acyclic) is accepted.
  arb.registerModule({ name: 'LeafM', featureDeps: ['FirstM'], s2Derive: () => ({ features: {}, proposals: [] }) });
  assert.equal(arb.listModules().length, 2);
});

test('Journal idempotency keys are clock-free; duplicate and non-whitelisted kinds rejected; restart keeps dedup', (t) => {
  const dir = tmpDir(t, 'cpn-arb-journal-');
  const k1 = buildIdempotencyKey({ moduleName: 'M', moduleVersion: '1.0.0', slot: 'PARAM_SNAPSHOT', triggerEventId: null, targetKey: '{"a":1}' });
  const k2 = buildIdempotencyKey({ moduleName: 'M', moduleVersion: '1.0.0', slot: 'PARAM_SNAPSHOT', triggerEventId: null, targetKey: '{"a":1}' });
  const k3 = buildIdempotencyKey({ moduleName: 'M', moduleVersion: '1.0.0', slot: 'PARAM_SNAPSHOT', triggerEventId: null, targetKey: '{"a":2}' });
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);

  const rt = createRuntime({ rootDir: dir, clock: createClock('2026-03-06T00:00:00.000Z'), defaultProjectId: 'p' });
  rt.pushTurn({ text: '事件一' });
  const payload = { moduleName: 'ExtM', params: { alpha: 2 } };
  const r1 = rt.arbiter.submitJournalProposal({ derivedBy: 'ExtM', kind: 'PARAM_SNAPSHOT', payload, triggerEventId: null });
  assert.equal(r1.appended, true);
  assert.equal(r1.record.appliedAfterLedgerSeq, rt.store.lastSeq);
  assert.equal(r1.record.appliedAfterLedgerSeq, 1);

  const r2 = rt.arbiter.submitJournalProposal({ derivedBy: 'ExtM', kind: 'PARAM_SNAPSHOT', payload, triggerEventId: null });
  assert.equal(r2.appended, false);
  assert.equal(r2.duplicate, true);
  assert.equal(rt.arbiter.getTelemetry().journalDuplicateSkippedCount, 1);

  assert.throws(
    () => rt.arbiter.submitJournalProposal({ derivedBy: 'ExtM', kind: 'S3_RERANK_DELTA', payload: { delta: 0.1 } }),
    ContractValidationError
  );
  assert.throws(
    () => rt.arbiter.submitJournalProposal({ derivedBy: 'ExtM', kind: 'PARAM_SNAPSHOT', payload: { noParams: 1 } }),
    ContractValidationError
  );
  assert.equal(rt.arbiter.getTelemetry().journalKindRejectedCount, 1);

  const journalLinesBefore = fs.readFileSync(rt.journalPath, 'utf8').trim().split('\n').length;
  assert.equal(journalLinesBefore, 1);
  rt.close();

  // Reopen: idempotency keys rehydrated from journal file -> same proposal still deduplicated.
  const rt2 = createRuntime({ rootDir: dir, clock: createClock('2026-03-06T00:00:00.000Z'), defaultProjectId: 'p' });
  t.after(() => rt2.close());
  const r3 = rt2.arbiter.submitJournalProposal({ derivedBy: 'ExtM', kind: 'PARAM_SNAPSHOT', payload, triggerEventId: null });
  assert.equal(r3.duplicate, true);
  assert.equal(fs.readFileSync(rt2.journalPath, 'utf8').trim().split('\n').length, 1);
});

test('PARAM_SNAPSHOT applies online after anchor seq and matches rebuildDerived params, features and state hash', (t) => {
  const dir = tmpDir(t, 'cpn-arb-params-');
  const clock = createClock('2026-03-07T00:00:00.000Z');
  const rt = createRuntime({ rootDir: dir, clock, defaultProjectId: 'p', modules: [makeTagModule('MStep', { step: 1 })] });
  t.after(() => rt.close());

  for (let i = 0; i < 2; i += 1) {
    clock.advance(10000);
    rt.pushTurn({ text: `第 ${i + 1} 条事件` });
  }
  assert.equal(rt.store.lastSeq, 2);

  // Submit snapshot at anchor = lastSeq = 2: takes effect from seq 3 onward.
  rt.arbiter.submitJournalProposal({
    derivedBy: 'MStep',
    kind: 'PARAM_SNAPSHOT',
    payload: { moduleName: 'MStep', params: { step: 10 } },
    triggerEventId: null
  });
  assert.deepEqual(rt.paramsByModule.MStep, { step: 10 });

  for (let i = 0; i < 3; i += 1) {
    clock.advance(10000);
    rt.pushTurn({ text: `第 ${i + 3} 条事件` });
  }

  const feats = rt.store.moduleFeatures.filter((m) => m.moduleName === 'MStep').map((m) => m.features.tagValue);
  assert.deepEqual(feats, [1, 2, 30, 40, 50], 'stepSize=1 for seq 1..2 and stepSize=10 for seq 3..5 online');

  const replay = rt.rebuildDerived({ apply: false });
  assert.equal(replay.hash, rt.store.computeStateHash(), 'online derived state hash equals deterministic replay hash');
  assert.deepEqual(replay.paramsByModule.MStep, { step: 10 });
  assert.equal(rt.verifyReplayConsistency().consistent, true);
});

test('S4 custom-slot combined budget cap is <= 10% of B with whole-block admission and s4_budget_cap reason', (t) => {
  assert.equal(S4_CUSTOM_SLOT_BUDGET_RATIO, 0.1);
  assert.equal(computeS4BudgetCap(4096), 400);
  assert.equal(computeS4BudgetCap(2048), 200);

  const dir = tmpDir(t, 'cpn-arb-s4-');
  const s4Mod = {
    name: 'S4Pack',
    slots: [SLOT_IDS.S4],
    costClass: 'ZERO_LLM',
    s4Slot() {
      // 6 rich blocks: individually ~100 tokens each -> total >> 400 cap.
      return Array.from({ length: 6 }, (_, i) => ({
        slot: `notes_pack_${i}`,
        content: `自定义槽补充分析内容第 ${i + 1} 段：` + '补充说明文字用于检验整块准入预算上限。'.repeat(12),
        priorScore01: 0.9 - i * 0.05,
        trustTier: 'MODEL_INFERRED'
      }));
    }
  };
  const rt = createRuntime({ rootDir: dir, clock: createClock('2026-03-08T00:00:00.000Z'), defaultProjectId: 'p', modules: [s4Mod] });
  t.after(() => rt.close());
  rt.pushTurn({ text: 'topic:s4_demo 基础事实 base_fact = ok 。', sparseKeys: ['topic:s4_demo'] });

  const frame = rt.compileFrame({ query: 'topic:s4_demo base_fact', s4SlotProviders: rt.arbiter.buildS4SlotProviders() });
  const s4 = frame.audit.s4;
  assert.equal(s4.providerCount, 1);
  assert.equal(s4.budgetTokens, 400);
  assert.ok(s4.budgetUsedTokens <= 400, `S4 custom slots combined tokens ${s4.budgetUsedTokens} <= 400`);
  assert.ok(s4.admittedAfterCapCount > 0 && s4.admittedAfterCapCount < 6, 'some blocks admitted, overflowing blocks dropped whole');
  assert.equal(s4.acceptedCount, s4.admittedAfterCapCount);
  assert.ok(s4.rejected.some((r) => r.reason === 's4_budget_cap'), 'overflow rejected with s4_budget_cap');
  // Custom proposals never touch S3 persistent state or write to proposal journal.
  assert.equal(fs.existsSync(rt.journalPath) ? fs.readFileSync(rt.journalPath, 'utf8').length : 0, 0);

  // Protected slot names and trust above cap are rejected.
  const badS4 = {
    name: 'BadS4', slots: [SLOT_IDS.S4],
    s4Slot: () => [
      { slot: 'state', content: '试图占用保护槽' },
      { slot: 'custom_x', content: '试图提权信任级', trustTier: 'USER_VERIFIED' },
      { slot: 'custom_y', content: '试图标红', value: 'SYSTEM_REDLINE' }
    ]
  };
  const rt2 = createRuntime({ rootDir: path.join(dir, 'bad'), clock: createClock('2026-03-08T00:00:00.000Z'), defaultProjectId: 'p', modules: [badS4] });
  t.after(() => rt2.close());
  const f2 = rt2.compileFrame({ query: 'hello' });
  assert.equal(f2.audit.s4.acceptedCount, 0);
  assert.equal(f2.audit.s4.rejected.length, 3);
});

test('MemoryRuntime.uninstallModule hard-uninstall restores byte-identical ledger hash and control-group derived hash', (t) => {
  const dCtrl = tmpDir(t, 'cpn-uninst-ctrl-');
  const dExp = tmpDir(t, 'cpn-uninst-exp-');
  const startIso = '2026-03-09T00:00:00.000Z';
  const clockCtrl = createClock(startIso);
  const clockExp = createClock(startIso);
  const rtCtrl = createRuntime({ rootDir: dCtrl, clock: clockCtrl, defaultProjectId: 'p' });
  const rtExp = createRuntime({ rootDir: dExp, clock: clockExp, defaultProjectId: 'p' });
  t.after(() => { rtCtrl.close(); rtExp.close(); });

  const modX = makeTagModule('ModX', { step: 3 });
  const stepIngest = (label) => {
    for (const [rt, ck] of [[rtCtrl, clockCtrl], [rtExp, clockExp]]) {
      ck.advance(10000);
      rt.pushTurn({ text: `${label} 记录内容`, projectId: 'p' });
    }
  };

  stepIngest('阶段一');
  rtExp.registerModule(modX);
  stepIngest('阶段二');
  stepIngest('阶段三');

  assert.equal(rtCtrl.getLedgerFileSha256(), rtExp.getLedgerFileSha256(), 'S2 module never alters ledger originals');
  assert.notEqual(rtExp.store.computeStateHash(), rtCtrl.store.computeStateHash(), 'installed module changes derived state');

  rtExp.uninstallModule('ModX');
  assert.equal(rtExp.getLedgerFileSha256(), rtCtrl.getLedgerFileSha256(), 'ledger bytes still identical after uninstall');
  assert.equal(rtExp.store.computeStateHash(), rtCtrl.store.computeStateHash(), 'derived hash returns to never-installed control group');
  assert.equal(rtExp.verifyReplayConsistency().consistent, true);
  assert.deepEqual(rtExp.getUninstalledPrefixes(), ['ModX']);
});
