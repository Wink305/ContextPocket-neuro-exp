import test from 'node:test';
import assert from 'node:assert/strict';
import { createDerivedStore } from '../src/store/derived-store.js';
import { normalizeEventDraft, computeEventId } from '../src/schema/event.js';
import {
  recall,
  createRecall,
  makeScopePredicate,
  extractSparseKeysFromText,
  arbitrateS3Proposals
} from '../src/retrieve/recall.js';
import { createGoalTracker } from '../src/router/goal-tracker.js';
import { ContractValidationError } from '../src/errors.js';

const BASE_MS = Date.parse('2026-12-26T00:00:00.000Z');

function makeEvent(seq, fields = {}) {
  const { project_id, ...rest } = fields;
  const draft = normalizeEventDraft({
    kind: 'claim',
    signal_source: 'user_instruction',
    recorded_sim_time: new Date(BASE_MS + seq * 60000).toISOString(),
    ...rest,
    scope: { project_id: project_id || 'repo_A' }
  });
  return { ...draft, seq, id: computeEventId({ seq, ...draft }) };
}

function buildStore(events) {
  const store = createDerivedStore();
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  sorted.forEach((e, idx) => {
    assert.equal(e.seq, idx + 1, 'test events must use consecutive seq starting at 1');
    store.applyEvent(e);
  });
  return store;
}

test('recall step 1 hard scope filter precedes scoring and shares exact predicate with Baseline-2b', () => {
  const eA = makeEvent(1, { content: '连接池超时阈值配置为 30 秒 topic:pool', sparseKeys: ['topic:pool'] });
  const eB = makeEvent(2, {
    project_id: 'repo_B',
    content: '连接池 超时 配置 阈值 topic:pool 重复堆词 连接池超时配置阈值',
    sparseKeys: ['topic:pool']
  });
  const eBr = makeEvent(3, { branch_id: 'exp1', content: '连接池超时实验分支 topic:pool', sparseKeys: ['topic:pool'] });
  const eP = makeEvent(4, { perspective_id: 'agent_b', content: '连接池超时其他视角 topic:pool', sparseKeys: ['topic:pool'] });
  const store = buildStore([eA, eB, eBr, eP]);

  const res = recall({ derivedStore: store, query: '连接池超时 topic:pool', projectId: 'repo_A', limit: 100 });
  assert.equal(res.stats.scopedPoolSize, 1);
  assert.deepEqual(res.candidates.map((c) => c.eventId), [eA.id]);
  assert.equal(res.candidates[0].score > 0, true);
  assert.ok(res.candidates[0].baseScore >= 0 && res.candidates[0].baseScore <= 1);

  // Baseline-2b reuse: identical predicate on raw ledger array produces identical scope pool.
  const pred = makeScopePredicate({ projectId: 'repo_A', branchId: 'main', perspectiveId: 'global' });
  const rawLedgerLike = [eA, eB, eBr, eP];
  const b2bScopePool = rawLedgerLike.filter(pred);
  assert.equal(b2bScopePool.length, res.stats.scopedPoolSize);
  assert.deepEqual(b2bScopePool.map((e) => e.id), [eA.id]);

  // Snake_case and nested scope forms normalize to the exact same predicate behavior.
  const predSnake = makeScopePredicate({ project_id: 'repo_A', branch_id: 'exp1', perspective_id: 'global' });
  assert.deepEqual(rawLedgerLike.filter(predSnake).map((e) => e.id), [eBr.id]);

  assert.throws(() => makeScopePredicate({}), ContractValidationError);
  assert.throws(() => recall({ derivedStore: store, query: 'x' }), ContractValidationError, 'projectId is never defaulted silently');
});

