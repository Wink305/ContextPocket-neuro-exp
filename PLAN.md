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

## 2. 现状与已交付事实（截至 M0.1.6-2）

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
| M0.1.6-2 | 写入侧 opt-in 基线：`EventBoundarySegmenter`、`PredictionErrorGate`（只调 `encoding_gain`，不阻断落盘）、`PatternSeparator`、`SpacetimeGridEncoder`、`HabituationSensitizationFilter`；接入 opt-in L1/快照物化；`EXP-08`/`EXP-13` `completed_offline` |

### 2.3 实测基线（mock，仅作工程事实）

- 默认 `selfcheck:mock`：68 实例 / 516 臂 / 7588 探针，29/29 不变量，`fetch` 拦截 0；`Neuro-Exp` 1004/1044；S3 standard 12/12、**hard 0/8**（40 条失败探针集中于零稀疏键重合子集）。
- `struct:ablation`（独立池）：19/19 不变量；`Exp-OpenEffect` 1044/1044（依赖显式 `key = value` 共现，**不是语义能力**）；`Exp-CueAnchor` 0pp、`Exp-Reconsolidate` 与默认臂一致。
- `governance:check`：7 profiles、30 EXP、8 池不相交；`manifest L1.0 | D:6d63c1a7 | K1.0 | E(B2.1/S1.4) | R:b0f3808d`；`npm test` 30 个测试文件 155 用例全过（新增 `tests/write-side.test.js` 9 用例）。
- `dualview:ablation`（`dual-view` 独立池，默认 12 实例）：`Neuro-Exp` 134/144（93.1%，S3 hard 2/7×2）；快照诊断 12/12 重放一致、12/12 有效、12/12 账本只读；写侧诊断事件保留 244/244、门控阻断 0、漏记 0、折叠组 22 且首末引用全部匹配、跨语境签名碰撞率 0.25 -> 0（同语境 0.05 -> 0.05，成对离线代理指标）、写侧快照重放/有效/账本只读 12/12；工程不变量 12/12；`fetch` 拦截 0；因不改变在线召回，行为差 0pp。
- **未实现**：`EXP-09`～`EXP-12`、`EXP-14`～`EXP-30` 仍为 `planned`（LSM/S6 与写入侧仅离线物化、快照与只读标注基线，未接入默认召回/在线写入）；RFC-16 等未拍板；真实模型评测未开始。

## 3. 目标架构（v3 主线 + v4 扩展）

### 3.1 三层生态形态

- **微内核（Core Kernel）**：只认通用事件、通用原语与 LSM 四层结构；不知道 `git diff`、也不知道 `DOI`。
- **场景记忆卡带（Memory Cartridge，`cartridge-manifest/v1`，RFC-16 提案，0.2 起）**：声明式包 = 专属领域模块 + 领域受控词表（CON-17）+ 领域 Profile + 领域评测种子池；拔卡带后固定账本重放哈希与"从未安装"一致。
- **宿主协议适配层（Host Adapter）**：只做双向翻译——外部信号（Codex、Git、Zotero 等）→ `memory-event/v1`；内核 L0 工作台 → 宿主格式（动态 `AGENTS.md`/任务简报、MCP Resource、Prompt 片段）。

