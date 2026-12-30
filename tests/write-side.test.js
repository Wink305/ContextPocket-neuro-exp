import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  WRITE_SIDE_PIPELINE_SCHEMA,
  EVENT_BOUNDARY_SCHEMA,
  GATE_DECISION_SCHEMA,
  PATTERN_SEPARATOR_SCHEMA,
  SPACETIME_GRID_SCHEMA,
  HABITUATION_SCHEMA,
  normalizeWriteSideConfig,
  extractWriteSideContext,
  EventBoundarySegmenter,
  segmentEventBlocks,
  PatternSeparator,
  injectPatternContext,
  SpacetimeGridEncoder,
  PredictionErrorGate,
  HabituationSensitizationFilter,
  computeWriteSidePipelineSummary,
  runWriteSidePipeline
} from '../src/experimental/write-side.js';
import { createEventLog } from '../src/store/event-log.js';
import { materializeL1, computeL1Hash, listL1Events } from '../src/store/lsm-layers.js';
import { LsmSnapshotManager } from '../src/experimental/sleep-batch.js';
import { createRuntime } from '../src/runtime.js';
import { createClock } from '../src/clock.js';

const T0 = Date.parse('2026-12-30T08:00:00.000Z');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpn-write-side-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

function ev(i, overrides = {}) {
  return {
    id: `evt_${String(i).padStart(16, '0')}`,
    seq: i,
    kind: 'claim',
    content: `fact ${i} topic:alpha`,
    signal_source: 'user_instruction',
    trustTier: 'USER_VERIFIED',
    recorded_sim_time: new Date(T0 + i * 60000).toISOString(),
    branch_id: 'main',
    perspective_id: 'global',
    scope: { project_id: 'p1' },
    sparseKeys: ['topic:alpha'],
    supersedesIds: [],
    provenance: { parentIds: [], derivedFrom: [] },
    ...overrides
  };
}

function makeEvents() {
  return [
    ev(1, { content: 'repo A rule topic:alpha value=1', encoding_gain: 0.5 }),
    ev(2, { content: 'repo A rule topic:alpha follow-up', sparseKeys: ['topic:alpha'], encoding_gain: 0.5 }),
    ev(3, { kind: 'tool_result', signal_source: 'tool_exit_code', content: 'exit_code=0 command=status topic:beta', sparseKeys: ['topic:beta'], encoding_gain: 0.4 }),
    ev(4, { content: 'completely new topic:zeta topic:omega value=9', sparseKeys: ['topic:zeta', 'topic:omega'], encoding_gain: 0.6 }),
    ev(5, { scope: { project_id: 'p2' }, content: 'repo B rule topic:alpha value=2', encoding_gain: 0.5 }),
    ev(6, { scope: { project_id: 'p2' }, content: 'repo B rule topic:alpha value=2', encoding_gain: 0.5 }),
    ev(7, { kind: 'redline', trustTier: 'SYSTEM_REDLINE', signal_source: 'user_instruction', content: 'never leak secrets topic:alpha', sparseKeys: ['topic:alpha'], encoding_gain: 0.2 })
  ];
}

test('EventBoundarySegmenter splits deterministically on scope/tool/jaccard/supersession and retains all events', () => {
  const events = makeEvents();
  events[5] = { ...events[5], supersedesIds: [events[4].id] };
  events.push(ev(8, { content: 'different keys topic:gamma', sparseKeys: ['topic:gamma'] }));
  events.push(ev(9, { content: 'unrelated zzz topic:zeta topic:omega topic:theta', sparseKeys: ['topic:zeta', 'topic:omega', 'topic:theta'] }));
  const a = segmentEventBlocks(events);
  const b = segmentEventBlocks([...events].reverse());
  assert.equal(a.schema, EVENT_BOUNDARY_SCHEMA);
  assert.deepEqual(a, b);
  assert.equal(a.episodes.length, a.boundaryCount + 1);
  const allIds = a.episodes.flatMap((ep) => ep.eventIds).sort();
  assert.deepEqual(allIds, events.map((e) => e.id).sort());
  const reasons = a.boundaries.flatMap((x) => x.reasons);
  assert.ok(reasons.includes('scope_change'));
  assert.ok(reasons.includes('tool_kind_shift'));
  assert.ok(reasons.includes('supersession'));
  assert.ok(reasons.includes('jaccard_distance'));
  for (const ep of a.episodes) {
    assert.match(ep.simHash, /^[0-9a-f]{16}$/);
    assert.equal(ep.eventCount, ep.eventIds.length);
    assert.ok(ep.seqFrom <= ep.seqTo);
  }
  assert.equal(new EventBoundarySegmenter().segment([]).episodeCount, 0);
});

