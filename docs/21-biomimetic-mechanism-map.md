# 仿人脑机制地图与可证伪边界

> 状态：规划与口径说明（2026-12-31，M0.1.6-3 后同步）。本文件只解释“哪里仿人脑、仿到什么程度、哪些不是仿人脑”；机制状态以 `src/governance/experiments.js`、`PLAN.md` 与 `docs/22-m0163-acceptance.md` 为准。
>
> 结论先行：本项目是**认知架构层 / 功能层的仿生**，不是神经元层、递质层或脑区解剖级别的仿真。仿生对象是记忆的形成、巩固、提取、监控与更新回路，而不是把系统命名为海马体或前额叶。

## 1. 仿人脑主线的边界

- **仿的是功能回路**：工作记忆、情景记忆、语义图式、程序性记忆、元记忆、来源监控、睡眠巩固等认知功能，以及它们之间的流转关系。
- **不仿的是生物实现**：没有脉冲神经网络、神经递质浓度、真实突触可塑性或脑区 1:1 对应；4 维神经调质总线已在 2026-12-31 红队评审中降级为 `retrievalBreadth` / `conflictStrictness` 两个工程开关，稳态/节律/自传体/类比/元治理等装饰模块已删除或冻结。
- **不是所有组件都仿生**：不可变账本哈希链、派生重放、分层 Merkle、`L/D/K/E` 治理、`profiles`、`PrivacyGate`、`TrustTier`、CLI 与宿主适配器属于工程底座；它们服务于仿生回路的可审计、可重放、可硬卸载，但不应被宣传为“仿脑结构”。
- **每个仿生概念都必须可证伪**：有明确功能假设、确定性数据结构、opt-in 开关、已登记 `EXP`、独立种子池、强基线（至少 B3 `BM25+StateTable`）、同预算安慰剂对照和 Kill Criteria；没有净收益的机制不得以“仿生”名义留在主线。

## 2. 认知回路总览

```mermaid
flowchart LR
  E["交互 / 事件<br/>S1 观测"] --> ENC["编码与切分（离线 opt-in）<br/>事件边界 · 预测误差 · 模式分离<br/>时空网格 · 习惯化折叠"]
  ENC --> WAL["不可变账本 / L1 情景块<br/>情景记忆的只追加载体（功能类比）"]
  WAL --> WM["L0 工作台 / 编译与预算<br/>工作记忆与认知控制（功能类比）"]
  WAL --> S6["S6 最小睡眠闭环（离线 opt-in）<br/>NREM 折叠 → REM 桥接<br/>→ 正向资格迹归因 → 快照切换"]
  S6 --> L23["L2 桥接/折叠摘要 · L3 图式脚手架<br/>语义与图式（功能类比）"]
  L23 --> RECALL["S3 提取<br/>作用域硬过滤 → 稀疏键/BM25<br/>→ 语境对齐 → 桥接激活扩散 → 侧抑制"]
  WM --> RECALL
  RECALL --> META["元记忆与冲突披露<br/>FOK 只读信号 · 槽位覆盖 · 不确定性披露"]
  META --> WM
  WM --> S5["S5 只追加反馈<br/>成功/失败 → S6 调度候选权重"]
  S5 --> S6
```

图例：实线主链路在 0.1 默认主干中部分存在；`ENC` 与 `S6` 当前只以离线 opt-in 资产运行；M0.1.6-3 起 `语境对齐`（`Exp-EncodingSpecificity`）、`桥接激活扩散`（`Exp-StructuralBridge`）与查询时 `侧抑制`（`Exp-OnlineWriteSide` 的 MMR 去重）已接入 **opt-in 实验臂**；M0.1.6-4 起完整 `LateralInhibitionArbiter`（显式 `lateralInhibitionEnabled:true`）与 FOK 校准/弃答评估器为 `completed_offline`；以上均**仍不在默认在线路径**，默认主干行为零变化。该图是工程回路图，不是脑区连接图。

## 3. 已落地与已计划的仿脑机制

### 3.1 默认在线主干中已存在的部分

