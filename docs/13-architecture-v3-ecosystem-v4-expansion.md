# 架构方向 v3 采纳与 v4 扩展（2026-12-30）：LSM 分层认知内核、子系统联邦与场景卡带生态

文档状态：2026-12-30 采纳（M0.1.6-0 收口）；2026-12-31 经外部红队评审部分裁剪，现行有效口径以 `PLAN.md` 第 2.4/4/6/10 节、`docs/17`～`docs/19` 为准。

> **2026-12-31 生效覆盖说明**：本文件是 v3/v4 设计的历史依据与逐条采纳记录，不再直接代表当前路线。红队评审后：`EXP-25`～`EXP-30` 全部 `dropped`（稳态/节律、类比/自传体/时间自我、分形索引、元治理三件套）；`EXP-21` 并入编译出口断言；4 维调质总线降级为 `retrievalBreadth`/`conflictStrictness` 两开关；`HabitPolicy` 延后 0.2，`CounterfactualBranch`/`ControlIntent` 取消；0.1.x 锁定 5+1 原语并冻结新增仿生模块与 0.2/0.3 生态设计；S3 hard 拆分为 Structural-Hard / Semantic-Hard（见 `docs/17`）；多 Agent 事件预留见 `docs/18`，RFC-12 Computer-Use 修正见 `docs/19`。

本文件是 `docs/12-architecture-direction-v2.md` 的**继任修订**：v2 的"快/慢双视图"升级为 LSM 四层温冷物化，并新增生态层（场景卡带 / 宿主适配器）与本轮扩展（v4）。当前总规划为重构版 `PLAN.md`（路线以其第 6 节为准，旧 10.2.1/10.2.2 修订节已并入并废弃）；硬约束以 `PLAN.md` 第 1 节与 `D-09` 为准。

## 1. 来源与评审结论

本轮评审两份外部回复：

- **回复 C（内核 v3）**：LSM 四层温冷物化（L0/L1/L2/L3）、熟悉感/回忆双轨召回、7 种正交原语（新增 `SourceTag` / `HabitPolicy`）、4 维神经调质总线（ACh/NE/DA/5-HT）、7 大子系统联邦与 14 个新模块、RFC-15 模块独立版本与分层 Merkle 指纹、`EXP-13`～`EXP-17` 示例、3 个新种子池、Shadow Replay 分层 Diff 归因。
- **回复 D（生态扩展）**：微内核 + 场景记忆卡带（`cartridge-manifest/v1`）+ 宿主协议适配层三层解耦、VibeCoding 卡带（6 模块）与 `CodexBridgeAdapter`、学术研究卡带（5 模块）、`.cpcap` 记忆胶囊、Memory DevTools、跨 Agent Handoff、`PreferenceDriftTracker`、`L/D/K/E/C` 五维治理、`vibe-coding-bench` / `academic-rigor-bench` 场景靶场、v0.2→v1.0 路线。

**结论**：两份整体采纳为方向，但按工程铁律加了硬约束；并在此基础上做**本轮自有扩展（v4）**——新增 3 个子系统（稳态与节律控制、类比迁移与自传体自我、元治理与架构自省）、2 个新原语（`CounterfactualBranch` / `ControlIntent`）、胶囊供应链安全与卡带可复现封印。v4 扩展不是对 C/D 的复述，而是针对它们尚未覆盖的"长周期自我调节、跨域类比、叙事同一性、架构自我演化与胶囊供应链"空白。

## 2. 回复 C 采纳总表（含我方约束）

