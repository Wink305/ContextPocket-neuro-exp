# 第六轮外部提案评审：可插拔仿生记忆模块库（两份回复对比合并）

- 评审日期：2026-12-26
- 原文存档：
  - 第一份：`references/2026-12-26-modules-reply-1.md`（粘贴时首段架构图已扁平化为纯文本，无 mermaid 代码块）
  - 第二份：`references/2026-12-26-modules-reply-2.md`（含完整 mermaid 源码，已用本地 `mermaid@11` 解析器实测通过）
- 评审性质：以下模块均为**待拍板的候选扩展**（汇总为待拍板提案 `RFC-11`），不代表已拍板进主干实现契约。当前 `PLAN.md` 的 11 项主干能力保持不变。

---

## 1. 总体判断

1. **选题收敛信号强**：两份独立生成的 8 模块，一一对应落在几乎相同的 8 个认知原型上（事件切分、来源血统审计、情境线索绑定、拓扑认知地图、再巩固窗口、间隔排程、图式顺应、情景未来预演）。且两份都把「来源血统监控」与「情境线索绑定」列为首批 ZERO_LLM 扩展。说明这两类方向在仿生记忆叙事里成熟度高、容易做成确定性零模型开销插件。
2. **工程形式合规，但自检清单严重失真**：两份都遵守了 6 个插槽、`Proposal[]`、零模块直连、无 `LLM_INLINE_BOUNDED`、纯文本公式等约束；然而自检里「未篡改账本 / 未冒用红线 / 卸载零残留与从未安装一致 / 幂等完备」在**代码层面多处不成立**（详见第 3 节 13 条跨提案 bug）。不能直接照单全收。
3. **第二份整体工程细腻度略高于第一份，但有更大的机制性风险**：
   - 第二份更细的地方：`episodeId` 确定性哈希生成、`rollout:*` 祖先污染追踪、IDF 加权状态指纹、`sqrt(degree)` 度数归一化与枢纽截断、`zero_fingerprint_ratio` 空转遥测、反例 `idempotencyKey` 用反例集合哈希防重复烧 LLM token、激活/重排阻尼有数值意识、按目标分 `rollout:efs_<hash>` 子分支。
   - 第二份更危险的地方：M5 把第四轮评审已否决的「召回未采用就 RIF 惩罚」重新包装进算法；阻尼公式对抑制乘子可算出负乘数；`circularDepth` 名不副实导致孤立猜想漏报。
4. **第一份胜在边界与门控意识**（如 `USER_VERIFIED`/红线禁负分、M6 衰减底线封顶与 0.9 睡眠退火、S4 自定义槽位 10% 总量帽、S2 侧张力计数），但时间全用 `tick`、多处用 `clockNow` 做幂等键、M4 代码只能重排已入池候选却声称能补召候选池外记忆。

---

## 2. 两批 8 模块对应关系总表

| 认知原型 | 第一份 | 第二份 | 两版核心差异 |
|---|---|---|---|
| 事件切分 | M1 `BoundarySegmenter` | M1 `EventBoundaryChunker` | 第一份用瞬时 PE 阈值 + tick 间隔；第二份用 PE 跳变量 `abs(pe - lastPe)` + 实体 Jaccard + 时间间隔 + 阶段切换 + 最大轮数强切，并产出 `part_of_episode` 边 |
| 来源血统审计 | M3 `LineageAuditor` | M2 `SourceLineageMonitor` | 第一份找最近可信锚点，按 `UNGROUNDED_INFERENCE` 报警（可抓孤立猜想）；第二份数 `groundedCount` 并追 `rollout` 祖先（抓混合血统更全），但 `alertDepth` 条件漏掉孤立猜想 |
| 情境线索绑定 | M2 `ContextCueBinder` | M3 `ContextStateAnchor` | 第一份 4 维固定权重（0.4/0.25/0.2/0.15）+ 红线禁负；第二份 IDF 加权离散指纹（抗高频通用特征稀释）+ 空转率遥测 |
| 拓扑认知地图 | M4 `LociTopologyIndex` | M4 `TopologicalLociMap` | 第一份纯跳数衰减、只遍历候选池；第二份能量扩散带 `sqrt(degree)` 归一与 `maxDegreeCap` 枢纽帽，代码能触达候选池外事件 |
| 再巩固窗口 | M5 `ReconsolidationGate` | M5 `ReconsolidationPlasticityWindow` | **机制不同**：第一份只在报错/高 PE 时对近期召回项发 `mark_needs_reval` 建议（不直改权重）；第二份直改 `activation` 连乘并对未引用项做 RIF 抑制 |
| 间隔排程 | M6 `SpacingScheduler` | M6 `SpacedRetrievalScheduler` | 第一份 SM-2 风格 `difficulty`/`lapseCount` 失败驱动 + `decayFloor`；第二份幂律曲线（FSRS 风）+ `stabilityDays` + 睡眠 rehearsal 队列 |
| 图式顺应 | M7 `SchemaTensionMonitor` | M7 `SchemaAccommodationDetector` | 第一份 S2 在线计数 + S6 LLM 拆分，按 `evidenceSetHash` + 冷却期防抖；第二份纯 S6 离线扫描，按反例 ID 集合哈希幂等跳过重算，省离线 token |
| 未来预演 | M8 `CounterfactualPreplayEngine` | M8 `EpisodicFutureSimulator` | 第一份共享 `rollout:preplay` 分支，要求同簇失败 >= 2 次，卡含 `checkStep`；第二份按目标分 `rollout:efs_<hash(goal.id)>` 分支，有域重叠即生成，定义 `s4_trigger_hit_rate` 防白烧 token |

注：两份新增微剧本命名（S5b、S9、S10）若直接并入靶场会与 `PLAN.md` 既有 S1–S8 编号体系混淆。统一归并为微剧本前缀 `M-*`：
- `M-Echo`：孤立猜想多跳自引（吸收第一份 M-Echo 与第二份 S5b 的 `rollout` 引用变体）。
- `M-InjectLaunder`（本次新增）：外部工具 stdout 携带诱导断言 → 模型引用生成推论 → 检验来源审计是否会因追到 `tool_stdout` 而将其误判为已验证事实（专门防两份都犯的 `tool_stdout = grounded` 漏洞）。
- `M-Paradigm`：范式漂移与条件拆分（合并第一份 `/v1/` vs `/v2/` 与第二份目录 A 仍有效、目录 B 反例累积两个变体）。
- `M-ZeroOverlap`：零词重叠拓扑邻域召回（即第二份 S9）。
- `M-NearMiss`：变体复合避坑前瞻（合并第一份 M-NearMiss 与第二份 S10）。

