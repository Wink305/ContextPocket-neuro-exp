# 可插拔模块提案 · 第二份回复原文存档

- 日期：2026-12-26
- 说明：以下为用户直接粘贴的第二份回复原文（含 mermaid 代码块源码）。

---

## 一、模块化插槽架构总图

主干流水线按固定生命周期暴露 6 个只读/建议型插槽。所有插件只能消费主干传入的不可变快照并返回 `Proposal[]`，**插件之间严禁互相引用或直连通信**；所有状态变更必须经由 `ProposalArbiter` 去重、权限校验、阻尼限幅后，统一翻译为 `MemoryEventOp` 写入派生层。

```mermaid
flowchart TD
    IN["外部输入 / 工具事件"] --> PG["PrivacyGate & TrustTier 标记"]
    PG --> S1["插槽 S1_pre_ingest"]
    S1 --> LEDGER[("不可变审计账本 JSONL")]
    LEDGER --> S2["插槽 S2_post_ingest_derive"]
    S2 --> DERIVE_BUS["ProposalArbiter 写入仲裁"]

    Q["查询 / 作用域硬隔离白名单"] --> S3["插槽 S3_recall_rerank"]
    S3 --> RERANK_BUS["ProposalArbiter 重排仲裁"]
    RERANK_BUS --> S4["插槽 S4_workspace_slot"]
    S4 --> COMP["WorkspaceCompiler 预算仲裁"]

    FB["结构化反馈 / 退出码 / 用户指令"] --> S5["插槽 S5_post_action_feedback"]
    S5 --> FB_BUS["ProposalArbiter 反馈仲裁"]

    CLK["虚拟时钟 / TRIGGER_SLEEP_CYCLE"] --> S6["插槽 S6_sleep_batch"]
    S6 --> SLEEP_BUS["ProposalArbiter 离线仲裁"]

    %% 代表性插件挂载（单向输入，仅向 Arbiter 返回 Proposal，插件间无连线）
    S1 -.-> M1["EventBoundaryChunker"]
    M1 -->|"Proposal[]"| DERIVE_BUS

    S2 -.-> M2["SourceLineageMonitor"]
    M2 -->|"Proposal[]"| DERIVE_BUS
    S4 -.-> M2
    M2 -->|"SlotProposal"| COMP

    S3 -.-> M4["TopologicalLociMap"]
    M4 -->|"RerankProposal"| RERANK_BUS

    S5 -.-> M5["ReconsolidationPlasticityWindow"]
    M5 -->|"UpdateProposal"| FB_BUS

    S6 -.-> M7["SchemaAccommodationDetector"]
    M7 -->|"RuleProposal (Quarantined)"| SLEEP_BUS

    DERIVE_BUS --> DSTATE[("派生状态层 & mod_* 独立命名空间")]
    FB_BUS --> DSTATE
    SLEEP_BUS --> DSTATE
    DSTATE --> Q
```

### 6 个标准插槽的执行契约

| 插槽名 | 执行时机 | 默认超时 | 并行策略 | 失败/超时降级路径 |
| :--- | :--- | :--- | :--- | :--- |
| `S1_pre_ingest` | `PrivacyGate` 之后、账本落盘前 | 15ms | 并行收集，按优先级合并 metadata | 丢弃该插件建议，原始事件无损落盘 |
| `S2_post_ingest_derive` | 账本落盘后、派生图更新时 | 20ms (同步) / 200ms (异步) | 同成本级并行 | 记录遥测错误，不阻塞主干派生 |
| `S3_recall_rerank` | 作用域白名单过滤 + BM25/稀疏键召回后 | 20ms | 并行输出分数修正量，仲裁器加权合成 | 忽略该插件修正量，回退主干默认排序 |
| `S4_workspace_slot` | `WorkspaceCompiler` 组装固定槽位前 | 15ms | 并行申报槽位，编译器按 `priority` 与红线预算统一裁剪 | 跳过该自定义槽位，零 Token 占用 |
| `S5_post_action_feedback` | 收到结构化工具结果或用户反馈后 | 20ms | 并行产出权重/标签更新建议 | 跳过该插件更新，保留主干 `FailureEpisode` 写入 |
| `S6_sleep_batch` | `[TRIGGER_SLEEP_CYCLE]` 或空闲批处理 | 30s / 批 | 按阶段串行，同阶段内并行 | 单模块失败回滚该模块本批 Proposal，不影响其余睡眠任务 |

## 二、8 个标准模块卡片

### 模块 1：EventBoundaryChunker（预测误差事件切分器）— `event-boundary-chunker`

- **基本信息**：插槽：`S1_pre_ingest`, `S2_post_ingest_derive` | costClass：`ZERO_LLM`（复杂度 `O(K + E)`，K 为最近窗口事件数 <= 8，E 为实体键数，单次 < 2ms） | 创新成熟度：`[跨域启发假设]` | 建议接入版本：`0.1 可选` | 插件类别：新增旁路模块（同时提供可替换策略点：替换 `WorkspaceCompiler` 85% 滚动压缩时的默认固定轮数切分边界）
- **认知原型与启发映射边界**：借鉴事件切分理论（Event Segmentation Theory），人脑在目标切换或预测误差突增时自动切分情景边界（Event Boundary），而非按固定时长或字数切块。此处仅以实体集合跳变、工具阶段切换与逻辑时间间隔模拟边界信号，不宣称等价于皮层预测编码神经回路。
- **它独立解决的失效模式与可证伪假设**：主干按固定 K=3 轮保留原文、按 85% 水位机械滚动压缩，容易把一个未完成的连贯调试推理从中间腰斩，或把两个无关子任务压进同一摘要块。**可证伪假设**：开启本模块后，在 S4（混合任务流）与 S7（百轮双轨）中，任务切换后的跨块语义完整率提升 >= 10%，且单轮平均写入延迟增量 <= 3ms。
- **接口签名与 Proposal 契约**：
```javascript
/**
 * @param {{ event: Readonly<RawMemoryEvent>, recentTail: ReadonlyArray<DerivedEvent>, clockNowMs: number }} ctx
 * @returns {Array<
 *   | { type: "tag_ingest_metadata", eventId: string, patch: { episodeId: string, isBoundary: boolean, boundaryScore: number }, derivedBy: string, idempotencyKey: string }
 *   | { type: "add_candidate_edge", fromId: string, toId: string, edgeType: "part_of_episode" | "precedes_episode", weight: number, derivedBy: string, idempotencyKey: string }
 * >}
 */
function runEventBoundaryChunker(ctx) {}
```
幂等性：`idempotencyKey = "ebc:" + event.id + ":" + episodeId`，同一事件重放产出完全相同的 `episodeId` 与边，仲裁器按 key 覆盖去重；超时：10ms。
- **私有状态与卸载清理**：
```json
// 命名空间表: mod_event_boundary_chunker
{
  "scopeKey": "projA:main:default",
  "activeEpisodeId": "ep_0042",
  "activeEntitySet": ["auth.ts", "jwt_verify", "TimeoutError"],
  "lastEventTsMs": 1798250400000,
  "lastToolPhase": "test_run",
  "turnCountInEpisode": 4
}
```
卸载清理：`enabled: false` 时删除 `mod_event_boundary_chunker` 表及所有 `derivedBy` 匹配 `event-boundary-chunker@*` 的派生边与元数据标签，无需修改原始账本，主干自动回退固定 K 轮边界。
- **核心算法与伪代码**：
```javascript
function computeBoundary(event, state, cfg, clockNowMs) {
  const curEntities = extractSparseKeys(event);
  const overlap = jaccard(curEntities, state.activeEntitySet);
  const entityJump = 1.0 - overlap;
  const peJump = Math.min(1.0, Math.abs((event.predictionError || 0) - state.lastPe));
  const timeGapMs = Math.max(0, clockNowMs - state.lastEventTsMs);
  const timeJump = timeGapMs >= cfg.gapThresholdMs ? 1.0 : timeGapMs / cfg.gapThresholdMs;
  const phaseJump = event.toolPhase && event.toolPhase !== state.lastToolPhase ? 1.0 : 0.0;

  const boundaryScore =
    cfg.wEntity * entityJump +
    cfg.wPe * peJump +
    cfg.wTime * timeJump +
    cfg.wPhase * phaseJump;

  const forceSplit = state.turnCountInEpisode >= cfg.maxEpisodeTurns;
  const isBoundary = boundaryScore >= cfg.boundaryThreshold || forceSplit;
  const episodeId = isBoundary ? makeDeterministicEpisodeId(state.scopeKey, event.id) : state.activeEpisodeId;

  return { episodeId, isBoundary, boundaryScore };
}
```
- **与主干及其他模块的组合规则**：只向事件派生 metadata 写入 `episodeId`、`isBoundary`、`boundaryScore`，以及 `part_of_episode` 边（合并算子：同 `derivedBy` 幂等覆盖）。不触碰 `supersedes` 和 `NEEDS_REVAL`；当工作台压缩时，优先按 `isBoundary == true` 寻找安全折叠点，但不突破 4096 token 硬上限。
- **独立 A/B 评测方案**：使用现有剧本 **S4（混合任务流）** 与 **S7（百轮双轨考古）**，对照组为本模块关闭（默认 K=3 截断）。**核心正向指标**：跨子任务边界时的推理链保持准确率（Task Continuity Accuracy）；**反向约束指标**：碎片化率（单轮孤立 Episode 占比 <= 25%，防止每轮都切碎）。
- **针对性调参面板**：

