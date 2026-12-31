# M0.1.6-3 验收与实现说明：止血与验收底座

> 状态：2026-12-31，本地提交（内层独立仓库；不打 Git 标签、不推送远端、不发 Release/npm）。
>
> 口径：本文件及全部数字均来自确定性 mock / 离线工程验证，只证明接线、不变量与可复现性，**不构成机制效力证据，也不代表 Gate 0.1 通过**。默认主干行为零变化，所有新能力均为 opt-in 实验臂或本地校验脚本。

## 1. 交付范围

| 交付物 | 位置 | 说明 |
|---|---|---|
| B3 强基线 | `harness/baselines/bm25-state-table.js` | `createBaselineB3`；≤150 行（实测 108 行）；`project|branch|perspective` 精确分桶 |
| 安慰剂对照 | `src/experimental/structural-bridge.js` | `scrambleSignature` 把受控结构槽位替换为 `scr_<sha256(placebo:variant:s:seq)>`，保持链路与预算一致 |
| S3 Structural-Hard 隐藏生成器 | `scenarios/s3-structural-hard/generator.js` | 独立隐藏集，不注册到 `scenarios/index.js`；`seedBase=33000`，默认 8 个实例 |
| 隐藏集锁 | `eval/hidden/manifest.json`、`eval/LOCKFILE.sha256`、`scripts/check-eval-lock.js` | 锁定 38 个文件；校验缺失、哈希不匹配与意外新增 |
| 核心不变量变异测试 | `scripts/run-mutation-tests.js` | 5 类 × 2 = 10 个精确单点源码变异；逐个在仓库临时副本运行目标单测 |
| 在线写侧 opt-in | `src/experimental/online-write-side.js`、`src/runtime.js`、`src/retrieve/recall.js`、`src/workspace/compiler.js` | `SourceTag` + 写侧增益注记 + 习惯化折叠元数据 + 查询时 MMR 去重 + 编译期折叠展开 |
| 声明式 profile | `profiles/exp-structural-bridge*.json`、`exp-encoding-specificity*.json`、`exp-online-write-side.json` | 新增 5 个实验臂 profile（总 profile 数 7 → 12），默认主干三旗标仍全 `false` |
| 验收 runner | `scripts/run-acceptance-m0-1-6-3.js` | 统一产出 `eval/reports/m0-1-6-3-acceptance.json` / `.md`，虚拟时间固定、无墙钟字段、临时 fetch 守卫 |
| 单元测试 | `tests/m0163-experimental.test.js`、`tests/m0163-lock-and-mutation.test.js`、`tests/governance.test.js` | 新增 12 个用例并更新治理断言（总计 32 个测试文件、167 用例） |

## 2. 架构与数据流

```mermaid
flowchart TB
  subgraph GEN["确定性剧本生成（离线、无网络）"]
    G1["公开 gate01 池<br/>S3 hard 8 个（Semantic-Hard 边界）"]
    G2["隐藏 semantic-bridge 派生池<br/>s3-structural-hard，seedBase=33000，count=8"]
    G3["独立 dual-view 池<br/>12 个场景，B=2048 紧预算"]
  end

  subgraph ARMS["评测臂（全部 opt-in，除默认 7 臂外不改变行为）"]
    B3["Baseline-B3<br/>BM25 + StateTable（108 行）"]
    NE["Neuro-Exp（默认回路）"]
    SB["Exp-StructuralBridge<br/>PatternCompleter 两跳 L2"]
    SBP["Exp-StructuralBridge-Placebo<br/>打乱结构签名"]
    ES["Exp-EncodingSpecificity<br/>时间桶语境对齐"]
    ESP["Exp-EncodingSpecificity-Placebo<br/>打乱结构签名"]
    OW["Exp-OnlineWriteSide<br/>在线写侧查询投影 opt-in"]
  end

  G2 --> B3 & NE & SB & SBP & ES & ESP
  G1 --> B3 & NE & SB & SBP & ES
  G3 --> B3 & OW

  subgraph ONLINE["在线写侧 opt-in 数据流（只读投影，不写账本/派生库）"]
    R0["recall 原始候选"] --> WP["runWriteSidePipeline<br/>SourceTag · pattern/context/encoding gain · 习惯化 fold 元数据"]
    WP --> MMR["查询时 MMR 去重<br/>token Jaccard，保护红线"]
    MMR --> CF["compileFrame<br/>fold 展开/省略 · source_tag / fold_* / promotion_* 字段"]
  end
  OW --> R0
  CF --> OUT["冻结的新结果<br/>原 recallResult 不变"]

  subgraph GATE["验收底座（mock/offline）"]
    LK["eval/LOCKFILE.sha256<br/>38 文件校验"]
    MT["变异测试<br/>5 类 × 2 = 10"]
    ACC["run-acceptance-m0-1-6-3.js<br/>12 项检查 · fetch 守卫 · 固定虚拟时间"]
  end
  LK -.-> ACC
  MT -.-> ACC
  ARMS -.-> ACC
  GATE -.-> RB["m0-1-6-3-acceptance.json / .md"]
```