| 认知功能（功能类比） | 工程机制 | 当前状态与诚实边界 |
|---|---|---|
| 工作记忆 / 认知控制 | `compileFrame`、`BudgetProfile`、`PinnedVariables`、感觉缓冲保底、`GoalTracker`、`EffortRouter` `auto` v2 | 确定性硬预算编译与目标分域已在线；`EffortRouter` 是关键词/短句启发式，不是学习型前额叶模型；L0 纯内存 `MemTable` 只在离线 LSM 资产中存在 |
| 情景记忆的快速绑定与只追加保存 | `memory-event/v1` 追加账本、sha256 前缀哈希链、`DerivedStore` 重放 | 账本与重放是在线工程事实；把“只追加、不篡改原件”类比为海马体式快速绑定是功能类比，不是生物机制证明 |
| 线索依赖性提取（含弱线索倒溯） | S3 召回漏斗（三重作用域硬过滤 → 稀疏键 → BM25 → 生命周期折叠 → 时间窗/锚点漂移 → 排序）、`RetroPromoter` | 默认在线；倒溯只依赖显式稀疏键重合或结构化失败信号，`S3 hard` 零键重合子集 `0/8`，不是语义联想或真实海马回放 |
| 元记忆 / 知晓感（FOK） | 只读 FOK 信号、`<metamemory>`、`<uncertainty_disclosure>`（自适应预算预研 `EXP-02`）；离线校准/弃答评估器（`EXP-10`，M0.1.6-4） | 元记忆统计与冲突披露在线只读；`fokEnabled` 自适应预算默认 `false`，仅 `Neuro-FOK` opt-in；`EXP-10` 仅 `completed_offline` 评估器（ECE/Brier + 成本矩阵弃答收益），未接入默认主干或在线弃答门控；隐藏集 mock 校准显示 ECE `0.2896`、过度弃答 `0.5`，不是已校准好的证明 |
| 记忆更新与冲突处理 | `SUPERSEDES`、`derived_from` 脏标记多跳传播、来源漂移只读标注 | 在线生效，保证旧结论退场且不原地改写账本；这不等于完整的“再巩固”，真正的再巩固索引仍为 deferred |

### 3.2 已完成离线基线、仅 opt-in 的部分