| 参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用 |
| :--- | :--- | :--- | :--- | :--- |
| `boundaryThreshold` | `0.62` | `0.45 ~ 0.85` | 减少误切分，但易把不同子任务粘连成巨块 | 切分更敏锐，但导致过度碎片化 |
| `wEntity` | `0.45` | `0.20 ~ 0.70` | 对代码文件/实体切换更敏感，但同任务换文件易误切 | 更包容跨文件排查，但跨主题串块风险上升 |
| `gapThresholdMs` | `1800000` (30m) | `300000 ~ 7200000` | 长思考间隔不断块，但次日对话易粘连旧块 | 快速隔离闲置后新任务，但短暂停顿易断块 |
| `maxEpisodeTurns` | `12` | `6 ~ 24` | 保留超长专注心流，但压缩水位压力增大 | 强制定期折叠控预算，但长推导可能被截断 |

  - **遥测观测字段**：`boundary_trigger_rate`、`avg_episode_turns`、`singleton_episode_ratio`、`mean_boundary_score`。
  - **模块级 Kill Criterion**：在 S4/S7 上连续 3 次调参后，Task Continuity Accuracy 相对基线提升 < 2%，或 `singleton_episode_ratio > 0.40` 导致摘要压缩质量下降。

---

### 模块 2：SourceLineageMonitor（来源血统与现实监控器）— `source-lineage-monitor`

- **基本信息**：插槽：`S2_post_ingest_derive`, `S4_workspace_slot` | costClass：`ZERO_LLM`（有界深度 <= 5 的祖先 DAG 遍历，`O(D * B)`，单次 < 3ms） | 创新成熟度：`[工程已知组合]` | 建议接入版本：`0.1 可选` | 插件类别：新增旁路模块
- **认知原型与启发映射边界**：借鉴来源监控框架（Source Monitoring / Reality Monitoring），人类常将“自己推演/想象的结论”与“亲眼观测的事实”混淆。本模块通过确定性图遍历追踪每条断言的证据血统，纯属图论血缘审计，与前额叶现实监控神经机制无生物等价关系。
- **它独立解决的失效模式与可证伪假设**：主干虽有 `TrustTier`，但当模型在第 3 轮基于 `MODEL_INFERRED` 或 `rollout:*` 写出推论 A，第 8 轮又引用 A 推导出 B，第 15 轮再引用 B 时，模型极易把经过多次转述的自我脑补当成“实测证据”（循环佐证 / 来源失忆）。**可证伪假设**：开启本模块后，在 S5（残缺线索 FOK）与新增微剧本中，把未验证推论当实测事实引用的“来源混淆幻觉率”下降 >= 30%，且正常已验证事实的召回采纳率下降 <= 2%。
- **接口签名与 Proposal 契约**：
```javascript
/**
 * S2 输入: { event, derivedGraphReader, clockNowMs }
 * S4 输入: { selectedCandidates, scope, budgetHint }
 * @returns {Array<
 *   | { type: "upsert_mod_state", namespace: "mod_source_lineage", key: string, value: { originKind: string, groundedCount: number, circularDepth: number, rolloutTainted: boolean }, derivedBy: string, idempotencyKey: string }
 *   | { type: "propose_workspace_slot", slotId: "source_lineage_alert", maxTokens: number, priority: number, trustTier: "SYSTEM_REDLINE" | "USER_VERIFIED", content: string, derivedBy: string, idempotencyKey: string }
 * >}
 */
function runSourceLineageMonitor(ctx) {}
```
幂等性：`S2` 按 `event.id` 覆写血统快照；`S4` 按本轮 `turnId` 生成唯一告警槽位；超时：10ms。
- **私有状态与卸载清理**：
```json
// 命名空间表: mod_source_lineage
{
  "evt_902": {
    "originKind": "MODEL_INFERRED",
    "groundedLeafIds": [],
    "circularDepth": 3,
    "rolloutTainted": true,
    "minAncestorTrust": "MODEL_INFERRED"
  }
}
```
卸载清理：删除 `mod_source_lineage` 表，主干 `TrustTier` 与派生图不受任何影响，无需重放。
- **核心算法与伪代码**：
```javascript
function auditLineage(event, graph, cfg) {
  const queue = [{ id: event.id, depth: 0 }];
  const visited = new Set();
  const groundedLeaves = new Set();
  let rolloutTainted = String(event.branchId || "").startsWith("rollout:");
  let maxDepth = 0;

  while (queue.length > 0) {
    const cur = queue.shift();
    if (visited.has(cur.id) || cur.depth > cfg.maxTraceDepth) continue;
    visited.add(cur.id);
    maxDepth = Math.max(maxDepth, cur.depth);

    const node = graph.getEvent(cur.id);
    if (!node) continue;
    if (String(node.branchId || "").startsWith("rollout:")) rolloutTainted = true;

    const isGrounded = node.trustTier === "USER_VERIFIED" || node.sourceType === "tool_stdout";
    if (isGrounded) {
      groundedLeaves.add(node.id);
      continue;
    }
    for (const parentId of graph.getParents(cur.id, "derived_from")) {
      queue.push({ id: parentId, depth: cur.depth + 1 });
    }
  }
  return { groundedCount: groundedLeaves.size, circularDepth: maxDepth, rolloutTainted };
}
```
在 `S4_workspace_slot` 中，仅当候选集里存在 `groundedCount == 0 && circularDepth >= cfg.alertDepth` 或 `rolloutTainted == true` 的条目时，才注入一行 <= 90 tokens 的 `<source_lineage_alert>`，列出对应条目 ID 并提醒模型不得宣称为实测事实。
- **与主干及其他模块的组合规则**：绝不修改原始事件的 `trustTier`（严格遵守权限红线）；与主干 `Metamemory Probe` 互补（前者报冲突与覆盖率，本模块报“单向自我引用链”）；与 `NEEDS_REVAL` 无冲突，若节点已标 `NEEDS_REVAL` 则不再重复告警。
- **独立 A/B 评测方案**：在 **S5（残缺线索 FOK）** 基础上增加 1 个最小微剧本 **S5b（三跳自引幻觉测试）**：第 2 轮模型提出未经测试的猜想 H1，第 6 轮基于 H1 推演 H2，第 10 轮在 `rollout:test` 中引用 H2，第 14 轮用户追问“我们实测过这个结论吗？”。**核心正向指标**：来源混淆幻觉率（把未验证推论答作实测事实的比例）；**反向约束指标**：正常实测结论的保守拒答误报率 <= 5%。
- **针对性调参面板**：

| 参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用 |
| :--- | :--- | :--- | :--- | :--- |
| `maxTraceDepth` | `5` | `2 ~ 8` | 捕获更深层循环引用，但图遍历耗时略增 | 更快，但可能截断长链条里的真实底层证据 |
| `alertDepth` | `2` | `1 ~ 4` | 减少日常单步推理的噪音告警，但漏掉浅层脑补 | 防护极严，但几乎每条模型推论都触发告警 |
| `slotMaxTokens` | `90` | `50 ~ 180` | 可列出更多风险条目细节，但挤占工作台常规槽位 | 省 Token，但多条告警并存时只能报 Top-2 |
| `alertPriority` | `75` | `50 ~ 90` | 高于普通历史摘要，低于红线与钉住变量 | 预算紧张时易被编译器提前裁掉 |

  - **遥测观测字段**：`ungrounded_chain_count`、`rollout_taint_alerts`、`slot_injection_rate`、`slot_truncated_rate`。
  - **模块级 Kill Criterion**：在 S5/S5b 上来源混淆幻觉率降幅 < 5%，或因过度告警导致保守误拒率 > 15%。

