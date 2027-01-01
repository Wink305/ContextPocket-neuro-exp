# M0.1.6-4 验收：FOK 校准、完整侧抑制与多 Agent 事件字段预留

- 状态：已本地提交，未打 Git 标签、未推送远端。
- 证据口径：mock/offline 工程量级验证，不构成机制效力、真实 LLM 收益或 Gate 0.1 通过证明。
- 验收产物：`eval/reports/m0-1-6-4-acceptance.json`、`eval/reports/m0-1-6-4-acceptance.md`；复跑命令 `node scripts/run-acceptance-m0-1-6-4.js`。

## 1. 范围与不变量

| 交付项 | 实现位置 | 入口边界 |
|---|---|---|
| 隐藏集 FOK 校准与弃答收益（`EXP-10`） | `src/workspace/fok.js` | 只读离线评估器；`computeFokSignals` 不读标签；默认主干 `fokEnabled=false` |
| 完整 MMR 瞬时侧抑制（`EXP-17`） | `src/experimental/lateral-inhibition.js`、`src/experimental/online-write-side.js` | 显式 `lateralInhibitionEnabled:true`；查询时只读投影、零写回；legacy MMR 路径保持 M0.1.6-3 行为 |
| 多 Agent / 双时间可选字段预留（`memory-event/v1`） | `src/schema/event.js`、`src/store/event-log.js`、`src/runtime.js` | 可选扩展头与确定性默认值；仅 schema/持久化预留，不做可见性过滤或租约调度 |

全局不变量保持：

- 默认在线主干、默认 7 臂、公开剧本、评分器、隐藏集生成器与 profile 集（12 个）不变。
- `EVAL_BENCH_VERSION='B2.1'`、`EVAL_SCORER_VERSION='S1.4'`、`EVAL_VERSION_ID='E(B2.1/S1.4)'`、`LEDGER_VERSION='L1.0'`、`KERNEL_CONTRACT_ID='K1.0'` 不变；`D=76bb6325` 不变。
- 本里程碑更新 `scripts/check-governance.mjs` 的里程碑与 mock 版本为 `M0.1.6-4` / `0.1.6-4`，运行指纹由 `R:785c8d99` 变为 `R:e05888fa`；`E` 不升版，原因是未改评分器、公开剧本与默认臂。
- 隐藏集锁仍覆盖 38 个文件；因 `harness/scenario-runner.js` 增加只读 FOK 分数附带字段、`src/governance/experiments.js` 更新状态，已按流程重签 `eval/LOCKFILE.sha256`。锁是本地防漂移而非访问控制。

## 2. FOK 校准与弃答收益

`src/workspace/fok.js` 新增：

- `computeFokCalibration(samples, {binCount})`：样本为 `{score, correct|passed}`；输出 `fok-calibration/v1`，包含均值置信、均值准确、等宽分箱可靠性曲线、ECE（`sum (n_b/N)*|mean_conf_b - mean_acc_b|`）与 Brier（`mean (score - y)^2`）。
- `resolveFokAbstentionThreshold(policy)`：由成本矩阵推导 Bayes 风险阈值 `(costWrong - costAbstain)/(rewardCorrect + costWrong)`；默认 `rewardCorrect=1 / costWrong=2 / costAbstain=0`，阈值为 `0.6667`。
- `computeFokAbstention(samples, policy)`：输出覆盖率、弃答率、已答准确率、过度弃答率、策略效用、全答效用与弃答收益；`threshold` 可显式覆盖。
- `evaluateFokCalibration`：组合校准与弃答评估，报告 schema `fok-calibration-report/v1`。

隐藏集结果（隐藏 Structural-Hard，`seedBase=33000`，8 实例，56 probes，`Neuro-FOK`）：

| 指标 | 实测 |
|---|---|
| 样本/探针 | 56 / 56 |
| 档位计数 | `high 8 / medium 17 / low 31` |
| 均值置信 / 均值准确 | `0.3819 / 0.2857` |
| ECE | `0.2896` |
| Brier | `0.1817` |
| 弃答阈值 | `0.6667`（成本矩阵推导，未在隐藏集上扫参） |
| 覆盖率 / 弃答率 | `0.1429 / 0.8571`（8 答 / 48 弃） |
| 已答准确率 | `1.0` |
| 过度弃答率 | `0.5`（16 条本来答对的样本中 8 条被弃答） |
| 策略效用 / 全答效用 / 弃答收益 | `8 / -64 / 72` |
| 重复计算签名 | `cb11a5a2498ef56c`（两次完全一致） |

口径说明：该结果只证明校准与弃答评估器可复算、隐藏集结果可复现。实际上 FOK 分数在当前隐藏集上明显不校准（ECE `0.2896`、均值置信高于均值准确），固定阈值 `0.6667` 只覆盖 8/56 探针且过度弃答率 `0.5`；弃答收益为正来自“错答成本=2”的成本设定与末段 8 个高分探针恰好全对，不能外推为通用收益或真实模型收益。校准拟合/校准映射与在线弃答门控未接入默认主干。

## 3. 完整 MMR 瞬时侧抑制

`src/experimental/lateral-inhibition.js` 提供 `LateralInhibitionArbiter` 的确定性实现：