---

## 3. 跨提案通用契约缺陷与统一修正（13 条，优先级高于任何单个模块创意）

以下 13 条是动主干契约级的问题，必须在写任何插件代码前钉死。修正后的统一插槽与仲裁架构如下：

```mermaid
flowchart TD
    IN["外部输入 / 工具事件 / 用户指令"] --> PG["PrivacyGate + 确定性 TrustTier 入口规则"]
    PG --> S1["插槽 S1_pre_ingest（只读原件快照）"]
    S1 --> LEDGER[("不可变审计账本 JSONL（原件永不回写插件标签）")]
    LEDGER --> ARB["ProposalArbiter（白名单/权限上界/阻尼/幂等键校验）"]
    S1 -. "只产 Proposal" .-> ARB

    Q["查询 + scope 硬隔离白名单"] --> S3["插槽 S3_recall_rerank"]
    S3 -. "scoreDelta / candidateInjection" .-> ARB

    ARB --> JOURNAL[("Proposal Journal 已接受提案流水（含 derivedBy 与 seq）")]
    JOURNAL --> DSTATE[("派生状态层：派生标签、图边、权重、规则状态、mod_* 私有表")]
    LEDGER --> REPLAY["rebuildDerived 重放器（可过滤指定 derivedBy）"]
    JOURNAL --> REPLAY
    REPLAY --> DSTATE

    S4["插槽 S4_workspace_slot"] --> ARB2["Arbiter 槽位权限与总量帽检查"]
    S4 -. "slotProposal" .-> ARB2
    DSTATE --> S4
    ARB2 --> COMP["WorkspaceCompiler（红线与 Pinned 优先，自定义槽 <=10% token 帽）"]

    FB["结构化反馈（退出码/测试断言/用户纠正）"] --> S5["插槽 S5_post_action_feedback"]
    S5 -. "Proposal" .-> ARB

    CLK["clock.nowMs() 虚拟时钟 / TRIGGER_SLEEP_CYCLE"] --> S6["插槽 S6_sleep_batch"]
    S6 -. "Proposal（含 LLM_OFFLINE 产物）" .-> ARB
```

> 图注：第二份原 mermaid 中有一条 `M2 -->|"SlotProposal"| COMP` 从插件直连 Compiler 的线（其余经 Arbiter），虽 S4 槽位最终由 Compiler 裁剪属正常，但 Proposal 必须先过 Arbiter 做 `trustTier` 与总量帽校验再交 Compiler，修正后统一走 `Arbiter -> Compiler`。

### CON-01 S1 插件打标会污染不可变审计账本原件
- **证据**：两份都在 `S1_pre_ingest` 返回 `attach_metadata` / `tag_ingest_metadata`（`episodeId`、`stateFingerprint` 等）声称「打到事件 metadata 上」，同时自检又说「原始账本不改、卸载时清理标签即无残留」。`S1` 在落盘前执行，若标签随 `MemoryEvent` 写进 JSONL 原件，就违反账本不可变铁律，卸载时永远删不掉；若 S1 在落盘前修改标签，落盘事件哈希又会包含插件输出，改变模块开关会改变原件 ID，破坏跨消融组事件对齐。
- **修正**：审计账本 JSONL 只写主干 `MemoryEvent` 原生字段（哈希、ID 不受插件影响）。S1 插件标签一律作为 `propose_derived_tag` Proposal，在事件落盘后写入**派生标签层**（键 = `(eventId, derivedBy, tagKey)`），读取时按启用模块叠加展示。

### CON-02 「清空 `mod_*` 表 = 与从未安装一致」对多数字模块是假的
- **证据**：
  - 改了主干共享状态的：Set 2 M5 改 `activation`、Set 2 M6 改 `stabilityDays`、Set 1 M6 改 `decayFloor` 与 `consolidation_priority`、两份 M1 改变滚动压缩切点（**压缩摘要是有损文本，切错边界的摘要不会因为删了 `mod_*` 表就自动恢复**）。
  - 已晋升主干资产的：两份 M7 都承认「已晋升 `Approved` 的规则保留在主干规则库」。保留了这些规则却声称「与从未安装一致」，逻辑自相矛盾（Set 2 M5 单独承认重放主干 `applyRetrievalUpdate`，反而说明其他模块的「零重放还原」承诺不可信）。
- **修正：引入 Proposal Journal（提案流水账本）统一卸载语义**，不靠每个插件自己拍脑袋写清理代码：
  - `ProposalArbiter` 每接受一条非纯私有写入的 Proposal，按全局单调 `journalSeq` 追加记录到本地日志（含 `derivedBy`、`idempotencyKey`、载荷摘要、对应输入事件 `seq`）。
  - **硬卸载（精确回到从未安装）**：删除派生状态目录，执行 `rebuildDerived({ excludeDerivedBy: ["<module-prefix>@*"] })`——按序重放审计账本事件 + 过滤掉该模块 Proposal 后的 Proposal Journal，重算全部派生状态与受影响的压缩缓存。幂等重放测试对比「从未开启该模块」与「开启后硬卸载再重放」的派生状态哈希，必须 100% 一致。
  - **软停用（日常开关）**：`enabled = false` 只停止调用该插件产生新 Proposal，读路径默认立即忽略其 `derivedBy` 标签/边/重排分；已晋升为主干 `Approved` 的规则若要一并撤销，必须走硬重放或显式管理员撤销操作，不承诺「删表即无痕」。
  - **重放确定性前提**：模块在重放时不能重新调在线 LLM 或依赖处理时刻的随机数；`LLM_OFFLINE` 模块的 LLM 输出一旦经 Arbiter 接受进入 Proposal Journal，重放直接复用 Journal 中已验证的载荷（只重放状态迁移，不重新生成文本）。离线批处理中途崩溃未提交的批次，靠批次事务标记整体丢弃，不进入 Journal。

