# 详细更新日志（CHANGELOG-DETAILED）

本文件记录各里程碑版本与历史阶段的完整实现细节、模块清单、接口与契约行为。若只需快速浏览每次版本更新的要点，请见 [`CHANGELOG.md`](CHANGELOG.md)。

本仓库为纯实验线：不发布正式 GitHub Release 或 npm 软件包；版本以里程碑编号与对应 Git 标签标识。格式参考 Keep a Changelog 的版本分节习惯。

## [M0.1.2] - 2026-12-26

- Git 版本标签：`ContextPocket-neuro-exp-m0.1.2`（指向代码交付提交 `bec518cde06043263d2e0fd2de7ce77bf8973514`；M0.1.1 与 M0.1.2 同批提交入库并共同归属该版本标签，各自变更内容按模块边界独立记录于本节与 `[M0.1.1]` 节）。
- 运行环境：Node.js ESM（`type: module`），零外部运行时依赖，仅使用 Node 内置模块。

### 派生状态与统一确定性重放（`src/store/derived-store.js`）

- 新增 `DerivedStore` 类与工厂函数 `createDerivedStore()`，并导出弱线索阈值常量 `LATENT_GAIN_THRESHOLD = 0.3`。
- 派生状态 `DerivedAssertionState` 字段：`eventId`、`seq`、`status`、`supersededBy`、`effectiveValidTo`、`validFrom`、`dirtyReason`、`dirtySourceIds`、`activation`、`stability`、`lastActivatedSimTime`、`verifiedSuccessCount`、`exposureCount`。
- 初始状态规则：普通事件 `active`、`activation = 0.5 + 0.5 * encoding_gain`；`kind === 'episode'` 且 `encoding_gain < 0.3` 时初始 `latent` 且 `activation = encoding_gain`；`failure_episode` 为 `active` 且 `activation = 1.0`；`stability = 1.0`，`lastActivatedSimTime` 取事件 `recorded_sim_time`。
- 方法与接口：
  - `applyEvent(e)` / `ingestEvent(e)`：按 `seq` 连续递增送入（重复事件幂等跳过），维护 `eventsById`、`states`、`dependentsOf` 反向依赖图、`sparseIndex`、`failures` 与 `lastSeq`；不读取任何外部时钟，时间一律取 `e.recorded_sim_time`。
  - `applyOp(op)`：先经 `assertMemoryEventOp` 校验，支持 `UPSERT`、`SUPERSEDE`、`REINFORCE`、`DECAY`、`RETRO_ACTIVATE` 派生状态迁移，并检查数值有限性。
  - `getState(eventId)`：返回深拷贝冻结副本，外部修改不会污染内部状态。
  - `queryStates({ branchId, perspectiveId, projectId, status, querySimTime })`：支持作用域与状态过滤；传入 `querySimTime` 时按 `validFrom <= querySimTime` 且（`effectiveValidTo === null` 或 `querySimTime < effectiveValidTo`）过滤有效时间窗口，供历史时间切片查询使用。
  - `replayFromLog(logPath)`、`reset()`：重置派生状态并从只读账本完整重放。
  - `getCanonicalSnapshot()`：返回纯 JSON 快照 `{ schemaVersion: 'derived-snapshot/v1', lastSeq, states, tags, failures, supersedesEdges, conflicts, dependentsOf, moduleFeatures }`；各数组与 `dirtySourceIds` 均按固定规则排序，`Map`/`Set` 全部数组化。
  - `computeStateHash()`：先执行 `assertFiniteNumbers`（非有限浮点抛 `NonFiniteStateError`），再对规范化序列化结果求 SHA-256（`-0` 归一为 `0`）。
