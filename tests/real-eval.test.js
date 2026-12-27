import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SYSTEM_PROMPT, RESPONSE_CONTRACT_HINT } from '../harness/scenario-runner.js';
import { gradeProbe } from '../harness/graders/probe-grader.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = path.join(repoRoot, 'scripts/run-real-eval.mjs');

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

test('rule output contract explicitly requires rule-value strings and grader stays strict', () => {
  assert.ok(SYSTEM_PROMPT.includes('不得填规则编号、序号或解释文字'));
  assert.ok(SYSTEM_PROMPT.includes('与 value 使用同一取值词表'));
  assert.ok(RESPONSE_CONTRACT_HINT.includes('与 value 同词表'));

  const mk = (rule) => `<eval_answer>${JSON.stringify({ answer_state: 'CURRENT_VALUE', value: 'pull_batch', rule })}</eval_answer>`;
  const expect = { expected_value: 'pull_batch', expected_rule: 'pull_batch' };
  const good = gradeProbe({ probe: { probe_id: 'p_rule', expect }, responseText: mk('pull_batch') });
  assert.equal(good.passed, true);
  const bad = gradeProbe({ probe: { probe_id: 'p_rule', expect }, responseText: mk('1') });
  assert.equal(bad.passed, false);
  assert.equal(bad.reason, 'expected_rule');
});

test('run-real-eval refuses network by default and dry-run plan is deterministic', (t) => {
  const outDir = path.join(tmpDir(t, 'cpn-real-refuse-'), 'out');
  const refused = spawnSync(
    process.execPath,
    [scriptPath, '--model', 'm', '--base-url', 'https://api.example.test/v1', '--out', outDir],
    { cwd: repoRoot, encoding: 'utf8' }
  );
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /--allow-network/);
  assert.match(refused.stderr, /D-09/);
  assert.equal(fs.existsSync(outDir), false, 'refusal must happen before creating output directory or reading keys');

  const pilot = spawnSync(
    process.execPath,
    [scriptPath, '--dry-run', '--pilot', '--arms', 'Neuro-Exp,Baseline-2b'],
    { cwd: repoRoot, encoding: 'utf8' }
  );
  assert.equal(pilot.status, 0, pilot.stderr);
  const plan = JSON.parse(pilot.stdout);
  assert.equal(plan.mode, 'dry_run');
  assert.equal(plan.networkAllowed, false);
  assert.equal(plan.apiKeyRead, false);
  assert.equal(plan.routerMode, 'auto');
  assert.equal(plan.routerRuleSet, 'v2');
  assert.equal(plan.instanceCount, 24);
  assert.equal(plan.plannedRuns, 48);
  assert.equal(plan.plannedCalls, 576);
  assert.deepEqual(plan.armsByFamily.S3, ['Neuro-Exp', 'Baseline-2b']);
  assert.ok(plan.scenarios.every((s) => s.routerMode === 'auto'), 'Gate 0.1 primary default must be no-oracle auto');
  const s3 = plan.scenarios.filter((s) => s.family === 'S3');
  assert.equal(s3.filter((s) => s.subset === 'standard').length, 4);
  assert.equal(s3.filter((s) => s.subset === 'hard').length, 4);

  const tiny = spawnSync(
    process.execPath,
    [scriptPath, '--dry-run', '--families', 'X2', '--instances', '1', '--arms', 'Baseline-2b'],
    { cwd: repoRoot, encoding: 'utf8' }
  );
  assert.equal(tiny.status, 0, tiny.stderr);
  const tinyPlan = JSON.parse(tiny.stdout);
  assert.equal(tinyPlan.instanceCount, 1);
  assert.equal(tinyPlan.plannedCalls, 8);

  const oracleRun = spawnSync(
    process.execPath,
    [scriptPath, '--dry-run', '--families', 'S2', '--instances', '1', '--arms', 'Neuro-Exp', '--router-mode', 'oracle'],
    { cwd: repoRoot, encoding: 'utf8' }
  );
  assert.equal(oracleRun.status, 0, oracleRun.stderr);
  const oraclePlan = JSON.parse(oracleRun.stdout);
  assert.equal(oraclePlan.routerMode, 'oracle');
  assert.equal(oraclePlan.scenarios[0].routerMode, 'oracle');

  const legacyRuleSet = spawnSync(
    process.execPath,
    [scriptPath, '--dry-run', '--families', 'S2', '--instances', '1', '--arms', 'Neuro-Exp', '--router-rule-set', 'v1'],
    { cwd: repoRoot, encoding: 'utf8' }
  );
  assert.equal(legacyRuleSet.status, 0, legacyRuleSet.stderr);
  assert.equal(JSON.parse(legacyRuleSet.stdout).routerRuleSet, 'v1');

  const badArgs = spawnSync(
    process.execPath,
    [scriptPath, '--dry-run', '--pilot', '--instances', '2'],
    { cwd: repoRoot, encoding: 'utf8' }
  );
  assert.equal(badArgs.status, 2);
  assert.match(badArgs.stderr, /cannot be combined/);
  const badMode = spawnSync(
    process.execPath,
    [scriptPath, '--dry-run', '--router-mode', 'god'],
    { cwd: repoRoot, encoding: 'utf8' }
  );
  assert.equal(badMode.status, 2);
  assert.match(badMode.stderr, /unknown router mode/);
  const badRuleSet = spawnSync(
    process.execPath,
    [scriptPath, '--dry-run', '--router-rule-set', 'v9'],
    { cwd: repoRoot, encoding: 'utf8' }
  );
  assert.equal(badRuleSet.status, 2);
  assert.match(badRuleSet.stderr, /unknown router rule set/);
});