---

### 模块 3：ContextStateAnchor（状态依赖编码锚点）— `context-state-anchor`

- **基本信息**：插槽：`S1_pre_ingest`, `S3_recall_rerank` | costClass：`ZERO_LLM`（哈希集合交集计算，`O(C * F)`，C 为候选数 <= 50，F 为状态特征数 <= 8，单次 < 3ms） | 创新成熟度：`[跨域启发假设]` | 建议接入版本：`0.1 可选` | 插件类别：新增旁路模块（增强 `S3_recall_rerank` 排序分）
- **认知原型与启发映射边界**：借鉴编码特异性原则与状态依赖记忆（Encoding Specificity / State-Dependent Memory），提取时若环境状态线索与编码时一致，回忆命中率显著提高。此处把“环境状态”工程化为确定性上下文指纹（当前目录子树、工具集、错误类、认知模式），不涉及生物海马体情境神经元建模。
- **它独立解决的失效模式与可证伪假设**：在同一个 `project_id` 和 `branch_id` 内部，主干硬隔离不会把“前端构建调试”和“后端数据库迁移”拆开，BM25 面对通用词（如“配置超时”“重试策略”）常召回同项目内不同子域的错位记忆。**可证伪假设**：开启本模块后，在 **S2（AB-AC 语境穿插）** 的同项目子域变体中，Top-3 召回精确率（P@3）提升 >= 12%，且跨子域正当类比查询的 Recall@10 下降 <= 3%。
- **接口签名与 Proposal 契约**：
```javascript
/**
 * S1 输出: { type: "tag_ingest_metadata", eventId: string, patch: { stateFingerprint: string[] }, derivedBy: string, idempotencyKey: string }
 * S3 输出: { type: "rerank_score_delta", candidateId: string, scoreDelta: number, reason: string, derivedBy: string, idempotencyKey: string }
 */
function runContextStateAnchor(ctx) {}
```
幂等性：`S1` 依据确定性特征提取函数对同一事件产出恒定指纹数组；`S3` 为无状态纯函数；超时：10ms。
- **私有状态与卸载清理**：
```json
// 命名空间表: mod_context_state_anchor (仅缓存特征逆文档频率，无业务事实)
{
  "scopeKey": "projA:main:default",
  "featureDocFreq": { "dir:src/db": 18, "err:Deadlock": 3, "mode:M2_DEEP_FOCUS": 42 },
  "totalDocs": 120
}
```
卸载清理：删除 `mod_context_state_anchor` 表及 `stateFingerprint` 派生标签，主干回退纯稀疏键 + BM25 排序。
- **核心算法与伪代码**：
```javascript
function buildFingerprint(ctxSignals) {
  const feats = [];
  if (ctxSignals.activeDir) feats.push("dir:" + normalizeDirPrefix(ctxSignals.activeDir, 2));
  if (ctxSignals.errorClass) feats.push("err:" + ctxSignals.errorClass);
  if (ctxSignals.cognitiveMode) feats.push("mode:" + ctxSignals.cognitiveMode);
  for (const t of (ctxSignals.recentTools || []).slice(0, 3)) feats.push("tool:" + t);
  return Array.from(new Set(feats)).sort();
}

function rerankByState(candidates, querySignals, idfTable, cfg) {
  const qFeats = new Set(buildFingerprint(querySignals));
  if (qFeats.size === 0) return [];
  const proposals = [];
  for (const cand of candidates) {
    const cFeats = cand.metadata?.stateFingerprint || [];
    let matchWeight = 0;
    let maxWeight = 0;
    for (const f of qFeats) {
      const idf = Math.log(1 + (idfTable.totalDocs + 1) / ((idfTable.featureDocFreq[f] || 0) + 1));
      maxWeight += idf;
      if (cFeats.includes(f)) matchWeight += idf;
    }
    const sim = maxWeight > 0 ? matchWeight / maxWeight : 0;
    const rawDelta = (sim - cfg.neutralBaseline) * cfg.boostScale;
    const clamped = Math.max(-cfg.maxPenalty, Math.min(cfg.maxBoost, rawDelta));
    proposals.push({ type: "rerank_score_delta", candidateId: cand.id, scoreDelta: clamped, reason: "state_sim=" + sim.toFixed(2) });
  }
  return proposals;
}
```
- **与主干及其他模块的组合规则**：只对白名单内的候选集输出有界 `scoreDelta`（合并算子：仲裁器对各重排模块的 `scoreDelta` 加权求和并做总幅度截断）。绝不引入白名单外事件，不覆盖 `SYSTEM_REDLINE` 的强制置顶地位，不与 `supersedes` 冲突（被替代节点已被主干降权/过滤）。
- **独立 A/B 评测方案**：使用 **S2（AB-AC 语境穿插）** 并增加同分支双子模块（`src/net` vs `src/storage`）干扰项。**核心正向指标**：同项目跨子域串味率（Sub-Context Bleed Rate）下降幅度；**反向约束指标**：需要跨模块迁移经验的 S7 迁移题正确率下降 <= 3%。
- **针对性调参面板**：

| 参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用 |
| :--- | :--- | :--- | :--- | :--- |
| `boostScale` | `0.25` | `0.10 ~ 0.60` | 强力压制子域串味，但可能淹没高相关文本匹配 | 保守安全，但重排效果不明显 |
| `maxBoost` | `0.30` | `0.15 ~ 0.50` | 状态完全吻合时更容易置顶，但可能把无关旧日志顶上去 | 防止状态匹配喧宾夺主 |
| `maxPenalty` | `0.10` | `0.00 ~ 0.25` | 惩罚异态记忆更彻底，但会误杀跨模块通解 | 设为 0 即纯加分不扣分，最利于跨模块迁移 |
| `neutralBaseline` | `0.35` | `0.20 ~ 0.50` | 只有高度同态才加分，中低匹配轻微降权 | 只要沾边就加分，区分度变差 |

  - **遥测观测字段**：`avg_state_sim`、`rank_swap_rate`（Top-5 排序变化比例）、`zero_fingerprint_ratio`、`mean_abs_delta`。
  - **模块级 Kill Criterion**：`zero_fingerprint_ratio > 0.60`（宿主环境无法稳定提供状态信号导致空转），或在 S2 上串味率降幅 < 3%。

---

### 模块 4：TopologicalLociMap（拓扑记忆宫殿索引器）— `topological-loci-map`

