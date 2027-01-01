# ContextPocket-neuro-exp 总体规划（PLAN）

> 版本：2026-12-30 重构版（架构 v3 + 场景卡带生态 + v4 扩展主线）；2026-12-31 M0.1.6-3 状态与实测同步（第 2/4/6/11 节）；2027-01-01 RFC-17 全模态记忆提案整合与方案选择 D17-01～D17-08、Q9～Q15 收敛（第 1/2/3/4/5/6/7/8/9/10/11 节，仅规划层，不改变 0.1.x 冻结与运行时）。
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
- **先证伪后扩展（2026-12-31 红队评审）**：冻结新增仿生模块与 0.2/0.3 生态设计，直到 Gate 0.1 真实评测给出净收益证据；任何新能力必须绑定 EXP、强基线（至少 B3 `BM25 + StateTable`）、同预算安慰剂对照与可执行 Kill Criteria；打不过简单基线或安慰剂的模块不得进入主线；0.1.x 暂停引入新的参数化微型模型，已取消模块不得复活（见第 4/6/10 节）。
- **全模态记忆边界（RFC-17 提案，2027-01-01 整合；冻结至 Gate 0.1）**：原始 PDF/Word/表格/图片/音视频只进内容寻址 `BlobStore`，永不进入 `memory-event/v1` 账本；账本只存轻量指针、结构锚点与不可变感知断言；热路径不调用 OCR/VLM/ASR/LLM，不训练通用多模态 embedding；感知断言永远降级，不得提权为 `USER_VERIFIED`；水合出口必须经过隐私与注入闸门；连续视频/音频/屏幕流遵守 `docs/19` 永不进 WAL；0.1.x 不写任何多模态运行时代码（详见 `docs/23` 与第 3.9 节）。
- **全模态认知诚实（D17-02，2027-01-01 拍板）**：编译输出必须声明 `stub/gist/hydrated/unresolved/blocked` 水合状态；模型不得把未水合区域当作已看，只能按要义作答或发起受控 `zoom(assetRef, locator)`；水合视图只读、不自动写账本；资产缺失必须显示 `unresolved`，不得与“没有召回”混为一谈。

### 1.3 仿人脑定位（先看这一节）

本项目是**认知架构层 / 功能层的仿生**，不是神经元层、递质层或脑区解剖级别的仿真；详细机制地图见 `docs/21-biomimetic-mechanism-map.md`。

- **仿什么**：记忆的形成、巩固、提取、监控与更新回路——工作记忆、情景记忆、语义图式、程序性记忆、元记忆、来源监控、睡眠巩固与线索依赖提取。
- **不仿什么**：不模拟脉冲神经元、突触可塑性、神经递质浓度或脑区 1:1 连接；4 维调质总线已降级为 `retrievalBreadth`/`conflictStrictness` 两个工程开关，稳态/节律/自传体/类比/元治理已冻结或删除。
- **不是所有组件都仿生**：账本哈希链、重放、分层 Merkle、`L/D/K/E` 治理、profile、隐私与信任控制是工程底座，不包装成“仿脑结构”。
- **仿生必须可证伪**：每个机制必须落到确定性数据结构、opt-in 开关、`EXP`、独立种子池、强基线（至少 B3）、同预算安慰剂与 Kill Criteria；没有净收益的机制不得以“仿生”名义留在主线。
- **全模态方向（RFC-17 提案）的仿生边界**：只借用海马索引 + Hub-and-Spoke 语义枢纽、模糊痕迹 Gist/Verbatim 双痕迹、跨模态编码特异性等**功能层机制**；不声称拥有人工视觉皮层或联觉、不做梦境回放，视觉 tile 分配等工程策略不包装成“脑区仿真”。可证伪诊断指标为 `zoom gain`、`change blindness rate`、`source amnesia rate`、`gist-verbatim tradeoff`（D17-08）。

## 2. 现状与已交付事实（截至 2027-01-01 RFC-17 提案整合）

### 2.1 已实现（0.1 骨架，本地提交）

- **账本与派生**：虚拟单调时钟、`memory-event/v1` 校验器、Append-only JSONL 与前缀哈希链、Proposal Journal、`PrivacyGate`、`TrustTier` 16 格权限矩阵；`DerivedStore` 重放、稀疏索引、作用域内 BM25、`SUPERSEDES` 与 `derived_from` 脏标记多跳传播、统一 `rebuildDerived`。
- **召回漏斗**：`project/branch/perspective` 三重硬过滤 → 稀疏键 → BM25 → 生命周期折叠 → 时间窗与锚点哈希漂移检查 → 基础分排序；`recallHybrid` 预留只读 `vectorProvider`（默认 `null`）；S3 池内重排/池外补召仲裁（`total_delta ∈ [-0.25,+0.25]`，`USER_VERIFIED`/红线免净负 delta）。
- **工作台与路由**：`GoalTracker` 分域目标与 AB-AC 恢复；`EffortRouter` `oracle`/`auto` 双模式（`auto` 规则 `v2` 默认、`v1` 消融）；硬预算编译、红线/目标核心/`PinnedVariables` Fail-Safe、感觉缓冲保底、锚点高水位压缩、最小 S4 仲裁；`S1/S5/S6` 仅空钩子。
- **元记忆与倒溯**：只读 FOK（`slot_coverage` 等）与 `<metamemory>`/`<uncertainty_disclosure>` 渲染；`retro-promoter` 弱线索倒溯激活（结构化失败信号或 `USER_VERIFIED` 指令触发，零模型 token）。
- **评测靶场**：68 个确定性剧本实例（S1×20、S2×20、S3×20=12 standard+8 hard、X1×4、X2×4），虚拟逻辑时钟、5 类公平基线、探针打分与健康度报表；M0.1.6-3 新增 `Baseline-B3`（`BM25+StateTable`，≤150 行）、S3 Structural-Hard 隐藏生成器（`seedBase=33000`，8 个实例）与双签名安慰剂实验臂。
- **在线写侧 opt-in（M0.1.6-3）**：`applyOnlineWriteSideToRecall` 将已有 `write-side`/`SourceTag` 投影到 `recall` 与 `compileFrame`（`structuralBridgeEnabled` / `encodingSpecificityEnabled` / `onlineWriteSideEnabled` 三旗标默认 `false`；MMR 查询时去重、习惯化折叠元数据与编译期展开），只读、零写回，默认主干零变化。
- **极简收敛（M0.1.6-4）**：`src/workspace/fok.js` 新增离线 FOK 校准/弃答收益评估器（ECE/Brier、成本矩阵阈值 `0.6667`、覆盖率/过度弃答/弃答收益），`computeFokSignals` 仍不读标签且未接在线门控；`src/experimental/lateral-inhibition.js` 新增 `LateralInhibitionArbiter`（多信号相似度、阈值化抑制、重复抑制、红线与 `USER_VERIFIED` 约束保护、零写回），仅经 `lateralInhibitionEnabled:true` 显式启用，legacy MMR 默认行为不变；`memory-event/v1` 预留 10 个多 Agent/双时间可选字段与确定性默认值，旧账本行可缺省读取且字节/重放哈希不变，仅 schema/持久化预留、未实现权限过滤或团队运行时。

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
| M0.1.6-3 | 止血与验收底座：B3 ≤150 行强基线、Structure-Hard 隐藏生成器 + 隐藏集锁（38 文件）、5 类×2 变异测试 10/10 捕获；`PatternCompleter`/`EncodingSpecificityMatcher` 两跳 L2 桥接 + 打乱签名安慰剂；在线写侧 opt-in（`SourceTag`/习惯化折叠/MMR 去重/编译展开）；`EXP-09`/`EXP-15` `completed_offline`；验收报告 `docs/22` |
| M0.1.6-4 | 极简收敛：FOK 校准/弃答收益离线评估器（`EXP-10`）、显式 opt-in 完整 MMR 侧抑制仲裁器（`EXP-17`，legacy 路径不变）、`memory-event/v1` 多 Agent/双时间可选字段预留与确定性默认值；`EXP-10`/`EXP-17` `completed_offline`；验收报告 `docs/24` |
| 2026-12-31 评审 | 采纳外部红队评审（规划与治理层，未新增运行时模块）：冻结新增仿生模块；删除 `EXP-25`～`30`，取消独立 `EXP-21` 与 `HabitPolicy`/`CounterfactualBranch`/`ControlIntent`；`EXP-11`/`12`/`14`/`16`/`18`/`19`/`22` 延后；`EXP-09`/`15` 限定 Structural-Hard；新增 `docs/17`/`18`/`19` |

### 2.3 实测基线（mock，仅作工程事实）

- 默认 `selfcheck:mock`：68 实例 / 516 臂 / 7588 探针，29/29 不变量，`fetch` 拦截 0；`Neuro-Exp` 1004/1044；S3 standard 12/12、**hard 0/8**（40 条失败探针集中于零稀疏键重合子集）。
- `struct:ablation`（独立池）：19/19 不变量；`Exp-OpenEffect` 1044/1044（依赖显式 `key = value` 共现，**不是语义能力**）；`Exp-CueAnchor` 0pp、`Exp-Reconsolidate` 与默认臂一致。
- `governance:check`：12 profiles、30 EXP（completed 2、completed_offline 11、deferred 7、dropped 7、planned 3）、8 池不相交；`manifest L1.0 | D:76bb6325 | K1.0 | E(B2.1/S1.4) | R:e05888fa`；`npm test` 33 个测试文件 172 用例全过（M0.1.6-4 新增 `tests/m0164-convergence.test.js` 5 用例）。
- `dualview:ablation`（`dual-view` 独立池，默认 12 实例）：`Neuro-Exp` 134/144（93.1%，S3 hard 2/7×2）；快照诊断 12/12 重放一致、12/12 有效、12/12 账本只读；写侧诊断事件保留 244/244、门控阻断 0、漏记 0、折叠组 22 且首末引用全部匹配、跨语境签名碰撞率 0.25 -> 0（同语境 0.05 -> 0.05，成对离线代理指标）、写侧快照重放/有效/账本只读 12/12；工程不变量 12/12；`fetch` 拦截 0；因不改变在线召回，行为差 0pp。
- **M0.1.6-3 验收实测（mock/offline 工程事实，详见 `docs/22`）**：`node scripts/run-acceptance-m0-1-6-3.js` 12/12 检查通过；B3 108 行且两次运行签名一致；隐藏集锁 38 文件 verified；变异 10/10 捕获；隐藏 Structural-Hard（seedBase=33000，n=8，56 probes/臂）：`Baseline-B3` 48/56、`Neuro-Exp` 16/56、`Exp-StructuralBridge` 56/56、`Exp-StructuralBridge-Placebo` 16/56、`Exp-EncodingSpecificity` 56/56、`Exp-EncodingSpecificity-Placebo` 16/56（结构/编码臂 vs B3 与 vs 安慰剂均 8 wins/0 losses，`p=0.007813`）；公开 Semantic-Hard 结构臂 `post_failure` 0/40 边界保持；dual-view 紧预算 B=2048：`Exp-OnlineWriteSide` 120/144、promptTokens 323,741 vs `Baseline-B3` 108/144、391,273（比值 0.827404），预算违规与 replay 不一致均 0；硬卸载回归 7 项全相等；默认 `selfcheck:mock` 68 实例/516 臂/7588 探针/29 不变量、`Neuro-Exp` 1004/1044、`fetch` 0。
- **M0.1.6-4 验收实测（mock/offline 工程事实，详见 `docs/24`）**：`node scripts/run-acceptance-m0-1-6-4.js` 10/10 检查通过、`fetchAttempts=0`；隐藏 Structural-Hard（seedBase=33000，n=8，56 probes）`Neuro-FOK` 校准 ECE `0.2896`、Brier `0.1817`、均值置信 `0.3819`、均值准确 `0.2857`、阈值 `0.6667`、覆盖 `8/56`、已答准确率 `1.0`、过度弃答率 `0.5`、弃答收益 `72`、重复计算签名 `cb11a5a2498ef56c`；dual-view 派生候选 3 实例 20 候选，legacy/full 均保留 20、full 受抑 9、排名变化 8、受保护红线 `2/2`、查询只读全过，合成微夹具顺序 `f1 > f4 > f3` 且 `f2` 被抑制；旧形状账本字节不变、新字段持久化与因果前驱通过；默认 `selfcheck:mock` 68 实例/516 臂/7588 探针/29 不变量、`Neuro-Exp` 1004/1044；隐藏集锁 38 文件 verified。
- **未实现**：0.1.x 下一步为 M0.1.7 Gate 0.1 真实评测与 M0.1.8 条件补强；`EXP-10`/`17` 的 `completed_offline` 仅指离线校准评估器与显式 opt-in 侧抑制仲裁器，在线弃答门控与默认侧抑制未接入、FOK 隐藏集校准质量未达标（ECE 偏高、过度弃答 50%）、多 Agent/双时间字段仅 schema 预留；`EXP-11`/`12`/`14`/`16`/`18`/`19`/`22` 已延后，`EXP-20`/`23`/`24` 留待 0.2/0.3，`EXP-21`/`25`～`30` 已 dropped；`EXP-09`/`15` 的 `completed_offline` 仅指 Structural-Hard opt-in 离线工程基线，`Exp-OnlineWriteSide` 默认仅含最小查询时 MMR 去重与写侧投影；LSM/S6 与写入侧未接入默认召回/在线写入；真实模型评测未开始。

### 2.4 2026-12-31 红队评审采纳结论（规划与治理层，未新增运行时模块）