| 仿生机制 | 工程组件 / `EXP` | 当前状态与诚实边界 |
|---|---|---|
| 事件边界与情景切分 | `EventBoundarySegmenter`（`EXP-08`） | `completed_offline`；只在离线写侧管线/opt-in L1 物化中使用，未接入默认在线写入 |
| 预测误差调制编码 | `PredictionErrorGate`（`EXP-08`） | `completed_offline`；只调 `encoding_gain`/排序/激活权重，固定 `writeAllowed=true`，永不阻断落盘 |
| 模式分离（context discrimination） | `PatternSeparator`（`EXP-08`） | `completed_offline`；通过 `ctx_<12hex>` 上下文签名区分类似事件；离线签名碰撞代理指标下降不等于在线串味下降 |
| 时空语境编码（时间/空间上下文类比） | `SpacetimeGridEncoder`（`EXP-13`） | `completed_offline`；生成多尺度逻辑时间格与坐标，是确定性逻辑时钟编码，不是生物时间细胞仿真 |
| 习惯化 / 敏感化 | `HabituationSensitizationFilter`（`EXP-13`） | `completed_offline`；重复项折叠保留 `count/firstRef/lastRef`，红线/失败/覆盖信号敏感化不折叠；未接入默认写入 |
| 在线写侧与来源血缘（opt-in 查询投影） | `Exp-OnlineWriteSide`：`applyOnlineWriteSideToRecall` + `compileFrame`（`SourceTag`、写侧增益注记、习惯化 fold 元数据、查询时 MMR 去重、折叠展开） | `completed_offline`（M0.1.6-3）；仅 opt-in 实验臂，三旗标默认 `false`；查询时只读投影、零写回，硬卸载后账本/派生/重算哈希与从未安装一致；默认路径无新增字段 |
| 侧抑制 / 提取竞争仲裁 | `LateralInhibitionArbiter`（`EXP-17`，完整 MMR） | `completed_offline`（M0.1.6-4）；需显式 `lateralInhibitionEnabled:true`，当次查询瞬时、零写回；含多信号相似度、阈值化抑制、红线与 `USER_VERIFIED` 约束保护；legacy MMR 默认行为不变，未接入默认主干，未证明紧预算收益 |
| FOK 校准与弃答收益 | `evaluateFokCalibration`（`EXP-10`） | `completed_offline`（M0.1.6-4）；只读离线校准曲线（ECE/Brier）、成本矩阵阈值 `0.6667` 与弃答收益；隐藏 Structural-Hard 56 样本可复现，但 ECE `0.2896`、覆盖 `8/56`、过度弃答 `0.5`，仅工程量级，不接入在线决策 |
| 编码特异性（语境依赖提取） | `EncodingSpecificityMatcher`（`EXP-15`） | `completed_offline`（M0.1.6-3）；仅 `Exp-EncodingSpecificity` opt-in 且仅 Structural-Hard（受控结构槽位 + 逻辑小时桶）；公开 Semantic-Hard `post_failure` 0/40，不承诺语义能力 |
| 模式补全 / 联想桥接 | `PatternCompleter`（`EXP-09`） | `completed_offline`（M0.1.6-3）；仅 `Exp-StructuralBridge` opt-in 且仅 Structural-Hard（两跳 L2 桥接 + 打乱签名安慰剂）；不代表默认在线可用或真实语义联想 |
| 工作记忆 / 情景记忆 / 语义图式的分层物化 | LSM 四层：L0 `MemTable`、L1 情景块、L2 桥接与折叠摘要、L3 图式脚手架（`EXP-07`） | `completed_offline`；L2/L3 仅最小脚手架（L3 含最小图式与轻量依赖依据）；完整 ATMS 真值网、多视角水位、完整程序性微技能未实现；不扩重型 Compaction |
| 睡眠巩固（NREM 折叠 / REM 桥接） | `runMinimalSleepCycle`：`buildNremFolds`、`buildRemBridges`、`buildEligibilityAttributions`、内容寻址快照原子切换（`EXP-07`） | `completed_offline`；固定 S6 批次、逻辑时钟驱动、受 `offlineLabelBudget`/`compactionOpsBudget` 约束；完整间隔调度 `EXP-18` 仍 deferred；快照只作离线诊断，未接入默认召回 |
| 资格迹与正向归因 | `buildEligibilityAttributions`（`EXP-07`） | 只对显式成功事件做正向归因；完整 `EligibilityTraceConsolidator` / 再巩固索引 `EXP-11` 为 deferred，不做未引用惩罚 |
| 来源监控 / 血缘 | `SourceTag` 偏序 `USER_VERIFIED/DIRECT_LEDGER > NREM_ABSTRACT > REM_BRIDGE > ANALOGY`（`EXP-07`） | 已落地且只降不升；完整 `SourceMonitoringVerifier` / `MemoryImmuneSentinel` `EXP-16` 为 deferred |
| 情境线索锚定 | `ContextCueAnchor`（`EXP-04`，opt-in） | `completed_offline`；IDF 加权的温和惩罚，当前 mock 通过率 `0pp` 变化，受保护候选占比高，不能据此宣称收益 |
| 再巩固建议层 | `Exp-Reconsolidate`（`EXP-05`，opt-in） | `completed_offline`；只产出 `mark_needs_reval` 建议，零写回、零持久负向抑制；不等于真实再巩固 |

补充：`Exp-OpenEffect`（事件边界 + 未闭合副作用表）是事件结构/任务状态原型，属于弱认知结构启发，不强行归为脑机制；其 `S3 hard` 提升依赖显式 `key = value` 表面赋值，不构成语义能力证明。

### 3.3 已登记但尚未实现的部分

