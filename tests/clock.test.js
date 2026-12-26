import test from 'node:test';
import assert from 'node:assert/strict';
import { createClock } from '../src/clock.js';
import { ContractValidationError } from '../src/errors.js';

const START = '2026-12-26T10:00:00.000Z';

test('clock: nowMs and nowIso are consistent and ISO formatted', () => {
  const clock = createClock(START);
  assert.equal(clock.nowMs(), Date.parse(START));
  assert.equal(clock.nowIso(), START);
  assert.equal(new Date(clock.nowMs()).toISOString(), clock.nowIso());
});

test('clock: advance returns the new integer millisecond value and applies rounding rule', () => {
  const clock = createClock(START);
  const base = clock.nowMs();
  assert.equal(clock.advance(60000), base + 60000);
  assert.equal(clock.nowIso(), '2026-12-26T10:01:00.000Z');
  // Fixed rounding rule is Math.round on accumulated milliseconds.
  assert.equal(clock.advance(0.6), base + 60001);
});

test('clock: negative advance and backwards setSimTime throw ContractValidationError', () => {
  const clock = createClock(START);
  clock.advance(1000);
  assert.throws(() => clock.advance(-1), ContractValidationError);
  assert.throws(() => clock.advance(Number.NaN), ContractValidationError);
  assert.throws(() => clock.advance(Infinity), ContractValidationError);
  assert.throws(() => clock.setSimTime('2026-12-26T10:00:00.999Z'), ContractValidationError);
  // Equal timestamp is monotonic non-decreasing and allowed.
  assert.equal(clock.setSimTime(clock.nowIso()), clock.nowMs());
  clock.setSimTime('2026-12-26T10:00:05Z');
  assert.equal(clock.nowIso(), '2026-12-26T10:00:05.000Z');
});

test('clock: two independent instances with identical advance sequences agree exactly', () => {
  const a = createClock(START);
  const b = createClock(START);
  for (const step of [0, 1, 999, 12345, 3600000, 86400000]) {
    assert.equal(a.advance(step), b.advance(step));
    assert.equal(a.nowIso(), b.nowIso());
  }
  assert.throws(() => createClock('not-an-iso-date'), ContractValidationError);
  assert.throws(() => createClock(), ContractValidationError);
});