| 方向 | 结论 | 我方约束 / 处理 |
|---|---|---|
| LSM 四层温冷物化（L0 MemTable / L1 情景块 / L2 桥接与程序层 / L3 语义真值格） | 采纳 | 作为 **RFC-14 修订版**（替代 v2 双视图提案）；全部层可由 WAL 重放；L0 纯内存瞬时，不落盘 |
| 熟悉感/回忆双轨召回（`FamiliaritySketchProbe`） | 采纳 | 熟悉感快轨只输出标量与 `GateDecision`，不得绕过作用域/信任域硬过滤；零熟悉只抑制强行拼凑，不阻断落盘 |
| 原语 5 → 7（`SourceTag`、`HabitPolicy`） | 采纳 | `SourceTag` 偏序 `USER_VERIFIED/DIRECT_LEDGER > NREM_ABSTRACT > REM_BRIDGE > ANALOGY`，**只能降级不能提权** |
| 4 维调质总线（ACh/NE/DA/5-HT） | 采纳 | 仅是 4 个确定性控制标量，由 `EffortRouter` 与错误监控在 tick 内只读广播；DA 只影响 S6 调度权重，**绝不改在线持久 activation** |
| 7 大子系统联邦 + 类型化黑板 | 采纳 | 子系统内部微 DAG，对外只经黑板原语与因果时钟栅栏协作；启动期静态检环 |
| `SpacetimeGridEncoder` / `HabituationSensitizationFilter` | 采纳 | S2 派生坐标与折叠指针；习惯化只做"计数 + 首末引用"折叠，**不删账本、不阻断落盘** |
| `EncodingSpecificityMatcher` | 采纳（S3 破冰双轮之一） | 受控词表零参数语境签名（CON-17），与 `PatternSeparator` 闭环 |
| `LateralInhibitionArbiter` | 采纳（限权） | 仅限当次查询 L0 瞬时侧抑制，**零写回**；不得演化为持久负向惩罚 |
| `SourceMonitoringVerifier` / `MemoryImmuneSentinel` | 采纳 | 派生节点最高 `DERIVED_HYPOTHESIS`；免疫隔离只改派生视图状态（`quarantined`），不动账本 |
| `SpacingPriorityScheduler` | 采纳 | 逻辑时钟 + 确定性种子驱动，受 `offlineLabelBudget` 与新增 `compactionOpsBudget` 约束 |
| `ReconstructiveMemoryAssembler` | 部分采纳 | 图式默认字段必须与账本实证严格区分并附 `SourceTag`，允许按需下钻回 L1；防"图式当事实"幻觉 |
| `ProceduralSkillCompiler` / `HabitPolicy` | 采纳（0.2） | 仅从 S5 显式正向反馈提取；`EditFailureScarIndex` 类避坑只认结构化失败信号（test/revert/reject），不做隐性负向抑制 |
| `CerebellarForwardPredictor` | 长期愿景 | 0.1.x 最多做零参数状态表版；微型模型版须 RFC-13 登记并与启发式正面对比 |
| `PerspectiveEpistemicLedger` | 延后（0.2） | 与 `BeliefBranchManager` 合并，版本向量只作派生数据 |
| `MemoryPalaceIndex` | 长期愿景 | 有界扇出与房间分裂在 S6 确定性执行 |
| RFC-15 模块独立版本（`subsystem/module@semver`）+ 分层 Merkle `D_root` | 采纳为提案 | **未拍板前现有 `D` 计算不变**；PATCH 须 Bit-exact 重放、MINOR 默认参数 `D` 不变、MAJOR 刷新本层及下游 |
| 新种子池 `source-immune` / `spacing-compaction` / `procedural-habit` | 采纳 | 已登记进 `src/governance/seeds.js`，八池互不相交 |
| Shadow Replay 分层 Diff 归因（L1/L2/L3/S3/S4 五切片） | 采纳 | 放 M0.1.7-3；晋升 `candidate` 前，涉 L2/L3/S6 模块须在 `source-immune` 池零污染 |

## 3. 回复 D 采纳总表（生态层）

