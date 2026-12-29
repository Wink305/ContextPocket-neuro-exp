#!/usr/bin/env node
// Real-model evaluation driver for Gate 0.1 evidence collection (D-09 gated).
// - Refuses to touch the network unless --allow-network is explicitly passed.
// - Never accepts an API key on the command line; reads only the named env var.
// - --dry-run prints the exact instance/arm/probe/call plan without network or key reads.
// - Reuses harness/scenario-runner.js + harness/report.js unchanged scoring rules;
//   writes report.json/md/csv, runs.jsonl and metadata.json under --out.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import {
  BASE_ARM_IDS,
  S3_ABLATION_ARM_IDS,
  inferScenarioFamily,
  runScenarioOnArm,
  validateScenario
} from '../harness/scenario-runner.js';
import { createOpenAICompatibleClient } from '../harness/model-client.js';
import { buildAggregateReport, writeReportArtifacts } from '../harness/report.js';
import { buildRunManifest } from '../src/governance/versioning.js';
import { GATE01_SEED_POOL } from '../src/governance/seeds.js';
import { loadArmProfiles, profileToArmSpec } from '../src/governance/profiles.js';
import { AUTO_RULE_SETS, DEFAULT_AUTO_RULE_SET } from '../src/router/effort-router.js';
import {
  S1_SEED_BASE,
  S2_SEED_BASE,
  S3_SEED_BASE,
  X1_SEED_BASE,
  X2_SEED_BASE,
  S1_DEFAULT_COUNT,
  S2_DEFAULT_COUNT,
  S3_DEFAULT_COUNT,
  S3_STANDARD_COUNT,
  X1_DEFAULT_COUNT,
  X2_DEFAULT_COUNT,
  generateS1Scenario,
  generateS2Scenario,
  generateS3Scenario,
  generateX1Scenario,
  generateX2Scenario
} from '../scenarios/index.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REAL_EVAL_SCRIPT_VERSION = 'real-eval/v1';
export const ALL_FAMILIES = Object.freeze(['S1', 'S2', 'S3', 'X1', 'X2']);
const DEFAULT_COUNTS = Object.freeze({
  S1: S1_DEFAULT_COUNT,
  S2: S2_DEFAULT_COUNT,
  S3: S3_DEFAULT_COUNT,
  X1: X1_DEFAULT_COUNT,
  X2: X2_DEFAULT_COUNT
});
const SEED_BASES = Object.freeze({
  S1: S1_SEED_BASE,
  S2: S2_SEED_BASE,
  S3: S3_SEED_BASE,
  X1: X1_SEED_BASE,
  X2: X2_SEED_BASE
});
const PILOT_COUNTS = Object.freeze({ S1: 4, S2: 4, S3: 8, X1: 4, X2: 4 });
// Default S3 batch: seeds base+1..base+12 are standard, base+13..base+20 are hard.
const S3_HARD_SEED_START = S3_SEED_BASE + S3_STANDARD_COUNT + 1;
const KNOWN_ARMS = new Set([...BASE_ARM_IDS, ...S3_ABLATION_ARM_IDS]);

export const REAL_EVAL_DISCLAIMER =
  '真实模型评测声明：本报告由 scripts/run-real-eval.mjs 通过 OpenAI 兼容端点调用真实模型生成，网络调用与 API Key 使用均为 true。' +
  '评分、健康度与 Kill Criteria 公式沿用 harness 既定口径，未为任何实验臂修改打分规则或剧本；' +
  '报告是 Gate 0.1 评审证据材料，gate_0_1_pass_declared 仍由人工评审决定，不由脚本自动置 true。' +
  '真实模型输出具有随机性与供应商行为差异，须结合 metadata.json 记录的模型标识、参数、调用次数与失败/重试情况解读。';

