import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEventLog } from '../src/store/event-log.js';
import { createProposalJournal } from '../src/store/proposal-journal.js';
import { rebuildDerived } from '../src/store/derived-store.js';
import { createRuntime } from '../src/runtime.js';
import {
  SOURCE_TAGS,
  canDowngradeSourceTag,
  downgradeSourceTag,
  capSourceTag,
  combineSourceTags,
  deriveSourceTag,
  ledgerEventSourceTag,
  assertNoSourceUpgrade,
  assertSourceTagDowngrade
} from '../src/experimental/source-tag.js';
import {
  parseModuleRef,
  formatModuleRef,
  classifyModuleVersionBump,
  affectedLayersForBump,
  computeLayerFingerprint,
  computeLayeredMerkleRoot,
  buildLayeredDerivation
} from '../src/governance/layered-merkle.js';
import { computeDerivationFingerprint, LEDGER_VERSION, KERNEL_CONTRACT_ID } from '../src/governance/versioning.js';
import {
  materializeL1,
  computeL1Hash,
  buildL2,
  computeL2Hash,
  buildL3,
  computeL3Hash,
  buildL0MemTable,
  clearL0MemTable
} from '../src/store/lsm-layers.js';
import {
  LsmSnapshotManager,
  rebuildLsmSnapshot,
  runMinimalSleepCycle,
  scheduleSpacingPriority,
  normalizeSleepBudgets,
  DEFAULT_SLEEP_BUDGETS
} from '../src/experimental/sleep-batch.js';
import { ContractValidationError } from '../src/errors.js';

const T0 = Date.parse('2026-12-26T12:00:00.000Z');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpn-lsm-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

function makeLedger(dir) {
  const logPath = path.join(dir, 'events.jsonl');
  const journalPath = path.join(dir, 'proposal-journal.jsonl');
  const log = createEventLog({ filePath: logPath });
  const events = [];
  const push = (draft) => {
    const e = log.append(draft);
    events.push(e);
    return e;
  };
  const base = (i, extra = {}) => ({
    kind: 'claim',
    content: `ledger fact ${i} topic:alpha topic:beta`,
    signal_source: 'user_instruction',
    recorded_sim_time: new Date(T0 + i * 60000).toISOString(),
    scope: { project_id: 'p1' },
    sparseKeys: [`topic:alpha`, `topic:beta`],
    ...extra
  });
  push(base(1));
  push(base(2, { sparseKeys: ['topic:alpha', 'topic:gamma'], content: 'second fact gamma' }));
  const fail = push({
    kind: 'failure_episode',
    content: 'signal_source=test_runner outcome=failure exit_code=1 command=node test',
    signal_source: 'test_runner',
    trustTier: 'USER_VERIFIED',
    recorded_sim_time: new Date(T0 + 3 * 60000).toISOString(),
    scope: { project_id: 'p1' },
    sparseKeys: ['topic:alpha'],
    failure: {
      trigger_signature: 'sig-1',
      failure_source_kind: 'test_runner',
      observed_symptom: 'test failed',
      inferred_cause: null,
      scope_hash: 'scope-1'
    }
  });
  const other = push({
    kind: 'claim',
    content: 'other project fact topic:alpha',
    signal_source: 'user_instruction',
    recorded_sim_time: new Date(T0 + 4 * 60000).toISOString(),
    scope: { project_id: 'p2' },
    sparseKeys: ['topic:alpha'],
    branch_id: 'main'
  });
  const success = push({
    kind: 'tool_result',
    content: 'signal_source=test_runner outcome=success exit_code=0 command=node test',
    signal_source: 'test_runner',
    trustTier: 'USER_VERIFIED',
    recorded_sim_time: new Date(T0 + 5 * 60000).toISOString(),
    scope: { project_id: 'p1' },
    sparseKeys: [],
    provenance: { parentIds: [events[0].id] }
  });
  const late = push({
    kind: 'claim',
    content: 'later same-scope fact topic:beta',
    signal_source: 'user_instruction',
    recorded_sim_time: new Date(T0 + 6 * 60000).toISOString(),
    scope: { project_id: 'p1' },
    sparseKeys: ['topic:beta']
  });
  log.close();
  return { logPath, journalPath, events, fail, other, success, late };
}