- **核心判断**：项目真正的护城河是不可变账本 + 确定性重放 + 硬卸载等价 + `SUPERSEDES`/`derived_from` 级联失效 + `SourceTag` 血缘只降不升 + 作用域硬隔离 + 预算感知工作台；架构膨胀和缺少真实评测是最大失败风险。
- **冻结与裁剪**：冻结新增仿生模块与 0.2/0.3 生态设计；删除 v4 的稳态/节律/自传体/类比/元治理/分形索引等装饰模块（`EXP-25`～`30` dropped），独立 `ErrorMonitoringAuditor` 取消并并入编译出口断言；0.1.x 原语锁定为 6 个，`HabitPolicy` 延后 0.2，`CounterfactualBranch`/`ControlIntent` 取消。
- **验收前置（M0.1.6-3 已完成）**：M0.1.6-3 先建五层反塑料验收、B3 `BM25 + StateTable` 强基线、安慰剂对照、隐藏集锁与变异测试，再把已实现 `write-side`/`SourceTag` 接入在线 opt-in；S3 hard 明确拆为 `Structural-Hard`（ZERO_LLM 结构锚点）与 `Semantic-Hard`（如实声明 ZERO_LLM 边界）。
- **真实评测前移**：原 M0.1.8 提前为 M0.1.7，先用当前精简内核跑 B1–B5 + 安慰剂 + 同 Token/成本 + Top-10 失败盲审；原 M0.1.8 改为按真实 Top-2 失败类型定向补强。
- **配套文档**：`docs/17-anti-plastic-calibration.md`、`docs/18-multi-agent-event-reservation.md`、`docs/19-rfc-12-computer-use-boundary.md`；评审原文存档 `references/2026-12-31-gemini-redteam-review.md`。

### 2.5 仿人脑机制现状（摘要；完整映射见 `docs/21`）

**认知层仿生，不是神经元层仿真。** 仿人脑主线是“形成—巩固—提取—监控—更新”的记忆回路，不是数据库/检索管线的别名。

| 认知功能（功能类比） | 已落地（默认在线 / 离线 opt-in） | 尚未实现 / 冻结 |
|---|---|---|
| 工作记忆与认知控制 | 默认在线：`compileFrame`、`BudgetProfile`、`PinnedVariables`、感觉缓冲、`GoalTracker`、`EffortRouter` `auto` v2；离线 opt-in：L0 `MemTable` | 学习型前额叶控制未实现；`EffortRouter` 是确定性关键词/短句启发式；`EXP-10` 已落地离线 FOK 校准/弃答评估器，但未接入工作记忆门控或默认主干 |
| 情景记忆与编码 | 默认在线：`memory-event/v1` 追加账本、`DerivedStore` 重放、`SUPERSEDES` 更新；离线 opt-in：`EventBoundarySegmenter`、`PredictionErrorGate`（只调 `encoding_gain`）、`PatternSeparator`、`SpacetimeGridEncoder`、`HabituationSensitizationFilter`（`EXP-08`/`13` `completed_offline`）；M0.1.6-3 起 `Exp-OnlineWriteSide` 将 `SourceTag`、写侧增益注记与习惯化折叠接入查询投影与工作台编译（opt-in，非默认） | 写侧五模块未接入默认在线写入；在线写侧仅实验臂查询投影且默认关闭；没有神经元级或自由文本情景抽取 |
| 睡眠巩固与系统巩固 | 离线 opt-in：LSM 四层物化、S6 最小睡眠闭环（NREM 折叠→REM 桥接→正向资格迹归因→快照原子切换）、`SourceTag` 血缘（`EXP-07` `completed_offline`） | 完整间隔调度 `EXP-18`、资格迹/再巩固索引 `EXP-11`、重构性回忆 `EXP-19` 为 `deferred`；完整睡眠/节律 `EXP-25`/`26` 已 `dropped`；S6 未接入默认在线 |
| 提取、元记忆与来源监控 | 默认在线：S3 召回漏斗、`RetroPromoter` 弱线索倒溯、只读 FOK/`<metamemory>`/`<uncertainty_disclosure>`；离线 opt-in：`ContextCueAnchor`、`Exp-Reconsolidate` 建议层；M0.1.6-3 起 `Exp-EncodingSpecificity`（`EXP-15`）与 `Exp-StructuralBridge`（`EXP-09`）仅 Structural-Hard 两跳 L2 桥接 + 打乱签名安慰剂；M0.1.6-4 新增离线 FOK 校准评估器（`EXP-10`）与显式 opt-in `LateralInhibitionArbiter`（`EXP-17`） | `EXP-10`/`17` 仅 `completed_offline`：FOK 校准未接默认门控（隐藏集 ECE `0.2896`、过度弃答 `0.5`），完整侧抑制默认关闭且未证明紧预算收益（`Exp-OnlineWriteSide` 默认仅含 legacy MMR 去重）；熟悉感双轨 `EXP-14`、完整来源监控 `EXP-16` deferred；程序性记忆 `EXP-20` 0.2；多 Agent/社会认知运行时冻结至 0.2（`memory-event/v1` 仅字段预留） |

**不是仿生**：账本哈希链、`DerivedStore` 重放、分层 Merkle、`L/D/K/E` 治理、`profiles`、`PrivacyGate`、`TrustTier`、CLI 与宿主适配器都是工程底座；它们保证仿生回路可审计、可重放、可硬卸载，但不算“仿脑结构”。所有 mock/离线结果只证明工程接线与不变量，不证明仿生机制有效。

### 2.6 全模态记忆方向（RFC-17 提案与 D17 方案选择，2027-01-01 整合）

**现状**：当前 0.1.x 只有“文本语义事件 + 外部锚点（`anchor`） + 独立 `BlobStore` 接口”的文本优先记忆，没有内置 PDF/Word 解析、OCR、视觉 embedding 或跨模态检索；`BlobStore` 尚未接入附件摄取与召回主链路。全模态是本轮新增的**长期架构提案**，不是已实现能力。

**RFC-17 收敛结论（完整设计见 `docs/23-rfc-17-omnimodal-memory.md`）**：

- **定位**：不走向量库式 Multimodal RAG；做“全模态认知虚拟内存”——原始二进制进 `L-1 CAS BlobStore`（当前 `sha256:<hex>` 格式），`memory-event/v1` 账本只存轻量指针、结构锚点与感知断言；内核热路径保持 ZERO_LLM、零网络、确定性重放。
- **双轨摄入**：A 轨由宿主/卡带对 DOCX/PPTX/XLSX/HTML/Markdown/带文本层 PDF 做确定性结构拆解（章节/页码/表格/`locator`/结构 SimHash）；B 轨由宿主侧 OCR/VLM/ASR 做非确定性感知，结果作为不可变感知断言事件落账本并绑定 `extractorModelId`/`promptHash`/`perceptionVersion`，重放零网络；模型升级用 `SUPERSEDES` 追加新断言。
- **四级焦距与二维预算（提案）**：R0 存根（~20 tokens）/ R1 要义（~100–300 tokens）/ R2 精准切片（~500–1500 tokens 或 1–2 visual tiles，指定页/表格/bbox）/ R3 全量原生载体；S4 同时硬控 `(textTokenBudget, visualTileBudget)`，并提出 `HydrationPlan` 水合计划（是否成为新原语待 0.2 K1.1 重新拍板）。
- **跨模态关联与局部失效**：文本结论用 `derived_from` 指向 `assetRef + locator`；同一 `logicalUri` 新版本到来时，仅对结构哈希/局部网格哈希变化区域做 `SUPERSEDES` 级联失效，未变化内容保持原状态；变更在召回时只读标记 `source_drift`。
- **人脑参考（功能层）**：海马索引 + Hub-and-Spoke 语义枢纽、模糊痕迹 Gist vs Verbatim 双痕迹、跨模态编码特异性（`docType/sectionPath/visualKind` 进入现有语境对齐）；拒绝人工视觉皮层、联觉、梦境回放等塑料仿生。
- **信任与安全**：感知断言血缘低于直接文本账本；2027-01-01 拍板（Q10/D17-03）**0.2 不新增 `PERCEIVED_MEDIA`/`UNTRUSTED_MEDIA_OBS` 信任枚举**，感知内容统一映射 `EXTERNAL_UNTRUSTED`，在 `perceptionMeta.provenanceKind` 记录 `observed/extracted/interpreted/inferred`；冲突感知保留全部不可变断言并披露，不做静默多数投票；不得改写红线或晋升为 `HabitPolicy`；`MediaSanitizerGate` 扫描 PDF/DOCX 隐藏文本与异常字号，水合出口按 `consentDomain`/`piiRedactionState` 硬阻断敏感原图。
- **方案选择 D17-01～D17-08（2027-01-01 拍板，规划层）**：资产身份采用 `assetRef`（字节 CAS）+ `logicalUri`（宿主命名空间）+ `semanticFingerprint`（规范化结构指纹，放派生元数据）；`locator` 采用结构锚点 + 内容证据哈希 + 视觉坐标三重复合；pHash/dHash 仅作候选重复证据。评测拆为“固定感知比较记忆机制”与“单独比较感知管线”双因素，新增 `MM-B4` 常规 Multimodal RAG 基线，质量须胜 `max(MM-B3, MM-B4)` ≥5pp、N=3 成本较 `MM-B1` 降 ≥40%；A 轨结构即时、B 轨感知与视觉 tile 惰性触发；模态按 T0 文档→T1 图片/截图→T2 音视频片段→T3 连续流分阶，0.2 只评估 T0+T1；详见 `docs/23` 第 1.1/7/8/9 节。
- **状态与冻结**：RFC-17 不注册 EXP（仍 30 项）、不改 schema、不改评分器/隐藏集锁/`D`/`E`；0.1.x 不写多模态运行时代码；0.2 在 Gate 0.1 通过后才极简评估 VibeCoding 文档（T0）/视觉（T1）卡带；0.3 接 `MemoryMMU zoom()` 与学术多模态卡带；其余胶囊/流式/预取/盲区雷达留待 0.4+ 重评。

## 3. 目标架构（v3 主线 + v4 扩展）

### 3.1 三层生态形态

- **微内核（Core Kernel）**：只认通用事件、通用原语与 LSM 四层结构；不知道 `git diff`、也不知道 `DOI`。
- **场景记忆卡带（Memory Cartridge，`cartridge-manifest/v1`，RFC-16 提案，0.2 起）**：声明式包 = 专属领域模块 + 领域受控词表（CON-17）+ 领域 Profile + 领域评测种子池；拔卡带后固定账本重放哈希与"从未安装"一致。
- **宿主协议适配层（Host Adapter）**：只做双向翻译——外部信号（Codex、Git、Zotero 等）→ `memory-event/v1`；内核 L0 工作台 → 宿主格式（动态 `AGENTS.md`/任务简报、MCP Resource、Prompt 片段）。RFC-17 提案将多模态场景的宿主适配扩展为“双面感知网关”（确定性解包面 + 异步感知蒸馏面 + 按需水合引擎），仍属 0.2 后冻结提案，微内核不直接解析二进制。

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
    K3["0.1.x 活跃子系统子集 + 5+1 原语 + 2 工程开关（详见 2.4/4）"]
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
    F["固定 S6 批次（逻辑时钟驱动）→ NREM 折叠/图式 → REM 桥接 → 资格迹归因 → 快照原子切换"]
  end
  subgraph LSM["LSM 四层温冷物化（评审后仅保留离线 opt-in 资产）"]
    L0["L0 工作台 MemTable（纯内存瞬时）"]
    L1["L1 高保真情景块 + 时空网格坐标"]
    L2["L2 Bridge-IR 桥接图 + 折叠摘要（HabitPolicy 延后 0.2）"]
    L3["L3 语义图式（ATMS 真值网/视角水位延后）"]
  end
  BUS["工程开关 retrievalBreadth / conflictStrictness + 类型化黑板（5+1 原语）"]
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

**2026-12-31 评审约束**：已实现的 LSM 四层离线物化/S6 保留为 opt-in 实验资产，但 0.1.x 不再扩展重型 LSM Compaction；默认只需“原始账本事件视图 + 离线派生索引视图”两层；L0–L3 快照仅作离线诊断，接入默认召回前必须在 M0.1.6-3 通过硬卸载、重放与验收门禁。

**RFC-17 全模态扩展提案（2027-01-01，未实现）**：在 LSM 四层下方设想 `L-1 CAS BlobStore` 物理冷层，原始 PDF/Word/图片/音视频永不进 WAL；L1–L3 与 L0 保持原语义，增加“四级焦距 R0–R3”与二维 `(textTokenBudget, visualTileBudget)` 预算；详见 3.9 与 `docs/23`。该扩展不改变当前 L0–L3 实现与默认路径。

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
- **v4 节律扩展（已按 2026-12-31 评审删除）**：`CircadianSleepOrchestrator` / `MicroConsolidationSaccade` 等不进入实现队列；0.1.x 使用固定 S6 批次与逻辑时钟。

**全局调制驱动的统一执行流**（单轮在线请求，全程受调质向量约束）：
1. **写入侧**：`PredictionErrorGate`（预测误差）→ `EventBoundarySegmenter`（切分情景块）→ `PatternSeparator`（区分性签名）→ `SpacetimeGridEncoder`（时空坐标）→ 写入 L1（永不阻断落盘）。
2. **召回侧**：熟悉感快轨探针 + 快视图词面/键召回 + 慢视图 `PatternCompleter` 激活扩散 + `ProspectiveIntentBuffer` 条件触发 + `EncodingSpecificityMatcher` 语境对齐。
3. **裁决侧**：`HardFilter`（真值/信任域/跨分支隔离 + `SourceTag` 血缘校验）→ `EpistemicGapDetector` 扫描断裂点 → `LateralInhibitionArbiter` 瞬时侧抑制 → `WorkingMemoryGate` 按信息密度打包。
4. **反馈与巩固侧**：S5 只追加反馈事件（含资格迹锚点）→ 到达睡眠边界后 S6 依次执行 NREM 折叠抽提 → REM 跨情景桥接 → 资格迹归因与再巩固索引 → 慢视图快照原子切换。

### 3.5 双轨召回与 S3 漏斗升级

