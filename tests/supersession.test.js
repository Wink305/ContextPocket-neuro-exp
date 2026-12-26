import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEventLog } from '../src/store/event-log.js';
import { createDerivedStore } from '../src/store/derived-store.js';
import { createClock } from '../src/clock.js';

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpn-sup-'));
  const log = createEventLog({ filePath: path.join(dir, 'events.jsonl') });
  t.after(() => {
    log.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return { log, clock: createClock('2026-12-26T10:00:00.000Z'), store: createDerivedStore() };
}

function claim(clock, content, extra = {}) {
  clock.advance(10000);
  return {
    kind: 'claim',
    content,
    signal_source: 'user_instruction',
    trustTier: 'USER_VERIFIED',
    recorded_sim_time: clock.nowIso(),
    scope: { project_id: 'repo_A' },
    sparseKeys: ['topic:hw.fp16'],
    ...extra
  };
}

test('SUPERSEDES closes derived window and cascades without mutating ledger bytes; explicit and verb modes', (t) => {
  const { log, clock, store } = setup(t);
  const pEv = log.append(claim(clock, '目标硬件不支持 FP16'));
  const p2Ev = log.append(claim(clock, '目标硬件现在支持 FP16，以此为准。', { supersedesIds: [pEv.id] }));
  // Explicit P3 via verb-only auto detection on a separate topic key.
  const a1 = log.append(claim(clock, '批大小设为 16', { sparseKeys: ['topic:batch'], supersedesIds: [] }));
  const a2 = log.append(claim(clock, '批大小改为 32，后续以此为准', { sparseKeys: ['topic:batch'] }));

  const bytesBefore = fs.readFileSync(log.filePath);
  store.applyEvent(pEv);
  store.applyEvent(p2Ev);
  store.applyEvent(a1);
  store.applyEvent(a2);
  const bytesAfter = fs.readFileSync(log.filePath);

  // Ledger originals never modified by derived supersession operations.
  assert.equal(Buffer.compare(bytesBefore, bytesAfter), 0);

  const pState = store.getState(pEv.id);
  assert.equal(pState.status, 'superseded');
  assert.equal(pState.supersededBy, p2Ev.id);
  assert.equal(pState.effectiveValidTo, p2Ev.recorded_sim_time);
  assert.equal(store.getState(a1.id).status, 'superseded');
  assert.equal(store.getState(a1.id).supersededBy, a2.id);

  // Historical time-slice query vs current time query.
  const beforeP2 = new Date(Date.parse(p2Ev.recorded_sim_time) - 5000).toISOString();
  const historical = store.queryStates({ projectId: 'repo_A', querySimTime: beforeP2 });
  assert.ok(historical.some((s) => s.eventId === pEv.id));
  assert.ok(!historical.some((s) => s.eventId === p2Ev.id));

  const current = store.queryStates({ projectId: 'repo_A', querySimTime: clock.nowIso() });
  assert.ok(!current.some((s) => s.eventId === pEv.id), 'superseded P must not appear in current valid window');
  assert.ok(current.some((s) => s.eventId === p2Ev.id));
});

test('Low-trust supersede is recorded as conflict without changing target status', (t) => {
  const { log, clock, store } = setup(t);
  const p = log.append(claim(clock, '硬件不支持 FP16'));
  store.applyEvent(p);

  const lowTrust = log.append(claim(clock, '听说不支持改为支持', {
    signal_source: 'assistant_inference',
    trustTier: 'MODEL_INFERRED',
    supersedesIds: [p.id]
  }));
  const beforeConflicts = store.conflicts.length;
  store.applyEvent(lowTrust);

  assert.equal(store.getState(p.id).status, 'active');
  assert.equal(store.getState(p.id).supersededBy, null);
  assert.equal(store.conflicts.length, beforeConflicts + 1);
  assert.equal(store.conflicts.at(-1).sourceId, lowTrust.id);
  assert.equal(store.conflicts.at(-1).targetId, p.id);
});

test('Cross-project, cross-branch and cross-perspective explicit supersedesIds are rejected as conflicts', (t) => {
  const { log, clock, store } = setup(t);
  const p = log.append(claim(clock, '项目 A 的基准阈值'));
  store.applyEvent(p);

  const crossProject = log.append(claim(clock, '试图推翻项目 A', {
    scope: { project_id: 'repo_B' },
    supersedesIds: [p.id]
  }));
  const crossBranch = log.append(claim(clock, '分支 exp1 试图推翻 main', {
    branch_id: 'exp1',
    supersedesIds: [p.id]
  }));
  const crossPerspective = log.append(claim(clock, '其他角色视角试图覆盖', {
    perspective_id: 'agent_2',
    supersedesIds: [p.id]
  }));

  for (const ev of [crossProject, crossBranch, crossPerspective]) store.applyEvent(ev);

  assert.equal(store.getState(p.id).status, 'active');
  assert.equal(store.conflicts.filter((c) => c.targetId === p.id).length, 3);
  const p2 = log.append(claim(clock, '不存在目标推翻'));
  void p2;
});
