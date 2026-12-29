import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClock } from '../src/clock.js';
import { createEventLog } from '../src/store/event-log.js';
import { createProposalJournal } from '../src/store/proposal-journal.js';
import { createDerivedStore, rebuildDerived } from '../src/store/derived-store.js';
import { computeEventId } from '../src/schema/event.js';
import { NonFiniteStateError, LedgerIntegrityError } from '../src/errors.js';

function setupDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return dir;
}

function buildFixedLedger(t, dir) {
  const log = createEventLog({ filePath: path.join(dir, 'events.jsonl') });
  t.after(() => log.close());
  const clock = createClock('2026-12-26T08:00:00.000Z');
  const base = (extra) => {
    clock.advance(15000);
    return {
      signal_source: 'user_instruction',
      recorded_sim_time: clock.nowIso(),
      scope: { project_id: 'repo_A' },
      ...extra
    };
  };

  const onlineStore = createDerivedStore();
  const push = (draft) => {
    const e = log.append(draft);
    onlineStore.applyEvent(e);
    return e;
  };

  push(base({ kind: 'episode', content: '普通事件一', encoding_gain: 0.8 }));
  const p = push(base({ kind: 'claim', content: '硬件不支持 FP16', sparseKeys: ['topic:hw'] }));
  const c1 = push(base({ kind: 'claim', content: '依赖 P 的 C1', provenance: { derivedFrom: [p.id] } }));
  push(base({ kind: 'claim', content: '依赖 C1 的 D1', provenance: { derivedFrom: [c1.id, p.id] } }));
  push(base({
    kind: 'failure_episode',
    content: '工具退出码 1：连接超时',
    signal_source: 'tool_exit_code',
    failure: {
      trigger_signature: 'sha256:deadbeef01',
      failure_source_kind: 'exit_code',
      observed_symptom: 'exit code 1',
      inferred_cause: null,
      scope_hash: 'sha256:scope01'
    }
  }));
  push(base({ kind: 'claim', content: '硬件已支持 FP16，以此为准', supersedesIds: [p.id], sparseKeys: ['topic:hw'] }));
  push(base({ kind: 'claim', content: '跨项目 B 的同键结论', scope: { project_id: 'repo_B' }, supersedesIds: [] }));
  push(base({ kind: 'claim', content: '跨分支 exp1 结论', branch_id: 'exp1', supersedesIds: [] }));
  push(base({ kind: 'episode', content: '低显著弱线索 episode', encoding_gain: 0.1, sparseKeys: ['topic:weak'] }));

  return { logPath: log.filePath, onlineStore };
}

test('CON-14: online derived state hash equals deterministic rebuild hash with missing or 0-byte Journal', (t) => {
  const dir = setupDir(t, 'cpn-replay-');
  const { logPath, onlineStore } = buildFixedLedger(t, dir);
  const hash1 = onlineStore.computeStateHash();

  // Case A: Journal file does not exist.
  const missingJournal = path.join(dir, 'does-not-exist-journal.jsonl');
  const resA = rebuildDerived({ logPath, journalPath: missingJournal });
  assert.equal(resA.eventsProcessed, 9);
  assert.equal(resA.journalAppliedCount, 0);
  assert.equal(resA.hash, hash1);
  assert.deepEqual(resA.store.getCanonicalSnapshot(), onlineStore.getCanonicalSnapshot());

  // Case B: explicit 0-byte empty Journal file.
  const emptyJournalPath = path.join(dir, 'proposal-journal.jsonl');
  const journal = createProposalJournal({ filePath: emptyJournalPath });
  journal.close();
  assert.equal(fs.statSync(emptyJournalPath).size, 0);
  const resB = rebuildDerived({ logPath, journalPath: emptyJournalPath });
  assert.equal(resB.hash, hash1);

  // Case C: discard derived store, re-replay from scratch, and copy ledger to a second directory.
  const resC = rebuildDerived({ logPath, journalPath: emptyJournalPath });
  assert.equal(resC.hash, hash1);
  const secondDir = setupDir(t, 'cpn-replay-copy-');
  const copiedLog = path.join(secondDir, 'events.jsonl');
  fs.copyFileSync(logPath, copiedLog);
  const resD = rebuildDerived({ logPath: copiedLog, journalPath: path.join(secondDir, 'none.jsonl') });
  assert.equal(resD.hash, hash1);
});

test('DerivedStore rejects non-finite state values and normalizes -0 equal to 0', (t) => {
  const dir = setupDir(t, 'cpn-nonfinite-');
  const { logPath } = buildFixedLedger(t, dir);
  const baseStore = rebuildDerived({ logPath }).store;
  const targetId = baseStore.getCanonicalSnapshot().states[0].eventId;

  const nanStore = rebuildDerived({ logPath }).store;
  nanStore.states.get(targetId).activation = Number.NaN;
  assert.throws(() => nanStore.computeStateHash(), NonFiniteStateError);

  const infStore = rebuildDerived({ logPath }).store;
  infStore.states.get(targetId).activation = Infinity;
  assert.throws(() => infStore.computeStateHash(), NonFiniteStateError);

  const negZeroStore = rebuildDerived({ logPath }).store;
  negZeroStore.states.get(targetId).activation = -0;
  const posZeroStore = rebuildDerived({ logPath }).store;
  posZeroStore.states.get(targetId).activation = 0;
  assert.equal(negZeroStore.computeStateHash(), posZeroStore.computeStateHash());
});

test('rebuildDerived refuses corrupt ledgers (seq discontinuity, content tamper, truncated tail)', (t) => {
  const dir = setupDir(t, 'cpn-corrupt-');
  const { logPath } = buildFixedLedger(t, dir);
  const original = fs.readFileSync(logPath, 'utf8');

  // 1. seq discontinuity with recomputed id (isolates seq continuity check).
  const seqDir = setupDir(t, 'cpn-corrupt-seq-');
  const seqFile = path.join(seqDir, 'events.jsonl');
  const lines = original.trimEnd().split('\n');
  const third = JSON.parse(lines[2]);
  third.seq = 99;
  third.id = computeEventId({
    seq: third.seq,
    branch_id: third.branch_id,
    perspective_id: third.perspective_id,
    content: third.content,
    recorded_sim_time: third.recorded_sim_time
  });
  const seqLines = [...lines];
  seqLines[2] = JSON.stringify(third);
  fs.writeFileSync(seqFile, `${seqLines.join('\n')}\n`, 'utf8');
  assert.throws(() => rebuildDerived({ logPath: seqFile }), LedgerIntegrityError);

  // 2. Content tamper without recomputing id.
  const tamperDir = setupDir(t, 'cpn-corrupt-tamper-');
  const tamperFile = path.join(tamperDir, 'events.jsonl');
  const tLines = [...lines];
  const second = JSON.parse(tLines[1]);
  second.content = '篡改正文';
  tLines[1] = JSON.stringify(second);
  fs.writeFileSync(tamperFile, `${tLines.join('\n')}\n`, 'utf8');
  assert.throws(() => rebuildDerived({ logPath: tamperFile }), LedgerIntegrityError);

  // 3. Truncated final line without LF closure.
  const truncDir = setupDir(t, 'cpn-corrupt-trunc-');
  const truncFile = path.join(truncDir, 'events.jsonl');
  fs.writeFileSync(truncFile, original.slice(0, original.length - 15), 'utf8');
  assert.throws(() => rebuildDerived({ logPath: truncFile }), LedgerIntegrityError);
});