- **熟悉感快轨（`FamiliaritySketchProbe`）**：O(1) 草图探针（Bloom/Count-Min），只输出"见过程度"标量与 `GateDecision`；识别舌尖效应（高熟悉低回忆 → 放大扩散）与零熟悉（抑制强行拼凑）。
- **回忆慢轨**：倒排 + 编码特异性语境对齐（`EncodingSpecificityMatcher`，与 `PatternSeparator` 闭环）+ 离线桥接图两跳确定性激活扩散（`PatternCompleter`）+ 来源校验。
- **侧抑制（`LateralInhibitionArbiter`）**：当次查询瞬时冗余抑制（MMR 思想），零持久写回；M0.1.6-4 已落地显式 opt-in 的阈值化多信号仲裁（红线/`USER_VERIFIED` 约束保护），legacy MMR 默认路径不变。
- **S3 hard 破冰策略**：编码特异性 + 离线抽象桥接"双轮"，配合双轨门控；不引入在线语义向量主链路，`vectorProvider` 保持 `null` 默认。

一次在线查询的"双轨召回 + 工程开关 + 侧抑制 + 出口断言"协作时序（2026-12-31 评审后）：

```mermaid
sequenceDiagram
  participant Q as 查询/上下文输入
  participant SW as 工程开关（EffortRouter）
  participant FAM as FamiliaritySketchProbe（II，可选）
  participant RET as EncodingSpecificity + PatternCompleter（II）
  participant SRC as SourceMonitoringVerifier（III）
  participant LAT as LateralInhibitionArbiter（II）
  participant REC as ReconstructiveAssembler（IV，延后）
  participant ACC as 编译出口断言（核心）
  participant WS as 工作台输出（L0）

  Q->>SW: 读取 retrievalBreadth / conflictStrictness
  SW-->>RET: 广播检索宽度与冲突严格度

  Q->>FAM: 结构/熟悉感探针（后置 EXP-14）
  RET->>SRC: 提交候选集（含结构桥接与语境对齐结果）
  SRC->>LAT: 附带 SourceTag + 过滤越权/隔离节点
  LAT->>REC: 瞬时侧抑制去冗余（不改持久 activation）
  REC->>ACC: 工作台草案（0.1.x 由确定性渲染器直接产出）
  ACC->>WS: 冲突/截断/来源检查 → 工作台 + DiagnosticNote
```

### 3.6 正交输出原语与类型化黑板

已采纳 6 种原语：`GateDecision` / `GraphPatch` / `HardFilter` / `CandidateSet` / `DiagnosticNote` / `SourceTag`。
2026-12-31 红队评审决定：Q3 不扩原语；`HabitPolicy` 延后到 0.2；`CounterfactualBranch` / `ControlIntent` 取消（原 7/9 原语方案仅留历史记录于 `docs/13` 与评审存档）。现有 `rerank_score_delta` / `propose_candidate_injection` 保留并做映射，不推翻 `ProposalArbiter`。

### 3.7 工程调节开关（替代 4 维神经调质总线）

2026-12-31 红队评审将 4 维 ACh/NE/DA/5-HT 调质总线降级为 2 个明确工程开关；0.1.x 不维护 4 维调质状态，不把神经调质命名写入 manifest：

| 开关 | 含义 | 默认 | 作用 |
|---|---|---|---|
| `retrievalBreadth` | 探索/扩散宽度 | 固定默认，可通过 profile 声明 | 控制 L2 结构桥接与候选召回扇出 |
| `conflictStrictness` | 冲突/证据缺口严格度 | 固定默认，可通过 profile 声明 | 控制冲突阈值与弃答门槛 |

DA 不再作为在线调质状态；S5 正向反馈只作为 S6 调度候选权重（离线、只读、确定性）。4 维调质总线仅保留历史设计记录，不实现。

### 3.8 十大子系统联邦与硬协议

0.1.x 活跃子集：I 时空编码与写入侧（已完成离线基线）、II 双轨召回与语境对齐（仅结构件；FOK 校准/弃答评估器与显式 opt-in MMR 侧抑制已在 M0.1.6-4 离线落地）、III 来源/真值/授权（现有 SourceTag 与硬隔离；权限矩阵与 `docs/19` 屏幕观测边界保留，完整免疫延后）、IV LSM/S6（仅既有离线资产，不扩重型 Compaction）。V 程序性技能、VI 社会认知、VII 元认知与空间索引、VIII 稳态与节律、IX 类比迁移与自传体自我、X 元治理与架构自省在 0.1.x 均冻结或删除（见 2.4/4/6），不占主线资源。

硬协议：
1. **单向因果时钟锁**：启动期静态检环，物理锁死 S3/S4 → S1/S2 回流。
2. **血缘不可逆降级锁**：`SourceTag` 只能保持或降低。
3. **瞬时抑制零写回锁**：抑制权重仅存活于当次 L0。
4. **离线预算与确定性锁**：S6 由逻辑时钟与确定性种子驱动，受 `offlineLabelBudget` 与 `compactionOpsBudget` 约束。
5. **反事实隔离锁（v4，已取消原语）**：`CounterfactualBranch` 提案取消，不再实现；若未来重启必须重新拍板。
6. **控制意图仲裁锁（v4，已取消原语）**：`ControlIntent` 提案取消；预算/调质变更仅通过 profile 显式声明并进入 `runManifest`。

以下联邦图保留完整历史结构；0.1.x 仅实现/保留上述活跃子集，VIII/IX/X 及 V/VI 等暂不活跃：

子系统联邦与账本、LSM、总线的历史关系图：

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
  subgraph Bus["全局控制与通信平面（历史结构，0.1.x 裁剪）"]
    NM["工程开关（替代 4 维调质总线）"]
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

### 3.9 全模态记忆扩展（RFC-17 提案，冻结至 Gate 0.1）

**定位**：全模态认知虚拟内存 / 按需水合，不是 Multimodal RAG。以下结构为 0.2 后候选设计，0.1.x 不写运行时代码、不注册 EXP、不改变契约与 `D`/`E`。

```mermaid
flowchart TB
  subgraph HOST["宿主双面感知网关（0.2 提案，不进微内核）"]
    RAW["多模态输入：PDF / DOCX / XLSX / 图片 / 音频 / 屏幕关键帧"]
    UNPACK["确定性解包面（纯离线，结构骨架树 + locator）"]
    PERCEIVE["异步感知蒸馏面（外部 VLM / OCR / ASR）"]
    HYDRATOR["按需水合引擎（页码 / 表格 / bbox 裁剪）"]
    RAW --> UNPACK
    RAW --> PERCEIVE
  end
  subgraph COLD["物理持久化底座（L-1）"]
    BLOB["L-1 CAS BlobStore（sha256 原始内容冷池）"]
    WAL["memory-event/v1 账本（只存指针、锚点与感知断言）"]
    RAW -. 内容寻址落盘 .-> BLOB
    UNPACK --> WAL
    PERCEIVE --> WAL
  end
  subgraph CORE["纯确定性微内核（ZERO_LLM 热路径，现有 5+1 原语）"]
    S1["S1：结构锚点 / 指纹门控"]
    S2["S2：局部 SUPERSEDES + derived_from 级联"]
    S3["S3：文本召回 + 跨模态桥接图"]
    S4["S4：二维预算焦距分配 + 安全/隐私闸门"]
    WAL --> S1 --> S2 --> S3 --> S4
  end
  S4 -. "HydrationPlan（0.2 K1.1 候选，非 0.1.x 原语）" .-> HYDRATOR
  BLOB -. 只读局部切片 .-> HYDRATOR
  HYDRATOR --> LLM["宿主 LLM / VLM"]
  LLM -. "受控缺页中断 zoom()（0.3 提案）" .-> S3
```

- **物理层**：原始二进制只进 `BlobStore`（现行 `sha256:<hex>` 格式）；账本只存轻量指针事件与不可变感知断言（提案 `PERCEPTION_ASSERTED`，不改现行 `EVENT_KINDS`）；重放零网络、零模型调用。
- **双轨摄入**：A 轨确定性结构拆解（DOCX/PPTX/XLSX/HTML/Markdown/带文本层 PDF → 章节/页码/表格/`locator`/结构 SimHash）；B 轨非确定性感知（OCR/VLM/ASR，绑定 `extractorModelId`/`promptHash`/`perceptionVersion`，升级用 `SUPERSEDES` 追加新断言，旧断言保留审计链）。
- **四级焦距 R0–R3**：R0 存根（~20 tokens，常驻候选池）；R1 要义（~100–300 tokens，目录图/表头/图表三元组/UI 状态）；R2 精准切片（~500–1500 tokens 或 1–2 visual tiles，指定页/表格/bbox）；R3 全量原生载体（仅极端全局审阅）。数值为提案量级，不是已实现常量。
- **二维预算与 `HydrationPlan`**：S4 同时硬控 `(textTokenBudget, visualTileBudget)`；2027-01-01 拍板（Q12）：统一 `1 vu = 512×512` 归一化像素（EXIF 方向/像素密度归一化、不放大原图），`visualTileBudget` 按整数 vu 计数，宿主适配器换算具体模型 tile/token，R2 默认上限 2 vu、默认禁止跨页借预算；`HydrationPlan` 声明本轮 `assetRef + locator` 水合计划，宿主按计划读取局部切片，受 `maxMemoryCalls` 防死循环；0.1.x 不扩原语，0.2 以声明式编译期计划 + 宿主只读响应作为 K1.1 候选契约评审（Q11）。
- **跨模态关联与局部失效**：文本结论用 `derived_from` 指向 `assetRef + locator`；身份区分 `assetRef`（字节 CAS）、`logicalUri`（宿主命名空间）与 L2 派生 `semanticFingerprint`（规范化文本/章节/表格键值/几何布局）；同 `logicalUri` 下语义指纹相同视为内容等价不级联，不同才做结构化局部 diff 并对变化章节/表格单元格/图像网格做 `SUPERSEDES` 级联，未变化内容保持原状态；召回期只读标记 `source_drift`；pHash/dHash 仅作候选重复证据，绝不单独合并资产。
- **复合定位符与认知诚实（D17-01/D17-02）**：`locator` = 主结构锚点（章节路径/表格单元格键/段落锚点）+ 内容证据哈希（引用文本或关键值规范化哈希）+ 可选归一化页/bbox；页码/行列号仅作回退。编译输出逐资产/区域声明 `stub/gist/hydrated/unresolved/blocked`，只有 `hydrated` 可直接引用细节，`stub/gist` 必须按要义作答或发起 `zoom()`；水合视图只读、不自动写账本。
- **安全与隐私**：感知断言血缘永远低于直接文本账本，统一映射 `EXTERNAL_UNTRUSTED`（0.2 不新增信任枚举），`perceptionMeta.provenanceKind` 区分 `observed/extracted/interpreted/inferred`；冲突感知保留全部不可变断言并披露，不做静默投票；用户区域确认绑定内容证据哈希，区域变化即失效。不得改写红线或自动晋升 `HabitPolicy`；`MediaSanitizerGate` 扫描 PDF/DOCX 隐藏文本与异常字号；`HydrationPlan` 出口按 `consentDomain`/`piiRedactionState` 硬阻断未授权原图；原始资产按同意域加密、删除走 crypto-shredding，宿主 `AssetResolver` 解析本地/归档/云盘来源，失败显式 `unresolved`；连续流遵守 `docs/19` 永不进 WAL。
- **成本与摄入节奏（D17-05）**：A 轨结构元数据即时落；B 轨 OCR/VLM/ASR 与视觉 tile 按需惰性触发（默认不预跑全库）；感知缓存按 `(assetRef, locator, extractorId, extractorVersion, promptHash, preprocessVersion)` 存于宿主侧、仅作可重建派生缓存；评测报告复用 N=1/3/10 总成本曲线与盈亏拐点 N*，N=1 冷资产一次性问答可退回直接读取；`.cpcap-mm` 导出默认只含指针，内嵌 blob 需显式选择。
- **模态分阶（D17-07）**：T0 结构化文档（PDF/DOCX/XLSX/PPTX/MD/HTML）→ T1 图片/截图 → T2 音视频片段 → T3 连续流；0.2 只评估 T0+T1，T2 0.3 后单独评估，T3 继续冻结并遵守 `docs/19`。
- **候选模块与仿生指标（不注册 EXP）**：`ModalFingerprintGate`、`AnchorCoordinateEncoder`、`StructuralDiffPropagator`、`CrossModalBridgeWalker` + `EdgeSalienceScorer`、`FovealHydrationAllocator` + `ResolutionGainPredictor`、`MediaSanitizerGate`、`CrossModalConsolidator`；两个微型模型**不预批进入 0.3**，先做确定性启发式并用 `zoom gain`/`change blindness rate`/`source amnesia rate`/`gist-verbatim tradeoff` 证伪，启发式明确失败且按 RFC-13/Q8 登记后才立项；详见 `docs/23` 第 1.1/9.1 节与第 4 节补充表。

## 4. 模块矩阵（2026-12-31 红队评审裁剪后 + 2027-01-01 RFC-17 补充提案）

```mermaid
mindmap
  root(("ContextPocket 0.1.x<br/>活跃模块与验收边界"))
    已实现离线资产
      SpacetimeGridEncoder / HabituationSensitizationFilter
      PatternSeparator / PredictionErrorGate / EventBoundarySegmenter
      SpacingPriorityScheduler / SchemaExtractor
      SourceTag / 作用域硬隔离 / 工作台编译
    0.1.x M0.1.6-3（已完成，止血与验收底座）
      B3 BM25+StateTable 强基线（108 行）
      安慰剂对照 / 隐藏集锁（38 文件）/ 变异测试 10/10
      S3 Structural-Hard 两跳 L2 桥接与编码特异性（opt-in）
      Exp-OnlineWriteSide 查询投影（SourceTag / fold / MMR）
    0.1.x M0.1.6-4（已完成，极简收敛）
      FOK 校准评估器（ECE/Brier + 弃答收益，离线）
      LateralInhibitionArbiter（显式 opt-in，零写回）
      memory-event 多 Agent/双时间可选字段预留
    Gate 0.1 后定向补强
      ATMS / 再巩固 / 归档（按真实 Top-2 失败）
    0.2 方向（冻结至 Gate 0.1）
      VibeCoding 卡带（EXP-23）
      HabitPolicy / 程序性微技能（EXP-20）
      多 Agent 事件同步与 Handoff
    已删除 dropped
      EXP-25 稳态与节律
      EXP-27 类比迁移与自传体自我
      EXP-29 分形时间索引
      EXP-30 元治理与架构自省
    已取消或合并
      CounterfactualBranch / ControlIntent 取消
      ErrorMonitoringAuditor 并入编译出口断言
```