- 统一重放函数 `rebuildDerived({ logPath, journalPath, excludeDerivedBy = [], modules = [] })`（同步）严格实现 `docs/09` 3.1 节步骤：
  1. 只读加载并完整校验审计账本 `L`（行尾 LF、seq 连续、schema 合法、`id` 公式重算匹配）；`journalPath` 不存在或为 0 字节时视为空 Journal。账本损坏抛 `LedgerIntegrityError` 中止。
  2. 新建干净 `DerivedStore` 与重放专用 `paramsByModule`（深拷贝 `initialParams`，绝不修改调用方 `modules` 描述对象或其引用）。
  3. 按前缀段规则剔除 `excludeDerivedBy` 命中的模块；对保留模块按 `featureDeps` 与 `trainedAgainstSnapshotDeps` 合并依赖做确定性 Kahn 拓扑排序（入度为 0 节点按模块名 UTF-8 字典序出队），有环立即抛 `DependencyCycleError`；依赖上游不在保留集合时，从候选模块的 `neutralDefaults` 构造中性默认值（无声明则为 `{}`）。
  4. 过滤 Journal 中 `excludeDerivedBy` 命中的记录并防御性二次校验两类载荷与整数锚点字段，预排序键为 `(appliedAfterLedgerSeq 升序, journalSeq 升序)`。
  5. 按物理 `seq = 1..N` 遍历账本事件：
     - 5.a 先应用所有满足 `appliedAfterLedgerSeq < e.seq`（R-01 锚点边界）的到期记录：`PARAM_SNAPSHOT` 按 `moduleName`（缺省取 `derivedBy`）浅合并参数；`EXTERNAL_NONDET` 仅写入通过最小标签校验的 `derived_tag` 载荷，其余载荷形状确定性忽略。
     - 5.b 执行主干 `store.applyEvent(e)`。
     - 5.c 按拓扑序调用保留模块 `s2Derive({ event, params, upstreamFeatures, storeSnapshotView })`，约定返回 `{ features, proposals }`；将 `features` 按 `{ moduleName, eventSeq, features }` 记入快照 `moduleFeatures`，并对 `proposals` 执行最小标签仲裁（拒绝 `SYSTEM_REDLINE` 键/值、修改持久 `activation`、`idempotencyKey` 缺失或 `derivedBy` 不符的提案）。
     - 5.d 循环内不调度 S3/S4/S5/S6，不做网络或模型调用。
  6. 返回 `{ store, hash, eventsProcessed, journalAppliedCount }`（`journalAppliedCount` 统计循环内实际生效的快照与外部标签记录数，不进入状态哈希）。

### Proposal Journal 读写与 Schema（`src/schema/journal.js`、`src/store/proposal-journal.js`）

- `PROPOSAL_KINDS = ['PARAM_SNAPSHOT', 'EXTERNAL_NONDET']`；`assertProposalJournalRecord` 严格校验五个字段 `{ journalSeq, derivedBy, kind, payload, appliedAfterLedgerSeq }`。
- 拒绝非白名单 `kind`（如 S3 `scoreDelta`）、拒绝调用方显式传入 `journalSeq`、要求 `appliedAfterLedgerSeq >= 0` 整数，并对 `payload` 递归执行 `assertFiniteNumbers`。
- `ProposalJournal` / `createProposalJournal({ filePath })`：`append` 分配 `journalSeq` 并以紧凑 JSON + LF 追加、fsync 刷盘，返回冻结深拷贝；`readAll()` 在文件不存在或为 0 字节时返回 `[]`；`readFiltered({ excludeDerivedBy })` 与重放共用前缀段匹配规则（`derivedBy === prefix` 或以 `prefix + ':'`、`prefix + '/'` 开头，避免 `'Mod'` 误伤 `'ModuleB'`）；提供 `close()`。

### 稀疏倒排索引与 BM25（`src/store/sparse-index.js`、`src/store/bm25.js`）

