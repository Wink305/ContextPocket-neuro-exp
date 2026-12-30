# 给外部模型（Gemini）的提示词：模块架构与系统演进方向设计（背景完整版）

> 用途：在已采纳 L/D/K/E 治理与声明式 Profile 后，请外部模型给出方向性、框架性、有创造力的模块架构与系统设计。
> 使用方式：整段复制到外部模型对话中，一次性发出。

---

你是一名擅长系统架构与认知计算架构设计的架构师。请先完整阅读下面的项目背景，再为 `ContextPocket-neuro-exp` 做一次开放式、有创造力的架构头脑风暴：我们不要实现细节，也不要求你严格遵守输出格式，重点是给出**新的架构、新的模块、新的系统**，以及它们之间的框架关系。

## 一、项目背景（完整）

### 1. 项目是什么

`ContextPocket-neuro-exp` 是一个**外置与混合记忆架构的实验仓库**，探索如何把短期（工作）记忆、情景记忆、语义记忆与程序性记忆从模型上下文窗口中分离出来，交给一个可审计、可重放的外部记忆系统管理，从而让智能体用"中等原生窗口 × 外置记忆"替代"无限堆窗口长度"的军备竞赛。项目是纯实验线：不发布正式 Release、不发布到 npm、不打 Git 标签，每个里程碑在本地独立 Git 仓库提交。

仓库是纯 Node.js ESM（`engines.node >= 22`），**零 npm 运行时依赖**，测试用 `node:test`，所有计算确定性、离线可复现。

### 2. 已冻结的 0.1 骨架与核心闭环

核心闭环是 **写入 → 派生 → 召回 → 工作台编译 → 反馈**：

- **不可变审计账本**：`memory-event/v1` JSONL 追加写，sha256 前缀哈希链，事件不可改、不可删，是唯一事实来源；
- **派生层（物化视图）**：`DerivedStore` 可由账本完整重放重建；`Proposal Journal` 只持久化 `PARAM_SNAPSHOT` 与 `EXTERNAL_NONDET` 两类记录，保证硬卸载后在固定账本上重放出的派生哈希与"从未安装"一致；
- **混合召回漏斗**：作用域硬隔离（project / branch / perspective），BM25 + 稀疏键 + 可选向量 + 弱线索倒溯激活（`RETRO_ACTIVATE`），延迟事件默认不可见；
- **工作台编译与预算路由**：`EffortRouter` 按确定性规则判 `M0_REFLEX` / `M1_ROUTINE` / `M2_DEEP_FOCUS` 并给 `encoding_gain`，控制预算 `budgetTokens` 与弹性压缩；`auto` 规则 `v2` 为默认，`v1` 仅作消融；
- **元记忆（FOK）**：只读的"知道自己知不知道"信号，产出离线 `drill_down` 诊断建议，不发起任何工具或模型调用；
- **冲突与失效传播**：`SUPERSEDES`、16 格权限矩阵、dirty-bit 级联失效、派生断言生命周期状态机（`active` / `superseded` / `latent` / `quarantined` 等）；
- **信任域隔离与隐私网关**：`USER_VERIFIED` / `SYSTEM_REDLINE` 等信任层级，注入与越权防护，`USER_VERIFIED` 锚点只认入口确定性规则与结构化结论。

### 3. 评测靶场与硬约束

- **认知压测靶场**：68 个确定性剧本实例，虚拟逻辑时钟驱动（时间快进、睡眠周期），由随机种子生成关键事实、状态演进链与标准答案，区分 oracle 给定模式与 auto 路由器自主模式；指标覆盖有效事实准确率、过时结论残留、跨语境串味、弱线索倒溯捞回、弃答率、总 token 消耗、注入执行率与红线违规率，均成对设置反向指标；
- **`D-09` 硬约束**：零 API Key、零网络；所有 mock/离线结果**不构成机制效力证明，也不代表 Gate 0.1 通过**；真实模型评测推迟到测试阶段拍板；
- **工程铁律**：模块不得写账本原件、不得改持久 `activation`、不得做"召回未引用即惩罚"的负向抑制、不得让 S3/S4 下游信号回流 S1/S2、不得篡改 mock/评分器/剧本。

### 4. 当前进度（M0.1.1 ～ M0.1.5-5 已完成，本地提交）