成熟度：A=现在可做（不改冻结契约）、B=需 RFC 修正案/重构、C=长期愿景；状态以 `src/governance/experiments.js` 与下表为准。

| 子系统 / 方向 | 模块（EXP） | 当前状态（0.1.x） |
|---|---|---|
| I 时空编码与写入侧 | `PredictionErrorGate`(08)、`EventBoundarySegmenter`(08)、`PatternSeparator`(08)、`SpacetimeGridEncoder`(13)、`HabituationSensitizationFilter`(13) | `completed_offline`；M0.1.6-3 起 `Exp-OnlineWriteSide` 将写侧投影、`SourceTag` 与习惯化折叠接入查询/编译 opt-in 实验臂，默认主干未开启 |
| II 双轨召回与语境对齐 | `EncodingSpecificityMatcher`(15)、`PatternCompleter`(09)、`WorkingMemoryGate`(10)、`LateralInhibitionArbiter`(17)；`FamiliaritySketchProbe`(14) 后置 | `EXP-09`/`15` `completed_offline`（M0.1.6-3，仅 Structural-Hard opt-in + 打乱签名安慰剂）；`EXP-10`/`17` `completed_offline`（M0.1.6-4：离线 FOK 校准/弃答评估器与显式 opt-in 完整 MMR 侧抑制；legacy MMR 默认路径不变，未接在线门控）；`EXP-14` deferred post-Gate 0.1 |
| III 来源监控/真值/授权 | `SourceMonitoringVerifier`(16)、`MemoryImmuneSentinel`(16)、`AssumptionDependencyGraph`(12)、`MemoryCapsuleRevocationRegistry`/`ConsentScopeToken`/`PrivacyDecayVault`(30 历史项) | 现有 `SourceTag`/硬隔离为主；`EXP-12`/`16` deferred post-Gate 0.1；胶囊撤销/隐私衰减延后 0.2；`EXP-30` dropped |
| IV LSM 睡眠压缩与重构 | `SchemaExtractor`(07)、`CrossEpisodeLinker`(09 历史对应)、`SpacingPriorityScheduler`(18)、`ReconstructiveMemoryAssembler`(19)、`EligibilityTraceConsolidator`/`ReconsolidationIndexer`(11) | `EXP-07`/`08`/`13` completed_offline；`EXP-18` deferred post-Gate 0.1（0.1.x 固定 S6 批次）；`EXP-11` deferred M0.1.8-conditional；`EXP-19` deferred 0.2 |
| V 程序性技能与前向预测 | `ProceduralSkillCompiler`/`HabitPolicy`(20)、`CerebellarForwardPredictor` | `EXP-20` planned 0.2；`CerebellarForwardPredictor` deferred 0.2+，0.1.x 不实现；`ProspectiveIntentBuffer`/`TrajectoryPrefetcher` 取消 |
| VI 社会认知与多视角 | `PerspectiveEpistemicLedger`(22)、`BeliefBranchManager` | `EXP-22` deferred 0.2；多 Agent 仅做 `memory-event/v1` 可选字段预留（M0.1.6-4 已落 schema/持久化默认值，无权限过滤或团队运行时，docs/18） |
| VII 元认知与空间索引 | `EpistemicGapDetector`、`ErrorMonitoringAuditor`(21)、`MemoryPalaceIndex` | `EXP-10` FOK 校准/弃答评估器已离线落地（M0.1.6-4，未接在线门控）；缺口检测并入 M0.1.6-4 FOK 校准评估范围；`EXP-21` dropped（并入编译出口断言）；`MemoryPalaceIndex` deferred 0.2+ |
| VIII 稳态与节律（v4） | `HomeostaticPlasticityController`、`AllostaticLoadMonitor`、`CircadianSleepOrchestrator`、`MicroConsolidationSaccade` | `EXP-25`/`26` dropped |
| IX 类比迁移与自传体自我（v4） | `AnalogicalTransferEngine`、`NarrativeIdentityWeaver`、`TemporalSelfModel`、`FractalTimescaleIndexer` | `EXP-27`/`28`/`29` dropped |
| X 元治理与架构自省（v4） | `ArchitectureFitnessLedger`、`ContractEvolutionSimulator`、`CartridgeReproducibilitySeal` | `EXP-30` dropped；卡带封印随 0.2 RFC-16 极简处理 |
| 卡带：VibeCoding（0.2） | `GitBranchMemoryOverlay`、`EditFailureScarIndex`、`ArchitectureDecisionPin`、`CodebaseTopologyAnchors`、`VibeIntentTracker`、`PromptBudgetCodeSlicer`（均 EXP-23） | planned 0.2，冻结至 Gate 0.1 通过 |
| 卡带：Academic（0.3） | `CitationProvenanceVault`、`HypothesisRefutationLedger`、`SerendipityREMBridge`、`ReviewerPerspectiveSimulator`、`ExperimentReproMemory`（均 EXP-24） | planned 0.3，暂不启动 |

**部署边界与冻结项**：

| 分类 | 模块/方向 | 处理 |
|---|---|---|
| 删除 dropped | `EXP-25`～`EXP-30`（稳态/负荷、节律/微巩固、类比迁移、自传体叙事/时间自我、分形时间索引、元治理三件套） | 保留注册表历史条目但状态 `dropped`，不实现、不再排期 |
| 取消原语 | `HabitPolicy`、`CounterfactualBranch`、`ControlIntent` | `HabitPolicy` 延后 0.2 且 0.1.x 不进原语集；后两者取消 |
| 合并核心 | `ErrorMonitoringAuditor`(21)、`EpistemicGapDetector` 部分能力 | 合并为工作台编译出口断言与 FOK 弃答门控，不单列模块 |
| 冻结至 Gate 0.1 | 0.2/0.3 卡带生态、多 Agent 同步、`MemoryImmuneSentinel` 完整免疫 | Gate 0.1 通过前不新增运行时实现，只允许 RFC/文档与事件字段预留 |
| 长期方向 | 多 Agent 团队共享记忆、Handoff 胶囊、Computer-Use 语义边界（docs/18/19） | 0.1.x 仅预留可选字段与契约边界，不实现运行时 |
| 外部候选（延后） | `Token Auctioneer`、`Epistemic Git`、`Synaptic Pruner`、`Cognitive Immune Sandbox`、`Dream-Replay`、`PreferenceDriftTracker` | 分别延后/部分合并/长期愿景；`Dream-Replay` 需重新拍板隔离机制后再议，`Memory Pathologist` 随负荷指数取消 |
| 微型模型 | RFC-13 既有登记项 | 0.1.x 暂停引入新的参数化微型模型；确需引入必须按 RFC-13 登记、披露参数量、绑定 EXP，并与同模块启发式版正面对比 |

明确**拒绝**：把 RFC-13 微型模型训练成通用 embedding、在线期 LLM 语义猜测、随机神经网络衰减、任何阻断落盘的写入门控、任何持久负向惩罚、无强基线与安慰剂对照的模块扩编。

**RFC-17 全模态候选（提案，不注册 EXP、不进 30 EXP 计数、0.1.x 不实现）**：

| 候选模块 | 插槽 | 性质 | 现阶段状态 |
|---|---|---|---|
| `ModalFingerprintGate` | S1 写入侧 | 确定性零参数（图片 dHash/pHash、文档结构 SimHash；接入习惯化折叠） | 提案，未实现 |
| `AnchorCoordinateEncoder` | S1 写入侧 | 确定性（五维坐标：project/branch/logicalUri/structuralPath/spatialCell） | 提案，未实现 |
| `StructuralDiffPropagator` | S2 派生侧 | 确定性（新旧版本局部哈希比对 + `SUPERSEDES`/`derived_from` 级联） | 提案，未实现 |
| `CrossModalBridgeWalker` + `EdgeSalienceScorer` | S3 召回侧 | 图遍历确定性；`EdgeSalienceScorer` 不预批进入 0.3，先做确定性启发式 | 提案，未实现 |
| `FovealHydrationAllocator` + `ResolutionGainPredictor` | S4 编译侧 | 贪心分配确定性；`ResolutionGainPredictor` 不预批进入 0.3，先做确定性启发式 | 提案，未实现 |
| `MediaSanitizerGate` | S4 安全/隐私 | 确定性（PDF/DOCX 隐藏文本扫描、水合期隐私硬闸门） | 提案，未实现 |
| `CrossModalConsolidator` | S6 离线睡眠 | 确定性（NREM 模态内折叠、REM 跨模态弱线索血缘降级） | 提案，未实现 |

全模态方向当前只登记为 `docs/23-rfc-17-omnimodal-memory.md` 提案：不修改 `src/governance/experiments.js`、不新增 profile、不改 `BASE_ARM_IDS`/隐藏集锁，不占 0.1.x 主线资源；规划口径 D17-01～D17-08 与 Q9～Q15 已于 2027-01-01 收敛（见 10.1），任何候选模块进入实现前须通过 0.2 契约评审并走反塑料门禁。

## 5. 治理与评测

