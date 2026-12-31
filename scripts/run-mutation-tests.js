#!/usr/bin/env node
// M0.1.6-3 source-mutation sanity check for five core invariants.
// Copies the repository to an isolated temporary directory, applies one
// semantic mutation at a time (never syntax errors), runs the owning test file
// with `node --test`, and counts the mutation as captured when the test exits
// non-zero. No network, no npm dependencies, deterministic ordering.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MUTATION_CATEGORIES = Object.freeze([
  'scope_isolation',
  'source_tag_monotonicity',
  'gate_never_blocks_write',
  'supersede_dirty_cascade',
  'hard_uninstall_replay_determinism'
]);

export const MUTATIONS = Object.freeze([
  Object.freeze({
    id: 'M01-scope-project-disabled',
    category: 'scope_isolation',
    file: 'src/retrieve/recall.js',
    search: 'event.scope.project_id === scope.project_id &&',
    replace: 'Boolean(event.scope.project_id) &&',
    testFile: 'tests/recall.test.js',
    description: 'makeScopePredicate ignores project_id equality'
  }),
  Object.freeze({
    id: 'M02-scope-branch-disabled',
    category: 'scope_isolation',
    file: 'src/retrieve/recall.js',
    search: 'event.branch_id === scope.branch_id &&',
    replace: "typeof event.branch_id === 'string' &&",
    testFile: 'tests/recall.test.js',
    description: 'makeScopePredicate ignores branch_id equality'
  }),
  Object.freeze({
    id: 'M03-sourcetag-upgrade-allowed',
    category: 'source_tag_monotonicity',
    file: 'src/experimental/source-tag.js',
    search: 'return SOURCE_TAG_RANK[to] < SOURCE_TAG_RANK[from];',
    replace: 'return SOURCE_TAG_RANK[to] <= SOURCE_TAG_RANK[from];',
    testFile: 'tests/lsm-sleep.test.js',
    description: 'canDowngradeSourceTag allows equal-rank relabel upgrade'
  }),
  Object.freeze({
    id: 'M04-combine-uses-highest-tag',
    category: 'source_tag_monotonicity',
    file: 'src/experimental/source-tag.js',
    search: 'if (SOURCE_TAG_RANK[tag] < SOURCE_TAG_RANK[best]) {',
    replace: 'if (SOURCE_TAG_RANK[tag] > SOURCE_TAG_RANK[best]) {',
    testFile: 'tests/lsm-sleep.test.js',
    description: 'combineSourceTags picks the highest-rank input instead of lowest'
  }),
  Object.freeze({
    id: 'M05-gate-blocks-ledger-write',
    category: 'gate_never_blocks_write',
    file: 'src/experimental/write-side.js',
    search: 'writeAllowed: true,\n      ledgerWriteBlocked: false,\n      decision: \'write\',',
    replace: 'writeAllowed: false,\n      ledgerWriteBlocked: true,\n      decision: \'block\',',
    testFile: 'tests/write-side.test.js',
    description: 'PredictionErrorGate emits writeAllowed=false / ledgerWriteBlocked=true'
  }),
  Object.freeze({
    id: 'M06-gate-stops-modulating-gain',
    category: 'gate_never_blocks_write',
    file: 'src/experimental/write-side.js',
    search: 'const multiplier = round4(1 + cfg.predictionErrorAlpha * (2 * predictionError - 1));',
    replace: 'const multiplier = 1;',
    testFile: 'tests/write-side.test.js',
    description: 'PredictionErrorGate stops modulating encoding_gain'
  }),
  Object.freeze({
    id: 'M07-supersede-loop-skipped',
    category: 'supersede_dirty_cascade',
    file: 'src/store/derived-store.js',
    search: 'for (const oldId of supersedesIds) {',
    replace: 'for (const oldId of []) {',
    testFile: 'tests/supersession.test.js',
    description: 'UPSERT no longer applies SUPERSEDE ops to old targets'
  }),
  Object.freeze({
    id: 'M08-dirty-bit-no-transitive-cascade',
    category: 'supersede_dirty_cascade',
    file: 'src/graph/dirty-bit.js',
    search: '    enqueueNeighbors(cur, queue);\n  }',
    replace: '    void cur;\n  }',
    testFile: 'tests/dirty-bit.test.js',
    description: 'dirty-bit invalidation stops after first hop'
  }),
  Object.freeze({
    id: 'M09-prefix-exclusion-disabled',
    category: 'hard_uninstall_replay_determinism',
    file: 'src/schema/journal.js',
    search: '      return true;\n    }\n  }\n  return false;',
    replace: '      return false;\n    }\n  }\n  return false;',
    testFile: 'tests/hard-uninstall.test.js',
    description: 'matchesDerivedPrefix never excludes installed module journal rows'
  }),
  Object.freeze({
    id: 'M10-prefix-hash-chain-broken',
    category: 'hard_uninstall_replay_determinism',
    file: 'src/store/event-log.js',
    search: 'h = sha256Hex(`${h}:${lineHash}`);',
    replace: 'h = lineHash;',
    testFile: 'tests/event-log.test.js',
    description: 'ledger prefix hash chain loses previous-hash chaining'
  })
]);

