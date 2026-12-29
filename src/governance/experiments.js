// Registry of cognitive / algorithm experiments (EXP-xx) under the
// Chronicle-Matrix governance model. Every experiment must state its hypothesis,
// primary metric, reverse/guard metric and stop condition before implementation.

import { ContractValidationError } from '../errors.js';

export const EXPERIMENT_REGISTRY_SCHEMA = 'experiment-registry/v1';

export const EXPERIMENT_REGISTRY = Object.freeze({
  'EXP-01': Object.freeze({
    id: 'EXP-01',
    name: '去上帝视角路由补齐',
    status: 'completed',
    milestone: 'M0.1.5-2',
    armIds: Object.freeze(['Neuro-Exp', 'Exp-Gate']),
    hypothesis: 'auto 路由器在无 oracle 标签下接近 oracle 路由质量，Exp-Gate 反证入口丢弃弱线索会损伤倒溯。',
    primaryMetric: 'route_accuracy / high_cost_non_macro_into_m0_rate',
    guardMetric: 'S3 post_failure probe pass rate',
    stopCondition: 'auto 路由高代价误判不高于 oracle 诊断阈值，且 Exp-Gate 显著劣于 Neuro-Exp。'
  }),
  'EXP-02': Object.freeze({
    id: 'EXP-02',
    name: 'FOK 自适应预算',
    status: 'completed',
    milestone: 'M0.1.5-3',
    armIds: Object.freeze(['Neuro-FOK']),
    hypothesis: '只读 FOK 信号按档位调整证据槽上限，在固定预算内降低 prompt token 且不损失 mock 通过率。',
    primaryMetric: 'total_prompt_tokens / effective_memory_density_per_1k_tokens',
    guardMetric: 'probe pass rate parity',
    stopCondition: '真实 LLM 评测中通过率不下降且 token 下降；mock 仅作工程验证。'
  }),
  'EXP-03': Object.freeze({
    id: 'EXP-03',
    name: '事件边界与 Open-Effect 表',
    status: 'completed_offline',
    milestone: 'M0.1.5-4',
    armIds: Object.freeze(['Exp-OpenEffect']),
    hypothesis: '不假设时间邻近，仅靠事件结构与未闭合副作用共现可提升 S3 hard 金线索召回。',
    primaryMetric: 'S3 hard post_failure probe pass rate',
    guardMetric: 'decoy promotion count / timeWindowApplied must stay false',
    stopCondition: '若 S3 hard 仍为 0，则如实记录结构边界不足以解决语义无重合；不得为分数改剧本。'
  }),
  'EXP-04': Object.freeze({
    id: 'EXP-04',
    name: 'ContextCueAnchor 最小版',
    status: 'completed_offline',
    milestone: 'M0.1.5-4',
    armIds: Object.freeze(['Exp-CueAnchor']),
    hypothesis: 'IDF 加权情境指纹可温和抑制跨子域串味且不伤 USER_VERIFIED/红线。',
    primaryMetric: 'S2 cross_subdomain_leak_rate',
    guardMetric: 'S5/S7 legitimate recall drop <= 3%; zero_fingerprint_ratio <= 0.60',
    stopCondition: '受保护候选占比过高导致可作用面过小时，暂停扩展并记录分布限制。'
  }),
  'EXP-05': Object.freeze({
    id: 'EXP-05',
    name: 'Exp-Reconsolidate 离线预研',
    status: 'completed_offline',
    milestone: 'M0.1.5-4',
    armIds: Object.freeze(['Exp-Reconsolidate']),
    hypothesis: '可重放反馈信号可驱动 mark_needs_reval 建议，同时严格隔离评测信号不写回生产状态。',
    primaryMetric: 'suggestion precision / causal_filter_rejection_count',
    guardMetric: 'isolationViolations = 0; grades identical to Neuro-Exp',
    stopCondition: '若无法在不写回 DerivedStore/Journal/账本的前提下产生召回收益，保持离线建议层定位。'
  }),
  'EXP-06': Object.freeze({
    id: 'EXP-06',
    name: '语义向量与非对称因果桥接',
    status: 'planned',
    milestone: 'M0.1.5-6',
    armIds: Object.freeze([]),
    hypothesis: '离线语义桥接或版本化静态向量可跨越 S3 hard 零词法重合，但须先完成 RFC-04/RFC-13 修正案。',
    primaryMetric: 'S3 hard recall / post_failure probe pass rate',
    guardMetric: 'zero_fingerprint_ratio / 误激活率 / seed 隔离',
    stopCondition: '若桥接收益不显著或需破坏 vectorProvider=null 默认，则不进入 Gate 0.1 主判。'
  })
});

export function getExperiment(id) {
  const exp = EXPERIMENT_REGISTRY[id];
  if (!exp) throw new ContractValidationError(`unknown experiment id '${id}'`);
  return exp;
}

export function listExperiments() {
  return Object.keys(EXPERIMENT_REGISTRY).sort().map((id) => EXPERIMENT_REGISTRY[id]);
}
