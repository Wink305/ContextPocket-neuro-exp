#!/usr/bin/env node
// Eval hidden-set / harness lockfile verifier (M0.1.6-3, D-09 local only).
// eval/LOCKFILE.sha256 is a tamper-evident local lock over eval determinism
// surfaces (hidden manifest, harness, scenarios, profiles, seed/EXP registry and
// acceptance/mutation scripts). It is NOT an access-control boundary: a user
// with repository write access can regenerate it. It detects accidental or
// silent drift in the locked evaluation surfaces.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LOCKFILE_REL = 'eval/LOCKFILE.sha256';

function walkFiles(root, spec) {
  const abs = path.join(root, spec.rel);
  if (!fs.existsSync(abs)) return [];
  const stat = fs.statSync(abs);
  if (stat.isFile()) return [spec.rel];
  const out = [];
  const entries = fs.readdirSync(abs, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const childRel = `${spec.rel}/${entry.name}`;
    if (entry.isDirectory()) {
      if (spec.recursive) out.push(...walkFiles(root, { ...spec, rel: childRel }));
      continue;
    }
    if (!entry.isFile()) continue;
    if (spec.exts && !spec.exts.some((ext) => entry.name.endsWith(ext))) continue;
    if (spec.files && !spec.files.includes(entry.name)) continue;
    out.push(childRel);
  }
  return out;
}

export const EVAL_LOCK_SPECS = Object.freeze([
  Object.freeze({ rel: 'eval/hidden', recursive: true, exts: Object.freeze(['.json']) }),
  Object.freeze({ rel: 'harness', recursive: true, exts: Object.freeze(['.js']) }),
  Object.freeze({ rel: 'scenarios', recursive: true, exts: Object.freeze(['.js']) }),
  Object.freeze({ rel: 'profiles', recursive: false, exts: Object.freeze(['.json']) }),
  Object.freeze({ rel: 'src/governance/seeds.js' }),
  Object.freeze({ rel: 'src/governance/experiments.js' }),
  Object.freeze({ rel: 'scripts/check-eval-lock.js' }),
  Object.freeze({ rel: 'scripts/run-mutation-tests.js' }),
  Object.freeze({ rel: 'scripts/run-acceptance-m0-1-6-3.js' })
]);

function toPosix(rel) {
  return rel.split(path.sep).join('/');
}

export function lockedPaths(repoRoot) {
  const set = new Set();
  for (const spec of EVAL_LOCK_SPECS) {
    for (const rel of walkFiles(repoRoot, spec)) set.add(toPosix(rel));
  }
  return [...set].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function sha256File(absPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(absPath)).digest('hex');
}

export function computeEvalLock(repoRoot) {
  const entries = [];
  for (const rel of lockedPaths(repoRoot)) {
    entries.push({ path: rel, sha256: sha256File(path.join(repoRoot, rel)) });
  }
  return entries;
}

export function renderEvalLock(entries) {
  return `${entries.map((e) => `${e.sha256}  ${e.path}`).join('\n')}\n`;
}

export function parseEvalLock(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (line.length === 0 || line.startsWith('#')) continue;
    const m = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (!m) throw new Error(`malformed lockfile line: ${line.slice(0, 120)}`);
    out.push({ sha256: m[1], path: m[2] });
  }
  return out;
}

export function writeEvalLock(repoRoot) {
  const entries = computeEvalLock(repoRoot);
  fs.mkdirSync(path.join(repoRoot, 'eval'), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, LOCKFILE_REL), renderEvalLock(entries), 'utf8');
  return entries;
}

export function verifyEvalLock(repoRoot) {
  const lockPath = path.join(repoRoot, LOCKFILE_REL);
  if (!fs.existsSync(lockPath)) {
    return {
      ok: false,
      checkedCount: 0,
      lockfile: LOCKFILE_REL,
      error: 'lockfile missing',
      missing: [],
      mismatched: [],
      unexpected: []
    };
  }
  const locked = parseEvalLock(fs.readFileSync(lockPath, 'utf8'));
  const lockedByPath = new Map(locked.map((e) => [e.path, e.sha256]));
  const actualPaths = lockedPaths(repoRoot);
  const actualSet = new Set(actualPaths);
  const missing = [];
  const mismatched = [];
  const unexpected = [];
  for (const entry of locked) {
    const abs = path.join(repoRoot, entry.path);
    if (!fs.existsSync(abs)) {
      missing.push(entry.path);
      continue;
    }
    const actual = sha256File(abs);
    if (actual !== entry.sha256) mismatched.push({ path: entry.path, expected: entry.sha256, actual });
  }
  for (const rel of actualPaths) {
    if (!lockedByPath.has(rel)) unexpected.push(rel);
  }
  missing.sort();
  mismatched.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  unexpected.sort();
  return {
    ok: missing.length === 0 && mismatched.length === 0 && unexpected.length === 0 && locked.length > 0,
    checkedCount: locked.length,
    actualCount: actualPaths.length,
    lockfile: LOCKFILE_REL,
    missing,
    mismatched,
    unexpected
  };
}

function main(argv = process.argv.slice(2)) {
  let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let write = false;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--root') root = path.resolve(argv[++i]);
    else if (a === '--write') write = true;
    else if (a === '--json') json = true;
    else throw new Error(`Unknown argument '${a}'`);
  }
  if (write) {
    const entries = writeEvalLock(root);
    const out = { ok: true, written: true, lockfile: LOCKFILE_REL, checkedCount: entries.length };
    process.stdout.write(json ? `${JSON.stringify(out, null, 2)}\n` : `[eval-lock] wrote ${LOCKFILE_REL} (${entries.length} files)\n`);
    return 0;
  }
  const result = verifyEvalLock(root);
  if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else if (result.ok) process.stdout.write(`[eval-lock] OK: ${result.checkedCount} locked files verified (${LOCKFILE_REL})\n`);
  else {
    process.stderr.write(`[eval-lock] FAILED: missing=${result.missing.length} mismatched=${result.mismatched.length} unexpected=${result.unexpected.length}\n`);
    for (const p of result.missing) process.stderr.write(`  missing: ${p}\n`);
    for (const m of result.mismatched) process.stderr.write(`  mismatched: ${m.path}\n`);
    for (const p of result.unexpected) process.stderr.write(`  unexpected: ${p}\n`);
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
