import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventLog, createEventLog } from '../src/store/event-log.js';
import { createClock } from '../src/clock.js';
import { computeEventId } from '../src/schema/event.js';
import { sha256Hex, stableStringify } from '../src/schema/canonical.js';
import { LedgerIntegrityError } from '../src/errors.js';

const START = '2026-12-26T00:00:00.000Z';

function withTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return dir;
}

function makeDraft(clock, index, extra = {}) {
  clock.advance(1000);
  return {
    kind: 'episode',
    content: `事件 ${index}`,
    signal_source: 'user_instruction',
    recorded_sim_time: clock.nowIso(),
    scope: { project_id: index % 2 === 0 ? 'repo_A' : 'repo_B' },
    ...extra
  };
}

test('EventLog appends seq 1..10, assigns deterministic ids and filters readAll by scope', (t) => {
  const dir = withTempDir(t, 'cpn-log-');
  const log = createEventLog({ filePath: path.join(dir, 'events.jsonl') });
  t.after(() => log.close());
  const clock = createClock(START);

  for (let i = 0; i < 10; i += 1) {
    const draft = makeDraft(clock, i, {
      branch_id: i < 6 ? 'main' : 'exp1',
      perspective_id: i % 3 === 0 ? 'perspA' : 'global'
    });
    const ev = log.append(draft);
    assert.equal(ev.seq, i + 1);
    assert.match(ev.id, /^evt_[0-9a-f]{16}$/);
    assert.equal(ev.id, computeEventId({ ...draft, seq: ev.seq }));
  }
  assert.equal(log.getLastSeq(), 10);

  const all = log.readAll();
  assert.equal(all.length, 10);
  assert.deepEqual(all.map((e) => e.seq), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(log.readAll({ branchId: 'exp1' }).every((e) => e.branch_id === 'exp1'));
  assert.deepEqual(log.readAll({ branchId: 'exp1' }).map((e) => e.seq), [7, 8, 9, 10]);
  assert.ok(log.readAll({ perspectiveId: 'perspA' }).every((e) => e.perspective_id === 'perspA'));
  assert.ok(log.readAll({ projectId: 'repo_B' }).every((e) => e.scope.project_id === 'repo_B'));
  assert.deepEqual(log.readAll({ projectId: 'repo_A', branchId: 'main' }).map((e) => e.seq), [1, 3, 5]);
  assert.deepEqual(log.readAll({ maxSeq: 3 }).map((e) => e.seq), [1, 2, 3]);

  // Returned events are frozen deep clones: tampering cannot pollute stored data.
  const first = all[0];
  assert.equal(Object.isFrozen(first), true);
  assert.throws(() => {
    first.content = 'tampered in memory';
  });
  assert.equal(log.readAll()[0].content, '事件 0');

  log.close();
  const reopened = createEventLog({ filePath: path.join(dir, 'events.jsonl') });
  t.after(() => reopened.close());
  assert.deepEqual(reopened.readAll(), all);
  const next = reopened.append(makeDraft(clock, 99));
  assert.equal(next.seq, 11);
  assert.equal(reopened.getLastSeq(), 11);
});

test('computePrefixHash chain formula, key-order independence and bounds', (t) => {
  const dir = withTempDir(t, 'cpn-prefix-');
  const log = createEventLog({ filePath: path.join(dir, 'events.jsonl') });
  const clock = createClock(START);
  t.after(() => log.close());
  for (let i = 1; i <= 5; i += 1) log.append(makeDraft(clock, i));

  assert.equal(log.computePrefixHash(0), '0'.repeat(64));
  const h3 = log.computePrefixHash(3);
  const h5 = log.computePrefixHash(5);
  assert.equal(h3, log.computePrefixHash(3));
  assert.notEqual(h3, h5);

  // Recompute chain from JSON-parsed events with keys deliberately reordered.
  const lines = fs.readFileSync(log.filePath, 'utf8').trimEnd().split('\n');
  const reversed = lines.map((line) => {
    const obj = JSON.parse(line);
    const flipped = {};
    for (const key of Object.keys(obj).reverse()) flipped[key] = obj[key];
    return JSON.stringify(flipped);
  });
  let manual = '0'.repeat(64);
  for (let i = 0; i < 5; i += 1) {
    // Normalization via parse/stringify reordering yields identical canonical bytes.
    manual = sha256Hex(`${manual}:${sha256Hex(stableStringify(JSON.parse(reversed[i])))}`);
  }
  assert.equal(h5, manual);
  assert.throws(() => log.computePrefixHash(6), Error);
  assert.throws(() => log.computePrefixHash(-1), Error);
});

test('EventLog rejects unterminated tail on open and recovers via recoverTruncatedTail()', (t) => {
  const dir = withTempDir(t, 'cpn-tail-');
  const file = path.join(dir, 'events.jsonl');
  const log = createEventLog({ filePath: file });
  const clock = createClock(START);
  for (let i = 1; i <= 3; i += 1) log.append(makeDraft(clock, i));
  log.close();

  const tailFragment = '{"schema":"memory-event/v1","kind":"episode"';
  fs.appendFileSync(file, tailFragment, 'utf8');
  assert.throws(() => createEventLog({ filePath: file }), LedgerIntegrityError);

  // Static file-level recovery works even when constructor refuses to open the file.
  const { discardedBytes } = EventLog.recoverTruncatedTail({ filePath: file });
  assert.equal(discardedBytes, Buffer.byteLength(tailFragment, 'utf8'));

  const reopen = createEventLog({ filePath: file });
  t.after(() => reopen.close());
  assert.equal(reopen.getLastSeq(), 3);
  assert.equal(reopen.readAll().length, 3);
  assert.equal(fs.readFileSync(file, 'utf8').endsWith('\n'), true);
  assert.equal(reopen.verifyIntegrity(), true);
});

test('EventLog detects content tampering without id recomputation via constructor and verifyIntegrity', (t) => {
  const dir = withTempDir(t, 'cpn-tamper-');
  const file = path.join(dir, 'events.jsonl');
  const log = createEventLog({ filePath: file });
  const clock = createClock(START);
  for (let i = 1; i <= 4; i += 1) log.append(makeDraft(clock, i));

  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const obj = JSON.parse(lines[1]);
  obj.content = '被手工篡改的内容但 id 未重算';
  lines[1] = JSON.stringify(obj);
  fs.writeFileSync(file, lines.join('\n'), 'utf8');

  assert.throws(() => log.verifyIntegrity(), LedgerIntegrityError);
  log.close();
  assert.throws(() => createEventLog({ filePath: file }), LedgerIntegrityError);
});
