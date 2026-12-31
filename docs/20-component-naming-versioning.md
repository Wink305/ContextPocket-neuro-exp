# 组件命名与独立升级治理（Component Naming & Versioning）

文档状态：2026-12-31 设计定稿，待随 M0.1.6-3 接入机检。
定位：`docs/10` 的补充治理文件，复用 RFC-15 的 `subsystem/module@semver` 与分层 Merkle 规则；不新增运行时模块，不改变默认主干、评分器、剧本与既有 `D`/`E`。

## 1. 定稿结论

1. 只保留一套规范主键：沿用 RFC-15 的 `<namespace>/<name>@<MAJOR>.<MINOR>.<PATCH>`；不引入 `cp.*` 第三套体系。`docs/10` 的 `mod.*` 仅作历史别名，不再用于新代码与报告。
2. 组件只覆盖“可独立启用/禁用/版本化/验收/回滚”的单元：`write`、`recall`、`workspace`、`sleep`、`eval`、`baseline`、`gate`、`adapter`（当前仅既有消费者适配器）；宿主机适配器与 `cartridge` 仅在 0.2 解冻后注册。账本、时钟、schema、重放引擎、SourceTag 原语、DerivedStore、BM25/稀疏索引、ProposalArbiter 等内核基础件归 `L`/`K` 协议与 Git 提交，不单列组件 ID；Markdown 规范归 RFC 编号与 Git。
3. 生命周期收敛为四阶段：`alpha → beta → rc → stable`；`canary` 仅表示受限 opt-in 实验臂回归，不是版本阶段，也不代表线上流量灰度；失败通过关闭 profile 开关或 Git 回退处理，不做自动回滚。状态另记 `planned | experimental | active | frozen | deprecated | dropped`。
4. 版本号保持严格三段 semver（与现有 `parseModuleRef` 一致）；阶段写入组件清单/注册表而非版本后缀。机读字段禁止 `v1.0-a` 这类短标签；人类说明可写“组件 0.1.0（beta）”。
5. 不新增 `components.lock.json`：默认主干由 `profiles/trunk-baseline.json`、`runManifest` 与哈希锁定清单（`eval/LOCKFILE.sha256` 落地后）共同约束，避免假锁与职责重叠。
6. 仅派生类组件（`write`/`recall`/`sleep` 中声明了 `derivedLayers` 的模块）进入 `D`/`D_root`；`workspace` 运行期组件只记 `runManifest.components`；`adapter` 运行期组件同样只记 `runManifest.components`；`eval`/`baseline` 与影响评分的 `gate` 组件不进 `D_root`，其改动必须升 `E` 并重签 `eval/LOCKFILE.sha256`；仅 `gate/hygiene_check`、`gate/governance_check` 不影响 `E`。
7. 所有认知/召回/写入模块在 Gate 0.1 通过并进入 trunk 前保持 `0.x.y`；`1.0.0` 只授予通过 L3/L4 反塑料验收并显式晋升的组件，`L1.0`/`K1.0` 契约除外。
8. 不为 `deferred`、0.2/0.3 冻结模块与 `dropped` 模块预分配组件 ID，避免占坑复活。

## 2. 命名格式

规范形式（RFC-15 已实现解析）：`<namespace>/<name>@MAJOR.MINOR.PATCH`

- `namespace` 为 `[a-z][a-z0-9_-]*`，本期取：`write`、`recall`、`workspace`、`sleep`、`eval`、`baseline`、`gate`、`adapter`；`adapter` 当前仅登记既有消费者适配器，宿主机适配器与 `cartridge` 预留但当前不注册。
- `name` 为 `[a-z][a-z0-9_-]*`，小写、直白功能名，必要时加限定词消歧（如 `prediction_error_gain`、`habituation_fold`），不用 `cp.`/`mod.` 前缀、不用 `kind` 与 `domain` 双分类、不用 `MemoryPalace`/`Dream*` 等拟人名。
- 版本严格三段 semver；机器字段只存 `ref`（含版本）与 `stage`、`status` 等独立字段。
- 现有运行时描述符字段 `name`（如 `ContextCueAnchor`）在迁移前保持不变；`ref` 作为治理引用写入清单/profile 扩展字段，禁止静默改运行期 name。
- 旧 `docs/10` 的 `mod.<domain>.<mechanism>@v<major>.<minor>` 自本文件生效起视为历史别名；仅保留映射表：`mod.recall.cue_anchor@v0.1` → `recall/context_cue_anchor@0.1.0`。

