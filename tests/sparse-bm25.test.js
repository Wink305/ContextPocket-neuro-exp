import test from 'node:test';
import assert from 'node:assert/strict';
import { createSparseIndex } from '../src/store/sparse-index.js';
import { tokenize, rankBm25 } from '../src/store/bm25.js';
import { ContractValidationError } from '../src/errors.js';
import { createDerivedStore } from '../src/store/derived-store.js';
import { normalizeEventDraft, computeEventId } from '../src/schema/event.js';

function makeEvent(seq, fields = {}) {
  const { project_id, ...restFields } = fields;
  const draft = normalizeEventDraft({
    kind: 'episode',
    signal_source: 'user_instruction',
    recorded_sim_time: new Date(Date.parse('2026-12-26T00:00:00.000Z') + seq * 60000).toISOString(),
    ...restFields,
    scope: { project_id: project_id || 'repo_A' },
    branch_id: fields.branch_id || 'main',
    perspective_id: fields.perspective_id || 'global'
  });
  return { ...draft, seq, id: computeEventId({ seq, ...draft }) };
}

test('SparseIndex enforces strict project/branch/perspective equality filtering', () => {
  const idx = createSparseIndex();
  const keys = ['topic:timeout', 'topic:pool', 'entity:redis'];
  const docs = [
    makeEvent(1, { project_id: 'repo_A', content: '连接池超时配置', sparseKeys: keys }),
    makeEvent(2, { project_id: 'repo_B', content: '连接池超时配置 entity:redis 全部关键词高度相关重复超时超时', sparseKeys: keys }),
    makeEvent(3, { project_id: 'repo_A', branch_id: 'exp1', content: '连接池超时配置', sparseKeys: keys }),
    makeEvent(4, { project_id: 'repo_A', perspective_id: 'agent_b', content: '连接池超时配置', sparseKeys: keys }),
    makeEvent(5, { project_id: 'repo_A', content: '无关内容', sparseKeys: ['topic:other'] })
  ];
  for (const e of docs) idx.addEvent(e);
  assert.equal(idx.size, 5);

  const res = idx.queryByKeys({ projectId: 'repo_A', keys: ['topic:pool', 'entity:redis'] });
  assert.deepEqual(res.map((r) => r.eventId), [docs[0].id]);
  assert.deepEqual(res[0].hitKeys, ['entity:redis', 'topic:pool']);
  assert.equal(res[0].hitCount, 2);

  assert.deepEqual(idx.queryByKeys({ projectId: 'repo_B', branchId: 'main', perspectiveId: 'global', keys }), [
    { eventId: docs[1].id, seq: 2, hitKeys: keys.slice().sort(), hitCount: 3 }
  ]);
  assert.deepEqual(idx.queryByKeys({ projectId: 'repo_A', branchId: 'exp1', keys: ['topic:pool'] }).map((r) => r.eventId), [docs[2].id]);
  assert.deepEqual(idx.queryByKeys({ projectId: 'repo_A', perspectiveId: 'agent_b', keys: ['topic:pool'] }).map((r) => r.eventId), [docs[3].id]);
  assert.deepEqual(idx.queryByKeys({ projectId: 'repo_A', keys: [] }), []);
  assert.throws(() => idx.queryByKeys({ keys: ['topic:pool'] }), ContractValidationError);

  idx.removeAll();
  assert.equal(idx.size, 0);
});

test('rankBm25 computes stats only inside isolated scope pool and ranks relevant docs higher', () => {
  const store = createDerivedStore();
  const a1 = makeEvent(1, { content: '连接池超时配置为 30 秒，连接池最大重试三次', sparseKeys: ['topic:timeout'] });
  const a2 = makeEvent(2, { content: '连接池日常维护说明', sparseKeys: ['topic:pool'] });
  const b1 = makeEvent(3, {
    project_id: 'repo_B',
    sparseKeys: ['topic:timeout'],
    content: '连接池超时配置 连接池 超时 配置 连接池超时配置 重复关键词很多'
  });
  for (const e of [a1, a2, b1]) store.applyEvent(e);

  const scopedHits = store.sparseIndex.queryByKeys({
    projectId: 'repo_A',
    keys: ['topic:timeout', 'topic:pool']
  });
  const candidateIds = new Set(scopedHits.map((r) => r.eventId));
  assert.ok(candidateIds.has(a1.id));
  assert.ok(!candidateIds.has(b1.id));

  const docsA = [a1, a2, b1].filter((e) => candidateIds.has(e.id)).map((e) => ({
    id: e.id,
    text: e.content,
    seq: e.seq
  }));

  const ranked = rankBm25({ query: '连接池超时配置', docs: docsA });
  assert.ok(ranked.length >= 1);
  assert.ok(ranked.every((r) => r.id !== b1.id), 'repo_B must never appear in scope-isolated BM25 output');
  assert.equal(ranked[0].id, a1.id, 'relevant Chinese bigram doc must rank first');
  assert.ok(ranked[0].matchedTokens.length > 0);

  // Single doc with only '超时' bigram can also be recalled by '超时' sub-query.
  const onlyTimeoutDoc = [{ id: 'evt_timeout_only', text: '超时阈值说明', seq: 7 }, { id: 'evt_other', text: '散步记录', seq: 8 }];
  const subRanked = rankBm25({ query: '超时', docs: onlyTimeoutDoc });
  assert.equal(subRanked[0].id, 'evt_timeout_only');

  // English BM25 ranking and tie-break by seq ascending regardless of input array order.
  const tieDocs = [
    { id: 'evt_high_seq', text: 'timeouts configuration pool', seq: 9 },
    { id: 'evt_low_seq', text: 'timeouts configuration pool', seq: 2 }
  ];
  const tieRanked = rankBm25({ query: 'timeout', docs: tieDocs });
  assert.equal(tieRanked[0].id, 'evt_low_seq');
  assert.equal(tieRanked[0].score, tieRanked[1].score);

  assert.deepEqual(rankBm25({ query: 'hello', docs: [{ id: 'x', text: '', seq: 1 }] }), []);
});

test('tokenize produces Chinese bigrams and English lowercase + deterministic stems', () => {
  assert.deepEqual(tokenize('连接池'), ['连接', '接池']);
  assert.deepEqual(tokenize('超'), ['超']);
  assert.deepEqual(tokenize('连接池超时'), ['连接', '接池', '池超', '超时']);

  const timeouts = tokenize('Timeouts');
  assert.deepEqual(timeouts, ['timeouts', 'timeout'], "'timeouts' ends with 'ts' (not 'es'), so plural 's' rule yields stem 'timeout'");

  assert.deepEqual(tokenize('timeout'), ['timeout']);
  const running = tokenize('running');
  assert.ok(running.includes('running') && running.includes('runn'));
  const boxes = tokenize('boxes');
  assert.ok(boxes.includes('boxes') && boxes.includes('box'));
  assert.deepEqual(tokenize('glass'), ['glass'], "'ss' ending must not strip s");
});