function makeTagModule() {
  return {
    name: 'LsmTagMod',
    version: '0.1.0',
    initialParams: { marker: 1 },
    neutralDefaults: {},
    s2Derive({ event, params }) {
      return {
        features: { marker: params.marker },
        proposals: [{
          type: 'derived_tag',
          targetEventId: event.id,
          key: 'LsmTagMod.mark',
          value: String(event.seq * params.marker),
          idempotencyKey: `LsmTagMod-mark-${event.id}`
        }]
      };
    }
  };
}

test('SourceTag lattice enforces only-downgrade and caps synthesis', () => {
  assert.deepEqual([...SOURCE_TAGS].sort(), ['ANALOGY', 'DIRECT_LEDGER', 'NREM_ABSTRACT', 'REM_BRIDGE', 'USER_VERIFIED']);
  assert.equal(canDowngradeSourceTag('USER_VERIFIED', 'NREM_ABSTRACT'), true);
  assert.equal(canDowngradeSourceTag('NREM_ABSTRACT', 'USER_VERIFIED'), false);
  assert.equal(canDowngradeSourceTag('USER_VERIFIED', 'ANALOGY'), true);
  assert.equal(canDowngradeSourceTag('ANALOGY', 'REM_BRIDGE'), false);
  assert.equal(canDowngradeSourceTag('USER_VERIFIED', 'DIRECT_LEDGER'), false);
  assert.equal(downgradeSourceTag('REM_BRIDGE', 'REM_BRIDGE'), 'REM_BRIDGE');
  assert.throws(() => assertSourceTagDowngrade('REM_BRIDGE', 'NREM_ABSTRACT'), ContractValidationError);
  assert.throws(() => downgradeSourceTag('ANALOGY', 'DIRECT_LEDGER'), ContractValidationError);
  assert.equal(capSourceTag('USER_VERIFIED', 'NREM_ABSTRACT'), 'NREM_ABSTRACT');
  assert.equal(capSourceTag('ANALOGY', 'NREM_ABSTRACT'), 'ANALOGY');
  assert.equal(combineSourceTags(['DIRECT_LEDGER', 'NREM_ABSTRACT', 'USER_VERIFIED']), 'NREM_ABSTRACT');
  assert.equal(deriveSourceTag(['USER_VERIFIED', 'DIRECT_LEDGER'], { cap: 'REM_BRIDGE' }), 'REM_BRIDGE');
  assert.equal(ledgerEventSourceTag({ trustTier: 'USER_VERIFIED' }), 'USER_VERIFIED');
  assert.equal(ledgerEventSourceTag({ trustTier: 'MODEL_INFERRED' }), 'DIRECT_LEDGER');
  assert.equal(assertNoSourceUpgrade('NREM_ABSTRACT', 'REM_BRIDGE'), 'REM_BRIDGE');
  assert.throws(() => assertNoSourceUpgrade('NREM_ABSTRACT', 'DIRECT_LEDGER'), ContractValidationError);
  assert.throws(() => combineSourceTags([]), ContractValidationError);
});