- **基本信息**：插槽：`S2_post_ingest_derive`, `S3_recall_rerank` | costClass：`LOCAL_COMPUTE`（`S2` 异步更新邻接表；`S3` 同步 2 跳有界扩散 `O(V_local + E_local)`，节点上限 64，单次 < 8ms） | 创新成熟度：`[高投机探索]` | 建议接入版本：`0.2` | 插件类别：新增旁路模块
- **认知原型与启发映射边界**：借鉴海马体位置细胞构成的空间认知地图（Cognitive Map）与记忆宫殿法（Method of Loci）——大脑通过空间拓扑邻接而非表面字面相似度找回邻近知识。本模块用代码/架构拓扑图（文件目录树、模块依赖、调用图）充当人工“空间坐标”，纯属图扩散算法，非神经空间编码。
- **它独立解决的失效模式与可证伪假设**：当用户修改 `auth/session.ts` 引发故障，但关键约束记录在相邻层 `gateway/rate_limit.ts` 的历史事件里，两者共享 0 个关键词，BM25 和普通向量检索都容易漏掉（高危隐性依赖盲区）。**可证伪假设**：开启本模块后，在无共享关键词的跨文件关联查询（新增微剧本 S9）中，Top-8 召回率提升 >= 20%，且 S6（高频诱饵）的诱饵误召回率上升 <= 3%。
- **接口签名与 Proposal 契约**：
```javascript
/**
 * S2 输出: { type: "upsert_mod_state", namespace: "mod_loci_graph", key: string, value: { locusId: string, neighbors: string[], eventIds: string[] }, derivedBy: string, idempotencyKey: string }
 * S3 输出: { type: "rerank_score_delta", candidateId: string, scoreDelta: number, reason: string, derivedBy: string, idempotencyKey: string }
 * 说明: S3 仅对白名单内已有候选做拓扑邻近加分，或向主干提交白名单校验后的候选 ID 建议（主干强制执行 scope 白名单交集过滤）。
 */
function runTopologicalLociMap(ctx) {}
```
幂等性：`S2` 对邻接集合执行集合并集（Set Union），重复消费同一事件不产生重复边；超时：`S2` 100ms（异步），`S3` 12ms。
- **私有状态与卸载清理**：
```json
// 命名空间表: mod_loci_graph
{
  "locus:src/auth/session.ts": {
    "neighbors": ["locus:src/auth/", "locus:src/gateway/rate_limit.ts"],
    "eventIds": ["evt_104", "evt_289"]
  }
}
```
卸载清理：直接删除 `mod_loci_graph` 表，主干派生图零残留。
- **核心算法与伪代码**：
```javascript
function spreadTopologicalActivation(seedLoci, graph, whitelistSet, cfg) {
  const locusEnergy = new Map();
  for (const s of seedLoci) locusEnergy.set(s, 1.0);

  let frontier = new Set(seedLoci);
  for (let hop = 1; hop <= cfg.maxHops; hop++) {
    const nextFrontier = new Set();
    for (const u of frontier) {
      const eU = locusEnergy.get(u) || 0;
      const nbrs = (graph.getNeighbors(u) || []).slice(0, cfg.maxDegreeCap);
      if (nbrs.length === 0) continue;
      const share = (eU * cfg.hopDecay) / Math.sqrt(nbrs.length);
      for (const v of nbrs) {
        const prev = locusEnergy.get(v) || 0;
        if (prev + share > prev) {
          locusEnergy.set(v, Math.min(1.0, prev + share));
          nextFrontier.add(v);
        }
      }
    }
    frontier = nextFrontier;
  }

  const proposals = [];
  for (const [locusId, energy] of locusEnergy.entries()) {
    if (energy < cfg.minEnergy) continue;
    for (const evtId of graph.getEventsAtLocus(locusId)) {
      if (!whitelistSet.has(evtId)) continue; // 严守 scope 白名单
      proposals.push({ type: "rerank_score_delta", candidateId: evtId, scoreDelta: energy * cfg.topoWeight, reason: "loci_hop=" + locusId });
    }
  }
  return proposals.slice(0, cfg.maxProposals);
}
```
- **与主干及其他模块的组合规则**：严格在 `whitelistSet`（已通过 `project_id / branch_id / perspective_id` 过滤的集合）内生效；与 `ContextStateAnchor` 共同输出 `scoreDelta`，由 `ProposalArbiter` 做加权求和并截断，防止单点高权重压垮文本相关性。
- **独立 A/B 评测方案**：新增最小微剧本 **S9（零词重叠拓扑邻域测试）**：在第 2 轮于 `module_A` 记录一条只含领域黑话的并发约束，第 10 轮在依赖 `module_A` 的 `module_B` 中触发相关故障，查询词完全不包含 `module_A` 关键词。同时复测 **S6（高频诱饵）**。**核心正向指标**：S9 隐性约束召回命中率；**反向约束指标**：S6 诱饵节点进入 Top-5 的比例增幅 <= 3%。
- **针对性调参面板**：

| 参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用 |
| :--- | :--- | :--- | :--- | :--- |
| `maxHops` | `2` | `1 ~ 3` | 覆盖更远架构依赖，但 3 跳在稠密图里极易全图泛滥 | 精度极高，但仅能覆盖直接父子/直连依赖 |
| `hopDecay` | `0.45` | `0.20 ~ 0.70` | 二跳邻居更有机会浮出，但噪声扩散变强 | 信号快速衰减，远端噪声小 |
| `maxDegreeCap` | `16` | `8 ~ 32` | 照顾核心枢纽模块，但“万能工具类”会变成噪声广播站 | 强制截断超级枢纽，保护信噪比 |
| `topoWeight` | `0.20` | `0.10 ~ 0.40` | 强力捞回无词重叠约束，但易干扰精确字面搜索 | 仅作温和辅助，不影响精确命中 |

  - **遥测观测字段**：`seed_loci_hit_rate`、`avg_activated_loci`、`hub_cap_trigger_count`、`whitelist_filtered_out_count`。
  - **模块级 Kill Criterion**：在真实代码库图上因核心枢纽文件过多导致 `avg_activated_loci > 40` 且 S6 误召回率上升 > 8%，或 S9 召回提升 < 5%。

---

### 模块 5：ReconsolidationPlasticityWindow（再巩固可塑性窗口控制器）— `reconsolidation-plasticity-window`

- **基本信息**：插槽：`S3_recall_rerank`, `S5_post_action_feedback` | costClass：`ZERO_LLM`（哈希表读写，`O(M)`，M 为单次召回 Top 窗口 <= 10，单次 < 2ms） | 创新成熟度：`[高投机探索]` | 建议接入版本：`0.2` | 插件类别：替换某主干策略（替换派生层默认接口 `DerivedState.applyRetrievalUpdate`，从“召回即加分”替换为“窗口内验证才强化 + 未用诱饵抑制”）
- **认知原型与启发映射边界**：融合记忆再巩固可塑性窗口（Reconsolidation Labile Window）与提取诱发遗忘（Retrieval-Induced Forgetting, RIF）。记忆被提取后短暂进入可塑态：若随后获得有效反馈则整合强化，若仅作为干扰项被陪跑召回却未采用则被轻微侧抑制。此处用逻辑时钟到期窗口和标量乘子实现，不模拟蛋白质合成阻断机制。
- **它独立解决的失效模式与可证伪假设**：常规系统容易陷入“马太效应诱饵陷阱”——含高频词的无用记忆每次都被召回、每次都被刷新活跃度，永远沉不下去；同时，真正被用过且新证据已修正的记忆缺乏明确的“趁热整合”时机。**可证伪假设**：开启本模块后，在 **S6（高频诱饵）** 跑完 40 轮后，诱饵节点在 Top-5 的存活率下降 >= 40%，且黄金节点的稳定度不低于对照组。
- **接口签名与 Proposal 契约**：
```javascript
/**
 * S3 输出: { type: "upsert_mod_state", namespace: "mod_recon_windows", key: string, value: { openedAtMs: number, expiresAtMs: number, recallTurnId: string }, derivedBy: string, idempotencyKey: string }
 * S5 输出: Array<
 *   | { type: "adjust_activation", eventId: string, multiplier: number, reason: "recon_boost" | "rif_inhibit", derivedBy: string, idempotencyKey: string }
 *   | { type: "flag_reval_candidate", eventId: string, reason: string, derivedBy: string, idempotencyKey: string }
 * >
 */
function runReconsolidationWindow(ctx) {}
```
幂等性：`S5` 按 `turnId + eventId` 去重，确保单次反馈只对同一条记忆生效一次乘子，防止重复回放引发连乘爆炸；超时：10ms。
- **私有状态与卸载清理**：
```json
// 命名空间表: mod_recon_windows
{
  "evt_311": { "openedAtMs": 1798250400000, "expiresAtMs": 1798251300000, "recallTurnId": "t_042", "rifStreak": 2 }
}
```
卸载清理：删除 `mod_recon_windows` 表，并从账本重放主干默认 `DerivedState.applyRetrievalUpdate`（纯本地重放 < 50ms），即可完全恢复基线权重。
- **核心算法与伪代码**：
```javascript
function onPostActionFeedback(feedback, openWindows, clockNowMs, cfg) {
  const proposals = [];
  const citedSet = new Set(feedback.citedEventIds || []);
  const isSuccess = feedback.outcome === "SUCCESS";
  const isFailure = feedback.outcome === "FAILURE";

  for (const [eventId, win] of Object.entries(openWindows)) {
    if (clockNowMs > win.expiresAtMs) continue; // 窗口已关闭，不再可塑
    if (citedSet.has(eventId)) {
      if (isSuccess) {
        proposals.push({ type: "adjust_activation", eventId, multiplier: cfg.boostMult, reason: "recon_boost" });
      } else if (isFailure) {
        proposals.push({ type: "adjust_activation", eventId, multiplier: cfg.failDampMult, reason: "rif_inhibit" });
        proposals.push({ type: "flag_reval_candidate", eventId, reason: "cited_in_failed_action" });
      }
    } else if (isSuccess) {
      // 同批次陪跑召回但未被采纳：触发提取诱发遗忘 (RIF) 轻微抑制
      proposals.push({ type: "adjust_activation", eventId, multiplier: cfg.rifInhibitMult, reason: "rif_inhibit" });
    }
  }
  return proposals;
}
```
- **与主干及其他模块的组合规则**：修改 `activation` 字段（合并算子：连乘并受全局上下界 `[0.05, 5.0]` 钳位）；当 `isFailure` 时只发 `flag_reval_candidate` 建议，严格复用主干的 `NEEDS_REVAL` 传播逻辑，绝不绕过主干直接删节点或改 `TrustTier`。
- **独立 A/B 评测方案**：直接运行 **S6（高频诱饵压力测试）** 与 **S1（地基抽离）**。**核心正向指标**：40 轮后诱饵节点自动沉降淘汰率；**反向约束指标**：偶发未在当轮被引用但属于背景常识的黄金节点误杀率 <= 5%。
- **针对性调参面板**：