test('SpacetimeGridEncoder produces deterministic multi-scale logical coordinates', () => {
  const events = makeEvents();
  const enc = new SpacetimeGridEncoder();
  const g1 = enc.encode(events[0]);
  const g1b = enc.encode(events[0]);
  assert.deepEqual(g1, g1b);
  assert.equal(g1.schema, SPACETIME_GRID_SCHEMA);
  assert.equal(g1.timeCells.length, 4);
  assert.match(g1.gridHash, /^[0-9a-f]{64}$/);
  assert.ok(g1.coordinate.startsWith('sp:ctx_'));
  const g2 = enc.encode(events[1]);
  assert.notEqual(g1.coordinate, g2.coordinate);
  assert.notEqual(g1.timeCells[0].index, g2.timeCells[0].index);
  const allA = enc.encodeAll(events);
  const allB = enc.encodeAll([...events].reverse());
  assert.equal(allA.gridSetHash, allB.gridSetHash);
});

test('PatternSeparator injects context-discriminating signature without mutating content', () => {
  const a = ev(1, { scope: { project_id: 'repo_A' }, content: 'same keys topic:alpha', sparseKeys: ['topic:alpha'] });
  const b = ev(2, { scope: { project_id: 'repo_B' }, content: 'same keys topic:alpha', sparseKeys: ['topic:alpha'] });
  const sep = new PatternSeparator();
  const pa = sep.separate(a);
  const pb = sep.separate(b);
  assert.equal(pa.schema, PATTERN_SEPARATOR_SCHEMA);
  assert.notEqual(pa.contextDiscriminator, pb.contextDiscriminator);
  assert.notEqual(pa.patternSignature, pb.patternSignature);
  assert.equal(pa.baseSignature, pb.baseSignature, 'base signature is context-blind');
  const draft = { kind: 'claim', content: 'same keys topic:alpha', sparseKeys: ['topic:alpha'], context_env: 'repo_A', branch_id: 'main', perspective_id: 'global' };
  const injected = injectPatternContext(draft);
  assert.equal(injected.content, draft.content);
  assert.ok(injected.sparseKeys.includes(extractWriteSideContext({ ...a, seq: 0 }).contextDiscriminator));
  assert.deepEqual(draft.sparseKeys, ['topic:alpha'], 'input draft not mutated');
  const again = injectPatternContext(injected);
  assert.deepEqual(again.sparseKeys, injected.sparseKeys, 'idempotent injection');
});

test('PredictionErrorGate only modulates encoding_gain and never blocks ledger append (Kill regression)', (t) => {
  const events = makeEvents();
  const gate = new PredictionErrorGate();
  const novel = gate.evaluate(events[0], []);
  assert.equal(novel.schema, GATE_DECISION_SCHEMA);
  assert.equal(novel.writeAllowed, true);
  assert.equal(novel.ledgerWriteBlocked, false);
  assert.equal(novel.predictionError, 1);
  assert.ok(novel.encodingGainMultiplier > 1);
  const repeated = gate.evaluate(events[1], [events[0]]);
  assert.ok(repeated.predictionError < 1);
  assert.ok(repeated.encodingGainMultiplier < 1);
  assert.equal(repeated.writeAllowed, true);
  const redline = gate.evaluate(events[6], [events[0]]);
  assert.equal(redline.predictionError, 1);
  assert.equal(redline.protectedSignal, true);
  const failure = gate.evaluate(ev(8, { kind: 'failure_episode', content: 'exit_code=1 command=run' }), []);
  assert.ok(failure.predictionError >= 0.75);
  for (const d of [novel, repeated, redline, failure]) {
    assert.equal(d.writeAllowed, true);
    assert.equal(d.ledgerWriteBlocked, false);
    assert.ok(d.recommendedEncodingGain >= 0 && d.recommendedEncodingGain <= 1);
  }
  const low = gate.evaluate(ev(9, { encoding_gain: 0 }), []);
  assert.equal(low.recommendedEncodingGain, 0);
  assert.equal(low.writeAllowed, true, 'even zero gain must be written, never blocked');

  const applied = gate.applyToDraft({ kind: 'claim', content: 'x', sparseKeys: ['topic:alpha'], context_env: 'p1', encoding_gain: 0.5 }, []);
  assert.equal(applied.decision.writeAllowed, true);
  assert.equal(applied.draft.content, 'x');
  assert.ok(applied.draft.encoding_gain >= 0 && applied.draft.encoding_gain <= 1);

  const dir = tempDir(t);
  const log = createEventLog({ filePath: path.join(dir, 'events.jsonl') });
  const drafts = [
    { kind: 'claim', content: 'novel first', sparseKeys: ['topic:x'], signal_source: 'user_instruction', recorded_sim_time: new Date(T0).toISOString(), scope: { project_id: 'p1' }, encoding_gain: 0.1 },
    { kind: 'claim', content: 'novel second', sparseKeys: ['topic:x'], signal_source: 'user_instruction', recorded_sim_time: new Date(T0 + 60000).toISOString(), scope: { project_id: 'p1' }, encoding_gain: 0.1 }
  ];
  const appended = [];
  for (const draft of drafts) {
    const out = gate.applyToDraft(draft, appended);
    appended.push(log.append(out.draft));
  }
  assert.equal(appended.length, 2);
  assert.equal(log.readAll().length, 2, 'gate never drops a write');
});

