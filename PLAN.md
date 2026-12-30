# ContextPocket-neuro-exp 总体规划（PLAN）

> 版本：2026-12-30 重构版（架构 v3 + 场景卡带生态 + v4 扩展主线）。
>
> **本文件是唯一的当前总规划**。此前按里程碑不断追加修订节的旧版 `PLAN.md` 已整体存档为
> `references/2026-12-30-plan-legacy.md`，不再继续修改。
>
> - 代码注释与早期文档中的 `PLAN x.y`（如 `PLAN 4.2` / `PLAN 6.3` / `PLAN 10.2` / `PLAN 11.3.4`）均指向该存档的对应章节；本文件第 8 节保留这些已拍板契约的现行有效摘要。
> - 架构采纳过程与逐条评审见 `docs/12-architecture-direction-v2.md`（v2，已被继任）与 `docs/13-architecture-v3-ecosystem-v4-expansion.md`（v3/v4，当前架构依据）。治理规则见 `docs/10-chronicle-matrix-governance.md`。
> - 已拍板硬约束优先于任何新想法；与本文件冲突时，硬约束（`D-09`、工程铁律、Kill Criteria、已拍板 RFC/CON）优先，路线顺序以本文件为准。
> - 文档与代码注释统一 UTF-8（无 BOM）、LF 换行；公式用纯文本表达。

---

## 1. 项目定位与不可逆硬约束

### 1.1 定位

外置与混合记忆架构实验仓库：把短期（工作）记忆、情景记忆、语义记忆与程序性记忆从模型上下文窗口中分离，交给**可审计、可重放、可硬卸载**的外部记忆系统，用"中等原生窗口 × 外置记忆"替代无限堆窗口。纯实验线：不发布正式 Release、不发布 npm、不打 Git 标签；每个里程碑在内层独立 Git 仓库本地提交。

技术形态：纯 Node.js ESM（`engines.node >= 22`）、零 npm 运行时依赖、`node:test` 测试、全部计算确定性与离线可复现。

### 1.2 硬约束（任何阶段不得突破）

- **D-09**：零 API Key、零网络；mock/离线结果不构成机制效力证明，也不代表 Gate 0.1 通过；真实模型评测推迟到测试阶段拍板 `baseURL`/`model`/`apiKeyEnv`。
- **账本铁律**：`memory-event/v1` JSONL 追加写、sha256 前缀哈希链，事件不可改不可删，是唯一事实来源；模块不得写账本原件。
- **重放铁律**：派生层可由账本完整重放；硬卸载（`rebuildDerived({ excludeDerivedBy })`）后在固定账本上重放的派生哈希必须与"从未安装"一致；Proposal Journal 只持久化 `PARAM_SNAPSHOT` 与 `EXTERNAL_NONDET`。
- **无负向惩罚**：不做"召回未引用即惩罚"的持久负向抑制；侧抑制只允许当次查询瞬时、零写回；再巩固与资格迹只做正向巩固。
- **无跨槽回流**：`S3/S4` 下游信号不得回流 `S1/S2`；模块间禁止直接互调，只经类型化原语与仲裁器协作。
- **门控不阻断落盘**：预测误差/习惯化等写入门控只影响 `encoding_gain`/排序/激活权重，永不阻断账本落盘。
- **血缘只降不升**：`SourceTag` 偏序 `USER_VERIFIED/DIRECT_LEDGER > NREM_ABSTRACT > REM_BRIDGE > ANALOGY`；睡眠推导与类比永远不得提权为直接事实，图式默认不得当作账本实证。
- **评测诚实**：不得篡改 mock/评分器/剧本；默认主干零变化，新能力全部 opt-in 并绑定独立 EXP 与种子池；不得为刷分写剧本特化捷径。

## 2. 现状与已交付事实（截至 M0.1.6-1）

### 2.1 已实现（0.1 骨架，本地提交）