## 3. 版本语义与生命周期

### 3.1 版本增量

| 增量 | 条件 | 重放/指纹要求 |
|---|---|---|
| PATCH | 组件内部修复、无接口/默认参数/默认行为变化 | 固定账本重放必须 Bit-exact；派生层不刷新 |
| MINOR | 新增可选能力/字段/参数，旧调用与默认参数不变 | 默认参数下 D/层哈希不变；显式非默认参数才进入指纹 |
| MAJOR | 契约、语义、默认行为变化，或影响默认输出 | 按 RFC-15 刷新本层及下游；非派生组件同步升 E 或治理版本 |

### 3.2 四阶段 stage

| stage | 进入条件 | 可进入默认 trunk |
|---|---|---|
| `alpha` | 组件单测与工程不变量通过；仅实验分支/离线 | 否 |
| `beta` | alpha + 独立种子池或 opt-in 实验臂回归 + 硬卸载回归 + 安慰剂预检 | 否，仅 profile opt-in |
| `rc` | beta + 全量回归、隐藏集/验收门禁预检、文档与迁移说明齐全 | 仅显式晋升评审后 |
| `stable` | 显式晋升并通过对应 Gate/卫生门禁，写入 trunk 启用声明与哈希校验清单 | 是，须显式改 trunk 启用声明/哈希校验清单 |

说明：`stable` 表示发布通道成熟度，不代表 `1.0.0` 契约冻结；0.1.x 认知模块即使进入 trunk 仍保持 `0.x.y`。

### 3.3 状态与通道

- 状态：`planned`（已登记未实现）、`experimental`（已实现但仅离线/opt-in）、`active`（默认主干或默认治理工具）、`frozen`（Gate 前禁止改动/仅登记）、`deprecated`（仅历史复现）、`dropped`（不实现，不占组件 ID）。
- `canary`：仅指“少量 opt-in profile/实验臂运行 `beta`/`rc` 组件并回收失败样本”；与既有 `shadow → canary → candidate → trunk` 对应为：`shadow` ≈ alpha/beta 离线实验，`canary` ≈ 受限 opt-in 回归，`candidate` ≈ rc 待晋升，`trunk` ≈ stable 锁定。不设第二套发布通道。
- 回滚：关闭 profile 开关或 Git 回退，不做自动线上回滚。

## 4. 组件边界与指纹归属

- **内核基础件（不编组件 ID）**：`memory-event/v1` schema/validator、逻辑时钟、canonical JSON/hash、append-only ledger/hash chain、Proposal Journal、PrivacyGate、TrustTier、DerivedStore/replay、稀疏索引、BM25 核心、SUPERSEDES/derived_from 级联、recallHybrid 作用域过滤、ProposalArbiter、SourceTag 原语、RFC-15 分层 Merkle 引擎、profile/seed/EXP 注册加载器、BlobStore、transition-event 与 ConsolidationCandidate IR。变更遵循 `L`/`K` 协议升版与 Git 审查。
- **适配组件**：`adapter/text_llm_consumer` 为既有 `MemoryConsumerAdapter`/`TextLlmAdapter` 接口，归运行期组件；宿主机适配器（`CodexBridgeAdapter`、MCP/IPC、GitHook、BibTeX）在 0.2 解冻前不分配 ID。
- **派生组件**：`write/*`（默认 L1）、`recall/context_cue_anchor`（L1）、`recall/encoding_specificity_matcher`（L1）、`recall/bridge_graph_builder`/`recall/pattern_completer`（L2）、`sleep/lsm_materializer` 与 `sleep/offline_consolidation`（L1-L3）。启用时按 RFC-15 进入对应层与 `D_root`。
- **运行期组件**：`recall/recall_funnel`、`recall/retro_promoter`、`recall/lateral_inhibition`、`workspace/*`。不进入 `D_root`，版本写入 `runManifest.components`。
- **评测/基线组件**：`eval/*`、`baseline/*`。不进入 `D`/`D_root`；任何剧本、评分器、指标、统计检验、公平基线或验收门禁语义变化必须升 `E` 并重签 `eval/LOCKFILE.sha256`；`runManifest.evalComponents` 记录明细版本与哈希。`gate/hygiene_check` 与 `gate/governance_check` 仅工程治理，不升 `E`。
- **依赖声明**：只保留 `requiresKernel`（K1.0）、`ledgerCompat`（L1.0）与静态 `dependsOn` 组件 ID 列表（用于单向因果 DAG 检环）；0.1.x 不实现跨组件 semver 区间求解器。


