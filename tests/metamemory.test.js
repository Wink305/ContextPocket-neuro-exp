import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DECLARED_SLOTS,
  computeMetamemory,
  computeMetamemoryDetails,
  renderMetamemoryXml,
  renderConflictDisclosureXml
} from '../src/workspace/metamemory.js';
import { ContractValidationError } from '../src/errors.js';

test('metamemory slot_coverage (primary) and query_key_coverage (aux) are computed from final included items', () => {
  const details = computeMetamemoryDetails({
    declaredSlots: DEFAULT_DECLARED_SLOTS,
    querySparseKeys: ['topic:b', 'topic:a', 'topic:c', 'topic:a'],
    included: [
      { eventId: 'e_goal', slot: 'goal', sparseKeys: ['topic:goal'] },
      { eventId: 'e_ev', slot: 'evidence', sparseKeys: ['topic:a'] }
      // 'state' slot missing due to pruning; 'topic:b' not covered by any included item
    ],
    unresolvedConflicts: 1,
    sourceDriftCount: 2,
    prunedHighSalienceCount: 3
  });

  assert.ok(Math.abs(details.metamemory.slot_coverage - 2 / 3) < 1e-12);
  assert.ok(Math.abs(details.metamemory.query_key_coverage - 1 / 3) < 1e-12);
  assert.equal(details.metamemory.unresolved_conflicts, 1);
  assert.equal(details.metamemory.source_drift_count, 2);
  assert.equal(details.metamemory.pruned_high_salience_count, 3);

  assert.deepEqual(details.coveredSlots, ['goal', 'evidence']);
  assert.deepEqual(details.missingSlots, ['state']);
  assert.deepEqual(details.coveredQueryKeys, ['topic:a']);
  assert.deepEqual(details.missingQueryKeys, ['topic:b', 'topic:c']);

  // Vacuous denominators are defined as 1 and explicit.
  const vacuous = computeMetamemory({ declaredSlots: [], querySparseKeys: [], included: [] });
  assert.equal(vacuous.slot_coverage, 1);
  assert.equal(vacuous.query_key_coverage, 1);

  // Custom task-declared slots (e.g. current config value / goal / failure reason per docs/04).
  const custom = computeMetamemory({
    declaredSlots: ['config_value', 'goal_constraint', 'failure_cause'],
    included: [{ eventId: 'x', slot: 'config_value', sparseKeys: [] }]
  });
  assert.ok(Math.abs(custom.slot_coverage - 1 / 3) < 1e-12);
});

test('renderMetamemoryXml matches PLAN 6.3 exact attribute names, order and formatting', () => {
  const mm = computeMetamemory({
    declaredSlots: ['goal', 'state', 'evidence', 'extra'],
    querySparseKeys: ['k1', 'k2'],
    included: [
      { eventId: '1', slot: 'goal' },
      { eventId: '2', slot: 'state' },
      { eventId: '3', slot: 'evidence' }
    ],
    unresolvedConflicts: 0,
    sourceDriftCount: 1,
    prunedHighSalienceCount: 2
  });
  // slot coverage 3/4 -> 0.75; query key coverage 0/2 -> 0.50 (covered keys only from included sparseKeys)
  assert.equal(mm.slot_coverage, 0.75);
  assert.equal(mm.query_key_coverage, 0);
  const mm2 = computeMetamemory({
    declaredSlots: ['goal', 'state', 'evidence', 'extra'],
    querySparseKeys: ['k1', 'k2'],
    included: [
      { eventId: '1', slot: 'goal', sparseKeys: ['k1'] },
      { eventId: '2', slot: 'state' },
      { eventId: '3', slot: 'evidence', sparseKeys: ['k2'] }
    ],
    unresolvedConflicts: 0,
    sourceDriftCount: 1,
    prunedHighSalienceCount: 2
  });
  assert.equal(mm2.query_key_coverage, 1);
  // Use explicit coveredQueryKeys override to hit exact 0.50 example:
  const mmPlan = computeMetamemory({
    declaredSlots: ['a', 'b', 'c', 'd'],
    included: [{ eventId: '1', slot: 'a' }, { eventId: '2', slot: 'b' }, { eventId: '3', slot: 'c' }],
    coveredQueryKeys: ['k1'],
    querySparseKeys: ['k1', 'k2'],
    unresolvedConflicts: 0,
    sourceDriftCount: 1,
    prunedHighSalienceCount: 2
  });
  assert.equal(
    renderMetamemoryXml(mmPlan),
    '<metamemory slot_coverage="0.75" query_key_coverage="0.50" unresolved_conflicts="0" source_drift_count="1" pruned_high_salience="2" />'
  );

  assert.throws(() => computeMetamemory({ unresolvedConflicts: -1 }), ContractValidationError);
  assert.throws(() => computeMetamemory({ unresolvedConflicts: 1.5 }), ContractValidationError);
  assert.throws(() => computeMetamemory({ sourceDriftCount: -2 }), ContractValidationError);
  assert.throws(() => computeMetamemory({ prunedHighSalienceCount: 0.5 }), ContractValidationError);
  assert.throws(() => renderMetamemoryXml({ ...mmPlan, slot_coverage: 1.2 }), ContractValidationError);
});

