# 交接提示词（2026-12-30，M0.1.6-0 之后）

> 用途：把当前仓库状态交给新会话/其他编程模型继续推进。复制下面整段即可。

```text
你要继续推进 ContextPocket-neuro-exp 仓库。请先阅读本交接，再按"下一步"开工；不要重新设计已经拍板的架构。

## 一、仓库与工作方式（必须先遵守）

- 内层独立 Git 仓库：C:/Users/13401/Desktop/项目/ContextPocket-git/ContextPocket-neuro-exp（外层仓库 C:/Users/13401/Desktop/项目/ContextPocket-git 的 tracked 文件一律不要改，外层 HEAD 应保持 7fe04ff）。
- 纯 Node.js ESM（engines.node >= 22），零 npm 运行时依赖，node:test 测试，全部确定性、离线可复现。
- 每个子里程碑在内层仓库本地提交，不 push、不打 tag、不发布 Release/npm。
- 验证命令：npm test（卫生门禁 + governance:check + 全量单测）、npm run governance:check、npm run selfcheck:mock、npm run struct:ablation。
- 当前内层最新提交为 M0.1.6-0（架构 v3/生态/v4 采纳 + PLAN 重构），工作区应干净；开始前先 git log --oneline -3 与 git status 确认。

## 二、当前进度（已完成，不要重做）

- M0.1.1～M0.1.4：0.1 骨架全部落地（账本/派生/召回/工作台/路由/FOK/冲突传播/68 实例靶场）。
- M0.1.5-1～-4：测量口径、auto 路由 v2、FOK 预研、事件结构/Open-Effect/ContextCueAnchor/Exp-Reconsolidate 三个 opt-in 原型。
- M0.1.5-5：L/D/K/E 治理层、profiles/*.json、EXP 注册表、runManifest、RFC/CON/EXP 命名整改。
- M0.1.5-6：vector-provider/v1 契约与离线参考实现 offline-lexical-hash@0.1.0（semanticClaim: false）、docs/11 修正案草案、docs/12 架构 v2。
- M0.1.6-0：docs/13 架构 v3（LSM 四层 L0-L3、双轨召回、7 原语、4 维调质总线、7 子系统联邦）+ 生态（微内核/场景卡带/宿主适配器）+ v4 自有扩展（稳态与节律、类比迁移与自传体自我、元治理与架构自省、CounterfactualBranch/ControlIntent 原语提案、胶囊供应链安全）；EXP-13～EXP-30 登记（全部 planned）；8 套互不相交种子池；PLAN.md 已整体重写为唯一当前总规划，旧版存档 references/2026-12-30-plan-legacy.md。
- 实测：governance:check 7 profiles / 30 EXP / 8 池不相交；npm test 136 用例全过；selfcheck:mock 29/29 不变量（Neuro-Exp 1004/1044，S3 hard 0/8）；struct:ablation 19/19 不变量。

## 三、当前规划（读这些就够，不要再翻旧补丁）

1. PLAN.md（重构版，唯一总规划）：第 1 节硬约束、第 2 节现状、第 3 节目標架构、第 4 节模块矩阵、第 5 节治理与评测、第 6 节里程碑路线、第 7 节 Gate 0.1 Kill Criteria、第 8 节 0.1 已拍板契约摘要、第 10 节待拍板问题。
2. docs/13-architecture-v3-ecosystem-v4-expansion.md：v3/v4 架构依据与逐条采纳约束。
3. docs/10-chronicle-matrix-governance.md：L/D/K/E、命名、Profile、EXP、种子池规则。
4. 代码注释中的 `PLAN x.y` 章节号指向 references/2026-12-30-plan-legacy.md（旧版存档），不要按新 PLAN 的行号去理解。

## 四、不可逆硬约束（违反即返工）

- D-09：零 API Key、零网络；mock/离线结果不构成机制效力或 Gate 0.1 通过证明；真实评测等测试阶段拍板。
- 账本不可改不可删，模块不得写账本原件、不得改持久 activation、不得做"召回未引用即惩罚"的持久负向抑制；侧抑制只允许当次查询瞬时、零写回。
- 硬卸载后固定账本重放的派生哈希必须与"从未安装"一致；Proposal Journal 只存 PARAM_SNAPSHOT 与 EXTERNAL_NONDET。
- S3/S4 不得回流 S1/S2；模块间不直接互调，只经原语与仲裁器。
- 写入门控只影响 encoding_gain/排序/激活权重，永不阻断落盘。
- SourceTag 血缘只降不升；图式默认不得当作账本实证。
- 默认主干零变化：新能力全部 opt-in、绑定已登记 EXP 与独立种子池；不得改 mock/评分器/剧本，不得为刷分写特化捷径。

## 五、下一步（M0.1.6-1）

先让用户拍板 PLAN.md 第 10 节的 Q1/Q2（建议均为"是"）：
- RFC-14：双视图修订为 LSM 四层温冷物化（L0 纯内存工作台、L1 高保真情景块 + 时空网格坐标、L2 桥接图/微技能/折叠摘要、L3 语义图式/ATMS/视角水位，全部可由 WAL 重放）。
- RFC-15：模块独立版本 subsystem/module@semver 与分层 Merkle D_root（未拍板前现有 D 计算不变）。

拍板后按此顺序实施：
1. 写 docs/14-rfc-14-lsm-four-layer.md 与 docs/15-rfc-15-layered-merkle.md 提案（含兼容/迁移/硬卸载口径）。
2. 实现只读分层物化与内容寻址快照头 (L, D, K, sleep_epoch)、快照原子切换与失效检测。
3. 实现 S6 最小睡眠闭环（间隔/PER 调度 → NREM 折叠 → REM 桥接 → 资格迹归因 → 快照切换），全部确定性、逻辑时钟驱动、受 offlineLabelBudget/compactionOpsBudget 约束。
4. SourceTag 血缘原语落地（只降不升）。
5. 新单测覆盖：各层重放哈希一致、快照失效、原子切换、硬卸载与"从未安装"一致、默认臂行为不变；governance:check 与 npm test 全绿；独立 dual-view 种子池对照，如实写 mock 结果。
6. 完成后本地提交并同步 README/双 CHANGELOG/PLAN 第 2 节进度。

## 六、不要做的事

- 不要再给 PLAN.md 追加"修订节"补丁（用户已明确要求单一当前规划）；改路线就直接改 PLAN.md 对应章节并记录到第 11 节沿革。
- 不要实现在线语义向量主链路、不要把微型模型当通用 embedding、不要引入 npm 依赖或网络调用。
- 不要提前实现 0.2/0.3 的重型模块（PerspectiveEpistemicLedger、CerebellarForwardPredictor、MemoryPalaceIndex、卡带生态等）。
- 不要把规划文档里的模块当成"已实现"来汇报；EXP-07～EXP-30 当前全部 planned。
```