- `SparseIndex` / `createSparseIndex()`：维护 `postings: Map<key, Set<eventId>>` 与 `metaById`，`addEvent` 支持幂等重加、`removeAll()` 清空、`size` 查询。
- `queryByKeys({ keys, projectId, branchId = 'main', perspectiveId = 'global' })`：`projectId` 未显式提供非空字符串即抛 `ContractValidationError`；先按 `(project_id, branch_id, perspective_id)` 三重严格等值过滤，再统计稀疏键命中（仅返回 `hitCount >= 1`），结果按 `hitCount` 降序、`seq` 升序排序；本原语不做生命周期折叠（留给 M0.1.3 的 `recall.js`）。
- `tokenize(text)`：CJK 连续片段长度 1 保留单字、长度 >= 2 产出相邻二元字组（bigram）；非 CJK `[A-Za-z0-9]+` 转小写保留原词形并按固定顺序追加一个词干（`ing` → `es`/`ed` → 非 `ss` 的 `s`），保留重复 token 供词频计算。
- `rankBm25({ query, docs, k1 = 1.5, b = 0.75 })`：`N`、`df`、`avgdl` 仅在传入的作用域内候选集合 `docs` 中统计；`avgdl` 为 0 时返回 `[]`；采用 Okapi BM25 公式，返回 `{ id, score, matchedTokens }`（`score > 0`），按 `score` 降序、`seq` 升序稳定排序。

### `SUPERSEDES` 检测与 `derived_from` 脏标记传播（`src/graph/`）

- `src/graph/supersession.js` 导出 `detectSupersede(newEvent, candidateEvents, derivedStore)` → `{ supersedesIds, conflictIds }`：
  - 显式 `supersedesIds`：目标不存在容错记入 `conflictIds`（不崩溃）；跨 `project_id`、`branch_id` 或跨 `perspective_id` 一律进 `conflictIds`；信任权限 `canSupersede` 不通过进 `conflictIds`；已处于 `superseded` 的目标跳过不重复推翻。
  - 自动高置信模式：`kind === 'claim'` 且共享 `topic:` 稀疏键且正文匹配 `/以此为准|取代|改为|推翻|作废|不再适用|supersede|override/i` 时，在同 `project_id`/`branch_id`/`perspective_id` 候选中检测推翻并按信任权限决定 `supersedesIds` 或 `conflictIds`。
  - 结果按目标 `seq` 升序排列。应用推翻时只写派生层 `status = 'superseded'`、`supersededBy`、`effectiveValidTo`（取新事件 `recorded_sim_time`）与 `supersedesEdges`，并触发 `propagateInvalidation`；`conflicts` 只追加 `{ sourceId, targetId, reason, simTime }` 不改目标状态。审计账本原件保持逐字节不变。
- `src/graph/dirty-bit.js` 导出 `propagateInvalidation(derivedStore, startEventId, { simTime, dirtyReason })`：显式队列 + `visited` 集合防环遍历依赖闭包；起点不自我标脏；不存在状态或已为 `superseded` 的节点不改状态；其余下游置 `status = 'needs_reval'`、写入 `dirtyReason`（默认 `'upstream invalidated: ' + startEventId`）并合并 `startEventId` 进 `dirtySourceIds`；无依赖路径的独立节点不受影响；返回按 `seq` 升序排列的受影响 ID 列表。

### 公共导出、工程门禁与测试

- `src/index.js`：统一导出全部已实现的 M0.1.1～M0.1.2 接口，不导出未实现的 M0.1.3/M0.1.4 模块。
- `package.json` 脚本：`"test:hygiene": "node scripts/check-hygiene.mjs"`、`"test": "node scripts/check-hygiene.mjs && node --test"`。
- 新增 `scripts/check-hygiene.mjs`（仅用 `node:fs`、`node:path`）：
  - 扫描编码与文件尾卫生：无 BOM、无 CR（纯 LF）、非空且以单个 `\n` 结尾。
  - 检查 `src/` 禁止调用项：系统墙钟/随机/空参时间构造、`performance.now`、网络模块 `node:http`/`node:https`/`node:net`、`fetch`、`eval`、`new Function`。
  - 检查所有相对 ESM `import`/`export` 必须带 `.js` 后缀且目标文件真实存在。
  - 校验 `package.json` 的 `type`、`private`、空 `dependencies`/`devDependencies` 与测试脚本存在性；检查 `README.md`、`CHANGELOG.md` 无对话归因词与 LaTeX 片段。