## 5. 组件注册表（0.1.x 当前有效）
表格字段：`规范引用`、`职责`、`初始版本`、`stage`、`status`、`指纹/E 归属`、`来源/EXP`。既有组件均以 `0.1.0` 作为纳入治理的初始版本；后续按第 3 节规则升级。

### 5.1 write

| 规范引用 | 职责 | 初始版本 | stage | status | 指纹/E 归属 | 来源/EXP |
|---|---|---|---|---|---|---|
| `write/event_boundary_segmenter` | 事件边界切分情景块 | 0.1.0 | beta | experimental | L1 | EXP-08 |
| `write/prediction_error_gain` | 预测误差只调 `encoding_gain`，永不阻断落盘 | 0.1.0 | beta | experimental | L1 | EXP-08 |
| `write/pattern_separator` | 上下文签名与模式分离 | 0.1.0 | beta | experimental | L1 | EXP-08 |
| `write/spacetime_grid_encoder` | 多尺度逻辑时空网格编码 | 0.1.0 | beta | experimental | L1 | EXP-13 |
| `write/habituation_fold` | 高频习惯化折叠与红线域敏感化 | 0.1.0 | beta | experimental | L1 | EXP-13 |
| `write/open_effect_table` | Open-Effect 表与事件结构倒溯 | 0.1.0 | beta | experimental | L1 | EXP-03 |

### 5.2 recall

| 规范引用 | 职责 | 初始版本 | stage | status | 指纹/E 归属 | 来源/EXP |
|---|---|---|---|---|---|---|
| `recall/recall_funnel` | 默认作用域硬过滤 → 稀疏键 → BM25 → 生命周期/时间窗/锚点 → 排序漏斗 | 0.1.0 | stable | active | 运行期（runManifest） | 默认主干 |
| `recall/retro_promoter` | 弱线索倒溯激活（零模型 token） | 0.1.0 | stable | active | 运行期（runManifest） | 默认主干 / RFC-03/04 |
| `recall/context_cue_anchor` | IDF 加权情境线索温和重排，不罚 USER_VERIFIED/红线 | 0.1.0 | beta | experimental | L1 | EXP-04 |
| `recall/offline_lexical_hash_provider` | 离线确定性词法哈希参考 provider，`semanticClaim:false` | 0.1.0 | beta | experimental | vectorProvider 槽 | EXP-06 |
| `recall/encoding_specificity_matcher` | 编码特异性语境对齐（仅 Structural-Hard） | 0.1.0 | alpha | planned | L1 | EXP-15（M0.1.6-3） |
| `recall/bridge_graph_builder` | 离线桥接图与跨情景结构链接（Bridge-IR / CrossEpisodeLinker） | 0.1.0 | alpha | planned | L2 | EXP-09（M0.1.6-3） |
| `recall/pattern_completer` | 在线两跳结构补全与确定性激活扩散 | 0.1.0 | alpha | planned | 运行期（读取 L2） | EXP-09（M0.1.6-3） |
| `recall/lateral_inhibition` | 当次查询 MMR 瞬时侧抑制，零持久写回 | 0.1.0 | alpha | planned | 运行期（零写回） | EXP-17（M0.1.6-4） |

### 5.3 workspace

| 规范引用 | 职责 | 初始版本 | stage | status | 指纹/E 归属 | 来源/EXP |
|---|---|---|---|---|---|---|
| `workspace/goal_tracker` | 分域目标与 AB-AC 恢复 | 0.1.0 | stable | active | 运行期（runManifest） | 默认主干 |
| `workspace/effort_router` | `oracle`/`auto` 路由（`auto` v2 默认、v1 消融） | 0.1.0 | stable | active | 运行期（runManifest） | EXP-01 |
| `workspace/working_memory_compiler` | 硬预算编译、Fail-Safe、感觉缓冲、锚点压缩、最小 S4 仲裁 | 0.1.0 | stable | active | 运行期（runManifest） | 默认主干 |
| `workspace/fok_signal` | 只读 FOK 信号与槽位覆盖统计 | 0.1.0 | stable | active | 运行期（runManifest） | 默认主干 / RFC-05 |
| `workspace/metamemory_renderer` | `<metamemory>` / `<uncertainty_disclosure>` 渲染 | 0.1.0 | stable | active | 运行期（runManifest） | 默认主干 |
| `workspace/reconsolidation_proposer` | 可重放反馈驱动的 `mark_needs_reval` 离线建议层 | 0.1.0 | beta | experimental | 运行期（零写回） | EXP-05 |
| `workspace/fok_calibrated_gate` | FOK ECE/Brier 校准、弃答成本矩阵与紧预算槽位门控 | 0.1.0 | alpha | planned | 运行期（runManifest） | EXP-10（M0.1.6-4） |

