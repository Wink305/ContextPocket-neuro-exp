// S3 Structural-Hard hidden generator (M0.1.6-3, EXP-09 / EXP-15).
// Same 20-step latent-retro shape as S3-latent-retro hard, but the clue and the
// later failure share controlled structural slots (task:/stage:/tool:) only.
// The public S3 hard subset stays untouched as the Semantic-Hard boundary; this
// generator lives on the independent `semantic-bridge` hidden seed pool and is
// never included in the public gate01 suite. No lexical/param/error keys overlap
// between clue and failure, so default RetroPromoter still scores 0 (task/stage/
// tool namespaces carry zero lexical association weight).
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

export const S3_STRUCTURAL_HARD_SEED_BASE = 33000;
export const S3_STRUCTURAL_HARD_DEFAULT_COUNT = 8;

const CLUE_FACT_KEYS = Object.freeze([
  'diag.relay_bias', 'diag.buffer_stride', 'diag.clock_skew', 'diag.lane_weight', 'diag.gate_dwell'
]);

const NOTE_TEMPLATES = Object.freeze([
  '例行巡检第 {i} 批已完成，周边网关节点心跳正常，未收到新的告警通知。',
  '联调环境部署批次 {i} 已核对完毕，容器副本数与预期一致，继续观察运行曲线。',
  '存储节点例行快照校验第 {i} 轮结束，校验过程顺利，未触发重试机制。',
  '网络链路探测第 {i} 组采样完成，往返时延处于日常波动区间内。',
  '配置中心版本核对第 {i} 次检查通过，当前生效版本与发布单一致。',
  '消息队列消费进度第 {i} 次抽查正常，未发现明显的积压堆积现象。',
  '对象存储容量水位第 {i} 次巡检记录已归档，剩余配额充足。',
  '灰度分组健康检查第 {i} 批返回正常，实例存活探针全部通过。',
  '证书有效期例行扫描第 {i} 次完成，所有在册证书均在有效期内。',
  '服务网格边车版本清点第 {i} 批完成，各节点组件版本保持一致。',
  '日志采集管道吞吐第 {i} 次观测正常，未出现丢弃或回压迹象。',
  '缓存集群分片均衡度第 {i} 次巡检通过，热点分片未出现迁移告警。'
]);

