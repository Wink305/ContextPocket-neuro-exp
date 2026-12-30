# M0.1.6-2 写入侧编码基线：情景块、预测误差门控、模式分离、时空网格与习惯化

文档状态：2026-12-30 实施基线（M0.1.6-2，对应 `EXP-08` / `EXP-13`）。本文件定义写入侧 opt-in 模块的确定性数据结构、边界、预算、与 L1 物化的接线、Kill Criteria 回归口径以及 mock 离线对照结果的诚实边界。

## 1. 范围与硬边界

- **默认主干零变化**：所有模块位于 `src/experimental/write-side.js`，通过 `materializeL1({ writeSide })`、`runMinimalSleepCycle({ writeSide })`、`LsmSnapshotManager({ writeSide })`、`rebuildLsmSnapshot({ writeSide })` 显式 opt-in；不接入 `MemoryRuntime` 默认路径、不改变 `harness/` 默认臂、mock、评分器与剧本。
- **门控不阻断落盘**：`PredictionErrorGate` 只输出 `encoding_gain` 调制建议；每一个决策固定 `writeAllowed: true`、`ledgerWriteBlocked: false`、`decision: 'write'`；即使 `encoding_gain = 0` 或高预测误差也不得丢弃、延迟或拦截写入。
- **账本不可改不可删**：流水线只做纯只读标注；`HabituationSensitizationFilter` 折叠只保留计数与首末引用指针，`ledgerDeletes: 0`、`writesBlocked: 0`。
- **零网络/零依赖/确定性**：无墙钟、无随机、无 API Key、无网络；时间只用账本 `recorded_sim_time` 逻辑时钟与确定性哈希。
- **血缘只降不升**：习惯化折叠节点 `sourceTag = deriveSourceTag(inputs, { cap: 'NREM_ABSTRACT' })`；事件原始 `sourceTag` 不变。
- **默认 L1 兼容**：`materializeL1` 不传 `writeSide` 时保持 M0.1.6-1 的最小同 scope 连续块规则与原有 `computeL1Hash` 输出不变；传 `writeSide` 才启用 `EventBoundarySegmenter` 与写侧标注。

## 2. 数据流

```mermaid
flowchart LR
  WAL["固定账本事件流（seq 升序）"] --> EB["EventBoundarySegmenter<br/>scope/tool/jaccard/supersession 边界"]
  WAL --> PEG["PredictionErrorGate<br/>预测误差 -> encoding_gain 调制"]
  WAL --> PS["PatternSeparator<br/>ctx_<12hex> 上下文签名"]
  WAL --> SG["SpacetimeGridEncoder<br/>多尺度逻辑时间格 + seq + ctx"]
  WAL --> HS["HabituationSensitizationFilter<br/>重复折叠计数+首末引用 / 红线敏感化"]
  EB --> L1["L1 情景块（opt-in writeSide）<br/>grid.episodeIndex/boundaryReasons/spacetime"]
  PEG --> AN["事件写侧标注（只读）"]
  PS --> AN
  SG --> AN
  HS --> AN
  L1 --> H["LsmSnapshotManager（opt-in writeSide）"]
  AN -.不改变落盘.-> WAL
```

## 3. 模块契约

### 3.1 `EventBoundarySegmenter`（EXP-08）

- 类 `EventBoundarySegmenter({ jaccardThreshold = 0.5 })` 与函数 `segmentEventBlocks(events, options)`。
- schema：`event-boundary-segmenter/v1`；输入先按 `(seq, id)` 排序，输入顺序不影响结果，空数组返回 0 块。
- 特征复用 `event-structure.js` 的 `extractEventSignature`、`jaccardSimilarity`、`computeSimHash64`。
- 边界原因（相邻事件触发任一即开新块）：
  - `scope_change`：`(project_id, branch_id, perspective_id)` 变化；
  - `tool_kind_shift`：`toolKind` 变化（`user_narrative` / `tool_output` / `tool_outcome` / `tool_failure` / `redline`）；
  - `supersession`：当前事件 `supersedesIds` 非空；
  - `jaccard_distance`：无其他原因且相邻特征集合 Jaccard 相似度 `< jaccardThreshold`；
  - 首个事件块的 `boundaryReasons = ['stream_start']`。