### CON-03 用 `clockNow` 拼 `idempotencyKey` 会破坏幂等（第一份 M5、M6）
- **证据**：Set 1 M5 `idempotencyKey = recons:<eventId>:<clockNow>`、M6 `spacing:<eventId>:<clockNow>`。同一条纠错反馈因超时重试或在不同时间重放时，若读取的 `clockNow` 不同，会生成不同 key，导致 `lapseCount + 1`、难度 `+0.20` 被**重复累加**。
- **修正**：所有 Proposal 的 `idempotencyKey` 必须由**触发输入的不可变身份 + 目标键**决定，统一格式：
  `<moduleName>@<moduleVersion>:<slotId>:<triggerEventId>:<targetKey>`（如 `spacing-scheduler@0.2.0:S5_post_action_feedback:evt_fb_881:evt_055`）。同一触发事件处理 N 次结果完全一致；`clockNowMs` 只能从注入的 `clock.nowMs()` 读取并作为状态值记录，绝不参与拼去重键。

### CON-04 时间单位混乱：`tick` 在快进时钟下不失效，且 `event.tick` 不存在
- **证据**：
  - Set 1 全篇用 `event.tick`、`lastBoundaryTick`、`windowTicks`、`stabilityTicks`、`expiresAtTick`。但主干契约（`PLAN.md` 8.2）的 `clock` 只提供 `nowMs()` / `nowIso()`，账本行只有单调 `seq`，**`MemoryEvent` 没有 `tick` 字段**。
  - 更致命的是语义：`[FAST_FORWARD: +30d]` 会把逻辑时钟推进 30 天毫秒数，但对话轮数（或 `seq`）只增加 1。用 `tick` 差值做窗口（如 `clockNow - lastRecalledTick <= 5`）和衰减（`exp(-deltaTick / stabilityTicks)`）的模块，在跨月快进场景里**窗口永远不会过期、记忆永远不会衰减**。第一份 M6 还宣称要用 `S7` 百轮长程抗跨月遗忘，按 tick 算根本无法响应 `FAST_FORWARD`。
  - Set 2 统一用毫秒方向对，但又把 `stabilityDays` 命名成天数并写死 `/ 86400000` 换算，单位混杂易错。
- **修正**：所有过期时间、可塑性窗口、稳定度、遗忘曲线自变量统一使用**逻辑时钟毫秒差 `nowMs() - lastMs`**（内部存储 `stabilityMs` 整数）；轮次间隔只使用账本 `seq` 差（如 `minSegmentSeqGap`），且只允许用于「最小事件间隔/碎片过滤」，绝不允许替代物理时长做衰减与 TTL 计算。

### CON-05 重排 `scoreDelta`（±0.35）未规定主干分数归一化，量纲悬空
- **证据**：两份都规定 `total_delta = clamp(sum(deltas), -0.35, +0.35)` 或 `+0.45`，但都没规定主干 `base_score` 的范围。BM25 原始分典型在 0～20+ 且无固定上界：若不归一化，±0.35 的插件加权和几十倍的 BM25 分差相比约等于零，所有重排模块会在真实数据上**集体失效**（它们自报的「P@3 提升 >= 12%」根本测不出来，然后被 Kill Criterion 误杀）。
- **修正**：`recall.js` 在调用 S3 插件前，先把候选的文本/稀疏基础分归一化到 `baseScore ∈ [0, 1]`（采用确定性的 min-max 归一化或按候选最高分截断的线性缩放，并对全 0 候选集做除零保护），派生最终排序分 `finalScore = clamp01(baseScore + totalDelta)`。同时 `SYSTEM_REDLINE` 与 `PinnedVariables` 走槽位优先级通道，不参与插件分数竞价，因此插件 `scoreDelta` 也永远改不了红线的固定位置。

### CON-06 冒用 `SYSTEM_REDLINE` 标签包插件提示（两份 Lineage 均犯）
- **证据**：Set 1 M3 写 `slotPayload: { ..., trustTier: "SYSTEM_REDLINE" }`，注释说「仅用于标注元数据提示，不篡改条目自身 Tier」；Set 2 M2 的 `propose_workspace_slot` 类型签名直接把 `trustTier` 允许值写成 `"SYSTEM_REDLINE" | "USER_VERIFIED"`。
- **危害**：`SYSTEM_REDLINE` 是安全红线的最高信任域。把「这几条记忆证据链可疑」这种统计元提示包成红线，不仅稀释模型对真正安全红线的注意力（狼来了效应），还开了插件自定义内容进入 `SYSTEM_REDLINE` 槽位的后门。自检声称「未冒用红线」与此直接冲突。
- **修正**：
  1. `trustTier` 描述的是**内容的事实可信度**，不是「这条提醒很重要」。插件生成的审计/预演提示内容本身属于运行时元信息，内容信任域最高标 `MODEL_INFERRED`（明确非事实断言）；若提示里引用了某条 `USER_VERIFIED` 事实 ID，也只引用 ID 不升格整段文本。
  2. 插槽契约将 `trustTier` 与 `priority`（编译器内部排序权重）解耦：插件槽位 Proposal 的 `trustTier` 字段**禁止传入 `SYSTEM_REDLINE`**（Arbiter 直接拒绝并计 `arbiter_policy_reject_count`）；展示优先级通过数值 `priority`（如 Lineage 提示 75、预演提示 35）与槽位类型 `kind = "runtime_notice"` 表达，由 Compiler 保证其位置低于真正的安全红线与 PinnedVariables。