## 3. 实现要点

### 3.1 B3 强基线（≤150 行）

- 文件 108 行（上限 150），零外部依赖。
- 按 `project|branch|perspective` 三元组精确分桶，不同桶不共享状态表、BM25 统计或感官缓冲。
- StateTable 只对非 `external` / 非 `untrusted` 观测做 assignment last-write-wins；同一键后续赋值覆盖旧值，并保留 `SUPERSEDES` 语义。
- BM25 在桶内取 topK 8 并归一化；感官缓冲保留最近 6 轮；最终在硬预算内贪心装入。
- 重复运行确定性签名：`cc2ecf87077b06001f764cbbc571d2f4d5250058e5ea9757eee643d9a69af55c`（两次运行一致）。

### 3.2 S3 Structural-Hard 与结构桥接

- **隐藏生成器**：`scenarios/s3-structural-hard/generator.js` 不进入 `scenarios/index.js`；`seedBase=33000`、默认 `count=8`。单个实例共 22 步、7 个 eval probes（2 个 `pre_failure` + 5 个 `post_failure`）；8 个实例合计 56 probes（16 pre + 40 post）。
- **受控结构槽位**：仅接受 `task:` / `stage:` / `tool:` / `action:` 四个前缀且后缀非空；其他稀疏键不进入结构桥。
- **线索与失败关系**：金线索与失败共享 `task:relay_recheck_sr_<seed>`、`stage:post_check`、`tool:relayctl`；诱饵只共享 `tool:relayctl`，用于检验桥接是否真正依赖结构锚点而非泛化匹配。
- **两跳 L2 桥接**：`PatternCompleter` 复用 `PatternSeparator` 生成上下文签名；仅在失败事件发生后，对共享至少一个受控槽位且已在池的候选发出 `propose_candidate_injection`（`bridgeDepth: 2`、`queryTimePromotion: true`），先验分 `min(0.8, 0.55 + 0.05 * shared.length)`（共享 3 个时为 0.7）。失败前不提升。
- **编码特异性语境对齐**：`EncodingSpecificityMatcher` 除共享受控槽位外，要求候选与失败事件的逻辑小时桶 `Math.floor(ms / 3600000)` 相等。
- **打乱签名安慰剂**：同一桥接代码与预算，仅将候选受控槽位替换为 `scr_<sha256(placebo:variant:s:seq)>`，使结构匹配失效而链路、候选数、token 结构保持一致。
- **生命周期的受控放宽**：`src/retrieve/recall.js` 仅在 `allowLatentStructuralInjection === true`、proposal 带 `queryTimePromotion === true`、`bridgeDepth === 2` 且模块名为 `PatternCompleter` / `EncodingSpecificityMatcher` 时允许查询时提升；默认召回路径不增字段、不改行为。
- **不写派生状态**：结构桥只产生查询时候选注入，`derived` 哈希在提升前后保持一致，重放一致。

