import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeEventDraft, computeEventId } from '../src/schema/event.js';
import { createBaselineB3 } from '../harness/baselines/bm25-state-table.js';
import {
  extractControlledStructuralSlots,
  createPatternCompleter,
  createEncodingSpecificityMatcher
} from '../src/experimental/structural-bridge.js';
import { applyOnlineWriteSideToRecall } from '../src/experimental/online-write-side.js';
import { createRuntime } from '../src/runtime.js';
import { createClock } from '../src/clock.js';

const BASE_MS = Date.parse('2026-12-31T00:00:00.000Z');

function makeEvent(seq, fields = {}) {
  const { project_id = 'proj_x', ...rest } = fields;
  const draft = normalizeEventDraft({
    kind: 'claim',
    content: 'unit event',
    signal_source: 'user_instruction',
    recorded_sim_time: new Date(BASE_MS + seq * 60000).toISOString(),
    ...rest,
    scope: { project_id }
  });
  return { ...draft, seq, id: computeEventId({ seq, ...draft }) };
}

function makeFailure(seq, sparseKeys, timeIso) {
  return makeEvent(seq, {
    kind: 'failure_episode',
    signal_source: 'tool_exit_code',
    trustTier: 'USER_VERIFIED',
    content: 'signal_source=tool_exit_code outcome=failure exit_code=1 command=relayctl',
    recorded_sim_time: timeIso,
    sparseKeys,
    failure: {
      trigger_signature: 'sha256:trigger',
      failure_source_kind: 'exit_code',
      observed_symptom: 'process exited with code 1',
      inferred_cause: null,
      scope_hash: 'sha256:scope'
    }
  });
}

function entriesFor(events, statuses) {
  return events.map((event) => ({ event, state: { status: statuses[event.id] || 'active' } }));
}

test('Baseline-B3 file is <=150 lines and baseline isolates project/branch/perspective scope', () => {
  const b3Path = new URL('../harness/baselines/bm25-state-table.js', import.meta.url);
  const lineCount = fs.readFileSync(b3Path, 'utf8').trimEnd().split('\n').length;
  assert.ok(lineCount <= 150, `B3 must stay <=150 lines, got ${lineCount}`);

  const b3 = createBaselineB3({ budgetTokens: 4096 });
  b3.pushObservation({ eventId: 'a1', projectId: 'proj_A', branchId: 'main', perspectiveId: 'global', text: 'diag.knob = value_A', signalSource: 'user_instruction' });
  b3.pushObservation({ eventId: 'a2', projectId: 'proj_A', branchId: 'exp', perspectiveId: 'global', text: 'diag.knob = value_branch', signalSource: 'user_instruction' });
  b3.pushObservation({ eventId: 'b1', projectId: 'proj_B', branchId: 'main', perspectiveId: 'global', text: 'diag.knob = value_B', signalSource: 'user_instruction' });
  const ctxA = b3.buildContext({ query: 'diag.knob value_A', projectId: 'proj_A', branchId: 'main', perspectiveId: 'global' });
  assert.ok(ctxA.contextXml.includes('value_A'));
  assert.equal(ctxA.contextXml.includes('value_branch'), false);
  assert.equal(ctxA.contextXml.includes('value_B'), false);
  assert.ok(ctxA.tokenCount <= 4096);
  assert.ok(ctxA.contextXml.includes('<state_table variant="B3-BM25+StateTable"'));
  const ctxB = b3.buildContext({ query: 'diag.knob value_B', projectId: 'proj_B' });
  assert.ok(ctxB.contextXml.includes('value_B'));
  assert.equal(ctxB.contextXml.includes('value_A'), false);

  const tiny = createBaselineB3({ budgetTokens: 128 });
  tiny.pushObservation({ eventId: 't1', projectId: 'proj_T', text: `diag.knob = ${'v'.repeat(400)}`, signalSource: 'user_instruction' });
  const tinyCtx = tiny.buildContext({ query: 'diag.knob', projectId: 'proj_T' });
  assert.ok(tinyCtx.tokenCount <= 128, 'baseline must respect budget cap');
});

test('controlled structural slots only accept task/stage/tool/action with non-empty names', () => {
  assert.deepEqual(
    extractControlledStructuralSlots(['tool:relayctl', 'topic:x', 'task:', 'stage:post', 'action:verify', 'error:E1', 'task:relay', 'tool:relayctl']),
    ['action:verify', 'stage:post', 'task:relay', 'tool:relayctl']
  );
});