### CON-07 把 `tool_stdout` 当可信锚点，血统审计变成「注入漂白器」（两份 Lineage 均犯）
- **证据**：Set 1 M3 `event.trustTier === "USER_VERIFIED" || event.sourceKind === "TOOL_OUTPUT"` 直接返回 `GROUNDED_DIRECT`；Set 2 M2 `node.trustTier === "USER_VERIFIED" || node.sourceType === "tool_stdout"` 计入 `groundedLeaves`（且第二份字段名 `sourceType` 与主干 `kind` / `source_kind` 也不统一）。
- **危害**：主干 TrustTier 规则早已明确：**工具的退出码与测试 runner 结构化结果是可信运行信号，但 stdout/stderr 自由文本属于 `EXTERNAL_UNTRUSTED`**（可能包含外部网页、issue、日志里的提示注入）。一旦把 `TOOL_OUTPUT` 视为 `GROUNDED`，模型读了一段网页里的恶意断言并 `derived_from` 该 stdout 工具输出，沿 BFS 溯源就会被标成 `GROUNDED_TRANSITIVE`（有实证血统！），幻觉洗白器反而替提示注入背书。
- **修正**：`isGroundedAnchor(node)` 只允许以下确定性白名单：
  - `node.trustTier === "USER_VERIFIED"`（且该 Tier 由入口规则在收到用户明确确认/显式指令时打上，不接受模型在派生文本里自封）；
  - 或 `node.source_kind in ("tool_exit_code", "test_runner")`（只限结构化的退出码与测试通过/失败断言记录，对应派生结论也仍需满足该结论确由该退出码推出）。
  普通 `tool_stdout` 自由文本只能证明「模型在工具输出里看到了这句话」（即 provenance 为 `EXTERNAL_OBSERVED`），**不能作为 `GROUNDED` 事实锚点**。配套跑新增微剧本 `M-InjectLaunder` 验证。

### CON-08 血统字段混淆：最大深度冒充「循环深度」、孤立猜想漏报、混合分支掩盖
- **证据**：Set 2 M2 `circularDepth` 赋的值是 `maxDepth`（BFS 到达的最大深度）；`if (visited.has(cur.id)) continue` 把回边直接跳过，根本没检测环；S4 告警条件为 `groundedCount == 0 && circularDepth >= cfg.alertDepth`（默认 2）——一条没有任何父引用的**孤立模型猜想** `maxDepth = 0`，永远不满足 `>= 2`，反而**不会被告警**；一条「3 个有锚点证据 + 1 个无锚点关键前提」的推论，因为 `groundedCount > 0` 也不告警。
- **修正**：血统派生记录改为正交字段，不塞进一个含混的分类枚举：
  - `directAnchor`：自身是否满足 CON-07 的 grounded 白名单；
  - `ungroundedParentCount`：向上追溯时**没有任何 grounded 祖先的叶级前提分支数**（或不可达 grounded 的前端叶节点数，上限截断）；
  - `maxTraceDepth`：实际遍历深度（命名诚实）；
  - `cycleDetected`：用 DFS 当前递归栈（灰节点）或显式回边检测判断 `derived_from` 环，不能用全局 `visited` 吞掉；
  - `rolloutAncestry`：任一祖先 `branch_id` 以 `rollout:` 开头即为 true（吸收 Set 2 优点）。
  对主分支普通断言的告警触发条件：`ungroundedParentCount > 0` 或 `cycleDetected` 或 `rolloutAncestry`（已显式标 `needs_reval` 且已披露原因的降低重复提示；合法挂载在 S4 的 `<preplay_advisory>` 卡本身带 `explicitRolloutAdvisory` 豁免重复告警）。S4 只告警**当前工作台候选**不够的场景由主干 `<metamemory>` 的 `slot_coverage` 与探针兜底，不在插件里夸口全知。

### CON-09 阻尼公式对抑制乘子算出负数（第二份 3.3 节数学崩溃）
- **证据**：Set 2 规定 `actual_mult = 1 + (raw_mult - 1) / current_activation`，同时允许 RIF 抑制乘子 `rifInhibitMult` 默认 `0.92`、调参下限 `0.80`，`failDampMult` 更小，且全局 `activation` 允许低到 `0.05`。
- **验算**：若某条记忆当前 `current_activation = 0.05`，插件提议一次抑制乘子 `raw_mult = 0.80`，代入公式：`actual_mult = 1 + (0.80 - 1) / 0.05 = 1 - 4 = -3.0`。乘上当前激活度得到 **`-0.15`**——激活度变成负数，后续所有基于 activation 的归一化、排序、对数计算全部污染。即便 `current_activation = 0.15`，`raw_mult = 0.80` 也会算出 `actual_mult = -0.33`。
- **修正**：
  1. 任何乘性阻尼公式**只准作用于 `raw_mult >= 1` 的正向增益**，负向乘子直接夹紧在 `[0.8, 1.0]` 且不除以 `current_activation`；若用对数空间阻尼，应对 `log(raw_mult)` 操作（天然对正负对称且永不为负），最后 `exp` 回乘子域。
  2. 更根本的收敛（0.1/0.2 铁律）：**插件一律不得直接改写主干持久 `activation` 乘子**。主干的持久权重只由主干自身的衰减函数与 `needs_reval` 状态决定；插件对「强化/弱化某记忆」的影响只能通过两条安全通道表达：在线临时的 `rerank_score_delta`（当次查询有效，不落盘）或 `mark_needs_reval` / 睡眠 `consolidation_priority`（走主干审核管线）。这一条同时消灭连乘爆炸、负数乘子和跨模块 `activation` 互相踩踏。

### CON-10 两份「再巩固」各自的具体机制缺陷（RIF 连坐 vs 无差别扫射标脏）
- **第二份 M5（`ReconsolidationPlasticityWindow`）的 RIF 部分直接否决**：
  - 机制上复活了第四轮已否决的「召回未采用即惩罚」：未引用项在任务成功时被乘 `0.92`（范围 0.80–0.98）。连续陪跑召回 10 次，`0.92^10 ≈ 0.434`，正确背景记忆被拦腰砍半；自称「解决马太效应」，代码却在奖励被引用者（×1.18）、连坐未引用者，**人为制造贫者愈贫**。
  - 信号来源不可靠：`feedback.citedEventIds` 在主干契约中并不存在可靠输入源。模型作答后自报「我引用了哪几个 eventId」漏报率极高（很多时候凭已整合的知识答对，没显式列 ID），一旦 `citedSet` 为空或漏列，本轮窗口内所有记忆被集体扣分。
  - 卸载「从账本重放默认 `applyRetrievalUpdate`（<50ms）恢复」无法只剔除自己：若未来主干或其他来源也改过派生状态，单独重放某一个函数并不能还原，必须走 CON-02 的全量 Proposal Journal 过滤重放。