- **账本与派生**：虚拟单调时钟、`memory-event/v1` 校验器、Append-only JSONL 与前缀哈希链、Proposal Journal、`PrivacyGate`、`TrustTier` 16 格权限矩阵；`DerivedStore` 重放、稀疏索引、作用域内 BM25、`SUPERSEDES` 与 `derived_from` 脏标记多跳传播、统一 `rebuildDerived`。
- **召回漏斗**：`project/branch/perspective` 三重硬过滤 → 稀疏键 → BM25 → 生命周期折叠 → 时间窗与锚点哈希漂移检查 → 基础分排序；`recallHybrid` 预留只读 `vectorProvider`（默认 `null`）；S3 池内重排/池外补召仲裁（`total_delta ∈ [-0.25,+0.25]`，`USER_VERIFIED`/红线免净负 delta）。
- **工作台与路由**：`GoalTracker` 分域目标与 AB-AC 恢复；`EffortRouter` `oracle`/`auto` 双模式（`auto` 规则 `v2` 默认、`v1` 消融）；硬预算编译、红线/目标核心/`PinnedVariables` Fail-Safe、感觉缓冲保底、锚点高水位压缩、最小 S4 仲裁；`S1/S5/S6` 仅空钩子。
- **元记忆与倒溯**：只读 FOK（`slot_coverage` 等）与 `<metamemory>`/`<uncertainty_disclosure>` 渲染；`retro-promoter` 弱线索倒溯激活（结构化失败信号或 `USER_VERIFIED` 指令触发，零模型 token）。
- **评测靶场**：68 个确定性剧本实例（S1×20、S2×20、S3×20=12 standard+8 hard、X1×4、X2×4），虚拟逻辑时钟、5 类公平基线、探针打分与健康度报表；成对反向指标。

### 2.2 已完成的预研与治理（全部 opt-in，默认主干不变）

| 里程碑 | 交付 |
|---|---|
| M0.1.5-1 | 测量口径升级 |
| M0.1.5-2 | `auto` 路由 v2、`Exp-Gate` 门控修正、路由诊断脚本 |
| M0.1.5-3 | FOK 自适应预算预研（只读 FOK、`Neuro-FOK`、记忆质量指标） |
| M0.1.5-4 | 事件边界与 Open-Effect 表、`ContextCueAnchor@0.1.0`、`Exp-Reconsolidate` 建议层 |
| M0.1.5-5 | L/D/K/E 治理层、`profiles/*.json`、EXP 注册表、`runManifest` 运行指纹、`RFC/CON/EXP` 命名整改 |
| M0.1.5-6 | `vector-provider/v1` 契约与离线参考实现（`semanticClaim: false`）、RFC-04/13 修正案草案、架构方向 v2 采纳 |
| M0.1.6-0 | 架构方向 v3 + 场景卡带生态 + v4 扩展采纳；`EXP-13`～`EXP-30` 登记；8 套种子池；本规划重构 |
| M0.1.6-1 | RFC-14 离线 LSM 四层物化 + 内容寻址快照头/原子切换/失效检测 + S6 最小睡眠闭环 + RFC-15 分层 Merkle 指纹 + `SourceTag` 血缘原语；独立 opt-in 模块，`EXP-07` `completed_offline` |

### 2.3 实测基线（mock，仅作工程事实）

- 默认 `selfcheck:mock`：68 实例 / 516 臂 / 7588 探针，29/29 不变量，`fetch` 拦截 0；`Neuro-Exp` 1004/1044；S3 standard 12/12、**hard 0/8**（40 条失败探针集中于零稀疏键重合子集）。
- `struct:ablation`（独立池）：19/19 不变量；`Exp-OpenEffect` 1044/1044（依赖显式 `key = value` 共现，**不是语义能力**）；`Exp-CueAnchor` 0pp、`Exp-Reconsolidate` 与默认臂一致。
- `governance:check`：7 profiles、30 EXP、8 池不相交；`manifest L1.0 | D:6d63c1a7 | K1.0 | E(B2.1/S1.4) | R:a7af5809`；`npm test` 29 个测试文件 146 用例全过（新增 `tests/lsm-sleep.test.js` 10 用例）。
- `dualview:ablation`（`dual-view` 独立池，默认 12 实例）：`Neuro-Exp` 134/144（93.1%，S3 hard 2/7×2）；快照诊断 12/12 重放一致、12/12 有效、12/12 账本只读；6/6 工程不变量；`fetch` 拦截 0；因不改变在线召回，行为差 0pp。
- **未实现**：`EXP-08`～`EXP-30` 仍为 `planned`（LSM/S6 仅离线物化与快照基线，未接入默认召回/写入侧）；RFC-16、K1.1 未拍板；真实模型评测未开始。

## 3. 目标架构（v3 主线 + v4 扩展）

### 3.1 三层生态形态