test('HabituationSensitizationFilter folds repeats with count + first/last refs and sensitizes redlines', () => {
  const repeated = [
    ev(1, { content: 'repeat same', sparseKeys: ['topic:r'], encoding_gain: 0.5 }),
    ev(2, { content: 'repeat same', sparseKeys: ['topic:r'], encoding_gain: 0.5 }),
    ev(3, { content: 'repeat same', sparseKeys: ['topic:r'], encoding_gain: 0.5 }),
    ev(4, { kind: 'redline', trustTier: 'SYSTEM_REDLINE', signal_source: 'user_instruction', content: 'redline rule', sparseKeys: ['topic:red'] }),
    ev(5, { kind: 'redline', trustTier: 'SYSTEM_REDLINE', signal_source: 'user_instruction', content: 'redline rule', sparseKeys: ['topic:red'] })
  ];
  const filter = new HabituationSensitizationFilter();
  const res = filter.evaluateAll(repeated);
  assert.equal(res.schema, HABITUATION_SCHEMA);
  assert.deepEqual(res.decisions.slice(0, 3).map((d) => d.action), ['neutral', 'habituate', 'habituate']);
  assert.ok(res.decisions.slice(3).every((d) => d.action === 'sensitize' && d.sensitivityMultiplier > 1));
  assert.ok(res.decisions.every((d) => d.writeAllowed === true && d.ledgerWriteBlocked === false));
  const fold = res.folds.find((f) => f.contentFingerprint !== undefined && f.eventIds.length === 3);
  assert.ok(fold);
  assert.equal(fold.count, 3);
  assert.deepEqual(fold.eventIds, [repeated[0].id, repeated[1].id, repeated[2].id]);
  assert.equal(fold.firstRef.eventId, repeated[0].id);
  assert.equal(fold.lastRef.eventId, repeated[2].id);
  assert.equal(fold.sourceTag, 'NREM_ABSTRACT');
  const redFold = res.folds.find((f) => f.eventIds.length === 2);
  assert.ok(redFold && redFold.protected === true);
  assert.equal(redFold.sourceTag, 'NREM_ABSTRACT');
  assert.equal(res.metrics.ledgerDeletes, 0);
  assert.equal(res.metrics.writesBlocked, 0);
  assert.equal(res.metrics.inputCount, 5);
});

test('runWriteSidePipeline is deterministic, pure, retains every event and reports zero omissions', () => {
  const events = makeEvents();
  const frozenBefore = JSON.stringify(events);
  const a = runWriteSidePipeline({ events });
  const b = runWriteSidePipeline({ events: [...events].reverse() });
  assert.equal(a.schema, WRITE_SIDE_PIPELINE_SCHEMA);
  assert.equal(a.pipelineHash, b.pipelineHash);
  assert.equal(JSON.stringify(events), frozenBefore, 'input events never mutated');
  assert.equal(a.metrics.inputEventCount, events.length);
  assert.equal(a.metrics.retainedEventCount, events.length);
  assert.equal(a.metrics.blockedWriteCount, 0);
  assert.equal(a.metrics.criticalFactOmissionCount, 0);
  assert.equal(a.events.length, events.length);
  assert.ok(a.events.every((x) => x.writeAllowed === true && x.ledgerWriteBlocked === false));
  assert.ok(a.blocks.length >= 4);
  assert.ok(a.habituation.folds.length >= 1);
  const summary = computeWriteSidePipelineSummary(a);
  assert.equal(summary.pipelineHash, a.pipelineHash);
  assert.equal(summary.blockedWriteCount, 0);
  assert.throws(() => normalizeWriteSideConfig({ unknownKey: 1 }), /unknown writeSide config/);
  assert.throws(() => normalizeWriteSideConfig({ jaccardThreshold: 2 }), /jaccardThreshold/);
});