test('PatternCompleter two-hop bridge requires shared controlled slots, prior candidate and post-failure query', () => {
  const clue = makeEvent(1, {
    kind: 'episode',
    encoding_gain: 0.15,
    recorded_sim_time: new Date(BASE_MS + 5 * 60000).toISOString(),
    sparseKeys: ['topic:t1', 'task:relay', 'stage:post', 'tool:relayctl']
  });
  const decoy = makeEvent(2, {
    kind: 'episode',
    encoding_gain: 0.15,
    recorded_sim_time: new Date(BASE_MS + 6 * 60000).toISOString(),
    sparseKeys: ['entity:decoy', 'tool:relayctl']
  });
  const failure = makeFailure(3, ['error:E1', 'task:relay', 'stage:post', 'tool:relayctl'], new Date(BASE_MS + 10 * 60000).toISOString());
  const entries = entriesFor([clue, decoy, failure], { [clue.id]: 'latent', [decoy.id]: 'latent' });
  const scope = { project_id: 'proj_x', branch_id: 'main', perspective_id: 'global' };

  const pc = createPatternCompleter({ getScopedEntries: () => entries, minSharedSlots: 2 });
  const snapshot = {
    query: 'diag.gain topic:t1 task:relay',
    scope,
    simTime: new Date(BASE_MS + 20 * 60000).toISOString(),
    candidates: []
  };
  const proposals = pc.module.s3Rerank(snapshot);
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].eventId, clue.id);
  assert.equal(proposals[0].bridgeDepth, 2);
  assert.equal(proposals[0].queryTimePromotion, true);
  assert.equal(proposals[0].bridgeClass, 'l2_structural_two_hop');
  assert.equal(proposals[0].priorScore01, 0.7);
  assert.deepEqual(proposals[0].structuralSlots, ['stage:post', 'task:relay', 'tool:relayctl']);
  assert.equal(pc.getTelemetry().matched, 1);

  const beforeFailure = pc.module.s3Rerank({ ...snapshot, simTime: new Date(BASE_MS + 6 * 60000).toISOString() });
  assert.equal(beforeFailure.length, 0, 'no bridge before the failure event happens');

  const placebo = createPatternCompleter({ getScopedEntries: () => entries, minSharedSlots: 2, scrambleSignature: true });
  assert.equal(placebo.module.s3Rerank(snapshot).length, 0, 'scrambled signature placebo cannot match');
  assert.ok(placebo.getTelemetry().placeboScrambled > 0);

  const otherScope = { project_id: 'proj_y', branch_id: 'main', perspective_id: 'global' };
  assert.equal(pc.module.s3Rerank({ ...snapshot, scope: otherScope }).length, 0, 'scope context must match');

  const laterFailureSnapshot = pc.module.s3Rerank({
    ...snapshot,
    candidates: [{ eventId: clue.id, baseScore: 0.5, score: 0.5, status: 'active', trustTier: 'USER_VERIFIED', sparseKeys: [] }]
  });
  assert.equal(laterFailureSnapshot.length, 0, 'already-in-pool candidate is not injected again');
});

test('EncodingSpecificityMatcher requires the same hour bucket as the failure; placebo cannot match', () => {
  const clue = makeEvent(1, {
    kind: 'episode',
    encoding_gain: 0.15,
    recorded_sim_time: '2026-12-31T23:50:00.000Z',
    sparseKeys: ['topic:t2', 'task:relay', 'stage:post', 'tool:relayctl']
  });
  const failure = makeFailure(3, ['error:E2', 'task:relay', 'stage:post', 'tool:relayctl'], '2027-01-01T00:10:00.000Z');
  const entries = entriesFor([clue, failure], { [clue.id]: 'latent' });
  const scope = { project_id: 'proj_x', branch_id: 'main', perspective_id: 'global' };
  const snapshot = {
    query: 'diag.gain task:relay',
    scope,
    simTime: '2027-01-01T00:20:00.000Z',
    candidates: []
  };
  const es = createEncodingSpecificityMatcher({ getScopedEntries: () => entries, minSharedSlots: 2 });
  assert.equal(es.module.s3Rerank(snapshot).length, 0, 'different hour bucket must not match even within 30 minutes');

  const sameBucketClue = makeEvent(1, {
    kind: 'episode',
    encoding_gain: 0.15,
    recorded_sim_time: '2027-01-01T00:06:00.000Z',
    sparseKeys: ['topic:t2', 'task:relay', 'stage:post', 'tool:relayctl']
  });
  const sameEntries = entriesFor([sameBucketClue, failure], { [sameBucketClue.id]: 'latent' });
  const esSame = createEncodingSpecificityMatcher({ getScopedEntries: () => sameEntries, minSharedSlots: 2 });
  const out = esSame.module.s3Rerank(snapshot);
  assert.equal(out.length, 1);
  assert.equal(out[0].eventId, sameBucketClue.id);
  assert.equal(out[0].bridgeClass, 'encoding_specificity_context');

  const esPlacebo = createEncodingSpecificityMatcher({ getScopedEntries: () => sameEntries, minSharedSlots: 2, scrambleSignature: true });
  assert.equal(esPlacebo.module.s3Rerank(snapshot).length, 0);
});

