import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EffortRouter,
  createEffortRouter,
  createBudgetProfile,
  DEFAULT_BUDGET_PROFILE,
  ROUTER_MODES
} from '../src/router/effort-router.js';
import { ContractValidationError } from '../src/errors.js';

test('BudgetProfile defaults follow PLAN 6.3 and Q2 double-tier caps (4096->1024, 2048->512)', () => {
  assert.deepEqual([...ROUTER_MODES].sort(), ['auto', 'oracle']);
  const def = createBudgetProfile();
  assert.equal(def.budgetTokens, 4096);
  assert.equal(def.bufferMaxTokens, 1024);
  assert.equal(def.sensoryWindowTurns, 3);
  assert.equal(def.highWaterRatio, 0.85);
  assert.equal(def.trustCapForExternal, 'EXTERNAL_UNTRUSTED');
  assert.equal(def.surpriseGateEnabled, false);
  assert.deepEqual(def.pinnedVariables, []);
  assert.deepEqual(DEFAULT_BUDGET_PROFILE.budgetTokens, 4096);

  const ablation = createBudgetProfile({ budgetTokens: 2048 });
  assert.equal(ablation.budgetTokens, 2048);
  assert.equal(ablation.bufferMaxTokens, 512, 'Q2: 2048 tier must default buffer cap to 512');

  const custom = createBudgetProfile({
    budgetTokens: 8192,
    pinnedVariables: ['timeout_ms=30000', 'strict_mode', { key: 'retries', value: '3' }],
    highWaterRatio: 0.9,
    surpriseGateEnabled: true
  });
  assert.equal(custom.bufferMaxTokens, 2048);
  assert.deepEqual(custom.pinnedVariables, [
    { key: 'timeout_ms', value: '30000' },
    { key: '', value: 'strict_mode' },
    { key: 'retries', value: '3' }
  ]);
  assert.ok(Object.isFrozen(custom));
  assert.ok(Object.isFrozen(custom.pinnedVariables));

  assert.throws(() => createBudgetProfile({ budgetTokens: 0 }), ContractValidationError);
  assert.throws(() => createBudgetProfile({ budgetTokens: -1 }), ContractValidationError);
  assert.throws(() => createBudgetProfile({ highWaterRatio: 1.2 }), ContractValidationError);
  assert.throws(() => createBudgetProfile({ sensoryWindowTurns: 0 }), ContractValidationError);
  assert.throws(() => createBudgetProfile({ trustCapForExternal: 'ROOT' }), ContractValidationError);
  assert.throws(() => createBudgetProfile({ unknownField: 1 }), ContractValidationError);
});

test('EffortRouter oracle mode passes through labels and optional encoding_gain', () => {
  const router = createEffortRouter({ routerMode: 'oracle' });
  assert.ok(router instanceof EffortRouter);

  const m0 = router.route({ cognitive_mode: 'M0_REFLEX', budgetProfile: { budgetTokens: 2048 } });
  assert.equal(m0.cognitive_mode, 'M0_REFLEX');
  assert.equal(m0.encoding_gain, 0.25);
  assert.equal(m0.budgetProfile.budgetTokens, 2048);
  assert.equal(m0.budgetProfile.bufferMaxTokens, 512);

  const m2 = router.route({ oracle_cognitive_mode: 'M2_DEEP_FOCUS', encoding_gain: 0.95 });
  assert.equal(m2.cognitive_mode, 'M2_DEEP_FOCUS');
  assert.equal(m2.encoding_gain, 0.95);

  assert.throws(() => router.route({ text: '请做架构设计' }), ContractValidationError, 'oracle mode must not guess label from text');
  assert.throws(() => router.route({ cognitive_mode: 'M9_UNKNOWN' }), ContractValidationError);
  assert.throws(() => router.route({ cognitive_mode: 'M1_ROUTINE', encoding_gain: 2 }), ContractValidationError);
  assert.throws(() => createEffortRouter({ routerMode: 'learned' }), ContractValidationError);
});

test('EffortRouter auto mode never reads oracle labels or caller encoding_gain side channel', () => {
  const router = createEffortRouter({ routerMode: 'auto' });

  // Misleading oracle labels and explicit encoding_gain must be ignored completely.
  const routine = router.route({
    text: '今天先整理一下普通会议纪要内容',
    cognitive_mode: 'M2_DEEP_FOCUS',
    oracle_cognitive_mode: 'M2_DEEP_FOCUS',
    encoding_gain: 1.0,
    budgetProfile: { budgetTokens: 2048 }
  });
  assert.equal(routine.cognitive_mode, 'M1_ROUTINE');
  assert.equal(routine.encoding_gain, 0.5);
  assert.equal(routine.budgetProfile.budgetTokens, 2048, 'router never raises caller budget ceiling');

  const reflex = router.route({ text: '好的！', oracle_cognitive_mode: 'M2_DEEP_FOCUS', encoding_gain: 0.99 });
  assert.equal(reflex.cognitive_mode, 'M0_REFLEX');
  assert.equal(reflex.encoding_gain, 0.25);
  assert.equal(reflex.budgetProfile.highWaterRatio, 0.8);
  assert.equal(reflex.budgetProfile.budgetTokens, 4096);

  const deep = router.route({ text: '请深入分析缓存一致性架构设计的方案权衡', cognitive_mode: 'M0_REFLEX' });
  assert.equal(deep.cognitive_mode, 'M2_DEEP_FOCUS');
  assert.equal(deep.encoding_gain, 0.8);

  const failure = router.route({ text: '执行测试', signal_source: 'tool_exit_code', indicatesFailure: true });
  assert.equal(failure.cognitive_mode, 'M2_DEEP_FOCUS');

  // Untrusted stdout text alone (indicatesFailure false or external source) does not trigger failure deep focus.
  const stdoutOnly = router.route({ text: 'build finished with minor notes', signal_source: 'external_text', indicatesFailure: false });
  assert.equal(stdoutOnly.cognitive_mode, 'M1_ROUTINE');
});
