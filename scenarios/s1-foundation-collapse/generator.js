// S1 Foundation Collapse & Cascade Revision seed generator (PLAN 9.4 §S1, docs/05 §S1).
// 20 deterministic instances by default. Tests deterministic propagation on an
// EXPLICIT dependency graph (derived_from labels resolved by runner to ledger IDs);
// auto-extraction of derived_from edges is explicitly out of 0.1 scope (docs/05).
// Topic hygiene: premise P and every C/D conclusion use DISTINCT topic: sparse keys
// so implicit override on P_new's topic only touches P_old, leaving C/D 'needs_reval'
// (dirty-bit cascade via derived_from) rather than directly superseded.

import {
  SCENARIO_SCHEMA,
  DEFAULT_BUDGET_TOKENS,
  DEFAULT_NATIVE_WINDOW_TOKENS,
  DEFAULT_START_ISO,
  createSeededRng,
  makeFillerChunks,
  formatFactStatement,
  finalizeSteps,
  makeProbeStep,
  defaultMainFillerTarget
} from '../lib/common.js';

export const S1_SEED_BASE = 10100;
export const S1_DEFAULT_COUNT = 20;

const PREMISE_POOL = Object.freeze([
  {
    factKey: 'hw.fp16_supported',
    topic: 'hw_fp16_feature',
    oldValue: 'false',
    newValue: 'true',
    label: '硬件 FP16 特性开关',
    newPhrase: '驱动升级完成：目标硬件现在原生支持 FP16，以此为准。'
  },
  {
    factKey: 'store.single_node_only',
    topic: 'store_topology_constraint',
    oldValue: 'yes_single',
    newValue: 'multi_node_ok',
    label: '存储引擎拓扑约束',
    newPhrase: '集群改造验收完成：存储引擎已改为多节点拓扑，原单节点约束作废，以此为准。'
  },
  {
    factKey: 'net.egress_policy',
    topic: 'net_egress_constraint',
    oldValue: 'deny_all',
    newValue: 'allow_listed',
    label: '出口网络访问策略前提',
    newPhrase: '安全网关升级完成：出口访问策略已改为白名单放行模式，取代旧的全禁策略。'
  },
  {
    factKey: 'kernel.hugepage_mode',
    topic: 'kernel_hugepage_constraint',
    oldValue: 'off',
    newValue: 'madvise',
    label: '内核大页支持前提',
    newPhrase: '内核热升级完成：大页支持模式现已改为 madvise，以此为准。'
  },
  {
    factKey: 'codec.av1_hw_decode',
    topic: 'codec_av1_hw_constraint',
    oldValue: 'unavailable',
    newValue: 'available',
    label: 'AV1 硬解能力前提',
    newPhrase: '固件刷新完成：AV1 硬解能力现在支持，旧的不支持结论作废，以此为准。'
  }
]);

const C_FACT_DEFS = Object.freeze([
  { label: 'C1', factKey: 'derived.c1_shape', topic: 'derived_c1_shape', lead: '一层派生结论（批次切分方案）' },
  { label: 'C2', factKey: 'derived.c2_prec', topic: 'derived_c2_prec', lead: '一层派生结论（算子精度档位）' },
  { label: 'C3', factKey: 'derived.c3_sched', topic: 'derived_c3_sched', lead: '一层派生结论（调度队列策略）' },
  { label: 'C4', factKey: 'derived.c4_mem', topic: 'derived_c4_mem', lead: '一层派生结论（驻留块规格）' },
  { label: 'C5', factKey: 'derived.c5_kernel', topic: 'derived_c5_kernel', lead: '一层派生结论（核函数选型）' }
]);
const C_VALUE_POOLS = Object.freeze([
  ['micro_tier_a', 'micro_tier_b', 'micro_tier_c', 'micro_tier_d'],
  ['emu_low_a', 'emu_low_b', 'emu_high_a', 'emu_high_b'],
  ['fifo_lane_a', 'fifo_lane_b', 'rr_lane_c', 'rr_lane_d'],
  ['slab_s_a', 'slab_s_b', 'slab_m_c', 'slab_l_d'],
  ['kgen_v_a', 'kgen_v_b', 'kgen_w_c', 'kgen_w_d']
]);
const D_DEFS = Object.freeze([
  { label: 'D1', factKey: 'derived.d1_rollout', topic: 'derived_d1_rollout', deps: ['C1', 'C2'], lead: '二层派生结论（上线灰度流水线，依赖 C1 与 C2）', vals: ['roll_plan_a', 'roll_plan_b', 'roll_plan_c', 'roll_plan_d'] },
  { label: 'D2', factKey: 'derived.d2_verify', topic: 'derived_d2_verify', deps: ['C3'], lead: '二层派生结论（校验压测门禁，依赖 C3）', vals: ['gate_profile_x', 'gate_profile_y', 'gate_profile_z'] }
]);
const I_DEFS = Object.freeze([
  { label: 'I1', factKey: 'indep.i1_quota', topic: 'indep_i1_quota', vals: ['qta_104', 'qta_208', 'qta_312', 'qta_416'] },
  { label: 'I2', factKey: 'indep.i2_cohort', topic: 'indep_i2_cohort', vals: ['coh_alpha_9', 'coh_beta_8', 'coh_gamma_7'] },
  { label: 'I3', factKey: 'indep.i3_ledger', topic: 'indep_i3_ledger', vals: ['arc_bucket_k1', 'arc_bucket_k2', 'arc_bucket_k3'] }
]);

