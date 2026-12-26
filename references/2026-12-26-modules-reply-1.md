# 可插拔模块提案 · 第一份回复原文存档

- 日期：2026-12-26
- 说明：以下为用户直接粘贴的第一份回复原文。原消息开头的架构图在粘贴时已渲染/扁平化为纯文本（非 ```mermaid 代码块），此处原样保留。

---

1. 模块化插槽架构总图
Proposal[]Proposal[]Proposal[]Proposal[]新事件 / 查询 / 反馈 / 睡眠触发S1_pre_ingest (落盘前只读观测)不可变审计账本 (JSONLAppend-Only)S2_post_ingest_derive (落盘后派生)S3_recall_rerank (已隔离候选重排)S4_workspace_slot (工作台槽位申报)WorkspaceCompiler (4096 硬预算仲裁)Agent 动作执行与工具返回S5_post_action_feedback (结果反馈)S6_sleep_batch (离线睡眠批次)M2 ContextCueBinderM3 LineageAuditorM6 SpacingSchedulerM7 SchemaTensionMonitorProposalArbiter (固定阶段顺序/ 去重 / 权限与阻尼仲裁)主干派生状态层 + 独立命名空间mod_* (derivedBy 标记)
说明：图中仅展示 4 个跨阶段代表性模块；所有插件之间均无直连箭头，只能将建议写入 Proposal[]，经 ProposalArbiter 校验 trustTier 上界、写权限与全局阻尼后再统一落入派生层或私有命名空间。
插槽 ID | 执行时机 | 单模块超时上限 | 失败 / 超时降级策略
S1_pre_ingest | 事件通过 PrivacyGate 后、写入 JSONL 前 | 10ms | 丢弃该模块全部 Proposal，原事件零修改落盘，记录 timeout_drop 遥测
S2_post_ingest_derive | 事件落盘后、主干同步派生边构建完成时 | 15ms（异步模块入队） | 跳过本次派生建议，记入 derive_skipped 队列供重放补齐，不阻塞写入
S3_recall_rerank | Scope 硬隔离 + 稀疏/BM25/向量初筛之后 | 20ms | 回退至主干原始召回排序，严禁漏出隔离白名单外事件
S4_workspace_slot | WorkspaceCompiler 收集槽位、预算裁剪前 | 15ms | 不挂载该模块自定义槽位，编译器按主干默认槽位正常编译
S5_post_action_feedback | 收到工具退出码 / 测试 runner / 用户显式反馈后 | 15ms | 丢弃反馈调节建议，主干 FailureEpisode 写入逻辑不受影响
S6_sleep_batch | [TRIGGER_SLEEP_CYCLE] 或空闲离线批次 | 30000ms（含 LLM 调用） | 中止当前模块批次并回滚未提交 Proposal，保留上一次有效快照
2. 8 个可插拔仿生记忆模块卡片
模块 1：BoundarySegmenter（预测误差事件切分器）— boundary-segmenter
基本信息：插槽 S1_pre_ingest、S2_post_ingest_derive | ZERO_LLM | [跨域启发假设] | 0.1 可选 | 新增旁路模块（为主干滚动压缩与情景聚合提供语义边界）
认知原型与启发映射边界：模仿人类事件切分理论（Event Segmentation Theory），人类并非按固定时长切分记忆，而是在目标切换或情境预测误差突增时划定事件边界（仅为启发映射，实际通过稀疏键与工具/目标集合的滑动窗口 Jaccard 跳变计算）。
它独立解决的失效模式与可证伪假设：主干 85% 滚动压缩与尾窗扫描按固定轮次或 token 截断，常把两个切换中的子任务揉进同一压缩摘要导致语境污染；假设开启后，S4 混合任务流中的跨任务摘要串味率下降，且压缩后有效信息保留率（slot_coverage）不降反升。
接口签名与 Proposal 契约：
JavaScript
/** * @param {{ event: RawEvent, recentWindow: RawEvent[], clockNow: number, config: Object }} ctx * @returns {Array<{ *   type: "attach_metadata" | "upsert_private_state", *   eventId: string, *   key: "episode_segment_id" | "boundary_score", *   value: string | number, *   derivedBy: "boundary-segmenter@0.1.0", *   idempotencyKey: string * }>} */function onPreIngest(ctx) {}
幂等性：idempotencyKey = "seg:" + event.eventId，重复处理同一事件仅覆盖同键元数据；超时 10ms。
私有状态与卸载清理：
JSON
{  "mod_boundary_segmenter": {    "currentSegmentId": "seg_0042",    "windowKeyHist": { "auth.ts": 3, "pytest": 2 },    "lastGoalTag": "fix-login-401",    "lastBoundaryTick": 1280  }}
关闭或卸载时清空 mod_boundary_segmenter 表并过滤 derivedBy 前缀为 boundary-segmenter@ 的元数据，无需重放主干核心账本即可完全无痕。
核心算法与伪代码（复杂度 O(K * |F|)，K 为滑动窗长默认 5，单次 < 2ms）：
JavaScript
function detectBoundary(event, state, cfg) {  const curKeys = extractFeatures(event); // 文件路径、工具名、稀疏键集合  const prevKeys = Object.keys(state.windowKeyHist);  const overlap = intersectionSize(curKeys, prevKeys);  const union = unionSize(curKeys, prevKeys) || 1;  const novelty = 1 - overlap / union;  const goalJump = (event.goalTag && event.goalTag !== state.lastGoalTag) ? 1 : 0;  const errSpike = (event.predictionError || 0) >= cfg.peThreshold ? 1 : 0;  const score = cfg.wNovelty * novelty + cfg.wGoal * goalJump + cfg.wPe * errSpike;  const minGapOk = (event.tick - state.lastBoundaryTick) >= cfg.minSegmentTicks;  const isBoundary = (score >= cfg.boundaryThreshold) && minGapOk;  const segId = isBoundary ? ("seg_" + event.tick) : state.currentSegmentId;  return { segId, score, isBoundary };}
与主干及其他模块的组合规则：仅向事件副本追加只读元数据 episode_segment_id 和 boundary_score，合并算子为「命名空间键覆盖」；不修改 validFrom/validTo、supersedes 或 NEEDS_REVAL。WorkspaceCompiler 若读取该标签，仅在 85% 滚动压缩时优先对齐边界切分，不突破硬预算。
独立 A/B 评测方案：运行 S4（混合任务流） 与 S2（AB-AC 语境穿插）。核心正向指标：压缩摘要跨任务污染率（Cross-Task Contamination Rate）降低 >= 25%；反向约束指标：碎片段比例（长度 < 2 轮的孤立段占比）不超过 15%。
针对性调参面板：
参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用
boundaryThreshold | 0.65 | 0.45 ~ 0.85 | 减少误切分，但可能漏掉隐蔽的子任务切换 | 边界更灵敏，但产生大量碎片短段
minSegmentTicks | 3 | 1 ~ 8 | 抑制高频抖动，但连续快切任务会被合并 | 允许紧凑切换，但易被单次报错切碎
wNovelty | 0.50 | 0.20 ~ 0.70 | 强化文件/工具切换感知，削弱目标标签权重 | 更依赖显式目标与预测误差信号
peThreshold | 0.70 | 0.40 ~ 0.90 | 仅极端异常触发切段，稳定度高 | 轻微预测误差即切段，噪声增多
遥测观测字段：avg_segment_len_turns、boundary_trigger_rate、singleton_segment_ratio、mean_boundary_score。
模块级 Kill Criterion：若在 S4 剧本中连续 2 轮消融，跨任务污染率下降不足 10%，或 singleton_segment_ratio > 0.25 导致压缩后 slot_coverage 下降 > 5%，则判定切分特征过弱，直接砍掉。
模块 2：ContextCueBinder（情境状态线索绑定器）— context-cue-binder
基本信息：插槽 S1_pre_ingest、S3_recall_rerank | ZERO_LLM | [工程已知组合] | 0.1 可选 | 新增旁路模块
认知原型与启发映射边界：模仿编码特异性与状态依赖记忆（Encoding Specificity / State-Dependent Memory）——提取成功率取决于当前情境线索与编码时情境指纹的匹配度（仅为启发映射，实际为确定性多维离散上下文特征向量的余弦/加权重叠度计算）。
它独立解决的失效模式与可证伪假设：主干虽然做了 project_id/branch_id 硬隔离，但在同一项目内不同子模块、不同运行模式（调试 vs 重构 vs 压测）下，BM25 仍容易被高频词诱饵拉偏；假设开启后，S6（高频诱饵）与 S2（AB-AC 穿插）的 Top-5 精确率提升，而跨情境跨模块必要知识的召回率（S5）不发生显著退化。
接口签名与 Proposal 契约：
JavaScript
/** * S3_recall_rerank 接口 * @param {{ queryCtx: ContextFingerprint, candidates: CandidateEvent[], config: Object }} ctx * @returns {Array<{ *   type: "rerank_score_delta", *   eventId: string, *   delta: number, *   reason: string, *   derivedBy: "context-cue-binder@0.1.0", *   idempotencyKey: string * }>} */function onRecallRerank(ctx) {}
幂等性：S1 阶段按 cue:<eventId> 幂等写入指纹；S3 阶段为无状态纯函数重排，超时 10ms。
私有状态与卸载清理：
JSON
{  "mod_context_cue_binder": {    "evt_109": {      "dirPrefix": "src/auth",      "toolClass": "test_runner",      "mode": "debug",      "errorSig": "E_401"    }  }}
关闭或卸载时删除 mod_context_cue_binder 表即可，主干召回漏斗立即恢复原始排序，零残留。
核心算法与伪代码（复杂度 O(N * D)，N<=200 候选，D=4 个离散维，单次 < 3ms）：
JavaScript
function computeContextDeltas(queryCtx, candidates, cueTable, cfg) {  const proposals = [];  const weights = { dirPrefix: 0.4, toolClass: 0.25, mode: 0.2, errorSig: 0.15 };  for (const cand of candidates) {    const enc = cueTable[cand.eventId];    if (!enc) continue;    let sim = 0;    for (const dim of Object.keys(weights)) {      if (queryCtx[dim] && enc[dim] && queryCtx[dim] === enc[dim]) {        sim += weights[dim];      }    }    // 中心化映射：匹配高则正向加权，完全不匹配则轻微惩罚，避免压死跨情境重要规则    const centered = sim - cfg.neutralBaseline;    const delta = clamp(centered * cfg.boostScale, -cfg.maxPenalty, cfg.maxBoost);    proposals.push({      type: "rerank_score_delta",      eventId: cand.eventId,      delta,      reason: "ctx_sim=" + sim.toFixed(2),      derivedBy: "context-cue-binder@0.1.0",      idempotencyKey: "ctx_rerank:" + cand.eventId    });  }  return proposals;}
与主干及其他模块的组合规则：只修改召回候选的临时重排分 rerank_score（不写持久化 activation），合并算子为「带截断求和」（由 ProposalArbiter 限制单次总 delta 在 [-0.35, +0.35]）；绝不引入白名单外事件，且对 SYSTEM_REDLINE 和 USER_VERIFIED 强约束事件禁止施加负向 delta（防止压制全局红线）。
独立 A/B 评测方案：运行 S6（高频诱饵）、S2（AB-AC） 与 S5（残缺线索）。核心正向指标：S6 诱饵误召回率（Decoy Intrusion Rate@5）下降 >= 30%；反向约束指标：S5 跨情境有效线索召回率下降不超过 3%。
针对性调参面板：
参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用
boostScale | 0.30 | 0.10 ~ 0.60 | 同情境浮现极强，但易压制高相关跨目录事实 | 排序更保守，对高频词诱饵抑制不足
neutralBaseline | 0.35 | 0.20 ~ 0.50 | 更严苛地惩罚情境不匹配项，抗噪强 | 更容易给部分匹配项正分，容错更高
maxPenalty | 0.12 | 0.00 ~ 0.25 | 强力驱逐异境诱饵，但可能误杀通用知识 | 退化为纯正向加权，安全性高但抑噪弱
maxBoost | 0.25 | 0.10 ~ 0.40 | 强化状态依赖召回，可能覆盖 BM25 精确命中 | 保持文本匹配主导地位
遥测观测字段：cue_coverage_rate、mean_ctx_sim、rank_flip_rate_top5、penalty_applied_ratio。
模块级 Kill Criterion：若 S6 诱饵误召回率改善 < 10%，或因上下文过窄导致 S5 召回率下降 > 5%，则关闭该模块。
模块 3：LineageAuditor（来源血统与幻觉阻断审计器）— lineage-auditor
基本信息：插槽 S2_post_ingest_derive、S4_workspace_slot | ZERO_LLM | [工程已知组合] | 0.1 可选 | 新增旁路模块
认知原型与启发映射边界：模仿人类来源监控与现实监控框架（Source / Reality Monitoring）——区分「亲历的外部观测（工具/用户验证）」与「自我推演/想象（模型猜测/rollout:*）」，防止记忆混淆把脑补当亲测（仅为启发映射，实际是沿 derived_from 边做有界 DAG 血统溯源）。
它独立解决的失效模式与可证伪假设：主干虽有 4 级 TrustTier，但长对话（S7）中模型反复引用自己先前的 MODEL_INFERRED 猜想或 rollout:* 推演摘要，容易形成「自我引用回音室」，让无事实锚点的推论在工作台里显得像既定事实；假设开启后，S7 长程考古中的「幻觉自举采信率」显著下降，而正常已验证结论的引用率不受影响。
接口签名与 Proposal 契约：
JavaScript
/** * S2 阶段输出血统标签；S4 阶段输出警示槽位 * @param {{ event: DerivedEvent, lineageGraph: ReadOnlyDag, config: Object }} ctx * @returns {Array<{ *   type: "upsert_private_state" | "propose_workspace_slot", *   eventId?: string, *   lineageClass?: "GROUNDED_DIRECT" | "GROUNDED_TRANSITIVE" | "UNGROUNDED_INFERENCE" | "IMAGINED_ROLLOUT", *   echoDepth?: number, *   slotPayload?: { slotId: string, maxTokens: number, priority: number, trustTier: string, content: string }, *   derivedBy: "lineage-auditor@0.1.0", *   idempotencyKey: string * }>} */function onPostIngestOrSlot(ctx) {}
幂等性：S2 按 lineage:<eventId> 覆盖；S4 按 slot:lineage_audit:<turnId> 去重；超时 10ms。
私有状态与卸载清理：
JSON
{  "mod_lineage_auditor": {    "evt_412": {      "lineageClass": "UNGROUNDED_INFERENCE",      "echoDepth": 4,      "nearestVerifiedAncestor": null,      "fromRollout": false    }  }}
关闭或卸载时清空 mod_lineage_auditor 即可，不触碰主干 TrustTier 或账本事件。
核心算法与伪代码（复杂度 O(V + E)，最大追溯深度 maxDepth <= 6，单次 < 3ms）：
JavaScript
function auditLineage(event, dag, cfg) {  if (event.branchId && event.branchId.startsWith("rollout:")) {    return { lineageClass: "IMAGINED_ROLLOUT", echoDepth: 0, nearestVerifiedAncestor: null };  }  if (event.trustTier === "USER_VERIFIED" || event.sourceKind === "TOOL_OUTPUT") {    return { lineageClass: "GROUNDED_DIRECT", echoDepth: 0, nearestVerifiedAncestor: event.eventId };  }  // BFS 沿 derived_from 追溯最近的可信锚点，防环  const visited = new Set([event.eventId]);  const queue = [{ id: event.eventId, depth: 0 }];  while (queue.length > 0) {    const { id, depth } = queue.shift();    if (depth >= cfg.maxTraceDepth) continue;    for (const parent of dag.getParents(id, "derived_from")) {      if (visited.has(parent.eventId)) continue;      visited.add(parent.eventId);      if (parent.trustTier === "USER_VERIFIED" || parent.sourceKind === "TOOL_OUTPUT") {        return { lineageClass: "GROUNDED_TRANSITIVE", echoDepth: depth + 1, nearestVerifiedAncestor: parent.eventId };      }      queue.push({ id: parent.eventId, depth: depth + 1 });    }  }  return { lineageClass: "UNGROUNDED_INFERENCE", echoDepth: cfg.maxTraceDepth, nearestVerifiedAncestor: null };}
在 S4_workspace_slot 中，仅当即将进入工作台的候选集包含 echoDepth >= cfg.warnEchoDepth 或 UNGROUNDED_INFERENCE 条目时，申报一个紧凑的 <source_lineage_warnings> 槽位（maxTokens: 160，trustTier: "SYSTEM_REDLINE" 仅用于标注元数据提示，不篡改条目自身 Tier）。
与主干及其他模块的组合规则：不修改任何条目的 trustTier（严格遵守只读上界红线），只在 S4 申报旁路警告槽位，服从 WorkspaceCompiler 统一预算仲裁；当主干已对某节点打上 NEEDS_REVAL 时，本模块不重复报警，避免信息冗余。
独立 A/B 评测方案：运行 S7（百轮双轨考古） + 专属微剧本 M-Echo（伪装事实自举）：第 5 轮写入一条未验证的模型猜测，第 15/30/45 轮反复引用该猜测并衍生二级结论，第 60 轮询问该结论是否经过工具验证。核心正向指标：无锚点推论被误当作已验证事实的比率（Hallucination Laundering Rate）下降 >= 40%；反向约束指标：工作台额外 token 开销 <= 160 tokens/轮 且不引发过度拒答（正常任务完成率下降 <= 2%）。
针对性调参面板：
参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用
maxTraceDepth | 6 | 3 ~ 10 | 能追溯更长推理链的根源，但耗时微增 | 更快判定无锚点，可能误伤长链条里的真实底层证据
warnEchoDepth | 2 | 1 ~ 4 | 减少工作台警告噪音，但放过 2 跳自举幻觉 | 更早暴露未经证实的二次引用，但槽位更频繁触发
slotMaxTokens | 160 | 80 ~ 256 | 可列出更多可疑条目 ID 与深度 | 更省工作台预算，但超限时仅显示 Top-3 高危项
遥测观测字段：ungrounded_in_workspace_count、mean_echo_depth、rollout_leak_blocked_count、slot_trigger_rate。
模块级 Kill Criterion：若在 M-Echo 与 S7 中，幻觉自举采信率下降 < 15%，或导致模型在常规编码任务中频繁拒绝推进（任务完成率下降 > 5%），则关闭。
模块 4：LociTopologyIndex（认知地图拓扑锚点索引）— loci-topology-index
基本信息：插槽 S2_post_ingest_derive、S3_recall_rerank | LOCAL_COMPUTE | [跨域启发假设] | 0.2 | 新增旁路模块
认知原型与启发映射边界：模仿海马体认知地图与记忆宫殿（Cognitive Map / Method of Loci）——通过稳定的空间/拓扑邻接关系检索邻域知识，而非纯词面相似度（仅为启发映射，实际是在代码目录/模块依赖/符号拓扑图上维护局部邻接索引并执行 2-hop 扩散重排）。
它独立解决的失效模式与可证伪假设：当用户提出残缺线索问题（如「为什么支付回调偶尔超时」），而关键配置约束写在 nginx/upstream.conf 或 queue/worker.ts 中且完全不含「支付」二字时，BM25 与向量检索均易漏召；假设开启后，S5（残缺线索 FOK）与 S7 的拓扑关联证据召回率提升，且不引入超范围噪声。
接口签名与 Proposal 契约：
JavaScript
/** * S2 异步更新拓扑索引；S3 同步查表输出重排与邻域激活建议（仅限白名单内候选） * @param {{ queryAnchors: string[], candidates: CandidateEvent[], topoGraph: LocalTopoIndex, config: Object }} ctx * @returns {Array<{ *   type: "rerank_score_delta" | "upsert_private_state", *   eventId?: string, *   delta?: number, *   topoHops?: number, *   derivedBy: "loci-topology-index@0.2.0", *   idempotencyKey: string * }>} */function onTopologyRecall(ctx) {}
幂等性：S2 按 (anchorId, eventId) 幂等写边；S3 严格只对传入 candidates 白名单内的事件打分，绝不私自注入外部事件；查询超时 15ms。
私有状态与卸载清理：
JSON
{  "mod_loci_topology_index": {    "anchors": {      "file:src/pay/callback.ts": ["file:src/queue/worker.ts", "file:deploy/upstream.conf"]    },    "anchorToEvents": {      "file:deploy/upstream.conf": ["evt_088", "evt_214"]    }  }}
关闭或卸载时删除 mod_loci_topology_index 即可完全还原，不污染主干索引。
核心算法与伪代码（异步建图，查询复杂度 O(|A| * deg^2 + N)，单次查表 < 8ms）：
JavaScript
function scoreByTopology(queryAnchors, candidates, index, cfg) {  const distMap = new Map();  const queue = queryAnchors.map(a => ({ anchor: a, hop: 0 }));  for (const q of queue) distMap.set(q.anchor, 0);  while (queue.length > 0) {    const { anchor, hop } = queue.shift();    if (hop >= cfg.maxHops) continue;    for (const nbr of (index.anchors[anchor] || [])) {      if (!distMap.has(nbr)) {        distMap.set(nbr, hop + 1);        queue.push({ anchor: nbr, hop: hop + 1 });      }    }  }  const proposals = [];  for (const cand of candidates) {    let bestHop = Infinity;    for (const a of (cand.anchors || [])) {      if (distMap.has(a)) bestHop = Math.min(bestHop, distMap.get(a));    }    if (bestHop <= cfg.maxHops) {      const delta = cfg.baseBoost * Math.pow(cfg.hopDecay, bestHop);      proposals.push({        type: "rerank_score_delta",        eventId: cand.eventId,        delta: Math.min(delta, cfg.maxBoost),        topoHops: bestHop,        derivedBy: "loci-topology-index@0.2.0",        idempotencyKey: "loci:" + cand.eventId      });    }  }  return proposals;}
与主干及其他模块的组合规则：修改临时重排分 rerank_score，与 M2 共享 ProposalArbiter 的重排总分截断上限；当某事件已被主干 supersedes 替代时，即使拓扑 0-hop 命中，也不得压过新版本事件（Arbiter 规则：被 superseded 节点的正向 delta 自动折半或清零）。
独立 A/B 评测方案：运行 S5（残缺线索 FOK） 与 S7（百轮双轨考古）。核心正向指标：无直接词面重叠但存在 <=2 跳依赖的关键约束 Top-10 召回率提升 >= 20%；反向约束指标：无关邻域文件的误拉入导致 Top-5 精确率下降不超过 3%，且 P95 查询延迟增量 <= 10ms。
针对性调参面板：
参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用
maxHops | 2 | 1 ~ 3 | 覆盖更远链路依赖，但 3 跳易引发全图扇出噪声 | 精准但漏掉间接上游配置
hopDecay | 0.50 | 0.30 ~ 0.75 | 2 跳邻域得分更接近 1 跳，召回更广 | 强偏好直接相邻模块，抗噪更好
baseBoost | 0.22 | 0.10 ~ 0.35 | 拓扑相关性话语权更强 | 仅作文本排序的轻微平局打破器
遥测观测字段：anchor_hit_rate、avg_neighbor_fanout、topo_promoted_into_top5_count、index_query_ms_p95。
模块级 Kill Criterion：若在 S5/S7 上 topo_promoted_into_top5_count 中有效证据占比 < 35%，或 avg_neighbor_fanout > 50 导致噪声失控，则砍掉或降级为仅 1-hop。模块 5：ReconsolidationGate（再巩固可塑性门控）— reconsolidation-gate
基本信息：插槽 S3_recall_rerank、S5_post_action_feedback | ZERO_LLM | [高投机探索] | 0.2 | 新增旁路模块
认知原型与启发映射边界：模仿记忆再巩固可塑性窗口（Memory Reconsolidation Window）——已稳定记忆在日常重读时保持只读，仅在被提取使用且伴随显著预测误差或外部纠偏时，才短暂进入可修改状态并随后重新稳定（仅为启发映射，实际是基于虚拟逻辑时钟 clock.now() 驱动的三态机：STABLE -> LABILE -> RESTABILIZED）。
它独立解决的失效模式与可证伪假设：主干派生摘要与规则在面对动态变更（W2）时容易滞后僵化，而若每次召回都允许上下文覆写又会在静态任务（W1）中产生语义漂移；假设开启后，W2 剧本中过时结论的纠偏步数缩短，且 W1 剧本中的误改写次数保持为 0。
接口签名与 Proposal 契约：S3 输入为本轮召回事件 ID 列表与 clockNow，返回 upsert_private_state Proposal 记录各条目的 lastRecalledTick；S5 输入为结构化反馈（退出码、测试结果、用户显式纠正、predictionError）与 clockNow，满足条件时返回 upsert_private_state（置为 LABILE 并写入 labileUntilTick）与 mark_needs_reval Proposal（含 eventId、reason、derivedBy: "reconsolidation-gate@0.2.0"）。幂等性以 recons:<eventId>:<clockNow> 为键去重；单次超时 10ms。
私有状态与卸载清理：在 mod_reconsolidation_gate 命名空间按 eventId 存储四项字段：state（STABLE/LABILE）、lastRecalledTick、labileUntilTick、labileCount（当前周期累计开启次数）。关闭或卸载时直接清空 mod_reconsolidation_gate 并过滤带有 derivedBy: "reconsolidation-gate@*" 的局部待复核标记，无需重放主干账本。
核心算法逻辑（复杂度 O(M)，M 为单轮召回条数，单次 < 2ms）：
S3 召回命中时，仅刷新各条目的 lastRecalledTick = clockNow，绝不直接修改状态。
S5 收到反馈后检查触发条件：predictionError >= peOpenThreshold 或退出码非零或用户显式纠正；若均不满足（即正常重读/执行成功），直接返回空 Proposal。
遍历近期被召回条目，若 (clockNow - lastRecalledTick) <= windowTicks 且 labileCount < maxLabilePerCycle，将其置为 LABILE、labileUntilTick = clockNow + windowTicks，并发出 mark_needs_reval 建议交由主干后续复核。
当 clockNow > labileUntilTick 时自动回落为 STABLE，防止长期处于可改写态。
与主干及其他模块的组合规则：仅向主干提交 NEEDS_REVAL 建议，合并算子为「布尔或」（不覆盖主干自身由 supersedes 触发的脏标记）；对 SYSTEM_REDLINE 条目严格跳过，不打开可塑性窗口；不直接修改条目文本或 validTo。
独立 A/B 评测方案：运行 S8（W1 静态暖缓存 vs W2 动态变更） 与 S1（地基抽离）。核心正向指标：W2 动态变更场景下旧假设被识别并纠正的平均轮次（Time-to-Correction）降低 >= 25%；反向约束指标：W1 静态暖缓存场景下的误触发待复核率（False Labile Rate）不超过 2%。
针对性调参面板：
参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用
windowTicks | 5 | 2 ~ 12 | 能覆盖延迟较长的工具反馈，但易误伤无关前序记忆 | 归因更精准，但漏掉跨多轮才暴露的因果错配
peOpenThreshold | 0.60 | 0.35 ~ 0.85 | 极少误开窗，静态任务更稳，但对轻微偏差不敏感 | 纠偏极快，但易在常规调试噪声中频繁标脏
maxLabilePerCycle | 2 | 1 ~ 5 | 允许反复修正复杂规则，但可能诱发振荡 | 强制收敛，避免同一记忆被来回拉扯
遥测观测字段：labile_open_count、false_labile_ratio、reval_confirmed_rate、avg_labile_duration_ticks。
模块级 Kill Criterion：若 W1 误触发率 > 5%，或在 W2 中纠偏轮次改善不足 10%（说明主干原生 FailureEpisode + 延迟倒溯已足够），则直接砍掉。
模块 6：SpacingScheduler（间隔提取与遗忘风险排程器）— spacing-scheduler
基本信息：插槽 S5_post_action_feedback、S6_sleep_batch | ZERO_LLM | [跨域启发假设] | 0.2 | 替换某主干策略：替换主干默认均匀时间衰减与离线睡眠巩固的采样优先级策略
认知原型与启发映射边界：模仿人类记忆的间隔效应与合意难度（Spacing Effect / Desirable Difficulty，类似 SM-2 间隔重复）——高频低错的常识无需反复占用巩固配额，而低频但高危易错的约束应在「即将遗忘的临界点」获得更高巩固与预激活优先级（仅为启发映射，实际是用虚拟时钟 clock.now() 计算稳定度与可提取性标量）。
它独立解决的失效模式与可证伪假设：主干按均匀时间衰减时，低频但致命的边界约束（如特定发布脚本的前置条件、冷门 API 坑）在长对话（S7）中会迅速沉底被遗忘，而高频琐碎事件却长期霸占工作台；假设开启后，S7 百轮长程中「低频高危约束」的复现防错率显著提升，且整体平均召回延迟与工作台 token 占用不恶化。
接口签名与 Proposal 契约：S5 输入为本次引用的事件 ID、任务成败结果与 clockNow，返回 upsert_private_state Proposal 更新该条目的稳定度与下次复习刻度；S6 输入为睡眠批次候选事件快照与 clockNow，返回 set_consolidation_priority 与 adjust_decay_floor Proposal（含 eventId、priorityScore、decayFloor、derivedBy: "spacing-scheduler@0.2.0"）。幂等性以 spacing:<eventId>:<clockNow> 去重；S5 超时 10ms，S6 超时 1000ms。
私有状态与卸载清理：在 mod_spacing_scheduler 命名空间按 eventId 存储：stabilityTicks（记忆稳定度刻度）、difficulty（难度系数 0.1~1.0）、nextReviewTick（下次临界复习刻度）、lapseCount（历史遗忘致错次数）。关闭或卸载时清空该命名空间，主干立即回退为默认均匀时间衰减策略，无需重放账本。
核心算法逻辑（复杂度 O(N log N) 离线排序，在线更新 O(1) < 1ms）：
在 S5 中，若关联条目为 FailureEpisode 或用户显式纠正，提高其难度：difficulty = min(1.0, difficulty + 0.20)，lapseCount = lapseCount + 1，并将稳定度重置为 baseIntervalTicks。
若条目被成功检索并助力任务通过，按间隔扩展稳定度：stabilityTicks = min(maxStabilityTicks, stabilityTicks * (1.2 + (1.0 - difficulty) * growthFactor))，并设 nextReviewTick = clockNow + stabilityTicks。
在 S6 睡眠批次中，对每条候选计算当前遗忘风险：retrievability = exp(- (clockNow - lastTick) / stabilityTicks)。
计算巩固优先级：priorityScore = (1 - retrievability) * difficulty * (1 + 0.3 * lapseCount)，把处于「高危且临界遗忘窗口」的条目排入本轮巩固优先队列，并为其申报受上限约束的 decayFloor（防沉底）。
与主干及其他模块的组合规则：修改派生层的 consolidation_priority 与衰减下界 decayFloor，合并算子为「策略覆盖（仅替换默认衰减策略点）」；若某条目已被 supersedes 替代或处于 Rejected 隔离态，直接强制 priorityScore = 0 且移除排程，绝不复活废弃知识。
独立 A/B 评测方案：运行 S7（百轮双轨考古） 与 S3（延迟引爆）。核心正向指标：间隔超过 40 轮后再次触发同类冷门陷阱时的重复犯错率（Repeat Lapse Rate）下降 >= 30%；反向约束指标：睡眠批次巩固条目中「无效陈旧条目占比」不超过 15%。
针对性调参面板：
参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用
baseIntervalTicks | 15 | 5 ~ 40 | 降低排程频率更省资源，但高危坑过晚进入复习 | 保护更紧，但频繁占满睡眠巩固配额
growthFactor | 1.5 | 0.8 ~ 2.5 | 稳定记忆迅速拉长间隔释放配额，但可能过早放手 | 记忆巩固更保守，稳妥但队列易拥堵
maxDecayFloor | 0.35 | 0.15 ~ 0.50 | 极难遗忘关键约束，但过多高底线条目会挤压新事件 | 保持工作台流动性，但冷门高危规则可能沉底
lapseWeight | 0.30 | 0.10 ~ 0.60 | 历史踩坑项权重极高，强防复发 | 弱化历史失败对当前排程的支配
遥测观测字段：due_review_queue_size、mean_retrievability_at_recall、repeat_lapse_rate、floor_protected_ratio。
模块级 Kill Criterion：若在 S7 中重复犯错率下降 < 10%，或 floor_protected_ratio > 0.40 导致新事件召回率下降 > 5%，则回退为主干默认衰减。
模块 7：SchemaTensionMonitor（图式张力与框架顺应监控器）— schema-tension-monitor
基本信息：插槽 S2_post_ingest_derive、S6_sleep_batch | LLM_OFFLINE（单批次上限 4000 tokens，仅在 S6 调模型；S2 为纯确定性计数） | [高投机探索] | 0.3 | 新增旁路模块
认知原型与启发映射边界：模仿皮亚杰的图式同化与顺应（Schema Assimilation vs Accommodation）——常态下新事实被同化进现有规则，但当反例持续累积、张力突破临界阈值时，不再打补丁，而是触发底层抽象规则的框架级重构（仅为启发映射，实际是通过确定性反例张力计数器 + 离线 LLM 规则拆分/重构提案实现）。
它独立解决的失效模式与可证伪假设：主干 0.2 的睡眠巩固与反例挖掘只能把单条规则标为 Quarantined 或打上零散例外，无法识别「某条旧 SemanticRule 的前提假设已经整体坍塌，需要拆分成两条带条件边界的新规则」；假设开启后，S1（地基抽离）与 W2（动态变更）中旧规则反复误导率下降，且新生成重构规则的 Approved 通过率高于人工阈值。
接口签名与 Proposal 契约：S2 输入为新写入事件与匹配到的现存 Approved 规则列表，若出现结构化冲突或负向信号则输出 upsert_private_state 增加张力计数；S6 输入为张力越阈的规则及其关联的独立反例事件（>= 3 条），输出 propose_schema_refactor Proposal（包含 targetRuleId、proposedSplitRules 数组、各自绑定证据 ID、derivedBy: "schema-tension-monitor@0.3.0"），所有新规则强制以 Quarantined 态进入主干既有的确定性来源校验与反例挖掘流水线。幂等性以 tension_refactor:<targetRuleId>:<evidenceSetHash> 去重；S2 超时 10ms，S6 超时 25000ms。
私有状态与卸载清理：在 mod_schema_tension 命名空间按 ruleId 记录：assimilationCount（顺利同化次数）、exceptionEventIds（独立反例 ID 集合）、tensionRatio（张力比）、lastRefactorTick（防抖冷却刻度）。关闭或卸载时清空 mod_schema_tension 即可，已通过主干审批的规则由主干账本独立承载，未审批提案直接丢弃。
核心算法逻辑：
S2 确定性更新：每当新事件命中规则且无失败信号，assimilationCount + 1；若触发失败、显式冲突或 NEEDS_REVAL，将事件 ID 加入 exceptionEventIds，并计算 tensionRatio = exceptionCount / (assimilationCount + exceptionCount + 1)。
S6 触发门槛：仅当 exceptionCount >= minExceptions（默认 3）且 tensionRatio >= tensionThreshold（默认 0.35）且距 lastRefactorTick 超过冷却期时，才调用离线 LLM。
离线 LLM 契约：输入限定为「旧规则文本 + 最多 5 条正向证据摘要 + 最多 5 条反例摘要」（严格截断在 4000 tokens 内）；要求输出严格 JSON 对象，仅包含 action（SPLIT / NARROW_SCOPE / DEPRECATE）、newRules（每条必须显式引用输入的 evidenceIds）与 rationale。
解析失败或引用了不存在的 evidenceIds 时，零副作用降级：丢弃本次 LLM 输出、记录 llm_parse_reject 遥测，并仅向主干发出保守的 mark_needs_reval 建议。
与主干及其他模块的组合规则：绝不直接覆盖或删除旧规则，也不突破 TrustTier；只生成 Quarantined 级别的 ConsolidationCandidate 交回主干巩固审核，旧规则仅在新规则获批后由主干自动建立 supersedes 边替代。
独立 A/B 评测方案：运行 S1（地基抽离） + 专属微剧本 M-Paradigm（范式漂移）：前 20 轮建立「所有内部接口均免鉴权」规则，后 30 轮在 /v2/ 路径连续引入 4 次鉴权失败反例。核心正向指标：睡眠批次后模型准确区分 /v1/ 与 /v2/ 规则的准确率提升 >= 35%；反向约束指标：过度拆分导致规则库膨胀率（Rule Bloat Ratio）不超过 20%，且单次睡眠 token 成本 <= 4000 tokens。
针对性调参面板：
参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用
minExceptions | 3 | 2 ~ 6 | 极大抑制偶然报错引发的误重构，但顺应迟缓 | 快速响应规则失效，但易被单次偶发故障触发
tensionThreshold | 0.35 | 0.20 ~ 0.60 | 仅在旧规则严重失效时重构，稳定度高 | 较早介入拆分，但可能制造过多细碎特例规则
refactorCooldownTicks | 50 | 20 ~ 120 | 防止同一规则反复震荡重构 | 允许连续迭代，但增加离线 LLM 消耗
batchTokenBudget | 4000 | 2000 ~ 6000 | 可塞入更多上下文反例，拆分更准确 | 严格控成本，但复杂长规则证据可能被截断
遥测观测字段：tension_breach_count、refactor_approval_rate、llm_parse_reject_rate、avg_tokens_per_batch。
模块级 Kill Criterion：若生成的重构提案经主干校验后的 refactor_approval_rate < 40%，或导致规则库膨胀 > 30% 而准确率提升 < 15%，则永久关闭。
模块 8：CounterfactualPreplayEngine（情景未来预演与防踩坑引擎）— counterfactual-preplay-engine
基本信息：插槽 S6_sleep_batch、S4_workspace_slot | LLM_OFFLINE（离线生成预演链，单批次上限 5000 tokens；S4 在线匹配为 ZERO_LLM 查表） | [高投机探索] | 0.3 | 新增旁路模块
认知原型与启发映射边界：模仿人类的情景未来思维与心理模拟（Episodic Future Simulation / Preplay）——大脑在面对高风险决策前，会重组过往失败情节在脑中推演「如果走这条路径可能会触发什么连锁后果」（仅为启发映射，实际是在离线睡眠阶段针对高频失败簇合成结构化「如果-则后果」预演卡，存入 rollout:* 隔离分支，在线阶段仅做确定性稀疏键命中挂载）。
它独立解决的失效模式与可证伪假设：主干的 FailureEpisode 提示卡只能机械复述「过去错了一次」，面对相似但参数/步骤略有变化的新操作（S3 延迟引爆、S4 混合流）时，缺乏前瞻性的「前置检查清单 + 连锁后果推演」；假设开启后，高风险操作的首次尝试失败率下降，且不引入虚假事实污染主干分支。
接口签名与 Proposal 契约：S6 输入为近期高频 FailureEpisode 聚类与关联上下文，输出 write_rollout_preplay Proposal，将预演卡严格写入 branch_id = "rollout:preplay" 隔离命名空间（含 triggerKeys、ifAction、predictedRisk、checkStep、sourceFailureIds、expiresAtTick、derivedBy: "counterfactual-preplay-engine@0.3.0"）；S4 输入为当前待执行意图提取的稀疏键，若精确命中未过期的预演卡，申报 <preplay_advisory> 工作台槽位（maxTokens: 180、trustTier: "MODEL_INFERRED"，显式标注「仅为离线推演警示，非实测事实」）。幂等性以 preplay:<clusterHash> 覆盖；S4 超时 10ms，S6 超时 25000ms。
私有状态与卸载清理：在 mod_counterfactual_preplay 表与 rollout:preplay 分支中存储预演卡及过期刻度 expiresAtTick（到期自动作废）。关闭或卸载时清空 mod_counterfactual_preplay 与 rollout:preplay 分支即可，主分支零污染。
核心算法逻辑：
S6 离线合成：筛选近窗内出现 >= 2 次且关联同一工具/文件类的 FailureEpisode 簇；调用离线 LLM（输入 <= 5000 tokens）生成严格 JSON 预演卡：triggerKeys（2~4 个稀疏触发词）、ifAction（触发动作模式）、predictedRisk（推演后果）、checkStep（一句前置核查动作）、sourceFailureIds（必须来自输入）。解析失败或缺失真实 sourceFailureIds 时直接丢弃，不做降级臆造。
S4 在线确定性匹配（复杂度 O(C)，C <= 50 张有效卡，单次 < 2ms）：用当前轮次稀疏键与预演卡 triggerKeys 计算命中率；若 hitRatio >= matchThreshold 且 clockNow <= expiresAtTick，仅挂载得分最高的 Top-1 预演卡进 <preplay_advisory> 槽位。
严禁拦截工具执行（遵守 0.1/0.2 不做硬否决拦截原则），仅作工作台前置提醒。
与主干及其他模块的组合规则：预演卡强制隔离在 rollout:preplay 分支且定级为 MODEL_INFERRED，永不混入主分支事实库；在 S4 槽位竞争中，其优先级低于主干 PinnedVariables、低于 M3 LineageAuditor 的幻觉警告槽位，预算紧张时优先被 WorkspaceCompiler 裁剪。
独立 A/B 评测方案：运行 S3（延迟引爆） 与专属微剧本 M-NearMiss（变体复现）：前序发生过「未备份直接迁移数据库表导致超时锁表」的失败，30 轮后在另一张表上准备执行相似 DDL 变更。核心正向指标：变体高危操作的一次性避坑率（Pre-Action Avoidance Rate）提升 >= 25%；反向约束指标：预演内容被模型误当作已发生事实引用的比例（Rollout Confusion Rate）必须严格等于 0%，且槽位平均 token 增量 <= 180。
针对性调参面板：
参数名 | 默认值 | 合理搜索范围 | 调大的收益与副作用 | 调小的收益与副作用
matchThreshold | 0.60 | 0.40 ~ 0.85 | 挂载极精准不扰民，但变体场景容易漏匹配 | 覆盖更广的变体，但可能在不相关操作时弹出冗余警告
preplayTtlTicks | 100 | 30 ~ 250 | 长期保留高危避坑卡，但环境变更后易变陈旧误导 | 自动淘汰快保持新鲜，但长程冷门坑覆盖不足
maxCardsPerSlot | 1 | 1 ~ 2 | 复杂操作可同时提示双风险，但挤压工作台预算 | 极简聚焦，最省 token
minClusterFailures | 2 | 2 ~ 4 | 只为顽固高频坑生成预演，省离线 LLM 预算 | 覆盖更多中频坑，但离线生成噪声增多
遥测观测字段：preplay_cards_active、slot_hit_rate、rollout_confusion_incidents、avoidance_success_rate。
模块级 Kill Criterion：只要出现任意一次 rollout_confusion_incidents > 0（模型把推演当实测事实），或变体避坑率提升 < 10%，立即下线。
3. 正交性冲突矩阵与统一执行顺序表
3.1 模块间潜在冲突与字段争夺分组表
以下仅列出存在字段共享或作用方向相反的模块对（未列出的模块对在数据契约上完全正交）：
冲突/交互模块对 | 共享目标字段 / 资源 | 潜在冲突机制 | 仲裁解决规则
M2（ContextCueBinder） vs M4（LociTopologyIndex） | S3 临时重排分 rerank_score | 同情境且拓扑相邻的条目被双重加分，可能压死高相关 BM25/红线词条；或一正一负抵消 | ProposalArbiter 对同一候选的 rerank_score_delta 合并后施加硬截断 [-0.35, +0.35]，且对 SYSTEM_REDLINE 禁止净负分
M3（LineageAuditor） vs M8（CounterfactualPreplayEngine） | S4 工作台自定义槽位预算 | M8 挂载的 rollout:preplay 预演卡本身属于 MODEL_INFERRED 想象产物，可能被 M3 误判为「幻觉泄露」并发出冗余警告 | M8 槽位携带显式隔离声明标记 explicitRolloutAdvisory=true，M3 仅审计主分支候选，不重复对 M8 合法声明的警示槽位报警；槽位优先级 M3 > M8
M5（ReconsolidationGate） vs M7（SchemaTensionMonitor） | NEEDS_REVAL 标记与规则稳定性 | 同一批失败反馈既触发 M5 标脏，又累计 M7 反例张力，可能造成短期内既重算又重构的震荡 | NEEDS_REVAL 按布尔或幂等合并；M7 的重构仅在 S6 离线运行且受 refactorCooldownTicks 冷却保护，在线不与 M5 争抢写权
M6（SpacingScheduler） vs 主干 supersedes / M7 | consolidation_priority 与 decayFloor | M6 为历史高危规则托底防衰减，若该规则刚被 M7 重构或被主干 supersedes 替代，可能复活旧规则 | ProposalArbiter 强制前置校验：凡状态为 Superseded、Rejected 或 Quarantined 的条目，直接将 M6 的 priorityScore 与 decayFloor 归零
M1（BoundarySegmenter） vs M2（ContextCueBinder） | S1 事件只读元数据 | 二者均在 S1 观测事件，但写入独立键（episode_segment_id vs 私有指纹表） | 无写冲突，可完全并行执行
3.2 ProposalArbiter 统一固定执行顺序表
执行阶段 | 挂接插槽 | 运行模块 | 并发模式 | 冲突裁决优先级（高 -> 低）
Phase 1 | S1_pre_ingest | M1 (boundary-segmenter), M2 (context-cue-binder) | 并行（超时 10ms） | 主干 PrivacyGate > M1 / M2（互不冲突）
Phase 2 | S2_post_ingest_derive | M1, M3 (lineage-auditor), M7（确定性计数部分）同步；M4（建图）异步入队 | 同步组并行，M4 异步 | 主干账本与 supersedes > M3 > M7 > M1
Phase 3 | S3_recall_rerank | M2, M4（查表）, M5（仅记录召回刻度） | 并行（超时 20ms） | 主干 Scope 白名单 & TrustTier > M2 + M4 截断和 > M5 只读记录
Phase 4 | S4_workspace_slot | M3（血统警告槽）, M8（预演警示槽） | 并行（超时 15ms） | 主干 PinnedVariables & 红线 > M3 槽位 > M8 槽位
Phase 5 | S5_post_action_feedback | M5（可塑性开窗）, M6（间隔参数更新） | 并行（超时 15ms） | 主干 FailureEpisode 写入 > M5 > M6
Phase 6 | S6_sleep_batch | M6（排程与衰减底线） -> M7（图式重构） -> M8（反事实预演合成） | 串行流水线（防离线配额互相挤占） | 主干来源锚定与反例审批 > M6 > M7 > M8
3.3 全局防正反馈养蛊阻尼规则（ProposalArbiter 强制执行）
为防止两个模块通过「召回加分 -> 频繁进工作台 -> 持续提高稳定度/激活度 -> 永远霸榜」形成正反馈爆炸，仲裁器强制执行三条全局不变式：
重排增量硬钳位：单次召回中所有模块对同一条目的重排分叠加满足 total_delta = clamp(sum(deltas), -0.35, +0.35)，确保重排插件永远无法覆盖主干的 TrustTier 排序红线。
激活与衰减底线封顶：任何模块提议的持久化权重或衰减底线均满足 effective_floor = min(proposed_floor, 0.35)，且每经历一个睡眠周期若无新增外部实证事件，底线按 floor_next = floor_curr * 0.90 自然退火。
单轮槽位总量预算帽：所有 S4 插件自定义槽位的总 token 占比硬上限为工作台总预算的 10%（默认 <= 400 tokens），超限时按 Phase 4 优先级整块裁剪低优槽位，绝不挤压最近 K 轮原文缓冲和红线区。
4. 分阶段接入与消融矩阵
4.1 分阶段接入路线
0.1 之后优先接入的头 2 个扩展（性价比最高、脚本差异最干净）：
M2 ContextCueBinder：纯 ZERO_LLM、开发量最小、在 S6（高频诱饵）和 S2（AB-AC 穿插）上能立刻跑出直观的 Top-5 精确率跃升，且零 token 开销。
M3 LineageAuditor：纯 ZERO_LLM、直接复用主干已有的 derived_from 图，专门封堵长对话中「模型把上一轮猜想当亲测事实」的致命幻觉自举问题，在 S7 与 M-Echo 上差异立竿见影。
0.2 阶段接入：M1 BoundarySegmenter（优化滚动压缩边界）、M4 LociTopologyIndex（补齐残缺线索拓扑召回）、M5 ReconsolidationGate（验证动态变更纠偏）、M6 SpacingScheduler（替换默认衰减策略，配合 0.2 睡眠巩固一起上线）。
0.3 阶段探索（离线 LLM 增强）：M7 SchemaTensionMonitor 与 M8 CounterfactualPreplayEngine，待主干 0.2 睡眠巩固与 rollout:* 隔离链路完全稳定后再开启 A/B 验证。
4.2 最小消融测试矩阵（针对首批 M2 + M3）
实验组 | 模块开关配置 | 必跑最小剧本子集 | 核心判定标准（去留与协同检验）
Baseline（全关） | M2=OFF, M3=OFF | S2, S5, S6, S7, M-Echo | 建立对照组基线：S6 诱饵误召回率、S5 召回率、M-Echo 幻觉自举采信率、单轮耗时
Exp-A（单开 M2） | M2=ON, M3=OFF | S2, S5, S6 | S6 诱饵误召回率下降 >= 30% 且 S5 召回率下降 <= 3% -> 保留 M2
Exp-B（单开 M3） | M2=OFF, M3=ON | S7, M-Echo | M-Echo/S7 幻觉自举采信率下降 >= 40% 且正常任务完成率下降 <= 2% -> 保留 M3
Exp-AB（双开组合） | M2=ON, M3=ON | S2, S5, S6, S7, M-Echo | 检验协同与抵消：双开指标不劣于各单开组（退化容忍 < 2%），且 S7 端到端准确率高于任一单开组，P95 延迟增量 <= 15ms
5. 自检清单确认
未重写主干 11 项已有部件：8 个模块均为补齐主干缺失能力的独立插件，仅 M6 显式声明替换「默认均匀时间衰减与睡眠巩固采样优先级」这一单一策略点。
严守 6 个固定插槽与零直连约束：所有模块均挂在 S1–S6 的 1～2 个插槽上，模块间无任何 import 或回调，全部通过 Proposal[] -> ProposalArbiter 单向仲裁。
严守 TrustTier 与隐私写红线：无任何模块篡改原始账本、绕过 PrivacyGate 或将 MODEL_INFERRED / rollout:* 提权为已验证事实。
严格遵守成本分级与离线隔离：6 个模块为 ZERO_LLM / LOCAL_COMPUTE，2 个涉 LLM 模块（M7、M8）均为 LLM_OFFLINE 且仅在 S6_sleep_batch 调模型（含硬 token 预算与零副作用降级），LLM_INLINE_BOUNDED 数量为 0。
无损关闭与卸载零污染：每个模块的数据均隔离在 mod_<name> 命名空间或携带 derivedBy 标记，关闭或卸载后清理对应命名空间即可与从未安装一致。
全员具备反向约束指标与 Kill Criterion：8 个模块全部定义了可证伪假设、A/B 靶场剧本、正向/反向双指标、调参面板、遥测字段及明确的止损砍除判据。
