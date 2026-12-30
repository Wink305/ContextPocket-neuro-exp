import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VECTOR_PROVIDER_SCHEMA,
  REFERENCE_PROVIDER_NAME,
  REFERENCE_PROVIDER_VERSION,
  DEFAULT_VECTOR_DIMS,
  describeVectorProvider,
  toDerivationProviderSpec,
  assertOfflineVectorProvider,
  tokenizeForVector,
  createHashedLexicalVectorProvider
} from '../src/retrieve/vector-provider.js';
import { computeDerivationFingerprint } from '../src/governance/versioning.js';
import {
  GATE01_SEED_POOL,
  ROUTER_DIAGNOSTIC_SEED_POOL,
  STRUCTURE_ABLATION_SEED_POOL,
  SEMANTIC_BRIDGE_SEED_POOL,
  DUAL_VIEW_SEED_POOL,
  assertSeedPoolsDisjoint
} from '../src/governance/seeds.js';
import { getExperiment } from '../src/governance/experiments.js';

const SAMPLE_EVENTS = [
  { id: 'e1', content: 'deploy 失败 root cause = cache 预热未完成', project_id: 'p1', branch_id: 'b1', perspective_id: 'v1' },
  { id: 'e2', content: 'deploy 失败因为 cache 预热未完成', project_id: 'p1', branch_id: 'b1', perspective_id: 'v1' },
  { id: 'e3', content: '用户偏好深色主题', project_id: 'p2', branch_id: 'b1', perspective_id: 'v1' }
];

test('default vectorProvider stays null per RFC-04', () => {
  assert.equal(describeVectorProvider(null), null);
  assert.equal(describeVectorProvider(undefined), null);
  assert.equal(toDerivationProviderSpec(null), null);
  const base = computeDerivationFingerprint({ modules: [] });
  const withNull = computeDerivationFingerprint({ modules: [], vectorProvider: null });
  assert.equal(base.id, withNull.id);
});

test('descriptor normalization accepts string and { name, version } while flagging reference kind', () => {
  const fromString = describeVectorProvider('my-provider');
  assert.equal(fromString.name, 'my-provider');
  assert.equal(fromString.version, '0.0.0');
  assert.equal(fromString.schema, VECTOR_PROVIDER_SCHEMA);
  assert.equal(fromString.semanticClaim, false);

  const provider = createHashedLexicalVectorProvider({ events: SAMPLE_EVENTS });
  const d = provider.getDescriptor();
  assert.equal(d.name, REFERENCE_PROVIDER_NAME);
  assert.equal(d.version, REFERENCE_PROVIDER_VERSION);
  assert.equal(d.kind, 'offline-lexical-hash');
  assert.equal(d.dims, DEFAULT_VECTOR_DIMS);
  assert.equal(d.costClass, 'ZERO_LLM');
  assert.equal(d.network, false);
  assert.equal(d.semanticClaim, false);
  assert.deepEqual(toDerivationProviderSpec(provider), { name: REFERENCE_PROVIDER_NAME, version: REFERENCE_PROVIDER_VERSION });
});

test('D-09 network guard rejects network providers unless explicitly allowed', () => {
  const networkProvider = {
    name: 'remote-embed',
    version: '1.0.0',
    search: async () => [],
    getDescriptor: () => ({ name: 'remote-embed', version: '1.0.0', kind: 'external-embedding', network: true })
  };
  assert.throws(() => assertOfflineVectorProvider(networkProvider), /D-09/);
  assert.equal(assertOfflineVectorProvider(networkProvider, { allowNetwork: true }), true);
  assert.equal(assertOfflineVectorProvider(createHashedLexicalVectorProvider({ events: [] })), true);
});

test('offline reference provider is deterministic, L2-normalized and order-independent for search ties', async () => {
  const p1 = createHashedLexicalVectorProvider({ events: SAMPLE_EVENTS });
  const p2 = createHashedLexicalVectorProvider({ events: [...SAMPLE_EVENTS].reverse() });
  const v1 = p1.embed('deploy cache 预热');
  const v2 = p2.embed('deploy cache 预热');
  assert.deepEqual(v1, v2);
  const norm = Math.sqrt(v1.reduce((acc, x) => acc + x * x, 0));
  assert.ok(Math.abs(norm - 1) < 1e-3, `norm=${norm}`);

  const hits1 = await p1.search('deploy cache 预热', { limit: 10 });
  const hits2 = await p2.search('deploy cache 预热', { limit: 10 });
  assert.deepEqual(hits1, hits2);
  assert.ok(hits1.length >= 2);
  for (let i = 1; i < hits1.length; i += 1) {
    assert.ok(hits1[i - 1].score >= hits1[i].score);
    if (hits1[i - 1].score === hits1[i].score) assert.ok(hits1[i - 1].eventId < hits1[i].eventId);
  }
});

test('offline reference provider applies scope filter and returns no hits for empty query', async () => {
  const p = createHashedLexicalVectorProvider({ events: SAMPLE_EVENTS });
  const hits = await p.search('deploy cache 预热', { projectId: 'p1', branchId: 'b1', perspectiveId: 'v1', limit: 10 });
  assert.ok(hits.every((h) => h.eventId !== 'e3'));
  assert.deepEqual(await p.search('   ', {}), []);
});

test('tokenization handles latin words and CJK bigrams deterministically', () => {
  const tokens = tokenizeForVector('Cache 预热 Deploy');
  assert.ok(tokens.includes('w:cache'));
  assert.ok(tokens.includes('w:deploy'));
  assert.ok(tokens.includes('c:预热'));
  assert.deepEqual(tokens, tokenizeForVector('Cache 预热 Deploy'));
});

test('D fingerprint changes when vector provider descriptor changes', () => {
  const providerA = createHashedLexicalVectorProvider({ events: [], name: 'offline-lexical-hash', version: '0.1.0' });
  const providerB = createHashedLexicalVectorProvider({ events: [], name: 'offline-lexical-hash', version: '0.2.0' });
  const a = computeDerivationFingerprint({ modules: [], vectorProvider: providerA });
  const b = computeDerivationFingerprint({ modules: [], vectorProvider: providerB });
  assert.notEqual(a.id, b.id);
  assert.equal(a.id, computeDerivationFingerprint({ modules: [], vectorProvider: providerA }).id);
});

test('seed pools including semantic-bridge and dual-view stay disjoint', () => {
  assert.equal(
    assertSeedPoolsDisjoint(
      GATE01_SEED_POOL,
      ROUTER_DIAGNOSTIC_SEED_POOL,
      STRUCTURE_ABLATION_SEED_POOL,
      SEMANTIC_BRIDGE_SEED_POOL,
      DUAL_VIEW_SEED_POOL
    ),
    true
  );
});

test('architecture v2 experiments EXP-06..EXP-12 are registered', () => {
  for (let i = 6; i <= 12; i += 1) {
    const exp = getExperiment(`EXP-${String(i).padStart(2, '0')}`);
    assert.ok(exp.hypothesis.length > 0);
    assert.ok(exp.primaryMetric.length > 0);
    assert.ok(exp.guardMetric.length > 0);
    assert.ok(exp.stopCondition.length > 0);
  }
  assert.equal(getExperiment('EXP-06').status, 'completed_offline');
  assert.equal(getExperiment('EXP-09').milestone, 'M0.1.6-3');
});