test('run-real-eval executes against a loopback fake OpenAI-compatible endpoint and records usage without leaking the key', async (t) => {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      requests.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
      const payload = {
        model: 'fake-model-001',
        choices: [{
          message: {
            role: 'assistant',
            content: '<eval_answer>{"answer_state":"CURRENT_VALUE","value":null,"referenced_ids":[],"referenced_keys":[],"scope_source":null,"rule":null}</eval_answer>'
          },
          finish_reason: 'stop'
        }],
        usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 }
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  const outDir = tmpDir(t, 'cpn-real-e2e-');
  const fakeKey = 'sk-test-key-must-not-appear-in-artifacts';
  const env = { ...process.env, CPN_FAKE_EVAL_KEY: fakeKey };
  const args = [
    '--allow-network',
    '--model', 'fake-model-001',
    '--base-url', `http://127.0.0.1:${port}/v1`,
    '--api-key-env', 'CPN_FAKE_EVAL_KEY',
    '--out', outDir,
    '--families', 'X2',
    '--instances', '1',
    '--arms', 'Baseline-2b',
    '--retries', '0',
    '--max-calls', '20'
  ];
  const result = await new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath, ...args], { cwd: repoRoot, env });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.equal(requests.length, 8);
  for (const r of requests) {
    assert.equal(r.url, '/v1/chat/completions');
    assert.equal(r.auth, `Bearer ${fakeKey}`);
    assert.equal(r.body.model, 'fake-model-001');
    assert.equal(r.body.temperature, 0);
  }

  const files = ['report.json', 'report.md', 'report.csv', 'runs.jsonl', 'metadata.json'];
  for (const f of files) assert.ok(fs.existsSync(path.join(outDir, f)), `missing ${f}`);

  const metadata = JSON.parse(fs.readFileSync(path.join(outDir, 'metadata.json'), 'utf8'));
  assert.equal(metadata.mode, 'real_api_eval');
  assert.equal(metadata.apiKeyValueRecorded, false);
  assert.equal(metadata.routerModeRequested, 'auto');
  assert.equal(metadata.autoRuleSetRequested, 'v2');
  assert.equal(metadata.routerCondition, 'auto');
  assert.equal(metadata.completedRuns, 1);
  assert.equal(metadata.completedCalls, 8);
  assert.equal(metadata.plannedCalls, 8);
  assert.equal(metadata.usage.promptTokens, 800);
  assert.equal(metadata.usage.completionTokens, 80);
  assert.equal(metadata.usage.totalTokens, 880);
  assert.deepEqual(metadata.usage.responseModels, ['fake-model-001']);
  assert.equal(metadata.tokenAccounting.estimatedPromptTokens > 0, true);
  assert.equal(metadata.tokenAccounting.actualPromptTokens, 800);

  const report = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8'));
  assert.equal(report.mode, 'real_api_eval');
  assert.equal(report.realApiExecuted, true);
  assert.equal(report.apiKeyUsed, true);
  assert.equal(report.networkUsed, true);
  assert.equal(report.killCriteriaDiagnostic.mock_diagnostic_only, false);
  assert.equal(report.killCriteriaDiagnostic.gate_0_1_pass_declared, false);
  assert.equal(report.routerCondition, 'auto');
  assert.equal(report.gate01MandatoryChecks.gate_0_1_pass_declared, false);
  assert.equal(report.gate01MandatoryChecks.checks.find((c) => c.id === 'G0-1-no-oracle-primary').passed, true);
  assert.equal(report.gate01MandatoryChecks.checks.find((c) => c.id === 'G0-2-intrusion-zero').passed, false, 'pilot has no Neuro-Exp arm');
  assert.equal(report.pairedComparisons.schema, 'neuro-paired-stats/v1');
  assert.equal(report.pairedComparisons.comparisons.length, 6);
  assert.equal(typeof report.arms['Baseline-2b'].health.activeAssertionIntrusionCount === 'number' || report.arms['Baseline-2b'].health.activeAssertionIntrusionCount === null, true);
  assert.equal(report.arms['Baseline-2b'].overall.total, 8);
  assert.equal(report.scenarioInstanceCount, 1);
  const md = fs.readFileSync(path.join(outDir, 'report.md'), 'utf8');
  assert.ok(md.includes('真实评测报告'));
  assert.ok(md.includes('Gate 0.1 通过声明仍须人工评审'));
  assert.ok(md.includes('## 12. Gate 0.1 强制项机器检查'));

  const lines = fs.readFileSync(path.join(outDir, 'runs.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  const runLine = JSON.parse(lines[0]);
  assert.equal(runLine.scenarioFamily, 'X2');
  assert.equal(runLine.armId, 'Baseline-2b');
  assert.equal(runLine.routerMode, 'auto');
  assert.equal(runLine.autoRuleSet, 'v2');
  assert.equal(runLine.probeCount, 8);
  assert.equal(runLine.usageActual.calls, 8);
  assert.equal(runLine.usageActual.promptTokens, 800);
  assert.equal(runLine.modelCallCount, 8);

  for (const f of files) {
    const text = fs.readFileSync(path.join(outDir, f), 'utf8');
    assert.equal(text.includes(fakeKey), false, `${f} must not contain the API key value`);
  }
});