| 方向 | 结论 | 我方约束 / 处理 |
|---|---|---|
| 微内核 / 场景卡带 / 宿主适配器三层解耦 | 采纳（0.2 启动） | 内核只认通用事件与原语，不知 `git diff` / `DOI`；适配器只做双向翻译 |
| `cartridge-manifest/v1`（专属模块 + 受控词表 + Profile + 种子池） | 采纳为 **RFC-16 提案** | 拔卡带后固定账本重放哈希与"从未安装"一致；卡带不进 0.1.x 主干 |
| 治理第五维 `C:<cartridge_id>@<semver>` | 采纳为提案 | 随 RFC-16 拍板；`D_root` 纳入 `D_cartridge_bindings` |
| VibeCoding 卡带 6 模块（`GitBranchMemoryOverlay` / `EditFailureScarIndex` / `ArchitectureDecisionPin` / `CodebaseTopologyAnchors` / `VibeIntentTracker` / `PromptBudgetCodeSlicer`） | 采纳（0.2 首发场景） | 每个模块独立消融；打不过静态 `AGENTS.md` 或 BM25 即淘汰 |
| `CodexBridgeAdapter`（动态任务简报 / 并行防撞 / 可重放黑匣子） | 采纳（0.2） | 简报生成确定性、受 `budgetTokens` 约束；执行结果以结构化事件回流 WAL |
| 学术卡带 5 模块（`CitationProvenanceVault` / `HypothesisRefutationLedger` / `SerendipityREMBridge` / `ReviewerPerspectiveSimulator` / `ExperimentReproMemory`） | 采纳（0.3） | 引文血缘四级，**推导与二次笔记永不得伪装成原文引用** |
| `.cpcap` 记忆胶囊 | 采纳 + 本轮安全扩展 | 只读、脱敏、带签名；见 §5.4 撤销与派生证明 |
| Memory DevTools（离线静态报告） | 采纳 | 零依赖本地 CLI/静态 HTML；不做在线服务 |
| 跨 Agent Handoff L0 快照 | 采纳（0.2） | 只含冻结决策 / 未决 Open-Effect / 红线 / 证据缺口 |
| `PreferenceDriftTracker` | 采纳（长期） | 区分一次性要求与长期偏好漂移，走 `SUPERSEDES` 软演进 |
| `vibe-coding-bench` / `academic-rigor-bench` | 登记为 **E 升版候选** | 不擅自升 `E(B2.1/S1.4)`；升版须锚点重跑 |

## 4. v3 采纳后的内核总图（mermaid）