export const USAGE = `Usage:
  node scripts/run-real-eval.mjs --dry-run [options]
  node scripts/run-real-eval.mjs --allow-network --model <id> --base-url <url> --api-key-env <ENV_NAME> [options]

Options:
  --dry-run                 Print the instance/arm/probe/call plan; no key read, no network, no output written.
  --allow-network           Required for a real run (D-09 gate); refused without it.
  --model <id>              Model identifier sent to the OpenAI-compatible endpoint.
  --base-url <url>          OpenAI-compatible base URL (https, or http on loopback only); falls back to OPENAI_BASE_URL.
  --api-key-env <NAME>      Environment variable holding the API key (default OPENAI_API_KEY). Keys are never accepted as CLI args.
  --families <csv>          Subset of S1,S2,S3,X1,X2 (default all).
  --instances <n>           First n instances per family (non-pilot; S3 first n in default order, i.e. standard then hard).
  --pilot                   Curated 24-instance pilot: S1 4, S2 4, S3 4 standard + 4 hard, X1 4, X2 4.
  --arms <csv>              Override arms (default: 7 base arms; S3 adds Exp-NoRetro,Exp-Gate).
  --router-mode <mode>      auto (default, Gate 0.1 no-oracle primary), oracle (ceiling diagnostic), or scenario (use each scenario default).
  --router-rule-set <set>   Auto-router rule set: v2 (default) or v1 (legacy ablation).
  --budget <n>              Budget B in tokens (default 4096).
  --native-window <n>       Baseline-1a native window tokens (default 32768).
  --timeout-ms <n>          Per-request timeout in ms (default 60000).
  --retries <n>             Retries per model call on transport/HTTP error (default 1; 0 disables).
  --max-calls <n>           Abort before any call if planned calls exceed n (default 8000; 0 disables the cap).
  --out <dir>               Output directory (default bench/results/local/real-eval, gitignored).
  --overwrite               Allow writing into a non-empty output directory.
  --help                    Show this help.

Examples:
  node scripts/run-real-eval.mjs --dry-run --pilot --arms Neuro-Exp,Baseline-2b
  OPENAI_API_KEY=... node scripts/run-real-eval.mjs --allow-network --model <model-id> --base-url https://<host>/v1 --out bench/results/local/real-eval-gate01
`;

function parsePositiveInt(name, raw) {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer, got '${raw}'`);
  return n;
}

function parseNonNegativeInt(name, raw) {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer, got '${raw}'`);
  return n;
}

function parseList(raw, label, allowed) {
  const items = String(raw).split(',').map((s) => s.trim()).filter((s) => s.length > 0);
  if (items.length === 0) throw new Error(`${label} must not be empty`);
  const out = [];
  for (const item of items) {
    const normalized = label === 'families' ? item.toUpperCase() : item;
    if (!allowed.includes(normalized)) throw new Error(`unknown ${label} entry '${item}' (allowed: ${allowed.join(', ')})`);
    if (!out.includes(normalized)) out.push(normalized);
  }
  return out;
}

export function parseArgs(argv) {
  const opts = {
    help: false,
    dryRun: false,
    allowNetwork: false,
    pilot: false,
    overwrite: false,
    out: path.join(repoRoot, 'bench/results/local/real-eval'),
    model: null,
    baseUrl: null,
    apiKeyEnv: 'OPENAI_API_KEY',
    families: [...ALL_FAMILIES],
    instances: null,
    arms: null,
    routerMode: 'auto',
    routerRuleSet: DEFAULT_AUTO_RULE_SET,
    budgetTokens: 4096,
    nativeWindowTokens: 32768,
    timeoutMs: 60000,
    retries: 1,
    maxCalls: 8000
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`missing value for ${a}`);
      i += 1;
      return argv[i];
    };
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--allow-network') opts.allowNetwork = true;
    else if (a === '--pilot') opts.pilot = true;
    else if (a === '--overwrite') opts.overwrite = true;
    else if (a === '--out') opts.out = path.resolve(next());
    else if (a === '--model') opts.model = next();
    else if (a === '--base-url') opts.baseUrl = next();
    else if (a === '--api-key-env') opts.apiKeyEnv = next();
    else if (a === '--families') opts.families = parseList(next(), 'families', ALL_FAMILIES);
    else if (a === '--arms') opts.arms = parseList(next(), 'arms', [...KNOWN_ARMS]);
    else if (a === '--router-mode') {
      const mode = next();
      if (!['auto', 'oracle', 'scenario'].includes(mode)) {
        throw new Error(`unknown router mode '${mode}' (allowed: auto, oracle, scenario)`);
      }
      opts.routerMode = mode;
    }
    else if (a === '--router-rule-set') {
      const ruleSet = next();
      if (!AUTO_RULE_SETS.includes(ruleSet)) {
        throw new Error(`unknown router rule set '${ruleSet}' (allowed: ${AUTO_RULE_SETS.join(', ')})`);
      }
      opts.routerRuleSet = ruleSet;
    }
    else if (a === '--instances') opts.instances = parsePositiveInt('instances', next());
    else if (a === '--budget') opts.budgetTokens = parsePositiveInt('budget', next());
    else if (a === '--native-window') opts.nativeWindowTokens = parsePositiveInt('native-window', next());
    else if (a === '--timeout-ms') opts.timeoutMs = parsePositiveInt('timeout-ms', next());
    else if (a === '--retries') opts.retries = parseNonNegativeInt('retries', next());
    else if (a === '--max-calls') opts.maxCalls = parseNonNegativeInt('max-calls', next());
    else throw new Error(`unknown argument '${a}'`);
  }
  if (opts.pilot && opts.instances !== null) throw new Error('--pilot cannot be combined with --instances');
  if (!opts.baseUrl && process.env.OPENAI_BASE_URL) opts.baseUrl = process.env.OPENAI_BASE_URL;
  if (opts.model !== null && opts.model.trim().length === 0) throw new Error('--model must be non-empty');
  if (typeof opts.apiKeyEnv !== 'string' || opts.apiKeyEnv.trim().length === 0) {
    throw new Error('--api-key-env must be a non-empty environment variable name');
  }
  return opts;
}