test('materializeL1 opt-in writeSide uses event boundaries/spacetime while default L1 stays unchanged', () => {
  const events = makeEvents();
  const defaultA = materializeL1({ events });
  const defaultB = materializeL1({ events: [...events].reverse() });
  assert.deepEqual(defaultA, defaultB);
  assert.equal(defaultA.blocks.every((b) => b.events.every((e) => e.writeSide === undefined)), true);
  const wsA = materializeL1({ events, writeSide: {} });
  const wsB = materializeL1({ events: [...events].reverse(), writeSide: {} });
  assert.deepEqual(wsA, wsB);
  assert.notEqual(computeL1Hash(wsA), computeL1Hash(defaultA));
  assert.ok(wsA.blockCount > defaultA.blockCount);
  assert.equal(listL1Events(wsA).length, events.length);
  for (const block of wsA.blocks) {
    assert.ok(block.grid.spacetime);
    assert.match(block.grid.spacetime.gridHash, /^[0-9a-f]{64}$/);
    assert.ok(Array.isArray(block.grid.boundaryReasons));
    for (const e of block.events) {
      assert.equal(e.writeSide.writeAllowed, true);
      assert.equal(e.writeSide.ledgerWriteBlocked, false);
      assert.match(e.writeSide.spacetime.coordinate, /^sp:ctx_/);
    }
  }
});

test('LsmSnapshotManager supports opt-in writeSide snapshots with replay equality and read-only ledger', (t) => {
  const dir = tempDir(t);
  const logPath = path.join(dir, 'events.jsonl');
  const log = createEventLog({ filePath: logPath });
  for (const e of makeEvents()) {
    log.append({
      kind: e.kind,
      content: e.content,
      signal_source: e.signal_source,
      trustTier: e.trustTier,
      recorded_sim_time: e.recorded_sim_time,
      scope: e.scope,
      branch_id: e.branch_id,
      perspective_id: e.perspective_id,
      sparseKeys: e.sparseKeys,
      encoding_gain: e.encoding_gain,
      supersedesIds: e.supersedesIds
    });
  }
  const before = fs.readFileSync(logPath);
  const events = log.readAll();
  const m1 = new LsmSnapshotManager({ writeSide: {} });
  const m2 = new LsmSnapshotManager({ writeSide: {} });
  m1.refresh({ events, logicalNowMs: T0 + 10 * 60000 });
  m2.refresh({ events, logicalNowMs: T0 + 10 * 60000 });
  const s1 = m1.getActiveSnapshot();
  const s2 = m2.getActiveSnapshot();
  assert.equal(s1.snapshotHash, s2.snapshotHash);
  assert.equal(m1.checkActiveValidity({ events }).valid, true);
  assert.equal(s1.layers.L1.blocks.some((b) => b.grid.spacetime !== undefined), true);
  const def = new LsmSnapshotManager();
  def.refresh({ events, logicalNowMs: T0 + 10 * 60000 });
  assert.notEqual(s1.head.layerHashes.L1, def.getActiveSnapshot().head.layerHashes.L1);
  assert.deepEqual(fs.readFileSync(logPath), before, 'ledger bytes untouched');
});

test('default runtime trunk behavior is unchanged when offline write-side modules are used separately', (t) => {
  const dir = tempDir(t);
  const clock = createClock('2026-12-30T08:00:00.000Z');
  const rt = createRuntime({
    rootDir: dir,
    clock,
    budgetProfile: { budgetTokens: 4096 },
    routerMode: 'auto',
    defaultProjectId: 'p1'
  });
  t.after(() => { try { rt.close(); } catch { /* ignore */ } });
  const before = rt.pushTurn({ text: '基础规则 topic:alpha value=1', kind: 'claim' });
  const ledgerBefore = fs.readFileSync(rt.logPath, 'utf8');
  const events = rt.store.eventsById ? [...rt.store.eventsById.values()] : [];
  const pipe = runWriteSidePipeline({ events: events.length > 0 ? events : [ev(1)] });
  assert.equal(pipe.metrics.blockedWriteCount, 0);
  assert.equal(fs.readFileSync(rt.logPath, 'utf8'), ledgerBefore, 'offline pipeline does not touch runtime ledger');
  const after = rt.pushTurn({ text: '第二条规则 topic:beta value=2', kind: 'claim' });
  assert.ok(after.event.seq > before.event.seq);
  assert.equal(rt.store.eventsById.size, 2);
});