- 多信号相似度：文本 token Jaccard 为主；候选双方同时带 `sparseKeys` 或显式 `key=value` 赋值时按可用权重叠加；纯文本对退化为 token Jaccard，与 legacy MMR 兼容。
- 阈值化侧抑制：`lambda=0.7`、`inhibitThreshold=0.35`、`duplicateThreshold=0.9`；相似度超过 `inhibitThreshold` 才产生按比例放大的抑制项；达到 `duplicateThreshold` 且非保护候选直接抑制并记录最近已选代表。
- 约束保护：`SYSTEM_REDLINE`、`kind=redline`、显式 `protected` 标记，以及带禁止/必须/红线等约束词的 `USER_VERIFIED` 候选不参与重复抑制。
- 只读：输入候选不被修改，输出与 suppressed 均为冻结新对象；不写 `DerivedStore`、journal 或 ledger。

`applyOnlineWriteSideToRecall` 新增显式开关 `lateralInhibitionEnabled`（默认 `false`）与 `mmrInhibitThreshold`（默认 `0.35`，要求不大于 `mmrDuplicateThreshold`）。关闭时走原 M0.1.6-3 legacy 分支，统计字段不增加；开启时返回 `lateralRank/lateralScore/lateralMaxSimilarity/lateralInhibition/lateralProtected` 与兼容的 `mmrRank/mmrScore/mmrMaxSimilarity`，并在 `stats.onlineWriteSide.mmr.lateralInhibition` 写入仲裁统计。

验收实测：

- dual-view 派生候选（3 个实例，预算 2048，20 个候选）：legacy 保留/抑制 `20/0`，full 保留/抑制 `20/0`，full 记录受抑候选 `9`、排名变化 `8`；受保护红线输入/legacy/full `2/2/2`；输入、状态哈希、账本字节与重放一致性全部保持（`allProjectionReadOnly=true`）。
- 合成微夹具（`f1/f2/f3/f4`）：`f2` 为 `f1` 重复被抑制，`f3`（近邻）受抑后低于异质 `f4`，顺序 `f1 > f4 > f3`，`rankShift=1`。
- 未在 dual-view 真实候选上观察到完全重复项，因此 `fullSuppressed=0` 属实测事实；完整重复抑制与约束保护由微夹具与单测覆盖。

## 4. `memory-event/v1` 可选事件字段预留

新增常量与 schema 字段：

- `ACTOR_ROLES=['user','lead_agent','sub_agent','reviewer','system']`、`EVENT_VISIBILITIES=['private_agent','task_lease','team_shared']`、`CONSENT_DOMAINS=['local_only','repo_team','redacted_export']`、`EVENT_EXTENSION_FIELDS`（10 项）。
- `DRAFT_FIELDS` 与 `normalizeEventDraft` 同步接收并可校验：`actorId`（默认 `default_agent`）、`actorRole`（默认 `lead_agent`）、`sessionId`（默认 `s_0`）、`parentSessionId`（默认 `null`）、`visibility`（默认 `team_shared`）、`leaseId`（默认 `null`）、`causalParents`（默认 `[]`；`EventLog.append` 传入上一事件 ID 时默认 `[prevSeqId]`）、`consentDomain`（默认 `local_only`）、`eventTime`（默认 `occurred_sim_time ?? recorded_sim_time`）、`ingestTime`（默认 `recorded_sim_time`）。
- `EventLog` 维护 `lastEventId`，追加时传入 `previousEventId`；`verifyIntegrity` 同步更新。
- `MemoryRuntime.pushTurn` 允许透传上述扩展字段，缺省行为不变。
- 旧版账本行不含扩展字段仍可读取与校验；读取/验证不重写旧字节，旧事件 ID 与派生重放哈希不变。验收中旧形状账本读取、字节不变、新事件因果前驱、默认字段持久化、前缀哈希复现均通过。
- 边界：本轮只预留字段与持久化契约，未实现可见性过滤、任务租约、团队视图、同意域导出控制或冲突合并。

## 5. 默认回归与验证

- `node scripts/run-acceptance-m0-1-6-4.js`：10/10 检查通过；`fetchAttempts=0`。
- 默认 `selfcheck:mock`：68 实例 / 516 臂运行 / 7588 探针 / 29 不变量，`Neuro-Exp` 1004/1044，`fetch` 0；与 M0.1.6-3 基线一致。
- `npm test`：33 个测试文件、172 个用例全过（新增 `tests/m0164-convergence.test.js` 5 个用例）。
- `npm run governance:check`：12 profiles、30 EXP（completed 2、completed_offline 11、deferred 7、dropped 7、planned 3）、八池不相交；`manifest L1.0 | D:76bb6325 | K1.0 | E(B2.1/S1.4) | R:e05888fa`。
- 隐藏集锁：`eval/LOCKFILE.sha256` 38 文件校验通过。

## 6. 诚实限制

- 本里程碑完成的是三项工程交付：校准/弃答评估口径、显式 opt-in 的侧抑制仲裁器、事件字段预留；不代表 FOK 已校准好、侧抑制已在紧预算中胜出、或多 Agent 运行时已可用。
- FOK 校准数据来自 8 个受控合成实例的 mock 探针；56 个样本、单池、单阈值，无真实模型参与，且成本矩阵是人为设定。
- 侧抑制没有做多信号权重的独立消融，也未与 Top-K 截断做新的紧预算头对头；dual-view 派生候选实例仅 3 个，候选规模小。
- `completed_offline` 仍只表示离线工程基线完成；下一步为 M0.1.7 第一轮真实评测与 Gate 0.1 准备，须先按要求确定 `baseURL`/`model`/`apiKeyEnv`、预算与评测口径；若将隐藏集/B3 纳入 Gate 0.1 主判，应先升 `E` 并重签锁。