test('runtime structural bridge promotes latent clue only after failure and never writes derived state', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-m0163-sb-'));
  const clock = createClock('2026-05-01T00:00:00.000Z');
  let rt;
  const helper = createPatternCompleter({
    getScopedEntries: (scope) => {
      const out = [];
      for (const event of rt.store.eventsById.values()) {
        if (event.scope.project_id === scope.project_id && event.branch_id === scope.branch_id && event.perspective_id === scope.perspective_id) {
          out.push({ event, state: rt.store.states.get(event.id) || null });
        }
      }
      return out;
    }
  });
  rt = createRuntime({
    rootDir: dir,
    clock,
    defaultProjectId: 'p_rt',
    routerMode: 'oracle',
    structuralBridgeEnabled: true,
    modules: [helper.module]
  });
  const clueRes = rt.pushTurn({
    text: '弱信号旁证 diag.gain = knob_77 topic:t_rt',
    kind: 'episode',
    encoding_gain: 0.15,
    cognitive_mode: 'M1_ROUTINE',
    signal_source: 'user_instruction',
    context_env: 'p_rt',
    sparseKeys: ['topic:t_rt', 'task:relay_check', 'stage:post_check', 'tool:relayctl']
  });
  const clueId = clueRes.event.id;
  const query = { query: 'diag.gain topic:t_rt task:relay_check', projectId: 'p_rt', context_env: 'p_rt' };
  const before = rt.recall(query);
  assert.equal(before.candidates.some((c) => c.eventId === clueId), false, 'latent clue excluded before failure');

  clock.advance(60000);
  rt.onToolResult({
    command: 'relayctl verify',
    exitCode: 1,
    stdout: 'failed error E77',
    context_env: 'p_rt',
    errorSparseKeys: ['error:E77', 'task:relay_check', 'stage:post_check', 'tool:relayctl']
  });
  const hashBefore = rt.store.computeStateHash();
  const after = rt.recall(query);
  const promoted = after.candidates.find((c) => c.eventId === clueId);
  assert.ok(promoted, 'latent clue should be injected after failure');
  assert.equal(promoted.status, 'active');
  assert.equal(promoted.baseStatus, 'latent');
  assert.equal(promoted.queryPromoted, true);
  assert.equal(promoted.promotionBridgeDepth, 2);
  assert.equal(promoted.promotionBridgeClass, 'l2_structural_two_hop');
  assert.ok(after.stats.s3.acceptedInjectionCount >= 1);
  assert.equal(rt.store.computeStateHash(), hashBefore, 'query-time promotion never mutates derived state');
  assert.equal(rt.verifyReplayConsistency().consistent, true);
  rt.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('online write-side projection adds SourceTag/fold metadata, suppresses MMR duplicates and stays read-only', () => {
  const e1 = makeEvent(1, { content: '巡检重复记录 网关心跳正常', sparseKeys: ['topic:habit'], trustTier: 'USER_VERIFIED' });
  const e2 = makeEvent(2, { content: '巡检重复记录 网关心跳正常', sparseKeys: ['topic:habit'], trustTier: 'USER_VERIFIED' });
  const e3 = makeEvent(3, { content: '安全红线 禁止强制覆写', kind: 'redline', trustTier: 'SYSTEM_REDLINE', signal_source: 'user_instruction', sparseKeys: ['topic:red'] });
  const events = [e1, e2, e3];
  const recallResult = {
    candidates: [
      { eventId: e1.id, content: e1.content, seq: 1, score: 0.9, baseScore: 0.9, trustTier: 'USER_VERIFIED', kind: 'claim' },
      { eventId: e2.id, content: e2.content, seq: 2, score: 0.8, baseScore: 0.8, trustTier: 'USER_VERIFIED', kind: 'claim' },
      { eventId: e3.id, content: e3.content, seq: 3, score: 0.7, baseScore: 0.7, trustTier: 'SYSTEM_REDLINE', kind: 'redline' }
    ],
    stats: { source: 'unit' }
  };
  const before = JSON.stringify(recallResult);
  const applied = applyOnlineWriteSideToRecall(recallResult, { events, mmrEnabled: true, mmrLambda: 0.7, mmrDuplicateThreshold: 0.9 });
  assert.equal(JSON.stringify(recallResult), before, 'input recall result must not mutate');
  assert.equal(applied.stats.onlineWriteSide.applied, true);
  assert.equal(applied.stats.onlineWriteSide.schema, 'online-write-side/v1');
  assert.equal(applied.stats.onlineWriteSide.mmr.suppressedCount, 1);
  assert.equal(applied.candidates.length, 2);
  const kept = applied.candidates.find((c) => c.eventId === e1.id);
  assert.ok(kept);
  assert.equal(kept.sourceTag, 'USER_VERIFIED');
  assert.ok(kept.foldId);
  assert.equal(kept.foldCount, 2);
  assert.deepEqual(kept.foldEventIds, [e1.id, e2.id]);
  assert.equal(kept.mmrRank, 0);
  assert.equal(typeof kept.writeSidePatternSignature, 'string');
  const redline = applied.candidates.find((c) => c.eventId === e3.id);
  assert.ok(redline, 'redline candidate must remain');
  assert.equal(redline.sourceTag, 'DIRECT_LEDGER');
  assert.equal(applied.stats.onlineWriteSide.mmr.suppressedEventIds.includes(e2.id), true);

  const noMmr = applyOnlineWriteSideToRecall(recallResult, { events, mmrEnabled: false });
  assert.equal(noMmr.candidates.length, 3);
  assert.equal(noMmr.stats.onlineWriteSide.mmr.enabled, false);
  assert.equal('mmrRank' in noMmr.candidates[0], false);
});

test('runtime onlineWriteSideEnabled compiles SourceTag and habituation fold expansion when MMR is disabled', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-m0163-online-'));
  const clock = createClock('2026-04-01T00:00:00.000Z');
  const rt = createRuntime({
    rootDir: dir,
    clock,
    defaultProjectId: 'p_online',
    routerMode: 'oracle',
    onlineWriteSideEnabled: true
  });
  for (let i = 0; i < 2; i += 1) {
    clock.advance(60000);
    rt.pushTurn({
      text: '巡检重复记录 网关心跳正常',
      kind: 'claim',
      signal_source: 'user_instruction',
      sparseKeys: ['topic:habit'],
      context_env: 'p_online'
    });
  }
  const frame = rt.compileFrame({ query: '巡检重复记录 网关心跳正常', projectId: 'p_online', context_env: 'p_online', mmrEnabled: false });
  assert.equal(frame.audit.onlineWriteSide.foldGroupCount, 1);
  assert.equal(frame.audit.onlineWriteSide.foldedMemberCount, 1);
  assert.ok(frame.frameXml.includes('fold_id='));
  assert.ok(frame.frameXml.includes('fold_count="2"'));
  assert.ok(frame.frameXml.includes('fold_first_ref='));
  assert.ok(frame.frameXml.includes('fold_last_ref='));
  assert.ok(frame.frameXml.includes('source_tag='));
  assert.equal(frame.omitted.some((o) => o.reason === 'habituation_fold_member'), true);
  const frameDefault = rt.compileFrame({ query: '巡检重复记录 网关心跳正常', projectId: 'p_online', context_env: 'p_online' });
  assert.equal(frameDefault.audit.onlineWriteSide.foldGroupCount, 0, 'MMR already deduplicated the repeat before compiler fold expansion');
  rt.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('default runtime has no online write-side annotations or extra candidate fields', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-m0163-default-'));
  const clock = createClock('2026-04-01T00:00:00.000Z');
  const rt = createRuntime({ rootDir: dir, clock, defaultProjectId: 'p_def', routerMode: 'oracle' });
  rt.pushTurn({ text: '普通记录 diag.a = value_1', kind: 'claim', signal_source: 'user_instruction', sparseKeys: ['topic:a'], context_env: 'p_def' });
  const rec = rt.recall({ query: 'diag.a topic:a', projectId: 'p_def', context_env: 'p_def' });
  assert.equal(rec.stats.onlineWriteSide, undefined);
  assert.equal('sourceTag' in rec.candidates[0], false);
  assert.equal('foldId' in rec.candidates[0], false);
  const frame = rt.compileFrame({ query: 'diag.a topic:a', projectId: 'p_def', context_env: 'p_def' });
  assert.equal('onlineWriteSide' in frame.audit, false);
  assert.equal(frame.frameXml.includes('source_tag='), false);
  assert.equal(frame.frameXml.includes('fold_id='), false);
  rt.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