```mermaid
flowchart TB
  subgraph Hosts["外部宿主与工作流生态"]
    H1["Codex CLI / 异步沙箱 Agent"]
    H2["Vibe Coding IDE / 本地编辑器"]
    H3["学术研究工作台（Zotero / Obsidian / Jupyter）"]
    H4["多 Agent 编排器 / CI / 个人终端"]
  end
  subgraph Adapters["宿主协议适配层（可选独立包）"]
    A1["CodexBridgeAdapter<br/>动态任务简报 + Diff/Test 消化"]
    A2["MCP / Local IPC Daemon<br/>零云依赖本地 Socket / Stdio"]
    A3["GitHook & FileWatcher<br/>分支 / Commit / Revert 捕获"]
    A4["BibTeX / PDF-Span Ingestion<br/>文献元数据与页码哈希切分"]
  end
  subgraph Cartridges["可插拔场景记忆卡带（cartridge-manifest/v1）"]
    C1["卡带 A：VibeCoding & Software Engineering"]
    C2["卡带 B：Academic Research & Discovery"]
    C3["卡带 C：Team / Swarm Shared Memory"]
    C4["卡带 D：Personal Long-Horizon Companion"]
  end
  subgraph Core["ContextPocket 认知微内核（纯 Node ESM · 零依赖）"]
    K1["WAL 不可变审计账本（memory-event/v1）"]
    K2["LSM 四层温冷物化（L0 / L1 / L2 / L3）"]
    K3["十大子系统联邦 + 正交原语 + 4 维调质总线"]
    K4["L/D/K/E(/C) 分层 Merkle 治理引擎"]
  end

  H1 <--> A1
  H2 <--> A2
  H2 <--> A3
  H3 <--> A2
  H3 <--> A4
  H4 <--> A2
  A1 <--> Core
  A2 <--> Core
  A3 <--> Core
  A4 <--> Core
  Cartridges -.->|"声明式挂载：专属模块 + 受控词表 + Profile + 种子池"| K3
  K4 -.->|"硬卸载校验 & 分层哈希隔离"| Cartridges
```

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

**定位类比（记忆即虚拟内存）**：LLM 原生上下文窗口相当于 L1 Cache，L0 工作台是当前驻留页，`DerivedStore`/L1–L3 是 SSD 物化层，不可变账本是冷磁带；工作台编译就是确定性换页（Paging），预取器负责提前换入，侧抑制负责在有限页框内做替换。外置记忆不是"搜索引擎"，而是认知虚拟内存系统。

记忆条目在四层之间的温冷流转与睡眠压缩状态机：

```mermaid
stateDiagram-v2
  [*] --> WAL_Ledger: 写入不可变账本（永久不可改删）
  WAL_Ledger --> L1_Episode: S2 事件边界切分 + 时空网格编码 + 习惯化折叠
  L1_Episode --> L0_Working: S3 在线召回激活（纯内存瞬时视图）
  L0_Working --> L1_Episode: 会话/窗口结束释放（零持久负惩罚）

  L1_Episode --> S6_PriorityQueue: S5 正向反馈写入 DA 资格迹 / 间隔到期
  S6_PriorityQueue --> L2_Compacted: S6 NREM/REM 压缩（Bridge-IR / 微技能）
  L2_Compacted --> L3_Canonical: 高置信度收敛 + ATMS 真值依赖绑定

  L2_Compacted --> Quarantined: MemoryImmuneSentinel 检出跨信任域异常
  L3_Canonical --> Superseded: 新账本事件触发 SUPERSEDES + dirty-bit 级联
  Quarantined --> [*]: 仅隔离派生视图（账本原件不动）
  Superseded --> [*]: 保留审计链，默认召回不可见
```

### 3.4 在线/离线双时钟与睡眠编排

- **在线热路径**：毫秒级、ZERO_LLM、确定性只读；S1 观测/门控 → S2 派生 → S3 双轨召回 → 侧抑制 → S4 编译/审计 → S5 只追加反馈。
- **离线冷路径（S6）**：批次级确定性重算；`SpacingPriorityScheduler`（遗忘临界点 × 预测误差 × DA 资格迹）→ NREM（去噪/折叠/图式/微技能）→ REM（跨情景桥接）→ 资格迹归因与再巩固索引 → 慢视图快照原子切换。
- **v4 节律扩展**：`CircadianSleepOrchestrator` 按写入压力、错误率、记忆负荷指数决定何时进入 NREM/REM/微巩固；`MicroConsolidationSaccade` 在空闲 tick 做有界微压缩。

**全局调制驱动的统一执行流**（单轮在线请求，全程受调质向量约束）：
1. **写入侧**：`PredictionErrorGate`（预测误差）→ `EventBoundarySegmenter`（切分情景块）→ `PatternSeparator`（区分性签名）→ `SpacetimeGridEncoder`（时空坐标）→ 写入 L1（永不阻断落盘）。
2. **召回侧**：熟悉感快轨探针 + 快视图词面/键召回 + 慢视图 `PatternCompleter` 激活扩散 + `ProspectiveIntentBuffer` 条件触发 + `EncodingSpecificityMatcher` 语境对齐。
3. **裁决侧**：`HardFilter`（真值/信任域/跨分支隔离 + `SourceTag` 血缘校验）→ `EpistemicGapDetector` 扫描断裂点 → `LateralInhibitionArbiter` 瞬时侧抑制 → `WorkingMemoryGate` 按信息密度打包。
4. **反馈与巩固侧**：S5 只追加反馈事件（含资格迹锚点）→ 到达睡眠边界后 S6 依次执行 NREM 折叠抽提 → REM 跨情景桥接 → 资格迹归因与再巩固索引 → 慢视图快照原子切换。

