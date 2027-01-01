import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ACTOR_ROLES,
  EVENT_VISIBILITIES,
  CONSENT_DOMAINS,
  EVENT_EXTENSION_FIELDS,
  normalizeEventDraft,
  assertMemoryEvent,
  computeEventId
} from '../src/schema/event.js';
import { createEventLog } from '../src/store/event-log.js';
import { stableStringify } from '../src/schema/canonical.js';
import {
  FOK_CALIBRATION_SCHEMA,
  FOK_CALIBRATION_REPORT_SCHEMA,
  computeFokCalibration,
  resolveFokAbstentionThreshold,
  computeFokAbstention,
  evaluateFokCalibration
} from '../src/workspace/fok.js';
import {
  LATERAL_INHIBITION_SCHEMA,
  isConstraintProtected,
  computeLateralSimilarity,
  arbitrateLateralInhibition
} from '../src/experimental/lateral-inhibition.js';
import { applyOnlineWriteSideToRecall } from '../src/experimental/online-write-side.js';
import { createRuntime } from '../src/runtime.js';
import { createClock } from '../src/clock.js';

const ISO = '2027-01-01T00:00:00.000Z';

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

function minimalDraft(extra = {}) {
  return {
    kind: 'claim',
    content: '配置 alpha = VALUE_1',
    signal_source: 'user_instruction',
    recorded_sim_time: ISO,
    scope: { project_id: 'proj_ext' },
    ...extra
  };
}

test('memory-event/v1 optional multi-agent and bi-temporal extensions have deterministic defaults and validation', () => {
  assert.deepEqual(ACTOR_ROLES, ['user', 'lead_agent', 'sub_agent', 'reviewer', 'system']);
  assert.deepEqual(EVENT_VISIBILITIES, ['private_agent', 'task_lease', 'team_shared']);
  assert.deepEqual(CONSENT_DOMAINS, ['local_only', 'repo_team', 'redacted_export']);
  assert.equal(EVENT_EXTENSION_FIELDS.length, 10);

  const draft = normalizeEventDraft(minimalDraft());
  assert.equal(draft.actorId, 'default_agent');
  assert.equal(draft.actorRole, 'lead_agent');
  assert.equal(draft.sessionId, 's_0');
  assert.equal(draft.parentSessionId, null);
  assert.equal(draft.visibility, 'team_shared');
  assert.equal(draft.leaseId, null);
  assert.deepEqual(draft.causalParents, []);
  assert.equal(draft.consentDomain, 'local_only');
  assert.equal(draft.eventTime, ISO);
  assert.equal(draft.ingestTime, ISO);

  const occurred = normalizeEventDraft(minimalDraft({
    occurred_sim_time: '2026-12-31T23:00:00.000Z',
    actorId: 'sub_7',
    actorRole: 'sub_agent',
    sessionId: 's_child',
    parentSessionId: 's_parent',
    visibility: 'private_agent',
    leaseId: 'lease_1',
    causalParents: ['evt_b', 'evt_a', 'evt_b'],
    consentDomain: 'repo_team',
    eventTime: '2026-12-31T22:00:00.000Z',
    ingestTime: '2027-01-01T00:01:00.000Z'
  }));
  assert.equal(occurred.actorId, 'sub_7');
  assert.equal(occurred.actorRole, 'sub_agent');
  assert.equal(occurred.sessionId, 's_child');
  assert.equal(occurred.parentSessionId, 's_parent');
  assert.equal(occurred.visibility, 'private_agent');
  assert.equal(occurred.leaseId, 'lease_1');
  assert.deepEqual(occurred.causalParents, ['evt_a', 'evt_b']);
  assert.equal(occurred.consentDomain, 'repo_team');
  assert.equal(occurred.eventTime, '2026-12-31T22:00:00.000Z');
  assert.equal(occurred.ingestTime, '2027-01-01T00:01:00.000Z');

  const defaultWithPrevious = normalizeEventDraft(minimalDraft(), { previousEventId: 'evt_prev' });
  assert.deepEqual(defaultWithPrevious.causalParents, ['evt_prev']);

  for (const bad of [
    minimalDraft({ actorRole: 'root' }),
    minimalDraft({ visibility: 'public' }),
    minimalDraft({ consentDomain: 'world' }),
    minimalDraft({ actorId: '' }),
    minimalDraft({ sessionId: '   ' }),
    minimalDraft({ leaseId: 5 }),
    minimalDraft({ causalParents: 'evt_a' }),
    minimalDraft({ eventTime: 'not-iso' }),
    minimalDraft({ ingestTime: '2027-01-01' })
  ]) {
    assert.throws(() => normalizeEventDraft(bad), /must be|requires/);
  }
});

