import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BASE_ARM_IDS,
  STRONG_BASELINE_ARM_IDS,
  M0163_ARM_IDS
} from '../harness/scenario-runner.js';
import {
  generateS3StructuralHardBatch,
  S3_STRUCTURAL_HARD_SEED_BASE,
  S3_STRUCTURAL_HARD_DEFAULT_COUNT
} from '../scenarios/s3-structural-hard/generator.js';
import { stableStringify } from '../src/schema/canonical.js';
import {
  EVAL_LOCK_SPECS,
  computeEvalLock,
  renderEvalLock,
  parseEvalLock,
  verifyEvalLock,
  LOCKFILE_REL
} from '../scripts/check-eval-lock.js';
import { MUTATIONS, MUTATION_CATEGORIES } from '../scripts/run-mutation-tests.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('M0.1.6-3 arms stay opt-in: default BASE_ARM_IDS unchanged and new arms exported separately', () => {
  assert.deepEqual([...BASE_ARM_IDS].sort(), [
    'Baseline-1a', 'Baseline-1b', 'Baseline-2a', 'Baseline-2b',
    'Baseline-StateTable', 'Baseline-StateTable-Global', 'Neuro-Exp'
  ]);
  assert.deepEqual([...STRONG_BASELINE_ARM_IDS], ['Baseline-B3']);
  assert.deepEqual([...M0163_ARM_IDS], [
    'Exp-StructuralBridge',
    'Exp-StructuralBridge-Placebo',
    'Exp-EncodingSpecificity',
    'Exp-EncodingSpecificity-Placebo',
    'Exp-OnlineWriteSide'
  ]);
  for (const arm of [...STRONG_BASELINE_ARM_IDS, ...M0163_ARM_IDS]) {
    assert.equal(BASE_ARM_IDS.includes(arm), false, `${arm} must not enter default arm list`);
  }
});

test('hidden S3-structural-hard generator is deterministic, not in public scenarios/index.js and uses seedBase 33000', () => {
  assert.equal(S3_STRUCTURAL_HARD_SEED_BASE, 33000);
  assert.equal(S3_STRUCTURAL_HARD_DEFAULT_COUNT, 8);
  const a = generateS3StructuralHardBatch({ count: 8, seedBase: 33000 });
  const b = generateS3StructuralHardBatch({ count: 8, seedBase: 33000 });
  assert.equal(a.length, 8);
  assert.deepEqual(a.map((s) => s.seed), [33001, 33002, 33003, 33004, 33005, 33006, 33007, 33008]);
  assert.equal(stableStringify(a), stableStringify(b), 'hidden generator must be deterministic');
  for (const s of a) {
    assert.equal(s.scenario_id, 'S3-structural-hard');
    assert.equal(s.subset_label, 'structural_hard');
    assert.equal(s.ground_truth_meta.hard_kind, 'structural');
    assert.equal(s.steps.length, 22);
    assert.equal(s.ground_truth_meta.expected_rule_retro_promotes_clue, false);
  }
  const publicIndex = fs.readFileSync(path.join(repoRoot, 'scenarios/index.js'), 'utf8');
  assert.equal(publicIndex.includes('s3-structural-hard'), false, 'hidden generator must not be registered in public suite');
});

test('eval lockfile covers hidden manifest/harness/scenarios/profiles/scripts and verifies cleanly', () => {
  assert.ok(EVAL_LOCK_SPECS.length >= 8);
  const entries = computeEvalLock(repoRoot);
  assert.ok(entries.length > 20);
  assert.ok(entries.some((e) => e.path === 'eval/hidden/manifest.json'));
  assert.ok(entries.some((e) => e.path === 'scenarios/s3-structural-hard/generator.js'));
  assert.ok(entries.some((e) => e.path === 'harness/baselines/bm25-state-table.js'));
  const rendered = renderEvalLock(entries);
  assert.deepEqual(parseEvalLock(rendered), entries);
  assert.throws(() => parseEvalLock('not-a-lock-line'), /malformed lockfile line/);
  const lockPath = path.join(repoRoot, LOCKFILE_REL);
  assert.equal(fs.existsSync(lockPath), true, 'eval/LOCKFILE.sha256 must exist');
  const verified = verifyEvalLock(repoRoot);
  assert.equal(verified.ok, true, `lock verification failed: ${JSON.stringify({ missing: verified.missing, mismatched: verified.mismatched, unexpected: verified.unexpected })}`);
  assert.equal(verified.checkedCount, entries.length);
});

test('mutation catalog has 5 invariant categories x 2 = 10 precise single-occurrence mutations', () => {
  assert.deepEqual([...MUTATION_CATEGORIES].sort(), [
    'gate_never_blocks_write',
    'hard_uninstall_replay_determinism',
    'scope_isolation',
    'source_tag_monotonicity',
    'supersede_dirty_cascade'
  ]);
  assert.equal(MUTATIONS.length, 10);
  for (const category of MUTATION_CATEGORIES) {
    const inCat = MUTATIONS.filter((m) => m.category === category);
    assert.equal(inCat.length, 2, `${category} must have exactly 2 mutations`);
  }
  for (const mutation of MUTATIONS) {
    const source = fs.readFileSync(path.join(repoRoot, mutation.file), 'utf8');
    const occurrences = source.split(mutation.search).length - 1;
    assert.equal(occurrences, 1, `${mutation.id}: target string must occur exactly once in ${mutation.file}`);
    assert.ok(fs.existsSync(path.join(repoRoot, mutation.testFile)), `${mutation.id}: owning test file must exist`);
  }
});