```mermaid
flowchart TB
  subgraph Host["宿主层 Host Adapters（0.2 起，可选独立包）"]
    HA["CodexBridgeAdapter / MCP-IPC / GitHook / BibTeX 适配器<br/>只做翻译：外部信号 ↔ memory-event/v1 ↔ L0 渲染"]
  end
  subgraph Cart["场景卡带 Memory Cartridges（RFC-16，0.2 起）"]
    CT["cartridge-manifest/v1<br/>专属模块 + 受控词表 + Profile + 专属种子池"]
  end
  subgraph Gov["运行时治理层"]
    GV["L/D/K/E(/C) 契约校验 · 分层 Merkle D_root · Shadow Replay 分层 Diff · 晋升通道"]
  end
  subgraph Online["ONLINE CLOCK（毫秒级 · ZERO_LLM · 确定性只读）"]
    O["S1 观测/门控 → S2 派生 → S3 双轨召回（熟悉感快轨 + 回忆慢轨）<br/>→ 侧抑制 → S4 编译/审计 → S5 只追加反馈"]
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
  BUS["4 维调质总线 ACh/NE/DA/5-HT（只读广播） + 类型化黑板（9 种正交原语）"]
  WAL["不可变账本 memory-event/v1 + Proposal Journal（仅 PARAM_SNAPSHOT / EXTERNAL_NONDET）"]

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

## 5. 本轮自有扩展（v4）：C/D 未覆盖的五个方向

以下为本轮新增设计，**不是对两份回复的复述**。成熟度均为规划，未实现；均需独立 EXP 与种子池，默认主干零变化。

### 5.1 新子系统 VIII：稳态与节律控制系统（Homeostasis & Rhythm）

C/D 的调质总线解决"这一 tick 怎么调"，但没解决"长跑几个月后系统会不会慢慢失控"。脑的真正强项是**内稳态（homeostasis）与应变稳态（allostasis）**：突触稳态缩放防止强度无限增长，昼夜/超日节律决定何时该巩固、何时该摄取。

| 新模块 | 定位与原型 | 解决的痛点 | 成熟度 / EXP |
|---|---|---|---|
| `HomeostaticPlasticityController` | 突触稳态缩放（Turrigiano）/ 控制论负反馈：对派生层的激活分布、桥接边密度、L2/L3 体积设定**目标区间**，偏离时只调整 S6 的巩固/折叠配额 | 防止"越巩固越膨胀、越膨胀越难召回"的慢性失控 | 【0.2，先做零参数区间控制器】EXP-25 |
| `AllostaticLoadMonitor` | 应变稳态负荷 / 技术债务仪表盘：把未决 Open-Effect 数、`needs_reval` 积压、quarantine 积压、桥接图 Hub 度、睡眠欠账合并为**记忆负荷指数** | 让系统能说"我现在的记忆债务已经超标，今晚必须先还账再学新东西" | 【0.2】EXP-25 |
| `CircadianSleepOrchestrator` | 昼夜/超日节律 / LSM Compaction 调度器升级：按写入压力、错误率、负荷指数决定进入 NREM / REM / 仅微巩固，而非固定批次 | v3 的 S6 仍是"到点就跑"，没有"什么时候该睡、睡多深"的决策层 | 【0.2】EXP-26 |
| `MicroConsolidationSaccade` | 微巩固（类眼跳间隙的离线快照）/ 增量物化视图：在两次查询之间的空闲 tick 做**有界微压缩**，只处理当前活跃情景块 | 长会话中 L1 无限堆积，等到 S6 才压缩已经太晚 | 【0.2】EXP-26 |

### 5.2 新子系统 IX：类比迁移与自传体自我系统（Analogy & Autobiographical Self）

REM 桥接目前只产出"弱连接"，还没有真正的**跨域类比**；系统也没有"我是谁、我怎么走到这一步"的**叙事同一性**。

| 新模块 | 定位与原型 | 解决的痛点 | 成熟度 / EXP |
|---|---|---|---|
| `AnalogicalTransferEngine` | Gentner 结构映射（SME）/ 图同构匹配：在受控抽象槽位上做**关系结构对齐**而非词面相似，输出带双向证据的只读类比假设卡 | 把"侧抑制 ↔ LSM 压缩"这类跨域灵感从随机弱连升级为可检验的结构映射；为学术卡带 `SerendipityREMBridge` 提供通用引擎 | 【0.3】EXP-27 |
| `NarrativeIdentityWeaver` | 自传体记忆 / 叙事同一性：把长周期事件编织成"项目自传 / 用户自传"叙事线（目标演化、关键转折、放弃的方案及原因） | 回答"我们是怎么走到当前架构的""为什么半年前放弃方案 B"，让失败与转向成为可检索资产 | 【0.3】EXP-28 |
| `TemporalSelfModel` | 时间自我（过去/现在/预期的自己）/ 版本化自我模型：区分"当时的约束"与"现在的约束"，与 `PreferenceDriftTracker` 联动 | 防止用今天的偏好误读昨天的决策，或用昨天的约束绑架今天的任务 | 【0.3】EXP-28 |
| `FractalTimescaleIndexer` | 多分辨率时间索引（秒/分/时/天/周）/ 分形时间金字塔：替代单一逻辑时钟窗口，与 `SpacetimeGridEncoder` 互补 | "上周同期""上一个里程碑期间"这类跨尺度查询目前只能靠粗窗口扫 | 【0.2】EXP-29 |

### 5.3 新子系统 X：元治理与架构自省系统（Meta-Governance）

C/D 的晋升通道仍是"人看报告拍板"。v4 把**架构自身的演化**也变成可审计对象。

| 新模块 | 定位与原型 | 解决的痛点 | 成熟度 / EXP |
|---|---|---|---|
| `ArchitectureFitnessLedger` | 模块/子系统帕累托账本：持续记录每个模块在主指标、保护指标、Token/延迟/离线成本上的历史表现 | 模块一多就没人记得"谁从来没赢过启发式基线"，架构腐化无法追溯 | 【0.2】EXP-30 |
| `ContractEvolutionSimulator` | 契约演化预演 / Shadow Universe 沙箱：RFC 升级（如 D 拆层、原语扩展）先在隔离宇宙里重放固定账本，输出影响面报告再拍板 | 现在每次 RFC 都靠人工推断影响面，容易漏掉下游重放成本 | 【0.3】EXP-30 |
| `CartridgeReproducibilitySeal` | 卡带可复现封印：manifest 强制绑定 `kernelSemver / L / D_root / E / seedPools / capsuleHash` | 保证"同卡带 + 同账本 + 同指纹 = 同结果"，杜绝"卡带升级悄悄改了结论" | 【0.2，随 RFC-16】EXP-30 |

### 5.4 生态安全扩展：胶囊供应链与授权（并入子系统 III）

- **`MemoryCapsuleRevocationRegistry`**【0.2/0.3】：`.cpcap` 胶囊必须支持**撤销列表**与**派生证明（Proof of Derivation：Merkle 路径 + 源账本前缀哈希）**。一旦发现某胶囊含污染派生（如虚假记忆、注入残留），可全局标记撤销，防止"经验包"变成"病毒包"。
- **`ConsentScopeToken`**【0.2/0.3】：跨卡带、跨 Agent、跨人共享任何 L2/L3 或胶囊前，必须携带显式授权域令牌（谁授权、授权什么范围、何时过期、如何撤销），与 `PrivacyGate` / 信任域对齐。
- **`PrivacyDecayVault`**【0.3】：隐私预算随时间衰减与自动脱敏升级——长期伴侣场景下，旧敏感信息应随时间与授权状态自动降级可访问性，而不是永久明文可检索。

### 5.5 原语 7 → 9（K1.1 提案，未拍板）

1. **`CounterfactualBranch`（反事实分支提案）**：反事实梦境、契约演化仿真、类比假设的唯一合法载体。**只在隔离 Shadow Universe 内求值**，禁止直接进入主干 DAG 或工作台；任何进入主干的结论必须重新走 `SourceTag` 降级与账本实证校验。
2. **`ControlIntent`（控制意图）**：子系统向调质总线 / 睡眠调度器 / 稳态控制器提交的"请求改变运行体制"显式意图，必须由仲裁器裁决后生效，**任何模块不得直接改写全局调质或调度状态**。这把 `ErrorMonitoringAuditor` 拉升 5-HT、负荷监控请求加深睡眠等行为纳入可审计通道。

新增两条架构硬协议（并入 v3 四条）：
- **反事实隔离锁**：`CounterfactualBranch` 的派生状态与主干派生状态物理分区，哈希互不影响；
- **控制意图仲裁锁**：调质/节律/预算体制的变更只能由仲裁器消费 `ControlIntent` 后落地，且全部进入 `runManifest` 与重放记录。

## 6. 治理与评测接入（本轮已落地的登记）

- `EXP-13`～`EXP-24`：v3 新模块与卡带实验（时空编码/习惯化、双轨召回、编码特异性、来源与免疫、侧抑制、间隔调度、重构汇编、程序性技能、错误监控、视角水位、VibeCoding 卡带、学术卡带）。
- `EXP-25`～`EXP-30`：v4 扩展（稳态与负荷、节律与微巩固、类比迁移、自传体自我、分形时间索引、元治理与封印）。
- 种子池扩为 **8 套**：新增 `source-immune` / `spacing-compaction` / `procedural-habit`，与既有五池互不相交，`npm run governance:check` 机检。
- `E` 候选：`vibe-coding-bench`（重复踩坑率 / 红线违规率 / Token 压缩比）、`academic-rigor-bench`（引文血缘保真率 / 级联失效捕获率 / 跨论文弱线索发现率）仅登记候选，不升版。

## 7. 修订后路线（mermaid）

```mermaid
timeline
  title ContextPocket-neuro-exp 修订路线（v3 采纳 + v4 扩展）
  section 0.1.x 内核破冰与真实评测
    M0.1.6-0 : v3/生态/v4 方向采纳、EXP-13~30 登记、8 种子池
    M0.1.6-1 : RFC-14 LSM 四层契约 + RFC-15 分层 Merkle D + S6 最小睡眠闭环 + SourceTag 血缘
    M0.1.6-2 : 写入侧（情景块/预测误差/模式分离 + 时空网格 + 习惯化门控）
    M0.1.6-3 : S3 破冰双轮（编码特异性 + 离线桥接/两跳补全 + 熟悉感双轨）
    M0.1.6-4 : 调质总线 + 侧抑制 + 证据缺口 + 错误监控 + 前瞻/预取
    M0.1.7-1 : ATMS 真值网 + 记忆免疫（source-immune 零污染门禁）
    M0.1.7-2 : 资格迹归因 + 再巩固索引 + 间隔/PER 调度
    M0.1.7-3 : Shadow Replay 分层 Diff + 晋升通道 + 重构汇编与稳态控制器预研
    M0.1.8 : Gate 0.1 真实评测执行包（D-09 等通道拍板）
  section 0.2 卡带生态与程序性/协作
    内核 : RFC-16 卡带协议 + C 维治理 + 可复现封印
         : ProceduralSkillCompiler + MemoryImmuneSentinel 完整版
         : 稳态/负荷/节律/微巩固 + 分形时间索引
    首发场景 : VibeCoding 卡带 + CodexBridgeAdapter + vibe-coding-bench
             : 跨 Agent Handoff L0 快照 + Memory DevTools
             : PerspectiveEpistemicLedger + BeliefBranchManager
  section 0.3 学术/类比/自我
    科研 : Academic 卡带 + academic-rigor-bench + SerendipityREMBridge
    高阶 : AnalogicalTransferEngine + NarrativeIdentityWeaver + TemporalSelfModel
         : 契约演化仿真 + 胶囊撤销与同意域 + 隐私衰减
  section 0.4~1.0 联邦与胶囊生态
    长期 : .cpcap 胶囊生态 + CRDT 联邦共享 L3
         : CerebellarForwardPredictor + MemoryPalaceIndex