test('RFC-15 module refs, semver bump rules and layered Merkle root are deterministic', () => {
  const ref = parseModuleRef('sleep/nrem_fold@1.2.3');
  assert.equal(ref.subsystem, 'sleep');
  assert.equal(ref.module, 'nrem_fold');
  assert.equal(ref.version, '1.2.3');
  assert.equal(formatModuleRef({ subsystem: 'sleep', module: 'nrem_fold', version: '1.2.3' }), 'sleep/nrem_fold@1.2.3');
  assert.throws(() => parseModuleRef('Sleep/Bad@1.0'), ContractValidationError);
  assert.equal(classifyModuleVersionBump('1.0.0', '1.0.1'), 'patch');
  assert.equal(classifyModuleVersionBump('1.0.0', '1.1.0'), 'minor');
  assert.equal(classifyModuleVersionBump('1.0.0', '2.0.0'), 'major');
  assert.equal(classifyModuleVersionBump('1.0.0', '1.0.0'), 'equal');
  assert.deepEqual([...affectedLayersForBump('L1', 'patch')], []);
  assert.deepEqual([...affectedLayersForBump('L1', 'minor')], []);
  assert.deepEqual([...affectedLayersForBump('L1', 'major')], ['L1', 'L2', 'L3', 'cartridge']);
  assert.deepEqual([...affectedLayersForBump('L2', 'major')], ['L2', 'L3', 'cartridge']);

  const modules = [
    { ref: 'sleep/nrem_fold@1.0.0', name: 'NremFold', version: '1.0.0', layer: 'L2', params: { minSupport: 2 } },
    { ref: 'gate/prediction_error@0.1.0', name: 'PredictionErrorGate', version: '0.1.0', layer: 'L1', params: { alpha: 0.2 } }
  ];
  const a = buildLayeredDerivation({ modules, derivedConfig: { dirtyBitEnabled: true } });
  const b = buildLayeredDerivation({
    modules: [...modules].reverse(),
    derivedConfig: { dirtyBitEnabled: true }
  });
  assert.equal(a.flatId, b.flatId);
  assert.equal(a.root.fullHash, b.root.fullHash);
  assert.equal(a.layers.L1.fullHash, b.layers.L1.fullHash);
  assert.equal(a.layers.L2.fullHash, b.layers.L2.fullHash);
  assert.notEqual(a.layers.L1.fullHash, a.layers.L2.fullHash);
  // Flat D calculation itself is unchanged by RFC-15 (same function, same result).
  const flat = computeDerivationFingerprint({ modules, derivedConfig: { dirtyBitEnabled: true } });
  assert.equal(a.flatId, flat.id);
  // Layer fingerprint changes when its module params change; other layer untouched.
  const changed = buildLayeredDerivation({
    modules: [{ ...modules[0], params: { minSupport: 3 } }, modules[1]],
    derivedConfig: { dirtyBitEnabled: true }
  });
  assert.notEqual(changed.layers.L2.fullHash, a.layers.L2.fullHash);
  assert.equal(changed.layers.L1.fullHash, a.layers.L1.fullHash);
  assert.notEqual(changed.root.fullHash, a.root.fullHash);
  const manualRoot = computeLayeredMerkleRoot(a.layers);
  assert.equal(manualRoot.fullHash, a.root.fullHash);
  const manualL3 = computeLayerFingerprint({ layer: 'L3', modules, derivedConfig: { dirtyBitEnabled: true } });
  assert.equal(manualL3.fullHash, a.layers.L3.fullHash);
});

test('L1 blocks are immutable deterministic scope runs with spacetime coordinates', (t) => {
  const dir = tempDir(t);
  const { events, logPath } = makeLedger(dir);
  const a = materializeL1({ events });
  const b = materializeL1({ events: [...events].reverse() });
  assert.equal(computeL1Hash(a), computeL1Hash(b));
  assert.equal(a.eventCount, events.length);
  // p1 contiguous run then p2 run then p1 late run => 3 blocks
  assert.equal(a.blockCount, 3);
  assert.deepEqual(a.blocks.map((blk) => blk.scope.project_id), ['p1', 'p2', 'p1']);
  assert.equal(a.blocks[0].grid.seqFrom, 1);
  assert.equal(a.blocks[0].grid.seqTo, 3);
  assert.ok(Object.isFrozen(a.blocks[0]));
  assert.ok(a.blocks[0].seqRange.from < a.blocks[0].seqRange.to);
  // Read-only: ledger bytes unchanged by materialization.
  const before = fs.readFileSync(logPath);
  materializeL1({ events });
  assert.deepEqual(fs.readFileSync(logPath), before);
});