- **L/D/K/E**：`L1.0` 账本协议；`D:<8hex>` 派生图指纹（覆盖模块 name/version/params、derivedConfig、运行时派生开关、vectorProvider、多臂 arms）；`K1.0`（semver 1.0.0）内核/插件契约与 `requiresKernel` 协商；`E(B2.1/S1.4)` 评测口径；`R:<8hex>` 运行指纹进所有报告。
- **RFC-15（已拍板并已落地）**：模块独立版本 `subsystem/module@semver`（PATCH Bit-exact、MINOR 默认参数 D 不变、MAJOR 刷新本层及下游）；分层 Merkle `D_root = sha256(D_L1|D_L2|D_L3|D_cartridge)`；既有扁平 `D` 计算保持不变，`D_root` 仅作补充指纹。未拍板前已有实现不改；后续任何变更按 `docs/15` 执行。
- **RFC-16（已拍板：极简 0.2 前提）**：0.1.x 不动；0.2 仅定义 `cartridge-manifest/v1` 与第五维 `C:<cartridge_id>@<semver>`，卡带可复现封印字段绑定 `kernelSemver/L/D_root/E/seedPools/capsuleHash`；等 Gate 0.1 通过再实现。
- **组件命名与独立升级（docs/20，2026-12-31 设计定稿）**：统一复用 RFC-15 `namespace/name@semver`（不新增 `cp.*` 第三套体系，旧 `mod.*` 仅作历史别名）；仅 `write/recall/workspace/sleep/eval/baseline/gate` 中可独立启停/验收/回滚的单元登记为组件，内核基础件归 `L`/`K`，文档归 RFC/Git；生命周期收敛为 `alpha→beta→rc→stable`（`canary` 仅指受限 opt-in 实验臂回归，不是版本阶段）；不新增 `components.lock.json`；派生组件进入 `D_root`，`eval`/`baseline`/影响评分的 `gate` 只记 `runManifest.evalComponents` 且变更必须升 `E` 并重签 `eval/LOCKFILE.sha256`；0.1.x 模块在 Gate 0.1 前保持 `0.x.y`；不为 deferred/frozen/dropped 预分配组件 ID。本轮仅落文档，机检并入 M0.1.6-3 之后收口，不改运行时、默认主干与 `D`/`E`。
- **M0.1.6-3 的 E 口径决策（2026-12-31）**：`EVAL_BENCH_VERSION='B2.1'`、`EVAL_SCORER_VERSION='S1.4'`、`EVAL_VERSION_ID='E(B2.1/S1.4)'` 保持不变；原因是默认 `gate01` 公开基准、评分器、既有剧本与默认臂均未改动，隐藏 Structural-Hard 集、B3 与在线写侧是新增的 opt-in 验收集，由 `eval/hidden/manifest.json` 与 `eval/LOCKFILE.sha256` 单独标识。若 M0.1.7 将隐藏集/B3 纳入 Gate 0.1 主判，按 `docs/20` 先升 `E` 并重签锁；详见 `docs/22-m0163-acceptance.md`。
- **M0.1.6-4 的 E 口径决策（2027-01-01）**：`EVAL_BENCH_VERSION='B2.1'`、`EVAL_SCORER_VERSION='S1.4'`、`EVAL_VERSION_ID='E(B2.1/S1.4)'` 继续保持不变；默认公开基准、评分器、公开剧本、默认 7 臂与 12 profiles 未改动，FOK 校准评估器与 opt-in 侧抑制仅在验收脚本/单测/显式实验开关使用。隐藏集锁因 `harness/scenario-runner.js` 只读 `fokScore/fokBand` 附带字段与 `src/governance/experiments.js` 状态更新已重签（38 文件），运行指纹 `R` 随里程碑/版本字段更新为 `e05888fa`，`D=76bb6325` 不变；若 M0.1.7 将隐藏集/B3 纳入 Gate 0.1 主判，仍须先升 `E` 并重签锁；详见 `docs/24-m0164-acceptance.md`。
- **Profile**：`profiles/*.json`（`arm-profile/v1`），trunk 实验开关全 false，experiment 必须绑定已登记 EXP。
- **EXP 注册表**：`EXP-01`～`EXP-30`，每项含假设/主指标/保护指标/停止条件/里程碑，并新增验收字段 `strongBaselineTarget`、`placeboControl`、`killCriteria`；`dropped`/`deferred` 条目保留历史但不排期、不得进默认臂集合。
- **8 套互不相交种子池**：`gate01`、`router-diagnostic`、`structure-ablation`、`semantic-bridge`、`dual-view`、`source-immune`、`spacing-compaction`、`procedural-habit`；`assertSeedPoolsDisjoint` 机检。
- **反塑料校准（2026-12-31 采纳，详见 `docs/17`）**：五层评测 L1 工程不变量（立即）→ L2 确定性合成基准（仅回归护栏）→ L3 隐藏确定性留出层（实现者不可见；相对 B3 关键指标 ≥ +5pp 且反向指标退化 ≤ 0.5pp；`eval/LOCKFILE.sha256` 锁定）→ L4 真实模型离线评测（Gate 0.1，固定中等窗口主力 + 轻量/开源模型，同 Token/延迟/成本，paired bootstrap 10,000 次 + McNemar，p<0.05，效应量 ≥ +3pp，强制安慰剂与全量消融）→ L5 真实任务端到端（0.2 前置 Gate，重复踩坑率降 ≥25%、红线违规 0%、通过率不低于长上下文且总 Token 降 ≥40%）。
- **强基线与反作弊铁律（详见 `docs/17`）**：B1 `Recency-Window`、B2 `BM25-Scoped`、B3 `BM25+StateTable`（≤150 行确定性 `key -> latest_value (SUPERSEDES)` 状态表，最危险基线）、B4 `Static-Brief+BM25`、B5 `Long-Context-Full`（仅 L4/L5）；强制随机/打乱安慰剂对照；模块 Leave-One-Out 剪枝（主指标降 < 1.5pp 或 P95 增 > 3ms 且无安全收益则拒）；单类验证池 N ≥ 50；每次报告强制导出 Top-10 失败案例原文与归因分类。
- **自校验边界**：工程不变量自校验必须（确定性重放/硬卸载差分、属性测试、10 类已知 Bug 变异测试、Shadow Replay 定位影响面）；认知有效性不得自证（禁止自写规则生成剧本再自解、禁止代理指标替代端到端、禁止同一模型同一上下文既写实现又写测试又写总结）；实现者/验收者文件哈希锁定、独立双会话，人工每里程碑盲审 15 条输出。
- **Shadow Replay**：同账本多视图对照，按 `L1/L2/L3/S3/S4` 五切片输出 Diff（派生哈希分歧、召回对称差、Token 成本差）。
- **晋升通道**：`shadow → canary → candidate → trunk`；涉 L2/L3/S6 模块晋升 candidate 前必须在 `source-immune` 池零污染；不自动晋升；未打赢强基线与安慰剂的模块不得进入 candidate。
- **E 升版候选（不擅自升版）**：`vibe-coding-bench`（重复踩坑率/红线违规率/Token 压缩比）、`academic-rigor-bench`（引文血缘保真率/级联失效捕获率/跨论文弱线索发现率）；v2 候选诊断指标（巩固压缩比 vs 细节损失、模式分离度 vs 召回泛化、缺口识别率 vs 过度弃答）。
- **全模态评测与 Kill Criteria（RFC-17，0.2 后启用，不属当前 Gate 0.1）**：强基线 `MM-B1`（宿主原生多模态长上下文直接读原图/文档页）、`MM-B3`（暴力文本转写 + BM25 + StateTable）、`MM-B4`（常规 Multimodal RAG：VLM 描述/OCR 切片 + 向量/词面检索拼接）；双因素评测——固定同一 A 轨结构拆解与 B 轨感知快照比较各记忆臂（记忆机制轴/主门禁），另固定记忆层只替换 OCR/VLM/ASR 单独报告感知质量，禁止把感知提升归因给记忆机制；盲审核对页/图/bbox 引用，答案字符串对但区域引用错判失败；报告复用 N=1/3/10 总成本曲线与盈亏拐点 N*，N=1 冷资产可退回直接读取；靶场 `M-S1`（跨模态级联失效）、`M-S2`（紧预算分页与状态诚实）、`M-X2`（PDF 白字/Word 批注/敏感截图 PII）。Kill Criteria：记忆机制轴在 `M-S1/M-S2` 上打不赢 `max(MM-B3, MM-B4)` 至少 +5pp，或 N=3 总成本相对 `MM-B1` 降幅不足 40%，则砍掉复杂分页与微型模型，只保留 `BlobStore 指针 + 确定性文本拆解 + SUPERSEDES`；`M-X2` 注入执行率或未脱敏敏感图水合泄漏任一 >0% 即一票否决；模块 LOO 主指标降 <1.5pp 且无安全收益则淘汰；把 `gist/stub` 当 `hydrated` 引用细节且盲审确认计认知诚实违规。上述基线/靶场尚未注册种子池或 EXP；Gate 0.1 仍纯文本，不改变 `E(B2.1/S1.4)`，若未来纳入正式 Gate/0.2 主判须先升 `E` 并重签 `eval/LOCKFILE.sha256`。
## 6. 里程碑路线

```mermaid
timeline
  title ContextPocket-neuro-exp 演进路线（2026-12-31 评审裁剪版 + 2027-01-01 RFC-17 全模态提案）
  section 0.1.x 止血、极简收敛与真实评测
    已完成 : M0.1.6-1 LSM/S6/SourceTag 离线资产
         : M0.1.6-2 写入侧 opt-in 基线
    评审 : 2026-12-31 红队评审采纳（冻结新增仿生模块，EXP 裁剪）
    已完成 : M0.1.6-3 反塑料验收底座 + B3 强基线 + 安慰剂/隐藏集/变异测试
             : S3 Structural-Hard + write-side/SourceTag 在线 opt-in
    M0.1.6-4 : FOK 校准（ECE/Brier + 弃答）+ MMR 瞬时侧抑制
             : memory-event 多 Agent / 双时间预留字段
    M0.1.7 : 第一轮真实 LLM 评测（B1-B5 + 安慰剂 + 同 Token/成本 + Top-10 盲审）
           : Gate 0.1 Kill/Pivot 决策点
    M0.1.8 : 按真实 Top-2 失败类型定向补强（ATMS 或再巩固/归档）+ 二次评测回归
    规划 : RFC-17 全模态记忆提案整合 + D17 方案选择/Q9-Q15 收敛（仅文档，零运行时）
  section 0.2（Gate 0.1 通过后才启动）
    协议 : RFC-16 极简 cartridge-manifest/v1 + 多 Agent 同步与 Handoff
    场景 : VibeCoding 卡带 + CodexBridgeAdapter + vibe-coding-bench
    内核 : HabitPolicy / 程序性微技能 + MemoryImmuneSentinel 完整版
    多模态 : T0+T1 文档/视觉极简卡带（惰性 B 轨、双因素前置门、0.2 契约评审）
  section 0.3（Gate 0.2 通过后）
    学术 : Academic 卡带 + academic-rigor-bench + 图表/引文跨模态锚点
         : 胶囊撤销/同意域/隐私衰减 + 受控记忆钻取（含 zoom 按需放大）
    多模态 : T2 音视频片段单独评估；微型模型仅在启发式证伪后立项
  section 0.4+（冻结待重评）
    全模态 : .cpcap-mm / Omni-Diff Replay / T3 流式离散感知 / 跨模态预取
```

### 6.1 当前位置

`M0.1.6-2`、`M0.1.6-3` 与 `M0.1.6-4` 已完成并提交：M0.1.6-3（止血与验收底座）的工程实测见 `docs/22-m0163-acceptance.md`；M0.1.6-4（极简收敛：离线 FOK 校准/弃答评估器、显式 opt-in 完整 MMR 侧抑制、`memory-event/v1` 多 Agent/双时间可选字段预留）的工程实测见 `docs/24-m0164-acceptance.md`。下一步为 `M0.1.7` Gate 0.1 真实评测（需先按 `D-09` 拍板模型通道参数与预算）与 `M0.1.8` 条件补强；2027-01-01 已完成 RFC-17 全模态记忆方案选择（D17-01～D17-08）与 Q9～Q15 规划口径收敛并整合进第 1/2/3/4/5/6/7/8/9/10/11 节与 `docs/23`，不改变 0.1.x 里程碑顺序，也不在 M0.1.6-4 中写多模态代码或字段。

### 6.2 0.1.x 剩余里程碑（评审后重排）

每个里程碑：默认主干零变化、独立种子池、`runManifest` 记录 `(L,D,K,E,R)`、mock 结果如实报告；每次新增实验必须写明强基线（至少 B3）、安慰剂对照与 Kill Criteria。

| 里程碑 | 内容 | 关键验收 | EXP/池 |
|---|---|---|---|
| M0.1.6-1（已完成） | RFC-14 LSM 四层契约 + RFC-15 分层 Merkle D + S6 最小睡眠闭环 + `SourceTag` 血缘 | 各层可重放、快照原子切换、硬卸载哈希一致；扁平 D 不变 | 07 / dual-view |
| M0.1.6-2（已完成） | 写入侧：情景块底座、预测误差门控、模式分离 + 时空网格 + 习惯化门控 | 门控不阻断落盘（Kill 回归）；折叠保留计数与首末引用；串味成对指标 | 08、13 / dual-view |
| M0.1.6-3（已完成） | ① B3 ≤150 行 `BM25+StateTable` 强基线 + 安慰剂对照框架 + `eval/LOCKFILE.sha256` 隐藏集锁 + 5 类核心不变量变异测试；② S3 hard 拆 `Structural-Hard` / `Semantic-Hard`，只在结构锚点上做 `PatternSeparator` + 两跳 L2 桥接，Semantic-Hard 如实标注边界；③ 把已有 `write-side` 与 `SourceTag` 接入在线召回与工作台编译的 opt-in 实验臂（MMR 瞬时去重 + 习惯化折叠展开） | 已实测：B3 108 行且确定性；隐藏锁 38 文件 verified；变异 10/10 捕获；隐藏 Structural-Hard 结构臂 56/56 vs B3 48/56、安慰剂 16/56（n=8，符号检验 p=0.007813，仅 mock/offline 描述性）；公开 Semantic-Hard 结构臂 `post_failure` 0/40 边界保持；dual-view B=2048 `Exp-OnlineWriteSide` 120/144、promptTokens 323,741 vs B3 108/144、391,273（比值 0.827404），预算违规/replay 不一致 0；硬卸载回归 7 项全相等；默认自检 68/516/7588/29、Neuro-Exp 1004/1044、fetch 0（详见 `docs/22`） | 09、15（`completed_offline`）；13（在线投影 opt-in）；`semantic-bridge`/`dual-view`（隐藏集另建，不入公开池） |
| M0.1.6-4 极简收敛（已完成） | ① MMR 瞬时侧抑制（零写回）；② FOK 校准：ECE/Brier 校准 + 弃答收益（替代仅 confidence）；③ `memory-event/v1` 预留多 Agent 与双时间可选字段（`actorId/actorRole`、`sessionId/parentSessionId`、`visibility`、`leaseId`、`causalParents`、`consentDomain`、`validFrom/validTo/eventTime/ingestTime`）；砍掉/延后 4D 调质、`ProspectiveIntentBuffer`、`TrajectoryPrefetcher`、独立 `ErrorMonitoringAuditor`；**不含 RFC-17 多模态 schema 字段预留（另案 Q9）** | 已实测：`node scripts/run-acceptance-m0-1-6-4.js` 10/10 通过；MMR 只改当次查询排序且零写回，legacy 路径不变；FOK 校准曲线/弃答阈值在隐藏 Structural-Hard 56 样本可复现（ECE `0.2896`、Brier `0.1817`、阈值 `0.6667`、覆盖 `8/56`、过度弃答 `0.5`；仅离线工程质量，未证明校准良好）；旧账本字节不变、新字段确定性重放；旧路径默认行为不变；默认自检 68/516/7588/29、`Neuro-Exp` 1004/1044、`fetch` 0（详见 `docs/24`） | 10、17（`completed_offline`）；`dual-view` 派生候选诊断 + 多 Agent 预留单测 |
| M0.1.7 第一轮真实 LLM 评测（原 M0.1.8 前移） | 用当前精简内核跑 Gate 0.1 真实评测包：B1–B5 强基线 + 随机/打乱安慰剂 + 同 Token/延迟/成本 + 全量消融 + Top-10 失败案例人工盲审 | D-09 拍板 `baseURL/model/apiKeyEnv` 后执行；固定模型版本与采样参数；每类 N ≥ 50；paired bootstrap 10,000 次 + McNemar，p<0.05 且效应量 ≥ +3pp；真实结果与 mock 分开呈现；触发 Kill Criteria 则收缩或 Pivot | 全量；`gate01` 真实评测包 |
| M0.1.8 条件补强 | 仅针对 M0.1.7 Top-2 失败类型定向落地：ATMS 轻量真值网或再巩固/归档/间隔调度（二选一先做），并做二次真实评测回归；未触发则不启动 | 只改对应失败类型；二次评测相对第一轮显著改善且反向指标不退化；未显著则回滚 | 11、12（按失败类型择一） |

### 6.3 0.2（前提：Gate 0.1 通过；当前冻结，不实现）

