import test from 'node:test';
import assert from 'node:assert/strict';
import { createDerivedStore } from '../src/store/derived-store.js';
import { propagateInvalidation } from '../src/graph/dirty-bit.js';
import { computeEventId, normalizeEventDraft } from '../src/schema/event.js';

let nextSeq = 0;
function synthEvent(draftFields) {
  nextSeq += 1;
  const draft = normalizeEventDraft({
    kind: 'claim',
    signal_source: 'user_instruction',
    scope: { project_id: 'repo_A' },
    ...draftFields,
    recorded_sim_time: draftFields.recorded_sim_time || new Date(Date.parse('2026-12-26T00:00:00.000Z') + nextSeq * 1000).toISOString()
  });
  const id = computeEventId({ seq: nextSeq, ...draft });
  return { ...draft, id, seq: nextSeq };
}

function ingestAll(events) {
  const store = createDerivedStore();
  for (const e of events) store.applyEvent(e);
  return store;
}

test('dirty-bit multi-hop cascade marks C1..C5, D1, D2 but never independent I1..I3', () => {
  nextSeq = 0;
  const p = synthEvent({ content: '前提 P' });
  const cs = [1, 2, 3, 4, 5].map((i) => synthEvent({ content: `结论 C${i}`, provenance: { derivedFrom: [p.id] } }));
  const d1 = synthEvent({ content: '二层结论 D1', provenance: { derivedFrom: [cs[0].id, cs[1].id] } });
  const d2 = synthEvent({ content: '二层结论 D2', provenance: { derivedFrom: [cs[2].id] } });
  const independents = [1, 2, 3].map((i) => synthEvent({ content: `独立结论 I${i}` }));
  const p2 = synthEvent({ content: '新前提 P2', supersedesIds: [p.id] });

  const store = ingestAll([p, ...cs, d1, d2, ...independents, p2]);

  assert.equal(store.getState(p.id).status, 'superseded');
  for (const node of [...cs, d1, d2]) {
    const st = store.getState(node.id);
    assert.equal(st.status, 'needs_reval', `${node.content} must become needs_reval`);
    assert.ok(st.dirtySourceIds.includes(p.id), `${node.content} dirtySourceIds must include root P.id`);
  }
  for (const ind of independents) {
    const st = store.getState(ind.id);
    assert.equal(st.status, 'active', `${ind.content} must stay active`);
    assert.deepEqual(st.dirtySourceIds, []);
  }
});

test('dirty-bit cycle guard terminates in finite steps and preserves superseded status', () => {
  nextSeq = 0;
  const a = synthEvent({ content: 'A' });
  const b = synthEvent({ content: 'B' });
  const c = synthEvent({ content: 'C' });
  const leaf = synthEvent({ content: 'D leaf' });
  const store = ingestAll([a, b, c, leaf]);

  // Build a closed dependency cycle A -> B -> C -> A and a downstream leaf D.
  store.dependentsOf.set(a.id, new Set([b.id]));
  store.dependentsOf.set(b.id, new Set([c.id]));
  store.dependentsOf.set(c.id, new Set([a.id, leaf.id]));

  const affected = propagateInvalidation(store, a.id, {
    simTime: new Date(Date.parse('2026-12-26T01:00:00Z')).toISOString()
  });
  assert.ok(affected.length <= 4);
  assert.equal(store.getState(a.id).status, 'active', 'cycle must not dirty the start node itself');
  assert.equal(store.getState(b.id).status, 'needs_reval');
  assert.equal(store.getState(c.id).status, 'needs_reval');
  assert.equal(store.getState(leaf.id).status, 'needs_reval');

  // Pre-superseded downstream node keeps superseded status during propagation.
  const other = synthEvent({ content: 'other downstream' });
  store.applyEvent(other);
  store.dependentsOf.get(leaf.id) || store.dependentsOf.set(leaf.id, new Set());
  store.dependentsOf.get(leaf.id).add(other.id);
  store.states.get(other.id).status = 'superseded';

  propagateInvalidation(store, a.id, { simTime: a.recorded_sim_time });
  assert.equal(store.getState(other.id).status, 'superseded');
});