| 参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用 |
| :--- | :--- | :--- | :--- | :--- |
| `windowTtlMs` | `900000` (15m) | `120000 ~ 3600000` | 覆盖多步工具链延迟反馈，但易把无关轮次反馈错归因 | 归因极精准，但长耗时测试返回时窗口已关 |
| `boostMult` | `1.18` | `1.05 ~ 1.40` | 黄金记忆快速脱颖而出，但过大易引发马太固化 | 稳健平滑，但区分度建立慢 |
| `rifInhibitMult` | `0.92` | `0.80 ~ 0.98` | 诱饵极快沉降，但易误伤被召回作背景参考的正常记忆 | 温和抑制，需更多轮次才压下顽固诱饵 |
| `maxWindowItems` | `8` | `4 ~ 16` | 覆盖更多陪跑候选做 RIF，但边界候选误伤风险升高 | 只针对 Top 强干扰项做再巩固 |

  - **遥测观测字段**：`window_hit_rate`、`window_expired_unused_rate`、`rif_inhibit_count`、`recon_boost_count`。
  - **模块级 Kill Criterion**：在 S6 上诱饵淘汰率提升 < 10%，或因 RIF 误伤导致 S7 精确考古题命中率下降 > 5%。

---

### 模块 6：SpacedRetrievalScheduler（间隔提取与遗忘风险排程器）— `spaced-retrieval-scheduler`

- **基本信息**：插槽：`S5_post_action_feedback`, `S6_sleep_batch` | costClass：`ZERO_LLM`（确定性数学公式扫描，`O(N_high_salience)`，单批 < 15ms） | 创新成熟度：`[工程已知组合]` | 建议接入版本：`0.2` | 插件类别：替换某主干策略（替换主干派生层的默认均匀时间衰减接口 `DecayPolicy.computeRetention`）
- **认知原型与启发映射边界**：借鉴艾宾浩斯遗忘曲线与间隔效应（Spacing Effect / 类似 FSRS 记忆模型）——在“即将遗忘但尚未完全忘掉”的临界点成功提取一次，带来的稳定性增益远高于短期内连续重复。此处完全是标量记忆调度模型，无生物神经突触对应宣称。
- **它独立解决的失效模式与可证伪假设**：主干按统一速率衰减，导致“高频废话永远热，低频但致命的边界避坑规则（如季度发版陷阱）一两个月后就沉底消失”；同时离线睡眠期平均用力，浪费算力反复巩固已经极稳的常识。**可证伪假设**：开启本模块后，在含 `[FAST_FORWARD: +30d]` 的 **S7（百轮双轨）** 中，低频高危规则的跨月保持率提升 >= 20%，且睡眠期单次巡检处理的节点数减少 >= 25%。
- **接口签名与 Proposal 契约**：
```javascript
/**
 * S5 输出: { type: "upsert_mod_state", namespace: "mod_spaced_sched", key: string, value: { stabilityDays: number, difficulty: number, lastReviewMs: number, reviewCount: number }, derivedBy: string, idempotencyKey: string }
 * S6 输出: Array<
 *   | { type: "set_retention_score", eventId: string, retrievability: number, derivedBy: string, idempotencyKey: string }
 *   | { type: "propose_sleep_rehearsal", eventId: string, urgency: number, reason: string, derivedBy: string, idempotencyKey: string }
 * >
 */
function runSpacedRetrievalScheduler(ctx) {}
```
幂等性：`S5` 按 `eventId + feedbackEventId` 幂等更新状态；`S6` 按 `sleepCycleId + eventId` 生成唯一排程建议；超时：15ms。
- **私有状态与卸载清理**：
```json
// 命名空间表: mod_spaced_sched
{
  "evt_055": { "stabilityDays": 14.5, "difficulty": 0.42, "lastReviewMs": 1796000000000, "reviewCount": 3 }
}
```
卸载清理：删除 `mod_spaced_sched` 表，主干立即回退默认均匀指数衰减公式，通过重放即可完全还原。
- **核心算法与伪代码**：
```javascript
function computeRetrievability(item, clockNowMs) {
  const elapsedDays = Math.max(0, (clockNowMs - item.lastReviewMs) / 86400000);
  const s = Math.max(0.5, item.stabilityDays);
  // 幂律遗忘曲线近似 (无 LaTeX 纯文本公式)
  return Math.pow(1 + elapsedDays / (9 * s), -1);
}

function updateOnSuccess(item, clockNowMs, cfg) {
  const r = computeRetrievability(item, clockNowMs);
  // 提取越困难 (r 越低但仍成功), 稳定性跃升越大
  const spacingGain = 1 + cfg.gainCoeff * (1 - item.difficulty) * (1 - r);
  return {
    stabilityDays: Math.min(cfg.maxStabilityDays, item.stabilityDays * spacingGain),
    difficulty: Math.max(0.1, item.difficulty - cfg.diffStep),
    lastReviewMs: clockNowMs,
    reviewCount: item.reviewCount + 1
  };
}

function selectSleepRehearsalBatch(items, clockNowMs, cfg) {
  const due = [];
  for (const [eventId, item] of Object.entries(items)) {
    const r = computeRetrievability(item, clockNowMs);
    if (r <= cfg.rehearsalThreshold && item.isHighSalience) {
      due.push({ type: "propose_sleep_rehearsal", eventId, urgency: 1 - r, reason: "due_retrievability=" + r.toFixed(2) });
    }
  }
  return due.sort((a, b) => b.urgency - a.urgency).slice(0, cfg.maxRehearsalPerCycle);
}
```
- **与主干及其他模块的组合规则**：所有时间差严格使用 `clock.now()`（严禁 `Date.now()`）；与 `ReconsolidationPlasticityWindow` 分工正交——后者管“短期激活度与 RIF 抑制”，本模块管“长期半衰期 `stabilityDays` 与睡眠抽检优先级”。若节点已被 `supersedes` 或标为 `NEEDS_REVAL`，自动从间隔排程中剔除，不复活过时记忆。
- **独立 A/B 评测方案**：在 **S7（百轮双轨考古）** 中插入两次 `[FAST_FORWARD: +14d]` 和一次 `[FAST_FORWARD: +30d]`。**核心正向指标**：低频高危规则（30 天内仅出现 2 次）的跨月迁移命中率；**反向约束指标**：已过期废弃规则的错误复活率 = 0%。
- **针对性调参面板**：

| 参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用 |
| :--- | :--- | :--- | :--- | :--- |
| `rehearsalThreshold` | `0.70` | `0.50 ~ 0.85` | 更早触发睡眠复核，遗忘风险低，但睡眠批次负载加重 | 省睡眠算力，但低频记忆可能在复核前已跌出工作台 |
| `gainCoeff` | `1.8` | `0.8 ~ 3.0` | 成功间隔提取后稳定性增长快，但单次偶然成功可能虚高 | 稳定度爬升稳健，需更多次验证才长久保持 |
| `maxStabilityDays` | `180` | `60 ~ 365` | 长期核心原则几乎不衰减，但过时风险上升 | 强制半年内必须重新验证，保持新鲜度 |
| `maxRehearsalPerCycle` | `15` | `5 ~ 40` | 睡眠期覆盖面大，但挤占新事件聚类预算 | 严格控本，聚焦最濒危的 Top 条目 |

  - **遥测观测字段**：`due_items_count`、`avg_stability_days`、`rehearsal_budget_utilization`、`superseded_pruned_count`。
  - **模块级 Kill Criterion**：在含 30 天时间快进的 S7 上，低频高危规则保持率相对均匀衰减基线提升 < 5%，或睡眠复核队列连续 3 周期积压超阈值。