test('EventLog links causalParents deterministically and preserves pre-extension legacy ledger bytes and replay hash', (t) => {
  const dir = tmpDir(t, 'cpn-m0164-ledger-');
  const logPath = path.join(dir, 'events.jsonl');
  const log = createEventLog({ filePath: logPath });
  const e1 = log.append(minimalDraft({ content: '第一条记录 alpha = VALUE_1' }));
  const e2 = log.append(minimalDraft({ content: '第二条记录 alpha = VALUE_2' }));
  assert.deepEqual(e1.causalParents, []);
  assert.deepEqual(e2.causalParents, [e1.id]);
  assert.equal(e1.actorId, 'default_agent');
  log.close();

  // Rewrite the same ledger in the pre-M0.1.6-4 memory-event/v1 shape (no extension fields).
  const lines = fs.readFileSync(logPath, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line));
  const legacyLines = lines.map((event) => {
    for (const field of EVENT_EXTENSION_FIELDS) delete event[field];
    assert.equal(assertMemoryEvent(event), true);
    return stableStringify(event);
  });
  const legacyBytes = `${legacyLines.join('\n')}\n`;
  fs.writeFileSync(logPath, legacyBytes, 'utf8');
  const legacyHash = createEventLog({ filePath: logPath }).computePrefixHash(legacyLines.length);

  const reopened = createEventLog({ filePath: logPath });
  const legacyRead = reopened.readAll();
  assert.equal(Object.hasOwn(legacyRead[0], 'actorId'), false);
  assert.equal(reopened.computePrefixHash(legacyLines.length), legacyHash);
  assert.equal(fs.readFileSync(logPath, 'utf8'), legacyBytes, 'opening/verifying legacy ledger must not mutate bytes');
  reopened.close();

  const rt = createRuntime({ rootDir: dir, clock: createClock(ISO), defaultProjectId: 'proj_ext', routerMode: 'auto' });
  t.after(() => rt.close());
  const before = rt.store.computeStateHash();
  assert.equal(rt.verifyReplayConsistency().consistent, true);
  assert.equal(fs.readFileSync(logPath, 'utf8'), legacyBytes, 'runtime replay must not rewrite old ledger bytes');

  const pushed = rt.pushTurn({
    text: '子 Agent 记录 alpha = VALUE_3',
    kind: 'claim',
    projectId: 'proj_ext',
    signal_source: 'user_instruction',
    actorId: 'sub_7',
    actorRole: 'sub_agent',
    sessionId: 's_child',
    parentSessionId: 's_0',
    visibility: 'task_lease',
    leaseId: 'lease_7',
    consentDomain: 'repo_team'
  });
  assert.equal(pushed.event.actorId, 'sub_7');
  assert.equal(pushed.event.visibility, 'task_lease');
  assert.equal(pushed.event.leaseId, 'lease_7');
  assert.equal(pushed.event.causalParents.includes(e2.id), true, 'new event causally follows last persisted legacy event');
  assert.notEqual(rt.store.computeStateHash(), before);
  assert.equal(rt.verifyReplayConsistency().consistent, true);
  const beforeSecond = rt.store.computeStateHash();
  rt.close();

  const rt2 = createRuntime({ rootDir: dir, clock: createClock(ISO), defaultProjectId: 'proj_ext', routerMode: 'auto' });
  t.after(() => rt2.close());
  assert.equal(rt2.store.computeStateHash(), beforeSecond);
  assert.equal(rt2.verifyReplayConsistency().consistent, true);
});