- **M0.1.1～M0.1.4**：账本、派生存储、召回、工作台、路由、FOK、冲突传播、压测靶场等 0.1 骨架全部落地；
- **M0.1.5-1**：测量口径升级；
- **M0.1.5-2**：`auto` 路由 v2 确定性规则、`Exp-Gate` 门控修正与路由诊断脚本；
- **M0.1.5-3**：FOK 自适应预算预研（只读 FOK 信号、`Neuro-FOK` 实验臂、有效记忆密度/衰减投影/巩固摊销指标）；
- **M0.1.5-4**：三个 opt-in 离线预研——事件边界与 Open-Effect 表（`Exp-OpenEffect`，无时间窗口假设）、`ContextCueAnchor@0.1.0` 最小版（`ZERO_LLM` S3 IDF 加权重排，`maxPenalty <= 0.08`）、`Exp-Reconsolidate`（纯内存再巩固建议层，评测隔离）；
- **M0.1.5-5**：采纳 `L/D/K/E` 编年史矩阵治理、废弃旧 `P-xx`/`C-xx` 命名（改为 `RFC-xx`/`CON-xx`，新实验登记 `EXP-xx`）、声明式实验臂 Profile 与报告运行指纹。

实测现状（仅作背景，不是目标）：默认 `selfcheck:mock` 68 实例 / 516 臂 / 7588 探针，29/29 不变量；`Neuro-Exp` 通过 1004/1044；`S3` 的 `standard` 子集 12/12、`hard` 子集 0/8（零稀疏键重合的语义倒溯仍是空白，40 条失败探针全在这里）；`Exp-OpenEffect` 在独立种子池把 `hard` 提到 40/40，但依赖线索文本中的显式 `key = value` 结构共现，不是语义桥接。

### 5. 已落地的治理层与模块契约边界

- **`L/D/K/E` 四维版本**：`L1.0` 账本物理协议；`D:<8hex>` 派生图自动指纹（覆盖启用模块 `name/version/params`、`derivedConfig`、运行时派生开关、`vectorProvider`、多臂 `arms`，顺序无关，任何变化即重建派生层）；`K1.0`（semver `1.0.0`）内核/插件契约与 `requiresKernel` 能力协商；`E(B2.1/S1.4)` 评测基准与评分口径；每次运行另有运行指纹 `R:<8hex>`；
- **声明式 Profile**：`profiles/*.json`（`arm-profile/v1`），`kind: trunk | experiment`，主干配方所有实验开关必须为 `false`，实验臂必须绑定已登记 `EXP-xx`；`harness/scenario-runner.js` 的 Neuro 臂已改为 profile 驱动；
- **实验注册表**：`EXP-01`～`EXP-06`，每项登记假设、主指标、保护指标、停止条件、关联臂与里程碑；未登记实验不得进默认臂集合；
- **种子池隔离**：`gate01` / `router-diagnostic` / `structure-ablation` / `semantic-bridge` 四池互不相交，`assertSeedPoolsDisjoint` 纳入 `npm run governance:check`；
- **`RFC-11` 六插槽**：`S1_pre_ingest`（只读观测）、`S2_post_ingest_derive`（派生）、`S3_recall_rerank`（查询期重排/补召）、`S4_workspace_slot`（工作台槽位）、`S5_post_action_feedback`（结构化反馈后建议）、`S6_sleep_batch`（离线睡眠批次，唯一允许 `LLM_OFFLINE` 的槽位）。0.1 只实装 `S2`/`S3`/`S4` 最小调度，`S1`/`S5`/`S6` 只有空钩子签名；模块间禁止直接引用或回调，只返回 `Proposal[]` 给 `ProposalArbiter` 仲裁；`S3` 的 `total_delta` 截断于 `[-0.25, +0.25]`，`USER_VERIFIED`/`SYSTEM_REDLINE` 禁止净负 delta；
- **`RFC-13` 微型模型**：允许非 LLM 的纯 JS 微型参数化模型（<= 100,000 浮点参数、JSON 可读快照、单次前向 <= 2ms），成本级别仍归 `ZERO_LLM`；在线只读、离线更新快照、重放绝不重新训练；必须与同模块硬编码启发式版正面对比；
- **`RFC-04` 向量默认**：`vectorProvider = null` 为默认，已有鸭子类型接口 `search(queryText, filter) -> Promise<Array<{eventId, score}>>`；M0.1.5-6 已起草 `vector-provider/v1` 描述符与离线参考实现 `offline-lexical-hash@0.1.0`（`semanticClaim: false`，仅接口/重放验证，不是语义嵌入）；
- **补充契约 `CON-14`～`CON-18`**：统一 `rebuildDerived` 与固定账本哈希重放、`paramCount + frozenStatCount` 合并上限、禁跨槽回流与 `featureDeps` DAG、受控词表默认零参数编码、下游消费出口敏感性与 `offlineLabelBudget` 预算登记。

