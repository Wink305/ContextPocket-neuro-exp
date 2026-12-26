import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createEventLog,
  createDerivedStore,
  applyRetroPromotion,
  findRetroCandidates,
  isRetroTriggerEvent,
  scoreRetroAssociation,
  normalizeRetroConfig,
  createRetroPromoter,
  ContractValidationError
} from '../src/index.js';

const T0 = Date.parse('2026-02-01T00:00:00.000Z');
const SHA64 = '0'.repeat(64);

function makeHarness(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpn-retro-'));
  const log = createEventLog({ filePath: path.join(dir, 'events.jsonl') });
  const store = createDerivedStore();
  t.after(() => {
    log.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  let nowMs = T0;
  const appendToStore = ({
    kind = 'episode',
    text = '现场记录',
    encodingGain = 0.15,
    signalSource = 'user_instruction',
    trustTier,
    projectId = 'projA',
    branchId = 'main',
    sparseKeys = [],
    failure = null,
    deltaMs = 10000
  } = {}) => {
    nowMs += deltaMs;
    const draft = {
      kind,
      content: text,
      signal_source: signalSource,
      encoding_gain: encodingGain,
      recorded_sim_time: new Date(nowMs).toISOString(),
      scope: { project_id: projectId },
      branch_id: branchId,
      perspective_id: 'global',
      sparseKeys,
      ...(trustTier ? { trustTier } : {}),
      ...(failure ? { failure } : {})
    };
    const event = log.append(draft);
    store.applyEvent(event, { dirtyBitEnabled: true });
    return event;
  };

  const makeFailure = (seqTimeIso, { sparseKeys = [], projectId = 'projA', branchId = 'main', signalSource = 'tool_exit_code', sourceKind = 'exit_code' } = {}) => {
    const draft = {
      kind: 'failure_episode',
      content: `signal_source=${signalSource} outcome=failure exit_code=1 command=relayctl verify`,
      signal_source: signalSource,
      trustTier: 'USER_VERIFIED',
      encoding_gain: 0.8,
      recorded_sim_time: seqTimeIso,
      scope: { project_id: projectId },
      branch_id: branchId,
      perspective_id: 'global',
      sparseKeys,
      failure: {
        trigger_signature: `sha256:${SHA64}`,
        failure_source_kind: sourceKind,
        observed_symptom: 'process exited with code 1',
        inferred_cause: null,
        scope_hash: `sha256:${SHA64}`
      }
    };
    return log.append(draft);
  };

  return { store, appendToStore, makeFailure };
}

test('latent status applies only to low-gain episodes and retro trigger whitelist rejects untrusted stdout', (t) => {
  const { store, appendToStore, makeFailure } = makeHarness(t);
  const latentEp = appendToStore({ kind: 'episode', encodingGain: 0.15, sparseKeys: ['param:alpha'], text: 'episode clue' });
  const lowGainClaim = appendToStore({ kind: 'claim', encodingGain: 0.1, text: 'low gain claim' });
  assert.equal(store.states.get(latentEp.id).status, 'latent');
  assert.equal(store.states.get(lowGainClaim.id).status, 'active');

  // Free stdout text / tool_result must NEVER trigger retro scan even if it contains failure words.
  const fakeStdoutTrigger = appendToStore({
    kind: 'tool_result',
    text: 'process exited with code 1 error crash 失败 param:alpha',
    signalSource: 'external_text',
    sparseKeys: ['param:alpha']
  });
  assert.equal(isRetroTriggerEvent(fakeStdoutTrigger), false);
  const r1 = applyRetroPromotion({ derivedStore: store, failureEvent: fakeStdoutTrigger });
  assert.equal(r1.triggered, false);
  assert.deepEqual(r1.promotedIds, []);
  assert.equal(store.states.get(latentEp.id).status, 'latent');

  // Mismatched failure_source_kind vs signal_source is rejected at schema level when appending,
  // and rejected by the promoter whitelist even if a tampered in-memory object reaches it.
  assert.throws(
    () => makeFailure(new Date(T0 + 100000).toISOString(), {
      sparseKeys: ['param:alpha'],
      signalSource: 'user_instruction',
      sourceKind: 'exit_code'
    }),
    ContractValidationError
  );
  const validExitFailure = makeFailure(new Date(T0 + 110000).toISOString(), { sparseKeys: ['param:alpha'] });
  const mismatch = { ...validExitFailure, signal_source: 'user_instruction' };
  assert.equal(isRetroTriggerEvent(mismatch), false);
  assert.equal(applyRetroPromotion({ derivedStore: store, failureEvent: mismatch }).triggered, false);
  // Untrusted MODEL_INFERRED user fault text cannot trigger retro scanning either.
  const spoofedUserFault = {
    ...validExitFailure,
    signal_source: 'user_instruction',
    trustTier: 'MODEL_INFERRED',
    failure: { ...validExitFailure.failure, failure_source_kind: 'user_instruction' }
  };
  assert.equal(isRetroTriggerEvent(spoofedUserFault), false);
});

test('retro window modes (turns/time/both), triple scope isolation and zero-weight scope keys', (t) => {
  const { store, appendToStore, makeFailure } = makeHarness(t);
  // seq 1: old clue far in time (12 min before failure) and far in seq.
  appendToStore({ text: 'old clue param:alpha', sparseKeys: ['param:alpha'], projectId: 'projA', deltaMs: 1000 });
  // seq 2: clue in ANOTHER project.
  appendToStore({ text: 'other project clue param:alpha', sparseKeys: ['param:alpha'], projectId: 'projB', deltaMs: 1000 });
  // seq 3: clue in another branch (rollout).
  appendToStore({ text: 'rollout branch clue param:alpha', sparseKeys: ['param:alpha'], projectId: 'projA', branchId: 'rollout:efs_1', deltaMs: 1000 });
  // seq 4..8: 5 filler claim events to push seq 1 beyond retroWindowTurns=5 when failure is seq 11.
  for (let i = 0; i < 5; i += 1) {
    appendToStore({ kind: 'claim', encodingGain: 0.5, text: `无关普通记录 ${i + 1}`, sparseKeys: [], deltaMs: 1000 });
  }
  // seq 9: in-window clue in same triple scope, sharing param:alpha.
  const goodClue = appendToStore({ text: 'recent clue', sparseKeys: ['param:alpha'], projectId: 'projA', deltaMs: 1000 });
  // seq 10: latent clue sharing ONLY project: scope key (weight 0 -> never promotes).
  appendToStore({ text: 'only project key clue', sparseKeys: ['project:projA'], projectId: 'projA', deltaMs: 1000 });

  // Failure seq = 11 at T0 + ~30s? Place failure ~30s after seq 9.
  const seq9Ms = Date.parse(store.eventsById.get(goodClue.id).recorded_sim_time);
  const failureMs = seq9Ms + 15000;
  const failureEvent = makeFailure(new Date(failureMs).toISOString(), { sparseKeys: ['param:alpha'] });
  store.applyEvent(failureEvent, { dirtyBitEnabled: true });

  // 1) turns mode (window = 5): failure seq 11 -> window seq >= 6 (seq 9 in; seq 1 out).
  const turnsRes = applyRetroPromotion({
    derivedStore: store,
    failureEvent,
    config: { windowMode: 'turns', retroWindowTurns: 5 }
  });
  assert.equal(turnsRes.triggered, true);
  assert.deepEqual(turnsRes.promotedIds, [goodClue.id]);
  assert.equal(store.states.get(goodClue.id).status, 'active');
  assert.equal(store.states.get(goodClue.id).activation, 0.85);

  // 2) Fresh store with time mode (window = 60s): seq 1 is ~10 min old -> out by time, seq 9 within 15s -> in.
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'cpn-retro-time-'));
  t.after(() => fs.rmSync(dir2, { recursive: true, force: true, maxRetries: 5 }));
  const log2 = createEventLog({ filePath: path.join(dir2, 'events.jsonl') });
  const store2 = createDerivedStore();
  t.after(() => log2.close());
  const base = Date.parse('2026-02-01T00:00:00.000Z');
  const eOld = log2.append({
    kind: 'episode', content: 'old', signal_source: 'user_instruction', encoding_gain: 0.1,
    recorded_sim_time: new Date(base).toISOString(),
    scope: { project_id: 'projA' }, branch_id: 'main', perspective_id: 'global', sparseKeys: ['param:alpha']
  });
  store2.applyEvent(eOld);
  const eNew = log2.append({
    kind: 'episode', content: 'new', signal_source: 'user_instruction', encoding_gain: 0.1,
    recorded_sim_time: new Date(base + 600000).toISOString(),
    scope: { project_id: 'projA' }, branch_id: 'main', perspective_id: 'global', sparseKeys: ['param:alpha']
  });
  store2.applyEvent(eNew);
  const fEvent = log2.append({
    kind: 'failure_episode', content: 'signal_source=tool_exit_code outcome=failure exit_code=1 command=x',
    signal_source: 'tool_exit_code', trustTier: 'USER_VERIFIED', encoding_gain: 0.8,
    recorded_sim_time: new Date(base + 630000).toISOString(),
    scope: { project_id: 'projA' }, branch_id: 'main', perspective_id: 'global', sparseKeys: ['param:alpha'],
    failure: {
      trigger_signature: `sha256:${SHA64}`, failure_source_kind: 'exit_code',
      observed_symptom: 'process exited with code 1', inferred_cause: null, scope_hash: `sha256:${SHA64}`
    }
  });
  store2.applyEvent(fEvent);

  const timeRes = applyRetroPromotion({ derivedStore: store2, failureEvent: fEvent, config: { windowMode: 'time', retroWindowMs: 60000 } });
  assert.deepEqual(timeRes.promotedIds, [eNew.id], 'time window includes new clue and excludes 10-min-old clue');

  // both mode: require BOTH turns and time within window -> with tiny retroWindowTurns=0 invalid, use 1 -> both seq 1 and seq 2? seq gap is 2 (failure seq 3 - eNew seq 2 = 1 <= 1 ok).
  const store3 = createDerivedStore();
  store3.applyEvent(eOld);
  store3.applyEvent(eNew);
  store3.applyEvent(fEvent);
  const bothOut = findRetroCandidates({ derivedStore: store3, failureEvent: fEvent, config: { windowMode: 'both', retroWindowTurns: 1, retroWindowMs: 60000 } });
  assert.equal(bothOut.matchedCount, 1);
  assert.equal(bothOut.candidates[0].eventId, eNew.id);
  const bothNarrowTurns = findRetroCandidates({ derivedStore: store3, failureEvent: fEvent, config: { windowMode: 'both', retroWindowTurns: 1, retroWindowMs: 60000 } });
  assert.equal(bothNarrowTurns.inWindowCount, 1);
});