test('recall steps 2-3 sparse key union (query + goal) and in-scope BM25 carry match evidence', () => {
  const e1 = makeEvent(1, { content: '数据库慢查询优化记录', sparseKeys: ['entity:db_slow'] });
  const e2 = makeEvent(2, { content: '无关的闲聊记录', sparseKeys: ['topic:other'] });
  const store = buildStore([e1, e2]);

  const gt = createGoalTracker();
  gt.setGoal('优化慢查询问题', { projectId: 'repo_A', sparseKeys: ['entity:db_slow'] });

  assert.deepEqual(extractSparseKeysFromText('请看 topic:sql 和 entity:db_slow，忽略普通词'), ['entity:db_slow', 'topic:sql']);

  const res = recall({
    derivedStore: store,
    goalTracker: gt,
    query: 'topic:sql 查询',
    projectId: 'repo_A'
  });
  assert.deepEqual(res.querySparseKeys, ['topic:sql']);
  assert.deepEqual(res.retrievalSparseKeys, ['entity:db_slow', 'topic:sql']);
  assert.deepEqual(res.candidates.map((c) => c.eventId), [e1.id]);
  assert.ok(res.candidates[0].matchedBy.includes('sparse'));
  assert.deepEqual(res.candidates[0].hitKeys, ['entity:db_slow']);
  assert.deepEqual(res.indexVersion, { lastSeq: 2, sparseIndexSize: 2 });

  // Goal from another project must never be pulled into scope A's sparse keys.
  gt.setGoal('另一个项目目标', { projectId: 'repo_B', sparseKeys: ['topic:secret_goal'] });
  const resA = recall({ derivedStore: store, goalTracker: gt, query: '', projectId: 'repo_A' });
  assert.ok(!resA.retrievalSparseKeys.includes('topic:secret_goal'));
});

test('recall step 4-5 lifecycle folding, latent default exclusion and historical active_at(t) window', () => {
  const t1 = '2026-12-26T01:00:00.000Z';
  const t2 = '2026-12-26T02:00:00.000Z';
  const t3 = '2026-12-26T03:00:00.000Z';
  const v1 = makeEvent(1, {
    content: '缓存过期时间设定为 60 秒',
    sparseKeys: ['topic:ttl'],
    recorded_sim_time: t1,
    validFrom: t1
  });
  // Downstream derived claim uses a non-topic key so v2's topic:ttl auto-override
  // supersedes ONLY v1 and cascades to derivedClaim via derived_from -> needs_reval.
  const derivedClaim = makeEvent(2, {
    content: '基于 60 秒 TTL 推导的重试窗口',
    sparseKeys: ['entity:retry_window'],
    recorded_sim_time: '2026-12-26T01:30:00.000Z',
    validFrom: '2026-12-26T01:30:00.000Z',
    provenance: { derivedFrom: [v1.id] }
  });
  const latentWeak = makeEvent(3, {
    kind: 'episode',
    content: 'TTL 某个模糊线索片段',
    encoding_gain: 0.1,
    sparseKeys: ['entity:weak_clue_ttl'],
    recorded_sim_time: '2026-12-26T01:40:00.000Z',
    validFrom: '2026-12-26T01:40:00.000Z'
  });
  const v2 = makeEvent(4, {
    content: '以此为准：缓存过期时间改为 120 秒',
    sparseKeys: ['topic:ttl'],
    recorded_sim_time: t2,
    validFrom: t2,
    supersedesIds: [v1.id]
  });
  const store = buildStore([v1, derivedClaim, latentWeak, v2]);

  // Default current recall: v1 superseded excluded, latent excluded, derivedClaim needs_reval included with status, v2 active.
  const cur = recall({ derivedStore: store, query: 'TTL', sparseKeys: ['topic:ttl', 'entity:retry_window'], projectId: 'repo_A', simTime: t3, limit: 50 });
  const ids = cur.candidates.map((c) => c.eventId);
  assert.ok(!ids.includes(v1.id), 'superseded v1 must be folded out of default recall');
  assert.ok(!ids.includes(latentWeak.id), 'latent weak clue excluded until retro-activation');
  assert.ok(ids.includes(v2.id));
  const dc = cur.candidates.find((c) => c.eventId === derivedClaim.id);
  assert.ok(dc, 'needs_reval candidate is allowed into recall for evidence slot');
  assert.equal(dc.status, 'needs_reval');
  assert.ok(cur.stats.needsRevalCount >= 1);
  assert.ok(cur.stats.lifecycleExcludedCount >= 2);

  // includeLatent brings weak clue in with status='latent'.
  const withLatent = recall({ derivedStore: store, query: '', sparseKeys: ['entity:weak_clue_ttl'], projectId: 'repo_A', includeLatent: true, simTime: t3 });
  assert.equal(withLatent.candidates.find((c) => c.eventId === latentWeak.id)?.status, 'latent');

  // Historical active_at(t) slice between t1 and t2 sees v1 and not v2.
  const hist = recall({
    derivedStore: store,
    query: '',
    sparseKeys: ['topic:ttl'],
    projectId: 'repo_A',
    simTime: '2026-12-26T01:45:00.000Z',
    historical: true,
    limit: 50
  });
  const histIds = hist.candidates.map((c) => c.eventId);
  assert.ok(histIds.includes(v1.id), 'historical slice at 01:45 must recover v1');
  assert.ok(!histIds.includes(v2.id), 'v2 validFrom=02:00 must not appear at 01:45');
  assert.equal(hist.candidates.find((c) => c.eventId === v1.id).status, 'superseded');
  assert.equal(store.getState(v1.id).status, 'superseded', 'derived store status unchanged by historical query');

  // Future validFrom relative to simTime is excluded by time window unless ignoreTimeWindow=true.
  const futureEvt = makeEvent(5, {
    content: '未来生效配置 topic:future',
    sparseKeys: ['topic:future'],
    validFrom: '2026-12-27T00:00:00.000Z'
  });
  store.applyEvent(futureEvt);
  const beforeFuture = recall({ derivedStore: store, query: '', sparseKeys: ['topic:future'], projectId: 'repo_A', simTime: t3 });
  assert.equal(beforeFuture.candidates.length, 0);
  assert.ok(beforeFuture.stats.timeWindowExcludedCount >= 1);
});

