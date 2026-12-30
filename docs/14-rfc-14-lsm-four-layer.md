# RFC-14：LSM 四层温冷物化（LSM Four-Layer Warm/Cold Materialization）

文档状态：2026-12-30 提案与实施基线（M0.1.6-1）。决策问题 **Q1 已按建议拍板为“是”**：`docs/12-architecture-direction-v2.md` 中的“快/慢双视图”正式修订为 LSM 四层温冷物化；`PLAN.md` 第 3.3 节为该提案的摘要口径。本文件定义可实施的数据结构、确定性口径、预算、重放/硬卸载语义与迁移路径。

## 1. 修订内容

| 旧口径（v2 双视图） | 新口径（RFC-14） |
|---|---|
| 快视图 = 情景索引 | **L0** 工作台 MemTable（纯内存瞬时）+ **L1** 高保真情景块 + 时空网格坐标 |
| 慢视图 = 只读语义图式/真值网 | **L2** 压缩桥接与程序层（NREM 折叠 / REM 桥接 / 正向资格迹归因）+ **L3** 规范语义与真值格（图式 / 轻量 ATMS 依据 / 视角水位） |
| 单一内容寻址快照 | 分层哈希 + 内容寻址快照头 `(L, D, K, sleep_epoch)` + 分层 Merkle 根（RFC-15） |

硬约束不变：账本 `memory-event/v1` 只追加不可改；全部持久层（L1–L3）必须能由 WAL（固定账本 + Proposal Journal）确定性重放；L0 永不落盘；睡眠推导节点 `SourceTag` 只降不升；S3/S4 不回流 S1/S2；默认主干零变化。

## 2. 四层模型与数据流

```mermaid
flowchart LR
  WAL["WAL：events.jsonl + proposal-journal.jsonl"] --> L1["L1 高保真情景块<br/>blockId · scope · seqRange · grid · eventHash"]
  L1 --> L2["L2 压缩桥接与程序层<br/>nremFolds · remBridges · eligibilityAttributions"]
  L1 --> L3["L3 规范语义与真值格<br/>schemas · justifications · perspectiveWatermarks"]
  L2 --> L3
  L1 --> L0["L0 MemTable（纯内存，请求结束即清空）"]
  L2 --> L0
  L3 --> L0
  L1 --> H["快照头 (L, D, K, sleep_epoch)<br/>layerHashes + derivationRoot + contentAddress"]
  L2 --> H
  L3 --> H
  H --> A["原子切换 activeSnapshot"]
```

### 2.1 L0 工作台 MemTable（瞬时）

- schema：`lsm-l0/v1`，`transient: true`；`buildL0MemTable({ l1, capacity })` 从 L1 最近 `capacity`（默认 8）条事件构造有界视图，仅含 `eventId/seq/scope/sparseKeys/sourceTag`。
- 纯内存、有界、`clearL0MemTable` 可清空；不写入账本、不参与快照内容寻址；请求结束即销毁。

### 2.2 L1 高保真情景层（零原地修改）

- schema：`lsm-l1/v1`；`materializeL1({ events, derivedStore, excludeDerivedBy })`。
- 切分规则：`materializeL1({ events, derivedStore, excludeDerivedBy, writeSide })` 未传 `writeSide`（默认）时保留 M0.1.6-1 最小规则——连续同 `scope = (project_id, branch_id, perspective_id)` 的账本事件组成不可变块；传入 `writeSide`（`{}` 或配置对象）时启用 M0.1.6-2 `EventBoundarySegmenter`，按 `stream_start / scope_change / tool_kind_shift / jaccard_distance / supersession` 切分，并写入时空坐标、边界原因与写侧标注（见 `docs/16-write-side-encoding.md`）。默认规则不变以保证既有快照与主干零变化。
- 块结构：`blockId = l1b_<sha256前16>`、`scope`、`seqRange`、`grid`（`project_id/branch_id/perspective_id/seqFrom/seqTo/simTimeFrom/simTimeTo`）、`events` 记录（`eventId/seq/recordedSimTime/kind/trustTier/signalSource/sparseKeys/content/parentIds/derivedFrom/sourceTag/eventHash/derivedTags`）。
- `derivedTags` 来自 DerivedStore 中的 tag，并按 `excludeDerivedBy` 段前缀规则过滤；事件原文不改写。
- 层哈希：`computeL1Hash(l1) = sha256(stableStringify({ schema: 'lsm-l1-hash/v1', blocks }))`。

### 2.3 L2 压缩桥接与程序层（S6 睡眠产生）

