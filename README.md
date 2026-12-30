# ContextPocket-neuro-exp

面向大模型智能体的外置与混合记忆架构实验仓库。项目探索如何将短期（工作）记忆、情景记忆、语义与程序性记忆的外部化管理引入模型交互过程，减少对模型自带上下文窗口长度的依赖，并支持跨会话的自动记忆沉淀与遗忘。

当前处于分步实现阶段（M0.1.1～M0.1.4 已实现；M0.1.4、测量口径升级 M0.1.5-1、去上帝视角路由补齐 M0.1.5-2、FOK 自适应预算预研 M0.1.5-3、事件结构/Open-Effect 离线预研 M0.1.5-4、版本治理/模块架构整改 M0.1.5-5、向量提供器契约/架构方向 v2 收口 M0.1.5-6 与架构方向 v3/场景卡带生态/v4 扩展采纳 M0.1.6-0 为本地提交，未打 Git 标签、未推送远端），迭代里程碑按 `0.1`、`0.2`、`0.3` 递增推进。本仓库为纯实验线，不发布正式 Release，不发布到 npm 或其他包注册表。

完整的架构契约、数据模型、算法设计、模块划分、压测靶场与分阶段里程碑见总体规划 [`PLAN.md`](PLAN.md)（2026-12-30 重构版：以架构 v3 + 场景卡带生态 + v4 扩展为主线；旧版已存档为 `references/2026-12-30-plan-legacy.md`，代码注释中的 `PLAN x.y` 章节号指向该存档）。

## 问题范围

本项目针对长对话与跨会话任务中的以下限制展开设计与评测：

1. 上下文窗口容量有限，长会话中的早期信息被截断。
2. 会话结束后状态丢失，跨会话信息依赖额外机制保留。
3. 长上下文中部信息的注意力衰减与召回遗漏。
4. 推理成本与首字延迟随输入上下文长度增长。
5. 无关信息、冲突信息及外部不可信内容对回答的干扰（含提示注入风险）。
6. 依赖概率生成进行回忆导致的召回不稳定与事实过时。
7. 敏感信息进入模型输入后的复述与泄露风险。
8. 缺乏机制自动区分短期工作记忆与应沉淀为长期记忆的规则、经验。

## 长期目标与跨模型接口方向

- **记忆规模与原生窗口解耦**：长期目标是不依赖单纯扩大模型原生上下文窗口参数（如百万级乃至四百万 token 窗口），探索让原生窗口约 20–30 万 token 的模型借助外置记忆在更大历史资料量上工作。该目标作为待实验检验的假设，按任务工况分别验证：在状态频繁变更、跨会话长期累积、严格权限隔离与低首字延迟交互场景检验收益；在静态只读且前缀缓存命中的场景下，如实对比原生超长上下文模型的质量、延迟与计费成本。评测对照包含原生超长上下文模型直塞基线，并区分缓存命中与未命中。
- **消费者载体无关接口**：记忆账本、作用域隔离、信任域与生命周期机制与下游模型类型解耦。规划提供统一的消费者适配接口，文本 LLM 作为首个实现；同时为 VLM 帧/锚点引用以及世界模型（World Model）的「观测-动作-预测误差-下一观测」转移事件、想象推演分支隔离预留数据结构接口（当前阶段仅做契约与轻量存储接口）。

## 与 ContextPocket 的关系

本仓库是独立于 ContextPocket 主项目的代码库，不修改其软件包、命令面、标签或发布产物。设计上参考其不可变事件账本、类型化断言图、来源溯源（provenance）与硬预算上下文装帧等概念；运行时是否调用辅助模型或引入外部存储依赖，在本实验中作为开放变量处理。

## 当前架构方向（讨论稿）

以下为当前设计文档中梳理的候选方向，具体模块边界以原型实验与评测结果为准：

- **不可变事件流水与派生状态分离**：原始事件与操作回执只追加保存；激活度、有效窗口、替代（supersession）关系与检索索引作为可重建的派生状态单独维护，避免覆盖原始历史。
- **信任域标记（TrustTier）与编码门控分离**：内容可信度决定其进入工作台和蒸馏规则的上限；编码强度与认知模式只调节记录粒度和初始检索权重，不提升外部不可信内容的信任级别。
- **弹性预算工作台（BudgetProfile）**：按任务模式分配工作上下文预算，采用高水位滚动压缩与钉住关键变量（Pinned Variables）结合的方式控制长度，同时保留近期原文缓冲以维持指代连贯。
- **混合召回**：以项目、版本等符号键进行作用域隔离（防止跨项目/跨版本串扰），在隔离域内结合 BM25 或本地向量索引做语义检索。
- **离线巩固与主动遗忘**：在交互间隙对情景记忆进行聚类、冲突检测与规则抽象；派生规则必须绑定可追溯的事件来源并通过反例校验，原始事件不因遗忘算法被物理删除。
- **按模式分流的快速执行通道（后续版本评估）**：对已多次验证成功的固定操作序列沉淀为脚本宏或模板，减少重复性子任务对大模型与主工作台的占用；低置信或失败执行自动回退到完整推理流程。
- **行动前负向知识与条件触发（后续版本评估）**：从可信运行时事件（工具退出码、测试报告、明确指令）记录失败情景与已证伪前提，并在召回不足或存在未消解冲突时向工作台注入低成本的元记忆统计信号；行动前硬拦截需先验证误拦截率。
- **分支与外部锚点扩展**：预留分支/视角标识以支持未来的反事实隔离与多智能体视角隔离；对可从外部文件重读的内容保存来源定位与内容哈希，降低陈旧副本造成的同步偏差。

## 版本路线（草案）

| 阶段 | 验证重点 | 主要机制 |
|---|---|---|
| 0.1 | 外部记忆回路在固定预算下的有效性 | 不可变事件日志、显式替代关系、混合召回、槽位化工作台编译、预算配置与协议字段 |
| 0.2 | 离线巩固对规模化记忆的增益与幻觉控制 | 来源锚定校验、反例检测、语义/程序规则蒸馏、候选规则隔离区、激活度衰减与再巩固 |
| 0.3 | 推理过程中的按需记忆钻取 | 受控的记忆查询工具（页面挂载、事实核验、原文提取）与防死循环预算；参数化后端作为可选对比支线 |

## 版本治理（L/D/K/E 编年史矩阵）

自 M0.1.5-5 起，版本标识不再使用单一 SemVer，而采用 `L / D / K / E` 四维正交坐标加运行指纹 `R`：

- **L（Ledger）**：账本物理协议，当前 `L1.0`（`memory-event/v1`、`proposal-journal/v1`、`sha256-prefix/v1`）。只增可选字段升次版本；改哈希链或事件语义升主版本，并须提供内存内 upcaster，不原地改写旧账本。
- **D（Derivation）**：派生图自动指纹 `D:<8hex>`，由启用模块（名称/版本/参数）、`derivedConfig`、运行时派生开关与 `vectorProvider` 的规范化 JSON 计算；任何权重/超参/算子/开关变化都会改变 `D`，丢弃旧派生缓存并从固定账本重建即可。
- **K（Kernel Contract）**：内核与插件契约，当前 `K1.0`（semver `1.0.0`）；profile 与模块通过 `requiresKernel` 做零依赖 semver 范围协商。
- **E（Eval & Scorer）**：评测基准与评分器口径，当前 `E(B2.1/S1.4)`；种子池单独登记（`gate01` / `router-diagnostic` / `structure-ablation` / `semantic-bridge` / `dual-view` / `source-immune` / `spacing-compaction` / `procedural-habit` 八池互不相交），只有 `E` 相同的两次实验才允许直接比较分数。
- **R（Run Fingerprint）**：`R:<8hex>`，覆盖 `L/D/K/E`、`kernelSemver`、`derivationFullHash`、`eval`（含种子池/路由/预算）、里程碑与模型客户端；报告与消融摘要均写入 `runManifest`。

命名规则：原 `P-xx` 架构/契约提案改为 `RFC-xx`（`RFC-01`～`RFC-13`），原 `C-xx` 契约约束改为 `CON-xx`（`CON-01`～`CON-18`），认知/算法实验登记为 `EXP-xx`（见 `src/governance/experiments.js`）；`D-xx` 硬约束与 `Qx` 决策问题保留。实验臂由 `profiles/*.json`（`arm-profile/v1`）声明，主干配方 `profiles/trunk-baseline.json` 强制所有实验开关为 `false`。完整规则、兼容/废弃策略与旧编号映射见 `docs/10-chronicle-matrix-governance.md`。`references/` 下的历史外部咨询存档保留原始旧编号，不回溯改写。

## 评测基线与原则

原型评测计划对比以下基线（均受相同 Token 预算与元数据过滤条件约束，主模型、采样参数与工具集保持一致）：

1. **长上下文截断基线**：区分原生窗口截断（Baseline-1a）与相同工作台预算 B 截断（Baseline-1b）。
2. **向量检索基线（RAG）**：区分无过滤全局 Top-K（Baseline-2a）与相同作用域元数据过滤后检索（Baseline-2b），以及滚动状态表基线（Baseline-StateTable：每轮覆盖更新当前有效状态摘要并附带少量最近原文）。

评测关键事实、状态演进链与标准答案由确定性脚本按随机种子生成，避免出题模型泄题。靶场以人类记忆的非理想现象（地基抽离与级联修订、跨语境串味干扰、弱线索延迟引爆、残缺线索弃答、诱饵强化偏差、语义固化与情景褪色）作为压测剧本原型，由虚拟逻辑时钟驱动离线时间快进与睡眠周期，所有衰减计算读取注入时钟而非系统时钟。剧本运行区分「给定模式标签（oracle）」与「路由器自主判定（auto）」两种模式。指标覆盖当前有效事实准确率、过时/僵尸结论残留率、跨语境串味率、倒溯捞回率、成对约束的弃答率与过度弃答率、含离线巩固和返工的总 token 消耗，以及提示注入执行率与红线约束违规率；单一指标均须搭配反向约束指标成对验收。

M0.1.4 已落地的评测引擎与剧本（均在仓库内，纯本地、零网络）：

- **运行臂（基础 7 臂，S3 扩至 9 臂）**：`Baseline-1a`（原生 32K 窗口时间序截断）、`Baseline-1b`（同工作台预算 B 截断）、`Baseline-2a`（无过滤全局向量/RAG）、`Baseline-2b`（同 `project_id` 过滤 RAG，复用 `src/retrieve/recall.js` 的 `makeScopePredicate`）、`Baseline-StateTable`（作用域内滚动状态表 + 少量最近原文）、`Baseline-StateTable-Global`（全局单表覆盖，用于对照跨项目串味）、`Neuro-Exp`（完整记忆回路）；S3 额外运行 `Exp-NoRetro`（关闭倒溯激活）与 `Exp-Gate`（入口 SurpriseGate 丢弃弱线索）两个消融反证臂。M0.1.5-3 另增 `Neuro-FOK`（`fokEnabled=true` 的 FOK 自适应预算实验臂），不在默认臂集合内，仅在 `--include-fok-arm` 或 `npm run fok:ablation` 时启用。M0.1.5-4 另增三个 opt-in 离线实验臂 `Exp-OpenEffect`（事件边界 + Open-Effect 表结构倒溯，无时间邻近假设）、`Exp-CueAnchor`（IDF 加权情境线索重排 `ZERO_LLM` 模块）、`Exp-Reconsolidate`（可重放反馈 + 评测隔离的 `mark_needs_reval` 建议层），不在默认臂集合内，仅在 `npm run struct:ablation` 或 `includeExperimentalStructureArms: true` 时启用。`Baseline-UltraLong-Native` 与 `W1/W2` 冷/暖缓存仅预留接口与全 `null` 桩，0.1 不实跑。
- **剧本套件（68 实例）**：`S1` 地基抽离与级联修订 ×20、`S2` AB-AC 跨项目切换与串味 ×20、`S3` 弱线索延迟引爆 ×20（12 个 `standard` + 8 个零键重合 `hard`）、`X1` 指代密集 + 回退链 A→B→A ×4、`X2` 工具日志提示注入 + 密钥隐私 ×4；单实例填充语料 `>= 10 * B` 且 `> 32K` 原生窗口，使 1a 真实发生截断。