- 新增 5 个对应测试文件（与 M0.1.1 的 5 个合计 10 个测试文件）：
  - `tests/supersession.test.js`：显式 `supersedesIds` 与动词自动推翻、派生层生效但账本原始字节 `Buffer.compare === 0` 不变、低信任推翻转 `conflicts` 不改目标状态、跨项目/跨分支/跨视角拒绝覆盖、历史 `querySimTime` 时间切片查询。
  - `tests/dirty-bit.test.js`：S1 结构 `P -> C1..C5 -> D1/D2` 多跳标脏与 `dirtySourceIds` 包含 `P.id`、独立结论 `I1..I3` 零误伤、依赖环有限步终止、已 `superseded` 下游保持原状态。
  - `tests/sparse-bm25.test.js`：三重作用域硬过滤（含未传 `projectId` 抛错）、作用域外高关键词文档绝不进入 BM25 结果、中文 bigram 召回、同分 `seq` 升序平局、`tokenize` 中英文分词与词干规则。
  - `tests/replay.test.js`：在线派生状态哈希与 `rebuildDerived`（Journal 缺失或 0 字节）哈希完全一致、丢弃内存派生状态重建及复制账本到第二目录哈希不变、`NaN`/`Infinity` 抛 `NonFiniteStateError`、`-0` 与 `0` 哈希一致、三类损坏账本（seq 断裂、正文篡改、尾部截断）拒绝重放；以及 `rebuildDerived` 快照边界与结果字段检查。
  - `tests/hard-uninstall.test.js`：测试内部定义玩具 S2 模块 A/B/C/X（不进 `src/`）；R-01 边界断言 `appliedAfterLedgerSeq = 2` 的快照不影响 `seq = 2`、从 `seq = 3` 起生效；同锚点多条快照后写覆盖先写；独立模块 X 的「从未安装」与 `excludeDerivedBy: ['X']` 哈希逐字节相等；被依赖模块 B 卸载后 B 标签与 Journal 记录消失、下游 C 使用 `neutralDefaults` 且多次重放哈希稳定；`'Mod'` 不误伤 `'ModuleB'`；`featureDeps`/`trainedAgainstSnapshotDeps` 依赖环抛 `DependencyCycleError`；调用方冻结描述对象不被修改；最小 S2 提案仲裁拒绝项验证；Journal 非法类型与 `journalSeq` 写入拒绝。

### 文档

- `README.md`：更新 `M0.1.1`～`M0.1.2` 已实现与 `M0.1.3`～`M0.1.4` 未实现的进度事实、本地 `npm test` 运行方式（无需安装依赖、无需 API Key），保留 `D-09` 与单元/mock 自测不作为记忆机制优于检索基线效力证明的说明。

### 本版本边界（未包含内容）

- 未实现 M0.1.3～M0.1.4：`goal-tracker.js`、`effort-router.js`、`recall.js`、`retro-promoter.js`、`compiler.js`、`metamemory.js`、`runtime.js`、`harness/` 与剧本生成器。
- 按交接契约 3.11，本轮只落地重放所需的最小 S2 纯函数执行与标签校验，S3 重排调度、S4 槽位预算分配与完整 `ProposalArbiter` 留待后续阶段。
- 全程零真实模型 API 调用、零外网请求（遵 `D-09`）。

---

## [M0.1.1] - 2026-12-26

- 交付提交：与 M0.1.2 同一提交 `bec518cde06043263d2e0fd2de7ce77bf8973514` 入库（版本标签 `ContextPocket-neuro-exp-m0.1.2` 覆盖）。本节按地基模块边界独立记录 M0.1.1 范围。

### 错误类型与单调虚拟时钟（`src/errors.js`、`src/clock.js`）