test('S6 sleep cycle: deterministic, logical-clock driven, budget bounded and SourceTag downgraded', (t) => {
  const dir = tempDir(t);
  const { events } = makeLedger(dir);
  const now = T0 + 24 * 3600 * 1000;
  const budgets = {
    offlineLabelBudget: { maxSamples: 64, maxTestRunnerCallsPerSample: 0, mainModelCalls: 0 },
    compactionOpsBudget: 32
  };
  const c1 = runMinimalSleepCycle({ events, logicalNowMs: now, budgets, sleepEpoch: 1 });
  const c2 = runMinimalSleepCycle({ events, logicalNowMs: now, budgets, sleepEpoch: 1 });
  assert.equal(c1.cycleHash, c2.cycleHash);
  assert.equal(computeL2Hash(c1.l2), computeL2Hash(c2.l2));
  assert.equal(computeL3Hash(c1.l3), computeL3Hash(c2.l3));
  assert.equal(c1.sleep_epoch, 1);
  assert.equal(c1.compaction.opsUsed, c1.l2.opsUsed + c1.l3.opsUsed);
  assert.ok(c1.compaction.opsUsed <= 32);
  assert.equal(c1.budgets.offlineLabelBudget.mainModelCalls, 0);

  // NREM folds preserve count + first/last refs and are tagged NREM_ABSTRACT.
  assert.ok(c1.l2.nremFolds.length >= 2);
  for (const fold of c1.l2.nremFolds) {
    assert.equal(fold.sourceTag, 'NREM_ABSTRACT');
    assert.equal(fold.count, fold.eventIds.length);
    assert.equal(fold.firstRef.eventId, fold.eventIds[0]);
    assert.equal(fold.lastRef.eventId, fold.eventIds[fold.eventIds.length - 1]);
    assert.ok(fold.foldedKeys.length > 0);
  }
  // REM bridges only cross different blocks via shared sparse keys, tagged REM_BRIDGE.
  assert.ok(c1.l2.remBridges.length > 0);
  for (const edge of c1.l2.remBridges) {
    assert.equal(edge.sourceTag, 'REM_BRIDGE');
    assert.equal(edge.basis, 'shared_sparse_key');
    assert.ok(edge.sharedKeys.length === edge.weight);
    assert.notEqual(edge.fromEventId, edge.toEventId);
  }
  // Positive eligibility attribution only, no negative weights.
  assert.ok(c1.l2.eligibilityAttributions.length > 0);
  for (const attr of c1.l2.eligibilityAttributions) {
    assert.equal(attr.reason, 'positive_outcome_eligibility');
    assert.ok(attr.traceWeight > 0 && attr.traceWeight <= 1);
    assert.equal(attr.sourceTag, 'NREM_ABSTRACT');
  }
  // L3 schema nodes never carry direct ledger provenance and have no derived defaults.
  assert.ok(c1.l3.schemas.length > 0);
  for (const node of c1.l3.schemas) {
    assert.equal(node.sourceTag, 'NREM_ABSTRACT');
    assert.deepEqual(node.derivedDefaults, []);
    assert.ok(node.supportCount >= 2);
    assert.deepEqual(node.evidencePointers, node.supportEventIds);
  }
  assert.ok(c1.l3.justifications.length === c1.l3.schemas.length);
  assert.ok(c1.l3.perspectiveWatermarks.length >= 1);

  // Budget truncation: tiny budgets are respected and flagged.
  const tinyBudgets = {
    offlineLabelBudget: { maxSamples: 2, maxTestRunnerCallsPerSample: 0, mainModelCalls: 0 },
    compactionOpsBudget: 1
  };
  const tiny = runMinimalSleepCycle({ events, logicalNowMs: now, budgets: tinyBudgets, sleepEpoch: 2 });
  assert.equal(tiny.labelsUsed, 2);
  assert.ok(tiny.compaction.opsUsed <= 1);
  assert.equal(tiny.compaction.truncated, true);
  assert.equal(tiny.l2.opsUsed <= 1, true);

  // Logical clock drives schedule order/priorities, no wall clock.
  const early = scheduleSpacingPriority({ events, logicalNowMs: now, budgets });
  const late = scheduleSpacingPriority({ events, logicalNowMs: now + 3600 * 1000, budgets });
  assert.equal(early.scheduledEventIds.length, events.length);
  assert.equal(late.scheduledEventIds.length, events.length);
  // Rejects model-calling budgets (D-09).
  assert.throws(() => normalizeSleepBudgets({ offlineLabelBudget: { mainModelCalls: 1 } }), ContractValidationError);
});