### 5.4 sleep

| 规范引用 | 职责 | 初始版本 | stage | status | 指纹/E 归属 | 来源/EXP |
|---|---|---|---|---|---|---|
| `sleep/lsm_materializer` | 离线物化 L0 MemTable、L1 情景块、L2 折叠/桥接、L3 图式/真值格 | 0.1.0 | beta | experimental | L1-L3 | EXP-07 |
| `sleep/snapshot_store` | 内容寻址快照头 `(L,D,K,sleep_epoch)`、原子切换、失效检测、硬卸载重建 | 0.1.0 | beta | experimental | 运行期资产（runManifest） | EXP-07 |
| `sleep/offline_consolidation` | 固定 S6 批次：NREM 折叠 → REM 桥接 → 资格迹归因 → 快照切换，受预算约束 | 0.1.0 | beta | experimental | L2-L3 | EXP-07 |

### 5.5 eval

| 规范引用 | 职责 | 初始版本 | stage | status | 指纹/E 归属 | 来源/EXP |
|---|---|---|---|---|---|---|
| `eval/scenario_runner` | 68 实例剧本运行与归约 | 0.1.0 | stable | active | E（不进 D/D_root） | 默认 harness |
| `eval/mock_model_client` | 确定性离线 mock 模型客户端 | 0.1.0 | stable | active | E | 默认 harness |
| `eval/probe_grader` | 结构化探针断言评分 | 0.1.0 | stable | active | E | 默认 harness |
| `eval/memory_metrics` | 有效记忆密度、衰减投影、巩固摊销、FOK 汇总 | 0.1.0 | stable | active | E | 默认 harness |
| `eval/health_metrics` | 断言精度/召回与健康度指标 | 0.1.0 | stable | active | E | 默认 harness |
| `eval/paired_stats` | 场景聚类 paired bootstrap 10,000 次 + McNemar | 0.1.0 | stable | active | E | 默认 harness |
| `eval/report_builder` | 报告、反向指标、失败案例与 `runManifest` 渲染 | 0.1.0 | stable | active | E | 默认 harness |
| `eval/fact_formatter` | mock/基线/健康度共用统一事实格式 | 0.1.0 | stable | active | E | 默认 harness |
| `eval/selfcheck_runner` | 默认 mock 自检驱动 | 0.1.0 | stable | active | E | `npm run selfcheck:mock` |
| `eval/structure_ablation_runner` | 独立池结构消融驱动 | 0.1.0 | stable | active | E | `npm run struct:ablation` |
| `eval/dual_view_ablation_runner` | dual-view 池 LSM/写入侧离线诊断驱动 | 0.1.0 | stable | active | E | `npm run dualview:ablation` |
| `eval/router_diagnostic_runner` | 路由诊断驱动 | 0.1.0 | stable | active | E | `npm run router:diagnostic` |
| `eval/fok_ablation_runner` | FOK 自适应预算离线消融驱动 | 0.1.0 | stable | active | E | `npm run fok:ablation` |
| `eval/real_eval_runner` | 真实评测驱动（默认拒网，尚未执行真实评测） | 0.1.0 | alpha | experimental | E | M0.1.7 / `npm run eval:real` |

### 5.6 baseline