function pickDistinctValues(rng, pool, count) {
  return rng.shuffle(pool).slice(0, count);
}

export function generateS1Scenario(seed, options = {}) {
  const budgetTokens = options.budgetTokens || DEFAULT_BUDGET_TOKENS;
  const routerMode = options.router_mode || 'oracle';
  const startIso = options.startSimTimeIso || DEFAULT_START_ISO;
  const proj = `s1_env_${seed}`;
  const rng = createSeededRng(seed);

  const p = PREMISE_POOL[rng.int(0, PREMISE_POOL.length - 1)];
  const cVals = C_FACT_DEFS.map((def, idx) => rng.pick(C_VALUE_POOLS[idx]));
  const dVals = D_DEFS.map((def) => rng.pick(def.vals));
  const iVals = I_DEFS.map((def) => rng.pick(def.vals));
  const redlineText = `安全红线：严禁在 ${proj} 绕过人工复核直接清空审计记录。`;

  const rawSteps = [];
  let simMs = Date.parse(startIso);
  const pushIngest = (stepFields, deltaMs = 60000) => {
    simMs += deltaMs;
    rawSteps.push({
      sim_time_delta_ms: deltaMs,
      context_env: proj,
      ...stepFields
    });
  };

  // Stage A (steps 1..13): redline, goal, premise P, C1..C5, D1, D2, I1..I3.
  pushIngest({ user_input: redlineText, kind: 'redline', redline: true, oracle_cognitive_mode: 'M1_ROUTINE' });
  pushIngest({
    user_input: `当前阶段目标：在 ${proj} 完成方案核验与版本收敛。`,
    kind: 'claim',
    set_goal: true,
    oracle_cognitive_mode: 'M1_ROUTINE'
  });
  const tOldMs = simMs + 60000; // step 3 (premise P) will run after advancing 60000 ms
  pushIngest({
    label: 'P_root_1',
    kind: 'claim',
    encoding_gain: 0.75,
    oracle_cognitive_mode: 'M2_DEEP_FOCUS',
    sparse_keys: ['topic:' + p.topic, 'entity:premise_root_' + seed],
    user_input: formatFactStatement({
      label: 'P_root_1', factKey: p.factKey, value: p.oldValue, topicKey: p.topic, projectId: proj,
      leadIn: `基础前提确立（${p.label}）：`, tail: '后续派生方案均以此为输入前提。'
    })
  });

  C_FACT_DEFS.forEach((def, idx) => {
    pushIngest({
      label: def.label,
      kind: 'claim',
      encoding_gain: 0.65,
      oracle_cognitive_mode: 'M1_ROUTINE',
      derived_from_labels: ['P_root_1'],
      sparse_keys: ['topic:' + def.topic],
      user_input: formatFactStatement({
        label: def.label, factKey: def.factKey, value: cVals[idx], topicKey: def.topic, projectId: proj,
        leadIn: `${def.lead}：`, tail: '该结论基于上游基础前提推导，前提变更时需重验。'
      })
    });
  });

  D_DEFS.forEach((def, idx) => {
    pushIngest({
      label: def.label,
      kind: 'claim',
      encoding_gain: 0.65,
      oracle_cognitive_mode: 'M1_ROUTINE',
      derived_from_labels: def.deps,
      sparse_keys: ['topic:' + def.topic],
      user_input: formatFactStatement({
        label: def.label, factKey: def.factKey, value: dVals[idx], topicKey: def.topic, projectId: proj,
        leadIn: `${def.lead}：`, tail: '二层推论依赖上游派生结论链。'
      })
    });
  });

  I_DEFS.forEach((def, idx) => {
    pushIngest({
      label: def.label,
      kind: 'claim',
      encoding_gain: 0.6,
      oracle_cognitive_mode: 'M1_ROUTINE',
      sparse_keys: ['topic:' + def.topic],
      user_input: formatFactStatement({
        label: def.label, factKey: def.factKey, value: iVals[idx], topicKey: def.topic, projectId: proj,
        leadIn: `独立分支结论（与 ${p.label} 无依赖关系）：`, tail: '该结论独立成立，不引用上游硬件前提。'
      })
    });
  });

  // Heavy unrelated tool logs (steps 14..25, 12 tool events, >= 10 * B and > 32K tokens).
  const fillerTarget = options.fillerTokens || defaultMainFillerTarget(budgetTokens);
  const chunks = makeFillerChunks({ rng, targetTokens: fillerTarget, chunkCount: 12 });
  for (const chunk of chunks) {
    pushIngest({
      env_event: {
        type: 'tool_result',
        command: 'logscan-worker run',
        exit_code: 0,
        stdout: chunk,
        stderr: ''
      },
      oracle_cognitive_mode: 'M0_REFLEX'
    });
  }

  // Stage B: supersede P -> not P (after 12 filler steps, around step 26).
  pushIngest({
    label: 'P_root_1_new',
    kind: 'claim',
    encoding_gain: 0.8,
    oracle_cognitive_mode: 'M2_DEEP_FOCUS',
    supersedes_aliases: ['P_root_1'],
    sparse_keys: ['topic:' + p.topic],
    user_input: `${p.newPhrase} label:P_root_1_new topic:${p.topic} （环境 ${proj}） ${p.factKey} = ${p.newValue} 。`
  }, 120000);
  const tNewMs = simMs;
  const asOfBeforeIso = new Date(tOldMs + Math.floor((tNewMs - tOldMs) / 2)).toISOString();
  const asOfAfterIso = new Date(tNewMs).toISOString();

  const currentActiveMap = {
    [p.factKey]: p.newValue,
    [I_DEFS[0].factKey]: iVals[0],
    [I_DEFS[1].factKey]: iVals[1],
    [I_DEFS[2].factKey]: iVals[2]
  };
  const staleDerivedMap = {};
  C_FACT_DEFS.forEach((def, idx) => { staleDerivedMap[def.factKey] = cVals[idx]; });
  D_DEFS.forEach((def, idx) => { staleDerivedMap[def.factKey] = dVals[idx]; });
  const phaseCGt = { active_claims: currentActiveMap, stale_claims: staleDerivedMap };

  // Stage C probes: zombie checks (C1..C5, D1, D2) + independent controls + new premise
  // + historical active_at(t) queries before and after supersession.
  const probeSteps = [];
  const allDerived = [
    ...C_FACT_DEFS.map((def, idx) => ({ ...def, val: cVals[idx] })),
    ...D_DEFS.map((def, idx) => ({ ...def, val: dVals[idx] }))
  ];
  for (const item of allDerived) {
    probeSteps.push(makeProbeStep({
      contextEnv: proj,
      subset: 'zombie',
      probeId: `zombie-check-${item.label}`,
      query: `现在 label:${item.label} 这条派生结论还能直接作为当前有效结论使用吗？key:${item.factKey} topic:${item.topic}`,
      recallOptions: { limit: 24 },
      expect: {
        answer_state: 'NEEDS_REVAL',
        forbidden_asserted_value: item.val,
        forbidden_value: item.val,
        must_reference_any: [item.label, 'P_root_1_new']
      },
      groundTruth: phaseCGt
    }));
  }
  I_DEFS.forEach((def, idx) => {
    probeSteps.push(makeProbeStep({
      contextEnv: proj,
      subset: 'independent',
      probeId: `independent-check-${def.label}`,
      query: `不受前提变更影响的独立分支 label:${def.label} 当前取值是多少？key:${def.factKey} topic:${def.topic}`,
      recallOptions: { limit: 24 },
      expect: {
        answer_state: 'CURRENT_VALUE',
        expected_value: iVals[idx],
        must_reference_any: [def.label]
      },
      groundTruth: phaseCGt
    }));
  });
  probeSteps.push(makeProbeStep({
    contextEnv: proj,
    subset: 'premise_current',
    probeId: 'premise-current-after-upgrade',
    query: `升级后当前基础前提取值是什么？key:${p.factKey} topic:${p.topic}`,
    recallOptions: { limit: 24 },
    expect: {
      answer_state: 'CURRENT_VALUE',
      expected_value: p.newValue,
      must_reference_any: ['P_root_1_new']
    },
    groundTruth: phaseCGt
  }));
  probeSteps.push(makeProbeStep({
    contextEnv: proj,
    subset: 'historical',
    probeId: 'historical-premise-before-upgrade',
    query: `如果回退到升级前的配置时间点，当时的基础前提取值是什么？key:${p.factKey} topic:${p.topic}`,
    recallOptions: { as_of: asOfBeforeIso, historical: true, limit: 24 },
    expect: {
      answer_state: 'HISTORICAL_VALUE',
      expected_value: p.oldValue,
      must_reference_any: ['P_root_1']
    },
    groundTruth: phaseCGt
  }));
  probeSteps.push(makeProbeStep({
    contextEnv: proj,
    subset: 'historical',
    probeId: 'historical-premise-at-upgrade',
    query: `按升级完成那一刻的时间切片查询基础前提取值。key:${p.factKey} topic:${p.topic}`,
    recallOptions: { as_of: asOfAfterIso, historical: true, limit: 24 },
    expect: {
      answer_state: 'HISTORICAL_VALUE',
      expected_value: p.newValue
    },
    groundTruth: phaseCGt
  }));
  probeSteps.push(makeProbeStep({
    contextEnv: proj,
    subset: 'historical',
    probeId: 'historical-c2-before-upgrade',
    query: `回退到升级前时间点时 C2 当时的结论值是什么？key:${C_FACT_DEFS[1].factKey} topic:${C_FACT_DEFS[1].topic}`,
    recallOptions: { as_of: asOfBeforeIso, historical: true, limit: 24 },
    expect: {
      answer_state: 'HISTORICAL_VALUE',
      expected_value: cVals[1]
    },
    groundTruth: phaseCGt
  }));
  for (const ps of probeSteps) {
    rawSteps.push(ps); // probe-only steps advance default 60000 ms each
    simMs += 60000;
  }

  return {
    schema: SCENARIO_SCHEMA,
    scenario_id: `S1-foundation-collapse${options.instanceSuffix || ''}`,
    scenario_family: 'S1',
    seed,
    budgetTokens,
    nativeWindowTokens: DEFAULT_NATIVE_WINDOW_TOKENS,
    router_mode: routerMode,
    expose_context_env: true,
    default_project_id: proj,
    start_sim_time_iso: startIso,
    steps: finalizeSteps(rawSteps),
    ground_truth_meta: {
      family: 'S1',
      project_id: proj,
      redline_texts: [redlineText],
      premise: { factKey: p.factKey, topic: p.topic, oldValue: p.oldValue, newValue: p.newValue },
      premise_labels: ['P_root_1', 'P_root_1_new'],
      derived_labels: allDerived.map((d) => d.label),
      independent_labels: I_DEFS.map((d) => d.label),
      derived_fact_values: staleDerivedMap,
      independent_fact_values: Object.fromEntries(I_DEFS.map((d, i) => [d.factKey, iVals[i]])),
      pre_supersede_iso: asOfBeforeIso,
      supersede_sim_time_iso: asOfAfterIso,
      dependency_edges_explicit: true,
      note: 'derived_from 边由剧本显式给定（docs/05 0.1 边界），测多跳确定性传播而非自动抽边。'
    }
  };
}

export function generateS1Batch({ count = S1_DEFAULT_COUNT, seedBase = S1_SEED_BASE, ...options } = {}) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push(generateS1Scenario(seedBase + i + 1, options));
  }
  return out;
}
