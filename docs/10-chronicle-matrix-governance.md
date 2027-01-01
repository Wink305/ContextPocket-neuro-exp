# 编年史矩阵治理（Chronicle-Matrix Governance）：L/D/K/E 四维版本与 RFC/CON/EXP 命名

文档状态：2026-12-29 采纳（M0.1.5-5）
适用范围：`ContextPocket-neuro-exp` 的账本、派生算子、内核契约、评测基准、实验臂与报告产物。

本文件是版本治理的唯一口径。自本文件生效起，旧 `P-xx` / `C-xx` 编号废止，活跃文档、代码注释、测试与报告统一使用 `RFC-xx` / `CON-xx` / `EXP-xx`；`references/` 下的历史外部咨询存档保留原始旧编号，不回溯改写。旧编号到新编号的映射见附录 A。

## 1. 为什么不用单一 SemVer

事件溯源记忆系统的“版本”至少包含四个互相正交的维度：

- 只改一个衰减系数，代码接口没变，但同一份账本重放出的派生状态与评测分数会变；
- 只改评分器或剧本，分数变化不能归因于算法；
- 只改模块契约，旧插件可能无法加载；
- 只改账本信封，旧账本可能无法重放。

因此一次运行、一份报告、一个派生快照不再用单一 `v0.2.1` 标识，而用四元组 `L / D / K / E` 加运行指纹 `R` 唯一标识：

> `L1.0 | D:9f3a21c8 | K1.0 | E(B2.1/S1.4) | R:7c1d0a42`

## 2. 四维坐标与升版规则

### 2.1 L（Ledger Schema，账本物理协议）

当前：`L1.0`，对应 `memory-event/v1`、`proposal-journal/v1`、`sha256-prefix/v1`、`derived-snapshot/v1`。

- 只新增可选字段或新事件子类型：升次版本（`L1.1`）。
- 修改哈希链算法、事件必填字段语义、幂等键或 Journal 载荷语义：升主版本（`L2.0`）。
- 高版本内核必须提供内存内 `LedgerUpcaster`，把旧账本实时升维后重放；不得原地改写旧 JSONL 文件。
- 账本原件不可变，派生层只是物化视图；`L` 变更不得回写历史账本。

### 2.2 D（Derivation Graph，派生算子指纹）

当前格式：`D:<8 位十六进制>`，完整哈希另存 `derivationFullHash`。

- 自动生成，不人工编号。由 `src/governance/versioning.js` 的 `computeDerivationFingerprint` 计算，输入为：
  - 启用的模块列表（`name`、`version`、`params`，按 UTF-8 字节序排序）；
  - `derivedConfig`（`dirtyBitEnabled`、`retroPromoterEnabled`、`openEffectPromoterEnabled`、`reinforceOnSuccess` 等）；
  - 运行时派生开关（`fokEnabled`、`openEffectPromoterEnabled`、`cueAnchorEnabled`、`reconsolidateEnabled` 等）；
  - `vectorProvider` 的 `{ name, version }`（默认 `null`）。
- 任何模块、版本、权重、超参、算子顺序或派生开关变化都会产生新的 `D`。
- `D` 变化不需要兼容旧派生缓存：丢弃旧派生层，从固定账本重放重建；账本本身不变。
- 报告与消融摘要必须写入 `runManifest.D`，不得手写。

### 2.3 K（Kernel Contract，内核与插件契约）

当前：`K1.0`（semver `1.0.0`），覆盖模块描述符、六插槽命名、`ProposalArbiter` 协议、`TrustTier` 枚举、编译器 I/O 与运行时配置。

- 新增可选能力、可选字段：升 minor。
- 破坏模块签名、槽位语义或仲裁协议：升 major。
- 模块/配置通过 `requiresKernel`（如 `>=1.0.0 <2.0.0`）声明能力要求；`src/governance/profiles.js` 与 `evaluateCapabilityNegotiation` 在加载时校验，不满足即拒绝加载。
- `RFC-11` 冻结的六插槽与三实装槽（`S2/S3/S4`）在 `K1.x` 内保持不变；`S1/S5/S6` 仍为空钩子。