export function sanitizeUrl(raw) {
  try {
    const u = new URL(raw);
    const pathname = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');
    return `${u.protocol}//${u.host}${pathname}`;
  } catch {
    return null;
  }
}

function makeSequential(family, count, genOpts) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const seed = SEED_BASES[family] + 1 + i;
    if (family === 'S1') out.push(generateS1Scenario(seed, genOpts));
    else if (family === 'S2') out.push(generateS2Scenario(seed, genOpts));
    else if (family === 'X1') out.push(generateX1Scenario(seed, genOpts));
    else if (family === 'X2') out.push(generateX2Scenario(seed, genOpts));
  }
  return out;
}

function buildFamilyScenarios(family, opts) {
  const genOpts = { budgetTokens: opts.budgetTokens };
  if (opts.pilot) {
    if (family === 'S3') {
      const out = [];
      for (let i = 0; i < 4; i += 1) {
        out.push(generateS3Scenario(S3_SEED_BASE + 1 + i, { ...genOpts, subset: 'standard' }));
      }
      for (let i = 0; i < 4; i += 1) {
        out.push(generateS3Scenario(S3_HARD_SEED_START + i, { ...genOpts, subset: 'hard' }));
      }
      return out;
    }
    return makeSequential(family, Math.min(PILOT_COUNTS[family], DEFAULT_COUNTS[family]), genOpts);
  }
  const requested = opts.instances === null ? DEFAULT_COUNTS[family] : Math.min(opts.instances, DEFAULT_COUNTS[family]);
  if (family === 'S3') {
    const out = [];
    for (let i = 0; i < requested; i += 1) {
      const subset = i < S3_STANDARD_COUNT ? 'standard' : 'hard';
      out.push(generateS3Scenario(S3_SEED_BASE + 1 + i, { ...genOpts, subset }));
    }
    return out;
  }
  return makeSequential(family, requested, genOpts);
}

function resolveArmsForPlan(family, opts) {
  if (Array.isArray(opts.arms) && opts.arms.length > 0) return [...opts.arms];
  if (family === 'S3') return [...BASE_ARM_IDS, ...S3_ABLATION_ARM_IDS];
  return [...BASE_ARM_IDS];
}

export function buildEvalPlan(opts) {
  const scenarios = [];
  const perFamily = {};
  const armsByFamily = {};
  let plannedRuns = 0;
  let plannedCalls = 0;
  for (const family of opts.families) {
    const list = buildFamilyScenarios(family, opts);
    perFamily[family] = { instances: list.length, probeCount: 0, armCount: 0, plannedCalls: 0 };
    for (const scenario of list) {
      validateScenario(scenario);
      const fam = scenario.scenario_family || inferScenarioFamily(scenario.scenario_id);
      const arms = resolveArmsForPlan(fam, opts);
      const probeCount = scenario.steps.filter((st) => st.eval_probe).length;
      const effectiveRouterMode = opts.routerMode === 'scenario' ? (scenario.router_mode || 'oracle') : opts.routerMode;
      scenarios.push({ scenario, family: fam, arms, probeCount, routerMode: effectiveRouterMode });
      armsByFamily[fam] = arms;
      plannedRuns += arms.length;
      plannedCalls += arms.length * probeCount;
      perFamily[family].probeCount += probeCount;
      perFamily[family].armCount = arms.length;
      perFamily[family].plannedCalls += arms.length * probeCount;
    }
  }
  return {
    scenarios,
    instanceCount: scenarios.length,
    plannedRuns,
    plannedCalls,
    armsByFamily,
    perFamily
  };
}