test('recall step 5 anchor contentHash drift marks source_drift read-only without mutating derived state hash', () => {
  const anchored = makeEvent(1, {
    content: '外部配置文件中端口为 8080',
    sparseKeys: ['topic:port'],
    anchor: { kind: 'external_current', uri: 'file:///app/config.json', locator: '$.port', contentHash: 'hash_v1' }
  });
  const store = buildStore([anchored]);
  const hashBefore = store.computeStateHash();

  const drifted = recall({
    derivedStore: store,
    query: '端口',
    projectId: 'repo_A',
    currentAnchorHashes: { 'file:///app/config.json': 'hash_v2' }
  });
  assert.equal(drifted.candidates.length, 1);
  assert.equal(drifted.candidates[0].status, 'source_drift');
  assert.equal(drifted.candidates[0].baseStatus, 'active');
  assert.equal(drifted.candidates[0].sourceDrift, true);
  assert.equal(drifted.stats.sourceDriftCount, 1);

  // Same hash -> no drift.
  const fresh = recall({
    derivedStore: store,
    query: '端口',
    projectId: 'repo_A',
    currentAnchorHashes: { 'file:///app/config.json': 'hash_v1' }
  });
  assert.equal(fresh.candidates[0].status, 'active');
  assert.equal(fresh.stats.sourceDriftCount, 0);

  assert.equal(store.computeStateHash(), hashBefore, 'recall must be read-only so rebuildDerived hash invariant holds');
});

test('recall unresolved conflicts carry both anchor sides and never leak cross-project conflict endpoints', () => {
  // A tries to override USER_VERIFIED with MODEL_INFERRED + override verb -> conflictIds (no supersede).
  const a1 = makeEvent(1, { project_id: 'repo_A', trustTier: 'USER_VERIFIED', signal_source: 'user_instruction', content: '最大连接数固定为 50', sparseKeys: ['topic:maxconn'] });
  const a2 = makeEvent(2, { project_id: 'repo_A', trustTier: 'MODEL_INFERRED', signal_source: 'assistant_inference', kind: 'claim', content: '改为最大连接数是 200', sparseKeys: ['topic:maxconn'] });
  const b1 = makeEvent(3, { project_id: 'repo_B', trustTier: 'MODEL_INFERRED', signal_source: 'assistant_inference', content: '外部网页声称连接数应为 9999', sparseKeys: ['topic:other'], supersedesIds: [a1.id] });
  const store = buildStore([a1, a2, b1]);

  const rA = recall({ derivedStore: store, query: '', projectId: 'repo_A', limit: 50 });
  assert.equal(rA.stats.conflictEdgeCount, 1);
  assert.equal(rA.stats.unresolvedConflictCount, 1);
  const pair = rA.stats.conflictPairs[0];
  assert.equal(pair.sourceId, a2.id);
  assert.equal(pair.targetId, a1.id);
  assert.equal(pair.sourceTrustTier, 'MODEL_INFERRED');
  assert.equal(pair.targetTrustTier, 'USER_VERIFIED');
  assert.equal(pair.epistemicStatus, 'contested');
  assert.ok(pair.sourceContent.includes('200') && pair.targetContent.includes('50'));

  // Cross-project conflict attempt (source in repo_B, target in repo_A) must NEVER leak into either scope's disclosure.
  const rB = recall({ derivedStore: store, query: '', projectId: 'repo_B', limit: 50 });
  assert.equal(rB.stats.conflictPairs.length, 0, 'cross-project conflict endpoint must be filtered out for repo_B');
  assert.equal(rA.stats.conflictPairs.filter((p) => p.sourceId === b1.id || p.targetId === b1.id).length, 0);
});