```

## 8. 本轮新增押注与陷阱（不重复 v2/v3 已有条目）

**三个新押注**：
1. **稳态与节律优先于更多模块**：长周期记忆系统最先死于"无节制巩固与膨胀"，而不是死于"模块不够多"。先把负荷指数与睡眠节律做成一等控制回路。
2. **类比必须走结构映射而非相似度**：跨域创新的可审计路径是关系结构对齐 + 双向证据，不是更大的 embedding。
3. **胶囊生态的前提是供应链安全**：没有撤销、派生证明与同意域的"经验分享"，会把一个人的虚假记忆扩散成所有人的事实。

**三个新陷阱**：
1. **稳态控制器自身过拟合**：若稳态目标区间针对靶场调参，会把系统锁死在剧本分布上；控制器只允许读结构性指标，禁止读剧本标签。
2. **叙事同一性变成自我美化的幻觉**：自传体叙事必须逐句挂 `SourceTag`，任何"当时为什么"的归因若无助记账本支撑，只能标记为假设。
3. **子系统联邦变成新的诸侯割据**：子系统内部微 DAG 不得藏私有状态，所有跨子系统信息必须经黑板原语，否则硬卸载与重放会再次失效。

## 9. 待拍板问题

- **Q1**：RFC-14 是否由"双视图"修订为"LSM 四层温冷物化"（建议：是，L0 纯内存、L1–L3 可重放）？
- **Q2**：RFC-15 分层 Merkle `D_root` 是否拍板（建议：拍板规则，0.1.6-1 才改实现；未拍板前 `D` 不变）？
- **Q3**：原语 7 → 9（`CounterfactualBranch` / `ControlIntent`）是否纳入 K1.1 提案（建议：纳入提案，0.2 才实装）？
- **Q4**：RFC-16 卡带协议与第五维 `C` 是否立项为 0.2 前提（建议：是）？
- **Q5**：`compactionOpsBudget` 与"记忆负荷指数"是否进入巩固摊销指标口径（建议：作为只读遥测先行，不改通过数）？