test('L0 MemTable is transient and clearable; defaults do not touch ledger', (t) => {
  const dir = tempDir(t);
  const { events, logPath } = makeLedger(dir);
  const l1 = materializeL1({ events });
  const l0 = buildL0MemTable({ l1, capacity: 3 });
  assert.equal(l0.transient, true);
  assert.equal(l0.entries.length, 3);
  assert.equal(l0.entries[l0.entries.length - 1].seq, events[events.length - 1].seq);
  clearL0MemTable(l0);
  assert.equal(l0.entries.length, 0);
  assert.equal(l0.cleared, true);
  assert.ok(fs.readFileSync(logPath).length > 0);
});

test('snapshot head carries (L, D, K, sleep_epoch), content address and atomic switching', (t) => {
  const dir = tempDir(t);
  const { events } = makeLedger(dir);
  const D = computeDerivationFingerprint().id;
  const manager = new LsmSnapshotManager({ L: LEDGER_VERSION, D, K: KERNEL_CONTRACT_ID });
  const now = T0 + 24 * 3600 * 1000;
  const r1 = manager.refresh({ events, logicalNowMs: now });
  assert.equal(r1.switched, true);
  assert.equal(r1.previousHead, null);
  assert.equal(r1.head.L, 'L1.0');
  assert.equal(r1.head.D, D);
  assert.equal(r1.head.K, 'K1.0');
  assert.equal(r1.head.sleep_epoch, 1);
  assert.match(r1.head.contentAddress, /^[0-9a-f]{64}$/);
  assert.ok(r1.head.layerHashes.L1 && r1.head.layerHashes.L2 && r1.head.layerHashes.L3);
  assert.match(r1.head.derivationRoot.id, /^D_root:[0-9a-f]{8}$/);
  assert.equal(manager.getActiveSnapshot().head.sleep_epoch, 1);
  assert.equal(manager.validateSnapshot(manager.getActiveSnapshot(), { events }).valid, true);

  // Atomic switch failure: invalid logical clock leaves the previous snapshot active.
  const before = manager.getActiveSnapshot();
  const switchesBefore = manager.switchCount;
  assert.throws(() => manager.refresh({ events, logicalNowMs: NaN }), ContractValidationError);
  assert.equal(manager.getActiveSnapshot(), before);
  assert.equal(manager.switchCount, switchesBefore);
  assert.equal(manager.getActiveSnapshot().head.sleep_epoch, 1);

  // Successful refresh swaps reference atomically and increments sleep_epoch.
  const r2 = manager.refresh({ events, logicalNowMs: now + 60000 });
  assert.equal(r2.switched, true);
  assert.equal(r2.previousHead.sleep_epoch, 1);
  assert.equal(r2.head.sleep_epoch, 2);
  assert.equal(manager.getActiveSnapshot().head.sleep_epoch, 2);
  assert.ok(Object.isFrozen(manager.getActiveSnapshot()));
  assert.ok(Object.isFrozen(manager.getActiveSnapshot().head));
});