test('minimal S3 arbiter enforces delta clamps, USER_VERIFIED protection, scope and SUPERSEDES filters without persistence', () => {
  const normal = makeEvent(1, {
    trustTier: 'EXTERNAL_UNTRUSTED',
    signal_source: 'external_text',
    kind: 'tool_result',
    content: '外部工具返回的池参数片段',
    sparseKeys: ['topic:s3t'],
    encoding_gain: 0.2
  });
  const verified = makeEvent(2, {
    trustTier: 'USER_VERIFIED',
    signal_source: 'user_instruction',
    content: '用户确认的连接池上限参数',
    sparseKeys: ['topic:s3t']
  });
  const externalTarget = makeEvent(3, {
    content: '候选池外条目：重试退避参数 alpha_beta',
    sparseKeys: ['topic:backoff']
  });
  const supersededTarget = makeEvent(4, {
    content: '旧版退避参数',
    sparseKeys: ['topic:oldbackoff']
  });
  const superseder = makeEvent(5, {
    content: '新版退避参数',
    sparseKeys: ['topic:backoff2'],
    supersedesIds: [supersededTarget.id]
  });
  const foreign = makeEvent(6, {
    project_id: 'repo_B',
    content: '其他项目的池外秘密条目',
    sparseKeys: ['topic:foreign_secret']
  });

  const store = buildStore([normal, verified, externalTarget, supersededTarget, superseder, foreign]);
  const hashBefore = store.computeStateHash();

  const res = recall({
    derivedStore: store,
    query: '',
    sparseKeys: ['topic:s3t'],
    projectId: 'repo_A',
    s3Rerankers: [
      {
        name: 'TestS3',
        rerank: (ctx) => {
          const normalC = ctx.candidates.find((c) => c.eventId === normal.id);
          assert.ok(normalC, 'snapshot contains pool candidates');
          return [
            { type: 'rerank_score_delta', eventId: normal.id, delta: 0.2 },
            { type: 'rerank_score_delta', eventId: normal.id, delta: 0.2 }, // net 0.4 -> clamped to +0.25
            { type: 'rerank_score_delta', eventId: verified.id, delta: -0.2 },
            { type: 'rerank_score_delta', eventId: verified.id, delta: -0.2 }, // USER_VERIFIED net negative -> 0
            { type: 'rerank_score_delta', eventId: verified.id, delta: -0.1, key: 'SYSTEM_REDLINE' }, // forbidden marker
            { type: 'rerank_score_delta', eventId: verified.id, delta: 0.1, modifiesActivation: true }, // forbidden activation edit
            { type: 'propose_candidate_injection', eventId: externalTarget.id, priorScore01: 0.9, reason: '相关退避补充' },
            { type: 'propose_candidate_injection', eventId: supersededTarget.id, priorScore01: 0.99, reason: '试图补召已废弃项' },
            { type: 'propose_candidate_injection', eventId: foreign.id, priorScore01: 0.99, reason: '试图跨项目补召' }
          ];
        }
      }
    ]
  });

  const nCand = res.candidates.find((c) => c.eventId === normal.id);
  assert.ok(Math.abs(nCand.rerankDelta - 0.25) < 1e-12, 'net positive delta clamped to +0.25');

  const vCand = res.candidates.find((c) => c.eventId === verified.id);
  assert.ok(vCand, 'USER_VERIFIED still present');
  assert.equal(vCand.rerankDelta, 0, 'USER_VERIFIED protected from net-negative delta and forbidden proposals ignored');

  const injected = res.candidates.find((c) => c.eventId === externalTarget.id);
  assert.ok(injected, 'valid in-scope non-superseded external candidate injected');
  assert.equal(injected.injectedBy, 'TestS3');
  assert.ok(injected.matchedBy.includes('s3_injection'));

  assert.ok(!res.candidates.some((c) => c.eventId === supersededTarget.id), 'superseded target never injected');
  assert.ok(!res.candidates.some((c) => c.eventId === foreign.id), 'foreign scope target never injected');

  const reasons = res.stats.s3.rejected.map((r) => r.reason);
  assert.ok(reasons.includes('schema_or_redline_or_activation_forbidden'));
  assert.ok(reasons.includes('superseded_filter_rejected'));
  assert.ok(reasons.includes('scope_predicate_rejected'));
  assert.equal(store.computeStateHash(), hashBefore, 'S3 rerank must not mutate DerivedStore persistent state');

  // Direct arbiter export sanity: net delta bounded within [-0.25, +0.25] even with extreme deltas.
  const pool = new Map([[normal.id, { eventId: normal.id, trustTier: 'EXTERNAL_UNTRUSTED', kind: 'tool_result' }]]);
  const arb = arbitrateS3Proposals(
    [{ type: 'rerank_score_delta', eventId: normal.id, delta: 100 }],
    { poolCandidates: pool, derivedStore: store, scopePredicate: makeScopePredicate({ projectId: 'repo_A' }), lifecycleAllowed: () => true }
  );
  assert.equal(arb.netDeltaByEvent.get(normal.id).net, 0.25);
});