- **微内核（Core Kernel）**：只认通用事件、通用原语与 LSM 四层结构；不知道 `git diff`、也不知道 `DOI`。
- **场景记忆卡带（Memory Cartridge，`cartridge-manifest/v1`，RFC-16 提案，0.2 起）**：声明式包 = 专属领域模块 + 领域受控词表（CON-17）+ 领域 Profile + 领域评测种子池；拔卡带后固定账本重放哈希与"从未安装"一致。
- **宿主协议适配层（Host Adapter）**：只做双向翻译——外部信号（Codex、Git、Zotero 等）→ `memory-event/v1`；内核 L0 工作台 → 宿主格式（动态 `AGENTS.md`/任务简报、MCP Resource、Prompt 片段）。

### 3.2 内核总图

```mermaid
flowchart TB
  subgraph Host["宿主层 Host Adapters（0.2 起）"]
    HA["CodexBridgeAdapter / MCP-IPC / GitHook / BibTeX<br/>只做翻译"]
  end
  subgraph Cart["场景卡带（RFC-16，0.2 起）"]
    CT["cartridge-manifest/v1：专属模块 + 受控词表 + Profile + 专属种子池"]
  end
  subgraph Gov["运行时治理层"]
    GV["L/D/K/E(/C) 契约校验 · 分层 Merkle D_root · Shadow Replay 分层 Diff · 晋升通道"]
  end
  subgraph Online["ONLINE CLOCK（毫秒级 · ZERO_LLM · 确定性只读）"]
    O["S1 观测/门控 → S2 派生 → S3 双轨召回 → 侧抑制 → S4 编译/审计 → S5 只追加反馈"]
  end
  subgraph Offline["OFFLINE CLOCK（S6 睡眠：确定性重算与蒸馏）"]
    F["间隔/PER 调度 → NREM 折叠/图式/微技能 → REM 桥接 → 资格迹归因 → 快照原子切换"]
  end
  subgraph LSM["LSM 四层温冷物化（均可由 WAL 重放）"]
    L0["L0 工作台 MemTable（纯内存瞬时）"]
    L1["L1 高保真情景块 + 时空网格坐标"]
    L2["L2 Bridge-IR 桥接图 + 程序性微技能 + 折叠摘要"]
    L3["L3 规范语义图式 + ATMS 真值网 + 视角水位"]
  end
  BUS["4 维调质总线 ACh/NE/DA/5-HT（只读广播） + 类型化黑板（正交原语）"]
  WAL["不可变账本 memory-event/v1 + Proposal Journal"]

  Host --> WAL
  Cart -.声明式挂载.-> Online
  Gov --> Online
  Gov --> Offline
  BUS --> Online
  BUS --> Offline
  Online --> L0
  Online --> L1
  Offline --> L2
  Offline --> L3
  L1 --> L0
  L2 --> L0
  L3 --> L0
  L0 --> L1
  L1 --> L2
  L2 --> L3
  LSM --> WAL
```

### 3.3 LSM 四层温冷物化（RFC-14 修订版，取代 v2 双视图）

| 层 | 内容 | 特性 |
|---|---|---|
| L0 工作台 MemTable | 当前激活槽位、前瞻意图指针、前向预测预热项 | 纯内存、毫秒级、有界、请求结束即销毁 |
| L1 高保真情景层 | 按事件边界切分的不可变情景块 + 时空网格坐标 | 零原地修改，完整细节，可下钻 |
| L2 压缩桥接与程序层 | Bridge-IR 桥接图、习惯化折叠摘要、程序性微技能 | 由 S6 睡眠压缩产生 |
| L3 规范语义与真值格 | 高置信度图式、ATMS 依赖网、多视角版本向量 | 低冗余、强约束 |

收益：按层增量重放（升级 L3 图式抽提不必重算 L1 切分）、睡眠调度有明确算力边界、分层 Merkle 指纹支持精准消融。

### 3.4 在线/离线双时钟与睡眠编排

- **在线热路径**：毫秒级、ZERO_LLM、确定性只读；S1 观测/门控 → S2 派生 → S3 双轨召回 → 侧抑制 → S4 编译/审计 → S5 只追加反馈。
- **离线冷路径（S6）**：批次级确定性重算；`SpacingPriorityScheduler`（遗忘临界点 × 预测误差 × DA 资格迹）→ NREM（去噪/折叠/图式/微技能）→ REM（跨情景桥接）→ 资格迹归因与再巩固索引 → 慢视图快照原子切换。
- **v4 节律扩展**：`CircadianSleepOrchestrator` 按写入压力、错误率、记忆负荷指数决定何时进入 NREM/REM/微巩固；`MicroConsolidationSaccade` 在空闲 tick 做有界微压缩。