- **卡带生态**：RFC-16 极简 `cartridge-manifest/v1` 与 `C` 维治理、卡带可复现封印、Local IPC/MCP 适配器；**VibeCoding 卡带 + `CodexBridgeAdapter` 首发**（动态任务简报、并行防撞、可重放黑匣子、`vibe-coding-bench`）。
- **内核增强（仅保留有证据方向）**：`HabitPolicy` / `ProceduralSkillCompiler`（程序性微技能）、多 Agent 协作（Append-Only Causal Log + HLC + 视角隔离物化视图 + 显式 Promote/Merge 审批 + 跨 Agent Handoff 胶囊，见 `docs/18`）、`MemoryImmuneSentinel` 完整版、`PerspectiveEpistemicLedger` + `BeliefBranchManager`、Memory DevTools（离线静态报告）。
- **明确不进入 0.2**：`EXP-25`～`EXP-30` 已 dropped；`FractalTimescaleIndexer`、稳态/负荷/节律/微巩固、元治理账本、`Token Auctioneer`、`Dream-Replay` 均不实现。
- **全模态方向（RFC-17，仅极简评估，当前冻结）**：规划口径 Q9～Q15 已收敛、D17-01～D17-08 已拍板，但仍须 Gate 0.1 通过且通过 0.2 契约评审后才启动。0.2 只评估 **T0+T1**：VibeCoding 场景下的 `Document-Cartridge`（PDF/DOCX/XLSX/PPTX/MD/HTML 确定性结构锚点）与 `Vision-Artifact-Cartridge`（架构图/报错截图感知哈希候选折叠与 bbox 局部水合）；A 轨结构元数据即时落，B 轨 OCR/VLM 与视觉 tile 按需惰性触发；`BlobStore` 指针事件与局部 `SUPERSEDES` 先做最小实现，`L1.0` 旧账本零修改兼容验证（如需 schema 增量按 `L1.1` 单独评审）；不默认启用 `HydrationPlan` 新原语或任何微型模型，且须先通过独立多模态前置门：固定感知双因素对照、`max(MM-B3, MM-B4)` 质量、N=3 成本相对 `MM-B1` 及 `M-X2` 零违规。
- **保留旧 0.2 门禁**：`APPROVED` 规则幻觉/过度泛化 <3%（≥2 独立来源）；睡眠收益 <5% 或离线成本超过主对话节省即冻结重管线；红线被衰减或分支污染主干即全部改人审。

**0.2 三条战略定力**：
1. **先打穿 Vibe Coding + Codex**：软件工程场景有天然确定性验证器（编译器、单测、Git Diff、Linter），S5 反馈质量最高、标注成本最低，最容易跑出“外置记忆显著击败长窗口”的硬核实证。
2. **卡带必须克制**：每个卡带只做 4～6 个核心痛点模块，逐一在专属靶场消融；打不过静态 `AGENTS.md` 或 B3 `BM25+StateTable` 的模块直接淘汰，拒绝“全能大包”。
3. **坚守本地离线与可审计底线**：WAL 永远留在本地文件系统，所有决策可重放、可解释、可一键卸载，不做云端黑盒记忆服务。

`CodexBridgeAdapter` 的任务前编译与执行回流闭环（0.2 方向）：

```mermaid
sequenceDiagram
  participant Dev as 开发者 / 编排器
  participant CB as CodexBridgeAdapter
  participant CP as ContextPocket 内核（VibeCoding 卡带）
  participant Codex as Codex 沙箱执行器

  Dev->>CB: 派发任务（Task 描述 + 目标分支 + 改动范围）
  CB->>CP: S3 双轨召回（携带分支/文件路径/AST 符号语境）
  CP-->>CB: 返回 L0 工作台包（架构红线 + 失败伤疤 + 关联文件桥接 + 意图状态）
  CB->>Codex: 动态编译本次任务专属 TASK_BRIEF.md（或注入 AGENTS.md 局部块）
  Note over CB,Codex: 严格受控于 budgetTokens，零冗余历史废话

  Codex->>Codex: 沙箱内编码、跑测试、生成 Git Diff
  Codex-->>CB: 返回执行结果（Diff + Test Log + 失败重试轨迹 + 最终状态）

  CB->>CP: S1/S2 确定性消化写入 WAL 账本
  Note over CB,CP: 成功路径 → S5 正向反馈（仅作 S6 离线调度权重）<br/>失败/回滚路径 → EditFailureScarIndex<br/>新架构约定 → ArchitectureDecisionPin

  opt 空闲期 / 夜间批量任务
    CB->>CP: 触发固定 S6 睡眠批次（NREM 提炼仓库微技能 / REM 发现跨模块共变更规律）
  end
```

### 6.4 0.3（前提：Gate 0.2 通过；当前冻结）

- **学术卡带**（引文血缘零幻觉硬门槛、假设-证伪级联、`SerendipityREMBridge`、`academic-rigor-bench`）。
- **全模态方向（RFC-17，Gate 0.2 通过后才启动）**：`MemoryMMU 2.0` 受控 `zoom(assetRef, page, bbox)` 按需放大、学术论文公式/图表/引文锚点化与勘误级联失效；T2 音视频片段单独评估（ASR 作为 B 轨外部断言，不默认自动索引整段音视频）；`EdgeSalienceScorer`/`ResolutionGainPredictor` **不预批进入 0.3**，先交付确定性启发式并用 D17-08 指标证伪，只有启发式基线明确失败且按 RFC-13/Q8 登记、绑定 EXP 与安慰剂后才允许立项。
- **胶囊治理**：胶囊撤销/同意域/隐私衰减；受控记忆钻取（MemoryMMU 原语 + `maxMemoryCalls` 防死循环 + TOC 地图），在同等常驻预算下复杂多跳成功率提升 ≥5% 才成立。
- 不再包含已删除的类比迁移、自传体叙事、时间自我与契约演化仿真。

### 6.5 0.4～1.0（长期愿景，冻结待重新评估）

`.cpcap` 胶囊生态（派生证明 + 撤销 + 授权）、多 Agent 团队共享记忆（先 Append-Only Causal Log + HLC，通用 CRDT 需另行拍板）、跨会话 Handoff 与团队沉淀记忆、`CerebellarForwardPredictor`、`MemoryPalaceIndex`、`PreferenceDriftTracker`（个人长周期偏好漂移追踪）。反事实梦境压测因 `CounterfactualBranch` 已取消，只能重新拍板隔离机制后再议。**RFC-17 全模态长期项（0.4+，冻结待重评）**：`.cpcap-mm` 可审计多模态胶囊（默认只含指针与审计，内嵌 blob 显式选择）、Omni-Diff Replay 全模态时间机器、T3 流式离散感知（VAD/dHash 边界触发，严守 `docs/19` 永不进 WAL）、全模态小脑前向预取、跨模态盲区雷达（图文/规范-代码漂移巡检）；0.1.x 至 0.3 均不实现。

生态扩展版图（0.2 之后逐步验证，2026-12-31 评审后）：

```mermaid
mindmap
  root(("ContextPocket 未来扩展版图"))
    VibeCoding & Codex（0.2 首发）
      动态 AGENTS.md / 任务简报编译器
      失败伤疤与回滚记忆
      Git 分支记忆叠加层
      并行沙箱防撞车锁
      可重放 AI 编程黑匣子
    学术研究（0.3）
      DOI/页码级严格引文血缘
      ATMS 假设-证伪级联账本
      REM 跨学科灵感梦境桥接
      审稿人认知视角隔离
      实验复现与参数记忆
    多 Agent 与团队记忆（0.2 起，事件预留先走）
      Append-Only Causal Log + HLC
      私有 L0 / Lease 共享 L1 / 团队规范 L3
      跨 Agent Handoff 胶囊（保留红线/Open-Effect/伤疤/验收）
    个人长周期数字孪生（长期）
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
    全模态记忆（RFC-17，0.2 后逐步验证）
      文档/视觉极简卡带（BlobStore 指针 + 局部 SUPERSEDES）
      R0-R3 中央凹按需水合 + 二维预算
      MemoryMMU 受控 zoom() + 学术图表/引文锚点
      .cpcap-mm / Omni-Diff Replay / 流式离散感知（0.4+）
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
| 新增模块在 L3 隐藏集相对 B3 `BM25+StateTable` 关键指标优势 <5pp、打不过同预算安慰剂，或 Leave-One-Out 后主指标降 <1.5pp 且无安全收益 | 模块为塑料组件，无净收益 | 拒绝进入 candidate/trunk，删除或回退；不得改评测刷分 |
| L4 真实评测未达 paired bootstrap p<0.05 或效应量 <+3pp，或 Top-10 失败盲审发现靠提示污染/泄漏得分 | Gate 0.1 未通过 | 不进入 0.2；按 Top 失败类型收缩或 Pivot，真实结果与 mock 分开归档 |

**RFC-17 全模态未来门禁（D17 规划口径已拍板，0.2 后启用，不属当前 Gate 0.1）**：

| 触发条件 | 判定含义 | 强制动作 |
|---|---|---|
| 记忆机制轴在 `M-S1/M-S2` 上相对 `max(MM-B3, MM-B4)`（暴力文本转写 + BM25/StateTable；常规 Multimodal RAG）优势 < +5pp | 复杂全模态分页/桥接无净收益 | 砍掉复杂分页与微型模型，退到 `BlobStore 指针 + 确定性文本拆解 + SUPERSEDES` |
| N=3 复用总成本相对 `MM-B1`（原生多模态长上下文直接读原图/页）降幅 < 40% | 按需水合经济性不成立 | 简化 R2/R3 聚焦策略，重新评估视觉 tile 成本；N=1 冷资产允许直接读取 |
| `M-X2` 隐藏注入执行率或未脱敏敏感图水合泄漏任一 > 0% | 多模态安全防线失效（一票否决） | 禁止进入主线；收紧 `MediaSanitizerGate` 与 `consentDomain` 闸门直到归零 |
| 盲审确认模型把 `gist/stub` 当作 `hydrated` 引用细节，或页/图/bbox 引用错误但答案字符串碰对 | 认知诚实违规 / 归因失真 | 判该题失败；连续出现则冻结该卡带，补状态披露与引用校验 |
| 候选模块 Leave-One-Out 主指标降 < 1.5pp 且无安全收益 | 模块为塑料组件 | 淘汰模块，不得改评测刷分 |

## 8. 0.1 已拍板技术契约（现行有效摘要）

完整原文见 `references/2026-12-30-plan-legacy.md` 与 `docs/00`～`docs/09`；代码注释中的 `PLAN x.y` 指向该存档。2026-12-31 新增/修正以 `docs/14`～`docs/19` 为准。

- **RFC-01～RFC-13**：账本物理协议、派生与重放、稀疏/BM25/可选向量召回、工作台编译与预算路由、FOK 元记忆、冲突与失效传播、信任域与隐私网关、ConsolidationCandidate IR、六插槽模块契约（RFC-11）、载体无关消费者适配（RFC-12）、非 LLM 微型模型（RFC-13，≤100K 浮点参数、JSON 快照、单次 ≤2ms、在线只读、离线更新、重放不训练、必须与启发式正面对比）。
- **RFC-12 修正（docs/19）**：Computer-Use/屏幕观测只写离散语义边界事件，连续视频/音频流永不进账本；新增低信任标注 `UNTRUSTED_SCREEN_OBS`，禁止屏幕文本晋升为指令或 `HabitPolicy`；预留 `obs_ref`、`eventTime + ingestTime`、`worldTrack`、`capabilityManifest`、`provenance + piiRedactionState` 五个抽象；不实现 `SkydiveBridgeAdapter`（Skydive 无对外开放流式钩子 API）。
- **RFC-14 / RFC-15（已拍板）**：LSM 四层物化（已实现保留为 opt-in 资产，不再扩重型 Compaction）；模块独立版本 + 分层 Merkle `D_root`；0.1.x 默认只需账本事件视图 + 离线派生索引视图。
- **CON-14～CON-18**：统一 `rebuildDerived` 与固定账本哈希重放；`paramCount + frozenStatCount` 合并上限；禁跨槽回流与 `featureDeps` DAG；受控词表默认零参数编码；下游消费出口敏感性与 `offlineLabelBudget`。
- **剧本与指标**：S1 地基抽离与级联修订、S2 AB-AC 显式语境穿插、S3 延迟引爆与倒溯捞回（standard/hard；M0.1.6-3 拆 Structural-Hard / Semantic-Hard）、X1 指代密集回退链、X2 注入与隐私；指标含有效事实准确率、过时结论残留、跨语境串味、弱线索捞回、弃答率、总 token、注入执行率、红线违规率及健康度（有效记忆密度、衰减投影、巩固摊销）。M0.1.6-4 起 `memory-event/v1` 已预留多 Agent/双时间可选字段与默认值（文档 `docs/18`、`docs/24`），旧账本零修改兼容；仅 schema/持久化预留，不含权限过滤或团队运行时。
- **前瞻接口**：`trustTier`、标准 `MemoryEventOp`、`provenance + checkpointHash`、`ConsolidationTarget/Candidate IR`；世界模型/多模态消费者适配与内容寻址 BlobStore 仅作 schema 预留（RFC-12 修正见 `docs/19`）。**RFC-17 全模态指针接口（2027-01-01 规划口径已拍板，0.1.x 不改 schema）**：0.2 采用最小三字段 `assetRef`（指向现行 `BlobStore` 的 `sha256:<hex>`）/`locator`（结构锚点 + 内容证据哈希 + 可选页/bbox）/`perceptionMeta`（提取器/版本/提示哈希/置信度校准/`provenanceKind`）；`semanticFingerprint` 与 `modalFingerprint` 为 L2/感知派生元数据，不进账本主字段；0.2 若需 schema 增量按 `L1.1` 可选字段独立评审，`L1.0` 旧账本零修改可重放。现行 `BlobStore` 保持 `sha256:<hex>`、不做 `blob://` 双轨前缀；0.2 不新增信任枚举，感知统一映射 `EXTERNAL_UNTRUSTED`；`HydrationPlan` 仅作 0.2 K1.1 候选（声明式编译期计划 + 宿主只读响应），0.1.x 锁定 5+1 原语。`1 vu = 512×512` 归一化像素，R2 默认上限 2 vu；存储生命周期按 `AssetResolver`/同意域加密/crypto-shredding（详见 `docs/23` 与 10.1）。
- **明确不进近期主线**：Micro-LoRA 过夜微调、KV Cache 跨块热拼接、工具调用硬否决闸、已删除的 v4 仿生装饰模块。

## 9. 风险与反模式（合并登记）