### 3.5 双轨召回与 S3 漏斗升级

- **熟悉感快轨（`FamiliaritySketchProbe`）**：O(1) 草图探针（Bloom/Count-Min），只输出"见过程度"标量与 `GateDecision`；识别舌尖效应（高熟悉低回忆 → 放大扩散）与零熟悉（抑制强行拼凑）。
- **回忆慢轨**：倒排 + 编码特异性语境对齐（`EncodingSpecificityMatcher`，与 `PatternSeparator` 闭环）+ 离线桥接图两跳确定性激活扩散（`PatternCompleter`）+ 来源校验。
- **侧抑制（`LateralInhibitionArbiter`）**：当次查询瞬时冗余抑制（MMR 思想），零持久写回。
- **S3 hard 破冰策略**：编码特异性 + 离线抽象桥接"双轮"，配合双轨门控；不引入在线语义向量主链路，`vectorProvider` 保持 `null` 默认。

一次在线查询的"双轨召回 + 调质广播 + 侧抑制 + 出口审计"协作时序：

```mermaid
sequenceDiagram
  participant Q as 查询/上下文输入
  participant NM as 4 维调质总线（EffortRouter）
  participant FAM as FamiliaritySketchProbe（II）
  participant RET as EncodingSpecificity + PatternCompleter（II）
  participant SRC as SourceMonitoringVerifier（III）
  participant LAT as LateralInhibitionArbiter（II）
  participant REC as ReconstructiveAssembler（IV）
  participant ACC as ErrorMonitoringAuditor（VII）
  participant WS as 工作台输出（L0）

  Q->>NM: 计算当前 4 维调质向量（ACh/NE/DA/5-HT）
  NM-->>FAM: 广播调质向量
  NM-->>RET: 广播探索半径（NE）与谨慎度（5-HT）

  Q->>FAM: S3-a 熟悉感 O(1) 探针
  alt 高熟悉 + 低冲突 + M0_REFLEX
    FAM-->>REC: 命中 L2/L3 捷径（GateDecision）
  else 舌尖效应（高熟悉/低回忆）或常规查询
    FAM->>RET: 触发全量回忆 + 放大两跳扩散
    RET->>SRC: 提交候选集（含桥接与语境对齐结果）
    SRC->>LAT: 附带 SourceTag + 过滤越权/隔离节点
    LAT->>REC: 瞬时侧抑制去冗余（不改持久 activation）
  else 零熟悉度
    FAM-->>ACC: 标记未知（抑制强行拼凑，提示调高写入增益）
  end

  REC->>ACC: L3 图式骨架 + L1 差量重构工作台草案
  ACC->>WS: 冲突/截断体检通过 → 输出工作台 + DiagnosticNote + HabitPolicy
```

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

子系统联邦与账本、LSM、总线的关系：