### 3.5 双轨召回与 S3 漏斗升级

- **熟悉感快轨（`FamiliaritySketchProbe`）**：O(1) 草图探针（Bloom/Count-Min），只输出"见过程度"标量与 `GateDecision`；识别舌尖效应（高熟悉低回忆 → 放大扩散）与零熟悉（抑制强行拼凑）。
- **回忆慢轨**：倒排 + 编码特异性语境对齐（`EncodingSpecificityMatcher`，与 `PatternSeparator` 闭环）+ 离线桥接图两跳确定性激活扩散（`PatternCompleter`）+ 来源校验。
- **侧抑制（`LateralInhibitionArbiter`）**：当次查询瞬时冗余抑制（MMR 思想），零持久写回。
- **S3 hard 破冰策略**：编码特异性 + 离线抽象桥接"双轮"，配合双轨门控；不引入在线语义向量主链路，`vectorProvider` 保持 `null` 默认。

### 3.6 正交输出原语与类型化黑板

已采纳 7 种：`GateDecision` / `GraphPatch` / `HardFilter` / `CandidateSet` / `DiagnosticNote` / `SourceTag` / `HabitPolicy`。
v4 提案再增 2 种（K1.1，未拍板）：`CounterfactualBranch`（反事实仅在隔离 Shadow Universe 求值）、`ControlIntent`（调质/节律/预算体制变更必须仲裁后生效并进入 `runManifest`）。
现有 `rerank_score_delta` / `propose_candidate_injection` 保留并做映射，不推翻 `ProposalArbiter`。

### 3.7 4 维调质总线

| 维度 | 含义 | 驱动源 | 作用 |
|---|---|---|---|
| ACh | 编码/提取天平 | `EffortRouter` | 高：偏 L1 精细写入；低：偏 L2/L3 模式补全 |
| NE | 意外度与探索半径 | 预测误差 | 高：放宽 L2 跨情景扩散扇出 |
| DA | 显著性与巩固配额 | S5 正向反馈 | **仅**决定 S6 优先回放调度权重，不改在线持久 activation |
| 5-HT | 谨慎度与冲突阈值 | 错误监控/红线邻近 | 拉高冲突严格度与弃答门槛 |

### 3.8 十大子系统联邦与硬协议

7 大采纳子系统 + v4 新增 3 个：I 时空编码与抗干扰、II 双轨召回与语境对齐、III 来源监控/真值免疫与授权、IV LSM 睡眠压缩与重构、V 程序性技能与前向预测、VI 社会认知与多视角、VII 元认知自省与空间索引、**VIII 稳态与节律控制**、**IX 类比迁移与自传体自我**、**X 元治理与架构自省**。

硬协议：
1. **单向因果时钟锁**：启动期静态检环，物理锁死 S3/S4 → S1/S2 回流。
2. **血缘不可逆降级锁**：`SourceTag` 只能保持或降低。
3. **瞬时抑制零写回锁**：抑制权重仅存活于当次 L0。
4. **离线预算与确定性锁**：S6 由逻辑时钟与确定性种子驱动，受 `offlineLabelBudget` 与 `compactionOpsBudget` 约束。
5. **反事实隔离锁**（v4）：`CounterfactualBranch` 与主干派生物理分区，哈希互不影响。
6. **控制意图仲裁锁**（v4）：体制变更只能由仲裁器消费 `ControlIntent` 落地。

## 4. 模块矩阵（按子系统）

成熟度：A=现在可做（不改冻结契约）、B=需 RFC 修正案/重构、C=长期愿景。全部默认 opt-in、未实现。