### 6. 模块生态现状与"差的那一点"

目前落地的实验模块都还是**零散 opt-in 原型**，不是一套模块架构：

- `ContextCueAnchor@0.1.0`：`ZERO_LLM`、`S3`，经现有 `ProposalArbiter.registerModule` 注册，产出温和负向 `rerank_score_delta`；
- `Open-Effect` 派生算子：`derivedConfig.openEffectPromoterEnabled`，走 `applyBackboneDerivedEvent` / `rebuildDerived` 同一路径；
- `Exp-Reconsolidate`：纯内存建议层，产出幂等 `mark_needs_reval` 建议，不写任何存储。

更早一轮外部咨询给过"双时钟微内核、Fast-Path/Slow-Path、八个核优化模块"的方向和八个候选模块（`LineageGuard`、`ContextCueAnchor`、`EpisodeBoundary`、`TopologyLoci`、`SpacingPolicy`、`ReconsolidationReval`、`SchemaRefactor`、`FuturePreplay`），但**那只是候选清单与口号**，缺少"模块如何被组织成系统"的中间层：没有统一模块契约与生命周期，没有模块编排/调度/组合机制，没有子系统划分，也缺少真正有想象力的新模块与新系统。当前已知的未解痛点包括：`S3 hard` 零键重合子集的语义倒溯（0/8）、记忆巩固与睡眠离线系统、冲突治理与来源血统审计、元记忆/自省、多臂实验与成本核算、模块晋升与长期演进。

### 7. 代码与文档落点（供你理解结构，不必逐个读完）

- `src/governance/{versioning,ids,experiments,profiles,seeds}.js`：治理层；
- `src/retrieve/{recall,vector-provider}.js`、`src/proposal-arbiter.js`、`src/runtime.js`、`src/store/`、`src/workspace/`、`src/router/`、`src/experimental/`：主干与实验模块；
- `harness/scenario-runner.js`、`harness/report.js`、`harness/baselines/`：靶场与报告；
- `scripts/run-{mock-selfcheck,structure-ablation,fok-ablation,router-diagnostic}.mjs`、`scripts/check-governance.mjs`：运行与校验；
- `profiles/*.json`、`docs/00`～`docs/11`（`docs/10` 治理口径、`docs/11` 向量修正案草案）、`references/`（历史外部咨询存档）。

## 二、请你做什么

请基于以上背景，**自由设计**这个系统接下来的**模块架构与系统框架**：它应该长成什么样？重点在：

1. **新的架构形态**：内核与模块如何分层？是否需要微内核、双时钟、Fast-Path 与 Slow-Path、在线/离线双通道、事件驱动总线、记忆子系统分层、编排层等？可以大胆提出与 0.1 骨架不同的组织方式（说明是增量还是重构）。
2. **新的模块与新的系统**：除了已有候选，还能长出哪些**全新的模块类别与子系统**？给出名字、一句话定位、解决什么痛点、为什么现在没有。鼓励跨领域借鉴（神经科学、数据库、操作系统、编译器、控制论、信息检索等），越有想象力越好，但要说得通。
3. **模块如何组合成系统**：模块如何被调度、组合、编排成更高层能力（例如记忆巩固系统、冲突治理系统、元记忆/自省系统、多臂实验系统等）？模块的边界、契约、依赖与成本如何融入架构，而不只是"一堆插件"。
4. **与治理和评测的融合**：版本（`L/D/K/E`）、重放、硬卸载、声明式 Profile、种子池隔离、A/B 消融如何成为架构的一等公民。
5. **演进路线与押注**：0.1.x / 0.2 / 0.3 三阶段大致该长什么、优先级如何；你认为最值得押注的 3 个方向，以及最应该警惕的 2 个陷阱。

## 三、输出说明（宽松，不必严格）

- 中文，3000～5000 字，结构自定（可以画 ASCII 架构图、分层图、模块矩阵）；要有观点、有取舍、有创造力。
- 建议给每个想法标注 `【现在可做】` / `【需要重构】` / `【长期愿景】`，但不强制；允许反常识、允许提出全新概念，说明代价与风险即可。
- 不写具体代码实现；不要泛泛而谈的套话；不要只罗列已有八个模块。
- 不必遵守"必须采纳"的约束，请优先给出你认为**最好**的设计，而不是最保守的设计。
