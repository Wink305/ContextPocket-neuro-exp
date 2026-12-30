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
    name: 'LSM 四层温冷物化、S6 最小睡眠闭环与 SourceTag 血缘',
    status: 'completed_offline',
    milestone: 'M0.1.6-1',
    armIds: Object.freeze([]),
    hypothesis: '在固定账本上把派生层物化为 L1 情景块、L2 压缩桥接与 L3 语义真值格（L0 纯内存），并以 S6 离线睡眠循环和内容寻址快照头 (L, D, K, sleep_epoch) 原子切换，可在不破坏硬卸载与重放的前提下支撑后续桥接与巩固机制。',
    primaryMetric: 'layer replay hash equality / snapshot atomic switch and invalidation detection / dual-view diagnostic invariants',
    guardMetric: 'hard-uninstall derived and layer hash equality; offlineLabelBudget/compactionOpsBudget respected; SourceTag only downgrade',
    stopCondition: '若各层无法在不改账本语义的前提下保证重放哈希一致或硬卸载不等价，则冻结 L2/L3 并退回 L1 只读快照层；mock 结果不构成机制效力或 Gate 0.1 通过证明。'
  }),
  'EXP-08': Object.freeze({
    id: 'EXP-08',
    name: '预测误差门控、情景边界切分与模式分离',
    status: 'completed_offline',
    milestone: 'M0.1.6-2',
    armIds: Object.freeze([]),
    hypothesis: '写入侧以预测误差调节 encoding_gain、以事件边界切分情景块、以区分性上下文签名抑制跨语境串味，可提升有效记忆密度与 S2 串味指标。',
    primaryMetric: 'S2 cross_subdomain_leak_rate / effective_memory_density_per_1k_tokens',
    guardMetric: 'critical fact omission <= 5% (gate never blocks ledger write); S3 recall parity',
    stopCondition: '若门控导致关键事实漏记超过 5%，永久限定门控只影响排序/激活权重，不得阻断落盘。离线工程口径（不证明机制效力或 Gate 0.1 通过）。'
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
  }),

  // EXP-13 ~ EXP-24: architecture v3 (LSM four-layer, dual-track recall,
  // subsystem federation) and ecosystem cartridges, adopted 2026-12-30.
  'EXP-13': Object.freeze({
    id: 'EXP-13',
    name: '时空网格编码与习惯化/敏感化门控（SpacetimeGridEncoder / HabituationSensitizationFilter）',
    status: 'completed_offline',
    milestone: 'M0.1.6-2',
    armIds: Object.freeze([]),
    hypothesis: '为情景块赋予确定性多尺度逻辑时空坐标，并对高频重复信息做编码折叠、对红线域做敏感度放大，可提升跨情景邻近补召与信噪比。',
    primaryMetric: 'S3 spatiotemporal neighbor recall / effective_memory_density_per_1k_tokens',
    guardMetric: 'critical fact omission <= 5%; ledger write never blocked; zero-fingerprint ratio',
    stopCondition: '若折叠导致关键事实漏记超阈值，习惯化只保留计数指针，不再折叠索引。离线工程口径（不证明机制效力或 Gate 0.1 通过）。'
  }),
  'EXP-14': Object.freeze({
    id: 'EXP-14',
    name: '熟悉感/回忆双轨召回（FamiliaritySketchProbe）',
    status: 'planned',
    milestone: 'M0.1.6-3',
    armIds: Object.freeze([]),
    hypothesis: 'S3 入口以 O(1) 草图探针区分熟悉捷径、舌尖效应与零熟悉，可动态调节扩散半径并抑制零熟悉场景的强行拼凑。',
    primaryMetric: 'M0/M1 token and latency reduction / TOT-triggered recall gain',
    guardMetric: 'effective fact accuracy must not drop; over-abstention rate must not rise',
    stopCondition: '若熟悉感捷径造成准确率下降或误弃答上升，退回单一混合漏斗。'
  }),
  'EXP-15': Object.freeze({
    id: 'EXP-15',
    name: '编码特异性语境对齐（EncodingSpecificityMatcher）',
    status: 'planned',
    milestone: 'M0.1.6-3',
    armIds: Object.freeze([]),
    hypothesis: '写入期区分性语境签名与查询期语境槽位同构匹配，可在零词法重合时捞回弱线索记忆，与离线桥接图形成双轮。',
    primaryMetric: 'S3 hard zero-overlap gold clue recall rate',
    guardMetric: 'cross_context_leak_rate increase <= 0.5%; decoy activation count',
    stopCondition: '独立种子池提升 < 15% 或串味突破阈值即停止，不进入 Gate 0.1 主判。'
  }),
  'EXP-16': Object.freeze({
    id: 'EXP-16',
    name: '来源监控与记忆免疫（SourceMonitoringVerifier / MemoryImmuneSentinel）',
    status: 'planned',
    milestone: 'M0.1.7-1',
    armIds: Object.freeze([]),
    hypothesis: 'SourceTag 血缘不可逆降级 + 派生期免疫隔离，可阻断睡眠推导反客为主与潜伏期注入跨信任域扩散。',
    primaryMetric: 'sleep-derived contamination rate = 0 / latent injection execution rate = 0',
    guardMetric: 'legitimate recall loss < 1%; replay determinism; source-immune pool',
    stopCondition: '若免疫规则误伤有效召回超阈值，降级为只读告警，不自动 quarantine。'
  }),
  'EXP-17': Object.freeze({
    id: 'EXP-17',
    name: '侧抑制与提取竞争仲裁（LateralInhibitionArbiter）',
    status: 'planned',
    milestone: 'M0.1.6-4',
    armIds: Object.freeze([]),
    hypothesis: '当次查询瞬时侧抑制（MMR/冗余递减）可在低预算下把席位让给异质关键证据，且零持久写回。',
    primaryMetric: 'effective fact density under tight budget',
    guardMetric: 'weak-clue retro recall must not drop; persistent activation writes = 0',
    stopCondition: '若弱线索捞回率下降或出现任何持久负向写回，撤回为简单阈值过滤。'
  }),
  'EXP-18': Object.freeze({
    id: 'EXP-18',
    name: '间隔效应与优先经验回放调度（SpacingPriorityScheduler）',
    status: 'planned',
    milestone: 'M0.1.7-2',
    armIds: Object.freeze([]),
    hypothesis: '按遗忘临界点 × 预测误差 × DA 资格迹确定性排程睡眠批次，可在有限离线预算内优先巩固高价值低频记忆。',
    primaryMetric: 'long-horizon retention under fixed offline budget / compaction amortized cost',
    guardMetric: 'spacing-compaction pool isolation; deterministic replay; compactionOpsBudget respected',
    stopCondition: '若调度相对均匀抽样无显著收益，退回确定性均匀批次。'
  }),
  'EXP-19': Object.freeze({
    id: 'EXP-19',
    name: '图式+差量记忆重构汇编（ReconstructiveMemoryAssembler）',
    status: 'planned',
    milestone: 'M0.1.7-3',
    armIds: Object.freeze([]),
    hypothesis: '以 L3 图式搭骨架、L1 情景差量填特例，可在同预算下提升有效事实密度，同时以 SourceTag 区分图式默认与账本实证。',
    primaryMetric: 'effective facts per 1k tokens / stale detail noise reduction',
    guardMetric: 'schema-default-as-fact error rate = 0; drill-down availability = 100%',
    stopCondition: '若出现图式默认被当作账本实证，立即退回整段原文打包。'
  }),
  'EXP-20': Object.freeze({
    id: 'EXP-20',
    name: '程序性微技能编译（ProceduralSkillCompiler / HabitPolicy）',
    status: 'planned',
    milestone: '0.2',
    armIds: Object.freeze([]),
    hypothesis: '从 S5 显式正向反馈轨迹离线提炼确定性条件→核查清单微技能，可降低重复认知套路的 token 与推演成本。',
    primaryMetric: 'repeated multi-hop task token saving / step completeness',
    guardMetric: 'novel-task false habit trigger rate < 2%; procedural-habit pool',
    stopCondition: '若误触发旧习惯率超阈值，冻结微技能注入，只保留只读提示。'
  }),
  'EXP-21': Object.freeze({
    id: 'EXP-21',
    name: '前扣带错误监控审计（ErrorMonitoringAuditor）',
    status: 'planned',
    milestone: 'M0.1.6-4',
    armIds: Object.freeze([]),
    hypothesis: 'S4 出口只读一致性体检可捕获隐性断言张力、压缩截断失真与来源降级风险，并经 ControlIntent 请求提升谨慎度。',
    primaryMetric: 'post-compile conflict detection rate / truncation distortion catch rate',
    guardMetric: 'no online writes; over-abstention rate must not rise',
    stopCondition: '若审计退化为保守弃答，保持只读诊断，不得直接改调质状态。'
  }),
  'EXP-22': Object.freeze({
    id: 'EXP-22',
    name: '社会认知视角水位（PerspectiveEpistemicLedger）',
    status: 'planned',
    milestone: '0.2',
    armIds: Object.freeze([]),
    hypothesis: '以版本向量追踪各 perspective 的逻辑水位，可支持视角差集与受控同步，而非非黑即白硬隔离。',
    primaryMetric: 'cross-perspective delta correctness / unsynchronized-claim disclosure rate',
    guardMetric: 'scope hard isolation unchanged; cross-context leak rate = 0',
    stopCondition: '若破坏既有硬隔离，退回 0.1 静态 perspective 过滤。'
  }),
  'EXP-23': Object.freeze({
    id: 'EXP-23',
    name: 'VibeCoding 卡带与 CodexBridgeAdapter（RFC-16 首发场景）',
    status: 'planned',
    milestone: '0.2',
    armIds: Object.freeze([]),
    hypothesis: '以卡带形式提供分支叠加、失败伤疤、架构决策钉子与共变更桥接，可在真实编码工作流中降低重复踩坑率并压缩上下文。',
    primaryMetric: 'repeat-bug rate / per-task context token compression',
    guardMetric: 'invariant violation rate = 0%; cartridge uninstall replay hash parity',
    stopCondition: '任一模块打不过静态 AGENTS.md 或 BM25 基线即淘汰该模块。'
  }),
  'EXP-24': Object.freeze({
    id: 'EXP-24',
    name: '学术研究卡带（CitationProvenanceVault / HypothesisRefutationLedger / SerendipityREMBridge）',
    status: 'planned',
    milestone: '0.3',
    armIds: Object.freeze([]),
    hypothesis: '学术级引文血缘与假设-证伪级联可根治编造引文，并让失败实验成为可复用证据链。',
    primaryMetric: 'zero-hallucination citation rate = 100% / superseded claim detection rate',
    guardMetric: 'derived hypothesis never promoted to primary quote; academic-rigor-bench candidate',
    stopCondition: '若引文血缘无法达到零幻觉硬门槛，学术卡带不进入可用状态。'
  }),

  // EXP-25 ~ EXP-30: v4 in-house extensions adopted 2026-12-30
  // (homeostasis/rhythm, analogy/autobiographical self, meta-governance).
  'EXP-25': Object.freeze({
    id: 'EXP-25',
    name: '稳态缩放与记忆负荷指数（HomeostaticPlasticityController / AllostaticLoadMonitor）',
    status: 'planned',
    milestone: '0.2',
    armIds: Object.freeze([]),
    hypothesis: '对派生层激活分布、桥接密度与 L2/L3 体积设目标区间并只调 S6 配额，可防止长周期巩固膨胀失控。',
    primaryMetric: 'L2/L3 growth boundedness / long-run recall SNR stability',
    guardMetric: 'controller reads structural metrics only (no scenario labels); no online writes',
    stopCondition: '若稳态控制对靶场分布过拟合或引起召回退化，退回固定配额。'
  }),
  'EXP-26': Object.freeze({
    id: 'EXP-26',
    name: '昼夜/超日节律睡眠编排与微巩固（CircadianSleepOrchestrator / MicroConsolidationSaccade）',
    status: 'planned',
    milestone: '0.2',
    armIds: Object.freeze([]),
    hypothesis: '按写入压力、错误率与负荷指数决定何时进入 NREM/REM/微巩固，可在同等离线成本下提升巩固收益。',
    primaryMetric: 'consolidation gain per offline budget unit / long-session L1 backlog',
    guardMetric: 'deterministic logical-clock scheduling; replay hash parity',
    stopCondition: '若节律调度不优于固定批次，退回固定 S6 批次。'
  }),
  'EXP-27': Object.freeze({
    id: 'EXP-27',
    name: '结构映射类比迁移引擎（AnalogicalTransferEngine）',
    status: 'planned',
    milestone: '0.3',
    armIds: Object.freeze([]),
    hypothesis: '在受控抽象槽位上做关系结构对齐而非词面相似，可产出带双向证据的可检验跨域类比假设。',
    primaryMetric: 'analogy precision under human/structured verification',
    guardMetric: 'analogy cards stay read-only DiagnosticNote; SourceTag = ANALOGY ceiling',
    stopCondition: '若类比假设不可证伪或污染事实层，撤销引擎，仅保留 REM 弱连接。'
  }),
  'EXP-28': Object.freeze({
    id: 'EXP-28',
    name: '自传体叙事与时间自我（NarrativeIdentityWeaver / TemporalSelfModel）',
    status: 'planned',
    milestone: '0.3',
    armIds: Object.freeze([]),
    hypothesis: '把长周期事件编织成带 SourceTag 的项目/用户自传叙事线，可回答架构演化与偏好漂移类问题。',
    primaryMetric: 'evolution-question answerability / abandoned-decision recall',
    guardMetric: 'every narrative sentence carries SourceTag; unsupported attribution stays hypothesis',
    stopCondition: '若叙事出现无助记支撑的自我美化归因，降级为纯时间线索引。'
  }),
  'EXP-29': Object.freeze({
    id: 'EXP-29',
    name: '分形多时间尺度索引（FractalTimescaleIndexer）',
    status: 'planned',
    milestone: '0.2',
    armIds: Object.freeze([]),
    hypothesis: '多分辨率时间金字塔可支持跨尺度查询（上周同期/上一里程碑期间），弥补单一逻辑时钟窗口。',
    primaryMetric: 'cross-scale temporal query recall',
    guardMetric: 'index derived-only and replayable; no extra online latency budget breach',
    stopCondition: '若多尺度索引收益不显著，合并进 SpacetimeGridEncoder 单一实现。'
  }),
  'EXP-30': Object.freeze({
    id: 'EXP-30',
    name: '元治理与架构自省（ArchitectureFitnessLedger / ContractEvolutionSimulator / CartridgeReproducibilitySeal）',
    status: 'planned',
    milestone: '0.2',
    armIds: Object.freeze([]),
    hypothesis: '模块帕累托账本、RFC 升级 Shadow 预演与卡带可复现封印，可让架构演化本身可审计、可回滚。',
    primaryMetric: 'module fitness traceability / RFC impact-report completeness / seal verification rate',
    guardMetric: 'no automatic promotion; shadow universes physically isolated from trunk',
    stopCondition: '若自省机制引入隐式自动晋升或污染主干，退回人工评审与静态门禁。'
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