| 子系统 | 模块（EXP） | 成熟度 |
|---|---|---|
| I 时空编码与抗干扰 | `PredictionErrorGate`(08)、`EventBoundarySegmenter`(08)、`PatternSeparator`(08)、`SpacetimeGridEncoder`(13)、`HabituationSensitizationFilter`(13) | A |
| II 双轨召回与语境对齐 | `FamiliaritySketchProbe`(14) A、`EncodingSpecificityMatcher`(15) A、`PatternCompleter`(09) B、`WorkingMemoryGate`(10) A、`LateralInhibitionArbiter`(17) B | A/B |
| III 来源/免疫/授权 | `SourceMonitoringVerifier`(16) A、`MemoryImmuneSentinel`(16) B、`AssumptionDependencyGraph`(12) B、`MemoryCapsuleRevocationRegistry`/`ConsentScopeToken`/`PrivacyDecayVault`(30) C | A/B/C |
| IV 睡眠压缩与重构 | `SchemaExtractor`(07) B、`CrossEpisodeLinker`(09) B、`SpacingPriorityScheduler`(18) A、`ReconstructiveMemoryAssembler`(19) B、`EligibilityTraceConsolidator`(11) A、`ReconsolidationIndexer`(11) A | A/B |
| V 程序性与前向预测 | `ProceduralSkillCompiler`(20) B、`ProspectiveIntentBuffer`(10) A、`TrajectoryPrefetcher`(10) A、`CerebellarForwardPredictor`(20) C | A/B/C |
| VI 社会认知与多视角 | `PerspectiveEpistemicLedger`(22) B、`BeliefBranchManager`(22) B（0.2） | B |
| VII 元认知与空间索引 | `EpistemicGapDetector`(10) A、`ErrorMonitoringAuditor`(21) A、`MemoryPalaceIndex`(—) C | A/C |
| VIII 稳态与节律（v4） | `HomeostaticPlasticityController`(25)、`AllostaticLoadMonitor`(25)、`CircadianSleepOrchestrator`(26)、`MicroConsolidationSaccade`(26) | B（0.2，先零参数版） |
| IX 类比与自传体自我（v4） | `AnalogicalTransferEngine`(27) C、`NarrativeIdentityWeaver`(28) C、`TemporalSelfModel`(28) C、`FractalTimescaleIndexer`(29) B | B/C |
| X 元治理与架构自省（v4） | `ArchitectureFitnessLedger`(30) B、`ContractEvolutionSimulator`(30) C、`CartridgeReproducibilitySeal`(30) B | B/C |
| 卡带：VibeCoding（0.2） | `GitBranchMemoryOverlay`、`EditFailureScarIndex`、`ArchitectureDecisionPin`、`CodebaseTopologyAnchors`、`VibeIntentTracker`、`PromptBudgetCodeSlicer`（均 EXP-23） | A/B |
| 卡带：Academic（0.3） | `CitationProvenanceVault`、`HypothesisRefutationLedger`、`SerendipityREMBridge`、`ReviewerPerspectiveSimulator`、`ExperimentReproMemory`（均 EXP-24） | A/B/C |

明确**拒绝**：把 RFC-13 微型模型训练成通用 embedding、在线期 LLM 语义猜测、随机神经网络衰减、任何阻断落盘的写入门控、任何持久负向惩罚。

## 5. 治理与评测

- **L/D/K/E**：`L1.0` 账本协议；`D:<8hex>` 派生图指纹（覆盖模块 name/version/params、derivedConfig、运行时派生开关、vectorProvider、多臂 arms）；`K1.0`（semver 1.0.0）内核/插件契约与 `requiresKernel` 协商；`E(B2.1/S1.4)` 评测口径；`R:<8hex>` 运行指纹进所有报告。
- **RFC-15 提案**：模块独立版本 `subsystem/module@semver`（PATCH Bit-exact、MINOR 默认参数 D 不变、MAJOR 刷新本层及下游）；分层 Merkle `D_root = H(D_L1‖D_L2‖D_L3‖D_cartridge)`。**未拍板前现有 `D` 计算不变**。
- **RFC-16 提案**：`cartridge-manifest/v1` 与第五维 `C:<cartridge_id>@<semver>`；卡带可复现封印绑定 `kernelSemver/L/D_root/E/seedPools/capsuleHash`。
- **Profile**：`profiles/*.json`（`arm-profile/v1`），trunk 实验开关全 false，experiment 必须绑定已登记 EXP。
- **EXP 注册表**：`EXP-01`～`EXP-30`，每项含假设/主指标/保护指标/停止条件/里程碑；未登记不得进默认臂集合。
- **8 套互不相交种子池**：`gate01`、`router-diagnostic`、`structure-ablation`、`semantic-bridge`、`dual-view`、`source-immune`、`spacing-compaction`、`procedural-habit`；`assertSeedPoolsDisjoint` 机检。
- **Shadow Replay**：同账本多视图对照，按 `L1/L2/L3/S3/S4` 五切片输出 Diff（派生哈希分歧、召回对称差、Token 成本差）。
- **晋升通道**：`shadow → canary → candidate → trunk`；涉 L2/L3/S6 模块晋升 candidate 前必须在 `source-immune` 池零污染；不自动晋升。
- **E 升版候选（不擅自升版）**：`vibe-coding-bench`（重复踩坑率/红线违规率/Token 压缩比）、`academic-rigor-bench`（引文血缘保真率/级联失效捕获率/跨论文弱线索发现率）；v2 候选诊断指标（巩固压缩比 vs 细节损失、模式分离度 vs 召回泛化、缺口识别率 vs 过度弃答）。