const SKIP_NAMES = new Set(['.git', 'node_modules']);

function copyRepo(repoRoot, destRoot) {
  const localResults = 'bench/results/local';
  const reports = 'eval/reports';
  fs.cpSync(repoRoot, destRoot, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(repoRoot, src).split(path.sep).join('/');
      if (rel.length === 0) return true;
      const parts = rel.split('/');
      if (parts.some((p) => SKIP_NAMES.has(p))) return false;
      if (rel === localResults || rel.startsWith(`${localResults}/`)) return false;
      if (rel === reports || rel.startsWith(`${reports}/`)) return false;
      return true;
    }
  });
}

function applyMutation(filePath, mutation) {
  const before = fs.readFileSync(filePath, 'utf8');
  const occurrences = before.split(mutation.search).length - 1;
  if (occurrences !== 1) {
    throw new Error(`${mutation.id}: expected exactly 1 target occurrence in ${mutation.file}, found ${occurrences}`);
  }
  const after = before.replace(mutation.search, mutation.replace);
  fs.writeFileSync(filePath, after, 'utf8');
}

export function runMutationTests({ repoRoot, keepTemp = false } = {}) {
  const root = repoRoot || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-neuro-m01063-mutation-'));
  const results = [];
  try {
    for (const mutation of MUTATIONS) {
      const caseRoot = path.join(tmpRoot, mutation.id);
      copyRepo(root, caseRoot);
      const targetAbs = path.join(caseRoot, mutation.file);
      applyMutation(targetAbs, mutation);
      const run = spawnSync(process.execPath, ['--test', mutation.testFile], {
        cwd: caseRoot,
        encoding: 'utf8',
        timeout: 120000,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, NODE_NO_WARNINGS: '1' }
      });
      const captured = run.status !== 0;
      results.push({
        id: mutation.id,
        category: mutation.category,
        file: mutation.file,
        testFile: mutation.testFile,
        description: mutation.description,
        captured,
        exitCode: run.status,
        signal: run.signal || null,
        failureKind: captured ? (run.status === null ? 'timeout_or_signal' : 'test_failure') : 'survived'
      });
    }
  } finally {
    if (!keepTemp) fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  const capturedCount = results.filter((r) => r.captured).length;
  const categorySummary = {};
  for (const category of MUTATION_CATEGORIES) {
    const inCat = results.filter((r) => r.category === category);
    categorySummary[category] = {
      total: inCat.length,
      captured: inCat.filter((r) => r.captured).length
    };
  }
  return {
    schema: 'mutation-check/v1',
    total: results.length,
    captured: capturedCount,
    survived: results.length - capturedCount,
    allCaptured: capturedCount === results.length && results.length === 10,
    categorySummary,
    mutations: results
  };
}

function main(argv = process.argv.slice(2)) {
  let repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let json = false;
  let keepTemp = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--root') repoRoot = path.resolve(argv[++i]);
    else if (a === '--json') json = true;
    else if (a === '--keep-temp') keepTemp = true;
    else throw new Error(`Unknown argument '${a}'`);
  }
  const report = runMutationTests({ repoRoot, keepTemp });
  if (json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else {
    for (const r of report.mutations) {
      process.stdout.write(`[mutation] ${r.captured ? 'CAPTURED' : 'SURVIVED'} ${r.id} (${r.category}) via ${r.testFile} exit=${r.exitCode}\n`);
    }
    process.stdout.write(`[mutation] ${report.captured}/${report.total} captured (allCaptured=${report.allCaptured})\n`);
  }
  return report.allCaptured ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