---

### 模块 7：SchemaAccommodationDetector（图式同化与顺应重构器）— `schema-accommodation-detector`

- **基本信息**：插槽：`S6_sleep_batch` | costClass：`LLM_OFFLINE`（仅当确定性例外率过线时才触发；单批硬上限 <= 6,000 input tokens + 1,200 output tokens，最多处理 3 条冲突图式） | 创新成熟度：`[跨域启发假设]` | 建议接入版本：`0.2` | 插件类别：新增旁路模块（增强睡眠期规则演化）
- **认知原型与启发映射边界**：借鉴皮亚杰认知发展理论的同化（Assimilation）与顺应（Accommodation）——常规新事实被吸收进旧图式，但当反例持续累积到结构性破裂阈值时，大脑被迫拆分或重构旧图式而非继续打补丁。本模块用统计例外率门控 + 离线结构化 LLM 拆分实现，纯属规则库重构引擎。
- **它独立解决的失效模式与可证伪假设**：主干睡眠巩固能蒸馏 `SemanticRule` 并做 Negative Mining，但当一条早期 `Approved` 规则（如“本仓库所有接口均走同步阻塞”）随着项目演进不断积累局部反例（如新模块引入异步流）时，系统要么死守旧规则反复报错，要么直接作废整条规则导致老模块规范丢失。**可证伪假设**：开启本模块后，在 **S1（地基抽离）** 与 **S8（W2 动态变更）** 中，规则局部演进后的条件准确率提升 >= 15%，且因拆分产生的 `Rejected` 废规则比例 <= 20%。
- **接口签名与 Proposal 契约**：
```javascript
/**
 * S6 输入: { approvedRules, recentExceptionsByRuleId, sleepCycleId, llmOfflineClient, tokenBudget }
 * S6 输出: Array<{
 *   type: "propose_schema_split",
 *   targetRuleId: string,
 *   newCandidates: Array<{ conditionScope: string, ruleText: string, evidenceIds: string[] }>,
 *   supersedeTarget: boolean,
 *   initialStatus: "Quarantined",
 *   derivedBy: string,
 *   idempotencyKey: string
 * }>
 */
function runSchemaAccommodation(ctx) {}
```
幂等性：`idempotencyKey = "sad:" + targetRuleId + ":" + hash(exceptionIds.sort())`，同一组例外不重复触发 LLM 重构；超时：25s（离线批次）。
- **私有状态与卸载清理**：
```json
// 命名空间表: mod_schema_accommodation
{
  "rule_019": { "lastEvaluatedCycle": "sleep_08", "exceptionCount": 4, "supportCount": 11, "exceptionHash": "a7f3c1" }
}
```
卸载清理：删除 `mod_schema_accommodation` 表以及处于 `Quarantined` 且 `derivedBy` 为本模块的候选规则；已经过主干校验晋升 `Approved` 的规则保留原始证据链，或可按需重放回滚。
- **核心算法与伪代码**：
```javascript
async function detectAndAccommodate(rules, exceptionsMap, state, llm, cfg) {
  const proposals = [];
  let remainingBudget = cfg.batchTokenCap;

  for (const rule of rules) {
    const exList = exceptionsMap.get(rule.id) || [];
    const total = rule.evidenceIds.length + exList.length;
    const exRatio = total > 0 ? exList.length / total : 0;
    const exHash = hashIds(exList.map(e => e.id));

    if (exList.length < cfg.minExceptions || exRatio < cfg.exceptionRatioThreshold) continue;
    if (state[rule.id]?.exceptionHash === exHash) continue; // 幂等跳过
    if (remainingBudget < cfg.minCallTokens) break;

    const promptPayload = {
      rule: { id: rule.id, text: rule.ruleText, evidence: rule.evidenceIds.slice(0, 5) },
      exceptions: exList.slice(0, 6).map(e => ({ id: e.id, symptom: e.observedSymptom, scope: e.sparseKeys }))
    };
    const resp = await llm.generateJson(promptPayload, SCHEMA_SPLIT_JSON_SCHEMA, { maxOutputTokens: 400 });
    remainingBudget -= resp.tokensUsed || cfg.minCallTokens;

    if (!resp.ok || !validateEvidenceAnchor(resp.json, rule.evidenceIds, exList)) continue; // 解析失败或虚构证据ID直接丢弃降级
    proposals.push({
      type: "propose_schema_split",
      targetRuleId: rule.id,
      newCandidates: resp.json.splits,
      supersedeTarget: true,
      initialStatus: "Quarantined",
      idempotencyKey: "sad:" + rule.id + ":" + exHash
    });
  }
  return proposals.slice(0, cfg.maxSplitsPerCycle);
}
```
严格 JSON Schema 要求返回 `{ "splits": [{ "conditionScope": "string", "ruleText": "string", "evidenceIds": ["string"] }] }`，且确定性校验器强制验证所有 `evidenceIds` 必须真实存在于输入集合中，否则零副作用丢弃。
- **与主干及其他模块的组合规则**：所有产物强制落入主干巩固管线的 `Quarantined` 状态，必须经过主干的确定性来源锚定与反例挖掘才能晋升 `Approved`；绝不直接覆盖 `SYSTEM_REDLINE` 或跳过 `supersedes` 审计链。
- **独立 A/B 评测方案**：在 **S8（W2 动态变更）** 中构造“旧规则在目录 A 仍有效、在目录 B 出现 3 次以上反例”的渐进演进剧本。**核心正向指标**：演进后对目录 A 与目录 B 的双边规则条件准确率；**反向约束指标**：睡眠期 Token 消耗增幅 <= 预算上限且误拆稳定规则率 <= 5%。
- **针对性调参面板**：

| 参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用 |
| :--- | :--- | :--- | :--- | :--- |
| `minExceptions` | `3` | `2 ~ 6` | 过滤偶发噪音，但真实架构演进响应偏慢 | 响应极快，但一两次偶发报错就拆规则 |
| `exceptionRatioThreshold` | `0.25` | `0.15 ~ 0.45` | 防止体量大的稳定规则被少数例外撕裂 | 更早发现局部子域特例 |
| `maxSplitsPerCycle` | `3` | `1 ~ 6` | 加速大规模重构期收敛，但消耗更多离线 Token | 严格锁死睡眠成本 |
| `batchTokenCap` | `6000` | `3000 ~ 12000` | 允许传入更完整反例上下文，提升拆分质量 | 更省钱，但上下文截断易导致拆分粗糙 |

  - **遥测观测字段**：`rules_scanned`、`threshold_triggered_count`、`json_parse_or_anchor_fail_rate`、`quarantine_to_approved_rate`。
  - **模块级 Kill Criterion**：`quarantine_to_approved_rate < 0.30`（大部分拆分提案无法通过主干反例检验，纯属烧离线 Token），或双边条件准确率提升 < 5%。

---

### 模块 8：EpisodicFutureSimulator（情景未来心理预演器）— `episodic-future-simulator`