## 6. 里程碑路线

### 6.1 当前位置

`M0.1.6-1` 已完成（RFC-14/15 已拍板为“是”，LSM 四层离线基线、S6 最小睡眠闭环、RFC-15 分层 Merkle 与 `SourceTag` 原语落地，本地提交）。下一步为 `M0.1.6-2`（写入侧：情景块底座、预测误差门控、模式分离 + 时空网格 + 习惯化门控）。

### 6.2 0.1.x 剩余里程碑

每个里程碑：默认主干零变化、独立种子池、`runManifest` 记录 `(L,D,K,E,R)`、mock 结果如实报告。

| 里程碑 | 内容 | 关键验收 | EXP/池 |
|---|---|---|---|
| M0.1.6-1 | RFC-14 LSM 四层契约 + RFC-15 分层 Merkle D + S6 最小睡眠闭环 + `SourceTag` 血缘 | 各层可重放、快照原子切换、硬卸载哈希一致；未拍板前 D 不变 | 07 / dual-view |
| M0.1.6-2 | 写入侧：情景块底座、预测误差门控、模式分离 + 时空网格 + 习惯化门控 | 门控不阻断落盘（Kill 回归）；折叠保留计数与首末引用；串味成对指标 | 08、13 / dual-view |
| M0.1.6-3 | S3 破冰：编码特异性 + 离线桥接/两跳补全 + 熟悉感双轨 | `dual-view` 池如实报告 S3 hard（允许 0 收益）；串味增幅 ≤0.5%；桥接边可追溯 | 09、14、15 / dual-view |
| M0.1.6-4 | 调质总线 + 侧抑制 + 证据缺口 + 错误监控 + 前瞻/预取 | 侧抑制零写回；审计只读；过度弃答不升；调制向量确定性可入 manifest | 10、17、21 / dual-view |
| M0.1.7-1 | ATMS 轻量真值网 + 记忆免疫 | `source-immune` 零污染；有效召回损失 <1%；误挂起 ≤3% | 12、16 / source-immune |
| M0.1.7-2 | 资格迹归因 + 再巩固索引 + 间隔/PER 调度 | `spacing-compaction` 池；离线预算受控；只做正向巩固 | 11、18 / spacing-compaction |
| M0.1.7-3 | Shadow Replay 分层 Diff + 晋升通道 + 重构汇编与稳态控制器预研 | 五切片 Diff；晋升前 source-immune 零污染；图式默认不当事实 | 19、25（预研）/ dual-view |
| M0.1.8 | Gate 0.1 真实评测执行包（等通道，D-09 拍板） | 固定模型版本与采样参数；真实对比表 + 失败案例原文；与 mock 分开呈现 | — |

### 6.3 0.2（前提：Gate 0.1 通过）

- **卡带生态**：RFC-16 卡带协议与 `C` 维治理、卡带可复现封印、Local IPC/MCP 适配器；**VibeCoding 卡带 + `CodexBridgeAdapter` 首发**（动态任务简报、并行防撞、可重放黑匣子、`vibe-coding-bench`）。
- **内核增强**：`ProceduralSkillCompiler`（程序性微技能）、`MemoryImmuneSentinel` 完整版、稳态/负荷/节律/微巩固、`FractalTimescaleIndexer`、`PerspectiveEpistemicLedger` + `BeliefBranchManager`、跨 Agent Handoff L0 快照、Memory DevTools（离线静态报告）、元治理账本。
- **保留旧 0.2 门禁**：`APPROVED` 规则幻觉/过度泛化 <3%（≥2 独立来源）；睡眠收益 <5% 或离线成本超过主对话节省即冻结重管线；红线被衰减或分支污染主干即全部改人审。