- 输出：`episodes[]`（`episodeIndex/scope/seqFrom/seqTo/eventIds/eventCount/simHash/toolKinds/boundaryReasons`）与 `boundaries[]`（`afterSeq/beforeSeq/reasons/jaccardSimilarity/scopeChanged`）。所有账本事件恰好归属一个块。

### 3.2 `PredictionErrorGate`（EXP-08）

- 类 `PredictionErrorGate(config)`，方法 `evaluate(event, priorEvents)` 与 `applyToDraft(draft, priorEvents)`。
- 先验范围：同三重 scope、`seq` 更小，按 `seq` 取最近 `historyWindow`（默认 16）条；`expectedSimilarity = max Jaccard(当前特征, 先验特征)`，无先验时为 0。
- 预测误差：`predictionError = round4(clamp01(1 - expectedSimilarity))`；结构信号下限：`failure_episode` >= 0.75，`supersedesIds` 非空 >= 0.85，`redline`/`SYSTEM_REDLINE` = 1。
- 门控仅调 `encoding_gain`：`multiplier = 1 + predictionErrorAlpha * (2 * predictionError - 1)`（`predictionErrorAlpha` 默认 0.25，范围 `[0.75, 1.25]`）；`recommendedEncodingGain = round4(clamp01(baseEncodingGain * multiplier))`，`baseEncodingGain` 取事件 `encoding_gain`，缺失时 0.5。
- 输出 schema `prediction-error-gate/v1`，字段含 `writeAllowed: true`、`ledgerWriteBlocked: false`、`decision: 'write'`、`modulationScope: 'encoding_gain_only'`、`priorComparableCount`、`expectedSimilarity`、`predictionError`、`protectedSignal`、`baseEncodingGain`、`encodingGainMultiplier`、`recommendedEncodingGain`、`reason`。
- `applyToDraft` 返回新草稿（仅替换 `encoding_gain`，正文/稀疏键/scope/provenance 不变）与决策；Kill 回归测试断言低增益/高误差草稿仍全部追加到 `EventLog`，不得出现落盘丢失。

### 3.3 `PatternSeparator`（EXP-08）

- `extractWriteSideContext(event)`：上下文键 = 三重 scope（可选 `scope.env_tags` 参与哈希）；`contextDiscriminator = 'ctx_' + sha256(scopeKey)[:12]`。
- `PatternSeparator.separate(event)` 输出 schema `pattern-separator/v1`：
  - `baseSignature = 'pbase_' + sha256({contextIndependent:true, kind, sparseKeys})[:16]`（上下文无关，用于对照）；
  - `patternSignature = 'psep_' + sha256({contextDiscriminator, scopeKey, kind, sparseKeys})[:16]`（上下文区分）；
  - `injectedSparseKey = contextDiscriminator`。
- `injectPatternContext(draft)`：返回新草稿，向 `sparseKeys` 幂等注入 `ctx_<12hex>`，不改正文、不改原草稿；写入期可用于区分同词面跨语境线索。
- 在 L1 写侧标注与 `dual-view` 对照中用于构造成对签名碰撞指标；不接入默认召回。

### 3.4 `SpacetimeGridEncoder`（EXP-13）