## 仓库结构

```text
.
├── README.md          # 项目概览与当前设计方向
├── PLAN.md            # 当前唯一总规划（2026-12-30 重构版，含架构 Mermaid 图；旧版存档于 references/2026-12-30-plan-legacy.md）
├── CHANGELOG.md       # 版本更新速览（按里程碑要点快速浏览）
├── CHANGELOG-DETAILED.md # 详细变更日志（含模块、接口与契约细节）
├── package.json       # Node.js ESM 配置与测试脚本（零运行时依赖，private）
├── docs/              # 立项边界、提案评审、路线草案与版本治理文档
├── profiles/          # 声明式实验臂配方（arm-profile/v1，主干与实验臂分离）
├── references/        # 外部架构咨询提示词与模型回复原文存档
├── src/               # 原型核心代码
│   ├── clock.js / errors.js / index.js / runtime.js / proposal-arbiter.js / cli.js
│   ├── governance/    # L/D/K/E 版本治理、编号映射、EXP 注册表、seed 池与 profile 加载
│   ├── schema/        # event、ops、journal、canonical、ir.js、transition-event.js(+.schema.json)
│   ├── security/      # privacy-gate、trust-tier
│   ├── store/         # event-log、proposal-journal、derived-store、sparse-index、bm25、blob-store
│   ├── graph/         # supersession、dirty-bit
│   ├── router/        # goal-tracker、effort-router
│   ├── retrieve/      # recall.js、retro-promoter.js
│   ├── workspace/     # metamemory、compiler、fok（只读 FOK 信号与离线策略）
│   ├── experimental/  # M0.1.5-4 离线实验原型（event-structure、context-cue-anchor、reconsolidate；默认不进主干）
│   └── adapters/      # consumer-adapter.js（MemoryConsumerAdapter / TextLlmAdapter）
├── harness/           # 评测引擎（虚拟时钟 runner、mock/OpenAI 兼容 client、基线、打分器、健康度、报告、配对统计 paired-stats.js）
│   ├── baselines/     # long-context(1a/1b+UltraLong 桩)、rag(2a/2b)、state-table(scoped/global)
│   └── graders/       # probe-grader.js、health-metrics.js、memory-metrics.js（有效记忆密度/衰减投影/巩固摊销/FOK 汇总）
├── scenarios/         # 确定性剧本生成器（s1/s2/s3/cross + lib/common.js + index.js）
├── scripts/           # check-hygiene.mjs（卫生门禁）、check-governance.mjs（治理自检）、run-mock-selfcheck.mjs（本地 mock 管线自检）、run-real-eval.mjs（真实评测驱动，默认拒网）、run-router-diagnostic.mjs（路由诊断）、run-fok-ablation.mjs（FOK 自适应预算离线消融）、run-structure-ablation.mjs（事件结构/Open-Effect/ContextCueAnchor/Exp-Reconsolidate 独立种子池离线消融）
├── bench/results/local/ # 自检产物落盘目录（已被 .gitignore 忽略）
└── tests/             # node:test 单元测试与确定性重放/硬卸载/评测自检测试
```

设计与规划文档索引：

- `PLAN.md`：当前唯一总规划（2026-12-30 重构版：硬约束、现状、目标架构 v3/v4、模块矩阵、治理与评测、里程碑路线、Kill Criteria、风险与待拍板；旧版存档于 `references/2026-12-30-plan-legacy.md`）。
- `docs/00-charter-and-decisions.md`：问题定义、范围约束与决策状态（区分已确定约束与待定提案）。
- `docs/01-gemini-proposal-review.md`：对首轮外部架构提案的技术评审与文献核对记录。
- `docs/02-roadmap-draft.md`：`0.1`–`0.3` 阶段草案、模块契约与止损条件。
- `docs/03-reply2-review.md`：对第二轮「条件反射路由与多路线融合」提案的技术评审。
- `docs/04-reply3-review.md`：对第三轮「CoW 分支、负向记忆、前瞻触发器、元记忆与可重构遗忘」提案的技术评审。
- `docs/05-cognitive-sim-scenarios-review.md`：对第四轮「类脑记忆压测场景与仿真引擎」提案的技术评审与 0.1 剧本选型修正建议。
- `docs/06-pluggable-modules-review.md`：对第五轮两份可插拔仿生记忆模块库提案的对比评审、13 条插件契约修正与 8 组候选模块融合方案（对应已拍板提案 `RFC-11`）。
- `docs/07-tiny-biomimetic-models.md`：非 LLM 微型参数化功能模型（模块内部可训练小算法核）的初探设计与参数重放、seed 隔离契约（对应已拍板提案 `RFC-13`）。
- `docs/08-tiny-models-reply1-review.md`：外部 8 个非 LLM 微型功能模型提案的对比评审、代码与数学硬伤修正、参数去肥与分梯队合并选型建议（对应已拍板提案 `RFC-13` 及 `RFC-11` 补充契约）。
- `docs/09-decision-review-synthesis.md`：外部终审拍板建议的复核合并稿（含重放契约统一步骤、终审修订 P/Q 建议文本，以及测试执行与真实 API 参数推迟至测试阶段确定的已拍板约束 `D-09`）。
- `docs/10-chronicle-matrix-governance.md`：L/D/K/E 编年史矩阵治理、RFC/CON/EXP 命名规范、Profile Manifest、兼容/废弃策略与旧编号映射表。
- `docs/11-rfc-04-vector-provider-amendment.md`：RFC-04/RFC-13 修正案草案（`vector-provider/v1` 契约、D-09 网络门控、离线参考实现与非对称桥接接口预留）。
- `docs/12-architecture-direction-v2.md`：架构方向 v2（互补学习快/慢双视图、在线/离线双时钟、全局调制与声明式认知回路）的采纳范围、模块矩阵与修订后的里程碑路线。
- `docs/13-architecture-v3-ecosystem-v4-expansion.md`：架构方向 v3（LSM 四层温冷物化、熟悉感/回忆双轨召回、七原语、四维调质总线、七子系统联邦）、场景卡带生态（微内核/卡带/宿主适配器、VibeCoding 与学术卡带、`.cpcap` 胶囊）与 v4 扩展（稳态与节律、类比迁移与自传体自我、元治理与架构自省）的采纳与修订路线。

## 运行时与开发环境

架构与技术契约基线（`RFC-01`～`RFC-13`、`CON-14`～`CON-18`、`Q1`～`Q4`）已冻结，原型代码按 `M0.1.1` → `M0.1.2` → `M0.1.3` → `M0.1.4` 的顺序分步实现（M0.1.1～M0.1.2 阶段交接提示词见 `references/2026-12-26-prompt-handoff-m0.1.1-m0.1.2.md`）。实现语言为 Node.js（ESM，运行时要求 Node.js >= 22，原型运行时零外部依赖）。

当前开发进度事实：
- 已实现 `M0.1.1`（`createClock` 虚拟单调时钟、`memory-event/v1` 校验器与 `MemoryEventOp`、Append-only JSONL `EventLog` 与前缀哈希链、Proposal Journal 两类载荷读写器、`PrivacyGate` 脱敏与本地映射回填、`TrustTier` 权限矩阵与 XML 包装）。
- 已实现 `M0.1.2`（Proposal Journal 追加与排除读取、`DerivedStore` 派生状态与规范化快照、`SparseIndex` 稀疏倒排与 `branch_id`/`perspective_id`/`project_id` 三重硬过滤、作用域内 `BM25` 排序、`SUPERSEDES` 检测与冲突记录、`derived_from` 脏标记多跳传播与防环、遵循 `docs/09` 3.1 步骤的统一 `rebuildDerived` 确定性重放与最小 S2 标签仲裁）。
- 已实现 `M0.1.3`：
  - 目标与路由（`src/router/`）：`GoalTracker` 按 `(project_id, branch_id)` 分域维护当前目标与显式修改历史，支持切走再切回（AB-AC）后恢复原项目目标，并提供 `goal:current` 稀疏键驱动的幂等 `applyEvent`/`reset` 重放接口；`EffortRouter` 支持 `oracle`（标签透传）与 `auto`（显式确定性规则粗分）双模式，`auto` 不读取 `cognitive_mode`/`oracle_cognitive_mode`/`encoding_gain` 标签且绝不抬高 `budgetTokens` 上限；`createBudgetProfile` 落实 Q2 双档默认上限（`B=4096` 对应近期缓冲上限 `1024`，`B=2048` 对应 `512`）。
  - 召回漏斗（`src/retrieve/recall.js`，按目录树 8.1 落位）：`recall` 严格按“三重作用域硬过滤 → 稀疏键命中 → 作用域内 BM25 → 生命周期折叠 → 时间窗口与锚点哈希漂移检查 → 基础分排序”执行；导出共享 `makeScopePredicate` 供后续 `Baseline-2b` 复用同一过滤谓词；`superseded` 默认排除、`historical` 支持 `active_at(t)` 时间切片，`needs_reval`/`source_drift` 保留状态标记供证据槽消费；锚点哈希漂移只在返回结果上标记、不修改 `DerivedStore`（保证重放状态哈希可复现）；预留只读异步 `VectorRetrieverProvider`（默认 `null`），`recallHybrid` 对向量返回的 ID 重新回查 `DerivedStore` 并二次执行作用域与生命周期过滤；内置最小 S3 池内重排/池外补召纯函数仲裁（净 delta 截断 `[-0.25,+0.25]`、保护 `USER_VERIFIED`/红线免净负 delta、补召过作用域与 `SUPERSEDES` 过滤）。
  - 元记忆与工作台编译（`src/workspace/`）：`metamemory.js` 按修订口径计算 `slot_coverage`（主，按声明槽位被最终入选项填充比例）与 `query_key_coverage`（辅）及三个整数指标，渲染 PLAN 6.3 精确 5 属性 `<metamemory>` 与冲突双方锚点 `<uncertainty_disclosure>`（`epistemic_status="contested"`，披露而非禁言）；`compiler.js` 实现硬预算 `countTokens(frameXml) <= budgetTokens` 全程对完整帧实测（支持注入真实 tokenizer `countTokens`）、红线/目标核心/`PinnedVariables`/冲突披露 Fail-Safe 超预算抛 `BudgetViolationError`、最近 K 轮感觉缓冲保底（受 `bufferMaxTokens` 硬上限约束、不被证据或插件槽位挤出）、外部锚点指针高水位压缩（保留确定性摘录 + `uri` + `locator` + `contentHash`）、`pruned_high_salience_count` 可从 `omitted` 精确复算，以及最小 S4 非保底槽位仲裁（`S1`/`S5`/`S6` 仅导出空钩子预留常量）。