| 规范引用 | 职责 | 初始版本 | stage | status | 指纹/E 归属 | 来源/EXP |
|---|---|---|---|---|---|---|
| `baseline/long_context_truncation` | Baseline-1a/1b（mode 参数区分原生窗口/同预算截断） | 0.1.0 | stable | active | E | 公平基线 |
| `baseline/rag_topk` | Baseline-2a/2b（scoped 参数区分全局/作用域 RAG） | 0.1.0 | stable | active | E | 公平基线 |
| `baseline/state_table` | Baseline-StateTable / Global（作用域/全局滚动状态表） | 0.1.0 | stable | active | E | 公平基线（B3 前身） |
| `baseline/ultralong_native_stub` | Baseline-UltraLong / W1 / W2 预留接口桩 | 0.1.0 | alpha | experimental | E（预留，不实跑） | RFC-09 |
| `baseline/recency_window` | 强基线 B1 `Recency-Window` | 0.1.0 | alpha | planned | E | docs/17 |
| `baseline/bm25_scoped` | 强基线 B2 `BM25-Scoped` | 0.1.0 | alpha | planned | E | docs/17 |
| `baseline/bm25_state_table` | 强基线 B3 `BM25 + StateTable`（≤150 行确定性状态表） | 0.1.0 | alpha | planned | E | docs/17（M0.1.6-3） |
| `baseline/static_brief_bm25` | 强基线 B4 `Static-Brief + BM25` | 0.1.0 | alpha | planned | E | docs/17 |
| `baseline/long_context_full` | 强基线 B5 `Long-Context-Full`（仅 L4/L5） | 0.1.0 | alpha | planned | E | docs/17 |

### 5.7 gate

| 规范引用 | 职责 | 初始版本 | stage | status | 指纹/E 归属 | 来源/EXP |
|---|---|---|---|---|---|---|
| `gate/hygiene_check` | 文档/编码/仓库卫生门禁 | 0.1.0 | stable | active | 不升 E，不进 D | `npm run test:hygiene` |
| `gate/governance_check` | profile/EXP/seed/组件/manifest 治理校验 | 0.1.0 | stable | active | 不升 E，不进 D | `npm run governance:check` |
| `gate/acceptance_gate` | 反塑料验收总门禁（L1-L4 与晋升判定） | 0.1.0 | alpha | planned | 升 E + 重签 `eval/LOCKFILE.sha256` | docs/17（M0.1.6-3） |
| `gate/placebo_control` | 随机/打乱安慰剂对照生成与校验 | 0.1.0 | alpha | planned | 升 E + 锁定 | docs/17（M0.1.6-3） |
| `gate/hidden_set_lock` | 隐藏确定性留出集哈希锁定与校验 | 0.1.0 | alpha | planned | 升 E + 锁定 | docs/17（M0.1.6-3） |
| `gate/mutation_suite` | 10 类已知 Bug 变异测试（含门控阻断落盘/血缘提权等） | 0.1.0 | alpha | planned | 升 E + 锁定 | docs/17（M0.1.6-3） |

### 5.8 adapter

| 规范引用 | 职责 | 初始版本 | stage | status | 指纹/E 归属 | 来源/EXP |
|---|---|---|---|---|---|---|
| `adapter/text_llm_consumer` | 既有 `MemoryConsumerAdapter` / `TextLlmAdapter` 文本渲染适配 | 0.1.0 | stable | active | 运行期（runManifest） | RFC-12 / 默认主干 |

## 6. 暂不分配组件 ID 的条目

- `deferred`（post-Gate 0.1 或 M0.1.8-conditional）：EXP-11 资格迹/再巩固索引、EXP-12 ATMS 轻量真值网、EXP-14`FamiliaritySketchProbe`、EXP-16 来源监控/记忆免疫、EXP-18 间隔调度、EXP-19 重构汇编、EXP-22 视角水位。
- 0.2/0.3 冻结：EXP-20`ProceduralSkillCompiler`/`HabitPolicy`、EXP-23 VibeCoding 卡带与`CodexBridgeAdapter`、EXP-24 学术卡带，以及全部 `adapter/*`、`cartridge/*`、Host Adapter 规划项。
- 已删除/合并：EXP-21 已并入编译出口断言；EXP-25～EXP-30 已 `dropped`；`CounterfactualBranch`/`ControlIntent` 已取消。
- 规则：以上不占坑、不预分配组件 ID；解冻或新立项时按本文件申请 ID，并同时具备 EXP、强基线/安慰剂/Kill Criteria 与验收门禁，禁止借旧占位名复活。

## 7. 组件清单字段与治理接入

最小字段（`component-manifest/v1`，后续落入治理注册表；当前仅文档设计）：

```json
{
  "schema": "component-manifest/v1",
  "ref": "write/prediction_error_gain@0.1.0",
  "namespace": "write",
  "name": "prediction_error_gain",
  "version": "0.1.0",
  "stage": "beta",
  "status": "experimental",
  "expId": "EXP-08",
  "requiresKernel": ">=1.0.0 <2.0.0",
  "ledgerCompat": "L1.0",
  "derivedLayers": ["L1"],
  "affectsE": false,
  "dependsOn": ["write/event_boundary_segmenter"],
  "migrationNotes": ""
}
```