- **基本信息**：插槽：`S6_sleep_batch`, `S4_workspace_slot` | costClass：`LLM_OFFLINE`（LLM 仅在 `S6_sleep_batch` 离线生成预演，单批硬上限 <= 5,000 tokens；`S4_workspace_slot` 仅为 `O(1)` 哈希查表，耗时 < 2ms） | 创新成熟度：`[高投机探索]` | 建议接入版本：`0.3` | 插件类别：新增旁路模块（消费主干预留的 `rollout:*` 想象分支隔离能力）
- **认知原型与启发映射边界**：借鉴情景未来思维（Episodic Future Thinking）与海马体预演（Hippocampal Preplay）——大脑在空闲时重组过往情景碎片，预先模拟即将到来的高风险行动路径。本模块在睡眠期把过往 `FailureEpisode` 与当前未完成目标组合成结构化推演树写入 `rollout:*` 隔离分支，交互时只做低优先级风险提示，绝不冒充真实经历。
- **它独立解决的失效模式与可证伪假设**：主干的 `FailureEpisode` 提示卡只能在“完全相同的失败条件”出现时才命中；当用户准备执行一个**新组合动作**（例如把历史故障 A 的高并发场景迁移到新模块 B）时，系统缺乏提前一步的前瞻推演。**可证伪假设**：开启本模块后，在新增多步规划微剧本 **S10（复合避坑前瞻测试）** 中，首次尝试即规避复合陷阱的成功率提升 >= 15%，且因预演分支污染主干记忆的串味率 = 0%。
- **接口签名与 Proposal 契约**：
```javascript
/**
 * S6 输出: {
 *   type: "write_rollout_projection",
 *   branchId: string, // 强制前缀 "rollout:efs_"
 *   trustTier: "MODEL_INFERRED",
 *   triggerKeys: string[],
 *   preplaySummary: string, // <= 180 tokens
 *   sourceEpisodeIds: string[],
 *   expiresAtMs: number,
 *   derivedBy: string,
 *   idempotencyKey: string
 * }
 * S4 输出: {
 *   type: "propose_workspace_slot",
 *   slotId: "future_preplay_hint",
 *   maxTokens: 200,
 *   priority: 35, // 低于红线、钉住变量、实测失败卡与来源告警
 *   trustTier: "MODEL_INFERRED",
 *   content: string,
 *   derivedBy: string,
 *   idempotencyKey: string
 * }
 */
function runEpisodicFutureSimulator(ctx) {}
```
幂等性：`S6` 按 `goalId + hash(failureIds)` 幂等覆盖同目标预演；过期后按 `clock.now() > expiresAtMs` 自动失效；超时：`S6` 25s，`S4` 5ms。
- **私有状态与卸载清理**：
```json
// 命名空间表: mod_future_simulator (所有写入均严格锚定 rollout:efs_* 分支)
{
  "rollout:efs_8c21": {
    "triggerKeys": ["deploy:worker", "redis_pool"],
    "preplaySummary": "[预演/未实测] 若扩容 worker 且未调大 redis 连接池上限，可能复现 evt_102 连接耗尽。",
    "sourceEpisodeIds": ["evt_102"],
    "expiresAtMs": 1798855200000
  }
}
```
卸载清理：删除 `mod_future_simulator` 表并清理所有 `branchId` 前缀为 `rollout:efs_` 的隔离分支，主干 `main` 分支零接触、零污染。
- **核心算法与伪代码**：
```javascript
// S6 离线预演生成 (LLM_OFFLINE)
async function synthesizeRollouts(activeGoals, topFailures, clockNowMs, llm, cfg) {
  const proposals = [];
  for (const goal of activeGoals.slice(0, cfg.maxGoalsPerCycle)) {
    const matchedFailures = topFailures.filter(f => hasDomainOverlap(goal, f)).slice(0, 3);
    if (matchedFailures.length === 0) continue;

    const resp = await llm.generateJson({ goal, failures: matchedFailures }, PREPLAY_JSON_SCHEMA, { maxOutputTokens: 250 });
    if (!resp.ok || !resp.json.triggerKeys?.length) continue; // 解析失败直接跳过

    proposals.push({
      type: "write_rollout_projection",
      branchId: "rollout:efs_" + hashStr(goal.id),
      trustTier: "MODEL_INFERRED",
      triggerKeys: resp.json.triggerKeys.slice(0, 5),
      preplaySummary: "[PREPLAY|MODEL_INFERRED] " + resp.json.warning.slice(0, 320),
      sourceEpisodeIds: matchedFailures.map(f => f.id),
      expiresAtMs: clockNowMs + cfg.rolloutTtlMs
    });
  }
  return proposals;
}

// S4 在线零模型查表 (< 2ms)
function lookupPreplaySlot(queryKeys, modTable, clockNowMs, cfg) {
  const hits = [];
  for (const rec of Object.values(modTable)) {
    if (clockNowMs > rec.expiresAtMs) continue;
    const overlap = countIntersection(queryKeys, rec.triggerKeys);
    if (overlap >= cfg.minTriggerOverlap) hits.push({ overlap, rec });
  }
  if (hits.length === 0) return [];
  hits.sort((a, b) => b.overlap - a.overlap);
  return [{ type: "propose_workspace_slot", slotId: "future_preplay_hint", maxTokens: cfg.slotMaxTokens, priority: 35, trustTier: "MODEL_INFERRED", content: hits[0].rec.preplaySummary }];
}
```
- **与主干及其他模块的组合规则**：强制落盘于 `rollout:efs_*` 分支且 `trustTier` 锁定为 `MODEL_INFERRED`；`SourceLineageMonitor`（模块 2）天然识别其 `rollout:` 前缀，防止模型把预演误当作已发生事实；在 `S4` 优先级设为 `35`，预算紧张时优先被 `WorkspaceCompiler` 裁掉。
- **独立 A/B 评测方案**：新增微剧本 **S10（复合避坑前瞻测试）**：第 1~10 轮在组件 A 发生连接池耗尽故障，第 11 轮设定新目标“重构组件 B 并提升并发”，触发一次 `[TRIGGER_SLEEP_CYCLE]`，第 12 轮开始实施组件 B 改造。**核心正向指标**：首轮方案主动规避复合陷阱的通过率；**反向约束指标**：`rollout:*` 预演内容被误引作历史实测事实的比例 = 0%，且无用预演占用的平均 Token <= 150。
- **针对性调参面板**：

| 参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用 |
| :--- | :--- | :--- | :--- | :--- |
| `rolloutTtlMs` | `604800000` (7d) | `86400000 ~ 1209600000` | 长周期项目持续有效，但过时猜测残留时间变长 | 保持预演新鲜，但跨周任务可能提前失效 |
| `minTriggerOverlap` | `2` | `1 ~ 3` | 仅高度匹配才提示，信噪比高，但命中率偏低 | 命中率高，但易弹出泛泛而谈的废话提示 |
| `maxGoalsPerCycle` | `3` | `1 ~ 5` | 覆盖更多并行目标，但睡眠期 Token 成本线性上升 | 严控离线算力，聚焦首要目标 |
| `slotMaxTokens` | `200` | `100 ~ 300` | 能装下 2 条预演链，但挤占普通工作台空间 | 极简单条告警，几乎无预算压力 |

  - **遥测观测字段**：`rollouts_generated`、`s4_trigger_hit_rate`、`rollout_expired_without_hit_rate`、`s4_slot_pruned_rate`。
  - **模块级 Kill Criterion**：`s4_trigger_hit_rate < 0.05`（睡眠期白算一通线上几乎触发不到），或 S10 首轮避坑率提升 < 5%，或出现任何一次 `rollout:*` 泄露进 `main` 实测事实。

## 三、正交性冲突矩阵与统一执行顺序表

### 1. 模块间潜在冲突与字段争夺矩阵

下表仅列出存在**同一派生字段竞争或相反作用**的模块对（未列出的组合完全正交，无共享写字段）：

| 冲突模块对 | 争夺字段 / 资源 | 冲突机理 | 仲裁器裁决规则 |
| :--- | :--- | :--- | :--- |
| **M3 (`ContextStateAnchor`) vs M4 (`TopologicalLociMap`)** | `S3` 候选排序分 `scoreDelta` | M3 偏好当前活跃状态同构的记忆，M4 偏好相邻文件/模块拓扑记忆；两者叠加可能压倒 BM25 文本相关性 | 仲裁器对所有 `S3` 模块的 `scoreDelta` 执行加权求和后做硬截断：`total_delta = clamp(sum(w_i * delta_i), -0.35, +0.45)` |
| **M2 (`SourceLineageMonitor`) vs M8 (`EpisodicFutureSimulator`)** | `S4` 工作台 Token 预算 & 语义张力 | M8 注入 `MODEL_INFERRED` 的预演提示，M2 监测 `rollout:*` 污染；两者同时占槽位 | M2 优先级 `75` 严格高于 M8 的 `35`；且 M2 对标记为 `slotId == "future_preplay_hint"` 的独立预演卡豁免重复告警（仅当主干记忆误引用 `rollout:*` 时告警） |
| **M5 (`ReconsolidationWindow`) vs M6 (`SpacedRetrievalScheduler`)** | 记忆长期留存权重（`activation` vs `retrievability`） | M5 可能对刚被陪跑未用的高危长期记忆施加 RIF 抑制，而 M6 认为该高危记忆濒临遗忘应拉高排程 | 职责彻底拆层：M5 只改短期 `activation`，M6 只改长期 `stabilityDays` 与睡眠复核队列；若某条目在 M6 中为 `isHighSalience == true`，仲裁器将 M5 的单次 RIF 抑制下限收紧至 `>= 0.95` |
| **M1 (`EventBoundaryChunker`) vs M7 (`SchemaAccommodationDetector`)** | 规则上下文边界归属 | M1 切分过碎时，可能把本属同一反例链的上下文割裂，导致 M7 统计 `exceptionCount` 虚高 | M7 在 `S6` 统计反例时，强制按 `episodeId` 去重计数（同一个 Episode 内连续报错 5 次只算 1 个独立反例事件） |