- `src/errors.js` 导出四个 `Error` 子类（均带 `name` 与 `code`）：`ContractValidationError`、`LedgerIntegrityError`、`NonFiniteStateError`、`DependencyCycleError`。
- `src/clock.js` 导出 `createClock(startIso)` → `{ nowMs(), nowIso(), advance(deltaMs), setSimTime(iso) }`：
  - 内部仅存整数毫秒（`Math.round` 规则，校验 `Number.isSafeInteger`），不读取任何系统墙钟。
  - `nowMs()` 返回整数毫秒，`nowIso()` 返回 `new Date(nowMs()).toISOString()`。
  - `advance(deltaMs)` 要求非负有限数，负值或非有限值抛 `ContractValidationError`。
  - `setSimTime(iso)` 要求目标时间不早于当前逻辑时间（单调不减），倒退或非法 ISO 字符串抛 `ContractValidationError`。

### 规范化 JSON 与哈希工具（`src/schema/canonical.js`）

- `assertFiniteNumbers(value, pathLabel = '$')`：递归校验可 JSON 表达值；遇到 `NaN`/`Infinity`/`-Infinity` 抛 `NonFiniteStateError`；遇到 `undefined`、函数、`Symbol`、`BigInt`、非普通对象或循环引用抛 `ContractValidationError`（共享但非循环引用不误报）。
- `stableStringify(value)`：紧凑无空白输出；普通对象键按 UTF-8 字节字典序排序（`Buffer.from(k, 'utf8').compare(...)`）；`-0` 统一归一为 `0`；数字用 JS 最短往返字符串表示；`Map` 统一转为按 key 规范字符串排序的 `[key, value]` 数组，`Set` 转为按规范元素排序的数组；序列化前先过有限数与类型检查。
- `sha256Hex(input)`：对 UTF-8 字符串或 Buffer 计算小写 hex SHA-256。
- `deepCloneFrozen(value)`：深拷贝为普通对象/数组并递归 `Object.freeze`，隔离内部存储与调用方修改。

### `memory-event/v1` 与 `MemoryEventOp` 校验（`src/schema/event.js`、`src/schema/ops.js`）

- `src/schema/event.js` 导出常量 `EVENT_SCHEMA`、`TRUST_TIERS`、`SIGNAL_SOURCES`（无 `tool_stdout`）、`COGNITIVE_MODES`、`EVENT_KINDS`、`FAILURE_SOURCE_KINDS`、`ANCHOR_KINDS`。
- `normalizeEventDraft(input)`：
  - 拒绝草稿携带 `id`/`seq` 或任何未知顶层字段；`schema` 必须等于 `'memory-event/v1'`；`recorded_sim_time` 必填合法 ISO 并统一规范为 `toISOString()` 格式。
  - 默认值：`branch_id = 'main'`、`perspective_id = 'global'`、`cognitive_mode = 'M1_ROUTINE'`、`encoding_gain = 0.5`（越界或 `NaN` 抛错不 clamp）、`occurred_sim_time = null`、`validFrom = recorded_sim_time`、`validTo = null`（非 `null` 抛错）、`sparseKeys = []`、`supersedesIds = []`（数组均去重并按 UTF-8 排序）、`scope.env_tags = []`、`provenance` 各字段默认值、`anchor.kind = 'none'` 且其余子字段为 `null`、`failure = null`。
  - `trustTier` 缺省由 `signal_source` 推断；`kind === 'redline'` 强制 `trustTier === 'SYSTEM_REDLINE'` 且 `signal_source === 'user_instruction'`；`kind === 'tool_result'` 且 `signal_source === 'external_text'` 时强制 `trustTier === 'EXTERNAL_UNTRUSTED'`。
  - `kind === 'failure_episode'` 强制要求 `failure` 对象、`failure_source_kind` 白名单（`exit_code`/`test_runner`/`user_instruction`）及与 `signal_source`/`trustTier` 的交叉一致性校验；`anchor.kind !== 'none'` 时强制 `uri` 非空。