test('renderConflictDisclosureXml discloses BOTH sides anchors, escapes XML, and marks truncation honestly', () => {
  assert.equal(renderConflictDisclosureXml({}), '');

  const xml = renderConflictDisclosureXml({
    conflicts: [{
      sourceId: 'evt_new',
      targetId: 'evt_old',
      sourceSeq: 2,
      targetSeq: 1,
      sourceContent: '新值是 <b>30</b> 秒 & "更优"',
      targetContent: '旧值是 60 秒 ' + '很长的说明'.repeat(50),
      sourceTrustTier: 'MODEL_INFERRED',
      targetTrustTier: 'USER_VERIFIED',
      sourceAnchor: { kind: 'none', uri: null, locator: null, contentHash: null },
      targetAnchor: { kind: 'external_current', uri: 'file:///etc/cfg.json?a=1&b=2', locator: 'L10-L20', contentHash: 'abc123' },
      reason: '权限不足冲突'
    }],
    needsRevalItems: [{ eventId: 'evt_dirty', seq: 3, content: '待复核下游结论', trustTier: 'USER_VERIFIED', dirtySourceIds: ['evt_old'] }],
    sourceDriftItems: [{ eventId: 'evt_drift', seq: 4, content: '锚点哈希已变化', trustTier: 'USER_VERIFIED', anchor: { uri: 'file:///a' } }],
    maxItems: 2,
    maxCharsPerItem: 20
  });

  assert.ok(xml.includes('epistemic_status="contested"'));
  assert.ok(xml.includes('<side_a event_id="evt_new" trust_tier="MODEL_INFERRED"'));
  assert.ok(xml.includes('<side_b event_id="evt_old" trust_tier="USER_VERIFIED"'));
  assert.ok(xml.includes('uri="file:///etc/cfg.json?a=1&amp;b=2"'));
  assert.ok(xml.includes('locator="L10-L20"'));
  assert.ok(xml.includes('content_hash="abc123"'));
  assert.ok(xml.includes('&lt;b&gt;30&lt;/b&gt;'));
  assert.ok(!xml.includes('<b>30</b>'));
  assert.ok(xml.includes('truncated="true"'));
  assert.ok(xml.includes('omitted_disclosure_count="1"'));
  assert.ok(xml.includes('type="source_drift"'), 'source_drift has priority over needs_reval when capped');
  assert.ok(!xml.includes('type="needs_reval"'), 'needs_reval item was the one truncated by maxItems=2');

  // Count-only disclosure (details capped upstream) still emits contested root and exact total counts.
  const countOnly = renderConflictDisclosureXml({ conflicts: [], unresolvedConflictCount: 7, maxItems: 5 });
  assert.ok(countOnly.includes('epistemic_status="contested"'));
  assert.ok(countOnly.includes('unresolved_conflicts="7"'));
  assert.ok(countOnly.endsWith('/>'));
});