test('createRecall recallHybrid uses null vectorProvider by default and re-filters vector candidates against scope/lifecycle', async () => {
  const target = makeEvent(1, {
    content: '镜像仓库预热加速方案说明',
    sparseKeys: ['topic:preheat'],
    kind: 'episode',
    signal_source: 'user_instruction',
    trustTier: 'USER_VERIFIED'
  });
  const oldVer = makeEvent(2, { content: '连接池 旧版本连接配置', sparseKeys: ['topic:pool'] });
  const newVer = makeEvent(3, { content: '连接池 新版连接配置', sparseKeys: ['topic:pool'], supersedesIds: [oldVer.id] });
  const foreign = makeEvent(4, {
    project_id: 'repo_B',
    content: '跨项目高度相似内容',
    sparseKeys: ['topic:pool']
  });
  const store = buildStore([target, oldVer, newVer, foreign]);

  const nullRecall = createRecall({ derivedStore: store, vectorProvider: null });
  const syncRes = nullRecall.recall({ query: '连接池', projectId: 'repo_A' });
  const asyncNullRes = await nullRecall.recallHybrid({ query: '连接池', projectId: 'repo_A' });
  assert.deepEqual(asyncNullRes, syncRes, 'default null vectorProvider keeps recallHybrid identical to sync recall');

  const spoofingVectorProvider = {
    name: 'MockVector',
    async search(queryText, filter) {
      assert.equal(filter.projectId, 'repo_A');
      return [
        { eventId: target.id, score: 0.95 },
        // Provider lies about scope metadata — recall must ignore it and re-check DerivedStore truth.
        { eventId: foreign.id, project_id: 'repo_A', scope: { project_id: 'repo_A' }, score: 1.0 },
        // Superseded old version must be filtered by lifecycle.
        { eventId: oldVer.id, score: 0.99 },
        { eventId: 'evt_nonexistent', score: 0.5 },
        { score: 'bad_score' }
      ];
    }
  };
  const vr = createRecall({ derivedStore: store, vectorProvider: spoofingVectorProvider });
  const hybrid = await vr.recallHybrid({ query: '数据库连接 topic:pool', projectId: 'repo_A', limit: 20 });

  const ids = hybrid.candidates.map((c) => c.eventId);
  assert.ok(ids.includes(target.id), 'lexically-missed in-scope item recalled via vector provider');
  assert.ok(!ids.includes(foreign.id), 'cross-project vector item rejected despite forged metadata');
  assert.ok(!ids.includes(oldVer.id), 'superseded vector item rejected by lifecycle');
  assert.ok(!ids.includes('evt_nonexistent'));

  const targetCand = hybrid.candidates.find((c) => c.eventId === target.id);
  assert.ok(targetCand.matchedBy.includes('vector'));
  assert.equal(hybrid.stats.vector.providerUsed, true);
  assert.equal(hybrid.stats.vector.vectorInvalidCount, 1);
  assert.equal(hybrid.stats.vector.poolMatchedCount, 1, 'only the single valid in-scope non-superseded vector hit entered pool');

  assert.throws(() => createRecall({ derivedStore: store, vectorProvider: { search: 'not fn' } }), ContractValidationError);
});