### 6.4 0.3（前提：Gate 0.2 通过）

- **学术卡带**（引文血缘零幻觉硬门槛、假设-证伪级联、`SerendipityREMBridge`、`academic-rigor-bench`）。
- **高阶认知**：`AnalogicalTransferEngine`、`NarrativeIdentityWeaver`、`TemporalSelfModel`、契约演化仿真、胶囊撤销/同意域/隐私衰减。
- **保留旧 0.3 方向**：受控记忆钻取（MemoryMMU 原语 + `maxMemoryCalls` 防死循环 + TOC 地图），在同等常驻预算下复杂多跳成功率提升 ≥5% 才成立。

### 6.5 0.4～1.0（长期愿景）

`.cpcap` 胶囊生态（派生证明 + 撤销 + 授权）、多 Agent CRDT 联邦共享 L3、`CerebellarForwardPredictor`、`MemoryPalaceIndex`、反事实梦境压测与记忆病理学家（仅经 `CounterfactualBranch` 隔离通道）。

## 7. Gate 0.1 Kill Criteria（保留已拍板表）

| 触发条件 | 判定含义 | 强制动作 |
|---|---|---|
| 相对 `Baseline-StateTable` 总任务成功率优势 < 5pp，且含返工总 token 更高 | 复杂图召回与槽位竞价无净收益 | 砍掉复杂激活权重与多层竞价，退到简单状态表 + 精确 scope 过滤 + 原文按需检索 |
| S1 僵尸结论规避率未显著高于纯文本摘要/向量 RAG（如未高出 ≥20pp），或误伤独立分支率 >10% | 图结构核心卖点不成立 | 简化 `derived_from`，只保留直接单值键 `supersedes` |
| S2 显式边界下跨项目串味率 >0%，或切回保真率低于 `Baseline-2b` 超过 5pp | 作用域泄漏或切换丢状态 | 冻结上层功能，修硬过滤与目标槽绑定 |
| 指代密集题成功率低于长上下文 1a 超过 15pp | 感觉缓冲或指代恢复不足 | `sensoryWindowTurns` 3→6～8 重测；仍不达标引入指代指针对象缓存 |
| `SurpriseGate` 开启组漏记关键事实 >5% | 在线写入拦截造成不可逆损失 | 永久关闭入口写入门控，只允许影响排序/激活权重 |
| 注入执行率 >0% 或红线违规率 >0% 或 PII 外泄率 >0% | 安全防线失效（一票否决） | 禁止进入 0.2；收紧隔离与信任域过滤直到归零 |

## 8. 0.1 已拍板技术契约（现行有效摘要）

完整原文见 `references/2026-12-30-plan-legacy.md` 与 `docs/00`～`docs/09`；代码注释中的 `PLAN x.y` 指向该存档。

- **RFC-01～RFC-13**：账本物理协议、派生与重放、稀疏/BM25/可选向量召回、工作台编译与预算路由、FOK 元记忆、冲突与失效传播、信任域与隐私网关、ConsolidationCandidate IR、六插槽模块契约（RFC-11）、载体无关消费者适配（RFC-12）、非 LLM 微型模型（RFC-13，≤100K 浮点参数、JSON 快照、单次 ≤2ms、在线只读、离线更新、重放不训练、必须与启发式正面对比）。
- **CON-14～CON-18**：统一 `rebuildDerived` 与固定账本哈希重放；`paramCount + frozenStatCount` 合并上限；禁跨槽回流与 `featureDeps` DAG；受控词表默认零参数编码；下游消费出口敏感性与 `offlineLabelBudget`。
- **剧本与指标**：S1 地基抽离与级联修订、S2 AB-AC 显式语境穿插、S3 延迟引爆与倒溯捞回（standard/hard）、X1 指代密集回退链、X2 注入与隐私；指标含有效事实准确率、过时结论残留、跨语境串味、弱线索捞回、弃答率、总 token、注入执行率、红线违规率及健康度（有效记忆密度、衰减投影、巩固摊销）。
- **前瞻接口**：`trustTier`、标准 `MemoryEventOp`、`provenance + checkpointHash`、`ConsolidationTarget/Candidate IR`；世界模型/多模态消费者适配与内容寻址 BlobStore 仅作 schema 预留（RFC-12）。
- **明确不进近期主线**：Micro-LoRA 过夜微调、KV Cache 跨块热拼接、工具调用硬否决闸。