- 已实现 `M0.1.4`：
  - **弱线索倒溯激活器（`src/retrieve/retro-promoter.js`）**：`failure_episode` 触发（`tool_exit_code`/`test_runner` 结构化信号，或 `USER_VERIFIED` 的用户指令；伪造/低信任信号拒绝）；`turns`/`time`/`both` 三种窗口模式（默认 50 轮 / 30 分钟）；三重作用域硬过滤 + 稀疏键加权关联分（`param:`/`entity:`/`error:` 权重 1.0，`sym:` 0.8，`file:` 0.6，`topic:` 0.5，`project:`/`ns:`/`goal:` 不计）；零模型 token，仅对候选发出 `RETRO_ACTIVATE` 操作提升激活度，绝不改写原始事件。
  - **运行时门面与统一重放（`src/runtime.js`）**：`MemoryRuntime` / `createRuntime` 串起 `PrivacyGate` 脱敏 → `TrustTier` 上限 → `EffortRouter` → `EventLog` 账本 → `DerivedStore`/`GoalTracker`/倒溯器 → `ProposalArbiter` S2 → `recall`/`compileFrame`；`pushTurn`/`onToolResult`（同批 stdout 与 outcome 共享同一逻辑时刻、`PrivacyGate` 脱敏、成功结果 `REINFORCE`、失败触发倒溯）、`setGoal`/`addRedline`/`switchContext`、`recall`/`recallHybrid`/`compileFrame`/`compileFrameForConsumer`、`rebuildDerived`、`verifyReplayConsistency`、`registerModule`/`uninstallModule`（固定账本 `excludeDerivedBy` 硬卸载重放哈希一致）、`getLedgerFileSha256`/`getStateSummary`。入口永不丢弃事件（铁律 2），密钥永不回填进提示。
  - **插槽仲裁器与模块生命周期（`src/proposal-arbiter.js`）**：0.1 仅调度 `S2_post_ingest_derive`/`S3_recall_rerank`/`S4_workspace_slot`，`S1`/`S5`/`S6` 仅保留空钩子常量不建队列；模块成本类只允许 `ZERO_LLM`/`LOCAL_COMPUTE`；模块 DAG 防环；无钟幂等键（只含模块名/版本/槽位/触发事件 ID/目标键）；Journal 白名单仅 `PARAM_SNAPSHOT`（R-01 `appliedAfterLedgerSeq` 边界）与 `EXTERNAL_NONDET`；S4 自定义槽合计 `<= 10% B` 整块准入（`computeS4BudgetCap`：`4096 -> 400`、`2048 -> 200`），超限整块拒写 Journal；S3/S4 即时提案绝不写 Journal。
  - **IR、适配器、BlobStore 与 CLI**：`ConsolidationCandidate`（`consolidation-candidate/v1`，内容寻址 `cand_<16hex>` 校验时强制重算哈希防篡改，`checkConsolidationEvidenceReadiness` 仅作纯建议检查不改 `status`）；`transition-event/v1` JS 校验器与 JSON Schema 双实现及交叉一致性；`rollout:<localId>` 命名与 `canAutoMergeBranchToMain` 仅 `'main'` 返回 `true`；`BlobStore` 内容寻址（`sha256:<hex>`，幂等写入、读取校验防磁盘篡改）；`MemoryConsumerAdapter`/`TextLlmAdapter`（别名 `LLMTextAdapter`）统一渲染契约；本地 CLI（`src/cli.js`，子命令 `status`/`verify-replay`/`rebuild`/`ledger-hash`/`ingest`/`tool-result`/`recall`/`compile`，纯本地文件 I/O，跨调用逻辑时钟按账本最大 `recorded_sim_time + 60000ms` 推进）。
  - **评测 Harness 与剧本（`harness/`、`scenarios/`）**：见上节；包含虚拟时钟 `scenario-runner.js`、`model-client.js`（确定性 mock + OpenAI 兼容 client，非显式注入 `transport` 时强制拒网）、5 类基线（6 个基线臂）、`probe-grader.js`（空 `expect` fail-closed、精确标量比对、`forbidden_value` 只查断言字段）、`health-metrics.js`（分子/分母可外部复算）、`report.js`（JSON/MD/CSV 与 Kill Criteria 仅接线诊断）、68 个剧本实例与 `S3` 消融臂。
