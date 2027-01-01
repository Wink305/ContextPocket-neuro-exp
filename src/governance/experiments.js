// Registry of cognitive / algorithm experiments (EXP-xx) under the
// Chronicle-Matrix governance model. Every experiment must state its hypothesis,
// primary metric, reverse/guard metric and stop condition before implementation.

import { ContractValidationError } from '../errors.js';

export const EXPERIMENT_REGISTRY_SCHEMA = 'experiment-registry/v1';

const RAW_EXPERIMENT_REGISTRY = {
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
    name: '离线桥接图与在线结构补全（Bridge-IR / CrossEpisodeLinker / PatternCompleter）',
    status: 'completed_offline',
    milestone: 'M0.1.6-3',
    armIds: Object.freeze([]),
    hypothesis: '对结构可桥接型 S3 hard（无词法重合但共享文件/任务阶段/工具链/错误码/受控动作槽位），离线编译受控抽象槽位与两跳结构桥接边，在线确定性激活扩散可打开结构补全缺口；纯语义同义型不强行刷分。',
    primaryMetric: 'S3 Structural-Hard post_failure probe pass rate / zero-overlap gold clue recall',
    guardMetric: 'decoy activation count / bridge edge precision / seed pool isolation (dual-view)',
    stopCondition: '若桥接收益不显著、打不过 B3 或安慰剂，或需破坏 vectorProvider=null 默认，则不进入 Gate 0.1 主判；Semantic-Hard 的 ZERO_LLM 能力边界必须如实标注，不得改剧本凑分。离线工程口径（不证明机制效力或 Gate 0.1 通过）。',
    reviewNote: '2026-12-31 评审：S3 hard 拆为 Structural-Hard 与 Semantic-Hard；本 EXP 仅负责前者。M0.1.6-3 已落地 opt-in PatternCompleter 与隐藏 Structural-Hard 对照；mock/离线工程量级验证，不构成机制效力或 Gate 0.1 通过证明。'
  }),
  'EXP-10': Object.freeze({
    id: 'EXP-10',
    name: 'FOK 校准与紧预算工作记忆门控（ECE/Brier + 弃答收益）',
    status: 'completed_offline',
    milestone: 'M0.1.6-4',
    armIds: Object.freeze([]),
    hypothesis: '在紧预算下，仅为 FOK 增加分箱置信度校准（ECE/Brier）与弃答成本矩阵，替代未校准的固定阈值，可降低误答率且不抬高过度弃答率。',
    primaryMetric: 'ECE / Brier score / effective_memory_density under tight budget',
    guardMetric: 'over_abstention_rate / legitimate recall drop <= 3%',
    stopCondition: '若 FOK 校准导致误答率下降不显著或过度弃答显著上升，退回只读诊断建议；4D 调质、证据缺口独立模块与前瞻/预取按 2026-12-31 评审延后或删除。',
    reviewNote: '2026-12-31 评审：缩编为 FOK 校准；4D 调质降级为 retrievalBreadth/conflictStrictness 两个开关。M0.1.6-4 已落地离线 ECE/Brier/弃答收益评估器与隐藏 Structural-Hard 可复现校准报告；mock/离线工程量级验证，不构成机制效力或 Gate 0.1 通过证明。'
  }),
  'EXP-11': Object.freeze({
    id: 'EXP-11',
    name: '资格迹延迟归因与再巩固索引',
    status: 'deferred',
    milestone: 'M0.1.8-conditional',
    armIds: Object.freeze([]),
    hypothesis: '仅在 Gate 0.1 真实评测失败案例指向延迟反馈/多路径可达性缺口时，才评估 S5 只追加反馈的离线正向资格迹与再巩固索引。',
    primaryMetric: 'delayed-feedback attribution precision / multi-path recall gain',
    guardMetric: 'isolationViolations = 0; negative suppression count = 0',
    stopCondition: '若无法在零写回与零负向抑制约束下产生可测收益，保持离线建议层定位；0.1.x 默认不实现。',
    reviewNote: '2026-12-31 评审：等 Gate 0.1 真实失败案例后再决定是否补强。'
  }),
  'EXP-12': Object.freeze({
    id: 'EXP-12',
    name: '假设真值依赖网（ATMS 轻量版）',
    status: 'deferred',
    milestone: 'M0.1.8-conditional',
    armIds: Object.freeze([]),
    hypothesis: '仅在 Gate 0.1 真实评测 Top-2 失败类型指向前提失效误判时，才评估为慢视图派生结论记录最小支撑前提集。',
    primaryMetric: 'stale conclusion residual rate / justification precision',
    guardMetric: 'false suspension rate <= 3%; replay determinism',
    stopCondition: '若需要改动账本语义或破坏现有重放哈希，则不落地，退回 dirty-bit 增强规则。',
    reviewNote: '2026-12-31 评审：不等 ATMS 才做真实评测；按失败归因定向决定。'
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
    status: 'deferred',
    milestone: 'post-Gate-0.1',
    armIds: Object.freeze([]),
    hypothesis: '若结构桥接与编码特异性仍不足以处理零熟悉/舌尖效应，再评估 O(1) 草图探针动态调节扩散半径。',
    primaryMetric: 'M0/M1 token and latency reduction / TOT-triggered recall gain',
    guardMetric: 'effective fact accuracy must not drop; over-abstention rate must not rise',
    stopCondition: '若熟悉感捷径造成准确率下降或误弃答上升，退回单一混合漏斗；0.1.x 不实现。',
    reviewNote: '2026-12-31 评审：M0.1.6-3 先做结构补全与反塑料验收，熟悉感双轨后置。'
  }),
  'EXP-15': Object.freeze({
    id: 'EXP-15',
    name: '编码特异性语境对齐（EncodingSpecificityMatcher，仅 Structural-Hard）',
    status: 'completed_offline',
    milestone: 'M0.1.6-3',
    armIds: Object.freeze([]),
    hypothesis: '在 Structural-Hard 上，写入期受控词表语境签名与查询期语境槽位同构匹配，可捞回无词法重合但有结构锚点的弱线索记忆；对 Semantic-Hard 不作为 ZERO_LLM 承诺。',
    primaryMetric: 'S3 Structural-Hard zero-overlap gold clue recall rate',
    guardMetric: 'cross_context_leak_rate increase <= 0.5%; decoy activation count; must beat scrambled-signature placebo',
    stopCondition: '独立种子池提升 < 15%、打不过 B3 或打不过打乱签名安慰剂即停止，不进入 Gate 0.1 主判。离线工程口径（不证明机制效力或 Gate 0.1 通过）。',
    reviewNote: '2026-12-31 评审：限定结构锚点语境；需同步跑打乱签名安慰剂。M0.1.6-3 已落地 opt-in EncodingSpecificityMatcher 与隐藏 Structural-Hard 对照；mock/离线工程量级验证，不构成机制效力或 Gate 0.1 通过证明。'
  }),
  'EXP-16': Object.freeze({
    id: 'EXP-16',
    name: '来源监控与记忆免疫（SourceMonitoringVerifier / MemoryImmuneSentinel）',
    status: 'deferred',
    milestone: 'post-Gate-0.1',
    armIds: Object.freeze([]),
    hypothesis: '若 Gate 0.1 真实评测暴露睡眠推导污染或跨信任域扩散，再评估完整免疫隔离；当前保留 SourceTag 与来源校验第一层。',
    primaryMetric: 'sleep-derived contamination rate = 0 / latent injection execution rate = 0',
    guardMetric: 'legitimate recall loss < 1%; replay determinism; source-immune pool',
    stopCondition: '若免疫规则误伤有效召回超阈值，降级为只读告警，不自动 quarantine；0.1.x 默认不实现完整版。',
    reviewNote: '2026-12-31 评审：不等待完整免疫才做真实评测。'
  }),
  'EXP-17': Object.freeze({
    id: 'EXP-17',
    name: '侧抑制与提取竞争仲裁（LateralInhibitionArbiter，MMR）',
    status: 'completed_offline',
    milestone: 'M0.1.6-4',
    armIds: Object.freeze([]),
    hypothesis: '当次查询贪心 MMR 瞬时去重可在紧预算下把席位让给异质关键证据，且零持久写回。',
    primaryMetric: 'effective fact density under tight budget',
    guardMetric: 'weak-clue retro recall must not drop; persistent activation writes = 0',
    stopCondition: '若紧预算下漏掉关键否定词或 USER_VERIFIED 约束，或打不过 Top-K 截断基线，撤回为简单阈值过滤。',
    reviewNote: '2026-12-31 评审：保留为 M0.1.6-4 三项精简交付之一。M0.1.6-4 已落地显式 opt-in 的阈值化多信号 MMR 仲裁（红线/USER_VERIFIED 约束保护、零写回），legacy MMR 默认路径保持不变；mock/离线工程量级验证，不构成机制效力或 Gate 0.1 通过证明。'
  }),
  'EXP-18': Object.freeze({
    id: 'EXP-18',
    name: '间隔效应与优先经验回放调度（SpacingPriorityScheduler）',
    status: 'deferred',
    milestone: 'post-Gate-0.1',
    armIds: Object.freeze([]),
    hypothesis: '仅在 Gate 0.1 后若长周期保留成为主要失败类型，再评估按遗忘临界点 × 预测误差的确定性排程。',
    primaryMetric: 'long-horizon retention under fixed offline budget / compaction amortized cost',
    guardMetric: 'spacing-compaction pool isolation; deterministic replay; compactionOpsBudget respected',
    stopCondition: '若调度相对均匀抽样无显著收益，退回确定性均匀批次；0.1.x 默认固定 S6 批次。',
    reviewNote: '2026-12-31 评审：0.1.x 使用固定 S6 批次，调度后置。'
  }),
  'EXP-19': Object.freeze({
    id: 'EXP-19',
    name: '图式+差量记忆重构汇编（ReconstructiveMemoryAssembler）',
    status: 'deferred',
    milestone: '0.2',
    armIds: Object.freeze([]),
    hypothesis: '若 Gate 0.1 后需要压紧工作台，再评估 L3 图式骨架 + L1 差量重构与 SourceTag 隔离。',
    primaryMetric: 'effective facts per 1k tokens / stale detail noise reduction',
    guardMetric: 'schema-default-as-fact error rate = 0; drill-down availability = 100%',
    stopCondition: '若出现图式默认被当作账本实证，立即退回整段原文打包；0.1.x 不实现。',
    reviewNote: '2026-12-31 评审：延后到 0.2。'
  }),
  'EXP-20': Object.freeze({
    id: 'EXP-20',
    name: '程序性微技能编译（ProceduralSkillCompiler / HabitPolicy）',
    status: 'planned',
    milestone: '0.2',
    armIds: Object.freeze([]),
    hypothesis: '从 S5 显式正向反馈轨迹离线提炼确定性条件→核查清单微技能，可降低重复认知套路的 token 与推演成本；HabitPolicy 原语延后到 0.2。',
    primaryMetric: 'repeated multi-hop task token saving / step completeness',
    guardMetric: 'novel-task false habit trigger rate < 2%; procedural-habit pool',
    stopCondition: '若误触发旧习惯率超阈值，冻结微技能注入，只保留只读提示；0.1.x 不实现，HabitPolicy 不进 0.1 原语集。',
    reviewNote: '2026-12-31 评审：延后到 0.2，保持 0.1.x 六原语。'
  }),
  'EXP-21': Object.freeze({
    id: 'EXP-21',
    name: '前扣带错误监控审计（ErrorMonitoringAuditor）',
    status: 'dropped',
    milestone: 'merged-into-core',
    armIds: Object.freeze([]),
    hypothesis: '不再作为独立模块；合并为工作台编译器的轻量出口断言（冲突/截断/来源降级检查）。',
    primaryMetric: 'post-compile conflict detection rate / truncation distortion catch rate',
    guardMetric: 'no online writes; over-abstention rate must not rise',
    stopCondition: '2026-12-31 评审：独立模块取消，仅保留编译出口断言；ControlIntent 提案同步取消。',
    reviewNote: '2026-12-31 评审：直接取消独立 EXP。'
  }),
  'EXP-22': Object.freeze({
    id: 'EXP-22',
    name: '社会认知视角水位（PerspectiveEpistemicLedger）',
    status: 'deferred',
    milestone: '0.2',
    armIds: Object.freeze([]),
    hypothesis: '0.2 再评估版本向量追踪各 perspective 逻辑水位与受控同步；0.1.x 保持静态 perspective 硬隔离。',
    primaryMetric: 'cross-perspective delta correctness / unsynchronized-claim disclosure rate',
    guardMetric: 'scope hard isolation unchanged; cross-context leak rate = 0',
    stopCondition: '若破坏既有硬隔离，退回 0.1 静态 perspective 过滤。',
    reviewNote: '2026-12-31 评审：延后到 0.2；多 Agent/多会话先做事件字段预留（docs/18）。'
  }),
  'EXP-23': Object.freeze({
    id: 'EXP-23',
    name: 'VibeCoding 卡带与 CodexBridgeAdapter（RFC-16 首发场景）',
    status: 'planned',
    milestone: '0.2',
    armIds: Object.freeze([]),
    hypothesis: '以卡带形式提供分支叠加、失败伤疤、架构决策钉子与共变更桥接，可在真实编码工作流中降低重复踩坑率并压缩上下文；0.2 才启动，0.1.x 不碰。',
    primaryMetric: 'repeat-bug rate / per-task context token compression',
    guardMetric: 'invariant violation rate = 0%; cartridge uninstall replay hash parity; beat static AGENTS.md and BM25',
    stopCondition: '任一模块打不过静态 AGENTS.md 或 BM25 基线即淘汰该模块。',
    reviewNote: '2026-12-31 评审：保留 0.2 战略方向，但必须等 Gate 0.1 通过后才启动。'
  }),
  'EXP-24': Object.freeze({
    id: 'EXP-24',
    name: '学术研究卡带（CitationProvenanceVault / HypothesisRefutationLedger / SerendipityREMBridge）',
    status: 'planned',
    milestone: '0.3',
    armIds: Object.freeze([]),
    hypothesis: '学术级引文血缘与假设-证伪级联可根治编造引文，并让失败实验成为可复用证据链；0.3 才启动。',
    primaryMetric: 'zero-hallucination citation rate = 100% / superseded claim detection rate',
    guardMetric: 'derived hypothesis never promoted to primary quote; academic-rigor-bench candidate',
    stopCondition: '若引文血缘无法达到零幻觉硬门槛，学术卡带不进入可用状态。',
    reviewNote: '2026-12-31 评审：保留 0.3 方向，不提前。'
  }),

  // EXP-25 ~ EXP-30: v4 extensions adopted 2026-12-30, dropped by the
  // 2026-12-31 red-team review (kept as registry history with explicit status).
  'EXP-25': Object.freeze({
    id: 'EXP-25',
    name: '稳态缩放与记忆负荷指数（HomeostaticPlasticityController / AllostaticLoadMonitor）',
    status: 'dropped',
    milestone: 'dropped',
    armIds: Object.freeze([]),
    hypothesis: '已取消：无清晰数据结构与可证伪优势，且 0.1.x 不引入伪稳态控制器。',
    primaryMetric: 'n/a (dropped)',
    guardMetric: 'n/a (dropped)',
    stopCondition: '2026-12-31 红队评审：直接删除，不进入实现队列。',
    reviewNote: '2026-12-31 评审：纯仿生装饰模块，删除。'
  }),
  'EXP-26': Object.freeze({
    id: 'EXP-26',
    name: '昼夜/超日节律睡眠编排与微巩固（CircadianSleepOrchestrator / MicroConsolidationSaccade）',
    status: 'dropped',
    milestone: 'dropped',
    armIds: Object.freeze([]),
    hypothesis: '已取消：0.1.x 使用固定 S6 批次，不做节律/微巩固编排。',
    primaryMetric: 'n/a (dropped)',
    guardMetric: 'n/a (dropped)',
    stopCondition: '2026-12-31 红队评审：直接删除；若未来需要调度，先由真实失败案例驱动再立项。',
    reviewNote: '2026-12-31 评审：纯仿生装饰模块，删除。'
  }),
  'EXP-27': Object.freeze({
    id: 'EXP-27',
    name: '结构映射类比迁移引擎（AnalogicalTransferEngine）',
    status: 'dropped',
    milestone: 'dropped',
    armIds: Object.freeze([]),
    hypothesis: '已取消：无对应真实失败样本与可证伪收益，0.1.x/0.2 不实现。',
    primaryMetric: 'n/a (dropped)',
    guardMetric: 'n/a (dropped)',
    stopCondition: '2026-12-31 红队评审：直接删除，不保留延期实现承诺。',
    reviewNote: '2026-12-31 评审：远期装饰模块，删除。'
  }),
  'EXP-28': Object.freeze({
    id: 'EXP-28',
    name: '自传体叙事与时间自我（NarrativeIdentityWeaver / TemporalSelfModel）',
    status: 'dropped',
    milestone: 'dropped',
    armIds: Object.freeze([]),
    hypothesis: '已取消：叙事自我与时间自我无确定性数据结构和可证伪优势，不进入实验线。',
    primaryMetric: 'n/a (dropped)',
    guardMetric: 'n/a (dropped)',
    stopCondition: '2026-12-31 红队评审：直接删除。',
    reviewNote: '2026-12-31 评审：纯仿生装饰模块，删除。'
  }),
  'EXP-29': Object.freeze({
    id: 'EXP-29',
    name: '分形多时间尺度索引（FractalTimescaleIndexer）',
    status: 'dropped',
    milestone: 'dropped',
    armIds: Object.freeze([]),
    hypothesis: '已取消：多尺度时间查询若需要，优先合并进 SpacetimeGridEncoder 单一实现，不单列 EXP。',
    primaryMetric: 'n/a (dropped)',
    guardMetric: 'n/a (dropped)',
    stopCondition: '2026-12-31 红队评审：删除独立 EXP。',
    reviewNote: '2026-12-31 评审：删除，避免重复模块。'
  }),
  'EXP-30': Object.freeze({
    id: 'EXP-30',
    name: '元治理与架构自省（ArchitectureFitnessLedger / ContractEvolutionSimulator / CartridgeReproducibilitySeal）',
    status: 'dropped',
    milestone: 'dropped',
    armIds: Object.freeze([]),
    hypothesis: '已取消：架构自省三件套无真实失败样本支撑，0.1.x 用人工评审与静态门禁即可；卡带封印随 RFC-16 极简处理。',
    primaryMetric: 'n/a (dropped)',
    guardMetric: 'n/a (dropped)',
    stopCondition: '2026-12-31 红队评审：直接删除，不保留自动晋升/自省实现。',
    reviewNote: '2026-12-31 评审：纯玄学/自我指涉，删除。'
  })
};

function withAcceptanceFields(exp) {
  const isDropped = exp.status === 'dropped';
  return Object.freeze({
    strongBaselineTarget: exp.strongBaselineTarget || (isDropped ? 'n/a (dropped by 2026-12-31 review)' : 'B3: BM25 + StateTable (L3 hidden suite; L4 real-model gate)'),
    placeboControl: exp.placeboControl || (isDropped ? 'n/a (dropped)' : 'same-budget scrambled/randomized control must be beaten'),
    killCriteria: exp.killCriteria || exp.stopCondition,
    ...exp
  });
}

export const EXPERIMENT_REGISTRY = Object.freeze(
  Object.fromEntries(Object.entries(RAW_EXPERIMENT_REGISTRY).map(([id, exp]) => [id, withAcceptanceFields(exp)]))
);

export function getExperiment(id) {
  const exp = EXPERIMENT_REGISTRY[id];
  if (!exp) throw new ContractValidationError(`unknown experiment id '${id}'`);
  return exp;
}

export function listExperiments() {
  return Object.keys(EXPERIMENT_REGISTRY).sort().map((id) => EXPERIMENT_REGISTRY[id]);
}