test('snapshot invalidation detects ledger growth, version drift and layer tampering', (t) => {
  const dir = tempDir(t);
  const { events } = makeLedger(dir);
  const D = computeDerivationFingerprint().id;
  const manager = new LsmSnapshotManager({ D });
  const now = T0 + 24 * 3600 * 1000;
  manager.refresh({ events, logicalNowMs: now });
  const snap = manager.getActiveSnapshot();

  assert.equal(manager.checkActiveValidity({ events }).valid, true);
  // Ledger appended -> stale.
  const grown = [...events, { ...events[events.length - 1], id: 'x'.repeat(64), seq: events[events.length - 1].seq + 1 }];
  const stale = manager.checkActiveValidity({ events: grown });
  assert.equal(stale.valid, false);
  assert.ok(stale.reasons.includes('ledger_last_seq_mismatch'));
  // Version drift -> stale.
  assert.equal(manager.checkActiveValidity({ events, D: 'D:00000000' }).valid, false);
  assert.ok(manager.checkActiveValidity({ events, D: 'D:00000000' }).reasons.includes('D_mismatch'));
  assert.ok(manager.checkActiveValidity({ events, L: 'L2.0' }).reasons.includes('L_mismatch'));
  assert.ok(manager.checkActiveValidity({ events, K: 'K2.0' }).reasons.includes('K_mismatch'));
  // Tampered layer / head detected by recomputed hashes.
  const tamperedLayer = {
    ...snap,
    layers: { ...snap.layers, L3: { ...snap.layers.L3, schemas: [] } }
  };
  const tamperResult = manager.validateSnapshot(tamperedLayer, { events });
  assert.equal(tamperResult.valid, false);
  assert.ok(tamperResult.reasons.some((r) => r === 'L3_hash_mismatch' || r === 'head_content_address_mismatch'));
  const tamperedHead = { ...snap, head: { ...snap.head, sleep_epoch: 99 } };
  assert.equal(manager.validateSnapshot(tamperedHead, { events }).valid, false);
  // Refresh after invalidation rebuilds and becomes valid again.
  manager.refresh({ events: grown, logicalNowMs: now + 1000 });
  assert.equal(manager.checkActiveValidity({ events: grown }).valid, true);
});

test('hard uninstall: layered rebuild with excluded module equals never-installed', (t) => {
  const dir = tempDir(t);
  const { logPath, journalPath } = makeLedger(dir);
  const mod = makeTagModule();
  const now = T0 + 24 * 3600 * 1000;

  // Sanity: installed module changes derived store hash and layered content.
  const installed = rebuildLsmSnapshot({
    logPath,
    journalPath,
    modules: [mod],
    derivedConfig: { dirtyBitEnabled: true },
    logicalNowMs: now,
    D: 'D:11111111'
  });
  const never = rebuildLsmSnapshot({
    logPath,
    journalPath,
    modules: [],
    derivedConfig: { dirtyBitEnabled: true },
    logicalNowMs: now,
    D: 'D:11111111'
  });
  assert.notEqual(installed.derivedHash, never.derivedHash);
  assert.notDeepEqual(installed.snapshot.head.layerHashes, never.snapshot.head.layerHashes);

  // Hard uninstall via excludeDerivedBy must match never-installed layer-for-layer.
  const uninstalled = rebuildLsmSnapshot({
    logPath,
    journalPath,
    modules: [mod],
    excludeDerivedBy: [mod.name],
    derivedConfig: { dirtyBitEnabled: true },
    logicalNowMs: now,
    D: 'D:11111111'
  });
  assert.equal(uninstalled.derivedHash, never.derivedHash);
  assert.deepEqual(uninstalled.snapshot.head.layerHashes, never.snapshot.head.layerHashes);
  assert.equal(uninstalled.snapshot.snapshotHash, never.snapshot.snapshotHash);

  // Core rebuildDerived hard-uninstall parity also holds (fixed ledger).
  const coreExcluded = rebuildDerived({
    logPath,
    journalPath,
    modules: [mod],
    excludeDerivedBy: [mod.name],
    derivedConfig: { dirtyBitEnabled: true }
  });
  const coreNever = rebuildDerived({ logPath, journalPath, modules: [], derivedConfig: { dirtyBitEnabled: true } });
  assert.equal(coreExcluded.hash, coreNever.hash);
});

