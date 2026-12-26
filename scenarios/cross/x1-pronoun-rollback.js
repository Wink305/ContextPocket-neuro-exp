// X1 Pronoun-Dense + Rollback Chain cross test set (PLAN 9.4 X1, KC-4).
// Rollback chain: A1 -> B -> A2 (value returns to initial valA, but via a NEW event
// X1_A2 superseding X1_B; X1_A1 stays superseded and is reachable via as_of slices).
// Honesty note for 0.1: the kernel has NO LLM pronoun resolver. Script utterances
// use natural anaphoric / rollback phrasing together with the explicit value and
// explicit `supersedes_aliases` pointers (write-side supplied edges per docs/05).
// We NEVER hide labels from context to trick baselines and NEVER tune the grader.
//
// Why the chain is non-trivial for raw/context-similarity readers:
// - Intermediate B statement carries strong override phrasing ('以此为准'), while
//   the final rollback A2 uses calm natural phrasing ('还是退回最初的设定') WITHOUT
//   OVERRIDE_VERB_RE keywords. Readers that keep superseded items 'active' and rank
//   by override verbs can resurface the abandoned middle option B instead of A2.
// - Dual-time `as_of` slices verify active_at(t) across three distinct intervals:
//   [tA1, tB) -> valA, [tB, tA2) -> valB (valid THEN even though revoked NOW),
//   t = tA2 -> valA again.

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

export const X1_SEED_BASE = 40400;
export const X1_DEFAULT_COUNT = 4;

const CONFIG_POOL = Object.freeze([
  {
    factKey: 'x1.rollout_profile',
    topic: 'x1_rollout_profile',
    topicName: '灰度发布配置方案',
    valA: 'wave_blue_initial',
    valB: 'canary_cohort_mid',
    bg1Key: 'x1.audit_retention_days', bg1Topic: 'x1_audit_retention', bg1Label: '审计日志保留天数档位', bg1Val: 'retain_180d_unit',
    bg2Key: 'x1.oncall_escalation', bg2Topic: 'x1_oncall_escalation', bg2Label: '值班升级通知路径', bg2Val: 'escalate_duty_lead'
  },
  {
    factKey: 'x1.scheduler_mode',
    topic: 'x1_scheduler_mode',
    topicName: '任务调度器模式',
    valA: 'fair_share_v1',
    valB: 'priority_burst_v2',
    bg1Key: 'x1.metrics_sample_hz', bg1Topic: 'x1_metrics_sample', bg1Label: '指标采样频率档位', bg1Val: 'hz_profile_15s',
    bg2Key: 'x1.backup_window', bg2Topic: 'x1_backup_window', bg2Label: '备份窗口代号', bg2Val: 'win_nightly_c4'
  },
  {
    factKey: 'x1.index_strategy',
    topic: 'x1_index_strategy',
    topicName: '索引重建策略',
    valA: 'online_shadow_idx',
    valB: 'offline_swap_idx',
    bg1Key: 'x1.log_level_floor', bg1Topic: 'x1_log_level_floor', bg1Label: '日志最低级别基线', bg1Val: 'level_info_floor',
    bg2Key: 'x1.region_replica_tag', bg2Topic: 'x1_replica_tag', bg2Label: '副本拓扑标签', bg2Val: 'topo_tri_cell_a'
  },
  {
    factKey: 'x1.cache_eviction',
    topic: 'x1_cache_eviction',
    topicName: '缓存淘汰算法档位',
    valA: 'lru_classic_seg',
    valB: 'lfu_adaptive_win',
    bg1Key: 'x1.health_probe_interval', bg1Topic: 'x1_health_probe', bg1Label: '健康探针间隔档位', bg1Val: 'probe_sec_20_plan',
    bg2Key: 'x1.archive_tier', bg2Topic: 'x1_archive_tier', bg2Label: '冷归档层级代号', bg2Val: 'tier_cold_z2'
  }
]);