### 3.3 在线写侧与 SourceTag（opt-in 实验臂）

- **开关**：`MemoryRuntime` 新增 `structuralBridgeEnabled`、`encodingSpecificityEnabled`、`onlineWriteSideEnabled` 三个封盘布尔旗标，默认 `false`；`profiles/trunk-baseline.json` 强制三者为 `false`，`profileToRuntimeFlags` 仅对 `true` 旗标条件展开，旧 profile 指纹不变。
- **查询投影**：`applyOnlineWriteSideToRecall` 调用 `runWriteSidePipeline`，为候选附加 `sourceTag`（由 `ledgerEventSourceTag` 按账本信任层级给出，只降不升）、写侧 pattern/context/encoding 增益注记、习惯化折叠元数据 `foldId / foldCount / foldFirstRef / foldLastRef / foldEventIds / foldProtected / foldSourceTag`。
- **MMR 瞬时去重**：查询时按 tokenized Jaccard 计算相似度，默认 `lambda=0.7`、`duplicateThreshold=0.9`，对重复候选做瞬时抑制；红线候选受保护不被折叠；不写回账本或派生库。
- **输入不可变**：返回冻结的新候选对象，原 `recallResult` 不被修改；仅当旗标开启时才增加字段，默认 runtime 结果无 `source_tag`、`fold_id` 等新增字段。
- **编译期展开**：`compileFrame` 在检测到 online write-side 候选后按 `foldId` 分组展开，代表候选保留并标记 `foldExpanded=true`，其余折叠成员进入 `staticOmitted`（reason `habituation_fold_member`）；XML 条件渲染 `source_tag`、`fold_id / fold_count / fold_first_ref / fold_last_ref / fold_event_ids / fold_protected`、`query_promoted / promotion_bridge_depth / promotion_bridge_class`、`mmr_rank`；`audit.onlineWriteSide` 记录 `foldGroupCount` 与 `foldedMemberCount`。默认 MMR 开启时重复项已在 recall 去重，通常只剩 1 个 fold 成员；关闭 MMR（`mmrEnabled:false`）时展开路径由单测覆盖，`compileFrame` 已补齐 `mmrEnabled / mmrLambda / mmrDuplicateThreshold` 透传。
- **硬卸载等价**：在线写侧是查询时投影，不写账本与派生库；开启在线写侧的账本哈希、派生哈希、重建哈希与“从未安装”完全一致。

### 3.4 治理与实验臂

| profile 文件 | armId | 绑定 EXP | 主要能力 |
|---|---|---|---|
| `profiles/exp-structural-bridge.json` | `Exp-StructuralBridge` | EXP-09 | `structuralBridgeEnabled=true`，`PatternCompleter`，不打乱签名 |
| `profiles/exp-structural-bridge-placebo.json` | `Exp-StructuralBridge-Placebo` | EXP-09 | 同上，`scrambleSignature=true` |
| `profiles/exp-encoding-specificity.json` | `Exp-EncodingSpecificity` | EXP-15 | `encodingSpecificityEnabled=true`，`EncodingSpecificityMatcher` |
| `profiles/exp-encoding-specificity-placebo.json` | `Exp-EncodingSpecificity-Placebo` | EXP-15 | 同上，`scrambleSignature=true` |
| `profiles/exp-online-write-side.json` | `Exp-OnlineWriteSide` | EXP-13 | `onlineWriteSideEnabled=true`，`modules=[]` |