- `strongBaselineTarget`、`placeboControl`、`killCriteria` 只保留在 `src/governance/experiments.js`，组件清单只引用 `expId`，不重复维护。
- `dependsOn` 仅静态组件 ID 列表，用于单向因果 DAG 与禁跨槽回流检环；不支持 semver 区间解析。
- 不新增 `components.lock.json`。默认主干状态以 `profiles/trunk-baseline.json` 的显式开关/组件引用为准，版本与哈希写入 `runManifest.components` / `runManifest.evalComponents`；`eval/LOCKFILE.sha256` 落地后锁定 `harness/`、评分器、剧本、基线与公平性文件哈希。单仓内不承诺“锁文件让旧代码继续运行”，未经审批改动默认臂代码由 `governance:check` 哈希/差异校验拦截。
- 当前 profile、EXP 注册表与运行代码不改名；运行时描述符 `name`/`version` 兼容保留。`ref` 与 `stage` 先在组件注册表/未来 profile 扩展字段中使用。

## 8. 独立升级与分支流程

- 分支命名：`feat/<short-name>/<slug>`、`fix/<short-name>/<slug>`、`breaking/<short-name>/<slug>`；`short-name` 取组件 `name` 或常用短名（如 `feat/prediction-error-gain/add-gain-cap`），完整 `ref` 写入提交信息与组件清单变更。
- 新组件 vs 升级判定：新增独立契约/独立开关/可单独硬卸载 → 新组件；既有契约内新增可选能力且旧行为不变 → MINOR；仅内部修复且重放 Bit-exact → PATCH；改默认行为/语义/数据契约 → MAJOR。
- 流程：
  1. 只改目标组件的版本号、实现与迁移说明。
  2. 运行组件单测与工程不变量。
  3. 运行 `dependsOn` 依赖方的契约测试。
  4. 派生组件跑 Shadow Replay、分层 `D_root` 校验与硬卸载回归；运行期/评测组件跑 `runManifest` / 锁定清单校验。
  5. 按 stage 过门：alpha 单测 + 不变量；beta 独立池/opt-in 回归 + 安慰剂预检；rc 全量回归 + 隐藏集/验收门禁预检 + 人工盲审；stable 显式晋升。
  6. 任何影响剧本、评分器、指标公式、统计检验、公平基线或验收门禁的 `eval`/`baseline`/`gate` 改动，必须升 `E` 并重签 `eval/LOCKFILE.sha256`；仅 `gate/hygiene_check` 与 `gate/governance_check` 可只走治理审查不升 `E`。跨 `E` 报告禁止直接合并/相减。
  7. 版本升级、合并 `main`、进入默认 trunk 三个动作解耦；合并 `main` 后仍保持 profile 开关关闭，只有显式修改 trunk 启用声明才算默认生效。
  8. 在 `runManifest.components` 写入本次实际加载的组件引用及 stage；报告归档锁定不可变。
- 晋升 `1.0.0`：仅当组件通过 L3 隐藏集与 L4 真实评测/反塑料验收、进入 trunk 且组件所有者显式晋升时；`L1.0`/`K1.0` 协议版本不在此限。

## 9. 迁移与实施边界

- 本轮只完成命名与治理设计文档：新增 `docs/20`；`docs/10` 的 `mod.*` 命名规则改为历史别名并指向本文件；`PLAN.md` 第 5/11 节与 `README.md` 文档索引同步。不改运行时模块、profile、EXP 行政状态、评分器、剧本与既有 `D`/`E`。
- 代码落地（组件注册表、`governance:check` 机检、`runManifest.components`/`evalComponents`）排在 M0.1.6-3 验收底座之后或同步收口，不阻塞 B3/安慰剂/隐藏集/变异测试与 M0.1.7 真实评测；不得以治理改造为由增加运行时依赖或扩展模块。
- 机检规则（后续实现）：`ref` 唯一且可被 `parseModuleRef` 解析；版本三段 semver；stage/status 枚举合法；`planned/dropped` 无占坑；`expId` 已登记且不是 `dropped`；派生层合法；`eval`/`baseline`/影响评分的 `gate` 变更必须伴随 `E` 升版与锁定清单更新；trunk profile 不得引用非 stable 组件（除非显式实验臂）。