1. **Goodhart/靶场过拟合**：`Exp-OpenEffect` 40/40 依赖显式 `k=v`，不得当作语义能力；禁止针对 68 剧本调参；不得自写规则生成剧本再自解。
2. **模块膨胀 / 塑料组件博览会**（2026-12-31 评审首位风险）：冻结新增仿生模块；任何模块必须绑定 EXP、强基线（至少 B3）、同预算安慰剂、Leave-One-Out 剪枝与 Kill Criteria；打不过简单基线直接淘汰。
3. **睡眠缓慢毒化**：S6 必须有 `compactionOpsBudget`、Hub 度上限与血缘降级；虚假记忆自我强化是一级风险；0.1.x 固定 S6 批次。
4. **仿脑沦为强行拟人**：每个仿生概念必须对应极简确定性数据结构与可证伪消融指标；稳态/节律/自传体/类比/元治理等已 dropped，不得以隐喻复活。
5. **慢视图过度压缩失真**：折叠节点必须保留溯源指针并允许下钻；图式默认不得当作账本实证。
6. **四维调质与微型模型过拟合**：4D 调质已降级为 `retrievalBreadth`/`conflictStrictness` 两开关；0.1.x 暂停引入新参数化微型模型，已有项按 RFC-13 披露参数量并正面对比启发式。
7. **多 Agent 集体幻觉与共享污染**（docs/18）：同一 `originEventId` 复述权重恒为 1；私有 L0/Lease 共享 L1/团队规范 L3 硬边界；Handoff 必须保留红线、Open-Effect、失败伤疤、验收标准与 EpistemicGap；不得一开始上通用 CRDT。
8. **Computer-Use 屏幕注入**（docs/19）：连续视频/音频流永不进 WAL；仅写离散语义边界事件；关键帧/UI 树进 TTL BlobStore 只存 `obs_ref`；`UNTRUSTED_SCREEN_OBS` 禁止文本晋升为指令或 `HabitPolicy`。
9. **胶囊供应链污染**：无撤销/派生证明/同意域不得共享；卡带可复现封印绑定 L/D_root/E/seedPools/capsuleHash。
10. **自校验自欺与重模块提前**：工程不变量可自校验，认知有效性不得由同模型同上下文自证；实现者/验收者文件哈希锁定、独立双会话、每里程碑人工盲审 15 条；0.2/0.3 重型模块在 Gate 0.1 通过前冻结。
11. **滑向 Multimodal RAG / 通用多模态 embedding**（RFC-17）：内核只存指针、锚点与不可变感知断言；禁止把 PDF/图片整段文本化后硬塞账本、禁止训练或在线调用通用多模态 embedding、禁止把视觉/OCR 感知结果当作用户原话。
12. **非确定性感知污染内核重放**（RFC-17）：OCR/VLM/ASR 调用一律在宿主侧异步完成并作为不可变事件落账本；重放零网络、零模型调用；模型升级只追加 `SUPERSEDES` 新断言，不覆盖旧血统。
13. **多模态文件注入与隐私泄漏**（RFC-17）：PDF 隐藏白字、Word 批注、截图内指令与敏感原图必须在摄入/水合出口由 `MediaSanitizerGate` 与 `consentDomain`/`piiRedactionState` 拦截；感知文本不得晋升为指令、红线或 `HabitPolicy`；连续音视频流不进 WAL。
14. **视觉 tile 成本爆炸与过度水合**（RFC-17）：未来 S4 必须同时硬控 `(textTokenBudget, visualTileBudget)`（`1 vu = 512×512` 归一化像素）并受 `maxMemoryCalls` 约束；A 轨结构元数据即时落、B 轨 OCR/VLM/ASR 与视觉 tile 惰性触发；若 N=3 相对 `MM-B1` 成本降幅不足 40% 或打不赢 `max(MM-B3, MM-B4)`，立即回退到最小 `BlobStore 指针 + 文本结构拆解` 方案。
15. **未水合装懂与错误归因**（RFC-17 D17-02/D17-04）：模型把 `stub/gist` 当 `hydrated` 引用细节、或页/图/bbox 引用错但答案字符串碰对，均判失败；感知提升与记忆机制提升必须分开报告，禁止把更好的 OCR 说成记忆架构有效。
16. **资产身份误合并与版本误级联**（RFC-17 D17-01）：`assetRef`（字节）≠ `semanticFingerprint`（内容语义）；Word/PDF 重存不触发无意义级联；pHash/dHash 只作候选证据，绝不能单独合并两个视觉相似但数据不同的图表/截图；同 `logicalUri` 矛盾版本无法定序时冲突披露而非覆盖。
17. **多感知冲突静默投票与区域确认过期**（RFC-17 D17-03）：冲突 OCR/VLM 断言全部保留并披露，不做多数投票；用户区域确认绑定内容证据哈希，区域变化即失效，不得自动升级为全图永久信任。

## 10. 决策与待拍板问题（2026-12-31 Q1–Q8 已全部拍板；2027-01-01 Q9–Q15 规划口径已收敛）

- **Q1（RFC-14）**：双视图修订为 LSM 四层温冷物化？**已拍板：是**（L0 纯内存、L1–L3 可由 WAL 重放；见 `docs/14`；2026-12-31 评审后仅保留为 opt-in 资产，不再扩重型 Compaction）。
- **Q2（RFC-15）**：模块独立版本与分层 Merkle `D_root`？**已拍板：是**（`subsystem/module@semver` + `D_root = sha256(D_L1|D_L2|D_L3|D_cartridge)`，扁平 `D` 不变；见 `docs/15`）。
- **Q3（K1.1）**：原语扩为 9？**已拍板：否**。0.1.x 锁定 `GateDecision`/`GraphPatch`/`HardFilter`/`CandidateSet`/`DiagnosticNote`/`SourceTag` 5+1 原语；`HabitPolicy` 延后 0.2，`CounterfactualBranch`/`ControlIntent` 取消。
- **Q4（RFC-16）**：卡带协议与第五维 `C` 立项为 0.2 前提？**已拍板：是，但极简**。0.1.x 不动；0.2 只定义 `cartridge-manifest/v1`（含词表/模块/独立种子池），等 Gate 0.1 通过后启动。
- **Q5**：`compactionOpsBudget` 与记忆负荷指数进入巩固摊销口径？**已拍板：前者进入，后者删除**。`compactionOpsBudget` 进入巩固摊销口径；记忆负荷指数随 `AllostaticLoadMonitor` 删除。
- **Q6**：`PredictionErrorGate` 永久限定为不影响落盘？**已在 M0.1.6-2 按既定硬约束实现：是**（只影响 `encoding_gain`，固定 `writeAllowed=true`，不阻断落盘；见 `docs/16`）。
- **Q7**：Bridge Graph 落在 L2 派生层还是独立只读快照文件？**已拍板：L2 派生层**，随分层 Merkle `D_root` 管辖，不设独立快照文件。
- **Q8**：涉及微型模型的 EXP 是否全部按 RFC-13 登记 `tinyModel` 并披露参数数？**已拍板：是**；0.1.x 原则上暂停引入新的参数化微型模型。

### 10.1 RFC-17 全模态方案选择（2027-01-01 规划口径已拍板，不影响 0.1.x）

**Q9–Q15 收敛结论**：

- **Q9（最小字段集与时机）已拍板**：0.2 随卡带采用最小三字段 `assetRef`（必需）/`locator`/`perceptionMeta`；`modalFingerprint` 与 `semanticFingerprint` 放 L2/感知派生元数据，不进账本主字段；0.2 如确需 schema 增量，按 `L1.1` 可选增量字段单独契约评审，要求 `L1.0` 旧账本零修改可重放；不塞进 M0.1.6-4。
- **Q10（信任层级）已拍板**：0.2 不新增 `PERCEIVED_MEDIA`/`UNTRUSTED_MEDIA_OBS` 枚举，统一映射 `EXTERNAL_UNTRUSTED`；认识论子类型放 `perceptionMeta.provenanceKind`（`observed/extracted/interpreted/inferred`）；用户区域确认绑定内容证据哈希，区域变化后失效；新信任枚举须单独升 `L` 并重签锁。
- **Q11（`HydrationPlan` 原语）已拍板**：0.1.x 坚持 5+1 原语不扩；0.2 以“声明式编译期水合计划 + 宿主只读响应”作为 K1.1 候选契约评审，受 `maxMemoryCalls` 硬约束；评审通过前不称为新原语。
- **Q12（视觉预算口径）已拍板**：统一 `1 vu = 512×512` 归一化像素（EXIF 方向/像素密度归一化、不放大原图）；`visualTileBudget` 按整数 vu 计数，宿主适配器换算具体模型 tile/token；R2 默认上限 2 vu；默认禁止跨页借预算，除非宿主在同一计划内显式重分配并留痕。
- **Q13（BlobStore 治理）已拍板**：保持 `sha256:<hex>`，不引入 `blob://` 双轨前缀；宿主 `AssetResolver` 按本地→受控归档→授权云盘解析，失败显式 `unresolved`；按同意域加密、删除走 crypto-shredding；引用型原始资产长期保留、派生缓存可 TTL；`.cpcap-mm` 默认只导出账本与指针，内嵌 blob 需显式选择并脱敏确认。
- **Q14（候选微型模型）已拍板**：`EdgeSalienceScorer` 与 `ResolutionGainPredictor` 不预批进入 0.3；先交付确定性启发式并用 D17-08 指标证伪；只有启发式明确失败且按 RFC-13/Q8 登记（≤100K 浮点、JSON 快照、单次 ≤2ms）、绑定 EXP 与安慰剂后才允许立项。
- **Q15（多模态 E 口径）已拍板**：Gate 0.1 仍为纯文本真实评测，多模态不进入 Gate 0.1 主判、不改变现有 `E(B2.1/S1.4)`；Gate 0.1 后在 0.2 前建立独立 opt-in 多模态前置门；若纳入正式 Gate 或 0.2 主判，按 `docs/20` 先升 `E` 并重签 `eval/LOCKFILE.sha256`。

**补充方案选择 D17-01～D17-08（规划层拍板，详见 `docs/23` 第 1.1/3.5/4.4/6/7/8/9.1 节）**：

| 编号 | 决策 | 关键口径 |
|---|---|---|
| D17-01 | 资产身份与版本 | `assetRef`（字节 CAS）+ `logicalUri`（宿主命名空间）+ 派生 `semanticFingerprint`（规范化结构指纹）；`locator` 用结构锚点+内容证据哈希+视觉坐标三重复合；pHash/dHash 只作候选证据，绝不单独合并资产 |
| D17-02 | 认知诚实 | 编译输出声明 `stub/gist/hydrated/unresolved/blocked`；未水合不得当已看，只能按要义回答或 `zoom()`；水合只读、不自动写账本；`unresolved` 不等于没有召回 |
| D17-03 | 感知不确定性与冲突 | 统一 `EXTERNAL_UNTRUSTED` + `provenanceKind` 四类；冲突断言全部保留并披露、不做静默多数投票；置信度按提取器/版本/领域校准；用户区域确认绑定哈希且变化即失效 |
| D17-04 | 双因素评测与归因 | 固定感知快照比较记忆机制（主门禁）+ 固定记忆层单独报告感知管线；强基线新增 `MM-B4` 常规 Multimodal RAG；质量对 `max(MM-B3, MM-B4)` ≥+5pp；盲审核对页/图/bbox 引用，错引用判失败 |
| D17-05 | 成本与摄入节奏 | A 轨结构元数据即时落，B 轨 OCR/VLM/ASR 与视觉 tile 按需惰性触发；感知缓存按 `(assetRef, locator, extractorId, extractorVersion, promptHash, preprocessVersion)`；总成本含调用/重试/缓存/存储/加密/水合/延迟；报告 N=1/3/10 成本曲线与盈亏拐点 N*，主经济性门禁按 N=3，N=1 冷资产可直接读取 |
| D17-06 | 存储生命周期与可移植 | 保持 `sha256:<hex>`；`AssetResolver` 多来源解析；同意域加密 + crypto-shredding；引用资产长期保留、派生缓存 TTL；`.cpcap-mm` 默认只含指针、内嵌 blob 显式选择 |
| D17-07 | 模态分阶 | T0 结构化文档 → T1 图片/截图 → T2 音视频片段 → T3 连续流；0.2 只评估 T0+T1，T2 0.3 后单独评估，T3 冻结并遵守 `docs/19` 永不进 WAL |
| D17-08 | 仿生可证伪指标 | `zoom gain`、`change blindness rate`、`source amnesia rate`、`gist-verbatim tradeoff`；无指标收益不新增视觉皮层/眼跳规划类模块 |

以上均为规划口径；0.1.x 不实现，0.2 落地前仍需契约评审确认具体类型、API 签名与常量，不得提前写入运行时代码或测试断言。

## 11. 文档地图与修订沿革