- `encode(event)` 输出 schema `spacetime-grid/v1`，使用 `recorded_sim_time` 的逻辑毫秒时间，默认尺度 `[60000, 300000, 3600000, 86400000]` ms。
- 字段：`logicalTimeMs`、`timeCells[] = {scaleMs, index, cell}`、`seqCell`、`contextDiscriminator`、`coordinate = 'sp:<ctx>:<seq>:<time cells>'`、`gridHash = sha256(coordinate)`。
- `encodeAll(events)` 输出 `gridSetHash`，输入顺序不影响结果。opt-in `materializeL1` 把块首/末事件坐标、`gridHash` 写入 `grid.spacetime`，并在每个事件写侧标注保留完整坐标对象。

### 3.5 `HabituationSensitizationFilter`（EXP-13）

- `evaluateAll(events)` 按 `(scopeKey, contentFingerprint)` 分组；`contentFingerprint = sha256({kind, normalizedContent, sortedSparseKeys})`。
- 动作：
  - `neutral`：未达到重复阈值（`habituationThreshold` 默认 2），乘数 1；
  - `habituate`：非保护信号且 `repetitionCount >= threshold`，`multiplier = max(habituationFloor, 1 - habituationDecay * (count - threshold + 1))`（默认 floor 0.5、decay 0.15），仍保留事件；
  - `sensitize`：保护信号（`redline` / `SYSTEM_REDLINE` / `failure_episode` / 带 `supersedesIds`），乘数 `1 + sensitizationBoost`（默认 1.15），从不习惯化。
- 折叠节点 schema `habituation-sensitization/v1` 的 `folds[]`：每条重复组均含 `foldId`、`scope`、`contextKey`、`contentFingerprint`、`count`、`firstRef {eventId, seq}`、`lastRef {eventId, seq}`、完整 `eventIds`、`protected`、`sourceTag`（封顶 `NREM_ABSTRACT`）。
- 指标：`inputCount/neutralCount/habituatedCount/sensitizedCount/foldCount/ledgerDeletes: 0/writesBlocked: 0`。

### 3.6 `runWriteSidePipeline` 总流水线

- 输入 `{ events, config }`，输出 schema `write-side-pipeline/v1`，按 `seq` 顺序为每个事件生成只读标注：`contextDiscriminator/patternSignature/baseSignature/injectedSparseKey`、`spacetime`、`gateDecision`、`habituation`、`combinedEncodingGain = clamp01(recommendedEncodingGain * sensitivityMultiplier)`，固定 `writeAllowed: true`、`ledgerWriteBlocked: false`。
- 输出 `blocks[]`（与 `EventBoundarySegmenter` 对齐，附 `spacetimeFrom/To`、`gridHash`、`patternSetHash`）、`habituation.folds[]` 与 `metrics { inputEventCount, retainedEventCount, blockedWriteCount: 0, criticalFactOmissionCount: 0, criticalFactOmissionRate: 0, episodeCount, boundaryCount, habituatedCount, sensitizedCount, foldCount }`，并给出确定性 `pipelineHash`。
- 配置 `normalizeWriteSideConfig`：未知键报错；`jaccardThreshold ∈ [0,1]`；`historyWindow`/`habituationThreshold` 正整数；`predictionErrorAlpha`/`habituationDecay`/`habituationFloor`/`sensitizationBoost ∈ [0,1]`；`gridScalesMs` 正整数去重升序。

## 4. L1 与快照接线

- `materializeL1({ events, writeSide: {} })`：使用 `runWriteSidePipeline` 的块与标注；块 `grid` 追加 `episodeIndex/boundaryReasons/simHash/patternSetHash/spacetime {contextDiscriminator, coordinateFrom, coordinateTo, gridHash, scalesMs}`；事件记录追加 `writeSide` 只读标注；`blockId` 随内容寻址变化。
- `LsmSnapshotManager({ writeSide })` / `runMinimalSleepCycle({ writeSide })` / `rebuildLsmSnapshot({ writeSide })` 透传配置；`writeSide` 默认 `null` 时 L1–L3 与快照哈希与 M0.1.6-1 完全一致。开启后快照仍满足重放一致、失效检测、账本只读与原子切换。
- 硬卸载：写侧配置不引入任何账本字段或模块注册；`excludeDerivedBy` 语义不变。