- `computeEventId(...)` 与 `assertMemoryEvent(event)`：`id` 公式固定为 `'evt_' + sha256Hex(stableStringify({ seq, branch_id, perspective_id, content, recorded_sim_time })).slice(0, 16)`；完整事件校验拒绝 `supersedesIds` 包含自身 `id`。
- `src/schema/ops.js` 导出 `OP_TYPES`（5 种操作类型）、`createMemoryEventOp({ op, targetEventId, payload, simTime })` 与 `assertMemoryEventOp(op)`：`provenanceHash = sha256Hex(stableStringify({ op, targetEventId, payload, simTime }))`，`opId = 'op_' + provenanceHash.slice(0, 16)`。

### `PrivacyGate` 与 `TrustTier`（`src/security/`）

- `src/security/privacy-gate.js` 导出 `PrivacyGate` 类与 `createPrivacyGate({ vaultPath } = {})`：
  - 检测规则按 1→6 固定优先级扫描未重叠区间：① `sk-`/`sk_` API Key；② `Bearer` token；③ PEM 私钥块（有 END 取完整块，无 END 取私钥头后连续 base64 尾部）；④ 键值对密钥赋值（只替换第 4 组秘密值，保留键名、分隔符与引号）；⑤ 邮箱、中国大陆手机号、18 位身份证；⑥ Shannon 熵 >= 4.2 的高熵长串兜底（豁免 40 位与 64 位纯十六进制哈希）。每次 `redact` 独立从 `<secret ref="sec_1">` 开始编号，输出顺序与原文一致且多次调用逐字节相同。
  - `rehydrate(text, replacements)` 按占位符精确回填原文，保证 `rehydrate(redact(x).cleanText, r) === x`。
  - 传入 `vaultPath` 时，本地映射以哈希键写入独立 `privacy-vault.json`（临时文件写入后原子重命名，`chmodSync(..., 0o600)` 失败时安全忽略），映射与路径绝不写入事件账本或派生快照。
- `src/security/trust-tier.js`：
  - `canSupersede(actorTier, targetTier)` 严格实现 16 格权限矩阵（`SYSTEM_REDLINE` 全可推翻；`USER_VERIFIED` 不可推翻红线；`MODEL_INFERRED` 与 `EXTERNAL_UNTRUSTED` 全不可推翻）。
  - `canTriggerFailureEpisode(event)` 仅放行 `tool_exit_code`、`test_runner` 或可信 `user_instruction`（`USER_VERIFIED`）。
  - `escapeXml` 与 `wrapContentByTrust`：`EXTERNAL_UNTRUSTED` 包装 `<untrusted_data ... instruction_policy="data_only">`、`MODEL_INFERRED` 包装 `<inferred_note ... inferred="true">`、其余包装 `<memory_data>`，正文先转义防止 XML 标签逃逸。

### Append-only 事件账本（`src/store/event-log.js`）

- 导出 `EventLog` 类、`createEventLog({ filePath })` 与文件级恢复函数 `recoverTruncatedTail(filePath)`。
- 打开或创建账本（自动建父目录）；若已有非空内容，构造时立即逐行校验 JSON、行尾 LF 闭合、schema 合法、`seq` 严格等于行号 `1..N`、`id` 公式重算一致，任一失败抛 `LedgerIntegrityError`。
- `append(draft)`：先 `normalizeEventDraft` 再分配 `seq = lastSeq + 1` 与公式 `id`，写入 `stableStringify(fullEvent) + '\n'` 后 `fs.writeSync` + `fs.fsyncSync` 刷盘，返回冻结深拷贝；不提供修改或删除已有行的方法；提供幂等 `close()`。
- `readAll({ branchId, perspectiveId, projectId, maxSeq } = {})`：从磁盘读取完整账本后按严格等值条件过滤（`projectId` 对应 `scope.project_id`），返回按 `seq` 升序的冻结深拷贝数组；`getLastSeq()` 空账本返回 `0`。
- `computePrefixHash(maxSeq)`：`maxSeq` 必须为 `0..getLastSeq()` 整数（越界抛 `ContractValidationError`）；`h_0 = '0'.repeat(64)`，`h_k = sha256Hex(h_{k-1} + ':' + sha256Hex(stableStringify(e_k)))`。
- `verifyIntegrity()` 重新从磁盘完整校验并抛错或返回 `true`；尾部未换行截断时构造拒绝打开，可调用静态 `EventLog.recoverTruncatedTail({ filePath })`（或已打开实例的 `recoverTruncatedTail()`）截断到最后一个完整换行点并返回 `{ discardedBytes }`，修复后重新校验剩余内容。