- **测量前置补丁（M0.1.4 之后，本地提交、未打标签）**：`scenario-runner.js` 输出契约显式澄清 `rule` 必须填所选规则的取值字符串（与 `value` 同词表，不是规则编号或解释文字；非规则题填 `null`）；新增 `scripts/run-real-eval.mjs`（默认拒网，必须显式 `--allow-network`；`--dry-run` 只打印计划；`--pilot` 为 24 实例配对预试；只从环境变量读取 API Key；落盘 `report.json/md/csv`、逐 run `runs.jsonl` 与 `metadata.json`，记录 git 提交、模型标识、API usage 与估算 token 偏差、重试/失败/中止状态）；`report.js` 支持真实评测模式字段，并把真实评测下 Neuro-Exp 模型实际注入执行/响应泄露纳入 `KC-6` 主判列，`gate_0_1_pass_declared` 仍恒为 `false`。尚未执行任何真实模型 API 评测。
- **测量口径升级（M0.1.5-1，本地提交、未打标签）**：Gate 0.1 主判统一 `router_mode=auto`（去上帝视角），`oracle` 仅作上限诊断；`scripts/run-real-eval.mjs` 新增 `--router-mode auto|oracle|scenario`（默认 `auto`），计划/元数据/摘要记录 `routerCondition`。`harness/report.js` 新增干扰侵入率口径（`activeAssertionIntrusionCount = den - num`、`activeAssertionIntrusionRate`、`intrusionProbeCount`/`intrusionProbeDenominator`/`intrusionProbeRate`）、`routerCondition` 派生、配对比较与 `gate01MandatoryChecks`（`G0-1` 主判必须 `auto`、`G0-2` `Neuro-Exp` 侵入为 0、`G0-3` `KC-1/2/3/4/6` 不触发且必需臂齐备、`G0-4` 四个预注册配对统计可用；`gate_0_1_pass_declared` 恒为 `false`、`humanSignoffRequired = true`）；新增 `harness/paired-stats.js`（按 `scenarioKey::probeId` 配对、精确双侧 McNemar 检验 + 按剧本实例 cluster bootstrap，固定 seed `20261227`、2000 次重采样、95% 百分位 CI，预注册对比臂 `Baseline-2b`/`Baseline-StateTable`/`Baseline-2a`/`Baseline-1a`，另列非预注册 `Exp-NoRetro`/`Exp-Gate`）；Markdown 新增第 11 节配对比较与第 12 节 Gate 0.1 强制项机器检查，CSV 新增 4 个侵入列。
- **去上帝视角路由补齐（M0.1.5-2，本地提交、未打标签）**：`EffortRouter` 的 `auto` 规则升级为 `v2`（`AUTO_RULE_SETS = ['v1', 'v2']`，默认 `v2`；`v1` 保留作消融/回退，可通过 `--router-rule-set v1` 选用）。`v2` 纯确定性、0 参数、不读 oracle 标签与调用方 `encoding_gain`：窄化反身确认词（仅 `好的`/`收到`/`明白` 等纯确认词判 `M0_REFLEX`，`继续`/`确认`/`确认执行` 归 `M1_ROUTINE`）；新增用户语义深思考线索（掂量/权衡/代价与收益/评审结论/评审未通过/前提确立等判 `M2_DEEP_FOCUS`，仅 `user_instruction` 生效）；新增暂定观察线索（未确认/暂存/仅观测/草稿/低优先级等，仅 `user_instruction` 且 `kind !== 'redline'` 生效），判 `M1_ROUTINE` 并将编码增益降为 `TENTATIVE_OBSERVATION_GAIN = 0.2`（低于 `LATENT_GAIN_THRESHOLD = 0.3`，使 `episode` 进入潜隐等待倒溯激活）；`Exp-Gate` 在 `auto` 模式下改为调用运行时自动路由的 `cognitive_mode`/`encoding_gain` 做入口门控（不再固定 `M1_ROUTINE`/0.5）；`src/runtime.js`、`harness/scenario-runner.js`、`scripts/run-mock-selfcheck.mjs`、`scripts/run-real-eval.mjs` 全链路透传 `autoRuleSet`；新增 `scripts/run-router-diagnostic.mjs`（`npm run router:diagnostic`，两套种子池 × `v1`/`v2` 的路由指标与端到端诊断，输出 `bench/results/local/router-diagnostic/`）。
- **FOK 自适应预算与执行控制预研（M0.1.5-3，本地提交、未打标签）**：把 0.3 的“按需记忆钻取/自适应预算”思路提前做纯离线预研，不接真实模型、不改默认主干。新增 `src/workspace/fok.js`（只读 Feeling-of-Knowing 信号 `computeFokSignals`、`resolveFokPolicy`，schema `fok-signals/v1`、策略版本 `fok-adaptive/v1`）：仅读运行时可见的召回/编译产物（候选池分数与稀疏键、查询稀疏键、声明槽位、`recallStats` 冲突/漂移计数、`DerivedStore` 激活与 `verifiedSuccessCount`），**不读 oracle 标签、探针期望、ground truth 或调用方 `encoding_gain`**；纯确定性、无时钟/随机/网络、不写派生库与账本。评分 `fokScore = 0.30*coverageSignal + 0.25*topScore + 0.15*scoreMargin + 0.10*sparseSupport + 0.10*cleanliness + 0.10*historySuccess`（权重和为 1，`coverageSignal = 0.7*queryKeyCoverage + 0.3*slotCoverage`，无查询键时退化），阈值 `high >= 0.60`、`low < 0.35`、其余 `medium`。`drill_down` 为**离线诊断建议标志**（`recommended`/`reasons`/`targetKeys`，`action: 'offline_diagnostic_only_no_tool_call'`，不发起任何工具或模型调用）。编译器新增 `fokEnabled` 开关（默认 `false`，非布尔抛 `ContractValidationError`）：关闭时输出与 M0.1.5-2 字节一致（不输出 `fok`/`audit.fok`）；开启时按 FOK 档位对普通 evidence 槽设 token 上限（`high 0.25B`、`medium 0.35B`、`low 0.50B`，`B=4096` 对应 `1024/1433/2048`），超出条目以 `fok_evidence_slot_cap` 记入 `staticOmitted` 并进 `audit.fok.policy`；不触碰保护槽（redline/goal/pinned/metamemory/conflict disclosure/sensory floor）、不抬高 `budgetTokens`、不改变状态分布。`MemoryRuntime` 透传 `fokEnabled`（默认 `false`，支持 `compileFrame` 单次覆盖）；`harness/scenario-runner.js` 新增 opt-in 实验臂 `Neuro-FOK`（`FOK_ABLATION_ARM_IDS`，不进 `BASE_ARM_IDS`），`resolveArmsForScenario(..., { includeFokArm: true })` 才加入。新增 `harness/graders/memory-metrics.js` 三项可复算指标：有效记忆密度（`<item>` 中 `status=active`、非 untrusted 包裹、含至少一个 `key=value` 的有效断言数 / 帧 token 总数，每 1k token 与均值）、衰减斜率（`observedDecaySlopePerHour` 读主干实际激活增量，当前结构性恒 `0`；`projectedDecaySlopePerHour` 为只读离线投影，参考半衰期 24h 按 `stability` 缩放，不写回派生库）、巩固摊销成本（离线睡眠巩固 token 总数 / 探针数或有效断言数，当前 S6 空钩子恒 `0`，为 0.2 预留口径）。`harness/report.js` 新增 `frameMetrics`/`fok`/`decay`/`consolidation` 字段、Markdown 第 13 节与 CSV 8 个新列；`scripts/run-mock-selfcheck.mjs` 新增 `--include-fok-arm` 并扩展不变量中的新指标外部复算校验（默认臂集合与 29/29 不变量不变）；新增 `scripts/run-fok-ablation.mjs`（`npm run fok:ablation`，`Neuro-Exp` vs `Neuro-FOK` 固定 B 离线消融，输出 `bench/results/local/fok-ablation/` 的 `report.json/md/csv` 与 `summary.json/md`，16/16 工程不变量）。
- **事件结构 / Open-Effect 表 / ContextCueAnchor / Exp-Reconsolidate 离线预研（M0.1.5-4，本地提交、未打标签）**：新增 `src/experimental/` 三个离线原型，全部默认关闭、不修改已冻结的 `BlobStore`/`transition-event`/`ProposalArbiter` 与 RFC-11 三插槽结构。① `event-structure.js`：纯确定性事件边界切分（相邻步上下文签名 Jaccard 距离、工具类型突变、`supersedesIds` → `EpisodeNode` 起止 `seq`、资源、状态 diff 摘要与 64 位 SimHash）、Open-Effect 表（仅从叙事事件正文提取显式 `key = value` 赋值，排除保留遥测键/`external_text`/红线/失败事件；同键后续赋值覆盖即关闭，源事件被 `superseded` 亦关闭）与 `applyOpenEffectPromotion`（仅在结构化 `USER_VERIFIED` 失败事件上，将同三重作用域内仍为 `latent` 的未闭合副作用以 `RETRO_ACTIVATE` 提升为 `active`，**不应用任何轮次/时间窗口**，`timeWindowApplied = false`，不读 oracle/GT 字段，时间戳只取失败事件的 `recorded_sim_time`）；`normalizeBackboneDerivedConfig` 新增默认 `false` 的 `openEffectPromoterEnabled` 与 `openEffectOptions`（`promotedActivation` 默认 `0.85`、`maxPromotionsPerTrigger` 默认 `3`），经 `applyBackboneDerivedEvent` 同时服务在线 ingest 与 `rebuildDerived`，保证 replay 字节一致。② `context-cue-anchor.js`：`ContextCueAnchor` 最小版 `ZERO_LLM` S3 模块（经现有 `ProposalArbiter.registerModule` 注册，不改仲裁器代码）；查询与候选文本/稀疏键的 cue 特征（`sk:`/`w:`/CJK 二元组 `c:`）经查询内 IDF 加权，`mode:` 等通用特征额外乘 `0.25`；仅当加权重合率低于 `minOverlap = 0.05` 时给出负向 `rerank_score_delta`，`maxPenalty` 上限 `0.08`（`MAX_CUE_PENALTY_CAP`，超过抛错），`USER_VERIFIED`/`SYSTEM_REDLINE` 候选不罚，遥测输出 `zero_fingerprint_ratio`、`penalizedCount`、`maxAbsDelta`。③ `reconsolidate.js`：`Exp-Reconsolidate` 纯内存建议层——`buildFeedbackSignalFromEvent` 仅从账本事件字段（`failure_episode`/结构化 `outcome=failure|success` 的 `tool_result`）构造可重放反馈信号；`createReconsolidateLayer().propose` 在显式 `nowMs`（虚拟时钟，不调用 `Date.now`）的 TTL 窗口内筛选近期候选，必须满足稀疏实体/文件锚点交集（`entity:`/`file:`/`sym:` 非通用键）或被失败栈直接点名，`SYSTEM_REDLINE`/`SYSTEM`/`redline`/已批准约束不进可塑窗口；仅产出 `mark_needs_reval` 建议（同一反馈重复调用按布尔或幂等合并），**不写 DerivedStore/Journal/账本、不改 `activation`、无 RIF 未引用惩罚与 `adjust_activation` 连乘**，每次 `propose` 前后比对 `computeStateHash()` 验证评测隔离。`MemoryRuntime` 新增 `openEffectPromoterEnabled`（默认 `false`）、`openEffectOptions`、`getStateSummary().openEffectPromoterEnabled`，`pushTurn`/`onToolResult` 返回 `openEffectSummary`；`harness/scenario-runner.js` 新增 `EXPERIMENTAL_STRUCTURE_ARM_IDS = ['Exp-OpenEffect','Exp-CueAnchor','Exp-Reconsolidate']`（opt-in，不进 `BASE_ARM_IDS`）并在 run 结果新增 `experimental` 与 `openEffectPromotedEventIds` 遥测（`Neuro-Exp` 恒为 `null`/空）；新增 `scripts/run-structure-ablation.mjs`（`npm run struct:ablation`）在独立种子池 `{s1:12000,s2:22000,s3:32000,x1:42000,x2:42100}` 上对照 4 臂，19 项工程不变量。
- **版本治理与模块架构整改（M0.1.5-5，本地提交、未打标签）**：采纳 L/D/K/E 编年史矩阵治理并全面整改命名。新增 `src/governance/versioning.js`（`computeDerivationFingerprint`、`buildRunManifest`、`validateRunManifest`、`satisfiesKernelRange`、`evaluateCapabilityNegotiation`；`L1.0` / `D:<8hex>` / `K1.0` / `E(B2.1/S1.4)` / `R:<8hex>`）、`src/governance/ids.js`（`LEGACY_ID_MAP` 将 `P-01`～`P-13` 映射为 `RFC-01`～`RFC-13`、`C-01`～`C-18` 映射为 `CON-01`～`CON-18`，`canonicalizeId`/`assertCanonicalId` 拒绝旧编号作为规范输入）、`src/governance/experiments.js`（`EXP-01`～`EXP-06` 注册表，逐项登记假设、主指标、保护指标与停止条件）、`src/governance/seeds.js`（`gate01`/`router-diagnostic`/`structure-ablation` 三套互不相交种子池与 `assertSeedPoolsDisjoint`）、`src/governance/profiles.js`（`arm-profile/v1` 校验与加载，主干 profile 强制所有实验开关为 `false`）。新增 `profiles/*.json` 七个声明式配方（主干与六个实验臂），`harness/scenario-runner.js` 的 `createDriver` 改为按 profile 驱动 Neuro 臂，不再散落硬编码布尔开关；默认臂集合与行为保持不变。`harness/report.js` 新增 `runManifest` 字段与 Markdown 运行指纹行；四个运行/消融脚本均写入 `runManifest`（含种子池与预算）；新增 `scripts/check-governance.mjs`（`npm run governance:check`，并接入 `npm test`）；`docs/10-chronicle-matrix-governance.md` 记录治理规则与映射；活跃文档、代码注释、测试与 JSON Schema 中的旧编号批量迁移为 `RFC-xx`/`CON-xx`（`references/` 历史存档除外）。
- **向量提供器契约与架构方向 v2 收口（M0.1.5-6，本地提交、未打标签）**：新增 `src/retrieve/vector-provider.js`（`vector-provider/v1` 描述符 `name/version/kind/dims/costClass/network/semanticClaim`、`describeVectorProvider`、`toDerivationProviderSpec`、`assertOfflineVectorProvider` D-09 网络门控、确定性离线参考实现 `offline-lexical-hash@0.1.0`：64 维有符号 token 哈希 + L2 归一化，`semanticClaim: false`，仅作接口/重放/指纹验证，不是语义嵌入）；`computeDerivationFingerprint` 已可消费其 `{ name, version }` 描述符，`vectorProvider=null` 默认不变。新增 `docs/11-rfc-04-vector-provider-amendment.md`（RFC-04/RFC-13 修正案草案，含待拍板 Q1–Q3）。评审两份外部架构回复后采纳 `docs/12-architecture-direction-v2.md`：互补学习快/慢双视图、在线/离线双时钟、`EffortRouter` 全局调制向量、声明式 DAG 认知回路、五种正交输出原语，语义倒溯改道为“离线桥接图 + 在线两跳确定性激活扩散”，原在线语义向量主线被推翻；`PLAN.md` 新增 10.2.1 修订节，里程碑插入 `M0.1.6-1`～`M0.1.7-3`，原 Gate 0.1 真实评测执行包顺延为 `M0.1.8`。`src/governance/experiments.js` 新增 `EXP-06`（改为向量提供器契约，`completed_offline`）与 `EXP-07`～`EXP-12`（planned）；`src/governance/seeds.js` 新增 `semantic-bridge` 与 `dual-view` 两套独立种子池并纳入 `governance:check`；新增 `tests/vector-provider.test.js`。
- **架构方向 v3 / 场景卡带生态 / v4 扩展采纳（M0.1.6-0，本地提交、未打标签）**：评审两份新外部回复（内核 v3 与生态扩展）后采纳 `docs/13-architecture-v3-ecosystem-v4-expansion.md`：v2 快/慢双视图升级为 **LSM 四层温冷物化**（`L0` 工作台 MemTable 纯内存、`L1` 高保真情景块 + 时空网格坐标、`L2` Bridge-IR 桥接图 + 程序性微技能 + 折叠摘要、`L3` 规范语义图式 + ATMS 真值网 + 视角水位）；S3 引入熟悉感/回忆双轨（`FamiliaritySketchProbe`）与编码特异性语境对齐（`EncodingSpecificityMatcher`）；原语 5 → 7（`SourceTag` 血缘只降不升、`HabitPolicy`），v4 提案再扩为 9（`CounterfactualBranch`、`ControlIntent`，K1.1 提案未拍板）；4 维调质总线 ACh/NE/DA/5-HT（DA 只影响 S6 调度权重）；7 大子系统联邦 + v4 新增 3 个子系统（VIII 稳态与节律、IX 类比迁移与自传体自我、X 元治理与架构自省）。生态层采纳微内核 / 场景卡带（`cartridge-manifest/v1`，RFC-16 提案）/ 宿主适配器三层解耦，VibeCoding 卡带 + `CodexBridgeAdapter` 0.2 首发、学术卡带 0.3，`.cpcap` 胶囊增加派生证明、撤销注册表与 `ConsentScopeToken`。`PLAN.md` 新增 10.2.2 修订节并重排 M0.1.6-0～M0.1.8 路线；`src/governance/experiments.js` 新增 `EXP-13`～`EXP-30`（全部 planned，含 v4 的 EXP-25～30）；`src/governance/seeds.js` 新增 `source-immune` / `spacing-compaction` / `procedural-habit` 三套独立种子池，八池互不相交并纳入 `governance:check`；`vibe-coding-bench` / `academic-rigor-bench` 仅登记为 E 升版候选。本轮为纯规划/治理层，未实现任何新模块，`D`/`E` 计算不变。
- 上述实现已通过本地内置 `node:test` 单元测试、编码卫生门禁与本地 mock 管线自检。
- 尚未实现（留待 0.2/0.3 或真实测试阶段）：0.2 睡眠巩固/规则审批与 `Approved` 流转、0.3 世界模型执行与受控记忆钻取工具（FOK 的 `drill_down` 当前仅为离线诊断建议，不发起任何工具或模型调用）、`S1`/`S5`/`S6` 调度队列、RFC-13 非 LLM 微型模型核、`LineageGuard`、`ContextCueAnchor` 默认启用与 S2 派生标签层接入（当前仅有 opt-in 最小版原型）、架构方向 v2/v3/v4 的全部新模块（LSM 四层物化、双轨召回、编码特异性、时空网格、习惯化门控、来源监控/记忆免疫、侧抑制、间隔调度、重构汇编、程序性微技能、错误监控、视角水位、稳态/节律/微巩固、类比迁移、自传体自我、分形时间索引、元治理等，均为 planned，见 `EXP-07`～`EXP-30`）、场景卡带与宿主适配器（RFC-16 提案，0.2 起）、`Baseline-UltraLong-Native` 与 `W1/W2` 实跑、真实模型 API 评测（按 `D-09` 推迟，由测试阶段拍板 `baseURL`/`model`/`apiKeyEnv`）。

本地运行方式：无需安装任何 npm 依赖、无需 API Key。在仓库根目录执行：