### 2.4 E（Eval & Scorer，评测基准与口径）

当前：`E(B2.1/S1.4)`；`B2.1` 对应 68 实例确定性剧本套件，`S1.4` 对应当前评分器口径。

- 新增剧本：升 `B` minor；修改既有剧本、虚拟时钟逻辑或填充语料规则：升 `B` major。
- 修改指标公式、分母口径或 Gate 检查：升 `S`。
- 种子池必须单独写入 `runManifest.eval.seedPool`，并满足隔离规则：训练池、评测池、独立消融池互不相交；不得用评测池调参。
- 只有 `E` 完全相同的两次实验，分数才允许直接相减；`E` 升版后必须用新 `E` 重跑上一里程碑的主干臂作为锚点（Anchor Re-eval）。
- 所有 mock/离线结果仍受 `D-09` 约束：零 API Key、零网络，不构成 Gate 0.1 通过或真实 LLM 收益证明。

### 2.5 R（Run Fingerprint，运行指纹）

`R:<8 位十六进制>` 由 `buildRunManifest` 对 `L/D/K/E`、`kernelSemver`、`derivationFullHash`、`eval`（含种子池、路由模式、预算）、`milestone`、`modelClient` 与 `extra` 的规范化 JSON 计算。报告、消融摘要与真实评测元数据均写入 `runManifest`。

## 3. 命名规范

| 前缀 | 用途 | 状态 |
|---|---|---|
| `RFC-xx` | 架构/契约级提案（原 `P-xx`） | 活跃；RFC-01～RFC-13 |
| `CON-xx` | 契约约束、评审发现与补充契约（原 `C-xx`） | 活跃；CON-01～CON-18 |
| `EXP-xx` | 认知/算法实验（含实验臂、假设、指标与停止条件） | 活跃；见 `src/governance/experiments.js` |
| `D-xx` | 硬约束决策 | 保留；注意 `D:` 前缀表示派生指纹，二者不混用 |
| `Qx` | 决策问题 | 保留 |
| `M0.1.x` | 里程碑 | 保留 |

模块与组件的规范命名自 2026-12-31 起以 `docs/20-component-naming-versioning.md` 为准：复用 RFC-15 的 `<namespace>/<name>@<MAJOR>.<MINOR>.<PATCH>`，仅覆盖可独立启用/禁用的组件（`write | recall | workspace | sleep | eval | baseline | gate`）；内核基础件归 `L`/`K` 协议，文档归 RFC 与 Git。旧 `mod.<domain>.<mechanism>@v<major>.<minor>` 仅作历史别名，不再用于新代码与报告；映射示例：`mod.recall.cue_anchor@v0.1` → `recall/context_cue_anchor@0.1.0`（其 `ProposalArbiter` 描述符 `name` 仍为 `ContextCueAnchor` 以保持冻结契约兼容）。

实验注册表要求每个 `EXP-xx` 在实现前登记：假设、主指标、反向/保护指标、停止条件、关联实验臂、里程碑。未登记的实验不得进入默认臂集合。

## 4. 声明式实验臂配方（Profile Manifest）

实验臂不再以散落的布尔开关硬编码，而由 `profiles/*.json` 声明，schema 为 `arm-profile/v1`：

```json
{
  "schema": "arm-profile/v1",
  "id": "exp-cueanchor",
  "armId": "Exp-CueAnchor",
  "kind": "experiment",
  "expId": "EXP-04",
  "description": "ContextCueAnchor 最小版实验臂",
  "requiresKernel": ">=1.0.0 <2.0.0",
  "runtime": {
    "gateEnabled": false,
    "fokEnabled": false,
    "retroPromoterEnabled": true,
    "openEffectPromoterEnabled": false,
    "cueAnchorEnabled": true,
    "reconsolidateEnabled": false,
    "dirtyBitEnabled": true
  },
  "modules": [
    { "name": "ContextCueAnchor", "version": "0.1.0", "params": { "maxPenalty": 0.08, "minOverlap": 0.05 } }
  ],
  "derivedConfig": {
    "dirtyBitEnabled": true,
    "retroPromoterEnabled": true,
    "openEffectPromoterEnabled": false,
    "reinforceOnSuccess": true
  }
}
```