test('FOK calibration computes hand-verifiable ECE/Brier and abstention benefit under the default cost matrix', () => {
  const samples = [
    { score: 0.9, correct: true },
    { score: 0.8, correct: true },
    { score: 0.3, correct: false },
    { score: 0.2, passed: true }
  ];
  const calibration = computeFokCalibration(samples, { binCount: 2 });
  assert.equal(calibration.schema, FOK_CALIBRATION_SCHEMA);
  assert.equal(calibration.sampleCount, 4);
  assert.equal(calibration.meanConfidence, 0.55);
  assert.equal(calibration.meanAccuracy, 0.75);
  assert.equal(calibration.ece, 0.2);
  assert.equal(calibration.brier, 0.195);
  assert.equal(calibration.reliabilityCurve.length, 2);
  assert.equal(calibration.reliabilityCurve[0].count, 2);
  assert.equal(calibration.reliabilityCurve[0].meanConfidence, 0.25);
  assert.equal(calibration.reliabilityCurve[0].empiricalAccuracy, 0.5);
  assert.equal(calibration.reliabilityCurve[1].gap, 0.15);

  assert.equal(resolveFokAbstentionThreshold(), 0.6667);
  const abstention = computeFokAbstention(samples);
  assert.equal(abstention.threshold, 0.6667);
  assert.equal(abstention.thresholdSource, 'cost_matrix_bayes');
  assert.equal(abstention.answeredCount, 2);
  assert.equal(abstention.abstainedCount, 2);
  assert.equal(abstention.answeredAccuracy, 1);
  assert.equal(abstention.coverage, 0.5);
  assert.equal(abstention.overAbstentionRate, 0.3333);
  assert.equal(abstention.utility, 2);
  assert.equal(abstention.alwaysAnswerUtility, 1);
  assert.equal(abstention.abstentionBenefit, 1);
  assert.equal(abstention.benefitPerSample, 0.25);

  const report = evaluateFokCalibration(samples, { binCount: 2 });
  assert.equal(report.schema, FOK_CALIBRATION_REPORT_SCHEMA);
  assert.deepEqual(report.calibration, calibration);
  assert.deepEqual(report.abstention, abstention);

  const empty = evaluateFokCalibration([]);
  assert.equal(empty.calibration.ece, null);
  assert.equal(empty.calibration.brier, null);
  assert.equal(empty.abstention.coverage, null);
  assert.throws(() => computeFokCalibration([{ score: 1.2, correct: true }]), /score must be/);
  assert.throws(() => computeFokCalibration([{ score: 0.5 }]), /correct or passed/);
  assert.throws(() => resolveFokAbstentionThreshold({ rewardCorrect: 0, costWrong: 0 }), /must be positive/);
});

function lateralCandidate(id, score, content, extra = {}) {
  return { eventId: id, seq: Number(id.replace(/\D/g, '')) || 1, score, baseScore: score, content, trustTier: 'MODEL_INFERRED', kind: 'claim', ...extra };
}

