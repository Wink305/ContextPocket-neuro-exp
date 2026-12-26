# 更新日志（快速浏览）

本文件只按版本里程碑列出主要更新内容，方便快速浏览每次版本带来了什么；完整的模块、接口、契约与测试细节请见 [`CHANGELOG-DETAILED.md`](CHANGELOG-DETAILED.md)。

本仓库为纯实验线，不发布正式 GitHub Release 或 npm 包；已发版本条目标注对应 Git 标签，未打标签的开发里程碑如实注明本地提交状态。

## [M0.1.3] - 2026-12-26

- 里程碑状态：本地实现与本地提交（本轮未打 Git 标签、未推送远端）。

- **目标追踪与努力路由**：`GoalTracker` 按 `(project_id, branch_id)` 隔离保存目标与切换历史，切回原项目不丢目标，支持 `goal:current` 键确定性重放；`EffortRouter` 支持 `oracle`/`auto` 双模式，`auto` 只用显式确定性规则粗分且不读 oracle 标签或外部 `encoding_gain`，路由器不抬高预算 `B`；`BudgetProfile` 默认 `4096`（近期缓冲上限 `1024`），消融档 `2048`（缓冲上限 `512`）。
- **六步混合召回漏斗**：落在 `src/retrieve/recall.js`（与目录树 8.1 一致），严格执行“三重作用域硬过滤 → 稀疏键 → 域内 BM25 → 生命周期折叠 → 时间窗与锚点哈希漂移 → 基础分排序”；`makeScopePredicate` 供 `Baseline-2b` 复用；`needs_reval`/`source_drift` 带状态标记进入候选供证据槽使用，`superseded` 默认折叠但支持 `historical` 历史时间切片；锚点漂移只读标注不改派生库状态；预留只读异步向量 `VectorRetrieverProvider`（默认 `null`）并对向量结果做二次作用域/生命周期过滤；落地最小 S3 重排与池外补召仲裁。
- **元记忆与可审计性**：`slot_coverage`（主）+ `query_key_coverage`（辅）+ `unresolved_conflicts`、`source_drift_count`、`pruned_high_salience_count`；输出 PLAN 6.3 规定的 5 属性 `<metamemory>` 标签；`unresolved_conflicts > 0` 时强制在 `<uncertainty_disclosure>` 列出双方锚点并标 `epistemic_status="contested"`（披露而非禁言），且跨项目冲突端点绝不串入披露；`audit` 附带 `missingSlots`、`missingQueryKeys`、来源贡献 ID 等可复核明细。
- **硬预算工作台编译器**：所有预算判定对完整 XML 用 `countTokens` 实测（支持注入精确 tokenizer，不依赖默认估算器或 token 可加假设），保证 `tokenCount <= B`；红线、当前目标核心、`PinnedVariables` 与冲突披露永不裁剪，其总和超 `B` 直接抛 `BudgetViolationError`；近期 K 轮原文缓冲先保底且不被证据/插件槽位挤出（受 `bufferMaxTokens` 硬上限约束）；高水位触发外部指针压缩（保留 `uri`+`locator`+`contentHash`+确定性摘录）；`pruned_high_salience_count` 只统计预算裁掉的高显著真实候选、可直接从 `omitted` 复算核对；落地最小 S4 非保底自定义槽位仲裁并预留 S1/S5/S6 空钩子常量。
- **自测与边界**：测试扩充至 15 个文件共 63 个用例全部通过，`check-hygiene.mjs` 门禁通过。未实现 `retro-promoter.js`、`MemoryRuntime` 门面与运行时级完整 `ProposalArbiter` 生命周期、评测 Harness 与剧本生成器（留待 M0.1.4）；按 `D-09` 未做任何真实模型 API 或网络测试，单元测试通过不证明本架构优于 RAG 或 `Baseline-StateTable`。

## [M0.1.2] - 2026-12-26

- Git 版本标签：`ContextPocket-neuro-exp-m0.1.2`（提交 `bec518c`；与 M0.1.1 同批交付并共用该版本标签，本节只列 M0.1.2 内容）。

