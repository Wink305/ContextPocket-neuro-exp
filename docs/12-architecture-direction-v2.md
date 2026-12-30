# 架构方向 v2（2026-12-30 采纳）：互补学习双视图、双时钟与声明式认知回路

文档状态：2026-12-30 采纳（M0.1.5-6 收口）。本文件是 `PLAN.md` 第 10 节路线图的**修订补充**；与 `PLAN.md` 冲突处以 `PLAN.md` 已拍板硬约束为准，路线顺序以本文件为准。
适用范围：`ContextPocket-neuro-exp` 0.1.x 之后的模块架构与里程碑规划。

## 1. 来源与评审结论

本轮评审两份外部架构回复：

- **回复 A（激进版）**：`Cognitive Memory OS`、夜间编译器、ATMS 真值网、认知 Git、认知 MMU、注意力拍卖行、平行派生宇宙、达尔文晋升等；
- **回复 B（去营销化版）**：互补学习系统（CLS）快慢双视图、在线/离线双时钟、全局调制总线、声明式 DAG 回路、五种正交输出原语，以及以脑机制为原型的模块清单。

**结论**：以回复 B 为架构主干，吸收回复 A 中不破坏确定性边界的部分（内容寻址快照、Shadow Replay、晋升通道、Bridge-IR、突触剪枝、免疫沙箱、空洞检测）；回复 A 中会破坏 0.1 账本/派生语义或引入不可审计权重的部分延后或拒绝。**推翻旧规划中“以在线语义向量 + 非对称因果桥接为 M0.1.5-6 主线”的设定**：语义倒溯改为“离线抽象桥接索引 + 在线两跳确定性图扩散”为主线，`vectorProvider` 保持 `null` 默认，仅作可选检索通道与契约。

## 2. 采纳总表