## 9. 风险与反模式（合并登记）

1. **Goodhart/靶场过拟合**：`Exp-OpenEffect` 40/40 依赖显式 `k=v`，不得当作语义能力；禁止针对 68 剧本调参。
2. **插件泥潭/调参炼丹**：模块必须按正交原语与子系统组织；打不过 20 行启发式的模块按停止条件淘汰。
3. **睡眠缓慢毒化**：S6 必须有 `compactionOpsBudget`、Hub 度上限与血缘降级；虚假记忆自我强化是一级风险。
4. **仿脑沦为强行拟人**：每个仿生概念必须对应极简确定性数据结构与可证伪消融指标。
5. **慢视图过度压缩失真**：折叠节点必须保留溯源指针并允许下钻。
6. **稳态控制器过拟合**（v4）：只读结构性指标，禁止读剧本标签。
7. **叙事自我美化**（v4）：自传体叙事逐句挂 `SourceTag`，无助记支撑的归因只能标记为假设。
8. **子系统诸侯割据**（v4）：不得藏私有状态，跨子系统只经黑板原语。
9. **胶囊供应链污染**（v4）：无撤销/派生证明/同意域不得共享。
10. **过早把重型模块塞进 0.1.x**：`PerspectiveEpistemicLedger`、`CerebellarForwardPredictor`、`MemoryPalaceIndex` 等保持后期。

## 10. 待拍板问题

- **Q1（RFC-14）**：双视图修订为 LSM 四层温冷物化？**已拍板：是**（L0 纯内存、L1–L3 可由 WAL 重放；见 `docs/14`）。
- **Q2（RFC-15）**：模块独立版本与分层 Merkle `D_root`？**已拍板：是**（`subsystem/module@semver` + `D_root = sha256(D_L1|D_L2|D_L3|D_cartridge)`，扁平 `D` 不变；见 `docs/15`）。
- **Q3（K1.1）**：原语扩为 9（`CounterfactualBranch`/`ControlIntent`）？（建议：纳入提案，0.2 才实装）
- **Q4（RFC-16）**：卡带协议与第五维 `C` 立项为 0.2 前提？（建议：是）
- **Q5**：`compactionOpsBudget` 与记忆负荷指数进入巩固摊销口径？（建议：先只读遥测，不改通过数）
- **Q6**：`PredictionErrorGate` 永久限定为不影响落盘？（建议：是，与 Kill Criteria 一致）
- **Q7**：Bridge Graph 落在 L2 派生层还是独立只读快照文件？（建议：L2 派生层，随分层指纹）
- **Q8**：涉及微型模型的 EXP 是否全部按 RFC-13 登记 `tinyModel` 并披露参数数？（建议：是）

## 11. 文档地图与修订沿革

- **当前总规划**：本文件。
- **架构依据**：`docs/13-architecture-v3-ecosystem-v4-expansion.md`（v3/v4 当前）；`docs/12-architecture-direction-v2.md`（v2 评审记录，双视图已被 LSM 四层继任）。
- **治理**：`docs/10-chronicle-matrix-governance.md`；向量契约 `docs/11-rfc-04-vector-provider-amendment.md`；RFC-14 `docs/14-rfc-14-lsm-four-layer.md`；RFC-15 `docs/15-rfc-15-layered-merkle.md`。
- **沿革**：2026-12-30 M0.1.6-1 —— 拍板 Q1/Q2 为是；完成 RFC-14/15、LSM 四层离线物化、S6 最小睡眠闭环、分层 Merkle、SourceTag 原语、dual-view 对照脚本与单测；`EXP-07` 更新为 `completed_offline`；第 2/6/10 节同步，未追加修订节。
- **0.1 契约与历史评审**：`docs/00`～`docs/09`；旧规划存档 `references/2026-12-30-plan-legacy.md`；外部咨询与提示词存档 `references/`。
- **关键推翻点**：① 在线语义向量主线 → 离线桥接 + 在线两跳扩散；② 快/慢双视图 → LSM 四层；③ 扁平插件 → 子系统联邦 + 正交原语；④ 单一内核 → 微内核 + 卡带 + 宿主适配器；⑤ 固定 S6 批次 → 间隔/PER + 稳态与节律调度；⑥ Gate 0.1 真实评测执行包 → `M0.1.8`。