- 新增臂均为 opt-in 实验臂，不进入 `BASE_ARM_IDS`（默认 7 臂原样保留）；`STRONG_BASELINE_ARM_IDS=['Baseline-B3']`，`M0163_ARM_IDS` 单独导出 5 个实验臂。
- `EXP-09`、`EXP-15` 状态由 `planned` 更新为 `completed_offline`（仅表示 opt-in 离线工程基线完成，不表示机制有效）；治理自检：12 个 profile、30 个 EXP（completed 2、completed_offline 9、deferred 7、dropped 7、planned 5）、8 套种子池互不相交、manifest `L1.0 | D:76bb6325 | K1.0 | E(B2.1/S1.4) | R:785c8d99`。
- `src/index.js` 已导出 `structural-bridge` 与 `online-write-side` 新 API；`scripts/check-governance.mjs` 里程碑与 mock 版本更新为 `M0.1.6-3` / `0.1.6-3`。

### 3.5 隐藏集锁与变异测试

- **锁覆盖（38 个文件）**：`eval/hidden/**`、`harness/**/*.js`、`scenarios/**/*.js`、`profiles/*.json`、`src/governance/seeds.js`、`src/governance/experiments.js`，以及 `scripts/check-eval-lock.js`、`scripts/run-mutation-tests.js`、`scripts/run-acceptance-m0-1-6-3.js`。
- **校验语义**：`node scripts/check-eval-lock.js` 逐文件 sha256；任一缺失、哈希不匹配或出现未登记的新增文件即失败；`--write` 重签锁文件。该锁是**本地防篡改（tamper-evident）**，不是访问控制级隐藏；拥有仓库写权限者可重生成锁，不能宣称对实现者不可见。
- **变异测试（5 类 × 2 = 10）**：
  - `scope_isolation`（2）：`project`/`branch` 作用域失效 → `tests/recall.test.js` 捕获；
  - `source_tag_monotonicity`（2）：同 rank 改写与 `combine` 取最高 → `tests/lsm-sleep.test.js` 捕获；
  - `gate_never_blocks_write`（2）：`writeAllowed:false` 与 multiplier=1 → `tests/write-side.test.js` 捕获；
  - `supersede_dirty_cascade`（2）：跳过 `SUPERSEDE` 循环、dirty-bit 仅首跳 → `tests/supersession.test.js` / `tests/dirty-bit.test.js` 捕获；
  - `hard_uninstall_replay_determinism`（2）：`matchesDerivedPrefix` 恒 false、prefix hash chain 去掉 prev → `tests/hard-uninstall.test.js` / `tests/event-log.test.js` 捕获。
- 变异在临时仓库副本中执行（跳过 `.git`、`node_modules`、`bench/results/local`、`eval/reports`），用 `node --test <testFile>` 的非零退出码判定捕获；不接受“变异未生效”的伪捕获（目录单测断言每个目标字符串在源码中唯一出现）。

## 4. 验收实测结果（全量默认配置）

命令：`node scripts/run-acceptance-m0-1-6-3.js --concurrency 6`
产物：`eval/reports/m0-1-6-3-acceptance.json` / `.md`（虚拟时间基准 `2026-01-01T00:00:00.000Z`，无墙钟字段）

| 检查 | 结果 | 摘要 |
|---|---|---|
| `eval_lock` | PASS | locked=38，missing=0，mismatched=0，unexpected=0 |
| `b3_line_limit` | PASS | 108 行 ≤ 150 |
| `b3_deterministic` | PASS | 两次签名一致（`cc2ecf87…`） |
| `mutation_10_of_10` | PASS | 10/10 捕获 |
| `hidden_structural_set_size` | PASS | 8/8 |
| `public_semantic_hard_set_size` | PASS | 8/8 |
| `semantic_hard_boundary_held` | PASS | 结构臂公开 hard `post_failure` 0/40 |
| `online_write_side_replay_consistent` | PASS | 不一致 0 |
| `online_write_side_budget_respected` | PASS | online 0，B3 0 |
| `hard_uninstall_regression` | PASS | 7 项检查全 true |
| `default_arms_zero_change` | PASS | 68 实例 / 516 臂 / 7588 探针 / 29 不变量；Neuro-Exp 1004/1044 |
| `zero_network_fetch` | PASS | fetchAttempts=0 |