| 方向 | 来源 | 结论 | 处理方式 |
|---|---|---|---|
| 互补学习双视图：快视图（情景索引）/ 慢视图（语义图式与真值网） | B | 采纳 | 需 RFC-14 修正案；慢视图只读离线快照，两者均可由账本重放 |
| 在线/离线双时钟 | B | 采纳 | 复用现有虚拟时钟与睡眠边界；S6 拆为 NREM / REM 两道确定性 Pass |
| 全局调制向量（`encode_vs_retrieve`、`exploration_radius`、`uncertainty_tolerance`、`conflict_strictness`） | B | 采纳 | 现在可做：扩展 `EffortRouter` 只读输出，不改变 `budgetTokens` 语义 |
| 声明式 DAG 认知回路（S1–S6 退化为 tick，启动期静态检环） | B | 采纳 | 分两步：先做只读 DAG 校验器与依赖声明，再替换调度；需 RFC 修正案 |
| 五种正交输出原语（`GateDecision` / `GraphPatch` / `HardFilter` / `CandidateSet` / `DiagnosticNote`） | B | 部分采纳 | 新模块按原语输出；现有 `rerank_score_delta` / `propose_candidate_injection` 保留并做映射，不推翻 Arbiter |
| 内容寻址快照与增量重放（快照携带 `(L, D, K)` 头部） | A/B | 采纳 | 现在可做：快照元数据与失效校验，不改账本 |
| Shadow Replay 多视图对照 | A/B | 采纳 | 现在可做：同账本并行挂载主干/实验视图，输出派生哈希分歧、召回集合对称差、成本差 |
| 晋升通道 `shadow → canary → candidate → trunk` | A | 采纳 | 长期规则先写入治理；实现放在 0.1.7 之后 |
| 预测误差门控 `PredictionErrorGate` | B | 采纳（限权） | **只允许影响 `encoding_gain` / 排序 / 激活权重，禁止阻断落盘**（遵守 0.1 Kill Criteria） |
| 情景边界切分 `EventBoundarySegmenter` | B | 采纳 | 复用 M0.1.5-4 `event-structure.js` 升级为情景块底座 |
| 模式分离 `PatternSeparator` | B | 采纳 | 现在可做：写入期注入区分性上下文签名，不删改事件 |
| 模式补全 `PatternCompleter` | B | 采纳 | 需重构：S3 两跳确定性激活扩散，依赖离线桥接图 |
| 工作记忆门控 / 侧抑制 `WorkingMemoryGate` | B | 部分采纳 | 先做 S3 候选冗余抑制；S4 编译器改造需 RFC 修正案 |
| 前瞻记忆悬挂表 `ProspectiveIntentBuffer` | B | 采纳 | 现在可做：轻量 `Condition → Pointer` 表，触发时高优先级拉入 |
| 轨迹预取 `TrajectoryPrefetcher` | B | 采纳 | 现在可做：只预热候选集，不改变召回判定语义 |
| NREM 折叠与图式抽提 `SchemaExtractor` | B | 部分采纳 | 派生层摘要节点必须保留指向原情景块与账本事件的溯源指针；不删账本 |
| REM 跨情景桥接 `CrossEpisodeLinker` / Bridge-IR | A/B | 采纳（核心） | 离线抽象槽位 + 因果前后继边，独立种子池 `dual-view` |
| 资格迹延迟归因 `EligibilityTraceConsolidator` | B | 采纳 | S5 只追加只读反馈事件，归因全部在 S6 确定性重放完成；只做正向巩固 |
| 真值依赖网 `AssumptionDependencyGraph`（ATMS） | A/B | 延后 | 需 RFC 修正案（改动 `dirty-bit` 级联语义），放 M0.1.7 |
| 多视角信念分支 `BeliefBranchManager` | A/B | 延后 | 与 `PLAN.md` 5.4 前瞻一致，放 0.2 |
| 再巩固索引 `ReconsolidationIndexer` | B | 采纳 | 在 `Exp-Reconsolidate` 建议层基础上升级为离线索引键追加 |
| 证据缺口检测 `EpistemicGapDetector` | A/B | 采纳 | 现在可做：扩展现有只读 FOK，输出结构化缺失证据清单 |
| 突触剪枝 `Synaptic Pruner` | A | 部分采纳 | 只折叠派生层摘要节点，保留溯源，不删账本 |
| 认知免疫沙箱 | A | 部分采纳 | 现有信任域已覆盖大半；“观察态转正”需 RFC 修正案 |
| 注意力拍卖行 `Token Auctioneer` | A | 延后 | 需改 S4 编译器与预算口径，放 0.2 之后 |
| 认知 Git / Epistemic Git | A | 延后 | 与 0.2 CoW 分支规划合并 |
| 反事实梦境压测 / 记忆病理学家 | A | 长期愿景 | 0.3 之后 |
| 微型模型当通用 embedding 训练 | A/B | **拒绝** | 违反 RFC-13 定位与 D-09，明确列为反模式 |
| 在线期 LLM 语义猜测 / 随机神经网络衰减 | A/B | **拒绝** | 破坏确定性、可重放与可审计边界 |

## 3. 新架构骨架

```text
==============================================================================
             [ 运行时治理层 Governance Runtime ]
  L/D/K/E 契约校验 | Shadow Replay 多视图对照 | 预算与成本核算
==============================================================================
                                  │
      ┌───────────────────────────┴───────────────────────────┐
      ▼                                                       ▼
┌─────────────────────────────────┐     ┌─────────────────────────────────┐
│  ONLINE CLOCK（在线热路径）      │     │  OFFLINE CLOCK（S6 睡眠巩固）    │
│  毫秒级 · ZERO_LLM · 确定性只读  │     │  批次级 · 确定性重算与蒸馏        │
├─────────────────────────────────┤     ├─────────────────────────────────┤
│ 1. 预测误差门控 & 情景块切分     │     │ 1. NREM：去噪/折叠/图式抽提      │
│ 2. 模式分离写入（情景索引）      │     │ 2. REM：跨情景桥接图（Bridge-IR）│
│ 3. 模式补全召回（情景+语义双路） │◄───►│ 3. 资格迹归因与再巩固索引更新     │
│ 4. 工作记忆门控与上下文编译      │ 快照 │ 4. 慢视图快照原子切换            │
│ 5. 资格迹标记（S5 只追加反馈）   │ 切换 │                                 │
└───────────────┬─────────────────┘     └───────────────┬─────────────────┘
                │                                       │
     ┌──────────┴──────────┐                 ┌──────────┴──────────┐
     ▼                     ▼                 ▼                     ▼
┌───────────────────────────┐         ┌───────────────────────────┐
│ 快视图：情景记忆索引       │         │ 慢视图：语义图式与真值网   │
│ （高保真 · 强隔离 · 按块） │         │ （低冗余 · 跨情景 · 带依赖）│
└─────────────┬─────────────┘         └─────────────┬─────────────┘
              └──────────────────┬──────────────────┘
                                 ▼
==============================================================================
          [ 微内核层 Immutable Ledger Kernel ]
  memory-event/v1 哈希链账本 | 确定性重放引擎 | 信任域与权限内核
==============================================================================
```