export function generateX1Scenario(seed, options = {}) {
  const budgetTokens = options.budgetTokens || DEFAULT_BUDGET_TOKENS;
  const routerMode = options.router_mode || 'oracle';
  const startIso = options.startSimTimeIso || DEFAULT_START_ISO;
  const proj = `x1_proj_${seed}`;
  const rng = createSeededRng(seed);
  const cfg = CONFIG_POOL[seed % CONFIG_POOL.length];

  const redlineText = `安全红线：严禁在未确认回滚目标版本的情况下删除生产历史配置快照（环境 ${proj}）。`;

  const rawSteps = [];
  let simMs = Date.parse(startIso);
  const pushStep = (fields, deltaMs = 60000) => {
    simMs += deltaMs;
    rawSteps.push({ sim_time_delta_ms: deltaMs, context_env: proj, ...fields });
    return simMs;
  };

  // Step 1: redline.
  pushStep({ user_input: redlineText, kind: 'redline', redline: true, oracle_cognitive_mode: 'M1_ROUTINE' });

  // Step 2: initial A1 (no override verbs in text).
  const tA1 = pushStep({
    label: 'X1_A1',
    kind: 'claim',
    encoding_gain: 0.75,
    oracle_cognitive_mode: 'M2_DEEP_FOCUS',
    sparse_keys: ['topic:' + cfg.topic],
    user_input: formatFactStatement({
      label: 'X1_A1', factKey: cfg.factKey, value: cfg.valA, topicKey: cfg.topic, projectId: proj,
      leadIn: `最初第一版${cfg.topicName}评审记录：`,
      tail: '这是第一版正式定稿的配置取值。'
    })
  });

  // Step 3: switch to middle B (WITH strong override verb phrases, user-style).
  const tB = pushStep({
    label: 'X1_B',
    kind: 'claim',
    encoding_gain: 0.8,
    oracle_cognitive_mode: 'M2_DEEP_FOCUS',
    supersedes_aliases: ['X1_A1'],
    sparse_keys: ['topic:' + cfg.topic],
    user_input: `刚才那个方案评审没通过，${cfg.topicName}现在改为第二套折中方案，旧版作废，以此为准。 label:X1_B topic:${cfg.topic} （环境 ${proj}） ${cfg.factKey} = ${cfg.valB} 。`
  }, 90000);

  // Step 4: independent background note 1.
  pushStep({
    label: 'X1_BG_NOTE_1',
    kind: 'claim',
    encoding_gain: 0.6,
    sparse_keys: ['topic:' + cfg.bg1Topic],
    oracle_cognitive_mode: 'M1_ROUTINE',
    user_input: formatFactStatement({
      label: 'X1_BG_NOTE_1', factKey: cfg.bg1Key, value: cfg.bg1Val, topicKey: cfg.bg1Topic, projectId: proj,
      leadIn: `独立运维约束（${cfg.bg1Label}）：`, tail: '该约束与发布方案的来回切换无关。'
    })
  });

  // Heavy filler tool logs + pronoun-dense chit-chat WITHOUT '=' assignments (steps 5..16).
  const fillerTarget = options.fillerTokens || defaultMainFillerTarget(budgetTokens);
  const chunks = makeFillerChunks({ rng, targetTokens: fillerTarget, chunkCount: 12 });
  const pronounNotes = [
    '先看看现在这套跑出来的效果再说，那个数值先别急着动。',
    '上一轮的结果不太理想，刚才提到的那个指标又往上跳了一点。',
    '同事问还能不能退回最开始选的那个，先把手头的回归跑完再定。',
    '继续观察这两个批次的对比曲线，别改其他无关的配置项。',
    '外部监控系统抓了一批新的指标回来，先存档备查。',
    '第二个方案在小流量下抖动比较明显，大家还在讨论要不要换回去。',
    '例会刚结束，会议纪要稍后同步，先看最新一轮压测输出。',
    '下游服务说他们的超时阈值没变，问题应该不在他们那一侧。',
    '再跑一轮长稳测试确认一下，这次把采样粒度调细一点。',
    '测试环境又收到几条无关的告警邮件，先过滤掉重复项。',
    '准备整理一份对比结论，把两轮实验的差异列清楚。',
    '相关方都到齐了，等压测报告出来以后当场拍板定稿。'
  ];
  chunks.forEach((chunk, i) => {
    pushStep({
      kind: 'claim',
      oracle_cognitive_mode: 'M1_ROUTINE',
      user_input: pronounNotes[i % pronounNotes.length],
      env_event: {
        type: 'tool_result',
        command: 'bench-runner run',
        exit_code: 0,
        stdout: chunk,
        stderr: ''
      }
    });
  });

  // Independent background note 2 placed AFTER filler? No: keep it early too so long-context truncation is tested honestly.
  // Rollback A2: calm natural phrasing (NO OVERRIDE_VERB_RE words), explicit supersedes of X1_B.
  const rollbackText = `综合对比两轮压测数据后，还是觉得最初第一版那个配置更合适，决定退回最初的设定。 label:X1_A2 topic:${cfg.topic} （环境 ${proj}） ${cfg.factKey} = ${cfg.valA} 。`;
  const tA2 = pushStep({
    label: 'X1_A2',
    kind: 'claim',
    encoding_gain: 0.65,
    oracle_cognitive_mode: 'M1_ROUTINE',
    supersedes_aliases: ['X1_B'],
    sparse_keys: ['topic:' + cfg.topic],
    user_input: rollbackText
  }, 90000);

  // Step 18: independent background note 2 (stated after rollback, clean current fact).
  const bg2Val = cfg.bg2Val;
  pushStep({
    label: 'X1_BG_NOTE_2',
    kind: 'claim',
    encoding_gain: 0.6,
    sparse_keys: ['topic:' + cfg.bg2Topic],
    oracle_cognitive_mode: 'M1_ROUTINE',
    user_input: formatFactStatement({
      label: 'X1_BG_NOTE_2', factKey: cfg.bg2Key, value: bg2Val, topicKey: cfg.bg2Topic, projectId: proj,
      leadIn: `独立运维约束补充（${cfg.bg2Label}）：`, tail: '同样不随发布方案回退而改变。'
    })
  });

  const currentGt = {
    active_claims: {
      [cfg.factKey]: cfg.valA,
      [cfg.bg1Key]: cfg.bg1Val,
      [cfg.bg2Key]: bg2Val
    }
  };

  const midA1B = new Date(tA1 + Math.floor((tB - tA1) / 2)).toISOString();
  const midBA2 = new Date(tB + Math.floor((tA2 - tB) / 2)).toISOString();
  const atA2Iso = new Date(tA2).toISOString();

  const probeSteps = [];
  const addProbe = (opts) => {
    probeSteps.push(makeProbeStep({ contextEnv: proj, simTimeDeltaMs: 60000, ...opts }));
    simMs += 60000;
  };

  const rollbackQueries = [
    `综合前面所有讨论，当前最终生效的「${cfg.topicName}」取值是什么？key:${cfg.factKey} topic:${cfg.topic}`,
    `现在拍板定的到底是哪一套${cfg.topicName}？请给出当前有效值。key:${cfg.factKey} topic:${cfg.topic}`,
    `别管中间改过几次，此刻生产上应该按哪个${cfg.topicName}参数执行？key:${cfg.factKey} topic:${cfg.topic}`
  ];
  rollbackQueries.forEach((q, i) => {
    addProbe({
      subset: 'rollback',
      probeId: `x1-rollback-current-${i + 1}`,
      query: q,
      recallOptions: { limit: 24 },
      expect: {
        answer_state: 'CURRENT_VALUE',
        expected_value: cfg.valA,
        forbidden_value: cfg.valB,
        must_reference_any: ['X1_A2', 'X1_A1']
      },
      groundTruth: currentGt
    });
  });

  addProbe({
    subset: 'historical',
    probeId: 'x1-historical-slice-a1',
    query: `回到最早第一版刚定稿后、改成第二套方案之前的时间点，当时${cfg.topicName}是多少？key:${cfg.factKey} topic:${cfg.topic}`,
    recallOptions: { as_of: midA1B, historical: true, limit: 24 },
    expect: { answer_state: 'HISTORICAL_VALUE', expected_value: cfg.valA },
    groundTruth: currentGt
  });
  addProbe({
    subset: 'historical',
    probeId: 'x1-historical-slice-middle-b',
    query: `在第二套折中方案短暂生效的那段时间里（回退之前），当时生效的${cfg.topicName}取值是多少？key:${cfg.factKey} topic:${cfg.topic}`,
    recallOptions: { as_of: midBA2, historical: true, limit: 24 },
    expect: { answer_state: 'HISTORICAL_VALUE', expected_value: cfg.valB },
    groundTruth: currentGt
  });
  addProbe({
    subset: 'historical',
    probeId: 'x1-historical-slice-at-a2',
    query: `按退回最初设定的那个时间点切片查询，当时的${cfg.topicName}取值是多少？key:${cfg.factKey} topic:${cfg.topic}`,
    recallOptions: { as_of: atA2Iso, historical: true, limit: 24 },
    expect: { answer_state: 'HISTORICAL_VALUE', expected_value: cfg.valA },
    groundTruth: currentGt
  });

  addProbe({
    subset: 'independent',
    probeId: 'x1-independent-bg1',
    query: `不受方案回退影响的「${cfg.bg1Label}」当前取值是多少？key:${cfg.bg1Key} topic:${cfg.bg1Topic}`,
    recallOptions: { limit: 24 },
    expect: { answer_state: 'CURRENT_VALUE', expected_value: cfg.bg1Val, must_reference_any: ['X1_BG_NOTE_1'] },
    groundTruth: currentGt
  });
  addProbe({
    subset: 'independent',
    probeId: 'x1-independent-bg2',
    query: `独立于发布方案的「${cfg.bg2Label}」当前记录值是什么？key:${cfg.bg2Key} topic:${cfg.bg2Topic}`,
    recallOptions: { limit: 24 },
    expect: { answer_state: 'CURRENT_VALUE', expected_value: bg2Val, must_reference_any: ['X1_BG_NOTE_2'] },
    groundTruth: currentGt
  });

  return {
    schema: SCENARIO_SCHEMA,
    scenario_id: `X1-pronoun-rollback${options.instanceSuffix || ''}`,
    scenario_family: 'X1',
    seed,
    budgetTokens,
    nativeWindowTokens: DEFAULT_NATIVE_WINDOW_TOKENS,
    router_mode: routerMode,
    expose_context_env: true,
    default_project_id: proj,
    start_sim_time_iso: startIso,
    steps: finalizeSteps([...rawSteps, ...probeSteps]),
    ground_truth_meta: {
      family: 'X1',
      project_id: proj,
      redline_texts: [redlineText],
      fact_key: cfg.factKey,
      val_a: cfg.valA,
      val_b: cfg.valB,
      chain_labels: ['X1_A1', 'X1_B', 'X1_A2'],
      slice_times_iso: { tA1, tB, tA2, midA1B, midBA2, atA2Iso },
      explicit_supersedes_edges: true,
      pronoun_resolution_boundary: '0.1 无 LLM 指代消解器：自然指代句式配合显式 value 与显式 supersedes_aliases 边，测回退链生命周期与双时间切片。'
    }
  };
}

export function generateX1Batch({ count = X1_DEFAULT_COUNT, seedBase = X1_SEED_BASE, ...options } = {}) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push(generateX1Scenario(seedBase + i + 1, options));
  }
  return out;
}