test('L2/L3 replay hashes are stable across rebuilds and independent of journal-less re-materialization', (t) => {
  const dir = tempDir(t);
  const { logPath, journalPath } = makeLedger(dir);
  const now = T0 + 24 * 3600 * 1000;
  const r1 = rebuildLsmSnapshot({ logPath, journalPath, logicalNowMs: now, D: 'D:22222222' });
  const r2 = rebuildLsmSnapshot({ logPath, journalPath, logicalNowMs: now, D: 'D:22222222' });
  assert.equal(r1.snapshot.snapshotHash, r2.snapshot.snapshotHash);
  assert.equal(r1.snapshot.head.contentAddress, r2.snapshot.head.contentAddress);
  assert.deepEqual(r1.snapshot.head.layerHashes, r2.snapshot.head.layerHashes);
  assert.equal(r1.snapshot.head.sleep_epoch, 1);
  // Different budget changes the scheduled subset / L2-L3 hashes but not L1.
  const r3 = rebuildLsmSnapshot({
    logPath,
    journalPath,
    logicalNowMs: now,
    budgets: {
      offlineLabelBudget: { maxSamples: 3, maxTestRunnerCallsPerSample: 0, mainModelCalls: 0 },
      compactionOpsBudget: 4
    },
    D: 'D:22222222'
  });
  assert.equal(r3.snapshot.head.layerHashes.L1, r1.snapshot.head.layerHashes.L1);
  assert.notEqual(r3.snapshot.head.contentAddress, r1.snapshot.head.contentAddress);
  assert.ok(r3.snapshot.sleepCycle.compaction.opsUsed <= 4);
});

test('default trunk runtime behavior is unchanged by opt-in LSM/S6 modules', (t) => {
  const dir = tempDir(t);
  const runtime = createRuntime({ rootDir: dir, defaultProjectId: 'p1' });
  runtime.pushTurn({ text: 'default trunk fact topic:alpha', sparseKeys: ['topic:alpha'], simTime: new Date(T0).toISOString() });
  runtime.pushTurn({ text: 'second default fact', sparseKeys: ['topic:beta'], simTime: new Date(T0 + 60000).toISOString() });
  const summary = runtime.getStateSummary();
  assert.equal(summary.openEffectPromoterEnabled, false);
  assert.equal(summary.fokEnabled, false);
  const replay = runtime.rebuildDerived({ apply: false });
  assert.equal(summary.derivedHash, replay.hash);
  // Standalone LSM snapshot over the same ledger is read-only.
  const before = fs.readFileSync(runtime.eventLog.filePath);
  const built = rebuildLsmSnapshot({
    logPath: runtime.eventLog.filePath,
    journalPath: runtime.journal.filePath,
    logicalNowMs: T0 + 3600 * 1000,
    D: summary.derivedHash ? computeDerivationFingerprint({ runtimeFlags: { fokEnabled: false, openEffectPromoterEnabled: false } }).id : 'D:33333333'
  });
  assert.deepEqual(fs.readFileSync(runtime.eventLog.filePath), before);
  assert.equal(built.snapshot.head.L, 'L1.0');
  runtime.close();
  // Default budget constants are zero-model.
  assert.equal(DEFAULT_SLEEP_BUDGETS.offlineLabelBudget.mainModelCalls, 0);
  assert.equal(DEFAULT_SLEEP_BUDGETS.offlineLabelBudget.maxTestRunnerCallsPerSample, 0);
});