| 仿生机制 | 登记项 | 状态 / 里程碑 |
|---|---|---|
| 熟悉感 / 回忆双轨 | `FamiliaritySketchProbe`（`EXP-14`） | `deferred`，post-Gate-0.1 |
| 间隔效应调度 | `SpacingPriorityScheduler`（`EXP-18`） | `deferred`，post-Gate-0.1；S6 目前只有最小确定性调度助手，不是完整调度器 |
| 重构性回忆 | `ReconstructiveMemoryAssembler`（`EXP-19`） | `deferred`，0.2 |
| 资格迹 / 再巩固索引 | `EXP-11` | `deferred`，M0.1.8-conditional |
| 轻量 ATMS 真值依赖 | `AssumptionDependencyGraph`（`EXP-12`） | `deferred`，M0.1.8-conditional |
| 完整来源监控 / 记忆免疫 | `MemoryImmuneSentinel`（`EXP-16`） | `deferred`，post-Gate-0.1 |
| 程序性记忆 / 习惯策略 | `ProceduralSkillCompiler` / `HabitPolicy`（`EXP-20`） | `planned`，0.2；`CerebellarForwardPredictor`（小脑前向预测）延后 0.2+ |
| 社会认知 / 多视角记忆 | `PerspectiveEpistemicLedger`（`EXP-22`） | `deferred`，0.2；0.1.x 仅有 `memory-event/v1` 多 Agent 字段预留（`docs/18`） |
| 空间记忆宫殿 | `MemoryPalaceIndex` | `deferred`，0.2+ |

### 3.4 已冻结或删除、不得以“仿生”名义复活的部分

| 机制 | 登记项 | 处理 |
|---|---|---|
| 稳态可塑性 / 负荷监控 | `EXP-25` | `dropped`；`AllostaticLoadMonitor` 不复存在 |
| 昼夜节律 / 微巩固 | `EXP-26` | `dropped`；0.1.x 只用逻辑时钟固定 S6 批次 |
| 类比迁移 | `EXP-27` | `dropped` |
| 自传体叙事 / 时间自我 | `EXP-28` | `dropped` |
| 分形时间索引 | `EXP-29` | `dropped` |
| 元治理与架构自省 | `EXP-30` | `dropped` |
| 前扣带错误监控独立模块 | `EXP-21` | `dropped`，已并入编译出口断言与 FOK 弃答门控 |
| 反事实梦境压测 / 控制意图 / 反事实分支 | 无独立 `EXP` | 取消原语，不得复活 |

## 4. 仿生模块的准入与汇报口径

1. **先写“仿什么”**：用一句话说明对应的认知功能假设，以及它预期改善的可测指标；写不出可证伪指标就不立项。
2. **再写“怎么仿”**：必须落到确定性数据结构、组件 ID、开关与边界；禁止只靠命名、拟人或“灵感来自大脑”做卖点。
3. **最后写“值不值”**：绑定 `EXP`、独立种子池、强基线、同预算安慰剂与 Kill Criteria；离线 mock 只能证明工程接线与不变量，不能证明仿生机制有效。
4. **对外表述分级**：默认在线主干 / 离线 opt-in / planned / deferred / dropped 五类状态必须同时写明版本与限制；不得把 `planned` 或 `deferred` 写成“已实现”，也不得把 dropped 模块以新名字重新包装。
5. **仿生不等于神经元仿真**：本项目不宣称模拟突触、递质、脑电或生物学习规则；如未来要做神经元级实验，必须单独立项、单列评测，不混入 0.1.x 记忆架构。

## 5. 与后续规划的关系

- **0.1.x 主线**：M0.1.6-3（止血与验收底座）已完成离线工程验收并记录于 `docs/22-m0163-acceptance.md`；M0.1.6-4（FOK 校准评估器 + 显式 opt-in 完整 MMR 侧抑制 + 多 Agent/双时间事件字段预留）已完成离线工程验收并记录于 `docs/24-m0164-acceptance.md`；下一步为 M0.1.7 第一轮真实 LLM 评测（Gate 0.1 准备）与 M0.1.8 条件补强。
- **Gate 0.1 前不新增仿生模块**：当前缺的不是更多脑区名词，而是真实评测与反塑料验收；若想增加新的仿人脑能力，先等真实 Top 失败类型出来，再按 `EXP-11`～`EXP-22` 中与失败类型匹配的条目择一解冻，不重新发明新模块。
- **后续若要加强“仿人脑”可见性**：只做文档与口径的显式化（本文件、`PLAN.md` 第 1/2 节、`README.md` 索引），不修改运行时、不改变默认臂、不重开已删除的 `EXP-25`～`EXP-30`。
