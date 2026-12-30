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
    name: '向量提供器契约与离线参考实现',
    status: 'completed_offline',
    milestone: 'M0.1.5-6',
    armIds: Object.freeze([]),
    hypothesis: 'vector-provider/v1 描述符与离线确定性参考实现可验证接口、重放确定性与 D 指纹接线，同时保持 vectorProvider=null 默认与 D-09 网络门控。',
    primaryMetric: 'contract conformance / deterministic replay / D-fingerprint sensitivity',
    guardMetric: 'semanticClaim must be false; network guard rejects undeclared network providers',
    stopCondition: '参考实现不得被当作语义向量收益证据；真实语义向量按 D-09 推迟到测试阶段。'
  }),
  'EXP-07': Object.freeze({
    id: 'EXP-07',
    name: '快慢双视图与 S6 最小睡眠巩固闭环',
    status: 'planned',
    milestone: 'M0.1.6-1',
    armIds: Object.freeze([]),
    hypothesis: '在固定账本上把派生层拆为快视图（情景索引）与只读慢视图（语义图式/真值网），并以 S6 离线快照原子切换，可在不破坏硬卸载与重放的前提下支撑后续桥接与巩固机制。',
    primaryMetric: 'slow-view snapshot replay equality / incremental replay hit rate',
    guardMetric: 'hard-uninstall derived hash equality; fast-view latency regression <= 5%',
    stopCondition: '若双视图无法在不改账本语义的前提下保证重放哈希一致，则退回单视图加只读快照层。'
  }),
  'EXP-08': Object.freeze({
    id: 'EXP-08',
    name: '预测误差门控、情景边界切分与模式分离',
    status: 'planned',
    milestone: 'M0.1.6-2',
    armIds: Object.freeze([]),
    hypothesis: '写入侧以预测误差调节 encoding_gain、以事件边界切分情景块、以区分性上下文签名抑制跨语境串味，可提升有效记忆密度与 S2 串味指标。',
    primaryMetric: 'S2 cross_subdomain_leak_rate / effective_memory_density_per_1k_tokens',
    guardMetric: 'critical fact omission <= 5% (gate never blocks ledger write); S3 recall parity',
    stopCondition: '若门控导致关键事实漏记超过 5%，永久限定门控只影响排序/激活权重，不得阻断落盘。'
  }),
  'EXP-09': Object.freeze({
    id: 'EXP-09',
    name: '离线桥接图与在线模式补全（Bridge-IR / CrossEpisodeLinker / PatternCompleter）',
    status: 'planned',
    milestone: 'M0.1.6-3',
    armIds: Object.freeze([]),
    hypothesis: '离线把情景块编译成受控抽象槽位与因果前后继桥接边，在线用两跳确定性激活扩散补全零词法重合线索，可在不引入在线语义猜测的前提下打开 S3 hard 零键重合缺口。',
    primaryMetric: 'S3 hard post_failure probe pass rate / zero-overlap gold clue recall',
    guardMetric: 'decoy activation count / bridge edge precision / seed pool isolation (dual-view)',
    stopCondition: '若桥接收益不显著或需破坏 vectorProvider=null 默认，则不进入 Gate 0.1 主判。'
  }),
  'EXP-10': Object.freeze({
    id: 'EXP-10',
    name: '全局调制、工作记忆门控、证据缺口检测与预取',
    status: 'planned',
    milestone: 'M0.1.6-4',
    armIds: Object.freeze([]),
    hypothesis: 'EffortRouter 输出全局调制向量统一调节在线模块；工作记忆门控以冗余抑制替代静态截断；证据缺口检测与前瞻悬挂表可降低幻觉与漏召回。',
    primaryMetric: 'gap detection accuracy / effective_memory_density / probe pass rate',
    guardMetric: 'over_abstention_rate / legitimate recall drop <= 3%',
    stopCondition: '若缺口检测退化为保守弃答（过度弃答显著上升），退回只读诊断建议，不进入工作台强约束。'
  }),
  'EXP-11': Object.freeze({
    id: 'EXP-11',
    name: '资格迹延迟归因与再巩固索引',
    status: 'planned',
    milestone: 'M0.1.7-2',
    armIds: Object.freeze([]),
    hypothesis: 'S5 只追加只读反馈事件，S6 在离线重放中做正向资格迹归因与再巩固索引键追加，可在不写回生产状态的前提下提升有效记忆的多路径可达性。',
    primaryMetric: 'delayed-feedback attribution precision / multi-path recall gain',
    guardMetric: 'isolationViolations = 0; negative suppression count = 0',
    stopCondition: '若无法在零写回与零负向抑制约束下产生可测收益，保持离线建议层定位。'
  }),
  'EXP-12': Object.freeze({
    id: 'EXP-12',
    name: '假设真值依赖网（ATMS 轻量版）',
    status: 'planned',
    milestone: 'M0.1.7-1',
    armIds: Object.freeze([]),
    hypothesis: '为慢视图派生结论记录最小支撑前提集，可在前提失效时精准挂起失去唯一支撑的衍生结论，替代粗暴的 dirty-bit 级联失效。',
    primaryMetric: 'stale conclusion residual rate / justification precision',
    guardMetric: 'false suspension rate <= 3%; replay determinism',
    stopCondition: '若需要改动账本语义或破坏现有重放哈希，则不落地，退回 dirty-bit 增强规则。'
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