export function summarizePlan(plan, opts) {
  return {
    mode: 'dry_run',
    scriptVersion: REAL_EVAL_SCRIPT_VERSION,
    networkAllowed: false,
    apiKeyRead: false,
    allowNetworkFlag: opts.allowNetwork,
    pilot: opts.pilot,
    families: opts.families,
    model: opts.model,
    baseUrlSanitized: opts.baseUrl ? sanitizeUrl(opts.baseUrl) : null,
    apiKeyEnv: opts.apiKeyEnv,
    routerMode: opts.routerMode,
    routerRuleSet: opts.routerRuleSet,
    budgetTokens: opts.budgetTokens,
    nativeWindowTokens: opts.nativeWindowTokens,
    outputDir: opts.out,
    instanceCount: plan.instanceCount,
    plannedRuns: plan.plannedRuns,
    plannedCalls: plan.plannedCalls,
    maxCalls: opts.maxCalls,
    withinMaxCalls: opts.maxCalls === 0 || plan.plannedCalls <= opts.maxCalls,
    armsByFamily: plan.armsByFamily,
    perFamily: plan.perFamily,
    scenarios: plan.scenarios.map((entry) => ({
      scenarioId: entry.scenario.scenario_id,
      family: entry.family,
      subset: entry.scenario.subset_label || 'standard',
      seed: entry.scenario.seed,
      probeCount: entry.probeCount,
      armCount: entry.arms.length,
      routerMode: entry.routerMode
    })),
    note: 'dry-run 只生成计划：不读取 API Key、不调用网络、不写入输出目录。'
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function accumulateUsage(target, state) {
  target.calls += state.calls;
  target.attempts += state.attempts;
  target.retries += state.retries;
  target.failures += state.failures;
  target.promptTokens += state.promptTokens;
  target.completionTokens += state.completionTokens;
  target.totalTokens += state.totalTokens;
  target.usageMissingCalls += state.usageMissingCalls;
  for (const m of state.responseModels) target.responseModels.add(m);
  for (const [k, v] of Object.entries(state.finishReasons)) target.finishReasons[k] = (target.finishReasons[k] || 0) + v;
}

function createAccountingClient(baseClient, opts) {
  const state = {
    calls: 0,
    attempts: 0,
    retries: 0,
    failures: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    usageMissingCalls: 0,
    finishReasons: {},
    responseModels: new Set(),
    wallMs: 0
  };
  async function complete(request) {
    let lastErr = null;
    for (let attempt = 0; attempt <= opts.retries; attempt += 1) {
      state.attempts += 1;
      const t0 = performance.now();
      try {
        const res = await baseClient.complete(request);
        state.wallMs += Math.max(0, performance.now() - t0);
        state.calls += 1;
        const usage = res.usage || {};
        const p = Number.isFinite(usage.prompt_tokens) ? usage.prompt_tokens : null;
        const c = Number.isFinite(usage.completion_tokens) ? usage.completion_tokens : null;
        const t = Number.isFinite(usage.total_tokens) ? usage.total_tokens : (p !== null && c !== null ? p + c : null);
        if (p === null || c === null) state.usageMissingCalls += 1;
        if (p !== null) state.promptTokens += p;
        if (c !== null) state.completionTokens += c;
        if (t !== null) state.totalTokens += t;
        if (typeof res.model === 'string' && res.model.length > 0) state.responseModels.add(res.model);
        const fr = res.finishReason || 'unknown';
        state.finishReasons[fr] = (state.finishReasons[fr] || 0) + 1;
        return res;
      } catch (err) {
        lastErr = err;
        if (attempt < opts.retries) {
          state.retries += 1;
          await sleep(Math.min(2000, 100 * (2 ** attempt)));
        }
      }
    }
    state.failures += 1;
    throw lastErr;
  }
  return {
    client: Object.freeze({
      name: `${baseClient.name}#accounted`,
      kind: 'openai_compatible',
      complete
    }),
    state
  };
}

function readGitInfo() {
  try {
    const commit = execFileSync('git', ['-C', repoRoot, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    const status = execFileSync('git', ['-C', repoRoot, 'status', '--porcelain'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
    return { commit: commit || null, dirty: status.length > 0 };
  } catch {
    return { commit: null, dirty: null };
  }
}

async function runRealEval(opts, plan) {
  fs.mkdirSync(opts.out, { recursive: true });
  const runsPath = path.join(opts.out, 'runs.jsonl');
  fs.writeFileSync(runsPath, '', 'utf8');
  const startedAtIso = new Date().toISOString();
  const git = readGitInfo();
  const baseClient = createOpenAICompatibleClient({
    baseUrl: opts.baseUrl,
    model: opts.model,
    apiKeyEnv: opts.apiKeyEnv,
    allowNetwork: true,
    timeoutMs: opts.timeoutMs,
    temperature: 0
  });
  const globalUsage = {
    calls: 0,
    attempts: 0,
    retries: 0,
    failures: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    usageMissingCalls: 0,
    finishReasons: {},
    responseModels: new Set()
  };
  const allRuns = [];
  let runIndex = 0;
  let aborted = false;
  let abortReason = null;
  let failedRun = null;

  outer:
  for (const entry of plan.scenarios) {
    for (const armId of entry.arms) {
      runIndex += 1;
      const acct = createAccountingClient(baseClient, opts);
      try {
        const runOptions = {
          modelClient: acct.client,
          budgetTokens: opts.budgetTokens,
          nativeWindowTokens: opts.nativeWindowTokens
        };
        if (opts.routerMode !== 'scenario') runOptions.routerMode = opts.routerMode;
        runOptions.autoRuleSet = opts.routerRuleSet;
        const run = await runScenarioOnArm(entry.scenario, armId, runOptions);
        allRuns.push(run);
        accumulateUsage(globalUsage, acct.state);
        const passedCount = run.grades.filter((g) => g.passed).length;
        const line = {
          schema: 'neuro-real-eval-run/v1',
          runIndex,
          timestampIso: new Date().toISOString(),
          scenarioKey: run.scenarioKey,
          scenarioId: run.scenarioId,
          scenarioFamily: run.scenarioFamily,
          seed: run.seed,
          subsetLabel: run.subsetLabel,
          armId: run.armId,
          routerMode: run.routerMode,
          autoRuleSet: run.routerMode === 'auto' ? opts.routerRuleSet : null,
          probeCount: run.grades.length,
          passedCount,
          passRate: run.grades.length === 0 ? null : passedCount / run.grades.length,
          grades: run.grades,
          healthReports: run.healthReports,
          tokensEstimated: run.tokens,
          usageActual: {
            calls: acct.state.calls,
            attempts: acct.state.attempts,
            retries: acct.state.retries,
            failures: acct.state.failures,
            promptTokens: acct.state.promptTokens,
            completionTokens: acct.state.completionTokens,
            totalTokens: acct.state.totalTokens,
            usageMissingCalls: acct.state.usageMissingCalls,
            responseModels: [...acct.state.responseModels],
            finishReasons: acct.state.finishReasons,
            wallMs: Math.round(acct.state.wallMs * 100) / 100
          },
          modelCallCount: run.modelCallCount,
          replayCheck: run.replayCheck,
          contextBudgetViolationCount: run.contextBudgetViolationCount,
          truncationObserved: run.truncationObserved,
          ledgerSecretAudit: run.ledgerSecretAudit,
          router: run.router,
          retro: run.retro,
          gate: run.gate,
          wallMs: run.wallMs
        };
        fs.appendFileSync(runsPath, `${JSON.stringify(line)}\n`, 'utf8');
      } catch (err) {
        aborted = true;
        abortReason = String(err && err.message ? err.message : err);
        failedRun = {
          runIndex,
          scenarioId: entry.scenario.scenario_id,
          armId,
          partialUsage: {
            calls: acct.state.calls,
            attempts: acct.state.attempts,
            retries: acct.state.retries,
            failures: acct.state.failures,
            promptTokens: acct.state.promptTokens,
            completionTokens: acct.state.completionTokens,
            totalTokens: acct.state.totalTokens,
            usageMissingCalls: acct.state.usageMissingCalls
          }
        };
        break outer;
      }
    }
  }

  const completedCalls = allRuns.reduce((a, r) => a + r.modelCallCount, 0);
  const estimatedPromptTokens = allRuns.reduce((a, r) => a + r.tokens.totalPromptTokens, 0);
  const estimatedCompletionTokens = allRuns.reduce((a, r) => a + r.tokens.totalCompletionTokens, 0);
  const routerModesObserved = [...new Set(allRuns.map((r) => r.routerMode || 'oracle'))].sort();
  const routerCondition = routerModesObserved.length === 0 ? 'none' : (routerModesObserved.length === 1 ? routerModesObserved[0] : 'mixed');
  let report = null;
  let artifactPaths = null;
  if (allRuns.length > 0) {
    const profiles = loadArmProfiles();
    const armIdsInRuns = [...new Set(allRuns.map((r) => r.armId))].sort();
    const runManifest = buildRunManifest({
      milestone: 'M0.1.5-5',
      arms: armIdsInRuns.filter((id) => profiles.byArmId[id]).map((id) => profileToArmSpec(profiles.byArmId[id])),
      evalSpec: {
        routerMode: opts.routerMode,
        routerRuleSet: opts.routerRuleSet || null,
        budgetTokens: opts.budgetTokens,
        nativeWindowTokens: opts.nativeWindowTokens
      },
      seedPool: GATE01_SEED_POOL,
      modelClient: { name: opts.model, kind: 'openai_compatible', version: REAL_EVAL_SCRIPT_VERSION },
      extra: { ablation: 'real-eval', allArms: armIdsInRuns }
    });
    report = buildAggregateReport(allRuns, {
      budgetTokens: opts.budgetTokens,
      nativeWindowTokens: opts.nativeWindowTokens,
      mode: 'real_api_eval',
      milestone: 'M0.1.5-5',
      runManifest,
      realApiExecuted: true,
      apiKeyUsed: true,
      networkUsed: true,
      modelClient: {
        name: opts.model,
        kind: 'openai_compatible',
        baseUrlSanitized: sanitizeUrl(opts.baseUrl),
        version: REAL_EVAL_SCRIPT_VERSION
      },
      disclaimer: REAL_EVAL_DISCLAIMER,
      dateFieldNote: '真实评测时间、git 提交与模型参数见同目录 metadata.json；报告本身不写入墙钟时间，保持产物结构稳定。',
      generatedAtSimTimeIso: null
    });
    artifactPaths = writeReportArtifacts(report, opts.out);
  }
  const endedAtIso = new Date().toISOString();
  const metadata = {
    schema: 'neuro-real-eval-metadata/v1',
    runManifest: report ? report.runManifest : null,
    scriptVersion: REAL_EVAL_SCRIPT_VERSION,
    mode: 'real_api_eval',
    startedAtIso,
    endedAtIso,
    wallMs: Math.max(0, Date.parse(endedAtIso) - Date.parse(startedAtIso)),
    git,
    nodeVersion: process.version,
    platform: process.platform,
    model: opts.model,
    baseUrlSanitized: sanitizeUrl(opts.baseUrl),
    apiKeyEnv: opts.apiKeyEnv,
    apiKeyValueRecorded: false,
    allowNetworkFlag: true,
    networkUsed: true,
    routerModeRequested: opts.routerMode,
    autoRuleSetRequested: opts.routerRuleSet,
    routerCondition,
    routerModesObserved,
    budgetTokens: opts.budgetTokens,
    nativeWindowTokens: opts.nativeWindowTokens,
    pilot: opts.pilot,
    families: opts.families,
    instancesPerFamilyRequested: opts.instances,
    armsOverride: opts.arms,
    timeoutMs: opts.timeoutMs,
    retriesConfigured: opts.retries,
    maxCalls: opts.maxCalls,
    plannedInstanceCount: plan.instanceCount,
    plannedRuns: plan.plannedRuns,
    plannedCalls: plan.plannedCalls,
    completedRuns: allRuns.length,
    completedCalls,
    aborted,
    abortReason,
    failedRun,
    usage: {
      promptTokens: globalUsage.promptTokens,
      completionTokens: globalUsage.completionTokens,
      totalTokens: globalUsage.totalTokens,
      usageMissingCalls: globalUsage.usageMissingCalls,
      retryCount: globalUsage.retries,
      failedCallCount: globalUsage.failures,
      responseModels: [...globalUsage.responseModels].sort(),
      finishReasons: globalUsage.finishReasons
    },
    tokenAccounting: {
      note: '报告中的 prompt token 由 estimateTokens 估算（非真实 tokenizer），completion token 优先取 API usage；本区 usage 仅来自 API usage 字段。',
      estimatedPromptTokens,
      actualPromptTokens: globalUsage.promptTokens,
      estimatedCompletionTokens,
      actualCompletionTokens: globalUsage.completionTokens,
      promptEstimateRatio: globalUsage.promptTokens > 0
        ? Math.round((estimatedPromptTokens / globalUsage.promptTokens) * 10000) / 10000
        : null
    },
    artifacts: ['report.json', 'report.md', 'report.csv', 'runs.jsonl', 'metadata.json'],
    gate01Note: '本元数据与同目录报告仅作为 Gate 0.1 评审证据；gate_0_1_pass_declared 不由脚本置 true，须按 PLAN 人工评审与记录。'
  };
  fs.writeFileSync(path.join(opts.out, 'metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');

  const summary = {
    mode: 'real_api_eval',
    aborted,
    abortReason,
    outDir: opts.out,
    artifacts: metadata.artifacts,
    routerCondition,
    autoRuleSet: opts.routerRuleSet,
    completedRuns: allRuns.length,
    completedCalls,
    usage: metadata.usage,
    report: report ? {
      mode: report.mode,
      armIds: report.armIds,
      overall: Object.fromEntries(report.armIds.map((id) => [id, report.arms[id].overall])),
      routerCondition: report.routerCondition,
      gate01AllPassed: report.gate01MandatoryChecks ? report.gate01MandatoryChecks.allPassed : null,
      gate_0_1_pass_declared: report.killCriteriaDiagnostic.gate_0_1_pass_declared
    } : null,
    artifactPaths
  };
  return { summary, aborted };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[real-eval] argument error: ${err.message}`);
    process.exitCode = 2;
    return;
  }
  if (opts.help) {
    console.log(USAGE);
    return;
  }
  if (opts.dryRun) {
    const plan = buildEvalPlan(opts);
    console.log(JSON.stringify(summarizePlan(plan, opts), null, 2));
    return;
  }
  if (!opts.allowNetwork) {
    console.error('[real-eval] refused: network access is disabled by default (D-09). Re-run with --allow-network in an approved test phase, or use --dry-run to inspect the plan.');
    process.exitCode = 2;
    return;
  }
  if (!opts.model) {
    console.error('[real-eval] --model is required for a real run');
    process.exitCode = 2;
    return;
  }
  if (!opts.baseUrl) {
    console.error('[real-eval] --base-url (or OPENAI_BASE_URL) is required for a real run');
    process.exitCode = 2;
    return;
  }
  if (!opts.apiKeyEnv || typeof process.env[opts.apiKeyEnv] !== 'string' || process.env[opts.apiKeyEnv].length === 0) {
    console.error(`[real-eval] API key environment variable '${opts.apiKeyEnv}' is not set; the script never accepts keys on the command line`);
    process.exitCode = 2;
    return;
  }
  const plan = buildEvalPlan(opts);
  if (opts.maxCalls > 0 && plan.plannedCalls > opts.maxCalls) {
    console.error(`[real-eval] planned calls ${plan.plannedCalls} exceed --max-calls ${opts.maxCalls}; reduce --families/--instances/--arms or raise the cap explicitly`);
    process.exitCode = 2;
    return;
  }
  if (fs.existsSync(opts.out) && fs.readdirSync(opts.out).length > 0 && !opts.overwrite) {
    console.error(`[real-eval] output directory '${opts.out}' is not empty; pass --overwrite to replace artifacts`);
    process.exitCode = 2;
    return;
  }
  const { summary, aborted } = await runRealEval(opts, plan);
  console.log(JSON.stringify(summary, null, 2));
  if (aborted) process.exitCode = 1;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  main().catch((err) => {
    console.error(`[real-eval] error: ${err && err.message ? err.message : err}`);
    process.exitCode = 1;
  });
}