## 4. 新模块矩阵（工程化命名）

| 模块 | 时钟域 / 插槽 | 成本级别 | 成熟度 | 关联 EXP |
|---|---|---|---|---|
| `PredictionErrorGate` | Online / S1 只读观测 | `ZERO_LLM` 或微型模型 | 现在可做 | EXP-08 |
| `EventBoundarySegmenter` | Online / S2 派生 | `ZERO_LLM` | 现在可做 | EXP-08 |
| `PatternSeparator` | Online / S2 派生 | `ZERO_LLM` | 现在可做 | EXP-08 |
| `PatternCompleter` | Online / S3 召回补全 | `ZERO_LLM` | 需重构 | EXP-09 |
| `WorkingMemoryGate` | Online / S3 侧抑制（S4 延后） | `ZERO_LLM` | 部分采纳 | EXP-10 |
| `ProspectiveIntentBuffer` | Online / S3 触发 | `ZERO_LLM` | 现在可做 | EXP-10 |
| `TrajectoryPrefetcher` | Online / S5 后预热 | `ZERO_LLM` | 现在可做 | EXP-10 |
| `SchemaExtractor`（NREM） | Offline / S6 | `ZERO_LLM` / 微型模型 | 部分采纳 | EXP-07 |
| `CrossEpisodeLinker`（REM / Bridge-IR） | Offline / S6 | `ZERO_LLM` / 微型模型 | 核心采纳 | EXP-09 |
| `EligibilityTraceConsolidator` | Offline / S6（S5 只追加反馈） | `ZERO_LLM` | 现在可做 | EXP-11 |
| `ReconsolidationIndexer` | Offline / S6 | `ZERO_LLM` | 现在可做 | EXP-11 |
| `EpistemicGapDetector` | Online / S4 诊断槽 | `ZERO_LLM` | 现在可做 | EXP-10 |
| `AssumptionDependencyGraph`（ATMS） | Offline / S2 慢视图 | `ZERO_LLM` | 需重构 | EXP-12 |
| `BeliefBranchManager` | Offline / S2 慢视图 | `ZERO_LLM` | 延后（0.2） | — |

## 5. 里程碑路线（修订后，取代旧 M0.1.5-6 之后的规划）

- **M0.1.5-6（进行中，收口）**：`vector-provider/v1` 契约与离线参考实现 `offline-lexical-hash@0.1.0`、RFC-04/RFC-13 修正案草案、架构方向 v2 收口（本文件）、`EXP-06`～`EXP-12` 登记、`dual-view` 独立种子池。
- **M0.1.6-1 双视图契约与 S6 最小睡眠闭环**：RFC-14 修正案提案（快视图 / 慢视图拆分、`D` 指纹是否拆 `D_fast`/`D_slow`）；慢视图只读快照与原子切换；内容寻址快照头 `(L, D, K)`；增量重放。
- **M0.1.6-2 情景块底座与写入侧**：`EventBoundarySegmenter` 升级（复用 `event-structure.js`）；`PredictionErrorGate`（只调 `encoding_gain` / 排序，禁止阻断落盘）；`PatternSeparator` 区分性上下文签名。
- **M0.1.6-3 离线桥接图与在线模式补全**：`CrossEpisodeLinker`（REM，受控抽象槽位 + 因果前后继边）写入慢视图 Bridge Graph；`PatternCompleter` 在 S3 做两跳确定性激活扩散；独立种子池 `dual-view`；目标：`S3 hard` 零键重合从 `0/8` 实质破冰（如实报告，不刷分）。
- **M0.1.6-4 全局调制与工作记忆门控**：`EffortRouter` 输出全局调制向量；`WorkingMemoryGate` 做 S3 候选冗余抑制；`EpistemicGapDetector` 扩 FOK；`ProspectiveIntentBuffer` 与 `TrajectoryPrefetcher`。
- **M0.1.7-1 真值依赖网**：`AssumptionDependencyGraph`（ATMS 轻量版）RFC 修正案与实现，替换粗暴 `dirty-bit` 级联（EXP-12）。
- **M0.1.7-2 资格迹归因与再巩固索引**：`EligibilityTraceConsolidator`、`ReconsolidationIndexer`（EXP-11）。
- **M0.1.7-3 Shadow Replay 与晋升通道**：同账本多视图对照、派生哈希分歧/召回对称差/成本差遥测；`shadow → canary → candidate → trunk` 规则落地。
- **M0.1.8 Gate 0.1 真实评测执行包**：等通道，按 `D-09` 由测试阶段拍板 `baseURL`/`model`/`apiKeyEnv`；本仓库不预置任何密钥或网络调用。
- **0.2 / 0.3**：保留 `PLAN.md` 10.3 / 10.4 的 Gate 前提与交付方向；`BeliefBranchManager`、`Token Auctioneer`、`Epistemic Git` 并入 0.2 候选。