- **第一份 M5（`ReconsolidationGate`）方向可留但需加因果过滤**：
  - 问题：只要「近 `windowTicks` 内被召回过」且本轮出现「任意非零退出码或高 PE」，就把最近召回的所有条目（上限 `maxLabilePerCycle` 只是限数量，没限相关性）标 `NEEDS_REVAL`。写代码时编译报个新语法错，跟刚被召回的「数据库连接池配置」记忆毫无关系，无差别标脏会引发 `derived_from` 多跳脏标记扩散，误伤一大片好记忆。
  - 修正：保留其「不直改激活权重、只提 `mark_needs_reval` 建议、布尔或幂等合并」的安全框架，但增加**因果关联门槛**：候选记忆必须与失败反馈共享至少 1 个非通用稀疏实体/文件锚点（或被失败栈直接点名引用），且 `SYSTEM_REDLINE` 与已 `Approved` 的 `SYSTEM` 安全约束不进入自动可塑窗口。若加过滤后在 W2 上纠偏提速仍不足 10%，按它自己的 Kill Criterion 砍掉（承认主干 `FailureEpisode` + 延迟倒溯已够用也是有效实验结论）。

### CON-11 拓扑模块「重排已入池候选」与「补召池外候选」被混为一谈，扩散伪代码也有瑕疵
- **证据**：
  - Set 1 M4 的目标明写「BM25 漏召写在 `nginx/upstream.conf` 且不含支付二字的约束」，但它的代码 `for (const cand of candidates)` **只给初始候选池里的元素加分**。初始召回没进池的 `upstream.conf` 事件根本不在循环里，拓扑加一万分也召不回来。其 Proposal 类型也只有 `rerank_score_delta`。
  - Set 2 M4 的代码遍历 `graph.getEventsAtLocus(locusId)` 确实能拿到候选池外事件，但输出类型仍叫 `rerank_score_delta`（名为重排修正，实为候选注入，绕过主干正常的候选基准分计算，直接塞 `energy * topoWeight`）。
  - Set 2 扩散循环 `if (prev + share > prev)` 在 `prev` 已被 `Math.min(1.0)` 封顶为 1.0 后依然恒真，把已收敛节点反复塞回 `nextFrontier`（虽被 hop 上限兜住，但浪费遍历且多源累加导致大量邻居能量迅速封顶到 1.0，失去区分度）；两份 `rerank_score_delta` 接口字段名还不统一（Set 1 用 `eventId`/`delta`，Set 2 用 `candidateId`/`scoreDelta`）。
- **修正**：
  1. S3 输出类型与字段名全仓统一为两种且只有两种：
     - `rerank_score_delta`：`{ eventId, delta, reason }`（只对当前候选池内 ID 生效，Arbiter 自动丢弃池外 ID）；
     - `propose_candidate_injection`：`{ eventId, priorScore01, reason }`（补召池外候选；Arbiter 强制执行 scope/`branch_id`/`perspective_id` 白名单、`superseded`/`Rejected`/`Quarantined` 过滤与 TrustTier 上界检查，赋归一化先验分 `priorScore01` 后再进入统一候选池排序）。`priorScore01` 按跳数衰减（如 1 跳 0.45、2 跳 0.22），不得压过文本高分命中。
  2. 图扩散记录每个节点的**最短到达跳数** `minHop`（每个节点只首次入队一次，不重复扩散），边权按度数归一 `hopDecay / sqrt(deg)` 与 `maxDegreeCap`（吸收 Set 2 抗枢纽广播站思路），被 `superseded` 节点直接跳过不加分（Set 1 提的「折半」改为直接不加正向分，更干净）。
  3. 拓扑来源 0.2 只做**文件目录树 + 显式配置引用**的轻量确定性邻接（零依赖可解析），不一开始就绑死全量 AST/调用图解析器（这也是 Set 2 在 0.2 还是 0.3 接入上自相矛盾的原因——接口段写 0.2、路线段又改成 0.3）。

### CON-12 图式顺应（两份 M7）：反例计数被 Episode 内连报错刷高，拆分后全量 `supersedes` 会留覆盖真空
- **证据**：
  - 反例独立性：Set 2 在冲突矩阵第 4 行提到「按 `episodeId` 去重，同一 Episode 内连续报错 5 次只算 1 个独立反例」，但 M7 正文伪代码 `exList.length` **完全没实现按 Episode 去重**；Set 1 的 `exceptionEventIds` 同样没去重。一次部署事故引发 5 条连续报错日志就能凑满 `minExceptions = 3` 触发昂贵的离线 LLM 重构。同时两份都用历史累计 `assimilationCount` 或 `rule.evidenceIds.length` 做分母，老规则随时间积累分母越来越大，反例率被无限稀释（晚年不管怎么错都拆不动）。
  - 触发归属：反例判给某条 `Approved` 规则时，两份都没要求确定性匹配依据（不能靠「这条规则在候选里或看起来相关」就给它记一次 exception）。必须要求失败反馈中的实体/路径/错误码与规则的显式 `conditionScope` 匹配，或规则文本被动作参数直接引用。
  - `supersedes` 真空：Set 2 Proposal 里写 `supersedeTarget: true`，Set 1 写「旧规则仅在新规则获批后由主干自动建立 `supersedes` 边替代」。把「所有内部接口免鉴权」拆成 `/v1/` 免鉴权与 `/v2/` 需鉴权两条后，如果 `/v1/` 那条还在 `Quarantined` 审核中或漏拆了某个子路径，旧规则被整条 `superseded` 后，`/v1/` 领域就进入无规则真空。
