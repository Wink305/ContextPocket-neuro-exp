import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEventLog } from '../src/store/event-log.js';
import { createProposalJournal } from '../src/store/proposal-journal.js';
import { rebuildDerived } from '../src/store/derived-store.js';
import { DependencyCycleError, ContractValidationError } from '../src/errors.js';

function deepFreeze(obj) {
  if (obj && typeof obj === 'object') {
    Object.freeze(obj);
    for (const v of Object.values(obj)) deepFreeze(v);
  }
  return obj;
}

function makeModuleA() {
  return {
    name: 'A',
    initialParams: { stepSize: 1 },
    neutralDefaults: {},
    s2Derive({ event, params }) {
      const tagValue = event.seq * params.stepSize;
      return { features: { tagValue }, proposals: [] };
    }
  };
}

function makeModuleB() {
  return {
    name: 'B',
    featureDeps: ['A'],
    initialParams: { bias: 10 },
    neutralDefaults: { tagValue: 0 },
    s2Derive({ event, upstreamFeatures, params }) {
      const aVal = upstreamFeatures.A ? upstreamFeatures.A.tagValue : 0;
      const tagValue = aVal + params.bias;
      return {
        features: { tagValue },
        proposals: [{
          type: 'derived_tag',
          targetEventId: event.id,
          key: 'B.observed',
          value: String(tagValue),
          idempotencyKey: `B-obs-${event.id}`
        }]
      };
    }
  };
}

function makeModuleC() {
  return {
    name: 'C',
    featureDeps: ['B'],
    initialParams: { factor: 3 },
    neutralDefaults: {},
    s2Derive({ event, upstreamFeatures, params }) {
      void event;
      const bVal = upstreamFeatures.B ? upstreamFeatures.B.tagValue : 0;
      return { features: { tagValue: bVal * params.factor }, proposals: [] };
    }
  };
}

function makeModuleX() {
  return {
    name: 'X',
    initialParams: { offset: 100 },
    neutralDefaults: {},
    s2Derive({ event, params }) {
      const val = event.seq + params.offset;
      return {
        features: { xTag: val },
        proposals: [{
          type: 'derived_tag',
          targetEventId: event.id,
          key: 'X.tag',
          value: String(val),
          idempotencyKey: `X-tag-${event.id}`
        }]
      };
    }
  };
}