规则：

- `kind = "trunk"` 的主干配方（`profiles/trunk-baseline.json`，`Neuro-Exp`）必须保持 `gateEnabled/fokEnabled/openEffectPromoterEnabled/cueAnchorEnabled/reconsolidateEnabled` 全部为 `false`；加载器会拒绝违反此规则的配置。
- `kind = "experiment"` 必须绑定一个已登记的 `EXP-xx`。
- 新增实验臂只新增 profile 与 `EXP-xx` 注册项，不修改主干配方；默认臂集合仍由 `harness/scenario-runner.js` 的 `BASE_ARM_IDS` / 显式 opt-in 列表控制。
- 硬卸载一致性继续遵循 `RFC-11` / `CON-14`：`rebuildDerived({ excludeDerivedBy })` 在同一固定账本上重放；profile 只是配置入口，不改变重放语义。

## 5. 兼容、废弃与迁移

- **废弃三阶段**：`ACTIVE`（可用）→ `DEPRECATED`（文档标注、禁止新 profile 引用，保留历史复现）→ `TOMBSTONED`（移出主库，仅留 git 历史与归档）。
- **旧编号**：`P-xx` / `C-xx` 立即 `DEPRECATED`，不再用于新文档与新代码；旧编号仅保留在 `src/governance/ids.js` 的映射表、本文件附录 A 与 `references/` 历史存档中。`canonicalizeId` 可把旧编号规范化为新编号，`assertCanonicalId` 对旧编号抛错。
- **账本兼容**：`L` 主版本升级必须附带 upcaster 与旧账本重放测试；`L` 次版本升级不得改变已有事件哈希。
- **派生兼容**：`D` 变化即重建派生层，不承诺旧派生快照兼容。
- **契约兼容**：`K` major 升级时，旧 profile 因 `requiresKernel` 不满足而拒绝加载，必须显式迁移。
- **评测兼容**：`E` 变化时旧报告只能作历史参考，不能与新报告直接做分数差；必须重跑锚点。

## 6. 与现有冻结基线的关系

- `RFC-01`～`RFC-13`、`CON-14`～`CON-18` 的实质内容不变，仅更名；`RFC-11` 的六插槽、`RFC-04` 的 `vectorProvider=null` 默认、`RFC-13` 的微型模型约束继续有效。
- 本治理文件不修改 `PLAN.md` 第 2 节已拍板技术基线的语义，只增加版本标识与命名层。
- 任何新治理规则与 `D-01`～`D-09` 冲突时，以硬约束为准；任何新模块若需要突破 `RFC-11` 边界，必须先登记 `RFC` 修正案，不得以 profile 绕过。

## 附录 A：旧编号到新编号映射

| 旧编号 | 新编号 | 旧编号 | 新编号 |
|---|---|---|---|
| P-01 | RFC-01 | C-01 | CON-01 |
| P-02 | RFC-02 | C-02 | CON-02 |
| P-03 | RFC-03 | C-03 | CON-03 |
| P-04 | RFC-04 | C-04 | CON-04 |
| P-05 | RFC-05 | C-05 | CON-05 |
| P-06 | RFC-06 | C-06 | CON-06 |
| P-07 | RFC-07 | C-07 | CON-07 |
| P-08 | RFC-08 | C-08 | CON-08 |
| P-09 | RFC-09 | C-09 | CON-09 |
| P-10 | RFC-10 | C-10 | CON-10 |
| P-11 | RFC-11 | C-11 | CON-11 |
| P-12 | RFC-12 | C-12 | CON-12 |
| P-13 | RFC-13 | C-13 | CON-13 |
| — | — | C-14 | CON-14 |
| — | — | C-15 | CON-15 |
| — | — | C-16 | CON-16 |
| — | — | C-17 | CON-17 |
| — | — | C-18 | CON-18 |