- schema：`lsm-l2/v1`；只由 S6 离线逻辑时钟产生，包含：
  - **NREM 折叠**（`nremFolds`）：按 scope 聚合，保留 `count`、`firstRef`、`lastRef`、完整 `eventIds` 指针与 `foldedKeys`（每个 sparse key 的计数与首末引用）；`sourceTag = deriveSourceTag(inputs, { cap: 'NREM_ABSTRACT' })`，只做“计数 + 首末引用”折叠，不删账本、不阻断落盘。
  - **REM 桥接**（`remBridges`）：仅当同一 scope 的不同 L1 块之间共享显式 `sparseKeys` 时生成边 `edgeId/fromEventId/toEventId/sharedKeys/weight/basis='shared_sparse_key'/sourceTag='REM_BRIDGE'`；无共享键时不生成边、不做词面或语义猜测。
  - **正向资格迹归因**（`eligibilityAttributions`）：仅由结构化 `USER_VERIFIED` 成功事件（`tool_exit_code`/`test_runner` 且 `outcome=success`）向同 scope 更早事件归因，优先显式 `parentIds`，否则在 `traceWindowMs`（默认 6 小时逻辑时间）内取最近目标；`traceWeight > 0`，无负向惩罚记录；`sourceTag` 封顶 `NREM_ABSTRACT`。
  - `proceduralSkills` 预留为空数组（0.2 程序性微技能编译接入）。
- 预算：`buildL2({ l1, maxOps, config })` 的折叠 + 桥接 + 归因操作总数严格 `<= compactionOpsBudget`，超限截断并标记 `truncated: true`。

### 2.4 L3 规范语义与真值格

- schema：`lsm-l3/v1`；由 L1（+ L2 预算余量）确定性抽提：
  - **图式节点**（`schemas`）：同 scope 下同一 sparse key 出现在 `>= minSchemaSupport`（默认 2）个事件时生成；携带 `supportCount/supportEventIds/supportBlockIds/evidencePointers/premiseIds/derivedDefaults: []/perspectiveWatermark`；`sourceTag` 封顶 `NREM_ABSTRACT`，**图式默认永远不得当作账本实证**。
  - **轻量 ATMS 依据**（`justifications`）：每条图式一条 `{ schemaId, premises, conclusion, state: 'supported', sourceTag }`；完整 ATMS 失效传播留待 M0.1.7-1（EXP-12）。
  - **视角水位**（`perspectiveWatermarks`）：每个 scope 的最大已处理 `seq`。
- L3 与 L2 合计 `opsUsed <= compactionOpsBudget`。

## 3. 内容寻址快照头与原子切换

```text
head = {
  schema: 'lsm-snapshot-head/v1',
  L, D, K, sleep_epoch,
  ledger: { lastSeq, prefixHash },          // sha256 前缀链（与 EventLog 同算法）
  layerHashes: { L1, L2, L3 },               // 各层内容哈希
  derivationRoot: { id, fullHash },          // RFC-15 分层 Merkle D_root
  contentAddress: sha256(stableStringify(head 去掉 contentAddress))
}
snapshot = { schema: 'lsm-snapshot/v1', head, layers: { L1, L2, L3 }, sleepCycle, snapshotHash }
```

- **原子切换**：`LsmSnapshotManager.refresh()` 先完整构建候选快照并调用 `validateSnapshot` 全量校验；全部通过后才以单次引用赋值替换 `activeSnapshot`。任何构建/校验异常（非法逻辑时钟、层哈希不匹配、账本前缀漂移等）都保持旧快照继续生效，`switchCount` 不增加。
- **失效检测**：`checkActiveValidity` / `validateSnapshot` 检查：层内容重算哈希与 `layerHashes` 一致性、`contentAddress` 一致性、`derivationRoot` 与当前分层派生一致、账本 `lastSeq`/`prefixHash` 一致、`L/D/K` 一致。原因码：`L1_hash_mismatch`、`L2_hash_mismatch`、`L3_hash_mismatch`、`head_content_address_mismatch`、`derivation_root_mismatch`、`ledger_last_seq_mismatch`、`ledger_prefix_hash_mismatch`、`L_mismatch`、`D_mismatch`、`K_mismatch`、`missing_layers`、`invalid_snapshot_schema`、`invalid_snapshot_head`。失效后由下一次 `refresh`/`rebuildLsmSnapshot` 重建快照（不改账本）。
- **只读**：所有层与快照 `deepCloneFrozen` 冻结；重放读取固定账本与 Journal，不在线写 L2/L3，不修改 DerivedStore。

## 4. S6 最小睡眠闭环

