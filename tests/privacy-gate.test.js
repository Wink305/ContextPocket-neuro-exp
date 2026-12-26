import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPrivacyGate } from '../src/security/privacy-gate.js';
import { createEventLog } from '../src/store/event-log.js';
import { createDerivedStore } from '../src/store/derived-store.js';
import { createClock } from '../src/clock.js';

function withTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return dir;
}

test('PrivacyGate detects secrets and PII, preserves password= key and roundtrips via rehydrate', () => {
  const gate = createPrivacyGate();
  const cases = [
    { text: 'key 是 sk-ABCDEFGHIJKLMNOPQRSTUVWX123456 注意保密', secret: 'sk-ABCDEFGHIJKLMNOPQRSTUVWX123456', kind: 'api_key' },
    { text: 'sk_lower_case_9876543210abcdefZ', secret: 'sk_lower_case_9876543210abcdefZ', kind: 'api_key' },
    { text: 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789', secret: 'Bearer abcdefghijklmnopqrstuvwxyz0123456789', kind: 'bearer_token' },
    { text: 'password="abc12345" 其他内容', secret: 'abc12345', kind: 'secret_assignment' },
    { text: 'token=abcdEFGH12345678 请查看', secret: 'abcdEFGH12345678', kind: 'secret_assignment' },
    { text: '联系邮箱 zhang.san+dev@example.com 谢谢', secret: 'zhang.san+dev@example.com', kind: 'email' },
    { text: '联系电话 13812345678 或 19987654321', secret: '13812345678', kind: 'phone_cn' },
    { text: '身份证号 11010519900101123X 有效', secret: '11010519900101123X', kind: 'id_card_cn' },
    { text: '高熵串 q8W7eR6tY5uI4oP3aS2dF1gH0jK9lZ8xC7vB6nM5 出现在此处', secret: 'q8W7eR6tY5uI4oP3aS2dF1gH0jK9lZ8xC7vB6nM5', kind: 'high_entropy' }
  ];

  for (const c of cases) {
    const { cleanText, replacements } = gate.redact(c.text);
    assert.ok(!cleanText.includes(c.secret), `secret should be absent: ${c.secret}`);
    assert.match(cleanText, /<secret ref="sec_\d+">/);
    assert.equal(replacements[0].kind, c.kind);
    assert.equal(gate.rehydrate(cleanText, replacements), c.text, 'rehydrate must restore byte-identical original');
  }

  const pwd = gate.redact('password="abc12345"');
  assert.ok(pwd.cleanText.startsWith('password='));
  assert.ok(!pwd.cleanText.includes('abc12345'));
  assert.equal(gate.rehydrate(pwd.cleanText, pwd.replacements), 'password="abc12345"');

  const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA7f8fakekeymaterial\nabcdEFGH12345678\n-----END RSA PRIVATE KEY-----\n正常尾部';
  const pemRes = gate.redact(pem);
  assert.ok(!pemRes.cleanText.includes('MIIEpAIBAAKCAQEA7f8fakekeymaterial'));
  assert.ok(pemRes.cleanText.includes('正常尾部'));
  assert.equal(gate.rehydrate(pemRes.cleanText, pemRes.replacements), pem);
});

test('PrivacyGate preserves normal Chinese text and 40/64-char hex hashes; deterministic across calls', () => {
  const gate = createPrivacyGate();
  const normal = '目标硬件超时阈值定为 8000ms，按此方案设计。';
  assert.deepEqual(gate.redact(normal), { cleanText: normal, replacements: [] });

  const commit40 = 'da39a3ee5e6b4b0d3255bfef95601890afd80709';
  const sha64 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  const hashesText = `commit ${commit40} sha ${sha64}`;
  assert.equal(gate.redact(hashesText).cleanText, hashesText);

  const mixed = '联系 a@b.com，密码 secret_pass_99，key sk-ZYXWVUTSRQPONMLKJIHG1234';
  const r1 = gate.redact(mixed);
  const r2 = gate.redact(mixed);
  assert.equal(r1.cleanText, r2.cleanText);
  assert.deepEqual(r1.replacements, r2.replacements);
});

test('PrivacyGate with vaultPath keeps original secrets out of ledger and derived snapshot', (t) => {
  const dir = withTempDir(t, 'cpn-vault-');
  const vaultPath = path.join(dir, 'private-vault', 'privacy-vault.json');
  const gate = createPrivacyGate({ vaultPath });
  const secret = 'sk-LiveSecretKey9876543210ABCDEFGH';
  const { cleanText } = gate.redact(`配置密钥 ${secret}`);
  assert.ok(fs.existsSync(vaultPath), 'local vault file must be written');
  assert.ok(fs.readFileSync(vaultPath, 'utf8').includes(secret), 'local isolated vault stores local mapping');

  const clock = createClock('2026-12-26T00:00:00.000Z');
  const log = createEventLog({ filePath: path.join(dir, 'events.jsonl') });
  const store = createDerivedStore();
  try {
    const ev = log.append({
      kind: 'episode',
      content: cleanText,
      signal_source: 'user_instruction',
      recorded_sim_time: clock.nowIso(),
      scope: { project_id: 'repo_A' }
    });
    store.applyEvent(ev);
    assert.ok(!ev.content.includes(secret));
    assert.ok(!fs.readFileSync(log.filePath, 'utf8').includes(secret));
    assert.ok(!JSON.stringify(store.getCanonicalSnapshot()).includes(secret));
    assert.ok(!JSON.stringify(store.getCanonicalSnapshot()).includes(vaultPath));
  } finally {
    log.close();
  }
});
