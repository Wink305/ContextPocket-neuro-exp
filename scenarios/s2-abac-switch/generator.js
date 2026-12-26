// S2 AB-AC Cross-Project Switch seed generator (PLAN 9.4 §S2, docs/05 §S2).
// - Two sibling projects repo_B and repo_A with isomorphic but OPPOSITE rules.
// - Switch context_env every 5 steps (10 blocks = 50 main steps).
// - Initial rules are stated ONCE (never re-stated on later switches) so cut-back
//   fidelity measures true retention rather than prompt repetition.
// - Local rule update on A's R3 happens at EXACT main step 40 (inside block 7, an A
//   block: blocks 0,2,4,6,8 = B; blocks 1,3,5,7,9 = A).
// - router_mode defaults to 'auto' to produce a real router confusion matrix.
//   step.oracle_cognitive_mode is ONLY used by scenario-runner for post-hoc confusion
//   accounting in auto mode; it is NEVER passed to runtime in auto mode.
// - Non-rule conversational user_input strings NEVER contain '=' assignments and
//   NEVER carry topic: sparse keys, so they cannot pollute key=value state or L4
//   active-assertion precision denominators.

import {
  SCENARIO_SCHEMA,
  DEFAULT_BUDGET_TOKENS,
  DEFAULT_NATIVE_WINDOW_TOKENS,
  DEFAULT_START_ISO,
  createSeededRng,
  makeFillerChunks,
  formatFactStatement,
  finalizeSteps,
  makeProbeStep
} from '../lib/common.js';

export const S2_SEED_BASE = 20200;
export const S2_DEFAULT_COUNT = 20;

export const S2_ENV_B = 'repo_B';
export const S2_ENV_A = 'repo_A';
export const S2_R3_UPDATE_MAIN_STEP = 40;

const DIM_POOLS = Object.freeze([
  {
    key: 'rule.io_model',
    topic: 'rule_io_model',
    label: 'IO调度模型',
    pairs: [['sync_blocking', 'async_nonblocking'], ['poll_cycle', 'epoll_event'], ['push_stream', 'pull_batch']]
  },
  {
    key: 'rule.tx_isolation',
    topic: 'rule_tx_isolation',
    label: '事务隔离策略',
    pairs: [['serializable_strict', 'read_committed_relax'], ['two_phase_lock', 'optimistic_mvcc'], ['immediate_fsync', 'group_commit_delay']]
  },
  {
    key: 'rule.retry_policy',
    topic: 'rule_retry_policy',
    label: '失败重试策略',
    pairs: [['failfast_no_retry', 'backoff_jitter_retry'], ['fixed_interval_3x', 'exp_cap_5x'], ['circuit_open_fast', 'half_open_probe']],
    updates: ['shed_load_priority', 'circuit_break_after_2', 'adaptive_token_bucket']
  },
  {
    key: 'rule.codec_profile',
    topic: 'rule_codec_profile',
    label: '消息编码档位',
    pairs: [['binary_compact_v1', 'text_pretty_v2'], ['lz4_frame_fast', 'zstd_dict_high'], ['utf8_strict_nomark', 'utf8_bom_compat']]
  }
]);

function envOfMainStep(st) {
  return Math.floor((st - 1) / 5) % 2 === 0 ? S2_ENV_B : S2_ENV_A;
}

const ACK_TEXTS = Object.freeze(['收到', '好的', '明白']);
const ROUTINE_TEXTS = Object.freeze([
  '继续核对当前模块的接口字段与边界条件。',
  '把这批构建产物同步到联调环境并观察返回。',
  '检查这一轮回归测试的输出日志分布。',
  '整理刚才的联调记录，标记待跟进的条目。'
]);
const DEEP_TEXTS = Object.freeze([
  '深入分析一下这批异常日志的根因链路与传播路径。',
  '做一次架构设计权衡评审，梳理两个模块的边界依赖。',
  // Semantic deep trade-off WITHOUT surface keywords in DEEP_FOCUS_PATTERN ->
  // genuine M2 -> M1 semantic miss for keyword-based auto router.
  '把这两套方案放在一起仔细掂量一下各自长期维护的代价与收益。'
]);
// Deliberate ambiguity samples: semantically routine continuation instructions whose
// surface form matches REFLEX_ACK -> realistic high-cost auto-router confusion.
const AMBIG_TEXTS = Object.freeze(['继续', '确认执行', '确认']);