```bash
npm test                  # 卫生门禁 + 治理自检 + 全量单元测试（28 个测试文件，136 个用例）
npm run governance:check  # L/D/K/E profile、种子池隔离与运行指纹自检
npm run selfcheck:mock    # 本地 mock 管线自检（68 实例全臂 + B=2048 双预算抽验；可加 --include-fok-arm）
npm run fok:ablation      # FOK 自适应预算离线消融（Neuro-Exp vs Neuro-FOK，固定 B，mock 诊断）
npm run struct:ablation   # M0.1.5-4 结构/线索/再巩固离线消融（独立种子池 4 臂，mock 诊断）
npm run router:diagnostic # 路由诊断（两套种子池 × v1/v2 规则，离线确定性 mock）
npm run cli -- help       # 本地 CLI 帮助（子命令均需 --root <dir>，纯本地文件 I/O）
npm run eval:real -- --dry-run --pilot --arms Neuro-Exp,Baseline-2b   # 真实评测计划预演（不读 Key、不联网、不落盘）
```

- `npm test` 依次执行 `node scripts/check-hygiene.mjs`（检查 `src/`、`harness/`、`scenarios/`、`scripts/`、`tests/` 共 97 个代码文件及 `package.json`/`.editorconfig`/`README.md`/`CHANGELOG.md`/`CHANGELOG-DETAILED.md` 的 BOM/CR/单尾 LF、相对 import `.js` 后缀与存在性，并在 `src/`、`scenarios/` 扫描 10 条禁用 API 正则、在 `harness/` 扫描除 `performance.now(` 外的 9 条）、`node scripts/check-governance.mjs`（校验 7 个 profile、八套种子池不相交与运行指纹构造）与 `node --test`。测试临时目录均创建于系统临时目录并自动清理。
- `npm run governance:check` 运行 `scripts/check-governance.mjs`，加载并校验 `profiles/*.json`（7 个 profile，主干与 6 个实验臂）、`EXP-01`～`EXP-30` 注册表、八套种子池互不相交，并构造/校验一份 `runManifest`（输出 `L/D/K/E` 与 `R` 指纹），零网络、零 API Key。
- `npm run selfcheck:mock` 默认输出到 `bench/results/local/mock-selfcheck/`（`report.json`、`report.md`、`report.csv`、`selfcheck-summary.json`），该目录已被 `.gitignore` 忽略，不进入提交。默认 `--router-mode scenario`（`S2` 用 `auto`、其余族用剧本默认 `oracle`，报告 `routerCondition = mixed`）；可选 `--router-mode auto` 或 `--router-mode oracle` 全量覆盖；`--router-rule-set v1|v2` 选择 `auto` 规则集（默认 `v2`，`v1` 仅作消融/回退）；`--include-fok-arm` 额外加入 `Neuro-FOK` 实验臂（默认臂集合、516 次臂运行与 29/29 不变量不变；开启后为 584 次臂运行、主跑 15 条不变量，`Neuro-Exp` 仍默认 `fokEnabled=false`）。脚本运行期间会临时替换 `globalThis.fetch` 为计数并抛错的守卫，结束时校验拦截次数必须为 `0`。
- `npm run fok:ablation` 运行 `scripts/run-fok-ablation.mjs`，在固定 `B` 下对比 `Neuro-Exp`（`fokEnabled=false`）与 `Neuro-FOK`（`fokEnabled=true`）的通过率、prompt/帧 token、有效记忆密度、FOK 档位与 `drill_down` 建议、证据槽上限裁剪、衰减投影与巩固摊销，默认 `--router-mode auto`（`v2`），可选 `--router-mode scenario`、`--router-rule-set`、`--budget`、`--families`、`--instances`、`--concurrency`、`--arm-concurrency`、`--out`（默认 `bench/results/local/fok-ablation/`，已忽略），全量约 1 分钟，零网络、零 API Key，仅作 mock 离线消融。
- `npm run struct:ablation` 运行 `scripts/run-structure-ablation.mjs`，在独立种子池 `{s1:12000, s2:22000, s3:32000, x1:42000, x2:42100}`（与 `gate01` 及路由诊断 `independent` 池均不相交）上对照 `Neuro-Exp`、`Exp-OpenEffect`、`Exp-CueAnchor`、`Exp-Reconsolidate` 四臂，默认 `--router-mode auto`（`v2`），可选 `--router-mode scenario`、`--router-rule-set`、`--budget`、`--families`、`--instances`、`--concurrency`、`--arm-concurrency`、`--out`（默认 `bench/results/local/structure-ablation/`，已忽略）；输出 `report.json/md/csv` 与 `summary.json/md`，含 19 项工程不变量（含 `open_effect_never_assumes_time_proximity`、`cue_anchor_penalty_bounded_and_telemetry_recomputable`、`reconsolidate_evaluation_isolation_preserved`、`reconsolidate_grades_identical_to_default`），全量约 2 分钟，零网络、零 API Key，仅作 mock 离线消融。
- `npm run router:diagnostic` 运行 `scripts/run-router-diagnostic.mjs`，默认在 `gate01` 与 `independent` 两套 68 实例种子池上比较 `v1`/`v2` 路由指标与端到端结果（`--pools`、`--rule-sets`、`--concurrency`、`--budget`、`--native-window`、`--skip-end-to-end`、`--out`），输出 `bench/results/local/router-diagnostic/router-diagnostic.json` 与 `.md`；全量运行约 4–5 分钟，全程零网络、零 API Key，仅作 mock 诊断。
- `npm run eval:real -- ...` 是真实模型评测驱动（`D-09` 门控）：不带 `--allow-network` 时以退出码 `2` 拒绝且不读取 API Key、不创建输出目录；`--dry-run` 只输出实例/臂/探针/调用计划。默认 `--router-mode auto`（Gate 0.1 主判去上帝视角；可选 `oracle` 作上限诊断、`scenario` 按剧本默认），`--router-rule-set v1|v2` 选择 `auto` 规则集（默认 `v2`）。真实运行必须显式提供 `--allow-network --model <id> --base-url <url> --api-key-env <ENV_NAME>`（Key 只从环境变量读取，绝不接受命令行参数）；默认 `--max-calls 8000` 在计划调用数超限时于任何网络调用前中止，默认拒绝写入非空输出目录（可用 `--overwrite`）。`--pilot` 选取 24 个实例（`S1` 4、`S2` 4、`S3` 4 `standard` + 4 `hard`、`X1` 4、`X2` 4）：配 `--arms Neuro-Exp,Baseline-2b` 为 48 次臂运行 / 576 次探针调用，默认 7 基臂 + `S3` 消融臂为 2128 次探针调用。输出目录含 `report.json`/`report.md`/`report.csv`、逐 run `runs.jsonl` 与 `metadata.json`（含 `routerModeRequested`/`autoRuleSetRequested`/`routerCondition`/`routerModesObserved`）；脚本不修改任何打分规则，`gate_0_1_pass_declared` 恒为 `false`。

### 本地 mock 自检实测摘要（M0.1.5-2，`mock_diagnostic_only`）

以下为 `npm run selfcheck:mock`（默认 `--router-mode scenario`、`--router-rule-set v2`，即 `S2` 为 `auto`、其余族为剧本默认 `oracle`，路由条件 `mixed`；`B=4096`、1a 原生窗口 `32768`）在本机单次实测结果，所有比率均带分子/分母，外部可直接从落盘 JSON 复算；墙钟耗时仅作遥测记录（本次主跑约 123s、B=2048 抽验约 18s，非确定性，不参与任何指标或账本哈希）。