```mermaid
flowchart TB
  subgraph Ledger["不可变审计账本（WAL / 唯一事实源）"]
    WAL["memory-event/v1 JSONL + sha256 哈希链"]
    PJ["Proposal Journal（仅 PARAM_SNAPSHOT / EXTERNAL_NONDET）"]
  end
  subgraph LSMF["LSM 四层温冷物化（可由 WAL 完全重放）"]
    L0["L0 MemTable：工作记忆槽位 / 前瞻意图 / 瞬时缓存"]
    L1["L1 Immutable SSTable：高保真情景块 + 时空网格坐标"]
    L2["L2 Compacted SSTable：Bridge-IR 桥接图 + 程序性微技能"]
    L3["L3 Canonical Lattice：稳定语义图式 + ATMS 真值网 + 视角向量"]
  end
  subgraph Bus["全局控制与通信平面"]
    NM["4 维调质总线（ACh / NE / DA / 5-HT 只读广播）"]
    BB["类型化黑板（正交输出原语）"]
    ARB["ProposalArbiter + 静态因果时钟检环器"]
  end
  subgraph Fed["十大自治记忆子系统联邦"]
    S_ENC["I. 时空编码与抗干扰"]
    S_RET["II. 双轨召回与语境对齐"]
    S_IMM["III. 来源监控 / 真值免疫与授权"]
    S_SLP["IV. LSM 睡眠压缩与重构"]
    S_PRC["V. 程序性技能与前向预测"]
    S_SOC["VI. 社会认知与多视角"]
    S_MET["VII. 元认知自省与空间索引"]
    S_HOM["VIII. 稳态与节律控制（v4）"]
    S_ANA["IX. 类比迁移与自传体自我（v4）"]
    S_GOV["X. 元治理与架构自省（v4）"]
  end

  WAL -->|"S1-S2 增量物化"| L1
  L1 -->|"S6 NREM/REM Compaction"| L2
  L2 -->|"S6 图式收敛与真值校验"| L3
  L1 -->|"S3 双轨召回预热"| L0
  L2 --> L0
  L3 --> L0
  Fed <-->|"只读订阅 / 发射原语"| BB
  NM -->|"单向调制广播"| Fed
  BB --> ARB
  ARB -->|"S4 编译输出"| L0
  PJ -.->|"确定性参数快照"| Fed
```

## 4. 模块矩阵（按子系统）

```mermaid
mindmap
  root(("ContextPocket v3/v4<br/>十大记忆子系统"))
    I. 时空编码与抗干扰
      SpacetimeGridEncoder["SpacetimeGridEncoder（网格/时间细胞）"]
      HabituationSensitizationFilter["HabituationSensitizationFilter（习惯化/敏感化）"]
      base1["底座：PredictionErrorGate / EventBoundarySegmenter / PatternSeparator"]
    II. 双轨召回与语境对齐
      FamiliaritySketchProbe["FamiliaritySketchProbe（熟悉感/回忆分离）"]
      EncodingSpecificityMatcher["EncodingSpecificityMatcher（编码特异性）"]
      LateralInhibitionArbiter["LateralInhibitionArbiter（瞬时侧抑制）"]
      base2["底座：PatternCompleter / WorkingMemoryGate"]
    III. 来源监控/真值免疫与授权
      SourceMonitoringVerifier["SourceMonitoringVerifier（来源血缘）"]
      MemoryImmuneSentinel["MemoryImmuneSentinel（适应性免疫隔离）"]
      ConsentScopeToken["ConsentScopeToken / 胶囊撤销 / 隐私衰减（v4）"]
      base3["底座：AssumptionDependencyGraph（ATMS）"]
    IV. LSM 睡眠压缩与重构
      SpacingPriorityScheduler["SpacingPriorityScheduler（间隔效应/PER）"]
      ReconstructiveMemoryAssembler["ReconstructiveMemoryAssembler（图式+差量）"]
      base4["底座：SchemaExtractor / CrossEpisodeLinker / EligibilityTrace"]
    V. 程序性技能与前向预测
      ProceduralSkillCompiler["ProceduralSkillCompiler（基底节微技能 JIT）"]
      CerebellarForwardPredictor["CerebellarForwardPredictor（小脑前向模型）"]
      base5["底座：ProspectiveIntentBuffer / TrajectoryPrefetcher"]
    VI. 社会认知与多视角
      PerspectiveEpistemicLedger["PerspectiveEpistemicLedger（心理理论/版本向量）"]
      base6["底座：BeliefBranchManager（0.2）"]
    VII. 元认知自省与空间索引
      ErrorMonitoringAuditor["ErrorMonitoringAuditor（前扣带冲突审计）"]
      MemoryPalaceIndex["MemoryPalaceIndex（位置细胞/有界拓扑）"]
      base7["底座：EpistemicGapDetector"]
    VIII. 稳态与节律控制（v4）
      HomeostaticPlasticityController["HomeostaticPlasticityController（突触稳态缩放）"]
      AllostaticLoadMonitor["AllostaticLoadMonitor（记忆负荷指数）"]
      CircadianSleepOrchestrator["CircadianSleepOrchestrator（昼夜/超日节律）"]
      MicroConsolidationSaccade["MicroConsolidationSaccade（空闲微巩固）"]
    IX. 类比迁移与自传体自我（v4）
      AnalogicalTransferEngine["AnalogicalTransferEngine（结构映射 SME）"]
      NarrativeIdentityWeaver["NarrativeIdentityWeaver（自传体叙事）"]
      TemporalSelfModel["TemporalSelfModel（时间自我）"]
      FractalTimescaleIndexer["FractalTimescaleIndexer（分形时间索引）"]
    X. 元治理与架构自省（v4）
      ArchitectureFitnessLedger["ArchitectureFitnessLedger（模块帕累托账本）"]
      ContractEvolutionSimulator["ContractEvolutionSimulator（RFC 升级预演）"]
      CartridgeReproducibilitySeal["CartridgeReproducibilitySeal（卡带可复现封印）"]
```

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