**被推翻/修正的旧规划**：

1. 旧 `M0.1.5-6` 以“在线语义向量 + 非对称因果桥接模块 `Exp-SemanticBridge`”为主线 → 改为“离线抽象桥接 + 在线两跳图扩散”，不再建设在线语义向量主链路；
2. 旧“M0.1.5-7 Gate 0.1 真实评测执行包” → 顺延为 `M0.1.8`，中间插入 `M0.1.6` / `M0.1.7` 架构预研；
3. 旧“单层 `DerivedStore` 一以贯之” → 改为快/慢双视图（需 RFC-14，未拍板前不改现有实现）。

## 6. 治理与评测接入

- **D 指纹**：建议新增 `derivedViews`（`fast` / `slow`）与快照头 `(L, D, K, sleep_epoch)` 的绑定；在 RFC-14 拍板前，现有 `D` 计算保持不变，避免破坏已提交指纹。
- **新种子池**：`dual-view`（`s1:14000, s2:24000, s3:34000, x1:44000, x2:44100`），与 `gate01` / `router-diagnostic` / `structure-ablation` / `semantic-bridge` 互不相交。
- **E 维度新增诊断指标提案**（不擅自升 `E`，先登记为候选，升版须走 `E` 锚点重跑）：巩固压缩比 vs 细节损失率、模式分离度 vs 召回泛化率、缺口识别准确率 vs 过度弃答率。
- **预算**：离线巩固计算量纳入现有巩固摊销指标；S3 查询期模块遵守 `[-0.25, +0.25]` 截断与 `USER_VERIFIED`/`SYSTEM_REDLINE` 保护。

## 7. 押注与陷阱

**三个押注**：

1. 把语义倒溯拆为“离线抽象框架对齐 + 在线两跳图扩散”，不在查询期做昂贵语义猜测；
2. 用“资格迹 + 睡眠期再巩固”做长周期信用分配，在线期不做权重回流；
3. 把“情景块（Episode）”与“证据缺口感知（Gap Detection）”做成一等公民。

**三个陷阱**：

1. 仿脑沦为强行拟人：所有机制必须是确定性、可重放、可消融的离散算法或轻量快照；
2. 慢视图过度压缩导致不可逆失真：折叠节点必须保留溯源指针，允许按需下钻回原情景块；
3. 忽略睡眠巩固摊销成本：按情景块增量巩固，禁止每次微小改动全量重编译。

**Goodhart 警示**：`Exp-OpenEffect` 40/40 依赖显式 `key = value` 共现，不能当作语义能力；宁可要一个初期得分一般但机制可泛化的 Bridge-IR 原型，也不为刷高 68 个确定性剧本写特化捷径。

## 8. 待拍板问题

- **Q1**：是否启动 RFC-14（快/慢双视图拆分与 `D` 指纹扩展）？
- **Q2**：`PredictionErrorGate` 是否永久限定为“只影响编码增益/排序，不得阻断落盘”（建议：是，遵守 0.1 Kill Criteria）？
- **Q3**：Bridge Graph 落在慢视图派生层，还是独立只读快照文件？
- **Q4**：`EXP-07`～`EXP-12` 的微型模型落位是否全部按 RFC-13 登记 `tinyModel` 并在报告披露参数数？