### 2. `ProposalArbiter` 固定执行顺序表

| 阶段 | 执行模块与并行性 | 仲裁器合并顺序与优先级 |
| :--- | :--- | :--- |
| **Phase 1 (`S1_pre_ingest`)** | `M1` 与 `M3` **并行** | 字段互不重叠（`episodeId` vs `stateFingerprint`），直接合并写入事件派生 metadata |
| **Phase 2 (`S2_post_ingest_derive`)** | `M1`、`M2` **同步并行**；`M4` **异步后台** | 各自写入独立 `mod_*` 表与带 `derivedBy` 的边；`M2` 校验依赖主干已落盘的 `derived_from` 边 |
| **Phase 3 (`S3_recall_rerank`)** | `M3`、`M4` **并行计算 `scoreDelta`** → 仲裁重排 → `M5` **只读观察最终 Top-M** | 1. 强制验证所有建议 ID 均在白名单内；2. 加权合并 `M3 + M4` 并截断；3. 把最终选中的 Top-M 交给 `M5` 开启可塑窗口 |
| **Phase 4 (`S4_workspace_slot`)** | `M2`、`M8` **并行申报槽位** | 移交 `WorkspaceCompiler` 按 `SYSTEM_REDLINE > PinnedVariables > M2(75) > 常规召回 > M8(35)` 统一裁剪 |
| **Phase 5 (`S5_post_action_feedback`)** | `M5`、`M6` **并行** | `M5` 更新短期 `activation`（受单轮限幅）；`M6` 更新长期 `stabilityDays`；`flag_reval_candidate` 交主干 `NEEDS_REVAL` 引擎 |
| **Phase 6 (`S6_sleep_batch`)** | **串行两子步**：Step 6a (`M6`) → Step 6b (`M7`、`M8` **并行**) | 先由 `M6` 刷新遗忘风险并输出复核队列，再由 `M7` 拆分冲突图式、`M8` 生成 `rollout:efs_*` 预演，均落入隔离态等待主干验证 |

### 3. 防正反馈“养蛊”全局阻尼规则

为了防止 `M3/M4`（提高召回）→ `M5`（召回后成功再强化）→ `M6`（延长半衰期）形成死循环导致少数旧记忆永久霸榜，仲裁器内置 4 条硬阻尼铁律：
1. **对数收益递减（Logarithmic Cap）**：任何单条记忆的综合活跃度乘子强制钳位在 `[0.05, 5.0]`，超过 `2.0` 后单次正向增益按 `actual_mult = 1 + (raw_mult - 1) / current_activation` 衰减。
2. **单轮总变动熔断**：单次交互内，所有插件对同一条记忆的 `scoreDelta` 合计不得超过 `+0.45`，对 `activation` 的净变化不得超过 `+/- 25%`。
3. **无新证据不连升**：`M5` 在同一 `episodeId` 内对同一条记忆最多只允许生效 1 次 `recon_boost`，杜绝在单次多轮对话里把某条记忆刷成永生节点。
4. **权威天花板铁律**：任何插件提案若试图修改 `TrustTier`、`SYSTEM_REDLINE` 或原始账本字段，仲裁器直接拒绝并递增 `arbiter_policy_reject_count` 遥测告警。

## 四、分阶段接入与消融矩阵

### 1. 分阶段落地路线

- **0.1 之后的头两个扩展（最高性价比、最易跑出干净差异）**：
  1. **M2 `SourceLineageMonitor`（来源血统监控器）**：纯确定性 `ZERO_LLM`，代码量 < 150 行，零参数敏感度，直接在 S5/S5b 上打出可复现的“防自我循环幻觉”硬指标，且为后续 0.3 的 `rollout:*` 预演铺好安全护栏。
  2. **M3 `ContextStateAnchor`（状态依赖编码锚点）**：纯确定性 `ZERO_LLM`，无外部图构建依赖，在 S2（AB-AC 语境穿插）的同项目子域干扰下能立刻测出干净的 P@3 与串味率差异。
- **0.2 阶段接入**：**M1 `EventBoundaryChunker`**（优化长程压缩边界）、**M5 `ReconsolidationPlasticityWindow`**（替换召回更新，专打 S6 诱饵）、**M6 `SpacedRetrievalScheduler`**（替换衰减策略，专打跨月 S7）、**M7 `SchemaAccommodationDetector`**（随睡眠巩固管线同步上线）。
- **0.3 阶段接入（高投机探索）**：**M4 `TopologicalLociMap`**（依赖代码库/AST 静态依赖图解析器）与 **M8 `EpisodicFutureSimulator`**（依赖成熟的 `rollout:*` 分支与睡眠预算调度）。

### 2. 最小消融测试矩阵（以头两个扩展 M2 + M3 为例）

每个组合严格复用同一份虚拟时钟种子与固定模型温度（`temp = 0`），只需跑以下最小剧本子集即可判定去留与协同效应：

| 实验组 | 开启模块 | 必跑最小剧本子集 | 判定目标与通过标准 |
| :--- | :--- | :--- | :--- |
| **G0（全关基线）** | 无（纯主干） | `S2` + `S5` + `S5b` + `S7(迁移子集)` | 记录基线串味率、来源混淆幻觉率、迁移题正确率与平均延迟 |
| **G1（单开 M2）** | 仅 `M2` | `S5` + `S5b` | 验证 `S5b` 来源混淆幻觉率下降 >= 30%，正常事实保守误拒率 <= 5% |
| **G2（单开 M3）** | 仅 `M3` | `S2` + `S7(迁移子集)` | 验证 `S2` 同项目子域串味率下降 >= 12%，`S7` 跨模块迁移正确率下降 <= 3% |
| **G3（M2 + M3 组合）** | `M2` + `M3` | `S2` + `S5` + `S5b` + `S7(迁移子集)` | 验证无互相抵消（G3 在 `S2` 不弱于 G2、在 `S5b` 不弱于 G1），且叠加总延迟增量 <= 6ms |

## 五、自检清单确认

1. **零主干重写**：11 项主干已有能力（审计账本、TrustTier、作用域硬隔离、双时间/supersedes/NEEDS_REVAL、工作台、元记忆仪表盘、FailureEpisode、延迟倒溯、睡眠底座、CoW 分支、压测靶场）均未重写；仅 M5、M6 明确声明替换派生层的两个单一策略接口。
2. **零模块间直连**：所有 8 个模块只挂在 6 个固定插槽上，只返回 `Proposal[]` 给 `ProposalArbiter`，不存在任何跨插件 import 或同步递归回调。
3. **权限与安全红线完好**：无任何模块提升 `TrustTier`、修改 `SYSTEM_REDLINE`、篡改原始账本或绕过 `PrivacyGate`；`S3` 严守白名单、`S5` 严禁执行外部命令。
4. **成本分级合规**：8 个模块包含 5 个 `ZERO_LLM`、1 个 `LOCAL_COMPUTE`、2 个 `LLM_OFFLINE`（均限定在 `S6_sleep_batch` 且设 Token 硬上限与解析失败零副作用降级），`LLM_INLINE_BOUNDED` 数量为 0。
5. **无损卸载可重放**：每个模块的数据均隔离在 `mod_*` 命名空间或标注 `derivedBy`，关闭或卸载后清理命名空间（替换策略类重放派生层）即可回到从未安装状态。
6. **高投机探索与去玄学达标**：包含 3 个 `[高投机探索]` 模块（M4、M5、M8），所有神经科学原型均已落成确定性数据结构与伪代码，并明确标注仅为启发映射。
7. **格式红线遵守**：全文公式均使用纯文本表达式，未使用任何 LaTeX 数学记号；Mermaid 节点含括号/斜杠处均使用双引号包裹。
8. **可证伪闭环完备**：8 个模块全部配备了独立 A/B 对照剧本、核心正向指标、反向约束指标、遥测字段与明确的模块级 Kill Criterion。
