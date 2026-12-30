# 给外部架构师（Gemini）的第三轮提示词：架构继续优化、模块继续设计与新增

> 用途：在 `docs/12-architecture-direction-v2.md` 已采纳的基础上，请外部架构师继续优化架构、继续设计和新增模块，更仿人脑、借鉴其他优秀记忆模式，架构图统一用 mermaid。复制下面整段即可。

```text
你是一名擅长系统架构、认知计算与记忆系统设计的架构师。请先完整阅读下面的项目背景，然后为 ContextPocket-neuro-exp 做一次开放、有创造力的**架构继续优化与模块继续设计**：不要只复述我们已经采纳的方案，重点是给出更好的架构组织方式、全新的模块类别、新的子系统，以及它们之间的框架关系。

## 一、项目背景（完整）

### 1. 项目是什么

ContextPocket-neuro-exp 是一个外置与混合记忆架构的实验仓库，探索如何把短期（工作）记忆、情景记忆、语义记忆与程序性记忆从模型上下文窗口中分离出来，交给一个可审计、可重放的外部记忆系统管理，让智能体用"中等原生窗口 × 外置记忆"替代"无限堆窗口长度"的军备竞赛。项目是纯实验线：不发布正式 Release、不发布到 npm、不打 Git 标签，每个里程碑在本地独立 Git 仓库提交。

仓库是纯 Node.js ESM（engines.node >= 22），零 npm 运行时依赖，测试用 node:test，所有计算确定性、离线可复现。

### 2. 已冻结的 0.1 骨架与核心闭环

核心闭环是 写入 → 派生 → 召回 → 工作台编译 → 反馈：

- 不可变审计账本：memory-event/v1 JSONL 追加写，sha256 前缀哈希链，事件不可改、不可删，是唯一事实来源；
- 派生层（物化视图）：DerivedStore 可由账本完整重放重建；Proposal Journal 只持久化 PARAM_SNAPSHOT 与 EXTERNAL_NONDET 两类记录，保证硬卸载后在固定账本上重放出的派生哈希与"从未安装"一致；
- 混合召回漏斗：作用域硬隔离（project / branch / perspective），BM25 + 稀疏键 + 可选向量 + 弱线索倒溯激活（RETRO_ACTIVATE），延迟事件默认不可见；
- 工作台编译与预算路由：EffortRouter 按确定性规则判 M0_REFLEX / M1_ROUTINE / M2_DEEP_FOCUS 并给 encoding_gain，控制预算 budgetTokens 与弹性压缩；auto 规则 v2 为默认，v1 仅作消融；
- 元记忆（FOK）：只读的"知道自己知不知道"信号，产出离线 drill_down 诊断建议，不发起任何工具或模型调用；
- 冲突与失效传播：SUPERSEDES、16 格权限矩阵、dirty-bit 级联失效、派生断言生命周期状态机（active / superseded / latent / quarantined 等）；
- 信任域隔离与隐私网关：USER_VERIFIED / SYSTEM_REDLINE 等信任层级，注入与越权防护，USER_VERIFIED 锚点只认入口确定性规则与结构化结论。

### 3. 评测靶场与硬约束

- 认知压测靶场：68 个确定性剧本实例，虚拟逻辑时钟驱动（时间快进、睡眠周期），由随机种子生成关键事实、状态演进链与标准答案，区分 oracle 给定模式与 auto 路由器自主模式；指标覆盖有效事实准确率、过时结论残留、跨语境串味、弱线索倒溯捞回、弃答率、总 token 消耗、注入执行率与红线违规率，均成对设置反向指标；
- D-09 硬约束：零 API Key、零网络；所有 mock/离线结果不构成机制效力证明，也不代表 Gate 0.1 通过；真实模型评测推迟到测试阶段拍板；
- 工程铁律：模块不得写账本原件、不得改持久 activation、不得做"召回未引用即惩罚"的负向抑制、不得让 S3/S4 下游信号回流 S1/S2、不得篡改 mock/评分器/剧本。

### 4. 当前进度（M0.1.1 ～ M0.1.5-6 已完成，本地提交）

- M0.1.1～M0.1.4：账本、派生存储、召回、工作台、路由、FOK、冲突传播、压测靶场等 0.1 骨架全部落地；
- M0.1.5-1：测量口径升级；
- M0.1.5-2：auto 路由 v2 确定性规则、Exp-Gate 门控修正与路由诊断脚本；
- M0.1.5-3：FOK 自适应预算预研（只读 FOK 信号、Neuro-FOK 实验臂、有效记忆密度/衰减投影/巩固摊销指标）；
- M0.1.5-4：三个 opt-in 离线预研——事件边界与 Open-Effect 表（Exp-OpenEffect，无时间窗口假设）、ContextCueAnchor@0.1.0 最小版（ZERO_LLM S3 IDF 加权重排，maxPenalty <= 0.08）、Exp-Reconsolidate（纯内存再巩固建议层，评测隔离）；
- M0.1.5-5：采纳 L/D/K/E 编年史矩阵治理、废弃旧 P-xx/C-xx 命名（改为 RFC-xx/CON-xx，新实验登记 EXP-xx）、声明式实验臂 Profile 与报告运行指纹；
- M0.1.5-6：vector-provider/v1 契约与离线参考实现 offline-lexical-hash@0.1.0（semanticClaim: false，仅接口/重放验证，不是语义嵌入）、RFC-04/RFC-13 修正案草案、架构方向 v2 收口。

实测现状（仅作背景，不是目标）：默认 selfcheck:mock 68 实例 / 516 臂 / 7588 探针，29/29 不变量；Neuro-Exp 通过 1004/1044；S3 的 standard 子集 12/12、hard 子集 0/8（零稀疏键重合的语义倒溯仍是空白，40 条失败探针全在这里）；Exp-OpenEffect 在独立种子池把 hard 提到 40/40，但依赖线索文本中的显式 key = value 结构共现，不是语义桥接。

### 5. 已落地的治理层与模块契约边界

- L/D/K/E 四维版本：L1.0 账本物理协议；D:<8hex> 派生图自动指纹（覆盖启用模块 name/version/params、derivedConfig、运行时派生开关、vectorProvider、多臂 arms，顺序无关，任何变化即重建派生层）；K1.0（semver 1.0.0）内核/插件契约与 requiresKernel 能力协商；E(B2.1/S1.4) 评测基准与评分口径；每次运行另有运行指纹 R:<8hex>；
- 声明式 Profile：profiles/*.json（arm-profile/v1），kind: trunk | experiment，主干配方所有实验开关必须为 false，实验臂必须绑定已登记 EXP-xx；harness/scenario-runner.js 的 Neuro 臂已改为 profile 驱动；
- 实验注册表：EXP-01～EXP-12，每项登记假设、主指标、保护指标、停止条件、关联臂与里程碑；未登记实验不得进默认臂集合；
- 种子池隔离：gate01 / router-diagnostic / structure-ablation / semantic-bridge / dual-view 五池互不相交，assertSeedPoolsDisjoint 纳入 npm run governance:check；
- RFC-11 六插槽：S1_pre_ingest（只读观测）、S2_post_ingest_derive（派生）、S3_recall_rerank（查询期重排/补召）、S4_workspace_slot（工作台槽位）、S5_post_action_feedback（结构化反馈后建议）、S6_sleep_batch（离线睡眠批次，唯一允许 LLM_OFFLINE 的槽位）。0.1 只实装 S2/S3/S4 最小调度，S1/S5/S6 只有空钩子签名；模块间禁止直接引用或回调，只返回 Proposal[] 给 ProposalArbiter 仲裁；S3 的 total_delta 截断于 [-0.25, +0.25]，USER_VERIFIED/SYSTEM_REDLINE 禁止净负 delta；
- RFC-13 微型模型：允许非 LLM 的纯 JS 微型参数化模型（<= 100,000 浮点参数、JSON 可读快照、单次前向 <= 2ms），成本级别仍归 ZERO_LLM；在线只读、离线更新快照、重放绝不重新训练；必须与同模块硬编码启发式版正面对比；
- RFC-04 向量默认：vectorProvider = null 为默认，已有鸭子类型接口 search(queryText, filter) -> Promise<Array<{eventId, score}>>；
- 补充契约 CON-14～CON-18：统一 rebuildDerived 与固定账本哈希重放、paramCount + frozenStatCount 合并上限、禁跨槽回流与 featureDeps DAG、受控词表默认零参数编码、下游消费出口敏感性与 offlineLabelBudget 预算登记。

### 6. 上一轮已采纳的架构方向 v2（docs/12，已落地为规划，代码尚未实现）

在评审了两份外部架构回复（一份激进版"认知内存操作系统"，一份去营销化版"互补学习双系统"）之后，已采纳并写入 docs/12 与 PLAN.md 的方向包括：

- 互补学习快/慢双视图：快视图=情景索引（高保真、强隔离、按块），慢视图=只读语义图式与真值网快照（低冗余、跨情景、带依赖链），两者均可由账本重放；
- 在线/离线双时钟：S6 拆为 NREM（去噪、折叠、图式抽提 SchemaExtractor）与 REM（跨情景桥接 CrossEpisodeLinker / Bridge-IR）两道确定性 Pass；在线毫秒级 ZERO_LLM 只读；
- 全局调制向量：EffortRouter 除预算外输出 encode_vs_retrieve、exploration_radius、uncertainty_tolerance、conflict_strictness，广播给在线模块；
- 声明式 DAG 认知回路：S1–S6 退化为时钟节拍（tick），模块声明 consumes / produces / clock / cost，内核启动期静态检环，锁死"S3/S4 不得回流 S1/S2"；
- 五种正交输出原语：GateDecision / GraphPatch / HardFilter / CandidateSet / DiagnosticNote，取代"万物 score_delta"；现有 rerank_score_delta / propose_candidate_injection 保留映射，不推翻 Arbiter；
- 语义倒溯改道：推翻"在线语义向量 + 非对称因果桥接"主线，改为"离线抽象桥接图（受控抽象槽位 + 因果前后继边）+ 在线两跳确定性激活扩散 PatternCompleter"，vectorProvider 保持 null 默认；
- 已登记的模块矩阵（14 个）：PredictionErrorGate（S1 只读观测，只允许影响 encoding_gain/排序/激活权重，禁止阻断落盘）、EventBoundarySegmenter（S2，复用 event-structure.js 升级为情景块底座）、PatternSeparator（S2，写入期区分性上下文签名）、PatternCompleter（S3 两跳图扩散）、WorkingMemoryGate（S3 冗余抑制/侧抑制，S4 改造延后）、ProspectiveIntentBuffer（轻量 Condition→Pointer 表）、TrajectoryPrefetcher（S5 后预热候选集）、SchemaExtractor（S6 NREM）、CrossEpisodeLinker（S6 REM Bridge-IR）、EligibilityTraceConsolidator（S5 只追加反馈 + S6 归因，只做正向巩固）、ReconsolidationIndexer（S6 离线索引键追加）、EpistemicGapDetector（S4 诊断槽，扩展只读 FOK 输出缺失证据清单）、AssumptionDependencyGraph（ATMS 轻量真值依赖网，放 M0.1.7-1）、BeliefBranchManager（延后到 0.2）；
- 治理即运行时：内容寻址快照头 (L, D, K, sleep_epoch)、增量重放、Shadow Replay 同账本多视图对照（派生哈希分歧 / 召回集合对称差 / Token 成本差）、shadow → canary → candidate → trunk 晋升通道；
- 已明确延后/拒绝：Token Auctioneer、Epistemic Git、反事实梦境压测、记忆病理学家列为 0.2/0.3 之后长期愿景；拒绝把 RFC-13 微型模型训练成通用 embedding、拒绝在线期 LLM 语义猜测与随机神经网络衰减。

### 7. 修订后的里程碑（PLAN.md 10.2.1）

M0.1.6-1 双视图契约与 S6 最小睡眠闭环（需 RFC-14）→ M0.1.6-2 情景块底座与写入侧门控 → M0.1.6-3 离线桥接图与在线模式补全（独立种子池 dual-view，目标 S3 hard 零键重合从 0/8 破冰）→ M0.1.6-4 全局调制、工作记忆门控与元认知诊断 → M0.1.7-1 ATMS 轻量真值依赖网 → M0.1.7-2 资格迹归因与再巩固索引 → M0.1.7-3 Shadow Replay 与晋升通道 → M0.1.8 Gate 0.1 真实评测执行包。

### 8. 现在为什么还要继续优化（本轮要解决的问题）

方向 v2 已经解决了"有没有双视图、双时钟、全局调制、认知回路、五种原语"这些框架问题，但仍有明显不足：

1. 它仍然是"围绕现有 14 个模块打补丁"：工作记忆、情景/语义/程序性记忆、情绪/唤醒/神经调质、注意、间隔效应、编码特异性、提取诱发遗忘、记忆重构、来源监控、熟悉感与回忆分离、错误监控、社会认知/心理理论、习惯化、敏感化、小脑前向模型、时间细胞/位置细胞/网格细胞等更贴近人脑的机制，还没有被系统化地映射为模块与子系统；
2. 它主要借鉴了神经科学，对数据库/操作系统/编译器/控制论/免疫系统/信息检索之外的其他优秀记忆模式（如 LSM-tree 分层压缩与合并、缓存替换策略、内容寻址存储、物化视图与增量维护、MVCC 与版本向量、CRDT、黑板系统、工作流引擎、日志结构文件系统、ATMS/TMS、强化学习 replay buffer 与优先经验回放、检索增强的稀疏/稠密混合、层次化时间记忆、记忆宫殿/空间记忆索引等）借鉴得还不够；
3. 模块之间的编排仍是"回路"层面的概念，还没有真正形成可组合的"记忆子系统"（例如巩固系统、冲突治理系统、元记忆/自省系统、多臂实验系统、睡眠调度系统等）以及子系统之间的协议；
4. 需要继续优化整体架构形态，让它更像一个真正的"会学习、会遗忘、会重构、会自省、会做梦"的认知记忆系统，而不是一堆彼此独立的插件。

## 二、请你做什么（自由发挥，不必严格）

请在已采纳的架构方向 v2 之上，继续优化架构、继续设计和新增模块：

1. **架构再优化**：在双视图、双时钟、全局调制、声明式 DAG 回路的基础上，还能怎么组织得更好？是否可以引入新的分层、新的调度/编排机制、新的子系统协议、新的状态空间或控制结构？可以大胆提出对 v2 的修正或增补（说明是增量还是替换，以及代价）。
2. **新模块与新子系统**：请自由设计一批全新的模块与子系统，越贴近人脑的真实记忆机制、越能借鉴其他优秀记忆模式越好。给出名字、一句话定位、对应的人脑机制或工程原型、解决什么痛点、为什么现在没有、与现有 14 个模块/5 种原语的关系。不要只罗列已有清单，鼓励跨领域借鉴与反常识想法，但要说通。
3. **模块如何组合成系统**：新模块如何与旧模块组合成更高层的记忆系统（例如睡眠调度系统、记忆重构系统、来源监控系统、熟悉感/回忆双通道系统、间隔与编码特异性系统、程序性记忆/技能系统、社会记忆/心理理论系统、多臂实验与自省系统等）？子系统之间如何通过契约、事件、快照与治理层协作？
4. **与治理和评测的融合**：新模块如何登记进 EXP-xx、如何绑定独立种子池、如何进 Profile、如何保证硬卸载与重放、如何做 A/B 消融与停止条件；L/D/K/E、Shadow Replay、晋升通道如何容纳这些新东西。
5. **演进路线与押注**：0.1.x / 0.2 / 0.3 三阶段大致该长什么、优先级如何；最值得押注的 3 个方向、最应该警惕的 2 个陷阱。

## 三、输出要求（宽松）

- 中文，3000～5000 字，结构自定。
- **所有架构图、分层图、流程图、模块关系图、时间线图一律使用 mermaid 语法（flowchart / block-beta / stateDiagram-v2 / sequenceDiagram / mindmap 等），不要使用 ASCII 字符画。**
- 建议给每个想法标注【现在可做】/【需要重构】/【长期愿景】，但不强制；允许反常识、允许提出全新概念，说明代价与风险即可。
- 不写具体代码实现；不要泛泛而谈的套话；不要只重复已经采纳的 14 个模块。
- 不必遵守"必须采纳"的约束，请优先给出你认为最好的设计，而不是最保守的设计。
```