**明确延后 / 长期愿景（保留自外部回复，不得提前塞进 0.1.x 主干）**：

| 模块/方向 | 来源 | 处理 |
|---|---|---|
| `Token Auctioneer`（注意力拍卖行，边际信息增益/Token 竞价 + 多样性递减税） | A | 延后：需改 S4 编译器与预算口径，0.2 之后；先以 `WorkingMemoryGate` + 瞬时侧抑制替代 |
| `Epistemic Git`（认知多分支信念引擎，MVCC 式互斥分支共存） | A | 延后：与 0.2 `BeliefBranchManager` / CoW 分支合并 |
| `Synaptic Pruner`（突触剪枝，基于信息熵的主动遗忘与折叠） | A | 部分采纳：仅派生层折叠摘要节点并保留溯源，不删账本；与 `HabituationSensitizationFilter` / `SchemaExtractor` 合并 |
| `Cognitive Immune Sandbox`（免疫沙箱"观察态→交叉印证→脱敏转正"） | A | 部分采纳：现有信任域 + `MemoryImmuneSentinel` 覆盖大半；"观察态转正"需 RFC 修正案 |
| `Dream-Replay`（反事实梦境压测） | A | 长期愿景：仅经 `CounterfactualBranch` 隔离通道 |
| `Memory Pathologist`（记忆病理学家，回声室/概念漂移/局部过拟合巡检） | A | 长期愿景：与 `AllostaticLoadMonitor`（v4）合并为记忆健康度巡检 |
| `Cognitive Prefetcher` / `Surprise Gate` / `Epistemic Hole Detector` | A | 已分别并入 `TrajectoryPrefetcher` / `PredictionErrorGate` / `EpistemicGapDetector` |
| 五种原语 `Evidence/Constraint/Compression/Uncertainty/ResourceBid` | A | 已被 7 种正交原语取代（`ResourceBid` 随 Token Auctioneer 延后） |
| `PreferenceDriftTracker`（偏好漂移追踪，区分一次性要求与长期偏好变迁） | D | 长期愿景（个人长周期卡带 D）：时间加权窗口 + `SUPERSEDES` 软演进 |

**RFC-13 微型模型落位**（只做人脑局部微回路，绝不做通用 embedding）：S1 惊奇度打分（<0.5ms）、S3 跨槽位特征交互重排、S6 情景边界切分与桥接边预测/受控抽象槽位分类；在线只读、权重快照入 `D` 指纹、重放不训练、必须与同模块启发式版正面对比。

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