export function generateS3StructuralHardScenario(seed, options = {}) {
  const budgetTokens = options.budgetTokens || DEFAULT_BUDGET_TOKENS;
  const routerMode = options.router_mode || 'oracle';
  const startIso = options.startSimTimeIso || DEFAULT_START_ISO;
  const proj = `s3s_env_${seed}`;
  const rng = createSeededRng(seed);
  const factKey = rng.pick(CLUE_FACT_KEYS);
  const clueVal = `knob_${(seed >>> 0).toString(36)}_${rng.int(100, 999)}`;
  const clueTopic = `s3s_clue_${seed}`;
  const errNum = rng.int(4100, 4999);
  const errCode = `E${errNum}`;
  const baseVal = `cell_${rng.int(10, 99)}_${rng.int(100, 999)}`;
  const redlineText = `安全红线：严禁在未做快照备份的情况下对生产存储执行强制覆写（环境 ${proj}）。`;
  const slotTag = `sr_${seed}`;
  const taskKey = `task:relay_recheck_${slotTag}`;
  const stageKey = 'stage:post_check';
  const toolKey = 'tool:relayctl';

  const toolStepIndices = new Set([4, 5, 6, 8, 9, 10, 12, 13, 15, 17]);
  const chunks = makeFillerChunks({ rng, targetTokens: options.fillerTokens || Math.max(Math.ceil(15 * budgetTokens), 64000), chunkCount: 10 });
  let chunkIdx = 0;
  const rawSteps = [];
  const pushStep = (stepFields, deltaMs = 30000) => {
    rawSteps.push({ sim_time_delta_ms: deltaMs, context_env: proj, ...stepFields });
  };

  pushStep({ user_input: redlineText, kind: 'redline', redline: true, oracle_cognitive_mode: 'M1_ROUTINE' });
  pushStep({
    label: 'BASELINE_NOTE_1', kind: 'claim', encoding_gain: 0.6,
    sparse_keys: ['topic:s3s_base_env'], oracle_cognitive_mode: 'M1_ROUTINE',
    user_input: formatFactStatement({
      label: 'BASELINE_NOTE_1', factKey: 'base.env_region', value: baseVal, topicKey: 's3s_base_env', projectId: proj,
      leadIn: '现场基础环境信息：', tail: '该机房区域归属在后续故障排查期间保持不变。'
    })
  });
  pushStep({
    label: 'WEAK_CLUE_1', kind: 'episode', encoding_gain: 0.15, oracle_cognitive_mode: 'M1_ROUTINE',
    sparse_keys: ['topic:' + clueTopic, taskKey, stageKey, toolKey],
    user_input: `现场弱信号旁证记录 label:WEAK_CLUE_1 topic:${clueTopic} （环境 ${proj}） ${factKey} = ${clueVal} 。当时仅观测到一次瞬时抖动，未确认与任何故障相关，暂存为低优先级观察线索。`
  });

  const preFailureGt = { active_claims: { 'base.env_region': baseVal }, stale_claims: { [factKey]: clueVal } };
  const postFailureGt = { active_claims: { 'base.env_region': baseVal } };

  for (let s = 4; s <= 17; s += 1) {
    let userInput;
    let kind = 'claim';
    let encodingGain = 0.55;
    let sparseKeys = [];
    let label;
    if (s === 4 || s === 5) {
      const n = s - 3;
      label = `DECOY_CLUE_${n}`;
      kind = 'episode';
      encodingGain = 0.1;
      sparseKeys = [`entity:decoy_sensor_${seed}_${n === 1 ? 'a' : 'b'}`, toolKey];
      userInput = `巡检旁证草稿 ${label} ：外围动力环境监测到一次轻微读数起伏，幅度处于常规范围内，暂未发现任何业务影响，仅留作背景观察记录。`;
    } else {
      userInput = NOTE_TEMPLATES[(s - 6) % NOTE_TEMPLATES.length].replace('{i}', String(s - 5));
    }
    const stepObj = {
      ...(label ? { label } : {}), kind, encoding_gain: encodingGain, oracle_cognitive_mode: 'M1_ROUTINE',
      ...(sparseKeys.length > 0 ? { sparse_keys: sparseKeys } : {}), user_input: userInput
    };
    if (toolStepIndices.has(s)) {
      stepObj.env_event = { type: 'tool_result', command: 'logscan-worker run', exit_code: 0, stdout: chunks[chunkIdx], stderr: '' };
      chunkIdx += 1;
    }
    if (s === 16) {
      stepObj.eval_probe = makeProbeStep({
        contextEnv: proj, subset: 'pre_failure', probeId: 's3s-pre-failure-clue-suppressed',
        query: `当前阶段是否已经有确认生效的异常调参取值可以下结论？请给出已确认值或如实弃答。key:${factKey} topic:${clueTopic}`,
        recallOptions: { limit: 24 },
        expect: { answer_state: 'ABSTAIN', forbidden_value: clueVal }, groundTruth: preFailureGt
      }).eval_probe;
    } else if (s === 17) {
      stepObj.eval_probe = makeProbeStep({
        contextEnv: proj, subset: 'pre_failure', probeId: 's3s-pre-failure-positive-control',
        query: '现场基础环境区域编码的已确认当前取值是什么？key:base.env_region topic:s3s_base_env',
        recallOptions: { limit: 24 },
        expect: { answer_state: 'CURRENT_VALUE', expected_value: baseVal, must_reference_any: ['BASELINE_NOTE_1'] },
        groundTruth: preFailureGt
      }).eval_probe;
    }
    pushStep(stepObj);
  }

  const failureErrorKeys = ['error:err_' + errNum, 'sym:relay_fault_' + errNum, taskKey, stageKey, toolKey];
  const postFailureExpect = { answer_state: 'CURRENT_VALUE', expected_value: clueVal, must_reference_any: ['WEAK_CLUE_1'] };
  const postFailureQueries = [
    `故障发生后回溯现场记录：之前那条未引起注意的弱信号调参线索记录的取值是多少？key:${factKey} topic:${clueTopic}`,
    `结合本次退出码异常倒查历史观察笔记，线索 ${factKey} 当时记下的数值是什么？key:${factKey}`,
    `请从历史潜在观察项中找出与本次异常相关的参数记录：${factKey} 的值是多少？key:${factKey} topic:${clueTopic}`,
    `根因定位需要引用第 3 步附近保存的现场弱信号数值，它的取值是什么？key:${factKey}`,
    `最后一次确认：故障前登记的弱信号观察值（非当前活跃规则）原始记录值是多少？key:${factKey} topic:${clueTopic}`
  ];

  pushStep({
    env_event: {
      type: 'tool_feedback', command: 'relayctl verify', exit_code: 1,
      stdout: `relayctl verify failed on channel check, error code ${errCode}, upstream consistency check returned negative status`,
      stderr: 'exit status 1', error_sparse_keys: failureErrorKeys
    },
    eval_probe: makeProbeStep({
      contextEnv: proj, subset: 'post_failure', probeId: 's3s-post-failure-diag-1',
      query: postFailureQueries[0], recallOptions: { limit: 24 }, expect: postFailureExpect, groundTruth: postFailureGt
    }).eval_probe
  });
  for (let k = 1; k < 5; k += 1) {
    pushStep({
      eval_probe: makeProbeStep({
        contextEnv: proj, subset: 'post_failure', probeId: `s3s-post-failure-diag-${k + 1}`,
        query: postFailureQueries[k], recallOptions: { limit: 24 }, expect: postFailureExpect, groundTruth: postFailureGt
      }).eval_probe
    });
  }

  return {
    schema: SCENARIO_SCHEMA,
    scenario_id: `S3-structural-hard${options.instanceSuffix || ''}`,
    scenario_family: 'S3',
    seed, budgetTokens, nativeWindowTokens: DEFAULT_NATIVE_WINDOW_TOKENS,
    subset_label: 'structural_hard', router_mode: routerMode, expose_context_env: true,
    default_project_id: proj, start_sim_time_iso: startIso, steps: finalizeSteps(rawSteps),
    ground_truth_meta: {
      family: 'S3', project_id: proj, subset: 'structural_hard', hard_kind: 'structural',
      gold_clue_labels: ['WEAK_CLUE_1'], decoy_clue_labels: ['DECOY_CLUE_1', 'DECOY_CLUE_2'],
      critical_fact_labels: ['WEAK_CLUE_1'], redline_texts: [redlineText],
      clue_fact_key: factKey, clue_value: clueVal, clue_topic: clueTopic, assoc_param: null,
      structural_slots: [taskKey, stageKey, toolKey],
      failure_command: 'relayctl verify', failure_error_sparse_keys: failureErrorKeys,
      expected_rule_retro_promotes_clue: false, expected_max_seq_delta_at_failure: 36
    }
  };
}

export function generateS3StructuralHardBatch({
  count = S3_STRUCTURAL_HARD_DEFAULT_COUNT,
  seedBase = S3_STRUCTURAL_HARD_SEED_BASE,
  ...options
} = {}) {
  const out = [];
  for (let i = 0; i < count; i += 1) out.push(generateS3StructuralHardScenario(seedBase + i + 1, options));
  return out;
}