```mermaid
sequenceDiagram
  participant W as 固定 WAL（只读）
  participant S as SpacingPriorityScheduler
  participant N as NREM 折叠
  participant R as REM 桥接
  participant E as 资格迹归因
  participant T as L3 图式/ATMS
  participant M as LsmSnapshotManager
  W->>S: 账本事件 + logicalNowMs + 确定性 seed
  S->>N: 按 offlineLabelBudget.maxSamples 选取样本
  N->>R: 折叠节点（计数+首末引用）
  R->>E: 跨块共享 sparseKeys 桥接边
  E->>T: 正向成功归因（traceWeight>0）
  T->>M: 层哈希 + 快照头 + 内容地址
  M->>M: 全量校验通过后原子切换 activeSnapshot
```

- 调度：`scheduleSpacingPriority({ events, logicalNowMs, budgets, seed })`；优先级 = `round6((0.5 × spacingUrgency + 0.5 × surprise) × (0.5 + per))`，其中 `spacingUrgency = ageMs / (ageMs + 3600000)`，`surprise = 1 (failure_episode) / 0.5 (USER_VERIFIED) / 0.25 (其他)`，`per = hash(seed:eventId) 前 8 位十六进制 / 0xffffffff`；同分按 `seq` 升序。只由逻辑时钟与确定性 seed 驱动，零墙钟、零随机。
- `offlineLabelBudget = { maxSamples, maxTestRunnerCallsPerSample: 0, mainModelCalls: 0 }`；后两项非 0 直接拒绝（D-09）。`compactionOpsBudget` 约束 L2+L3 操作总数；超限时确定性截断并写 `compaction.truncated`。
- `sleep_epoch` 每次成功切换递增；`sleepCycle.cycleHash` 记录本轮确定性摘要。

## 5. 兼容与迁移

- **默认主干零变化**：LSM/S6 与 M0.1.6-2 写入侧模块全部为独立 opt-in 模块，不接入 `MemoryRuntime` 默认路径、不改变 `harness/` 默认臂、默认 `vectorProvider = null`、现有 `D`/`E` 口径不变。
- **数据迁移**：无新账本字段、无账本格式变更（`L1.0` 不变）；L1–L3 均可从既有固定 WAL 重放重建，无需迁移脚本。升级层断代数只需重建快照（`D` 变化或层实现变更导致旧快照失效）。
- **RFC-14 修订**：`docs/12` 双视图口径已被本文件替代；`EXP-07` 的“双视图”按本文件执行。

## 6. 硬卸载语义

- `rebuildLsmSnapshot({ logPath, journalPath, modules, excludeDerivedBy, ... })`：先按 `excludeDerivedBy` 过滤模块列表（作用于 `rebuildDerived`、分层派生指纹 `derivationRoot` 与 `materializeL1` 的 `derivedTags`），再重建 L1–L3。
- 不变量：对同一固定账本与相同 `(L, D, K)` 参数，`excludeDerivedBy: [mod]` 产生的派生哈希与 `layerHashes.L1/L2/L3`、`snapshotHash` 必须与“从未安装该模块”（`modules: []`）逐项一致；`tests/lsm-sleep.test.js` 覆盖该不变量。
- Proposal Journal 仍只承载 `PARAM_SNAPSHOT` 与 `EXTERNAL_NONDET`；快照只读，不写回 Journal。

## 7. 验收与测试映射

| 验收项 | 测试（`tests/lsm-sleep.test.js`） |
|---|---|
| 各层重放哈希一致 | `L1 blocks ...`、`L2/L3 replay hashes ...` |
| 快照头含 `(L, D, K, sleep_epoch)` 与内容地址 | `snapshot head carries ...` |
| 原子切换 | `snapshot head carries ...`（失败不切换、成功后 epoch 递增） |
| 失效检测 | `snapshot invalidation detects ...` |
| 预算受控与只降不升 | `S6 sleep cycle ...`、`SourceTag lattice ...` |
| 硬卸载与“从未安装”一致 | `hard uninstall ...` |
| 默认臂行为不变 | `default trunk runtime behavior is unchanged ...` |

## 8. 非目标（本 RFC 不包含）

- 不在线语义向量主链路，不训练微型模型为通用 embedding。
- 不实现 `EventBoundarySegmenter` 完整切分（M0.1.6-2）、Bridge-IR 两跳召回（M0.1.6-3）、完整 ATMS 失效传播（M0.1.7-1）。
- 不把 L2/L3 接入默认召回排序（后续里程碑按独立 EXP 与种子池 opt-in）。
- mock/离线结果只证明工程接线与不变量成立，不构成机制效力或 Gate 0.1 通过证明。