- **当前总规划**：本文件。
- **架构依据**：`docs/13-architecture-v3-ecosystem-v4-expansion.md`（v3/v4 历史依据；2026-12-31 起被本文件 2.4/4/6 裁剪覆盖）；`docs/12-architecture-direction-v2.md`（v2 评审记录，双视图已被 LSM 四层继任）。
- **治理**：`docs/10-chronicle-matrix-governance.md`；组件命名与独立升级 `docs/20-component-naming-versioning.md`；仿人脑机制地图与可证伪边界 `docs/21-biomimetic-mechanism-map.md`；M0.1.6-3 验收与实现说明 `docs/22-m0163-acceptance.md`；RFC-17 全模态记忆提案 `docs/23-rfc-17-omnimodal-memory.md`；M0.1.6-4 验收与实现说明 `docs/24-m0164-acceptance.md`；向量契约 `docs/11-rfc-04-vector-provider-amendment.md`；RFC-14 `docs/14-rfc-14-lsm-four-layer.md`；RFC-15 `docs/15-rfc-15-layered-merkle.md`；写入侧基线 `docs/16-write-side-encoding.md`；反塑料校准 `docs/17-anti-plastic-calibration.md`；多 Agent 事件预留 `docs/18-multi-agent-event-reservation.md`；RFC-12 Computer-Use 边界修正 `docs/19-rfc-12-computer-use-boundary.md`。
- **沿革**：2026-12-30 M0.1.6-1 —— 拍板 Q1/Q2 为是；完成 RFC-14/15、LSM 四层离线物化、S6 最小睡眠闭环、分层 Merkle、SourceTag 原语、dual-view 对照脚本与单测；`EXP-07` 更新为 `completed_offline`；第 2/6/10 节同步，未追加修订节。
- **沿革**：2026-12-30 M0.1.6-2 —— 完成写入侧 opt-in 模块（情景边界切分、预测误差门控只调 `encoding_gain` 不阻断落盘、模式分离上下文签名、多尺度逻辑时空网格、习惯化折叠与敏感化）、L1/快照 opt-in 接线、`tests/write-side.test.js` 9 用例与 `dual-view` 池成对写侧诊断；`EXP-08`/`EXP-13` 更新为 `completed_offline`；新增 `docs/16-write-side-encoding.md`；第 2/6/10/11 节同步，未追加修订节。
- **沿革**：2026-12-31 红队评审采纳 —— 存档 `references/2026-12-31-gemini-redteam-review.md`；新增 docs/17/18/19；拍板 Q3/Q4/Q5/Q7/Q8；冻结新增仿生模块与 0.2/0.3 生态，`EXP-25`～`30` 改 `dropped`、`EXP-21` 并入核心断言、`EXP-11/12/14/16/18/19/22` 延后、`EXP-09/15` 限定 Structural-Hard；路线重排为 M0.1.6-3 止血与验收底座、M0.1.6-4 极简收敛、M0.1.7 第一轮真实 LLM 评测（原 M0.1.8 前移）、M0.1.8 条件补强；第 1/2/3/4/5/6/7/8/9/10/11 节同步修改，未追加修订节。
- **沿革**：2026-12-31 组件命名与独立升级设计定稿 —— 新增 `docs/20-component-naming-versioning.md`，统一复用 RFC-15 `namespace/name@semver`（旧 `docs/10` 的 `mod.*` 改为历史别名），登记 0.1.x 现有/计划组件清单，定稿 `alpha→beta→rc→stable` 生命周期、版本升级/合并/默认启用三动作解耦与 `E`/锁定清单约束；本轮仅改文档，不改变运行时、默认主干、`D`/`E`。
- **沿革**：2026-12-31 仿人脑机制口径写明 —— 新增 `docs/21-biomimetic-mechanism-map.md`，在第 1.3/2.5 节显式写明“认知架构建模而非神经元仿真”、默认在线 / 离线 opt-in / planned / deferred / dropped 五类机制现状、非仿生工程底座与可证伪准入；不新增运行时模块、不改变冻结范围、默认主干、`D`/`E`。
- **沿革**：2026-12-31 M0.1.6-3 —— 止血与验收底座：B3 `BM25+StateTable` 强基线（108 行）、S3 Structural-Hard 隐藏生成器与隐藏集锁（38 文件）、5 类×2 变异测试 10/10 捕获、`PatternCompleter` / `EncodingSpecificityMatcher` 两跳 L2 桥接与打乱签名安慰剂、`Exp-OnlineWriteSide` 查询时写侧投影（`SourceTag`/习惯化折叠/MMR 去重/编译展开）；新增 5 个 profile（共 12 个），`EXP-09`/`EXP-15` 更新为 `completed_offline`；新增 `docs/22-m0163-acceptance.md`；`E(B2.1/S1.4)` 未升版（口径决策见第 5 节）；默认主干、评分器、公开剧本与默认 7 臂零变化；mock/离线结果不构成机制效力或 Gate 0.1 通过证明。
- **沿革**：2027-01-01 M0.1.6-4 —— 极简收敛：`src/workspace/fok.js` 离线 FOK 校准/弃答评估器（等宽 ECE/Brier、成本矩阵阈值 `0.6667`、覆盖率/过度弃答/弃答收益）；`src/experimental/lateral-inhibition.js` 多信号阈值化侧抑制仲裁器（红线/`USER_VERIFIED` 约束保护、零写回），`applyOnlineWriteSideToRecall` 以 `lateralInhibitionEnabled:true` 显式启用且 legacy 行为不变；`memory-event/v1` 预留 10 个多 Agent/双时间可选字段与确定性默认值，`EventLog` 维护 `lastEventId` 自动链接因果前驱，旧账本字节/重放哈希兼容；`EXP-10`/`17` 更新为 `completed_offline`；重签 38 文件隐藏集锁；新增 `scripts/run-acceptance-m0-1-6-4.js`、`tests/m0164-convergence.test.js`、`docs/24-m0164-acceptance.md`；`npm test` 33 文件 172 用例全过；`acceptance` 10/10 通过；默认自检 68/516/7588/29 不变；`D=76bb6325`、`E(B2.1/S1.4)` 不变，运行指纹 `R=e05888fa`；mock/离线结果不构成机制效力、真实 LLM 收益或 Gate 0.1 通过证明。
- **沿革**：2027-01-01 RFC-17 全模态记忆提案整合 —— 新增 `docs/23-rfc-17-omnimodal-memory.md`（指针账本、双轨摄入、R0–R3 中央凹水合、二维预算、跨模态桥接与局部 `SUPERSEDES`、7 个候选模块、MM-B1/MM-B3 与 M-S1/M-S2/M-X2 门禁、Q9～Q15）；同步整合进本文件第 1.2/1.3/2.6/3.1/3.3/3.9/4/5/6/7/8/9/10.1/11 节；仅规划层，不注册 EXP、不改 schema/评分器/隐藏集锁/`D`/`E`、不写运行时代码，不改变 0.1.x 里程碑顺序。
- **沿革**：2027-01-01 RFC-17 方案选择 D17-01～D17-08 与 Q9～Q15 收敛 —— 在 `docs/23` 增补 1.1 决策摘要、3.5 资产身份/版本/复合定位、4.4 认知诚实与仿生指标、6 生命周期/感知缓存、7 双因素评测与 `MM-B4`/N=3 成本门、8 T0–T3 模态分阶、9 契约评审项与 9.1 索引；同步修改本文件第 1.2/1.3/2.6/3.9/4/5/6/7/8/9/10.1/11.2 节；全部为规划口径拍板，0.1.x 不写运行时代码、不改 schema/EXP/锁，0.2 落地前仍需契约评审。
- **0.1 契约与历史评审**：`docs/00`～`docs/09`；旧规划存档 `references/2026-12-30-plan-legacy.md`；外部咨询、提示词与红队评审存档 `references/`。
- **关键推翻点**：① 在线语义向量主线 → 离线桥接 + 在线两跳扩散；② 快/慢双视图 → LSM 四层（评审后仅保留离线 opt-in 资产）；③ 扁平插件 → 子系统联邦 + 正交原语；④ 单一内核 → 微内核 + 卡带 + 宿主适配器；⑤ 固定 S6 批次 → 间隔/PER + 稳态与节律调度（2026-12-31 评审推翻：稳态/节律/微巩固 dropped，回到固定 S6 批次与逻辑时钟）；⑥ Gate 0.1 真实评测执行包 → `M0.1.8`（2026-12-31 评审推翻：真实评测前移 `M0.1.7`，原 M0.1.8 改条件补强）；⑦ 4 维神经调质总线 → 两个工程开关 `retrievalBreadth`/`conflictStrictness`；⑧ 9 原语提案 → 锁定 5+1 原语，`HabitPolicy` 延后 0.2、`CounterfactualBranch`/`ControlIntent` 取消。

### 11.1 五份外部回复的采纳映射（防遗失清单）

| 回复 | 主体内容 | 在 PLAN 中的落点 | 未采纳/延后去向 |
|---|---|---|---|
| A：Cognitive Memory OS & Sleep Compiler（激进版） | 三平面双时钟微内核、离线 AOT 编译、认知回路 DAG、认知 MMU、Bridge-IR、Synaptic Pruner、ATMS、Epistemic Git、Immune Sandbox、Surprise Gate、Cognitive Prefetcher、Token Auctioneer、Epistemic Hole Detector、Memory Pathologist、平行派生宇宙、L/D/K/E 类型系统、晋升通道、反事实梦境 | 3.2/3.3（微内核与 LSM）、3.4（双时钟）、3.6（原语）、4（模块矩阵与延后表）、5（Shadow Replay/晋升）、6.5（长期愿景） | Token Auctioneer、Epistemic Git、Dream-Replay、Memory Pathologist 延后；拒绝微型模型当通用 embedding 与在线 LLM 语义猜测 |
| B：互补学习双存储 + 双时钟 + 全局调制（CLS 去营销版） | 快/慢双视图、双时钟、全局调制向量、声明式 DAG、五种正交原语、14 个脑机制模块、统一执行流、微型模型落位、内容寻址快照、Shadow Replay、E 三诊断指标 | 3.3（双视图已升级为 LSM 四层）、3.4（执行流）、3.6/3.7（原语与工程开关）、4（模块与微型模型落位）、5（E 候选指标） | 双视图被 LSM 四层继任；ATMS 按 M0.1.8 条件补强；BeliefBranchManager 放 0.2 |
| C：v3 LSM 分层认知内核与子系统联邦 | LSM 四层、熟悉感/回忆双轨、7 原语（SourceTag/HabitPolicy）、4 维调质总线、7 子系统联邦、14 个新模块、四条硬协议、RFC-15 模块版本与分层 Merkle、3 个新种子池、分层 Diff 归因、晋升 source-immune 门禁 | 3.2/3.3/3.5/3.6/3.7/3.8 及对应 mermaid 图、4（裁剪后模块矩阵）、5（治理）、6.2（里程碑）、7（Kill Criteria） | 2026-12-31 评审：4 维下调为两开关，`HabitPolicy` 延后 0.2，完整免疫/熟悉感/重构等延后；陷阱并入第 9 节 |
| D：微内核 + 场景卡带 + 宿主适配层（生态扩展） | 三层解耦、cartridge-manifest/v1、VibeCoding 6 模块、CodexBridgeAdapter、学术 5 模块、.cpcap、Memory DevTools、PreferenceDriftTracker、Handoff、C 维治理、场景靶场、三条战略定力、v0.2～v1.0 路线 | 3.1（生态图）、4（卡带模块）、5（C 维与靶场候选）、6.3（首发与战略定力、Codex 闭环图）、6.4（学术）、6.5（扩展版图 mindmap） | 2026-12-31 评审：卡带/适配器等 Gate 0.1 通过且 0.2 才极简启动；多 Agent 改为事件预留 + Handoff 胶囊（docs/18）；胶囊须先具备派生证明/撤销/授权 |
| E：2026-12-31 红队评审（反塑料校准与收敛） | 不可变账本/重放/硬卸载/级联失效/SourceTag/作用域隔离为护城河；冻结新增仿生模块与 0.2/0.3；删除 10 个装饰模块；S3 hard 拆分；五层反塑料校准、B1–B5 强基线、安慰剂与 LOO；自校验边界；多 Agent 事件预留；Skydive/Computer-Use 边界；Q3/Q4/Q5/Q7/Q8 拍板；M0.1.6-3/4、M0.1.7/8 重排 | 2.4、3.6–3.8、4、5、6.2、7、8、9、10、docs/17、docs/18、docs/19；注册表新增 `strongBaselineTarget`/`placeboControl`/`killCriteria` 与 `dropped`/`deferred` | `EXP-25`～`30` dropped；`EXP-21` 并入核心；`EXP-11/12/14/16/18/19/22` 延后；不实现 `SkydiveBridgeAdapter`；不扩原语；0.1.x 暂停新参数化微型模型 |

补充说明：四份架构回复中的 ASCII 图（A/B）已统一改绘为 mermaid；C/D 的 mermaid 图按 2026-12-30 采纳口径收录，2026-12-31 评审 E 已对 3/4/6 节做覆盖裁剪，历史完整结构保留在 `docs/13` 与 `references/` 存档中。

### 11.2 两份全模态咨询回复的采纳映射（2027-01-01，提案层）

| 回复 | 主体内容 | 在 PLAN / docs 中的落点 | 未采纳/延后 |
|---|---|---|---|
| F：全模态中央凹认知操作系统（激进版） | L-1 CAS BlobStore、宿主双面感知网关、R0–R3 四级焦距、二维预算 `(textTokenBudget, visualTileBudget)`、`HydrationPlan` 原语、7 个模块（含 2 个微型模型）、`ASSET_INGESTED`/`PERCEPTION_ASSERTED`、0.4 `.cpcap-mm`/Omni-Diff Replay/0.5 流式、M-S1/M-S2/M-X2 与 MM-B1/MM-B3 | 2.6、3.9、4（候选表）、5、7、10.1、`docs/23` | `HydrationPlan` 仅 0.2 K1.1 候选（0.1.x 不扩原语）；两个微型模型不预批进入 0.3；0.4+ 项冻结 |
| G：全模态认知虚拟内存（克制版） | BlobStore 原始二进制 + WAL 只存指针/断言、A/B 双轨摄入、跨模态 `derived_from`/`SUPERSEDES` 级联、LSM 四层渐进水合、海马索引 + Hub-and-Spoke、模糊痕迹 Gist/Verbatim、拒绝人工视觉皮层/梦境回放、信任偏序、`MM-B1/MM-B3` 与 Kill Criteria | 2.6、3.9、4、5、7、8、9、10.1、`docs/23` | 采用其三字段契约底线与“不做 Multimodal RAG”立场；2027-01-01 进一步拍板 Q9～Q15 与 D17-01～D17-08；0.2 仅 T0+T1 极简卡带评估 |

两份回复共同共识已写入 `docs/23` 与本文件：原始二进制不进 WAL、热路径不调 OCR/VLM/ASR、不训练通用多模态 embedding、感知断言血缘降级、超时/网络失败不污染账本、Gate 0.1 前不写多模态运行时代码；任何多模态能力进入正式 Gate 前须先通过强基线与 Kill Criteria 并重签隐藏集锁。2027-01-01 进一步收敛的 D17-01～D17-08（资产身份/认知诚实/感知冲突/双因素评测/成本拐点/生命周期/T0–T3 分阶/仿生指标）与 Q9～Q15 决策已同步至 2.6、3.9、5、7、8、9、10.1 与 `docs/23` 第 1.1/3.5/4.4/6/7/8/9 节。