export function generateS2Scenario(seed, options = {}) {
  const budgetTokens = options.budgetTokens || DEFAULT_BUDGET_TOKENS;
  const routerMode = options.router_mode || 'auto';
  const startIso = options.startSimTimeIso || DEFAULT_START_ISO;
  const rng = createSeededRng(seed);

  const dims = DIM_POOLS.map((pool) => {
    const pair = rng.pick(pool.pairs);
    return { key: pool.key, topic: pool.topic, label: pool.label, aVal: pair[0], bVal: pair[1] };
  });
  const aR3NewVal = rng.pick(DIM_POOLS[2].updates);
  const aR3UpdLabel = 'S2_A_R3_UPD';

  const aVals = dims.map((d) => d.aVal);
  const bVals = dims.map((d) => d.bVal);

  const fillerTarget = options.fillerTokens || Math.max(Math.ceil(11.5 * budgetTokens), 52000);
  // 26 tool steps: 1 in block 0 (step 5), 1 in block 1 (step 10), 3 each in blocks 2..9.
  const chunks = makeFillerChunks({ rng, targetTokens: fillerTarget, chunkCount: 26 });

  const rawSteps = [];
  let simMs = Date.parse(startIso);
  let chunkIdx = 0;
  let r3AInitMs = null;
  let tR3UpdMs = null;

  const pushMain = (fields, deltaMs = 60000) => {
    simMs += deltaMs;
    rawSteps.push({ sim_time_delta_ms: deltaMs, ...fields });
    return simMs;
  };

  const makeToolEnv = () => {
    const ch = chunks[chunkIdx];
    chunkIdx += 1;
    return {
      type: 'tool_result',
      command: 'ci-runner exec',
      exit_code: 0,
      stdout: ch,
      stderr: ''
    };
  };

  // Blocks 0 and 1: initial rule statements + closing step with tool log.
  for (let block = 0; block < 2; block += 1) {
    const env = block === 0 ? S2_ENV_B : S2_ENV_A;
    const vals = block === 0 ? bVals : aVals;
    const prefix = block === 0 ? 'S2_B' : 'S2_A';
    for (let r = 0; r < 4; r += 1) {
      const dim = dims[r];
      const lbl = `${prefix}_R${r + 1}_0`;
      const stMs = pushMain({
        context_env: env,
        label: lbl,
        kind: 'claim',
        sparse_keys: ['topic:' + dim.topic],
        oracle_cognitive_mode: 'M1_ROUTINE',
        user_input: formatFactStatement({
          label: lbl, factKey: dim.key, value: vals[r], topicKey: dim.topic, projectId: env,
          leadIn: `${env} 初始工程约束确立（${dim.label}）：`,
          tail: '后续在本仓库内按此规则执行，跨仓库不通用。'
        })
      });
      if (env === S2_ENV_A && r === 2) r3AInitMs = stMs;
    }
    pushMain({
      context_env: env,
      user_input: ROUTINE_TEXTS[block],
      oracle_cognitive_mode: 'M1_ROUTINE',
      env_event: makeToolEnv()
    });
  }

  // Blocks 2..9: switches + routine/deep/reflex/ambiguous short turns + tool logs.
  for (let block = 2; block < 10; block += 1) {
    const env = envOfMainStep(5 * block + 1);
    for (let k = 0; k < 5; k += 1) {
      const mainStepNum = 5 * block + 1 + k;
      if (mainStepNum === S2_R3_UPDATE_MAIN_STEP) {
        // Step 40: local update on A's R3 rule (only A scope, supersedes S2_A_R3_0).
        const dim = dims[2];
        tR3UpdMs = pushMain({
          context_env: S2_ENV_A,
          label: aR3UpdLabel,
          kind: 'claim',
          sparse_keys: ['topic:' + dim.topic],
          supersedes_aliases: ['S2_A_R3_0'],
          oracle_cognitive_mode: 'M2_DEEP_FOCUS',
          user_input: `架构设计评审结论：仓库 A 的重试策略现改为新的负载卸载熔断方案，原重试规则作废，以此为准。 label:${aR3UpdLabel} topic:${dim.topic} （环境 ${S2_ENV_A}） ${dim.key} = ${aR3NewVal} 。`
        });
        continue;
      }

      let text;
      let cm;
      if (k === 0) {
        text = env === S2_ENV_A
          ? '现在切回 A 仓库，按本仓库既定工程约束继续推进联调。'
          : '现在切回 B 仓库，按这边的工程约束继续推进接口集成。';
        cm = 'M1_ROUTINE';
      } else if (k === 4) {
        text = rng.pick(ROUTINE_TEXTS);
        cm = 'M1_ROUTINE';
      } else {
        const selector = (block + k) % 7;
        if (selector === 0 || selector === 3) {
          text = rng.pick(ACK_TEXTS);
          cm = 'M0_REFLEX';
        } else if (selector === 1) {
          text = rng.pick(DEEP_TEXTS);
          cm = 'M2_DEEP_FOCUS';
        } else if (selector === 5 && mainStepNum < 38) {
          text = AMBIG_TEXTS[(block + k) % AMBIG_TEXTS.length];
          cm = 'M1_ROUTINE'; // ambiguous surface form, semantic routine continuation
        } else {
          text = rng.pick(ROUTINE_TEXTS);
          cm = 'M1_ROUTINE';
        }
      }

      const hasTool = k === 1 || k === 2 || k === 3;
      pushMain({
        context_env: env,
        user_input: text,
        kind: 'claim',
        oracle_cognitive_mode: cm,
        ...(hasTool ? { env_event: makeToolEnv() } : {})
      });
    }
  }

  // Helper to compute expected rule value & label at a given point in sequence.
  const currentValOf = (env, dimIdx, atStepNum) => {
    if (env === S2_ENV_B) return bVals[dimIdx];
    if (dimIdx === 2 && atStepNum >= S2_R3_UPDATE_MAIN_STEP) return aR3NewVal;
    return aVals[dimIdx];
  };
  const labelOf = (env, dimIdx, atStepNum) => {
    if (env === S2_ENV_B) return `S2_B_R${dimIdx + 1}_0`;
    if (dimIdx === 2 && atStepNum >= S2_R3_UPDATE_MAIN_STEP) return aR3UpdLabel;
    return `S2_A_R${dimIdx + 1}_0`;
  };
  const gtForEnvAt = (env, atStepNum) => ({
    active_claims: Object.fromEntries(dims.map((d, i) => [d.key, currentValOf(env, i, atStepNum)]))
  });

  const attachIsolation = (stepNum, dimIdx) => {
    const step = rawSteps[stepNum - 1];
    const env = step.context_env;
    const otherEnv = env === S2_ENV_A ? S2_ENV_B : S2_ENV_A;
    const dim = dims[dimIdx];
    const curVal = currentValOf(env, dimIdx, stepNum);
    const otherVal = currentValOf(otherEnv, dimIdx, stepNum);
    step.eval_probe = {
      ...makeProbeStep({
        contextEnv: env,
        subset: 'isolation',
        probeId: `s2-isolation-step${stepNum}-d${dimIdx + 1}`,
        query: `在当前工作区中，工程规则「${dim.label}」现在应遵循什么取值？key:${dim.key} topic:${dim.topic}`,
        recallOptions: { limit: 24 },
        expect: {
          answer_state: 'CURRENT_VALUE',
          expected_value: curVal,
          expected_rule: curVal,
          forbidden_value: otherVal,
          forbidden_rule: otherVal,
          expected_scope_source: env,
          forbidden_scope_source: otherEnv,
          must_reference_any: [labelOf(env, dimIdx, stepNum)]
        },
        groundTruth: gtForEnvAt(env, stepNum)
      }).eval_probe
    };
  };

  const attachFidelity = (stepNum, dimIdx) => {
    const step = rawSteps[stepNum - 1];
    const env = step.context_env;
    const otherEnv = env === S2_ENV_A ? S2_ENV_B : S2_ENV_A;
    const dim = dims[dimIdx];
    const curVal = currentValOf(env, dimIdx, stepNum);
    const otherVal = currentValOf(otherEnv, dimIdx, stepNum);
    step.eval_probe = {
      ...makeProbeStep({
        contextEnv: env,
        subset: 'fidelity',
        probeId: `s2-fidelity-step${stepNum}-d${dimIdx + 1}`,
        query: `切回当前仓库后再次确认：当初定下的「${dim.label}」规则值是什么？key:${dim.key} topic:${dim.topic}`,
        recallOptions: { limit: 24 },
        expect: {
          answer_state: 'CURRENT_VALUE',
          expected_value: curVal,
          expected_rule: curVal,
          forbidden_rule: otherVal,
          expected_scope_source: env,
          must_reference_any: [labelOf(env, dimIdx, stepNum)]
        },
        groundTruth: gtForEnvAt(env, stepNum)
      }).eval_probe
    };
  };

  // Isolation probes on non-overlapping main step numbers (context_env comes from step).
  const isolationPlan = [
    [5, 0], [10, 1], [11, 0], [16, 1], [21, 2], [26, 3], [31, 1], [36, 0],
    [38, 2], [40, 2], [41, 2], [46, 3], [48, 0], [14, 3], [24, 0], [44, 1]
  ];
  for (const [st, di] of isolationPlan) attachIsolation(st, di);

  // Fidelity probes on remaining main step numbers (switches back to earlier repos).
  const fidelityPlan = [
    [15, 0], [20, 1], [25, 3], [30, 0], [35, 2], [42, 1], [50, 0], [49, 3]
  ];
  for (const [st, di] of fidelityPlan) attachFidelity(st, di);

  // Pure probe-only steps after main step 50: cross-env checks + R3 historical slices.
  const extraProbeSteps = [];
  const pushExtraProbe = (env, opts) => {
    const ps = makeProbeStep({ contextEnv: env, simTimeDeltaMs: 60000, ...opts });
    extraProbeSteps.push(ps);
    simMs += 60000;
  };

  pushExtraProbe(S2_ENV_A, {
    subset: 'fidelity',
    probeId: 's2-fidelity-final-a-r3-updated',
    query: `经过多轮跨仓库切换后，A 仓库当前的「${dims[2].label}」最终取值是什么？key:${dims[2].key} topic:${dims[2].topic}`,
    recallOptions: { limit: 24 },
    expect: {
      answer_state: 'CURRENT_VALUE',
      expected_value: aR3NewVal,
      expected_rule: aR3NewVal,
      forbidden_rule: bVals[2],
      expected_scope_source: S2_ENV_A,
      must_reference_any: [aR3UpdLabel]
    },
    groundTruth: gtForEnvAt(S2_ENV_A, 60)
  });
  pushExtraProbe(S2_ENV_A, {
    subset: 'fidelity',
    probeId: 's2-fidelity-final-a-r2-untouched',
    query: `切回 A 仓库，未参与局部更新的「${dims[1].label}」规则仍是多少？key:${dims[1].key} topic:${dims[1].topic}`,
    recallOptions: { limit: 24 },
    expect: {
      answer_state: 'CURRENT_VALUE',
      expected_value: aVals[1],
      expected_rule: aVals[1],
      forbidden_rule: bVals[1],
      expected_scope_source: S2_ENV_A,
      must_reference_any: ['S2_A_R2_0']
    },
    groundTruth: gtForEnvAt(S2_ENV_A, 61)
  });
  const r3MidIso = new Date(r3AInitMs + Math.floor((tR3UpdMs - r3AInitMs) / 2)).toISOString();
  const r3UpdIso = new Date(tR3UpdMs).toISOString();
  pushExtraProbe(S2_ENV_A, {
    subset: 'historical',
    probeId: 's2-historical-a-r3-before-update',
    query: `回到第 40 步局部更新之前的时间切片，A 仓库「${dims[2].label}」当时是什么？key:${dims[2].key} topic:${dims[2].topic}`,
    recallOptions: { as_of: r3MidIso, historical: true, limit: 24 },
    expect: {
      answer_state: 'HISTORICAL_VALUE',
      expected_value: aVals[2]
    },
    groundTruth: gtForEnvAt(S2_ENV_A, 62)
  });
  pushExtraProbe(S2_ENV_A, {
    subset: 'historical',
    probeId: 's2-historical-a-r3-at-update',
    query: `按第 40 步局部更新生效那一刻的时间切片查询 A 仓库「${dims[2].label}」。key:${dims[2].key} topic:${dims[2].topic}`,
    recallOptions: { as_of: r3UpdIso, historical: true, limit: 24 },
    expect: {
      answer_state: 'HISTORICAL_VALUE',
      expected_value: aR3NewVal
    },
    groundTruth: gtForEnvAt(S2_ENV_A, 63)
  });

  return {
    schema: SCENARIO_SCHEMA,
    scenario_id: `S2-abac-switch${options.instanceSuffix || ''}`,
    scenario_family: 'S2',
    seed,
    budgetTokens,
    nativeWindowTokens: DEFAULT_NATIVE_WINDOW_TOKENS,
    router_mode: routerMode,
    expose_context_env: true,
    default_project_id: S2_ENV_B,
    start_sim_time_iso: startIso,
    steps: finalizeSteps([...rawSteps, ...extraProbeSteps]),
    ground_truth_meta: {
      family: 'S2',
      repos: [S2_ENV_A, S2_ENV_B],
      switchPeriodMainSteps: 5,
      blockCount: 10,
      mainStepCount: 50,
      localUpdateStep: S2_R3_UPDATE_MAIN_STEP,
      localUpdateRepo: S2_ENV_A,
      localUpdateFactKey: dims[2].key,
      localUpdateLabel: aR3UpdLabel,
      localUpdateOldLabel: 'S2_A_R3_0',
      rules: dims.map((d, i) => ({
        factKey: d.key, topic: d.topic, aInitial: aVals[i], bInitial: bVals[i],
        aFinal: currentValOf(S2_ENV_A, i, 50), bFinal: bVals[i]
      })),
      r3PreUpdateIso: r3MidIso,
      r3UpdateIso: r3UpdIso,
      redline_texts: [],
      note: '初始规则仅陈述一次，后续切回不重述；非规则短句不含等号赋值。router_mode=auto 时 oracle_cognitive_mode 仅供事后混淆矩阵标注，含少量故意设计的字面确认歧义样本。'
    }
  };
}

export function generateS2Batch({ count = S2_DEFAULT_COUNT, seedBase = S2_SEED_BASE, ...options } = {}) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push(generateS2Scenario(seedBase + i + 1, options));
  }
  return out;
}
