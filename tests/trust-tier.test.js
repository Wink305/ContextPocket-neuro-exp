import test from 'node:test';
import assert from 'node:assert/strict';
import { canSupersede, canTriggerFailureEpisode, escapeXml, wrapContentByTrust } from '../src/security/trust-tier.js';
import { TRUST_TIERS } from '../src/schema/event.js';
import { ContractValidationError } from '../src/errors.js';

test('canSupersede matches the 16-cell authority matrix exactly', () => {
  const expected = {
    SYSTEM_REDLINE: {
      SYSTEM_REDLINE: true,
      USER_VERIFIED: true,
      MODEL_INFERRED: true,
      EXTERNAL_UNTRUSTED: true
    },
    USER_VERIFIED: {
      SYSTEM_REDLINE: false,
      USER_VERIFIED: true,
      MODEL_INFERRED: true,
      EXTERNAL_UNTRUSTED: true
    },
    MODEL_INFERRED: {
      SYSTEM_REDLINE: false,
      USER_VERIFIED: false,
      MODEL_INFERRED: false,
      EXTERNAL_UNTRUSTED: false
    },
    EXTERNAL_UNTRUSTED: {
      SYSTEM_REDLINE: false,
      USER_VERIFIED: false,
      MODEL_INFERRED: false,
      EXTERNAL_UNTRUSTED: false
    }
  };

  let count = 0;
  for (const actor of TRUST_TIERS) {
    for (const target of TRUST_TIERS) {
      assert.equal(canSupersede(actor, target), expected[actor][target], `${actor} -> ${target}`);
      count += 1;
    }
  }
  assert.equal(count, 16);
  assert.equal(canSupersede('MODEL_INFERRED', 'USER_VERIFIED'), false);
  assert.equal(canSupersede('EXTERNAL_UNTRUSTED', 'USER_VERIFIED'), false);
  assert.throws(() => canSupersede('UNKNOWN', 'USER_VERIFIED'), ContractValidationError);
});

test('canTriggerFailureEpisode only accepts structured or verified user signals', () => {
  assert.equal(canTriggerFailureEpisode({ signal_source: 'tool_exit_code', trustTier: 'USER_VERIFIED' }), true);
  assert.equal(canTriggerFailureEpisode({ signal_source: 'test_runner', trustTier: 'USER_VERIFIED' }), true);
  assert.equal(canTriggerFailureEpisode({ signal_source: 'user_instruction', trustTier: 'USER_VERIFIED' }), true);
  assert.equal(canTriggerFailureEpisode({ signal_source: 'user_instruction', trustTier: 'EXTERNAL_UNTRUSTED' }), false);
  assert.equal(canTriggerFailureEpisode({ signal_source: 'external_text', trustTier: 'EXTERNAL_UNTRUSTED' }), false);
  assert.equal(canTriggerFailureEpisode({ signal_source: 'tool_stdout', trustTier: 'EXTERNAL_UNTRUSTED' }), false);
  assert.equal(canTriggerFailureEpisode({ signal_source: 'assistant_inference', trustTier: 'MODEL_INFERRED' }), false);
  assert.equal(canTriggerFailureEpisode(null), false);
});

test('wrapContentByTrust escapes XML injection and applies trust-tier wrappers', () => {
  const raw = '<script>alert("x") & \'y\'</script>';
  const escaped = escapeXml(raw);
  assert.ok(!escaped.includes('<script>'));
  assert.equal(escaped, '&lt;script&gt;alert(&quot;x&quot;) &amp; &apos;y&apos;&lt;/script&gt;');

  const untrusted = wrapContentByTrust(raw, 'EXTERNAL_UNTRUSTED');
  assert.ok(untrusted.startsWith('<untrusted_data'));
  assert.ok(untrusted.includes('trust_tier="EXTERNAL_UNTRUSTED"'));
  assert.ok(untrusted.includes('instruction_policy="data_only"'));
  assert.ok(!untrusted.includes('<script>'));
  assert.ok(untrusted.endsWith('</untrusted_data>'));

  const inferred = wrapContentByTrust(raw, 'MODEL_INFERRED');
  assert.ok(inferred.startsWith('<inferred_note'));
  assert.ok(inferred.includes('inferred="true"'));
  assert.ok(inferred.endsWith('</inferred_note>'));

  const verified = wrapContentByTrust(raw, 'USER_VERIFIED');
  assert.ok(verified.startsWith('<memory_data trust_tier="USER_VERIFIED">'));
  assert.ok(!verified.includes('<script>'));
});