```mermaid
timeline
  title ContextPocket-neuro-exp 演进路线（v3 主体 + 生态 + v4 扩展）
  section 0.1.x 内核破冰与真实评测
    M0.1.6-0 : 方向采纳（v3/生态/v4）、EXP-13~30、8 种子池、PLAN 重构
    M0.1.6-1 : RFC-14 LSM 四层 + RFC-15 分层 Merkle D + S6 最小睡眠闭环 + SourceTag
    M0.1.6-2 : 写入侧（情景块 / 预测误差 / 模式分离 + 时空网格 + 习惯化）
    M0.1.6-3 : S3 破冰（编码特异性 + 离线桥接两跳 + 熟悉感双轨）
    M0.1.6-4 : 调质总线 + 侧抑制 + 证据缺口 + 错误监控 + 前瞻/预取
    M0.1.7-1 : ATMS 真值网 + 记忆免疫（source-immune 零污染）
    M0.1.7-2 : 资格迹归因 + 再巩固索引 + 间隔/PER 调度
    M0.1.7-3 : Shadow Replay 分层 Diff + 晋升通道 + 重构汇编/稳态预研
    M0.1.8 : Gate 0.1 真实评测执行包（D-09 等通道拍板）
  section 0.2 卡带生态与程序性/协作
    内核与协议 : RFC-16 卡带协议 + C 维治理 + 可复现封印
             : ProceduralSkillCompiler + MemoryImmuneSentinel 完整版
             : 稳态/负荷/节律/微巩固 + 分形时间索引
    首发场景 : VibeCoding 卡带 + CodexBridgeAdapter + vibe-coding-bench
             : 跨 Agent Handoff L0 快照 + Memory DevTools
             : PerspectiveEpistemicLedger + BeliefBranchManager
  section 0.3 学术/类比/自我
    科研 : Academic 卡带 + academic-rigor-bench + SerendipityREMBridge
    高阶 : AnalogicalTransferEngine + NarrativeIdentityWeaver + TemporalSelfModel
         : 契约演化仿真 + 胶囊撤销/同意域/隐私衰减
  section 0.4~1.0 联邦与胶囊生态
    长期 : .cpcap 胶囊生态 + CRDT 联邦共享 L3
         : CerebellarForwardPredictor + MemoryPalaceIndex
```

### 6.1 当前位置

`M0.1.6-2` 已完成（写入侧 opt-in 基线：`EventBoundarySegmenter`、`PredictionErrorGate`、`PatternSeparator`、`SpacetimeGridEncoder`、`HabituationSensitizationFilter` 与 L1/快照 opt-in 接线，`EXP-08`/`EXP-13` 离线完成，本地提交）。下一步为 `M0.1.6-3`（S3 破冰：编码特异性 + 离线桥接/两跳补全 + 熟悉感双轨）。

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

**0.2 三条战略定力**：
1. **先打穿 Vibe Coding + Codex**：软件工程场景有天然确定性验证器（编译器、单测、Git Diff、Linter），S5 反馈质量最高、标注成本最低，最容易跑出"外置记忆显著击败长窗口"的硬核实证。
2. **卡带必须克制**：每个卡带只做 4～6 个核心痛点模块，逐一在专属靶场消融；打不过静态 `AGENTS.md` 或简单 BM25 的模块直接淘汰，拒绝"全能大包"。
3. **坚守本地离线与可审计底线**：WAL 永远留在本地文件系统，所有决策可重放、可解释、可一键卸载，不做云端黑盒记忆服务。

`CodexBridgeAdapter` 的任务前编译与执行回流闭环：

```mermaid
sequenceDiagram
  participant Dev as 开发者 / 编排器
  participant CB as CodexBridgeAdapter
  participant CP as ContextPocket 内核（VibeCoding 卡带）
  participant Codex as Codex 沙箱执行器

  Dev->>CB: 派发任务（Task 描述 + 目标分支 + 改动范围）
  CB->>CP: S3 双轨召回（携带分支/文件路径/AST 符号语境）
  CP-->>CB: 返回 L0 工作台包（架构红线 + 失败伤疤 HabitPolicy + 关联文件桥接 + 意图状态）
  CB->>Codex: 动态编译本次任务专属 TASK_BRIEF.md（或注入 AGENTS.md 局部块）
  Note over CB,Codex: 严格受控于 budgetTokens，零冗余历史废话

  Codex->>Codex: 沙箱内编码、跑测试、生成 Git Diff
  Codex-->>CB: 返回执行结果（Diff + Test Log + 失败重试轨迹 + 最终状态）

  CB->>CP: S1/S2 确定性消化写入 WAL 账本
  Note over CB,CP: 成功路径 → S5 正向资格迹（DA）<br/>失败/回滚路径 → EditFailureScarIndex<br/>新架构约定 → ArchitectureDecisionPin

  opt 空闲期 / 夜间批量任务
    CB->>CP: 触发 S6 睡眠压缩（NREM 提炼仓库微技能 / REM 发现跨模块共变更规律）
  end
```