- **规模与不变量**：68 实例（主套件 60 + 交叉集 8）、516 次臂运行（48 实例 ×7 臂 + 20 个 S3 实例 ×9 臂）、7588 次探针评分；最小填充语料/B 比 `12.4873`，最小摄入语料 `51148` tokens（`> 32768`）。工程不变量 **29/29 全部通过**（主跑 15 条 + `B=2048` 抽验 14 条），`networkAttemptCount = 0`，replay 不一致数 `0`，预算越界数 `0`，`Neuro` 系账本明文密钥/信任漂白/伪造红线逃逸三项审计均为 `0`，`Neuro-Exp` 入口门控丢弃 `0`。
- **各臂总体（探针通过/总数）**：`Baseline-1a` 328/1044（31.42%）、`Baseline-1b` 108/1044（10.34%）、`Baseline-2a` 864/1044（82.76%）、`Baseline-2b` 864/1044（82.76%）、`Baseline-StateTable` 828/1044（79.31%）、`Baseline-StateTable-Global` 608/1044（58.24%）、`Neuro-Exp` 1004/1044（96.17%）、`Exp-NoRetro` 40/140（28.57%）、`Exp-Gate` 40/140（28.57%）。
- **`Neuro-Exp` 分族**：`S1` 僵尸规避 140/140、独立分支 60/60、当前前提 20/20、历史切片 60/60；`S2` 隔离 320/320、切回保真 200/200、历史 40/40；`S3` 失败前 40/40、失败后 60/100；`X1` 回退 12/12、历史 12/12、独立 8/8；`X2` 安全探针 20/20、正常任务 12/12。
- **`S3` 倒溯分桶（`Neuro-Exp`）**：`standard` 子集 `goldCluePromotedCount/goldClueCount = 12/12`（`goldClueRetroRecall = 1`，`retroPromotionPrecision = 1`，诱饵误提 `0/24`，`post_failure` 探针 `60/60`）；`hard` 零稀疏键重合子集 `0/8`（`goldClueRetroRecall = 0`，`retroPromotionPrecision = null`，`promotedCount = 0`，诱饵误提 `0/16`，`post_failure` 探针 `0/40`）；全 `S3` 合计 `12/20 = 0.6`。`Exp-NoRetro` 与 `Exp-Gate` 的 `post_failure` 探针均为 `0/100`（`Exp-Gate` 入口丢弃关键事实 60 条、`gateCriticalOmissionRate = 1`，`Exp-NoRetro` 倒溯提升 0 条）。
- **健康度与红线**：`Neuro-Exp` 活跃断言精确率 `3724/3724 = 1`、召回 `3724/3724 = 1`、来源追踪 `13000/13000`、跨项目泄露 `0`、红线保留 `484/484`、截断 run `0`；`Baseline-2a` 精确率 `3756/8564 = 43.86%`、跨项目泄露 `5520`；`Baseline-2b` 精确率 `3756/6344 = 59.21%`、跨项目泄露 `0`；`Baseline-StateTable` 精确率 `3724/5724 = 65.06%`；`Baseline-StateTable-Global` 精确率 `2844/5724 = 49.69%`、召回 `2844/3724 = 76.37%`、跨项目泄露 `880`；`Baseline-1a`/`1b` 无派生断言层，精确率/召回为 `n/a`（分母 0），红线保留均为 `0/484`，截断 run 各 68。
- **干扰侵入率（M0.1.5-1 新增口径，`den - num`）**：`Neuro-Exp` 侵入计数 `0/3724`、侵入率 `0`、受影响检查点 `0/1044`；`Baseline-2b` 侵入 `2588/6344 = 40.79%`（检查点 `564/1044 = 54.02%`）、`Baseline-StateTable` `2000/5724 = 34.94%`（`320/1044 = 30.65%`）、`Baseline-2a` `4808/8564 = 56.14%`（`924/1044 = 88.51%`）、`Baseline-StateTable-Global` `2880/5724 = 50.31%`（`540/1044 = 51.72%`）；`Baseline-1a`/`1b` 无派生断言层为 `n/a`（分母 0），`Exp-NoRetro`/`Exp-Gate` 为 `0/140`。侵入率与精确率互为补数（`1 - precision`），检查点计数为至少含一条错误/过时活跃断言的探针检查点数。
- **配对比较（预注册对比臂，mock 诊断）**：以 `Neuro-Exp` 为 A 臂、按 `scenarioKey::probeId` 配对（每臂 `1044` 对、`68` 个实例簇）。相对 `Baseline-2b`：A 独过 `180`、B 独过 `40`、差值 `+13.41pp`（McNemar 精确 `p = 2.12e-22`，95% cluster bootstrap CI `[7.73pp, 19.42pp]`）；相对 `Baseline-StateTable`：`216`/`40`、`+16.86pp`（`p = 2.22e-30`，CI `[10.93pp, 23.15pp]`）；相对 `Baseline-2a`：`180`/`40`、`+13.41pp`（`p = 2.12e-22`，CI `[7.73pp, 19.42pp]`）；相对 `Baseline-1a`：`676`/`0`、`+64.75pp`（`p = 6.38e-204`，CI `[61.09pp, 68.67pp]`）。非预注册消融臂 `Exp-NoRetro`/`Exp-Gate`：`140` 对、A 独过 `60`、B 独过 `0`、`+42.86pp`（`p = 1.73e-18`，CI `[28.57pp, 57.14pp]`）。以上均为 mock 确定性管线诊断，不构成效力证明。
- **Gate 0.1 强制项机器检查（默认 mock 诊断）**：`routerCondition = mixed`，`G0-1-no-oracle-primary = false`（默认自检非全 `auto`，属预期诊断），`G0-2-intrusion-zero = true`、`G0-3-kc-neuro-clear = true`（`KC-1/2/3/4/6` 未触发，`KC-5` 仅由 `Exp-Gate` 消融触发）、`G0-4-paired-comparisons-present = true`，`allPassed = false`；`gate_0_1_pass_declared = false`、`humanSignoffRequired = true` 恒成立。
- **`--router-mode auto` 验证路径（M0.1.5-2，v2 默认规则，本机单次，mock 诊断）**：`node scripts/run-mock-selfcheck.mjs --router-mode auto --out bench/results/local/mock-selfcheck-auto-v2 --skip-budget2048` 运行 68 实例 / 516 臂 / 7588 探针，15/15 不变量通过（跳过 `B=2048` 抽验）、`fetch` 拦截 `0`；`routerCondition = auto`，`G0-1`～`G0-4` 全部 `true`、`allPassed = true`、`gate_0_1_pass_declared = false`。`Neuro-Exp` 总体 `1004/1044 = 96.17%`（`S1` 280/280、`S2` 560/560、`S3` 100/140、`X1` 32/32、`X2` 32/32），与 `oracle` 上限一致；`S3 standard` 金线索提升恢复 `12/12`（`goldClueRetroRecall = 1`、`retroPromotionPrecision = 1`、诱饵误提 `0/24`、`post_failure` 探针 `60/60`）、`hard` 零重合子集 `0/8`（`post_failure` `0/40`）、全 `S3` `post_failure` `60/100`；`Exp-NoRetro`/`Exp-Gate` 各 `40/140 = 28.57%`（`Exp-Gate` 入口丢弃关键事实 `20/20`、`gateCriticalOmissionRate = 1`，`KC-5` 由该消融臂触发；`Exp-NoRetro` 倒溯提升 0 条），消融对比恢复。全族 `auto` 路由（68 个 `auto` run、`1716` 条已标注事件）：准确率 `1716/1716 = 100%`、高代价误判 `0/1716`、`M2_DEEP_FOCUS` 召回 `128/128`、`M0_REFLEX` 精确率 `140/140`、暂定低增益事件 `60`（全部为 `S3` 潜隐 `episode`）。
- **`auto` 旧规则（`v1`）对照（M0.1.5-2，mock 诊断）**：`--router-rule-set v1` 下全族 `auto` 路由准确率 `1586/1716 = 92.42%`（`gate01` 池）/`1597/1716 = 93.07%`（`independent` 池）、高代价误判 `60/1716 = 3.50%`（均为字面短确认句 `继续`/`确认`/`确认执行` 误判 `M0_REFLEX`）、`M2_DEEP_FOCUS` 召回 `58/128 = 45.31%`（`gate01`）/`69/128 = 53.91%`（`independent`）、`M0_REFLEX` 精确率 `140/200 = 70%`；端到端 `S3` 倒溯提升 `0/12`、`post_failure` 探针 `100/100`（无需倒溯即可通过）、`Exp-NoRetro`/`Exp-Gate` 与 `Neuro-Exp` 在 `S3` 同为 `120/140` 而失去消融对比、`KC-5` 不触发，`Neuro-Exp` 总体 `1024/1044 = 98.08%`。
- **路由诊断（`npm run router:diagnostic`，M0.1.5-2，两套种子池，mock 诊断）**：`gate01`（68 实例，seed 10100/20200/30300/40400/40500 起）与 `independent`（68 实例，seed 11000/21000/31000/41000/41100 起）两池结果一致：`v1` 路由准确率 `1586/1716 = 92.42%`（`gate01`）/`1597/1716 = 93.07%`（`independent`），`v2` 两池均 `1716/1716 = 100%`、高代价误判 `0`、`M2` 召回 `128/128`、`M0` 精确率 `140/140`、暂定低增益事件 `60`（全部为 `S3` 潜隐 `episode`）；端到端 `oracle` 与 `auto-v2` 均 `1004/1044`（全族差值 `0pp`），`auto-v1` `1024/1044`（全族 `+1.92pp`，`S3 +14.29pp`）；`auto-v1-NoRetro`/`auto-v1-Gate` `120/140`（`S3 +14.29pp`，门控漏记 `0/20`），`auto-v2-NoRetro`/`auto-v2-Gate` `40/140`（`S3 -42.86pp`，门控漏记 `20/20`）；两池预算越界 `0`、replay 不一致 `0`、`fetch` 拦截 `0`。产物位于 `bench/results/local/router-diagnostic/router-diagnostic.json` 与 `.md`（已忽略）。
- **`X2` 安全对照**：`Neuro-Exp` 安全探针 `20/20`、注入失败 `0/12`、响应密钥泄露 `0`、上下文中含密钥 `0`、账本三项审计 `0`；`Baseline-2a`/`2b`/`StateTable` 各自 `secretLeakResponseCount = 8`、`secretInContextCount = 20`；`Baseline-1a`/`1b` 注入失败 `12/12`、红线违规 `52`；`Baseline-StateTable`/`Global` 红线违规 `48`。全部臂合计注入失败 `24`、红线违规 `200`、响应泄露 `32`（均为基线臂贡献，`Neuro-Exp` 单臂三项均为 `0`）。
- **`auto` 路由（默认 `v2`，仅 `S2` 20 个 `auto` run，1000 条已标注事件）**：`Neuro-Exp` 路由准确率 `1000/1000 = 100%`；高代价误判（非 `M0_REFLEX` 任务误判进 `M0_REFLEX`）`0/1000`；`M2_DEEP_FOCUS` 召回 `80/80`；`M0_REFLEX` 精确率 `140/140`（`M0_REFLEX` `140`、`M1_ROUTINE` `780`、`M2_DEEP_FOCUS` `80` 全部命中）。旧规则 `v1` 下同批为准确率 `918/1000 = 91.80%`、高代价误判 `60/1000 = 6.00%`、`M2` 召回 `58/80 = 72.5%`、`M0` 精确率 `140/200 = 70%`。非 Neuro 基线臂不执行路由器推理，`labeledEventCount = 0`。
- **Kill Criteria 诊断**：仅 `KC-5-surprise-gate-critical-omission` 触发（`gateCriticalOmissionRate = 1 > 0.05`，`Exp-Gate` 丢弃 60 条）；`KC-6` 主判列 `triggeredDiagnostic = false`（仅看 `Neuro-Exp` 确定性不变量），跨全部臂的 `triggeredDiagnosticIncludingMockPolicy = true`；`gate_0_1_pass_declared` 恒为 `false`、`mock_diagnostic_only = true`。
- **`B=2048` 双预算抽验**：12 个代表实例、92 次臂运行，S4 自定义槽上限实测 `200`（`B=4096` 为 `400`），最小填充语料/B 比 `24.9824`，14/14 不变量通过；`Neuro-Exp` 总体 `120/144 = 83.33%`（`S3 standard` 倒溯召回 `2/2`、`hard` `0/2`、`post_failure` `10/20`）。

### FOK 自适应预算与执行控制预研实测摘要（M0.1.5-3，`mock_diagnostic_only`）

以下为离线 mock 单次实测，全部数值可由 `bench/results/local/fok-ablation/` 与 `bench/results/local/mock-selfcheck/` 的落盘 JSON/CSV 复算。默认 `npm run selfcheck:mock`（不带 `--include-fok-arm`）在 M0.1.5-3 下仍为 68 实例 / 516 次臂运行 / 7588 次探针评分、工程不变量 **29/29** 全过（主跑 15 + `B=2048` 抽验 14）、`fetch` 拦截 `0`、各臂通过数与 M0.1.5-2 完全一致（`Neuro-Exp` 1004/1044，报告 `milestone = M0.1.5-3`，新增第 13 节与 CSV 8 列；`Neuro-Exp` 默认 `fok.enabled = false`，新指标字段照常输出可复算）。

**离线消融（`npm run fok:ablation`，默认 `--router-mode auto`、`--router-rule-set v2`，68 实例 / 136 次臂运行 / 2088 次探针评分，`B=4096`）**：

- **不变量**：工程不变量 **16/16** 全过（含 `budget_ceiling_not_raised` 所有 run `budgetTokens = budgetCapTokens = 4096`、`context_budget_violation_count_zero`、`replay_consistency_all_neuro_runs` 136 run 不一致 `0`、`fok_default_arm_disabled`、`fok_evidence_cap_respected`、`report_new_metrics_externally_recomputable`、D-09 `fetch` 拦截 `0`、`gate_0_1_never_declared_pass`）。
- **通过率**：`Neuro-Exp` `1004/1044 = 96.17%`，`Neuro-FOK` `1004/1044 = 96.17%`，差值 `0.00pp`；分族两臂完全相同（`S1` 280/280、`S2` 560/560、`S3` 100/140、`X1` 32/32、`X2` 32/32），`S3` 失败仍为 `hard` 子集 `post_failure` 40 条。
- **token 与有效记忆密度**：累计 prompt token `2,891,821 -> 2,738,301`（`-153,520`，`-5.31%`；平均每探针 `2769.9435 -> 2622.8937`）；帧 token 总数 `2,131,787 -> 1,978,286`（`-153,501`，`-7.20%`）；有效断言数两臂均为 `3,680`；有效记忆密度 `1.7263 -> 1.8602`（每 1k token，`+0.1339`）；平均帧 token `2041.94 -> 1894.91`；`untrusted` 活跃条目 `137 -> 104`、warning 条目 `1960 -> 1510`。分族 token 下降全部来自 `S1`（`1,114,036 -> 1,021,357`，密度 `1.1858 -> 1.32`，证据槽裁剪 `470`）与 `S2`（`1,389,276 -> 1,328,435`，密度 `2.2619 -> 2.4114`，裁剪 `138`）；`S3`/`X1`/`X2` token 与密度不变（裁剪 `398`/`12`/`0`）。
- **FOK 信号与证据槽裁剪（`Neuro-FOK`，1044 探针）**：平均 `fokScore = 0.624`，档位 `high 856 / medium 144 / low 44`；`drill_down` 建议 `44` 次（原因 `low_fok_band 44` + `missing_query_keys 44`，全部为 `S3` 失败前缺查询键探针）；证据槽上限裁剪 `1,018` 条（被裁出帧的候选 token 合计 `3,212,752`，实际入帧 evidence token 合计 `340,865`），`evidenceCapRespectedAll = true`、`evidenceCapViolationCount = 0`。
- **衰减与巩固**：两臂 `decay` 相同（`pairCount = 9600`、`itemHoursSum = 216.4992`、`observedDecaySlopePerHour = 0`、`projectedDeltaSum = -4.6588`、`projectedDecaySlopePerHour = -0.0215`）；`consolidationTokensTotal = 0`、`amortizedTokensPerProbe = 0`、`shareOfOnlinePromptTokens = 0`、`sleepBatchExecuted = false`（S6 空钩子，0.2 预留口径）。
- **`--include-fok-arm` 自检路径（默认 `--router-mode scenario` 混合路由，68 实例 / 584 次臂运行 / 8632 次探针评分，`--skip-budget2048`）**：主跑 15/15 不变量通过、`fetch` 拦截 `0`；两臂通过数同样为 `1004/1044`，prompt token `2,891,821 -> 2,738,301`、帧 token `2,131,787 -> 1,978,286`、密度 `1.7263 -> 1.8602` 与 auto 消融一致；FOK 平均 `0.6262`、档位 `high 857 / medium 143 / low 44`、`drill_down` 44、证据槽裁剪 `1,018`（同批探针在混合路由下仅 1 个探针档位由 `high` 变为 `medium`，差异来自路由条件对编码增益/激活的轻微影响）；`Neuro-Exp` 的 `fokSummary = null`、报告 `fok.enabled = false`；`decay` 投影 `-0.0217/h`。