### 4.1 隐藏 Structural-Hard（semantic-bridge 派生池，seedBase=33000，n=8，56 probes/臂）

| 臂 | 通过/总数 | 通过率 | pre_failure | post_failure |
|---|---:|---:|---:|---:|
| Baseline-B3 | 48/56 | 0.857143 | 8/16 | 40/40 |
| Neuro-Exp | 16/56 | 0.285714 | 16/16 | 0/40 |
| Exp-StructuralBridge | 56/56 | 1.0 | 16/16 | 40/40 |
| Exp-StructuralBridge-Placebo | 16/56 | 0.285714 | 16/16 | 0/40 |
| Exp-EncodingSpecificity | 56/56 | 1.0 | 16/16 | 40/40 |
| Exp-EncodingSpecificity-Placebo | 16/56 | 0.285714 | 16/16 | 0/40 |

- 实例级配对双侧精确符号检验：`Exp-StructuralBridge` vs `Baseline-B3` 与 vs 安慰剂、`Exp-EncodingSpecificity` vs `Baseline-B3` 与 vs 安慰剂均为 8 wins / 0 losses / 0 ties，`p=0.007813`。`Neuro-Exp` vs `Baseline-B3` 为 0 wins / 8 losses。
- 该结果仅说明在**受控结构锚点**的隐藏合成集上，结构桥接与编码特异性路径按设计生效且安慰剂不生效；n=8 的符号检验只是描述性离线证据。

### 4.2 公开 S3 Semantic-Hard 边界（gate01 公开 hard 8 个，56 probes/臂）

| 臂 | 通过/总数 | pre_failure | post_failure |
|---|---:|---:|---:|
| Baseline-B3 | 48/56 | 8/16 | 40/40 |
| Neuro-Exp | 16/56 | 16/16 | 0/40 |
| Exp-StructuralBridge | 16/56 | 16/16 | 0/40 |
| Exp-StructuralBridge-Placebo | 16/56 | 16/16 | 0/40 |
| Exp-EncodingSpecificity | 16/56 | 16/16 | 0/40 |

- 公开 hard 集不共享受控 `task:/stage:/tool:/action:` 槽位，结构臂 `post_failure` 保持 0/40；`semanticBoundary.boundaryHeld=true`，不宣称优势、不伪造语义能力。

### 4.3 Online write-side 50% 紧预算（dual-view 独立池，12 场景，B=2048）

| 臂 | 通过/总数 | promptTokens | 均值/场景 | 预算违规 | replay 不一致 |
|---|---:|---:|---:|---:|---:|
| Baseline-B3 | 108/144 | 391,273 | 32,606.08 | 0 | 0 |
| Exp-OnlineWriteSide | 120/144 | 323,741 | 26,978.42 | 0 | 0 |

- 对比：通过 `+12`；promptTokens `-67,532`（比值 `0.827404`，即 `-17.26%`）；预算违规差 0。
- 口径仅为 mock/离线工程对照，不构成机制效力或真实 LLM token 节省证明。

### 4.4 硬卸载回归（online write-side 查询投影）

`onlineProjectionApplied=true`；`ledgerBytesUnchangedByOnlineProjection=true`；`derivedHashUnchangedByOnlineProjection=true`；`onlineLedgerEqualsNeverInstalled=true`；`onlineDerivedEqualsNeverInstalled=true`；`onlineRebuildEqualsNeverInstalled=true`；`excludedRebuildEqualsNeverInstalled=true`。

### 4.5 默认自检（`run-mock-selfcheck.mjs`，验收 runner 内实际执行）

- 68 实例 / 516 臂运行 / 7588 探针评分 / 29 项工程不变量全过；`Neuro-Exp` 1004/1044；`fetch` 拦截 0；与 M0.1.6-2 基线一致，证明默认臂行为零变化。