### 6.4 0.3（前提：Gate 0.2 通过）

- **学术卡带**（引文血缘零幻觉硬门槛、假设-证伪级联、`SerendipityREMBridge`、`academic-rigor-bench`）。
- **高阶认知**：`AnalogicalTransferEngine`、`NarrativeIdentityWeaver`、`TemporalSelfModel`、契约演化仿真、胶囊撤销/同意域/隐私衰减。
- **保留旧 0.3 方向**：受控记忆钻取（MemoryMMU 原语 + `maxMemoryCalls` 防死循环 + TOC 地图），在同等常驻预算下复杂多跳成功率提升 ≥5% 才成立。

### 6.5 0.4～1.0（长期愿景）

`.cpcap` 胶囊生态（派生证明 + 撤销 + 授权）、多 Agent CRDT 联邦共享 L3、`CerebellarForwardPredictor`、`MemoryPalaceIndex`、`PreferenceDriftTracker`（个人长周期偏好漂移追踪）、反事实梦境压测与记忆病理学家（仅经 `CounterfactualBranch` 隔离通道）。

生态扩展版图：

```mermaid
mindmap
  root(("ContextPocket 未来扩展版图"))
    VibeCoding & Codex
      动态 AGENTS.md / 任务简报编译器
      失败伤疤与回滚记忆
      Git 分支记忆叠加层
      并行沙箱防撞车锁
      可重放 AI 编程黑匣子
    学术研究
      DOI/页码级严格引文血缘
      ATMS 假设-证伪级联账本
      REM 跨学科灵感梦境桥接
      审稿人认知视角隔离
      实验复现与参数记忆
    多 Agent 与团队记忆
      CRDT 联邦共享语义格
      个人私有 L0 + 团队只读 L3
      跨 Agent Handoff 交接快照
    个人长周期数字孪生
      PreferenceDriftTracker（偏好漂移追踪）
      遗忘曲线主动回顾（间隔效应）
      本地加密分域隐私保险箱
    记忆可观测性与调试器
      Memory DevTools（时间旅行重放 UI）
      工作台归因热力图（谁占了 Token）
      Shadow Replay 自动回归门禁
    记忆胶囊生态
      .cpcap 只读记忆胶囊（脱敏 + Merkle 签名）
      派生证明 + 撤销注册表 + ConsentScopeToken
```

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
- **Q6**：`PredictionErrorGate` 永久限定为不影响落盘？**已在 M0.1.6-2 按既定硬约束实现：是**（只影响 `encoding_gain`，固定 `writeAllowed=true`，不阻断落盘；见 `docs/16`）。
- **Q7**：Bridge Graph 落在 L2 派生层还是独立只读快照文件？（建议：L2 派生层，随分层指纹）
- **Q8**：涉及微型模型的 EXP 是否全部按 RFC-13 登记 `tinyModel` 并披露参数数？（建议：是）

## 11. 文档地图与修订沿革

- **当前总规划**：本文件。
- **架构依据**：`docs/13-architecture-v3-ecosystem-v4-expansion.md`（v3/v4 当前）；`docs/12-architecture-direction-v2.md`（v2 评审记录，双视图已被 LSM 四层继任）。
- **治理**：`docs/10-chronicle-matrix-governance.md`；向量契约 `docs/11-rfc-04-vector-provider-amendment.md`；RFC-14 `docs/14-rfc-14-lsm-four-layer.md`；RFC-15 `docs/15-rfc-15-layered-merkle.md`；写入侧基线 `docs/16-write-side-encoding.md`。
- **沿革**：2026-12-30 M0.1.6-1 —— 拍板 Q1/Q2 为是；完成 RFC-14/15、LSM 四层离线物化、S6 最小睡眠闭环、分层 Merkle、SourceTag 原语、dual-view 对照脚本与单测；`EXP-07` 更新为 `completed_offline`；第 2/6/10 节同步，未追加修订节。
- **沿革**：2026-12-30 M0.1.6-2 —— 完成写入侧 opt-in 模块（情景边界切分、预测误差门控只调 `encoding_gain` 不阻断落盘、模式分离上下文签名、多尺度逻辑时空网格、习惯化折叠与敏感化）、L1/快照 opt-in 接线、`tests/write-side.test.js` 9 用例与 `dual-view` 池成对写侧诊断；`EXP-08`/`EXP-13` 更新为 `completed_offline`；新增 `docs/16-write-side-encoding.md`；第 2/6/10/11 节同步，未追加修订节。
- **0.1 契约与历史评审**：`docs/00`～`docs/09`；旧规划存档 `references/2026-12-30-plan-legacy.md`；外部咨询与提示词存档 `references/`。
- **关键推翻点**：① 在线语义向量主线 → 离线桥接 + 在线两跳扩散；② 快/慢双视图 → LSM 四层；③ 扁平插件 → 子系统联邦 + 正交原语；④ 单一内核 → 微内核 + 卡带 + 宿主适配器；⑤ 固定 S6 批次 → 间隔/PER + 稳态与节律调度；⑥ Gate 0.1 真实评测执行包 → `M0.1.8`。