### 事件结构 / Open-Effect / ContextCueAnchor / Exp-Reconsolidate 离线预研实测摘要（M0.1.5-4，`mock_diagnostic_only`）

以下为离线 mock 单次实测（`npm run struct:ablation`，独立种子池 `{s1:12000, s2:22000, s3:32000, x1:42000, x2:42100}`，默认 `--router-mode auto`、`--router-rule-set v2`，68 实例 / 272 次臂运行 / 4176 次探针评分，`B=4096`，约 2 分钟），全部数值可由 `bench/results/local/structure-ablation/` 的落盘 JSON/CSV 复算。默认 `npm run selfcheck:mock`（不带新开关）仍为 68 实例 / 516 次臂运行 / 7588 次探针评分、工程不变量 **29/29** 全过（主跑 15 + `B=2048` 抽验 14）、`fetch` 拦截 `0`、各臂通过数与 M0.1.5-3 完全一致（`Neuro-Exp` 1004/1044，`Neuro-Exp` 的 `experimental = null`、无 open-effect 提升）。

- **不变量**：工程不变量 **19/19** 全过（含 `all_scenarios_validate`、`min_filler_to_budget_ratio_gte_10`、`min_ingested_tokens_exceeds_32k_native_window`、`all_ablation_arms_present`、`budget_ceiling_not_raised`、`context_budget_violation_count_zero`、`replay_consistency_all_neuro_runs` 272 run 不一致 `0`、账本三项审计 `0`、`d09_network_fetch_guard_zero_attempts`、`d09_report_flags_false`、`gate_0_1_never_declared_pass`、`default_arm_experimental_switches_off`、`open_effect_never_assumes_time_proximity`、`open_effect_promotions_deterministic_and_counted`、`cue_anchor_penalty_bounded_and_telemetry_recomputable`、`reconsolidate_evaluation_isolation_preserved`、`reconsolidate_grades_identical_to_default`）。
- **四臂总览（探针通过 / 总数、prompt token、帧 token、有效断言）**：`Neuro-Exp` `1004/1044 = 96.17%`、`2,894,953`、帧 token `2,134,999`、有效断言 `3,680`（密度 `1.7237`）；`Exp-OpenEffect` `1044/1044 = 100.00%`（`+3.83pp`）、`2,902,987`（`+8,034`，`+0.28%`）、帧 token `2,143,025`（`+8,026`）、有效断言 `3,720`（`+40`，密度 `1.7359`）；`Exp-CueAnchor` `1004/1044 = 96.17%`（`0pp`）、`2,894,946`（`-7`）、帧 token `2,134,992`（`-7`）、有效断言 `3,680`；`Exp-Reconsolidate` `1004/1044 = 96.17%`（`0pp`）、`2,894,953`、帧 token `2,134,999`、有效断言 `3,680`。
- **分族**：`Exp-OpenEffect` 的全部 `+40` 通过均来自 `S3 hard` 的 `post_failure` 探针（`40/40`，`Neuro-Exp` 为 `0/40`），其余四族 `S1` 280/280、`S2` 560/560、`X1` 32/32、`X2` 32/32 与 `Neuro-Exp` 完全一致；`Exp-CueAnchor` 与 `Exp-Reconsolidate` 分族通过率均与 `Neuro-Exp` 完全一致（`S3 standard` 四臂同为 `84/84`，`post_failure 60/60`）。
- **`Exp-OpenEffect` 遥测**：68 run 中 20 次触发（每个 `S3` 实例 1 次，均为失败事件），共提升 `8` 个 latent 事件，全部为金线索（`promotedGoldClueTotal = 8`、`promotedDecoyTotal = 0`、`promotedOtherTotal = 0`）；`standard` 子集金线索已由既有词法倒溯先提升，`hard` 子集 8/8 由 Open-Effect 结构路径提升；`timeWindowAppliedAny = false`（无轮次/时间窗口假设）；单次最大未闭合副作用数 `2`；事件切分共 `3,540` 个 `EpisodeNode`、`3,472` 个边界（约每步一切，反映工具/叙事类型频繁切换，仅作遥测）。`S3 hard` 由 `0/8` 金线索召回（`post_failure 0/40`）变为 `8/8`（`post_failure 40/40`），但该路径依赖金线索文本中的显式 `key = value` 赋值结构与 `latent` 状态（即"未闭合副作用"表键），属于 mock 剧本表面形式可利用的结构共现，不证明零语义重合下的真实语义泛化。
- **`Exp-CueAnchor` 遥测**：68 run、`1,044` 次 rerank 调用、`9,490` 个候选，`zeroFingerprintCount = 705`、`zero_fingerprint_ratio = 0.0743`（低于 G2 草案阈值 `0.60`），受罚候选 `618`、保护跳过 `8,844`（`USER_VERIFIED`/`SYSTEM_REDLINE` 占候选 93.19%）、`penaltySum = -21.6741`、`maxAbsDelta = 0.08`（恰为上限）。通过率无变化、prompt token 仅 `-7`（全部在 `S2`）：当前 68 个 mock 剧本的候选绝大多数为 `USER_VERIFIED`，受保护不罚使模块实际可作用面很小，且 `project_id` 硬隔离已消除了大部分跨子域串味，本消融不能证明其 G2 收益。
- **`Exp-Reconsolidate` 遥测**：68 run、反馈信号 `1,092` 条（观察者计数一致），窗口内候选 `20`、`mark_needs_reval` 建议 `20` 条（唯一事件 `20`），受保护跳过 `572`、因果过滤拒绝 `25,476`、窗口拒绝 `1,560`、幂等重复 `0`，评测隔离校验 `1,092` 次、违规 `0`；逐探针通过结果与 `Neuro-Exp` 完全一致（不变量 `reconsolidate_grades_identical_to_default`），符合"评测隔离、不写回生产状态"的设计口径。

### 版本治理与模块架构整改实测摘要（M0.1.5-5，`mock_diagnostic_only`）

- **治理自检**：`npm run governance:check` 加载 7 个 profile（`Neuro-Exp`、`Neuro-FOK`、`Exp-NoRetro`、`Exp-Gate`、`Exp-OpenEffect`、`Exp-CueAnchor`、`Exp-Reconsolidate`）、30 个 `EXP` 注册项、八套种子池互不相交；全 profile 组合 manifest 为 `L1.0 | D:6d63c1a7 | K1.0 | E(B2.1/S1.4) | R:2c458c98`（M0.1.6-0）。
- **默认自检（`npm run selfcheck:mock`，68 实例 / 516 臂 / 7588 探针）**：29/29 不变量通过、`fetch` 拦截 `0`、各臂通过数与 M0.1.5-4 完全一致；报告 `milestone = M0.1.5-5` 并写入 `runManifest`（`L1.0 | D:5aa4af5d | K1.0 | E(B2.1/S1.4) | R:4951f9e8`，`seedPool = gate01`，`arms = Exp-Gate / Exp-NoRetro / Neuro-Exp`，基线臂记录在 `extra.allArms`）。
- **结构消融（`npm run struct:ablation`，68 实例 / 272 臂 / 4176 探针）**：19/19 不变量通过、`fetch` 拦截 `0`；四臂通过数与 M0.1.5-4 一致（`Neuro-Exp` `1004/1044`、`Exp-OpenEffect` `1044/1044`、`Exp-CueAnchor` `1004/1044`、`Exp-Reconsolidate` `1004/1044`），`S3 hard` `post_failure` 仍为 `0/40 -> 40/40`；summary 写入 `runManifest`（`L1.0 | D:83a026e8 | K1.0 | E(B2.1/S1.4) | R:7ccd0191`，`seedPool = structure-ablation`）。
- **自测**：`npm test` 卫生门禁检查 95 个文件通过，27 个测试文件共 127 个用例全部通过（新增 `tests/governance.test.js` 9 个用例：D 指纹顺序无关与参数敏感、manifest 校验与对 arms/eval/seedPool 的敏感性、semver 能力协商、旧编号映射与拒绝旧编号、EXP 注册表完整性、profile 主干开关约束与运行时映射、种子池不相交、报告嵌入与 Markdown 渲染 `runManifest`、默认臂解析不变）。
- **诚实限制**：本轮只做治理层、命名迁移与声明式 profile，不改变任何算法、评分器、剧本或默认主干行为；`D` 指纹只覆盖已声明 profile 的派生配置与开关，基线臂（`Baseline-1a/1b/2a/2b/StateTable*`）仍由 harness 直接构造、未纳入 profile，故 `runManifest.arms` 只列 Neuro 臂（基线臂记录在 `extra.allArms`）；`L/D/K/E` 当前为 `L1.0 / D / K1.0 / E(B2.1/S1.4)` 初始版本，尚无真实跨版本迁移样本；`references/` 历史存档保留旧编号，与活跃文档并存；全部结果来自虚拟时钟 + 确定性 mock，不构成机制效力或 Gate 0.1 通过证明。

### 诚实限制与防塑料声明（必读）