test('EXP-17 lateral inhibition suppresses duplicates, protects constraints, throttles near neighbors and never writes back', () => {
  assert.equal(isConstraintProtected({ kind: 'redline', trustTier: 'SYSTEM_REDLINE', content: 'x' }), true);
  assert.equal(isConstraintProtected({ trustTier: 'USER_VERIFIED', content: '必须保留 alpha 配置' }), true);
  assert.equal(isConstraintProtected({ trustTier: 'MODEL_INFERRED', content: '必须保留 alpha 配置' }), false);
  assert.equal(isConstraintProtected({ trustTier: 'USER_VERIFIED', content: '普通状态 alpha = 1' }), false);
  assert.ok(computeLateralSimilarity(
    { content: 'alpha beta gamma', sparseKeys: ['topic:a', 'file:x'] },
    { content: 'alpha beta gamma delta', sparseKeys: ['topic:a', 'file:x'] }
  ) > computeLateralSimilarity(
    { content: 'alpha beta gamma', sparseKeys: ['topic:a', 'file:x'] },
    { content: 'alpha beta gamma delta', sparseKeys: ['topic:b', 'file:y'] }
  ));

  const candidates = [
    lateralCandidate('e1', 0.9, 'alpha beta gamma delta'),
    lateralCandidate('e2', 0.85, 'alpha beta gamma delta'),
    lateralCandidate('e3', 0.8, 'alpha beta gamma epsilon'),
    lateralCandidate('e4', 0.64, 'omega sigma tau')
  ];
  const snapshot = JSON.stringify(candidates);
  const result = arbitrateLateralInhibition(candidates, { lambda: 0.7, inhibitThreshold: 0.35, duplicateThreshold: 0.9 });
  assert.equal(JSON.stringify(candidates), snapshot, 'arbitration must not mutate input candidates');
  assert.equal(result.stats.schema, LATERAL_INHIBITION_SCHEMA);
  assert.equal(result.stats.suppressedCount, 1);
  assert.deepEqual(result.stats.suppressedEventIds, ['e2']);
  assert.equal(result.selected.length, 3);
  assert.equal(result.selected[0].eventId, 'e1');
  assert.equal(result.selected[1].eventId, 'e4', 'near-duplicate e3 is inhibited enough for distinct e4 to overtake it');
  assert.equal(result.selected[2].eventId, 'e3');
  const e3 = result.selected.find((c) => c.eventId === 'e3');
  assert.equal(e3.lateralMaxSimilarity, 0.6);
  assert.equal(e3.lateralInhibition, 0.3846);
  assert.equal(e3.lateralScore, 0.4446);
  assert.ok(result.stats.inhibitedCount >= 1);
  assert.ok(result.stats.rankShiftCount >= 1);

  const protectedSet = [
    lateralCandidate('p1', 0.9, '禁止覆盖配置 alpha beta', { trustTier: 'USER_VERIFIED' }),
    lateralCandidate('p2', 0.8, '禁止覆盖配置 alpha beta', { trustTier: 'USER_VERIFIED' }),
    lateralCandidate('p3', 0.7, '禁止覆盖配置 alpha beta', { kind: 'redline', trustTier: 'SYSTEM_REDLINE' })
  ];
  const protectedResult = arbitrateLateralInhibition(protectedSet);
  assert.equal(protectedResult.stats.suppressedCount, 0);
  assert.equal(protectedResult.stats.protectedCount, 3);
  assert.equal(protectedResult.stats.protectedRetainedCount, 3);
  assert.equal(protectedResult.selected.length, 3);
});

test('online write-side full lateral inhibition is opt-in and leaves legacy M0.1.6-3 MMR behavior unchanged', () => {
  const candidates = [
    lateralCandidate('e1', 0.9, 'alpha beta gamma delta'),
    lateralCandidate('e2', 0.85, 'alpha beta gamma delta'),
    lateralCandidate('e3', 0.8, 'alpha beta gamma epsilon'),
    lateralCandidate('e4', 0.64, 'omega sigma tau')
  ];
  const recallResult = { candidates, stats: { source: 'unit' } };
  const before = JSON.stringify(recallResult);
  const legacy = applyOnlineWriteSideToRecall(recallResult, { events: [], mmrEnabled: true });
  assert.equal(JSON.stringify(recallResult), before);
  assert.equal('mode' in legacy.stats.onlineWriteSide.mmr, false);
  assert.equal('lateralInhibition' in legacy.stats.onlineWriteSide.mmr, false);
  assert.equal(legacy.stats.onlineWriteSide.mmr.suppressedCount, 1);

  const full = applyOnlineWriteSideToRecall(recallResult, { events: [], mmrEnabled: true, lateralInhibitionEnabled: true });
  assert.equal(JSON.stringify(recallResult), before, 'full mode projection must remain read-only');
  assert.equal(full.stats.onlineWriteSide.mmr.mode, 'thresholded_lateral_inhibition');
  assert.equal(full.stats.onlineWriteSide.mmr.lateralInhibition.schema, LATERAL_INHIBITION_SCHEMA);
  assert.equal(full.stats.onlineWriteSide.mmr.suppressedCount, 1);
  assert.equal(full.candidates[0].eventId, 'e1');
  assert.equal(full.candidates[1].eventId, 'e4');
  assert.equal(full.candidates[2].eventId, 'e3');
  assert.equal(typeof full.candidates[0].mmrRank, 'number');
  assert.equal(typeof full.candidates[0].lateralRank, 'number');
  assert.equal(full.candidates[0].lateralProtected, false);

  assert.throws(() => applyOnlineWriteSideToRecall(recallResult, { events: [], lateralInhibitionEnabled: 'yes' }), /must be a boolean/);
  assert.throws(() => applyOnlineWriteSideToRecall(recallResult, { events: [], mmrInhibitThreshold: 0.95 }), /mmrInhibitThreshold/);
});