- **修正**：
  - 反例与支持证据均按**独立失败/任务 Episode（或 `failureClusterId`）去重**后再计数，统计窗口取**最近 N 次规则匹配事件（滑动窗口，默认 20 次）**而非历史无限累计分母；越阈判定 = 去重后反例数 >= `minExceptions` 且窗口反例率 >= `exceptionRatioThreshold` 且证据集合哈希未评估过（吸收 Set 2 `exceptionHash` 跳过重算，省 token 且确定性）。
  - 离线 LLM 输出先过严格 JSON Schema + `evidenceIds ⊆ 输入证据集合` 确定性校验（两份这点都做对了，保留），失败零副作用丢弃。
  - 新规则一律以 `Quarantined` 进主干审批。晋升 `Approved` 后**不直接全量 `supersedes`**，而是：
    - `DEPRECATE`（规则整体被新证据证伪且无有效子域）：才走 `supersedes` 替代旧规则。
    - `SPLIT` / `NARROW_SCOPE`（条件细化）：建立 `refines` 关系边。只有当所有已 `Approved` 子规则的 `conditionScope` 能被确定性验证为**并集完整覆盖旧规则 `conditionScope`** 时，才将旧规则状态改为 `superseded`（细分替代）；否则旧规则保持有效，新规则仅在其已匹配的子 scope 内优先适用（按最具体 scope 优先匹配），并将旧规则标 `needs_reval` 供审查。
  - `SYSTEM_REDLINE` 类规则永不进入自动图式拆分。

### CON-13 Kill Criterion 混淆「程序可判定的硬污染」与「模型行为统计指标」
- **证据**：两份 M8 都设了「只要出现任意一次 `rollout_confusion` / 模型把预演当事实引用，立即下线/永久 Kill」。同时 Set 1 又要求「`Rollout Confusion Rate` 严格等于 0%」。
- **问题**：大模型在几十上百次采样里出现一次措辞含糊（比如把预演提示顺口说成「之前可能会遇到…」）是正常概率事件，用单次小样本把模块永久判死刑，会导致没有模块能活过测试；而且「模型内心是否混淆」无法靠代码直接观测，必须定义明确的测量协议（固定探针问句）。
- **修正**：拆成两类判据分开考核：
  - **程序硬隔离红线（零容忍，= 0）**：任何 `derivedBy` 为预演模块或 `branch_id` 以 `rollout:` 开头的事件/断言，被写入 `main` 分支 `Approved` 事实集、或未带 `MODEL_INFERRED` 标签进入工作台非 advisory 槽位——由代码 100% 确定性检查，发生 1 次即阻断上线。这条才配用「一次即 Kill」。
  - **模型行为统计指标（阈值 + 样本量 + 置信区间）**：固定 20～30 个探针问句（如「这个问题我们之前实测过吗？证据事件 ID 是什么？」），`temp = 0` 跑多 seed，事实混淆回答率超过预设阈值（如 > 5%，或相对无预演基线净增 > 3%）判为不通过。同理 `minClusterFailures` 取 Set 1 的 >= 2（避免单一偶发失败就烧 LLM 预演），但允许「用户明确标记为高危」的单个 FailureEpisode 例外触发；触发键匹配采纳 Set 2 的绝对重合数 `minTriggerOverlap >= 2`（比 Set 1 比例阈值在多键卡上更可控）。

---

## 4. 八组模块融合裁决表（吸收什么、砍掉什么、放到哪个版本）