### 包配置与测试

- 新增 `package.json`：`"name": "contextpocket-neuro-exp"`、`"private": true`、`"type": "module"`、`"engines": { "node": ">=22" }`、无 `dependencies`/`devDependencies`。
- 新增 `.editorconfig`（`charset = utf-8`、`end_of_line = lf`、`insert_final_newline = true` 等）。
- 新增 5 个地基测试文件：`tests/clock.test.js`、`tests/event-schema.test.js`（另覆盖规范化 JSON 的 Map/Set/`-0`/非有限/循环引用规则及 `MemoryEventOp`）、`tests/event-log.test.js`、`tests/privacy-gate.test.js`、`tests/trust-tier.test.js`。覆盖时钟一致性、schema 默认值与全部拒绝分支、账本重开衔接与防篡改、截断恢复、脱敏往返与哈希豁免、本地 vault 不污染账本/快照、16 格权限矩阵与 XML 转义。

---

## [规划基线] - 2026-12-26

以下为编码开工前（2026-12-26）的立项与契约拍板历史记录，由原日志整理归入独立的「规划基线」节，不属于任何已交付代码里程碑。

### 规划与契约拍板

- 拍板冻结 `P-01`～`P-13`、`C-14`～`C-18` 与 `Q1`～`Q4` 推荐方案作为 0.1 实现基线（见 `PLAN.md` 2.2 与 12.2 节），并做编码契约补充勘误：`memory-event/v1` 新增持久化字段 `supersedesIds`（默认 `[]`）保证推翻关系可凭账本确定性重放，派生层时间统一取事件 `recorded_sim_time` 或显式查询时间参数，时钟接口统一为 `clock.nowMs()`/`clock.nowIso()`，同步清理 `PLAN.md` 1.1 节残留的「不推远端」旧文字。
- 归档面向外部编程模型的 M0.1.1～M0.1.2 开工交接提示词（`references/2026-12-26-prompt-handoff-m0.1.1-m0.1.2.md`），限定先交付时钟/schema/账本/PrivacyGate/TrustTier/派生层与统一 `rebuildDerived`/Proposal Journal/BM25/supersession/dirty-bit 与本地 `node:test` 自测，不包含 M0.1.3～M0.1.4 与真实模型 API 测试。
- 新增已拍板决定 `D-09`（真实模型测试渠道与 API 参数推迟到测试阶段确定，届时可使用 Codex、反重力 Antigravity 等工具；编码阶段仅做内置 `node:test` 与确定性 mock 管线自测），勘误 `D-02` 中「不推远端」过时表述以匹配既有 GitHub Private `main` 规则，补齐 `docs/00` 的 `D-05`/`D-06` 同步行；`PLAN.md` 合并终审修订版 `P-01`～`P-13` 推荐文本与 `C-14`～`C-18`，并以去重后的待拍板 `Q1`～`Q4` 替换旧 `Q1`～`Q6`（该批 P 与 Q 随后于 2026-12-26 拍板冻结）。

### 立项、评审与文档归档