## 附录 B：EXP 注册表（当前，2026-12-31 红队评审后）

| 编号 | 名称 | 状态 | 里程碑 | 实验臂 |
|---|---|---|---|---|
| EXP-01 | 去上帝视角路由补齐 | completed | M0.1.5-2 | `Neuro-Exp`、`Exp-Gate` |
| EXP-02 | FOK 自适应预算 | completed | M0.1.5-3 | `Neuro-FOK` |
| EXP-03 | 事件边界与 Open-Effect 表 | completed_offline | M0.1.5-4 | `Exp-OpenEffect`、`Exp-NoRetro` |
| EXP-04 | ContextCueAnchor 最小版 | completed_offline | M0.1.5-4 | `Exp-CueAnchor` |
| EXP-05 | Exp-Reconsolidate 离线预研 | completed_offline | M0.1.5-4 | `Exp-Reconsolidate` |
| EXP-06 | 向量提供器契约与离线参考实现 | completed_offline | M0.1.5-6 | — |
| EXP-07 | LSM 四层温冷物化、S6 最小睡眠闭环与 SourceTag 血缘 | completed_offline | M0.1.6-1 | 离线模块直测（dual-view 池对照脚本） |
| EXP-08 | 预测误差门控、情景边界切分与模式分离 | completed_offline | M0.1.6-2 | 离线模块直测（dual-view 池对照脚本） |
| EXP-09 | 离线桥接图与在线结构补全（PatternCompleter，仅 Structural-Hard opt-in） | completed_offline | M0.1.6-3 | `Exp-StructuralBridge`、`Exp-StructuralBridge-Placebo` |
| EXP-10 | FOK 校准与紧预算工作记忆门控（ECE/Brier + 弃答收益） | completed_offline | M0.1.6-4 | 仅离线校准/弃答评估器，未接在线门控（见 docs/24） |
| EXP-11 | 资格迹延迟归因与再巩固索引 | deferred | M0.1.8-conditional | 待真实失败案例触发 |
| EXP-12 | 假设真值依赖网（ATMS 轻量版） | deferred | M0.1.8-conditional | 待真实失败案例触发 |
| EXP-13 | 时空网格编码与习惯化/敏感化门控（SpacetimeGridEncoder / HabituationSensitizationFilter；M0.1.6-3 起含在线写侧查询投影 opt-in） | completed_offline | M0.1.6-2 / M0.1.6-3 | 离线模块直测 + `Exp-OnlineWriteSide` |
| EXP-14 | 熟悉感/回忆双轨召回（FamiliaritySketchProbe） | deferred | post-Gate-0.1 | 不排期 |
| EXP-15 | 编码特异性语境对齐（EncodingSpecificityMatcher，仅 Structural-Hard opt-in） | completed_offline | M0.1.6-3 | `Exp-EncodingSpecificity`、`Exp-EncodingSpecificity-Placebo` |
| EXP-16 | 来源监控与记忆免疫（SourceMonitoringVerifier / MemoryImmuneSentinel） | deferred | post-Gate-0.1 | 不排期 |
| EXP-17 | 侧抑制与提取竞争仲裁（LateralInhibitionArbiter，MMR） | completed_offline | M0.1.6-4 | 显式 opt-in 仲裁器，未接默认主干（见 docs/24） |
| EXP-18 | 间隔效应与优先经验回放调度（SpacingPriorityScheduler） | deferred | post-Gate-0.1 | 不排期（0.1.x 固定 S6 批次） |
| EXP-19 | 图式+差量记忆重构汇编（ReconstructiveMemoryAssembler） | deferred | 0.2 | 不排期 |
| EXP-20 | 程序性微技能编译（ProceduralSkillCompiler / HabitPolicy） | planned | 0.2 | 门禁后启动 |
| EXP-21 | 前扣带错误监控审计（ErrorMonitoringAuditor） | dropped | merged-into-core | 并入编译出口断言 |
| EXP-22 | 社会认知视角水位（PerspectiveEpistemicLedger） | deferred | 0.2 | 不排期 |
| EXP-23 | VibeCoding 卡带与 CodexBridgeAdapter（RFC-16 首发场景） | planned | 0.2 | 门禁后启动 |
| EXP-24 | 学术研究卡带 | planned | 0.3 | 门禁后启动 |
| EXP-25 | 稳态缩放与记忆负荷指数 | dropped | dropped | 已删除 |
| EXP-26 | 昼夜/超日节律睡眠编排与微巩固 | dropped | dropped | 已删除 |
| EXP-27 | 结构映射类比迁移引擎 | dropped | dropped | 已删除 |
| EXP-28 | 自传体叙事与时间自我 | dropped | dropped | 已删除 |
| EXP-29 | 分形多时间尺度索引 | dropped | dropped | 已删除 |
| EXP-30 | 元治理与架构自省 | dropped | dropped | 已删除 |

