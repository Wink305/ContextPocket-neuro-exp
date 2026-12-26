import test from 'node:test';
import assert from 'node:assert/strict';
import { createGoalTracker, GoalTracker, GOAL_SPARSE_KEY } from '../src/router/goal-tracker.js';
import { createClock } from '../src/clock.js';
import { normalizeEventDraft, computeEventId } from '../src/schema/event.js';
import { ContractValidationError } from '../src/errors.js';

function synthEvent(seq, overrides = {}) {
  const draft = normalizeEventDraft({
    kind: 'claim',
    signal_source: 'user_instruction',
    scope: { project_id: 'repo_A' },
    branch_id: 'main',
    content: '目标内容',
    recorded_sim_time: new Date(Date.parse('2026-12-26T00:00:00.000Z') + seq * 60000).toISOString(),
    ...overrides
  });
  return { ...draft, seq, id: computeEventId({ seq, ...draft }) };
}

test('GoalTracker scopes goals by (project_id, branch_id) and survives AB-AC context switches', () => {
  const gt = createGoalTracker({ defaultProjectId: 'repo_A' });
  assert.ok(gt instanceof GoalTracker);

  gt.setGoal('任务 A：优化连接池', { projectId: 'repo_A', sparseKeys: ['topic:pool', 'topic:pool'] });
  gt.setGoal('任务 B：整理周报', { projectId: 'repo_B', sparseKeys: ['topic:report'] });
  gt.setGoal('分支实验目标', { projectId: 'repo_A', branchId: 'exp1' });

  assert.equal(gt.getActiveGoal().text, '分支实验目标');

  // Switch back to scope A main branch: original goal A is intact (not overwritten by B or exp1).
  const backA = gt.switchContext({ projectId: 'repo_A', branchId: 'main' });
  assert.equal(backA.text, '任务 A：优化连接池');
  assert.deepEqual(backA.sparseKeys, ['topic:pool']);
  assert.equal(backA.version, 1);

  const list = gt.listGoals();
  assert.equal(list.length, 3);
  assert.deepEqual(list.map((g) => g.text).sort(), ['任务 A：优化连接池', '任务 B：整理周报', '分支实验目标'].sort());
  assert.ok(Object.isFrozen(list[0]));
});

test('GoalTracker records explicit goal replacements and uses only simTime or injected clock', () => {
  const gt = createGoalTracker();
  assert.throws(() => gt.getGoal(), ContractValidationError);
  assert.throws(() => gt.setGoal('   ', { projectId: 'repo_A' }), ContractValidationError);

  const clock = createClock('2026-12-26T08:00:00.000Z');
  const clockBefore = clock.nowMs();
  const gtClock = createGoalTracker({ clock });
  const r1 = gtClock.setGoal('第一版目标', { projectId: 'repo_A' });
  assert.equal(r1.updatedSimTime, '2026-12-26T08:00:00.000Z');
  assert.equal(clock.nowMs(), clockBefore, 'GoalTracker must not advance or read wall clock');

  // No clock and no simTime -> null timestamp, never system wall time.
  const noClock = createGoalTracker();
  const noTime = noClock.setGoal('无时钟目标', { projectId: 'repo_A' });
  assert.equal(noTime.updatedSimTime, null);

  // Same text re-set keeps history empty; text replacement appends frozen history entry.
  noClock.setGoal('无时钟目标', { projectId: 'repo_A', simTime: '2026-12-26T09:00:00+08:00' });
  assert.equal(noClock.history.length, 0);
  assert.equal(noClock.getGoal({ projectId: 'repo_A' }).updatedSimTime, '2026-12-26T01:00:00.000Z');

  noClock.setGoal('第二版目标', { projectId: 'repo_A', simTime: '2026-12-26T02:00:00.000Z' });
  assert.equal(noClock.getGoal({ projectId: 'repo_A' }).version, 3);
  assert.equal(noClock.history.length, 1);
  assert.equal(noClock.history[0].previousText, '无时钟目标');
  assert.equal(noClock.history[0].nextText, '第二版目标');
  assert.ok(Object.isFrozen(noClock.history[0]));

  assert.throws(() => noClock.setGoal('坏时间', { projectId: 'repo_A', simTime: 'not-a-date' }), ContractValidationError);
});

test('GoalTracker deterministic ledger applyEvent is idempotent and rebuildable via reset', () => {
  const gt = createGoalTracker();
  const nonGoal = synthEvent(1, { content: '普通事实', sparseKeys: ['topic:other'] });
  const goalEvt1 = synthEvent(2, {
    content: '完成数据库迁移',
    sparseKeys: [GOAL_SPARSE_KEY, 'topic:db'],
    recorded_sim_time: '2026-12-26T10:00:00.000Z'
  });
  const goalEvt2 = synthEvent(3, {
    content: '改为完成缓存迁移',
    sparseKeys: [GOAL_SPARSE_KEY, 'topic:cache'],
    scope: { project_id: 'repo_A' },
    recorded_sim_time: '2026-12-26T11:00:00.000Z'
  });

  assert.equal(gt.applyEvent(nonGoal), null);
  gt.applyEvent(goalEvt1);
  gt.applyEvent(goalEvt1); // duplicate replay of same event id must be a no-op
  assert.equal(gt.getGoal({ projectId: 'repo_A' }).version, 1);
  assert.equal(gt.history.length, 0);

  gt.applyEvent(goalEvt2);
  assert.equal(gt.getGoal({ projectId: 'repo_A' }).text, '改为完成缓存迁移');
  assert.equal(gt.getGoal({ projectId: 'repo_A' }).updatedSimTime, '2026-12-26T11:00:00.000Z');
  assert.equal(gt.getGoal({ projectId: 'repo_A' }).sourceEventId, goalEvt2.id);
  assert.equal(gt.history.length, 1);

  // Rebuild from event stream after reset yields identical state.
  const rebuilt = createGoalTracker();
  for (const e of [nonGoal, goalEvt1, goalEvt1, goalEvt2]) rebuilt.applyEvent(e);
  assert.deepEqual(rebuilt.getGoal({ projectId: 'repo_A' }), gt.getGoal({ projectId: 'repo_A' }));
  assert.deepEqual(rebuilt.listGoals(), gt.listGoals());

  gt.reset();
  assert.equal(gt.getActiveGoal(), null);
  assert.equal(gt.listGoals().length, 0);
  assert.equal(gt.history.length, 0);
});