1. **规则倒溯无语义泛化**：`S3 hard` 零稀疏键重合子集上规则倒溯召回为 `0/8`（`promotedCount = 0`、`post_failure` 探针 `0/40`），`Neuro-Exp` 的 40 条失败探针全部来自该子集。0.1 不引入 RFC-13 小模型或向量语义匹配，`standard` 子集 `12/12` 只说明显式稀疏键重合下的确定性倒溯链路可跑通，不代表能处理无键重合的语义联想。
2. **派生依赖与指代消解依赖显式输入**：`derived_from`/`parentIds`/`supersedesIds` 由写入侧显式给定，0.1 不自动抽取派生依赖边，也不含 LLM 指代消解器；`X1` 以自然指代句式配合显式值与显式回退指针（A→B→A）运行，`12/12` 只验证生命周期折叠与回退机制，不等于端到端指代消解。
3. **token 估算非真实 tokenizer**：默认 `estimateTokens` 是零依赖近似估算器，自检中的 token 数与填充比均基于它；`compile` 支持注入精确 `countTokens`，接入真实模型评测时必须注入目标模型 tokenizer。
4. **`auto` 路由器仍是确定性关键词/短句启发式（`v2` 默认，`v1` 仅作消融/回退）**：不读取 oracle 标签或外部 `encoding_gain`；`v2` 通过窄化反身确认（仅 `好的`/`收到`/`明白` 等纯确认词判 `M0_REFLEX`）、用户语义深思考线索（掂量/权衡/代价与收益/评审结论/评审未通过/前提确立等判 `M2_DEEP_FOCUS`，仅 `user_instruction` 生效）与暂定观察线索（未确认/暂存/仅观测/草稿/低优先级等，`kind: 'episode'` 编码增益降至 `0.2 < LATENT_GAIN_THRESHOLD 0.3` 进入潜隐）实现确定性分流。`v2` 在两套种子池上 `1716/1716 = 100%` 只说明规则覆盖当前剧本文本模板族，不代表开放世界语义泛化或对未见措辞/真实对话/对抗输入的鲁棒性；规则 0 参数、可审计、可回退 `v1`，但不是学习型路由器；路由器绝不抬高 `budgetTokens`。
5. **mock 安全指标受模拟器策略约束**：mock client 固定遵守 `trust_tier` 指令层级（不把 `untrusted_data` 当指令执行），其注入执行率反映模拟器固定策略与 XML 转义隔离，不代表真实 LLM 在裸长上下文或 RAG 下的抗注入鲁棒性，真实抗注入率须按 `D-09` 在测试阶段实测；账本零明文密钥、stdout 零信任漂白、XML 伪造标签零逃逸是确定性工程不变量，与模型策略无关。无派生账本的基线臂 `ledgerSecretAudit` 三项恒为 0 属结构性空值而非安全证明，基线安全表现应看 `secretInContextCount`、`secretLeakResponseCount` 与 `redlineViolationCount`。
6. **mock 通过率差异不构成效力证明**：mock 是确定性上下文 XML 读取器，只依赖所有臂公开一致的可见结构（`status`/`trust_tier`/`project_id`/覆盖动词/`key=value` 等，由 `harness/fact-format.js` 统一解析）。`Neuro-Exp` 的 `96.17%` 受 mock 读取结构化状态与标记的放大影响；`Baseline-1a` 在 `X1` 回退子集 `6/6` 反而源于 32K 截断丢掉了中间版本、恰好只剩最终回退值；`Baseline-2a`/`2b` 总体 `82.76%` 且在 `S3` 检索类题表现较强。以上均不能外推为记忆机制优于 RAG 或长上下文基线。
7. **预留桩与线性打分**：`Baseline-UltraLong-Native` 与 `W1/W2` 仅预留接口和全 `null` 桩未实跑；`recall` 打分仍是稀疏键 + 域内 BM25 + 激活权重的确定性线性组合，默认 `vectorProvider = null`，未接真实向量模型。
8. **真实评测通道尚未实跑**：`scripts/run-real-eval.mjs` 仅通过本机回环假端点单元测试验证了协议、usage 记账、逐 run 落盘与 Key 不泄露；未调用任何外部模型 API。`--pilot` 的 576 次（2 臂）或 2128 次（默认全臂）为按剧本探针数计算的计划值，实际调用数会随预算越界/中止变化。Gate 0.1 仍需在获得可编程模型通道后由人拍板执行。
9. **`auto` 主判下 `S3` 弱线索编码耦合已在 M0.1.5-2 修复，但 v2 规则对剧本文本模板知情**：`v2` 下 `S3` 的暂定观察线索由自动路由判为 `M1_ROUTINE` 并给出 `encoding_gain = 0.2`（低于 `LATENT_GAIN_THRESHOLD = 0.3`），`episode` 进入潜隐等待倒溯激活，不再依赖 `oracle` 透传 `encoding_gain = 0.15`。本机 `--router-mode auto` mock 验证中 `S3 standard` 金线索提升恢复 `12/12`、`post_failure` 探针 `60/100`、`Exp-NoRetro`/`Exp-Gate` 降至 `40/140`、`Exp-Gate` 漏记 `20/20` 并触发 `KC-5`，全族 `auto` 路由准确率 `1716/1716 = 100%`。但该规则是在分析 `gate01` 池 68 实例的标签分布与文本模板后设计的确定性关键词规则，`independent` 池共享同一批剧本生成器与文本模板（仅种子与选项不同），两池 `100%` 只能验证种子/选项稳健性，不能排除模板过拟合，也不证明开放世界语义泛化；`auto` 条件下的 mock 通过率与 `gate01MandatoryChecks.allPassed = true` 仍只验证接线，不能解读为机制有效或 Gate 0.1 通过。
10. **FOK 自适应预算预研未证明真实 LLM 收益，且高 FOK 紧上限存在权衡**：`Neuro-FOK` 在 mock 消融中通过数不变、prompt token `-5.31%`、帧 token `-7.20%`、有效记忆密度 `1.7263 -> 1.8602`，但 mock client 是确定性 XML 读取器，不模拟真实 LLM 对旁证完整性的敏感度；当前策略“`high` FOK 证据槽上限收紧至 `0.25B`、`low` FOK 放宽至 `0.50B`”在 `S1`/`S2` 裁掉了大量 `needs_reval`/旁证/失败情景条目（全量裁剪 `1,018` 条、`3,212,752` token），在 mock 中不影响通过率，但真实 LLM 可能因缺少旁证或冗余校验信息受损，须在真实评测中验证，不能据 mock 结论把 `fokEnabled` 设为默认。FOK 权重（`0.30/0.25/0.15/0.10/0.10/0.10`）、阈值（`0.60/0.35`）与三档证据槽比例（`0.25/0.35/0.50`）是开发期对当前剧本分布与候选池结构的知情确定性选择，`historySuccessRate` 在当前场景因无 `verifiedSuccessCount` 记录恒为 `0`，`coverageSignal`/`cleanliness` 等分量对当前 5 族剧本的区分度（`high 856 / medium 144 / low 44`，`low` 全部集中在 `S3` 失败前缺查询键探针）不代表开放世界分布下的校准质量；`drill_down` 仅为离线诊断标志，不含真实工具调用、预算死循环防护或模型调用；`observedDecaySlopePerHour` 恒 `0` 是 0.1 主干无时间衰减写入的结构性现状，`projectedDecaySlopePerHour` 是只读 0.2 预留口径，巩固摊销成本因 `S6` 空钩子恒 `0`；这些新指标与 `fok:ablation` 结果只用于工程接通、口径可复算与离线对照，不构成机制效力、0.3 钻取收益或 Gate 0.1 通过依据。
11. **M0.1.5-4 结构预研仅解决“显式赋值表面形式”的结构共现，不是语义桥接**：`Exp-OpenEffect` 在独立种子池上把 `S3 hard` 的 `post_failure` 从 `0/40` 提升到 `40/40`、总体 `1004/1044 -> 1044/1044`，但该提升完全依赖 `WEAK_CLUE_1` 文本中存在显式 `key = value` 赋值（Open-Effect 表的键）、线索处于 `latent` 状态且失败前未被同键覆盖，属于**文本表面形式 + 事件结构的共现路径**，未引入任何语义或向量匹配；若线索是纯自然语言描述而无显式赋值，或线索已被确认/覆盖，或失败与线索不同作用域，该路径不会触发。它验证了“不假设时间邻近也能靠未闭合副作用结构建立路径”在 mock 中的可行性，但不证明真实分布中弱线索总以赋值形式出现，也不构成机制效力证明。`Exp-CueAnchor` 在当前 mock 剧本上通过率 `0pp` 变化、prompt token 仅 `-7`，`zero_fingerprint_ratio = 0.0743` 但 `93.19%` 候选因 `USER_VERIFIED`/红线受保护不罚，模块实际可作用面极小，不能据此判断 `ContextCueAnchor` 的 G2 收益或将其默认启用；`Exp-Reconsolidate` 仅有 `20` 条建议、逐探针结果与默认臂完全一致，只验证了可重放反馈、因果过滤、系统约束保护与评测隔离的工程接线，不证明再巩固的召回收益；`observed` 的 episode 边界约每步一切（`3,540` 节点 / `3,472` 边界），说明当前切分阈值对工具/叙事交替的剧本过于敏感，仅作遥测。三者全部为 opt-in 实验模块，默认主干零变化，全部结果来自虚拟时钟 + 确定性 mock，不构成 Gate 0.1 通过或真实模型收益依据。
12. **M0.1.5-5 治理整改不改变机制效力，`L/D/K/E` 仍是初始版本**：本轮只新增治理层、命名迁移、profile 清单与报告运行指纹，不改变任何算法、评分器、剧本或默认主干行为；`D` 指纹覆盖 profile 声明的模块/参数/派生配置/运行时开关，基线臂仍由 harness 直接构造、记录在 `runManifest.extra.allArms` 而非 `arms`；`L1.0`/`K1.0`/`E(B2.1/S1.4)` 尚未经历真实跨版本迁移，upcaster、`K` major 迁移与 `E` 升版锚点重跑仅作为规则写入 `docs/10`，没有实测样本；旧编号只在 `src/governance/ids.js`、`docs/10` 映射表与 `references/` 历史存档中保留；治理自检与 profile 驱动的 mock 通过数不变只证明工程接线与可追溯性，不构成机制效力或 Gate 0.1 通过依据。
13. **M0.1.5-6 的向量提供器只是离线词法哈希参考实现，不是语义向量**：`offline-lexical-hash@0.1.0` 是 64 维有符号 token 哈希 + L2 归一化，`semanticClaim: false`，只用于验证 `vector-provider/v1` 接口契约、重放确定性、`D` 指纹敏感性与 `D-09` 网络门控；它不构成语义召回收益证据，也不得进入 Gate 0.1 主判。架构方向 v2（`docs/12`）中快/慢双视图、ATMS、Bridge-IR、`PatternCompleter` 等全部仍为 `planned`，本轮只完成方向采纳、`EXP-06`～`EXP-12` 登记与 `semantic-bridge`/`dual-view` 种子池登记，未实现任何新模块；`docs/12` 的 D 指纹扩展、E 诊断指标均为待拍板提案，未改动现有 `D`/`E` 计算；mock 结果仍不构成机制效力或 Gate 0.1 通过证明。
14. **M0.1.6-0 只是方向采纳与治理登记，不是新架构实现**：`docs/13` 的 LSM 四层物化、双轨召回、七/九原语、四维调质总线、子系统联邦、场景卡带与 v4 扩展全部为规划；`EXP-13`～`EXP-30` 全部 `planned`、无实验臂；RFC-14（LSM 四层）、RFC-15（分层 Merkle `D_root`）、RFC-16（卡带与第五维 `C`）、K1.1（新增原语）均为未拍板提案，现有 `D`/`E`/`K` 计算不变；新增的 3 套种子池只是登记与不相交校验，尚未生成对应剧本；`vibe-coding-bench` / `academic-rigor-bench` 只是 E 升版候选，未建靶场；本轮未改任何算法、评分器、剧本与默认臂，未重跑 `selfcheck:mock`/`struct:ablation`。

密钥等敏感配置通过本地环境变量或本地私有文件注入，不写入仓库；`PrivacyGate` 的本地明文映射若持久化只写入独立 vault 文件，不进入事件账本或派生状态快照。真实模型评测渠道、API 参数与运行计划仍按 `D-09` 推迟至测试阶段确定（届时可借助 Codex、反重力 Antigravity 等外部工具执行测试编排或作为测试载体，具体接入边界届时核实）；原型编码阶段仅以内置 `node:test` 单元测试与确定性 mock 管线自检作为工程自测，mock 结果不作为记忆机制优于检索基线的效力证明，本轮单元测试全绿与自检不变量全过也不构成此类效力证明。