## 5. 验收与测试映射

| 验收项 | 实现/测试 |
|---|---|
| 门控不阻断落盘（Kill 回归） | `tests/write-side.test.js`：`PredictionErrorGate ... never blocks ledger append` 断言 `writeAllowed=true`、`ledgerWriteBlocked=false`、低增益/高误差仍全部 append |
| 情景块边界确定性、可重放 | `EventBoundarySegmenter` 正反序相等、边界原因覆盖、事件全覆盖 |
| 时空坐标确定性 | `SpacetimeGridEncoder` 同事件同坐标、不同逻辑时间不同坐标、正反序 `gridSetHash` 相等 |
| 模式分离上下文签名 | 同 sparseKeys 跨 context 得到不同 `patternSignature`、`baseSignature` 相同；注入幂等且不改正文/原草稿 |
| 习惯化折叠保留计数与首末引用 | `HabituationSensitizationFilter`：重复组 `count === eventIds.length`、`firstRef/lastRef` 正确、红线 `sensitize`、`ledgerDeletes=0` |
| 写侧 L1/快照 | `materializeL1({ writeSide })` 与 `LsmSnapshotManager({ writeSide })` 重放一致、有效、账本字节不变；默认 L1/快照不变 |
| 默认主干零变化 | 默认 `selfcheck:mock` / `struct:ablation` 不变量与通过数不变；写侧流水线不写运行时账本 |
| 串味成对指标 | `scripts/run-dual-view-ablation.mjs` 在独立 `dual-view` 池逐场景输出 baseline/write-side 签名碰撞成对指标 |

## 6. 独立 `dual-view` 池 mock 对照（2026-12-30，如实记录）

运行：`npm run dualview:ablation`（默认 `--instances 2`，12 实例：S1 2、S2 2、S3 standard 2 + hard 2、X1 2、X2 2）。

- 运行指纹：`R:95d575d5 | L1.0 | D:6d63c1a7 | K1.0 | E(B2.1/S1.4)`（脚本内 manifest；governance 全臂自检 `R:b0f3808d` 因 arms/extra 不同而不同）。
- 默认主干 `Neuro-Exp`：134/144（93.1%，S3 hard 2/7×2），与 M0.1.6-1 一致；在线召回行为差 0pp。
- 写侧只读诊断（12/12 场景）：
  - 事件保留 `244/244`，`blockedWriteCount = 0`，`criticalFactOmissionCount = 0`，所有事件 `writeAllowed = true`；
  - 习惯化/敏感化：折叠组 22，习惯化事件 42，敏感化事件 10，全部折叠组 `count === eventIds.length` 且首末引用匹配；
  - L1 块数（默认 scope-run -> write-side event-boundary）：S1 1 -> 14、S2 10 -> 19、S3 1 -> 4、X1 1 -> 6、X2 1 -> 6（按实例同构，2 例合计）；写侧 L1 与快照重放一致、有效、账本只读 12/12；
  - 成对签名碰撞指标：跨语境可配对 40 对中 baseline 碰撞 10 对（0.25）-> write-side 碰撞 0 对（0.00），`deltaPp = -25`；同语境可配对 200 对中 baseline 与 write-side 均碰撞 10 对（0.05 -> 0.05，不变）。该指标只衡量 `PatternSeparator` 注入上下文签名后的离线 sparseKeys 签名碰撞代理，不是在线召回串味率；在线召回未接入写侧模块，串味率与通过率均未变。
  - 工程不变量 12/12，`fetch` 拦截 0。
- 诚实限制：mock/离线结果只证明模块确定性、门控不阻断落盘、边界/坐标/签名/折叠结构与快照重放等工程性质；不证明真实 LLM 下的记忆收益、机制效力或 Gate 0.1 通过；`EXP-09`～`EXP-30` 仍为 `planned`。