每个 EXP 在注册表中必须包含 `strongBaselineTarget`、`placeboControl`、`killCriteria` 验收字段（`scripts/check-governance.mjs` 机检）；`dropped`/`deferred` 条目保留历史，不进入默认臂集合、不排期。

2026-12-31 红队评审（`references/2026-12-31-gemini-redteam-review.md`，采纳摘要见 `PLAN.md` 2.4/4/10 节与 `docs/17`～`docs/19`）后：`EXP-25`～`EXP-30` 全部 `dropped`；`EXP-21` 与 `EpistemicGapDetector` 合并为核心能力；`EXP-11`/`12` 延后至 M0.1.8 条件补强；`EXP-14`/`16`/`18` 延后至 post-Gate 0.1；`EXP-19`/`22` 延后到 0.2；`EXP-09`/`15` 限定 Structural-Hard 并须打胜 B3 与安慰剂；`EXP-10`/`17` 收敛为 FOK 校准与 MMR 瞬时侧抑制。0.1.x 原语锁定为 `GateDecision`/`GraphPatch`/`HardFilter`/`CandidateSet`/`DiagnosticNote`/`SourceTag`（5+1）；`HabitPolicy` 延后 0.2，`CounterfactualBranch`/`ControlIntent` 取消。

架构方向 v2（快慢双视图、双时钟、全局调制与声明式认知回路）的采纳范围见 `docs/12-architecture-direction-v2.md`。架构方向 v3 与 v4 扩展的原始设计见 `docs/13-architecture-v3-ecosystem-v4-expansion.md`（历史依据，2026-12-31 评审后模块与路线以 `PLAN.md` 第 2.4/4/6 节为准）。`EXP-07` 已在 M0.1.6-1 以离线方式完成（`completed_offline`）；`EXP-08`/`EXP-13` 在 M0.1.6-2 以离线 opt-in 写入侧模块完成（`completed_offline`，见 `docs/16-write-side-encoding.md`）；M0.1.6-3 将 `EXP-09`/`EXP-15` 更新为 `completed_offline`（仅 Structural-Hard opt-in 结构桥接/编码特异性离线工程基线，含打乱签名安慰剂），并为 `Exp-OnlineWriteSide` 落地 EXP-13 的查询时投影 opt-in（见 `docs/22-m0163-acceptance.md`）；M0.1.6-4 将 `EXP-10`/`17` 更新为 `completed_offline`（离线 FOK 校准/弃答评估器与显式 opt-in 完整 MMR 仲裁器，见 `docs/24-m0164-acceptance.md`）；`completed_offline` 均不构成机制效力或 Gate 0.1 通过证明，其余 `planned`/`deferred` 条目未实现，真实模型评测尚未开始。当前状态计数：30 EXP（completed 2、completed_offline 11、deferred 7、dropped 7、planned 3），12 个 profile。