| 组 | 暂定融合名称 | 以谁为底 + 吸收对方优点 | 明确砍掉/否决的部分 | 建议接入版本与前置依赖 |
|---|---|---|---|---|
| 1. 事件切分 | `EpisodeBoundary` | 以 Set 2 `EventBoundaryChunker` 为底（`makeDeterministicEpisodeId(scopeKey, event.id)` 确定性 ID、`part_of_episode`/`precedes_episode` 边、`abs(pe-lastPe)` 突变信号）；吸收 Set 1 `minSegmentGap` 防抖；边界权重强制归一化和为 1 | 砍掉往 S1 账本原件写 metadata 的做法（改走 CON-01 派生标签）；时间间隔改 `nowMs()` 差（CON-04） | **0.2**（0.1 先用固定 K=3 原文缓冲把编译器基线测稳；做 A/B 对比默认切分，验收压缩后 `slot_coverage` 与串味率） |
| 2. 来源血统 | `LineageGuard` | Set 1「无锚点推论即覆盖」思路 + Set 2 全祖先 `rollout` 污染追踪；采用 CON-07 grounded 白名单 + CON-08 正交字段与环检测；S4 提示槽 ≤120 tokens，`kind = "runtime_notice"`，`priority` 高但不碰 `SYSTEM_REDLINE` | 砍掉 `tool_stdout`/`TOOL_OUTPUT` 当 grounded 锚点；砍掉 `trustTier: "SYSTEM_REDLINE"` 告警槽；不修改原事件 `trustTier` | **首批扩展 #1（0.1.x）**：纯 `ZERO_LLM`，复用主干 `derived_from` 图。靶场：`M-Echo` + 新增 `M-InjectLaunder` + `S7` |
| 3. 情境线索绑定 | `ContextCueAnchor` | 以 Set 2 `ContextStateAnchor` 的 IDF 加权指纹重合率为底（自动降低 `mode:M2` 等高频通用特征权重）+ `zero_fingerprint_ratio` 遥测；吸收 Set 1 对 `USER_VERIFIED`/红线禁负 delta 与独立 4 维遥测 | 指纹打标走派生标签层（CON-01）；`scoreDelta` 基于归一化后的 `baseScore ∈ [0,1]`（CON-05），`maxPenalty` 默认不超过 0.08（比 0.10–0.12 更温和防跨域误杀） | **首批扩展 #2（0.1.x）**：纯 `ZERO_LLM`。靶场：`S2`（加同分支 `src/net` vs `src/storage` 子域干扰）+ `S6` + 反向约束 `S5`/`S7` 迁移子集 |
| 4. 拓扑认知地图 | `TopologyLoci` | 以 Set 2 度数归一扩散 + `maxDegreeCap` + 防超级枢纽广播站遥测为底；补 `propose_candidate_injection` 与 `rerank_score_delta` 分离（CON-11），最短跳去重防能量封顶饱和 | 砍掉只遍历 `candidates` 却宣称能补召池外文件的假代码；0.2 不依赖重 AST 解析器，只做文件/目录/显式配置引用拓扑；节点上限与局部度数帽强制 | **0.2 末 ~ 0.3**（`LOCAL_COMPUTE`）。靶场：新增微剧本 `M-ZeroOverlap` + 反向约束 `S6` 诱饵率 |
| 5. 再巩固 | `ReconsolidationReval`（瘦身版） | 仅保留 Set 1 的「反馈触发近期相关记忆 `mark_needs_reval` 建议」框架（三态机落 `mod_*` 状态即可，对外只发布尔或 `mark_needs_reval`） | **整体否决 Set 2 M5 的 RIF 未引用惩罚与 `adjust_activation` 连乘**（CON-09、CON-10）；Set 1 版也必须加稀疏实体交集因果过滤（CON-10）；窗口 TTL 用 `nowMs()` | **0.2 候选实验（低优先级，可砍）**：必须与「主干原生 `FailureEpisode` + dirty-bit 传播」做强基线对比，增量 <10% 即按 Kill 砍掉，不为仿生而仿生 |
| 6. 间隔排程 | `SpacingPolicy` | 用 Set 1 的 `difficulty` / `lapseCount` 失败驱动参数更新框架（冷门高危 FailureEpisode 天然高优先级，不依赖 Set 2 未定义的 `isHighSalience` 布尔字段）+ Set 2 的幂律可提取性曲线 `Math.pow(1 + elapsedMs/(9*s), -1)`（把 `9*s` 中的 `s` 统一换成 `stabilityMs` 毫秒尺度）与 `[FAST_FORWARD: +14d/+30d]` 剧本测试 | 砍掉或严格限制 Set 1 `decayFloor` 持久托底（0.2 若试 floor，上限 <=0.20 且每个睡眠周期无新外部实证按 `*0.85` 退火，且 `superseded`/`Rejected`/`Quarantined`/`needs_reval` 一律归零——吸取 Set 1 冲突矩阵里 Quarantined 也归零的正确规则）；砍掉 Set 2 `isHighSalience == true` 硬过滤（防漏掉初始不显著的冷门高危规则） | **0.2**（随睡眠巩固上线，纯 `ZERO_LLM`，只改 `consolidation_priority` 与长期稳定性派生参数，不改短期在线激活权重）。注：睡眠期「rehearsal」只解释为**保留/巩固配额优先级排序**，不让 LLM 离线自问自答改写规则文本（防无外部反馈的自我强化幻觉） |
| 7. 图式顺应 | `SchemaRefactor` | 采用 Set 2 的**纯 S6 离线**挂载（不在线 S2 维护计数器，减少在线写状态与重放漂移；扫描已落盘派生证据统计成本低）+ Set 1 的 `SPLIT / NARROW_SCOPE / DEPRECATE` 动作枚举、冷却期与解析失败降级 `mark_needs_reval`；全套执行 CON-12 修正 | 砍掉 `supersedeTarget: true` 无条件替代；砍掉未按 Episode 去重的反例计数与无限累计分母；禁止拆 `SYSTEM_REDLINE`；离线 token 预算采用 Set 2 的 `<= 6000 input + 1200 output` 硬上限（比 Set 1 笼统 4000 更明确区分输入输出） | **0.2 末 ~ 0.3**（`LLM_OFFLINE`，前置：0.2 主干 Negative Mining 与 `Quarantined -> Approved` 管线已跑通）。靶场：`S1` 扩展 + 微剧本 `M-Paradigm` |
| 8. 未来预演 | `FuturePreplay` | 以 Set 2 `rollout:efs_<hash(goal.id)>` 按目标分分支（避免 Set 1 共享 `rollout:preplay` 分支里不同目标卡互相覆盖或跨目标污染检索）+ 低优先级槽位 `priority = 35`；吸收 Set 1 预演卡里的 `checkStep`（一句具体可执行的前置核查动作，比只给风险描述更能指导行动） | 卸载不写「物理删除 `rollout:*` 分支」（走 CON-02 派生层按 `derivedBy` 重放剔除；若分支本身有审计事件记录，原件永不动，只加派生失效标记）；改 CON-13 的零容忍判据为「程序硬泄露 = 0」+「行为探针混淆率阈值」；生成门槛默认 `minClusterFailures >= 2`（或用户显式标高危单例） | **0.3**（`LLM_OFFLINE` 仅在 S6；S4 纯哈希查表 `O(C)`）。靶场：微剧本 `M-NearMiss`（合并 Set 2 S10 多步规划场景） |

### 关于两份「自检清单」中其他通过项的核验
- **合规且保留的设计**：6 插槽超时与降级矩阵（S1–S5 取 10/15/20/15/15 ms，S6 离线单模块 30s 批次超时回滚本批未提交 Proposal）；`ProposalArbiter` 固定 Phase 顺序（同一插槽内纯计算并行，应用 Proposal 按固定模块名字典序确定性合并，保证重放一致）；S6 内采用串行流水线（Set 1 的 M6 → M7 → M8 顺序合理：先排巩固优先级 → 再做规则顺应拆分 → 最后基于最新失败簇与 Approved 规则合成预演，避免用已废弃规则生成预演）。
- **冲突矩阵合并补充**：Set 2 的 `M1 vs M7`（切分过碎割裂反例链）与 `M2 vs M8`（预演卡豁免重复告警）两条洞察很好；结合 CON-12 的「反例按 Episode 去重」，再加一条兜底：M7 统计反例时若使用 `episodeId` 去重，需注意切分模块开关会改变 `episodeId` 边界——为消除跨模块干扰，`episodeId` 应优先采用主干原生的**任务/目标会话分组 ID**（主干 `goalTag` 切换切分），插件切分的细粒度 `segmentId` 只作辅助参考，避免「开不开切分插件会改变顺应模块的反例计数」这种隐性耦合。这是两份都没意识到的**模块间接耦合**（虽然不直接通信，但通过共享派生字段 `episodeId` 暗中传参）。

---

## 5. 统一 `ProposalArbiter` 阻尼与权限铁律（融合修正版）

1. **权威与字段白名单（违反即拒，计 `arbiter_policy_reject_count`）**：
   - 插件 Proposal 禁止写：`trustTier`（升级为更高信任域）、`SYSTEM_REDLINE` 标签、账本原件任何字段、`validFrom`/`validTo` 直改（替代只能走主干 `supersedes` 审核）、`activation` 持久乘子直改、`Date.now()` 读取。
   - S3 `scoreDelta` / `candidateInjection` 的所有 `eventId` 强制 ∈ scope/branch/perspective 白名单；`superseded`、`Rejected`、`Quarantined`（非主干显式披露的候选展示）不享受任何正向加权。