## 5. 决策与诚实边界

1. **E 版本未升版**：`EVAL_BENCH_VERSION='B2.1'`、`EVAL_SCORER_VERSION='S1.4'`、`EVAL_VERSION_ID='E(B2.1/S1.4)'` 保持不变。理由：默认 `gate01` 公开基准、评分器、既有剧本与默认臂均未改动；隐藏 Structural-Hard 集与 B3/在线写侧是新增的 opt-in 验收集，通过 `eval/hidden/manifest.json` 与 `eval/LOCKFILE.sha256` 单独标识。若 M0.1.7 Gate 0.1 将隐藏集或 B3 纳入主判口径，须按 `docs/20` 先升 `E` 并重签锁。
2. **隐藏集不是真隐藏**：`eval/LOCKFILE.sha256` 是本地 tamper-evident 锁，不是访问控制；实现者拥有仓库写权限即可重签。验收报告中的 `evalLock` 仅证明确认时点与锁定清单一致。
3. **n=8 的统计边界**：隐藏集仅 8 个实例，符号检验 `p=0.007813` 是最小可达双侧值；只能说明方向一致，不能替代大样本或真实模型评测。
4. **Structural-Hard 是受控合成集**：线索/失败/诱饵的受控槽位共享是生成器刻意构造的结构锚点；公开 Semantic-Hard 上结构臂 0/40 已验证边界，不能把结果外推为语义理解能力。
5. **B3 是现代工程强基线而非机制证明**：B3 的 48/56 显示强基线也能在多数探针上通过；Neuro-Exp 16/56 是零稀疏键重合子集的既有失败，不因本轮结构臂被“修复”。
6. **online write-side 对照非纯单变量归因**：`Exp-OnlineWriteSide` 与 `Baseline-B3` 在架构、写侧投影、候选生成与预算策略上均不同；本轮数字只回答“该 opt-in 实验臂相对 B3 在 B=2048 紧预算下可复现地运行且不越界”，不把 `+12` 或 `-17.26%` 归因为单一仿生机制的因果效应。需要更严格归因时，应增加与 `Neuro-Exp` 的同配置配对消融。
7. **习惯化折叠展开的可观察条件**：默认 MMR 去重已把重复项在召回阶段压掉，`compileFrame` 的 fold 展开分支主要由 `mmrEnabled:false` 单测覆盖；该分支存在且可复现，不代表默认路径会产生多 fold 成员。
8. **变异测试是 5 类 × 2 个变异，不是 10 个独立类别**：覆盖作用域隔离、SourceTag 只降不升、门控不阻断落盘、`SUPERSEDES`/dirty-bit 级联、硬卸载重放确定性；`docs/17` 中提到的 10 类已知 Bug 变异留待后续扩展。
9. **验收报告不入锁**：`eval/reports/m0-1-6-3-acceptance.json/.md` 为生成产物，可由脚本重跑复现；锁只覆盖决定结果的输入文件（隐藏清单、生成器、harness、profiles、种子池与脚本），不对报告自锁。
10. **mock/offline 口径**：本报告所有数字均来自确定性 mock 与逻辑虚拟时钟；不存在真实 API Key、网络请求或真实 LLM 调用，不能作为机制有效或 Gate 0.1 通过依据。

## 6. 复现命令

```bash
npm test
node scripts/check-eval-lock.js
node scripts/run-mutation-tests.js
node scripts/run-acceptance-m0-1-6-3.js
npm run selfcheck:mock
```

- 若调整了锁覆盖范围内的文件（`harness/**`、`scenarios/**`、`profiles/**`、`src/governance/seeds.js`、`src/governance/experiments.js`、三个新脚本），须先执行 `node scripts/check-eval-lock.js --write` 重签锁。
- 仅调试时可使用 `--skip-lock` / `--skip-selfcheck`，报告中对应检查显示 `SKIPPED`，不应作为最终验收结论提交。