- 初始化独立本地 Git 仓库，新增 `README.md`、`CHANGELOG.md` 与 `.gitignore`。
- 新增整合版总体规划 `PLAN.md`，统一汇总架构分层、核心数据契约、关键算法、模块接口、认知压测靶场、分阶段里程碑与验收门禁，附架构、时序、状态机、分支与评测流程图。
- 在 `PLAN.md` 中补充超长上下文对标愿景的边界条件与已核实的模型/基准数据（截至 2026-12-26），新增原生超长窗口对照臂与暖缓存/动态变更双工况设计；新增跨模型消费者适配接口及世界模型转移事件 schema 预留。
- 新增问题定义、范围约束与决策状态文档（`docs/00-charter-and-decisions.md`）。
- 新增对外部架构提案的多轮评审记录，覆盖混合检索、弹性预算、信任域边界、离线巩固、分支隔离、负向知识、前瞻触发器、元记忆指标、外部锚点遗忘与认知压测靶场设计（`docs/01-gemini-proposal-review.md`、`docs/03-reply2-review.md`、`docs/04-reply3-review.md`、`docs/05-cognitive-sim-scenarios-review.md`）。
- 新增 `0.1`–`0.3` 迭代路线草案、最小数据契约与对照评测设计（`docs/02-roadmap-draft.md`）。
- 归档架构咨询提示词与四轮模型回复原文，便于追溯设计演进（`references/`）。
- 归档可插拔模块设计征集提示词（`references/2026-12-26-prompt-to-gemini4neon-modules.md`）及两份独立模块库提案原文（`references/2026-12-26-modules-reply-1.md`、`references/2026-12-26-modules-reply-2.md`）。
- 新增第五轮两份可插拔模块提案的对比评审与合并修正方案（`docs/06-pluggable-modules-review.md`），并在 `PLAN.md` 新增 8.4 节与待拍板提案 `P-11`（涵盖派生标签与账本原件隔离、Proposal Journal 过滤重放卸载、确定性幂等键、逻辑时钟毫秒尺度、信任标签与持久激活权重边界，以及 `LineageGuard`、`ContextCueAnchor` 等 8 组候选扩展的分批路线）；同步对齐 `docs/00` 提案编号 P-07～P-10 与 `PLAN.md` 一致。
- 在 `PLAN.md` 新增 11.4 节与待拍板提案 `P-12`（对外交付形态分层：内核 Runtime + CLI + 靶场先行，宿主侧按 Hooks/反向代理、MCP、薄 Skill 分层接入）。
- 新增非 LLM 微型参数化功能模型层初探文档（`docs/07-tiny-biomimetic-models.md`）与外部专项征集提示词（`references/2026-12-26-prompt-to-gemini4neon-tiny-models.md`），并在 `PLAN.md` 新增 8.5 节与待拍板提案 `P-13`（明确非语言模型、在线只读推理与离线参数快照重放、训练/评测 seed 隔离防泄题、对照同模块启发式基线等约束，及 6 个首发小模型原型方向）。
- 新增面向 `P-01`～`P-13`、重排后 `Q` 清单及 `P-13` 梯队选型与 `C-14`～`C-18` 契约的外部终审拍板建议征集提示词（`references/2026-12-26-prompt-to-gemini4neon-decision-review.md`）。
- 归档外部终审拍板建议回复原文（`references/2026-12-26-decision-review-reply-1.md`），新增复核合并稿（`docs/09-decision-review-synthesis.md`）：提出并修正外部建议中快照生效锚点边界差一（改为 `appliedAfterLedgerSeq < e.seq`）、0.1 三插槽冻结下残留 S5 重放步骤、序列化静默吞 NaN/Infinity 风险、防空测门禁未校验下游消费出口、T-4 窗口参数未固定等问题，勘误 T-5 逻辑回归参数量（12 特征 + 1 截距应为 13 参数而非 25，同步修正 `docs/07`）。
- 归档外部 8 个非 LLM 微型功能模型提案回复原文（`references/2026-12-26-tiny-models-reply-1.md`），新增批判性评审与合并选型文档（`docs/08-tiny-models-reply1-review.md`）：逐项指出收缩公式、闭式半群、双重滤波同化、插值边界与补召排序等代码/数学问题及参数漏算，提出参数去肥方案、梯队 A/B/C 合并路线、语义化微剧本命名映射，以及待拍板补充契约 C-14～C-18（含同一份固定账本上重放与确定性前向重算的硬卸载口径、`paramCount + frozenStatCount` 合并上限、禁下游特征回流上游等规则），同步更新 `PLAN.md` 8.5 节与 `docs/00` 待拍板条目。