function setupFixedLAndJ(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpn-hardun-'));
  const logPath = path.join(dir, 'events.jsonl');
  const journalPath = path.join(dir, 'proposal-journal.jsonl');
  const clockStart = Date.parse('2026-12-26T12:00:00.000Z');
  const log = createEventLog({ filePath: logPath });
  const events = [];
  for (let i = 1; i <= 6; i += 1) {
    events.push(log.append({
      kind: 'claim',
      content: `第 ${i} 条固定账本事件`,
      signal_source: 'user_instruction',
      recorded_sim_time: new Date(clockStart + i * 1000).toISOString(),
      scope: { project_id: 'repo_A' },
      sparseKeys: [`topic:t${i}`]
    }));
  }
  log.close();

  const journal = createProposalJournal({ filePath: journalPath });
  t.after(() => {
    journal.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  journal.append({
    derivedBy: 'A',
    kind: 'PARAM_SNAPSHOT',
    appliedAfterLedgerSeq: 2,
    payload: { moduleName: 'A', params: { stepSize: 5 } }
  });
  journal.append({
    derivedBy: 'B',
    kind: 'EXTERNAL_NONDET',
    appliedAfterLedgerSeq: 1,
    payload: {
      type: 'derived_tag',
      targetEventId: events[1].id,
      key: 'B.externalNote',
      value: 'external-payload-ok',
      idempotencyKey: 'ext-b-1'
    }
  });
  // Unrelated prefix record and a non-derived_tag EXTERNAL_NONDET shape (ignored by tag arbiter).
  journal.append({
    derivedBy: 'UnrelatedMod',
    kind: 'PARAM_SNAPSHOT',
    appliedAfterLedgerSeq: 0,
    payload: { moduleName: 'UnrelatedMod', params: { foo: 1 } }
  });
  journal.append({
    derivedBy: 'B',
    kind: 'EXTERNAL_NONDET',
    appliedAfterLedgerSeq: 1,
    payload: { type: 'non_tag_payload', info: 'ignored-deterministically' }
  });

  return { dir, logPath, journalPath, events, journal };
}

test('Journal rejects non-whitelisted kinds, caller journalSeq and NaN payload; readFiltered uses segment prefixes', (t) => {
  const { journal } = setupFixedLAndJ(t);
  assert.throws(() => journal.append({
    derivedBy: 'A',
    kind: 'S3_SCORE_DELTA',
    appliedAfterLedgerSeq: 1,
    payload: { delta: 0.1 }
  }), ContractValidationError);
  assert.throws(() => journal.append({
    journalSeq: 999,
    derivedBy: 'A',
    kind: 'PARAM_SNAPSHOT',
    appliedAfterLedgerSeq: 1,
    payload: {}
  }), ContractValidationError);
  assert.throws(() => journal.append({
    derivedBy: 'A',
    kind: 'PARAM_SNAPSHOT',
    appliedAfterLedgerSeq: 1,
    payload: { w: Number.NaN }
  }), Error);

  journal.append({ derivedBy: 'Mod', kind: 'PARAM_SNAPSHOT', appliedAfterLedgerSeq: 0, payload: {} });
  journal.append({ derivedBy: 'Mod:sub', kind: 'PARAM_SNAPSHOT', appliedAfterLedgerSeq: 0, payload: {} });
  journal.append({ derivedBy: 'ModuleB', kind: 'PARAM_SNAPSHOT', appliedAfterLedgerSeq: 0, payload: {} });

  const filtered = journal.readFiltered({ excludeDerivedBy: ['Mod'] });
  assert.ok(filtered.some((r) => r.derivedBy === 'ModuleB'));
  assert.ok(!filtered.some((r) => r.derivedBy === 'Mod'));
  assert.ok(!filtered.some((r) => r.derivedBy === 'Mod:sub'));

  const modLike = { name: 'Mod', s2Derive: ({ event }) => ({ features: { seq: event.seq }, proposals: [] }) };
  const moduleB = { name: 'ModuleB', s2Derive: ({ event }) => ({ features: { seq: event.seq }, proposals: [] }) };
  const rebuildOut = rebuildDerived({
    logPath: journal.filePath.replace('proposal-journal.jsonl', 'events.jsonl'),
    journalPath: journal.filePath,
    modules: [modLike, moduleB],
    excludeDerivedBy: ['Mod']
  });
  assert.ok(!rebuildOut.store.moduleFeatures.some((m) => m.moduleName === 'Mod'));
  assert.ok(rebuildOut.store.moduleFeatures.some((m) => m.moduleName === 'ModuleB'));
});

test('R-01 boundary: appliedAfterLedgerSeq = 2 snapshot does not affect seq=2 and takes effect from seq=3', (t) => {
  const { dir, logPath, events } = setupFixedLAndJ(t);
  const r01JournalPath = path.join(dir, 'r01-journal.jsonl');
  const r01 = createProposalJournal({ filePath: r01JournalPath });
  r01.append({
    derivedBy: 'A',
    kind: 'PARAM_SNAPSHOT',
    appliedAfterLedgerSeq: 2,
    payload: { moduleName: 'A', params: { stepSize: 5 } }
  });
  r01.close();

  const res = rebuildDerived({ logPath, journalPath: r01JournalPath, modules: [makeModuleA()] });
  const featuresA = res.store.moduleFeatures.filter((m) => m.moduleName === 'A').map((m) => m.features.tagValue);
  assert.deepEqual(featuresA, [1, 2, 15, 20, 25, 30]);

  // Same anchor multiple snapshots: higher journalSeq overrides earlier stepSize (5 -> 7).
  const multiJournalPath = path.join(dir, 'multi-journal.jsonl');
  const multi = createProposalJournal({ filePath: multiJournalPath });
  multi.append({ derivedBy: 'A', kind: 'PARAM_SNAPSHOT', appliedAfterLedgerSeq: 2, payload: { moduleName: 'A', params: { stepSize: 5 } } });
  multi.append({ derivedBy: 'A', kind: 'PARAM_SNAPSHOT', appliedAfterLedgerSeq: 2, payload: { moduleName: 'A', params: { stepSize: 7 } } });
  multi.close();

  const multiRes = rebuildDerived({ logPath, journalPath: multiJournalPath, modules: [makeModuleA()] });
  assert.deepEqual(
    multiRes.store.moduleFeatures.filter((m) => m.moduleName === 'A').map((m) => m.features.tagValue),
    [1, 2, 21, 28, 35, 42]
  );

  // Baseline with no snapshot applied verifies stepSize stays 1.
  const none = rebuildDerived({ logPath, journalPath: path.join(dir, 'no-such.jsonl'), modules: [makeModuleA()] });
  assert.deepEqual(none.store.moduleFeatures.map((m) => m.features.tagValue), [1, 2, 3, 4, 5, 6]);
  void events;
});

test('CON-14 hard uninstall: independent module X hashes identical; depended B uses neutral defaults and drops tags', (t) => {
  const { logPath, journalPath } = setupFixedLAndJ(t);
  const X = makeModuleX();
  // X only emits S2 tags (no J records); never-installed vs excluded must match byte-for-byte.
  const neverInstalledX = rebuildDerived({ logPath, journalPath, modules: [makeModuleA()] });
  const excludedX = rebuildDerived({ logPath, journalPath, modules: [makeModuleA(), X], excludeDerivedBy: ['X'] });
  assert.equal(excludedX.hash, neverInstalledX.hash);
  // Sanity: when X IS installed and active, its tags and features change the hash.
  const withX = rebuildDerived({ logPath, journalPath, modules: [makeModuleA(), X] });
  assert.notEqual(withX.hash, neverInstalledX.hash);
  assert.ok(withX.store.tags.size > 0);

  // (b) B is depended on by C: exclude B drops B tags + B J records and C reads B.neutralDefaults.
  const modulesABC = [makeModuleA(), makeModuleB(), makeModuleC()];
  const fullRun = rebuildDerived({ logPath, journalPath, modules: modulesABC });
  const unB1 = rebuildDerived({ logPath, journalPath, modules: modulesABC, excludeDerivedBy: ['B'] });
  const unB2 = rebuildDerived({ logPath, journalPath, modules: modulesABC, excludeDerivedBy: ['B'] });

  assert.equal(unB1.hash, unB2.hash, 'repeated excluded replay must be deterministic');
  assert.notEqual(fullRun.hash, unB1.hash);

  // No tags with derivedBy === 'B' remain, including the J EXTERNAL_NONDET tag and S2 B.observed tags.
  assert.ok(!unB1.store.getCanonicalSnapshot().tags.some((tag) => tag.derivedBy === 'B'));
  assert.ok(fullRun.store.getCanonicalSnapshot().tags.some((tag) => tag.derivedBy === 'B'));

  // B's journal records are excluded -> journalAppliedCount drops accordingly.
  assert.ok(unB1.journalAppliedCount < fullRun.journalAppliedCount);

  // C receives upstreamFeatures.B = B.neutralDefaults ({ tagValue: 0 }) when B absent -> tagValue = 0 * factor.
  const cFeaturesExcluded = unB1.store.moduleFeatures.filter((m) => m.moduleName === 'C');
  assert.equal(cFeaturesExcluded.length, 6);
  assert.ok(cFeaturesExcluded.every((m) => m.features.tagValue === 0));
  const cFeaturesFull = fullRun.store.moduleFeatures.filter((m) => m.moduleName === 'C');
  assert.ok(cFeaturesFull.every((m) => m.features.tagValue !== 0));
});

test('CON-16 DAG cycle throws DependencyCycleError and caller module descriptors are never mutated', (t) => {
  const { logPath, journalPath } = setupFixedLAndJ(t);
  const mA = makeModuleA();
  mA.featureDeps = ['B'];
  const mB = makeModuleB();
  mB.featureDeps = ['A'];
  assert.throws(
    () => rebuildDerived({ logPath, journalPath, modules: [mA, mB] }),
    DependencyCycleError
  );

  // trainedAgainstSnapshotDeps participates in DAG acyclicity (CON-16).
  const tA = { name: 'TA', trainedAgainstSnapshotDeps: ['TB'], s2Derive: () => ({ features: {}, proposals: [] }) };
  const tB = { name: 'TB', featureDeps: ['TA'], s2Derive: () => ({ features: {}, proposals: [] }) };
  assert.throws(() => rebuildDerived({ logPath, journalPath, modules: [tA, tB] }), DependencyCycleError);

  const frozenA = deepFreeze(makeModuleA());
  rebuildDerived({ logPath, journalPath, modules: [frozenA] });
  assert.deepEqual(frozenA.initialParams, { stepSize: 1 });
});

test('Minimal S2 proposal arbitration rejects redline keys, activation writes and derivedBy mismatch', (t) => {
  const { logPath, journalPath } = setupFixedLAndJ(t);
  const badProposalsMod = {
    name: 'GoodMod',
    s2Derive({ event }) {
      return {
        features: { ok: true },
        proposals: [
          { targetEventId: event.id, key: 'SYSTEM_REDLINE', value: 'x', idempotencyKey: 'p1' },
          { targetEventId: event.id, key: 'k2', value: 'SYSTEM_REDLINE', idempotencyKey: 'p2' },
          { targetEventId: event.id, key: 'activation', value: 1, idempotencyKey: 'p3' },
          { targetEventId: event.id, key: 'k4', value: 'ok', idempotencyKey: 'p4', modifiesActivation: true },
          { targetEventId: event.id, key: 'k5', value: 'ok' },
          { derivedBy: 'OtherMod', targetEventId: event.id, key: 'k6', value: 'ok', idempotencyKey: 'p6' },
          { type: 'derived_tag', derivedBy: 'GoodMod', targetEventId: event.id, key: 'good.key', value: 'yes', idempotencyKey: `good-${event.id}` }
        ]
      };
    }
  };
  const res = rebuildDerived({ logPath, journalPath, modules: [badProposalsMod] });
  const tags = res.store.getCanonicalSnapshot().tags.filter((t) => t.derivedBy === 'GoodMod');
  assert.equal(tags.length, 6, 'only the single valid proposal per event across 6 events is admitted');
  assert.ok(tags.every((t) => t.derivedBy === 'GoodMod' && t.key === 'good.key'));
});