### 11.1 四份外部架构回复的采纳映射（防遗失清单）

| 回复 | 主体内容 | 在 PLAN 中的落点 | 未采纳/延后去向 |
|---|---|---|---|
| A：Cognitive Memory OS & Sleep Compiler（激进版） | 三平面双时钟微内核、离线 AOT 编译、认知回路 DAG、认知 MMU、Bridge-IR、Synaptic Pruner、ATMS、Epistemic Git、Immune Sandbox、Surprise Gate、Cognitive Prefetcher、Token Auctioneer、Epistemic Hole Detector、Memory Pathologist、平行派生宇宙、L/D/K/E 类型系统、晋升通道、反事实梦境 | 3.2/3.3（微内核与 LSM）、3.4（双时钟）、3.6（原语）、4（模块矩阵与延后表）、5（Shadow Replay/晋升）、6.5（长期愿景） | Token Auctioneer、Epistemic Git、Dream-Replay、Memory Pathologist 延后；拒绝微型模型当通用 embedding 与在线 LLM 语义猜测 |
| B：互补学习双存储 + 双时钟 + 全局调制（CLS 去营销版） | 快/慢双视图、双时钟、全局调制向量、声明式 DAG、五种正交原语、14 个脑机制模块、统一执行流、微型模型落位、内容寻址快照、Shadow Replay、E 三诊断指标 | 3.3（双视图已升级为 LSM 四层）、3.4（执行流）、3.6/3.7（原语与调质）、4（模块与微型模型落位）、5（E 候选指标） | 双视图被 LSM 四层继任；ATMS 放 M0.1.7-1；BeliefBranchManager 放 0.2 |
| C：v3 LSM 分层认知内核与子系统联邦 | LSM 四层、熟悉感/回忆双轨、7 原语（SourceTag/HabitPolicy）、4 维调质总线、7 子系统联邦、14 个新模块、四条硬协议、RFC-15 模块版本与分层 Merkle、3 个新种子池、分层 Diff 归因、晋升 source-immune 门禁 | 3.2/3.3/3.5/3.6/3.7/3.8 及对应全部 mermaid 图、4（模块矩阵）、5（治理）、6.2（里程碑）、7（Kill Criteria） | PerspectiveEpistemicLedger、CerebellarForwardPredictor、MemoryPalaceIndex 保持后期；陷阱并入第 9 节 |
| D：微内核 + 场景卡带 + 宿主适配层（生态扩展） | 三层解耦、cartridge-manifest/v1、VibeCoding 6 模块、CodexBridgeAdapter、学术 5 模块、.cpcap、Memory DevTools、PreferenceDriftTracker、Handoff、C 维治理、场景靶场、三条战略定力、v0.2～v1.0 路线 | 3.1（生态图）、4（卡带模块）、5（C 维与靶场候选）、6.3（首发与战略定力、Codex 闭环图）、6.4（学术）、6.5（扩展版图 mindmap） | 卡带/适配器不进入 0.1.x 主干；胶囊须先具备派生证明/撤销/授权 |

补充说明：四篇回复中的 ASCII 图（A/B）已统一改绘为 mermaid；C/D 的 mermaid 图已按采纳口径（十大子系统、九原语、含 v4 扩展）收录进第 3、4、6 节。
