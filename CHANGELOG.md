# 更新日志

本文件记录本仓库的重要变更，格式参考 Keep a Changelog。当前阶段仅包含设计文档与实验准备内容，不发布正式 Release 或 npm 软件包。

## [Unreleased]

### 新增

- 实现里程碑 `M0.1.1` 与 `M0.1.2`（Node.js ESM 零外部依赖）：新增 `createClock` 单调虚拟时钟、`memory-event/v1` 事件与操作校验器、Append-only JSONL `EventLog`（fsync、seq/id 校验、前缀哈希链与截断尾恢复）、Proposal Journal 追加/排除读取器与两类载荷 schema、`PrivacyGate` 密钥/PII/高熵脱敏与本地 vault、`TrustTier` 权限矩阵与 XML 包装、`DerivedStore` 派生状态/快照与规范化 SHA-256、`SparseIndex` 三重作用域硬过滤、`BM25` 域内排序、`SUPERSEDES` 检测与冲突记录、`derived_from` 多跳脏标记传播与防环，以及统一 `rebuildDerived`（含 `featureDeps`/`trainedAgainstSnapshotDeps` 拓扑排序、中性默认值、`appliedAfterLedgerSeq` 锚点边界与最小 S2 标签校验）。新增 `scripts/check-hygiene.mjs` 门禁与 10 个 `node:test` 测试文件覆盖上述模块及确定性重放、硬卸载哈希一致性、R-01 边界和 C-16 中性默认用例；未包含 M0.1.3～M0.1.4 模块与真实模型 API 测试。
- 拍板冻结 `P-01`～`P-13`、`C-14`～`C-18` 与 `Q1`～`Q4` 推荐方案作为 0.1 实现基线（见 `PLAN.md` 2.2 与 12.2 节），并做编码契约补充勘误：`memory-event/v1` 新增持久化字段 `supersedesIds`（默认 `[]`）保证推翻关系可凭账本确定性重放，派生层时间统一取事件 `recorded_sim_time` 或显式查询时间参数，时钟接口统一为 `clock.nowMs()`/`clock.nowIso()`，同步清理 `PLAN.md` 1.1 节残留的「不推远端」旧文字。
- 归档面向外部编程模型的 M0.1.1～M0.1.2 开工交接提示词（`references/2026-12-26-prompt-handoff-m0.1.1-m0.1.2.md`），限定先交付时钟/schema/账本/PrivacyGate/TrustTier/派生层与统一 `rebuildDerived`/Proposal Journal/BM25/supersession/dirty-bit 与本地 `node:test` 自测，不包含 M0.1.3～M0.1.4 与真实模型 API 测试。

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
- 新增已拍板决定 `D-09`（真实模型测试渠道与 API 参数推迟到测试阶段确定，届时可使用 Codex、反重力 Antigravity 等工具；编码阶段仅做内置 `node:test` 与确定性 mock 管线自测），勘误 `D-02` 中「不推远端」过时表述以匹配既有 GitHub Private `main` 规则，补齐 `docs/00` 的 `D-05`/`D-06` 同步行；`PLAN.md` 合并终审修订版 `P-01`～`P-13` 推荐文本与 `C-14`～`C-18`，并以去重后的待拍板 `Q1`～`Q4` 替换旧 `Q1`～`Q6`（该批 P 与 Q 随后于 2026-12-26 拍板冻结）。
- 归档外部 8 个非 LLM 微型功能模型提案回复原文（`references/2026-12-26-tiny-models-reply-1.md`），新增批判性评审与合并选型文档（`docs/08-tiny-models-reply1-review.md`）：逐项指出收缩公式、闭式半群、双重滤波同化、插值边界与补召排序等代码/数学问题及参数漏算，提出参数去肥方案、梯队 A/B/C 合并路线、语义化微剧本命名映射，以及待拍板补充契约 C-14～C-18（含同一份固定账本上重放与确定性前向重算的硬卸载口径、`paramCount + frozenStatCount` 合并上限、禁下游特征回流上游等规则），同步更新 `PLAN.md` 8.5 节与 `docs/00` 待拍板条目。