- **派生状态层 `DerivedStore`**：在不动原始账本的前提下维护断言生命周期状态、有效窗口、推翻关系、`derived_from` 依赖图、负向失败集与派生标签，支持历史时间点 `querySimTime` 查询和规范化快照哈希。
- **统一确定性重放 `rebuildDerived`**：按 `docs/09` 3.1 规范从固定账本与 Proposal Journal 从零重算派生状态；在线运行与重放哈希一致，严格按 `appliedAfterLedgerSeq < seq` 边界加载参数快照，支持模块 `excludeDerivedBy` 硬卸载、`featureDeps`/`trainedAgainstSnapshotDeps` DAG 拓扑排序与依赖缺失时的中性默认值。
- **Proposal Journal 读写器**：只接受 `PARAM_SNAPSHOT` 与 `EXTERNAL_NONDET` 两类载荷（0.1 纯主干允许 0 字节空文件），支持按前缀段规则排除指定模块的记录。
- **检索原语**：`SparseIndex` 稀疏键倒排强制 `project_id`/`branch_id`/`perspective_id` 三重作用域硬过滤；纯 JS `BM25` 在已隔离作用域候选池内打分排序（中文 bigram + 英文词干切分）。
- **关系与脏标记**：`SUPERSEDES` 支持显式 ID 与高置信推翻动词检测，按 `TrustTier` 权限判定，低信任或跨作用域推翻只记冲突不改目标状态；`derived_from` 脏标记多跳传播带防环保护，下游置 `needs_reval` 而独立结论零误伤。
- **质量门禁与自测**：新增 `scripts/check-hygiene.mjs` 编码/禁用 API/ESM 导入检查，并入 `npm test`；M0.1.2 对应 5 个测试文件覆盖重放一致性、硬卸载哈希相等、R-01 边界、中性默认值与作用域隔离（10 个测试文件共 38 个用例全部通过）。
- **边界**：未实现 M0.1.3～M0.1.4（工作台编译、元记忆、完整召回漏斗、倒溯激活、Runtime 门面与评测 Harness）；测试通过不作为记忆机制优于检索基线的效力证明。

## [M0.1.1] - 2026-12-26

- 交付提交：`bec518c`（与 M0.1.2 同一版本标签 `ContextPocket-neuro-exp-m0.1.2` 覆盖；本节只列 M0.1.1 内容）。

- **单调虚拟时钟 `createClock`**：统一整数毫秒与 ISO 输出，单调推进/设置防时间倒退，不读取系统墙钟。
- **Schema 与规范化序列化**：`memory-event/v1` 事件草稿规范化与完整事件校验、`MemoryEventOp` 构造与校验；UTF-8 键序规范 JSON 序列化（`Map`/`Set` 确定性数组化、`-0` 归零、非有限浮点拒绝并抛 `NonFiniteStateError`）。
- **不可变事件账本 `EventLog`**：Append-only JSONL 落盘（fsync）、严格 `seq`/`id` 重算完整性校验、链式前缀哈希 `computePrefixHash`、按作用域过滤读取、未换行截断尾拒绝打开及显式 `recoverTruncatedTail` 修复。
- **隐私与安全网关**：`PrivacyGate` 覆盖 API Key/Bearer/私钥块/密钥赋值/PII/高熵串检测，支持 `rehydrate` 本地无损回填与隔离 `vault` 文件（绝不进入账本与快照）；`TrustTier` 提供 16 格推翻权限矩阵、结构化失败信号判定与防注入 XML 包装。
- **包基础与自测**：Node.js ESM（`type: module`、`private: true`、零依赖、`engines.node >=22`）与 5 个对应地基测试文件。

## [规划基线] - 2026-12-26

- 编码开工前完成架构规划与基线拍板：冻结 `P-01`～`P-13`、`C-14`～`C-18` 与 `Q1`～`Q4` 推荐基线，确立 `D-09`（真实模型测试与 API 参数延后到测试阶段，当前只做本地确定性自测）以及 M0.1.1 → M0.1.2 → M0.1.3 → M0.1.4 分步交付顺序。详细规划文档索引见 `PLAN.md` 与 `docs/`。