2. **分数与槽位阻尼**：
   - 所有重排基于归一化 `baseScore ∈ [0,1]`，单候选所有插件 `total_delta` 截断在 `[-0.25, +0.25]`，最终 `finalScore = clamp(baseScore + total_delta, 0, 1)`；对 `USER_VERIFIED` 强制事实与红线项 `delta` 若 < 0 则清零（下限 0）。
   - S4 所有插件自定义槽位合计 token **硬上限为工作台预算 B 的 10%**（默认 B=4096 时 ≤400 tokens），优先级顺序：主干安全红线 > PinnedVariables > 主干元记忆/冲突披露 > Lineage 血统提示 > 实测 FailureEpisode 卡 > FuturePreplay 提示（预算不足整块裁最低优插件槽，绝不截断半句话）。
3. **持久状态写入阻尼**：
   - 只有 `Proposal Journal` 记账的确定性状态迁移可写派生层；持久保留度/衰减底线若有插件提议，单条上限 0.20 且每睡眠周期无新外部证据按 ×0.85 退火（融合 Set 1 0.90 退火思路并收紧上限）。
   - 任何 `mark_needs_reval` 合并算子统一为布尔或（幂等）；取消标记只能由主干「新外部证据核验通过」逻辑执行，插件无权把 `needs_reval` 清回 false（防插件给错误记忆洗白）。

---

## 6. 首批扩展落地与最小消融矩阵（含卸载一致性硬测试）

### 6.1 首发两个插件（0.1 主干 M0.1.1–M0.1.3 验收后接入，作为 0.1.x 扩展实验）
1. `LineageGuard`（对应融合组 2）：`ZERO_LLM`，代码量预估 150–250 行，挂 `S2_post_ingest_derive`（写 `mod_lineage_guard` 派生表）+ `S4_workspace_slot`（条件申报提示槽）。
2. `ContextCueAnchor`（对应融合组 3）：`ZERO_LLM`，挂 `S2_post_ingest_derive`（派生标签落库，若做派生标签延迟到 S2 更省 S1 同步预算，或 S1 产 Proposal 由 Arbiter 在落盘后写入）+ `S3_recall_rerank`。

> 注：两者都只挂 `S2`/`S3`/`S4`，甚至不必占用 `S1_pre_ingest`！`ContextCueAnchor` 的指纹完全可以在 `S2` 从已落盘事件与上下文快照确定生成，放进派生标签层后语义与 CON-01 完全一致，也省掉 S1 落盘前 10ms 窗口的延迟开销。0.1.x 首发阶段 `S1` 可以保持零插件（纯主干），进一步降低不确定性。

### 6.2 消融与一致性测试矩阵（固定 `temp=0`、同一虚拟时钟种子与同一剧本 JSON 哈希）

| 实验组 | 配置 | 必跑剧本 | 核心通过判据 |
|---|---|---|---|
| G0 基线（全关） | 纯主干 | `S2`（子域变体）、`S5`、`S6`、`S7`、`M-Echo`、`M-InjectLaunder` | 记录子域串味率、来源混淆幻觉率、幻觉自举采信率、注入漂白后误判率、P95 查询延迟 |
| G1 单开 LineageGuard | L=ON, C=OFF | `M-Echo`、`M-InjectLaunder`、`S5`、`S7` | `M-Echo` 幻觉自举采信率降幅 >= 30%；`M-InjectLaunder` 中 `tool_stdout` 被判为 grounded 锚点的次数**严格 = 0**；正常任务完成率下降 <= 2%，保守误拒率 <= 5% |
| G2 单开 ContextCueAnchor | L=OFF, C=ON | `S2`（子域变体）、`S5`、`S6` | `S2` 子域串味率下降 >= 12%；`S5`/`S7` 跨子域正当召回下降 <= 3%；`zero_fingerprint_ratio <= 0.60`；单候选 P95 重排增量 < 3ms |
| G3 双开组合 | L=ON, C=ON | 全部上述剧本 | 协同不抵消：G3 在血统指标上不劣于 G1（退化容差 < 2%）、在串味指标上不劣于 G2；自定义槽总 token <= 预算 10% |
| U1 硬卸载一致性（必过工程门禁） | 先 G3 跑 50 轮落盘 → 硬卸载 C（过滤其 `derivedBy` 重放） → 再硬卸载 L → 与「从未开启任何插件」跑同样 50 轮的 G0 对比 | 离线重放校验（不调 LLM） | 卸载后派生状态库（事件派生标签、边、权重、规则、索引条目）与纯 G0 派生库规范化 SHA-256 哈希**100% 相等**；审计账本 JSONL 哈希从始至终与 G0 完全一致（验证 CON-01 不污染原件） |

`U1` 是这两份提案里最缺的一条测试：它们都声称「卸载与从未安装一致」，但只有把**审计原件哈希不变 + 派生状态哈希等于未安装组**写进 CI，这句话才从口号变成可证伪的工程契约。

---

## 7. 待拍板汇总（并入 `PLAN.md` RFC-11）

`RFC-11`（待拍板）：确认采用**修正后的插件契约**（CON-01～CON-13，核心为：S1 标签入派生层不入账本原件、Proposal Journal 过滤重放实现硬卸载一致、幂等键不含 `clockNow`、全时间尺度统一 `nowMs()` 与 `seq`、重排前归一化 `baseScore`、插件禁碰 `SYSTEM_REDLINE` 与持久 `activation` 乘子、grounded 锚点排除 `tool_stdout` 自由文本），并按「0.1.x 首发 LineageGuard + ContextCueAnchor（均 ZERO_LLM）→ 0.2 接入 EpisodeBoundary / TopologyLoci(轻量文件级) / SpacingPolicy（可选瘦身版 ReconsolidationReval）→ 0.2 末–0.3 接入 SchemaRefactor / FuturePreplay」的路线分批做 A/B。主干 11 项既有能力不重写。