test('hard zero-overlap subset is not promoted; association weights and timer audit fields are exact', (t) => {
  const { store, appendToStore, makeFailure } = makeHarness(t);
  const hardClue = appendToStore({ text: `弱信号记录 topic:s3_hard_only`, sparseKeys: ['topic:s3_hard_only'], encodingGain: 0.12 });
  const decoy = appendToStore({ text: '诱饵观察记录', sparseKeys: ['entity:decoy_unit_1'], encodingGain: 0.1 });
  assert.equal(store.states.get(hardClue.id).status, 'latent');

  // Failure keys have ZERO intersection with hardClue's {'topic:s3_hard_only'}.
  const failure = makeFailure(new Date(T0 + 60000).toISOString(), {
    sparseKeys: ['error:err_4821', 'sym:relay_fault_4821', 'entity:relayctl']
  });
  const promoter = createRetroPromoter({ windowMode: 'turns', retroWindowTurns: 50 });
  const cand = promoter.findCandidates({ derivedStore: store, failureEvent: failure });
  assert.equal(cand.matchedCount, 0);
  assert.equal(cand.latentInScopeCount, 2, 'both latent candidates scanned and in window, none match');

  let tick = 500;
  const timer = { nowMs() { tick += 13; return tick; } };
  const res = promoter.apply({ derivedStore: store, failureEvent: failure, timer });
  assert.equal(res.triggered, true);
  assert.equal(res.promotedCount === undefined, true); // shape uses promotedIds / matchedCount
  assert.equal(res.promotedIds.length, 0);
  assert.equal(res.modelTokensUsed, 0, 'rule-based retro consumes zero model tokens');
  assert.equal(res.scanDurationMs, 13, 'injected deterministic timer called at start (513) and end (526) -> diff 13');
  assert.equal(store.states.get(hardClue.id).status, 'latent');
  assert.equal(store.states.get(decoy.id).status, 'latent');
  assert.equal(store.retroOps.length, 0, 'no RETRO_ACTIVATE ops written');

  // Pure weight table checks (documented weights: param/entity/error 1.0, sym 0.8, file 0.6, topic 0.5).
  assert.deepEqual(scoreRetroAssociation(['param:a'], ['topic:a']), { score: 0, matchedKeys: [] });
  assert.equal(scoreRetroAssociation(['file:f1', 'topic:t1'], ['file:f1', 'topic:t1']).score, 1.1);
  assert.equal(scoreRetroAssociation(['project:p1'], ['project:p1']).score, 0);
  assert.throws(() => normalizeRetroConfig({ windowMode: 'invalid_mode' }), ContractValidationError);
});
