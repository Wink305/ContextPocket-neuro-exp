# 多 Agent / 子 Agent / 多会话事件预留（0.1.x）

文档状态：2026-12-31 采纳；M0.1.6-4 已落地 schema 预留与确定性默认值（`src/schema/event.js`、`src/store/event-log.js`、`src/runtime.js`）。本轮仅预留字段、校验与持久化，未实现权限过滤、任务租约或团队视图运行时。
依据：`PLAN.md` 第 6/10 节；外部评审原文 `references/2026-12-31-gemini-redteam-review.md` 第四节。

## 1. 核心判断

- 本地/团队多 Agent 协作不需要一开始就实现通用 CRDT 合并自然语言。自然语言冲突是语义真值仲裁，不是字符级合并。
- 采用 **Append-Only Causal Log + HLC（混合逻辑时钟）+ 视角隔离物化视图 + 显式 Promote/Merge 审批流**。
- 冲突写入永不覆盖原件；保留 `conflict_group` 双活跃分支，由角色权限或人工/主 Agent 裁决发出新的 `SUPERSEDES` 事件收敛。

## 2. 0.1.x 预留字段（memory-event/v1.1 向下兼容草案）

以下字段为可选扩展头，未填时使用确定性默认值；M0.1.6-4 已落地到 `src/schema/event.js` 的 `DRAFT_FIELDS` / `normalizeEventDraft`、`src/store/event-log.js` 的追加因果链接与 `src/runtime.js` 的 `pushTurn` 透传。旧账本行不含这些字段时仍可读取与校验，字节不被改写，事件 ID 与派生重放哈希保持兼容；新写入事件持久化默认值（`causalParents` 为 `[prevSeqId]`，无前驱时为 `[]`）。

| 字段 | 类型与含义 | 默认值（单 Agent 兼容） | 解决的问题 |
|---|---|---|---|
| `actorId` / `actorRole` | 写入主体 ID 与角色：`user` / `lead_agent` / `sub_agent` / `reviewer` / `system` | `default_agent` / `lead_agent` | 防止子 Agent 覆盖主 Agent 或用户决策 |
| `sessionId` / `parentSessionId` | 会话 ID 与派生父会话 | `s_0` / `null` | 多会话连续性与子任务溯源 |
| `visibility` | `private_agent` / `task_lease` / `team_shared` | `team_shared` | 隔离私有草稿与团队共享记忆 |
| `leaseId` | 任务租约 ID（绑定分支/文件前缀/过期逻辑时间） | `null` | 并行 Agent Team 防撞车与过期回收 |
| `causalParents` | 显式因果前驱事件 ID 数组 | `[prevSeqId]` | 并发写的确定性因果偏序与冲突检测 |
| `consentDomain` | 同意域：`local_only` / `repo_team` / `redacted_export` | `local_only` | 防止敏感上下文泄漏到团队共享记忆 |

配套双时间语义字段（来源：评审第六节 Bi-temporal MUST）：`validFrom` / `validTo` / `eventTime` / `ingestTime`。M0.1.6-4 中 `eventTime` 默认取 `occurred_sim_time ?? recorded_sim_time`，`ingestTime` 默认取 `recorded_sim_time`（均为 ISO 8601 校验）；`validFrom` / `validTo` 保持原有语义（账本事件 `validTo` 必须为 `null`），保持现有测试与哈希向下兼容。

## 3. 四层记忆边界（0.2/0.3 实现）

- 私有 L0（Agent Private）：当前子 Agent 草稿、失败尝试、临时搜索结果，默认不进团队视图。
- 任务共享 L1（Lease-Scoped）：主 Agent 与派生 Agent 共享同一 `leaseId` 下的任务证据与交接包。
- 团队规范 L3（Team Canonical）：只有 `actorRole == user` 或经 `lead_agent` 审核通过的 `Promote` 事件（且 `SourceTag` 保留原始出处）才能进入。
- 全局账本仍是唯一事实来源；团队视图是派生层物化，不复制账本。

## 4. 集体幻觉防火墙

铁律：Agent B 复述 Agent A 的派生结论，不得增加该结论的独立证据计数（Independent Support Count）。`SourceMonitoringVerifier` 追溯到同一 `originEventId` 时权重恒定为 1，阻断“多个子 Agent 互相引用同一幻觉导致置信度虚高”。

## 5. Handoff 胶囊最小契约

必须原样保留（不摘要压缩）：
1. 活跃 `USER_VERIFIED` / `SYSTEM_REDLINE` 约束；
2. 未决 `Open-Effect` 与失败伤疤（已试过且失败的路）；
3. 明确任务目标与验收标准；
4. 未解 `EpistemicGap`。

必须压缩或丢弃：中间探索过程、被 `SUPERSEDES` 推翻的旧草案、已通过测试的冗长工具日志。

交接验收（Handoff Verification Gate）：交接包附确定性 3-5 项上下文校验清单哈希（如当前分支名、2 条红线、1 个已知失败原因）。接手 Agent 首次回复前必须能直接命中这些不变量，否则判定 Handoff 失真并触发回溯补召。

## 6. 0.2 团队记忆可证伪评测

双盲对照：全量聊天记录转发 vs 静态共享 Markdown vs ContextPocket 团队记忆。指标：
- Handoff First-Pass Success：接手不追问、不违背上游约束完成子任务的比例；
- Redundant Work Rate：重复踩坑或无效探索次数；
- 跨 Agent 污染/串味率：私有草稿或未合并分支结论泄漏比例（硬门槛 0%）；
- 集体幻觉放大系数：向 Agent A 注入错误派生猜想，经 A→B→C 传递后被当事实的概率（目标 <= 5%）；
- 交接 Token 压缩比与端到端时延。
