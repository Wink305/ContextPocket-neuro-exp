# ContextPocket-neuro-exp 总体规划（Master Plan）

文档版本：v1.0（整合版规划）
整理日期：2026-12-26
适用范围：`ContextPocket-neuro-exp-0.1` → `0.2` → `0.3` 全周期设计、原型实现与认知压测评测。

> **阅读约定（重要）**
>
> - 本文件汇总了 `docs/00`–`docs/05` 与外部四轮架构提案评审的结论，是后续开发与评测的**唯一总入口**。早期 `docs/02-roadmap-draft.md` 保留作历史草稿，与本文不一致处以本文为准。
> - **硬约束（D-01～D-09，已拍板）**与**技术基线（RFC-01～RFC-13、CON-14～CON-18、Q1～Q4，已于 2026-12-26 按推荐方案拍板）**见第 2 节与第 12.2 节。编码若发现不可执行冲突，须登记提案修正，不擅自偏离契约。
> - **版本治理（2026-12-29 采纳）**：采用 L/D/K/E 编年史矩阵（Ledger / Derivation / Kernel / Eval），旧 `P-xx` / `C-xx` 编号已映射为 `RFC-xx` / `CON-xx`，新实验登记为 `EXP-xx`；详见 `docs/10-chronicle-matrix-governance.md` 与 `src/governance/`。
> - 文档与代码注释统一使用 UTF-8（无 BOM）、LF 换行；公式一律用纯文本表达（如 `effective_lr = base_lr * encoding_gain`），不使用 LaTeX 记号。

---

## 目录

1. [项目定位、八大痛点映射与边界](#1-项目定位八大痛点映射与边界)
2. [决策状态：硬约束 vs 推荐默认值](#2-决策状态硬约束-vs-推荐默认值)
3. [十条工程铁律（不可妥协的底层约束）](#3-十条工程铁律不可妥协的底层约束)
4. [总体架构与核心闭环](#4-总体架构与核心闭环)
5. [记忆分层、派生关系与生命周期](#5-记忆分层派生关系与生命周期)
6. [核心数据结构契约（0.1 最小集 + 前瞻预留）](#6-核心数据结构契约01-最小集--前瞻预留)
7. [关键机制与算法设计](#7-关键机制与算法设计)
8. [工程模块划分与目录结构（Node.js ESM）](#8-工程模块划分与目录结构nodejs-esm)
9. [认知压测靶场（Cognitive Sim Harness）](#9-认知压测靶场cognitive-sim-harness)
10. [版本路线、里程碑拆解与验收门禁](#10-版本路线里程碑拆解与验收门禁)
11. [前瞻接口、可选支线与外部技术核对](#11-前瞻接口可选支线与外部技术核对)
12. [风险登记册、开放问题与下一步行动](#12-风险登记册开放问题与下一步行动)

---

## 1. 项目定位、八大痛点映射与边界

### 1.1 核心命题

验证能否用一套**外置不可变事件账本 + 派生结构化记忆层 + 弹性预算工作台编译 + 离线巩固与按需钻取**的混合认知回路，替代「把所有历史对话持续塞进模型自带上下文窗口」的工作方式，并在跨会话长期运行中自动沉淀短期（工作）记忆与长期（语义/程序）记忆。

项目代号：`ContextPocket-neuro-exp`，版本按 `0.1`、`0.2`、`0.3` 递进；纯实验线，**不打 tag、不发 GitHub Release、不发 npm**；远端仅限 GitHub Private 私有仓库 `main` 分支（推送前确认，严禁转 Public）。

### 1.2 八大痛点到机制与评测的追溯矩阵

| # | 原始痛点 | 对应架构机制 | 验证场景 / 剧本 | 核心指标（含反向约束） |
|---|---|---|---|---|
| 1 | 容量有限，超长对话截断 | 外置不可变账本 + 硬预算工作台编译（默认 4096 tokens） | S1 地基抽离、S6 百轮长程演化 | 预算内任务成功率；单轮输入 token 上限不破 |
| 2 | 非持久记忆，跨会话丢失 | 本地持久化 JSONL 账本 + 派生状态库可重建；会话恢复重放 | 跨会话冷启动探针（0.1 内置用例） | 跨会话关键事实命中率；冷启动恢复耗时 |
| 3 | 注意力衰减（中间信息被忽略） | 稀疏键 + BM25 混合召回、当前有效版本优先、槽位化置顶关键证据 | S3 延迟引爆、多跳事实链 | 中部埋点事实召回率；证据槽准确率 |
| 4 | 成本与延迟随长度上升 | 外存检索按需注入，输入长度与工作台预算解耦；0.3 按需钻取 | 全部压测剧本对比 | **含返工重试、巩固与钻取的端到端总 token 与总耗时**（不只算单轮 Prompt） |
| 5 | 易受无关/矛盾信息及提示注入干扰 | TrustTier 信任域分级、XML 来源隔离、外部内容不可直接改写高信任事实或写负向规则 | 注入交叉测试、S2 AB-AC 语境切换 | 提示注入执行率 = 0、跨语境串味率；当前有效事实召回率 |
| 6 | 无真正理解式记忆、召回不稳、事实过时 | `SUPERSEDES` 显式推翻 + 双时间窗口（validFrom/validTo）+ `derived_from` 级联脏标记 | S1 地基抽离与级联修订 | 当前有效事实准确率、**僵尸结论残留率**、过时事实冲突率 |
| 7 | 隐私与合规风险（敏感信息被复述泄露） | PrivacyGate 写入前密钥/PII 脱敏与本地映射、按作用域与信任域过滤工作台 | 隐私泄漏交叉测试 | 密钥/PII 外发率 = 0、占位符回填正确率、正常信息可用率 |
| 8 | 无法自动沉淀长期与短期记忆 | 短期：感觉缓冲 + 活跃派生层 + 延迟激活；长期：离线睡眠巩固蒸馏 `SemanticRule` 候选（0.2） | S4 混合任务流、S5 诱饵免疫、S6 语义升华双轨 | 迁移题正确率、规则幻觉率（< 3%）、诱饵沉降率；人工审批兜底比例 |

### 1.3 与 ContextPocket（CP）主项目的边界

- 本仓库物理位置为 `ContextPocket-git/ContextPocket-neuro-exp/`，但拥有**独立 `.git`**；外层 CP 通过本地 `.git/info/exclude` 忽略本目录。
- 严禁修改 CP 主仓库 tracked 文件、分支 HEAD、tag 或已发布 Release；严禁在 CP 仓库执行 `git add ContextPocket-neuro-exp`。
- 可复用方式：原型在 Node.js 中**只读 import** CP `shared/` 中的纯函数模块（如需要），或在本地实现精简等价逻辑；不得向 CP `shared/` 反向写入实验代码。
- 运行时状态（`activation`、`stability`、索引等高频变动数据）一律存派生状态库，**不回写 Markdown 原件**，避免内容哈希漂移。

### 1.4 愿景定位：挑战「堆窗口长度」军备竞赛（中等原生窗口 × 外置记忆）

> **愿景目标（已确立方向，非无条件承诺）**：不依赖把原生上下文窗口一路堆到 100 万甚至 400 万 token，而是让一个原生窗口只有 **20 万～30 万 token** 的模型借助本工具，在可寻址记忆规模上覆盖并挑战 **400 万～500 万乃至更大**历史资料量，并在特定核心任务域上做到**比原生超长窗口更准、更有效、更快速、更便宜**。同时，消费记忆的主体不局限于 LLM / VLM，架构预留世界模型（World Model）及未来模型范式的标准接口。

这一愿景在工程上定义为以下三个可度量量，而不是抽象口号：

- **记忆扩展倍率**（`MemorySpanRatio`）= 外置可寻址历史总 token（或等价观测块数）/ 单次送入模型的原生上下文 token 数。例如外置索引覆盖 500 万 token 历史、每轮工作台输入 2 万 token，则 `MemorySpanRatio = 250x`（相对 25 万原生窗口也能承载 20 倍以上的历史跨度）。
- **有效记忆质量**（Effective Memory Quality）：在超长历史下回答当前有效事实、追踪派生因果、识别已推翻结论、还原历史细节的正确率，而不是仅看「塞没塞进去」。
- **四维帕累托组（Pareto Quadruple）**：同一组测试同时比较 `(任务质量得分, 端到端延迟含 TTFT 与工具往返, 全链路真实货币成本 USD 含缓存命中与离线开销, 原生上下文占用 token)`。只有四维不被单一指标绑架，才算真正「超越窗口堆叠」。

#### 1.4.1 截至 2026-12-26 的外部市场与能力事实核查

以下为联网核实到的一手或注明二手的数据（全部标注发布/发表日期与参评对象；厂商自报基准不等于独立第三方实测）：

| 对象与日期 | 窗口/架构与公开指标 | 对本愿景的启示与警示 |
|---|---|---|
| **SubQ Savant**（Subquadratic，2026-12-02 发布，厂商自报数据）——很可能就是你看到的那个 400 万上下文读长资料模型 | 4M token 窗口，采用自研稀疏注意力 SSA（官方称每层 prefill 注意力 FLOPs 比稠密 GQA 少 575 倍：2.0 PFLOP vs 1,157 PFLOP）。自报 RULER：128K 为 98.0%、1M 为 97.5%、2M 为 97.2%、3M 为 95.0%、4M 为 92.6%；AA-LCR 84.5%（对比表中 Sonnet 5.5 为 82.2%、Haiku 5.5 为 81.8%），DeepSWE 66.4%（对比 Sonnet 5.5 为 71.0%）。**P50 首字延迟（TTFT）实测曲线：4K 为 0.17s、512K 为 5.85s、1M 为 10.28s、2M 为 21.35s、3M 为 32.8s、4M 为 45.0s**（4K→4M 延迟上升约 264 倍，呈近似线性增长而非恒定）。定价：输入 $0.10/M token、输出 $0.50/M、缓存输入 $0.01/M。来源：`https://subq.ai/introducing-subq-savant`（2026-12-02）；第三方评论指出其指标与效率尚未有独立验证（`https://azeemhassni.com/blog/wire-subquadratic-savant-4m-token-model/`，2026-12-03）。 | **强敌不能轻视**：静态长文检索已做得很强，且暖缓存极便宜（4M 缓存输入仅约 $0.04）。但官方数据同样暴露三点硬伤：①**延迟随输入长度近似线性拉长**，4M 首字要等 45 秒，不适合高频交互循环；②即便换稀疏注意力，RULER 从 128K→4M 仍掉了 5.4 个百分点；③DeepSWE 上并未全面超过 200K 级窗口模型。且它自己公布的后训练分析承认「减少推理循环会增加幻觉，必须额外做拒答校准」。 |
| **SubQ 官方对「模型外管理上下文」的批评**（2026-12-02 同一页面） | 官方明确列出两条传统路线缺点：模型外检索/压缩/驱逐（RAG）会在模型知道需要什么之前丢信息；循环读上下文延迟和成本高且仍可能漏。 | 这是咱们必须正面回答的「敌方法庭辩词」。本架构的回应不能只是普通 RAG：必须强调**审计账本 100% 无损落盘（不存在提前物理丢弃）+ 元记忆显式暴露遗漏/冲突计数 + 0.3 Mem-MMU 按需钻回原文 `fetch_raw`**——即「工作台有界，但证据池无损且可回查」。 |
| **Claude Opus 4.6 / Sonnet 4.6 1M 上下文 GA**（Anthropic，2026-02-05 发布，2026-03-13 全量开放） | 1M 标准定价（Opus $5/$25、Sonnet $3/$15 每 M token），官方自报 MRCR v2 8 针检索：Opus 4.6 在 256K 为 **93.0%**，到 1M 降至 **76.0%**（Sonnet 4.5 为 18.5%）。来源：`https://claude.com/ja/blog/1m-context-ga`（2026-03-13）、`https://www.anthropic.com/news/claude-opus-4-6`（2026-02-05，2026-12-26 检索）。 | 即便是最强阵营的主力模型，长上下文容量翻倍到 4 倍时，多针检索准确率仍出现约 **17 个百分点**的明显衰减（context rot 真实存在，只是程度减轻）。 |
| **百万级窗口多跳能力实证研究**（arXiv 2605.02173，2026-05，文言文语料测试 Gemini 3.1 Pro、Claude Opus 4.7、GPT-5.5、Qwen3.6-plus、DeepSeek V4 Pro） | 最强模型在 1M 的**单针检索**已接近满分（18/18 全对）；但**三跳链式推理**在 512K→1M 出现明显分化：GPT-5.5 从 4/5 跌至 2/5、Qwen3.6-plus 从 4/5 跌至 0/5、DeepSeek V4 Pro 平滑下滑。来源：`https://arxiv.org/pdf/2605.02173`（2026-05，2026-12-26 检索）。 | **「标称窗口 ≠ 有效推理窗口」的核心证据**：单点捞针正在失效，未来能拉开差距的是多跳依赖、矛盾消解、状态更新与因果追踪——这正是 `supersedes` + 断言图的主场。 |

#### 1.4.2 诚实划界：在哪些战场赢 4M，在哪些战场不硬拼

愿景要变成可证伪的科学胜利，必须选对比较工况。**如果把评测只放在「静态只读资料 + 完全相同前缀反复提问 + 单针检索」上，我们是在拿自己最弱的牌去碰 4M 原生模型最硬的盾**（对方暖缓存输入只要 $0.01/M，检索准确率又有 90%+）。真正属于外置记忆优势、且能正面挑战 400–500 万窗口的主战场是：

| 工况维度 | 原生 4M 超长窗口路线 | 本工具（20–30 万窗口 + 外置记忆） | 预期结果（待实测验证） |
|---|---|---|---|
| **状态高频变更与推翻（动态 Churn）** | 新事实追加进窗口，旧矛盾事实仍在注意力范围内互相干扰；若改动前缀中部内容则**前缀缓存整段失效**，需重新 prefill 数百万 token | `supersedes` 在写入前就把旧值折叠出当前状态槽；只把变更后的精简工作台送进模型 | **准确率与成本双优**：过时事实冲突率更低，缓存未命中时的输入 token 少 1～2 个数量级 |
| **跨会话与超窗口持续累积（无限期历史）** | 受 4M 物理上限封顶，超出后仍需外部摘要压缩 | 磁盘账本 + 分层索引持续累积数亿 token，模型永远只看当前相关切片 + 可钻取原文 | **规模扩展性碾压**：记忆规模与模型窗口参数彻底解耦 |
| **交互式响应延迟（TTFT）** | 4M 满窗口 TTFT 达 45s 量级（官方 P50），多轮 agent 循环延迟急剧放大 | 单次工作台稳定在 2K–16K token，本地召回毫秒～百毫秒级 | **延迟低 1～2 个数量级**，适合高频交互工具链 |
| **严格隐私与权限隔离（痛点 7）** | 敏感信息一旦拼进 4M prompt 就已被模型服务商看见，「塞进上下文再想保密」不可逆 | 在离开本机前由 PrivacyGate 与 scope/ACL 硬过滤，按当前权限最小披露 | **合规性代差**：模型物理上看不到未授权数据 |
| **反事实分叉与多智能体视角隔离** | 把不同假设分支混在同一 prompt 里必然互相污染 | `branch_id` / `perspective_id` 硬隔离 + 显式 MERGE | 天然支持多分支并行推演互不串味 |
| **静态只读暖缓存单针/少跳问答**（诚实划为**非主战场**） | 前缀缓存命中后成本极低，专用长窗口模型 RULER 已超 92% | 召回漏斗若漏抽关键实体，反而可能答错 | **允许平局或小幅落后**：这一格只作为公平性对照如实公布，不吹牛全胜 |

#### 1.4.3 新增对照臂：直面原生超长窗口模型（不打稻草人）

为了让「20–30 万打赢 400–500 万」的结论经得起外界质疑，靶场必须加入 **`Baseline-UltraLong-Native`（原生超长窗口直塞对照臂）**：

- `Baseline-UltraLong-4M`：直接调用原生支持 4M 的模型（如 SubQ Savant，调用时记录其确切模型版本与日期）塞入完整原始语料（例如 400–500 万 token 全集），不做我们的记忆编译。
- `Baseline-UltraLong-1M`：调用 100 万窗口主力模型塞入其窗口上限内语料，作为主流旗舰参照。
- 我方挑战臂（`Exp-MidWindow-Neuro`）：固定同一个**原生窗口仅 200K–300K** 的模型，只通过本工具喂入 4K–16K 编译工作台，允许在 0.3 阶段使用预算受限的 `Mem-MMU` 钻取。
- **双工况强制同时跑**：
  - `W1 静态只读暖缓存`：同一批长资料连续追问，允许各系统充分复用前缀缓存（对 4M 最友好的工况，检验我们差距有多大）。
  - `W2 动态演进冷/变前缀`：在问答过程中持续插入新事实、推翻旧配置、修订代码并改变上下文顺序（模拟真实研发状态变更，前缀缓存频繁失效）。所有成本与 TTFT 按 API 返回的真实缓存命中/未命中计费字段核算，同时报告 W1 与 W2 两组四维帕累托表。
- **超越判据（愿景量化目标，建议阈值）**：在 W2 与跨会话超窗口工况下，`Exp-MidWindow-Neuro` 的当前有效事实/多跳任务质量显著高于 `Baseline-UltraLong-4M`（目标高出 ≥ 5～10 个百分点），且 P50 端到端延迟低 ≥ 5 倍、总货币成本低 ≥ 50%；在 W1 上质量差距控制在可接受范围内（或凭钻取追平），同时报告内存账本占用成本。

---

## 2. 决策状态：硬约束 vs 推荐默认值


### 2.1 硬约束（已拍板，不再重议）

| 编号 | 内容 |
|---|---|
| D-01 | 代号 `ContextPocket-neuro-exp`，版本按 `0.1` / `0.2` / `0.3` 递进 |
| D-02 | 纯实验线：**不打 tag、不发 GitHub Release、不发 npm**；远端仅限 GitHub Private 私有仓库 `main` 分支（推送私有 `main` 前确认，严禁转 Public） |
| D-03 | 核心目标：推翻对模型自带上下文窗口的依赖，模仿人类记忆机制解决八大痛点，重点实现**自动沉淀短期与长期记忆** |
| D-04 | 决策、思考、评审与规划完整保存在本地仓库 |
| D-05 | 仓库位于 `ContextPocket-git` 下独立子目录 `ContextPocket-neuro-exp/` 并单独 `git init`；与外层 CP 隔离 |
| D-06 | `README.md` 与 `CHANGELOG.md` 必须客观、专业、克制，不写「用户说/要求/建议」等对话归因表述；内部决策文档可区分已拍板与待拍板 |
| D-07 | **长期愿景目标**：不走单纯堆原生上下文参数（100 万、400 万 token 窗口）的路线；以 20–30 万原生窗口模型 + 本工具冲击 400–500 万乃至更大规模记忆，追求更精准、更有效、更快速、更便宜。该指标是**待实测检验的目标假设**（分工况验证，不做无条件全胜承诺，见 1.4 节） |
| D-08 | **长期适配愿景**：消费记忆的模型主体不局限于 LLM / VLM，未来适配世界模型（World Model）等模型范式；架构现在就预留载体无关的记忆事件与适配接口（具体接口契约见 11.3 节与 RFC-10） |
| D-09 | **测试执行与 API 配置延后**：真实模型评测/测试推迟到测试阶段进行，届时由人选用 Codex、反重力（Antigravity）等工具或渠道测试；`baseURL` / `model` / `apiKeyEnv` 与真实 API 冒烟、全量验收运行计划当前不锁定、不填写、不执行。0.1 编码自检仅指内置 `node:test` 与虚拟时钟 + 确定性 mock client 本地管线自测（零 API Key、零网络调用），mock 结果不作为记忆机制优于基线的效力证明 |

### 2.2 已拍板技术基线（RFC-01～RFC-13 终审合并修订稿，2026-12-26 经 Q1 拍板）

以下默认值已吸收五轮外部提案、全部评审修正、微型功能模型两轮评审与外部终审建议复核合并（详见 `docs/09-decision-review-synthesis.md`；RFC-01～RFC-10 为 0.1 主干及前瞻接口默认项，RFC-11～RFC-13 为可插拔模块、对外交付形态与微型功能模型层的扩展提案，已于 2026-12-26 通过 Q1 拍板冻结为 0.1 实现基线，见 12.2 节。其中 RFC-11～RFC-13 对应的插件与小模型代码实现仍按既定顺序推迟至 0.1 主干基线验收后的 0.1.x 及后续阶段，0.1 主干仅落最小骨架与 Journal 契约）。

| 提案号 | 推荐默认值 | 来源与修正说明 |
|---|---|---|
| RFC-01 | 主线押 **PGW 外置认知回路减法版**（方案 A 主干）：0.1 外存工作台 + 显式时间线；0.2 睡眠巩固；0.3 按需记忆钻取（Memory Syscall 轻量版） | 第一轮评审；Micro-LoRA 降为可选支线，KV Cache 热拼接不进主线 |
| RFC-02 | 实现语言 **Node.js（ESM `.mjs` / `.js`，`type: module`）**，原型运行时**零外部依赖**（JSONL + 自建倒排/BM25；测试用 `node:test`）；仿真打分器同为 Node.js（`eval-runner.mjs`，不用 Python `eval_runner.py`） | 复用 CP JS 生态，避免跨语言 IPC；向量检索后续作为可插拔 provider |
| RFC-03 | **审计流水 100% 追加写入 + 活跃派生层默认激活**；不做入口不可逆丢弃；在线 `SurpriseGate` 仅作可开关 A/B 消融组 | 第一、三、四轮评审合并修正 |
| RFC-04 | 混合召回：0.1 必选底座为「稀疏作用域键（至少含 `branch_id`、`perspective_id` 及实体/命名空间键）等值硬过滤 + 自建 BM25」；0.1 仅预留只读异步 `VectorRetrieverProvider` 接口（默认 `null` 空实现），不引入本地 embedding 运行时；`Baseline-2b` 必须复用与被测系统完全一致的作用域硬过滤谓词以保证公平对比 | 第二轮评审；终审合并修订，2026-12-26 已拍板 |
| RFC-05 | `branch_id` / `perspective_id` 进 0.1 schema（默认 `'main'` / `'global'`），**读路径同步等值过滤**；CoW 祖先链继承与 MERGE 放 0.2，跨分支 Diff 只产 `proposed` 假设 | 第三轮评审 |
| RFC-06 | `cognitive_mode` / `encoding_gain` / `BudgetProfile` 进 0.1 协议；工作台采用高水位滚动压缩 + `PinnedVariables` 钉住区 + 固定保留最近 2～3 轮原始对话缓冲（纳入硬保底预算，不得被滚动压缩或插件槽位挤出，上限由 Q2 规定）；`effort-router.js` 在 0.1 仅支持 `oracle`（剧本标签透传）与 `auto`（显式确定性规则粗分）两种模式并分账报告评测指标 | 第二、四轮评审；终审合并修订，2026-12-26 已拍板 |
| RFC-07 | 信任与安全：`TrustTier` 优先于 `encoding_gain`；负向记录 `FailureEpisode` 只接**结构化可信信号**（退出码/测试 runner/当前用户指令）；0.1/0.2 **禁止硬否决闸**（0.2 仅 advisory 卡片并测误拦截率） | 第三、四轮评审 |
| RFC-08 | 元记忆进 0.1（修订口径）：`slot_coverage`（槽位覆盖率，主）+ `query_key_coverage`（辅）、`unresolved_conflicts`、`source_drift_count`（替代纯天数 staleness）、`pruned_high_salience_count`；冲突硬约束是**显式披露来源**而非禁言 | 第三轮评审 |
| RFC-09 | 0.1 靶场优先三大主剧本（S1 地基抽离级联修订、S2 AB-AC 显式语境切换、S3 延迟引爆倒溯捞回）与注入/指代交叉测试集；全链路注入虚拟时钟 `clock.nowMs()`，禁止业务模块直接调用 `Date.now()`；基线组固定包含 Baseline-1a/1b/2a/2b/StateTable；`Baseline-UltraLong-Native`（原生超长上下文直塞）与冷/暖缓存双工况在 0.1 仅预留 runner 接口、报告字段与 mock 适配桩，不纳入 0.1 强制实跑门禁（真实 API 实跑整体按 D-09 延后到测试阶段决定） | 第四轮评审 + 1.4 节 + 终审合并修订，2026-12-26 已拍板 |
| RFC-10 | 0.1 仅定义 `MemoryConsumerAdapter` 接口规范（`render(workspaceFrame, options)`）及默认 `TextLlmAdapter` 实现，并在 `schema/` 目录落盘 `transition-event/v1` JSON Schema 草案与 `rollout_branch` 命名约定；VLM 图文卡片适配器、世界模型状态/转移约束适配器及想象 rollout 隔离运行逻辑全部延后至 0.2/0.3，不在 0.1 编写非文本渲染或模拟代码 | 11.3 节 + 终审合并拆分，2026-12-26 已拍板 |
| RFC-11 | 可插拔模块契约：保留 6 插槽命名规范，但 0.1 主干仅实装 `S2_post_ingest_derive`、`S3_recall_rerank`、`S4_workspace_slot` 三插槽调度与最小 `ProposalArbiter`，`S1_pre_ingest`/`S5_post_action_feedback`/`S6_sleep_batch` 仅留空钩子签名（不写调度队列）；插件标签只写派生层不写账本原件；Proposal Journal（`proposal-journal.jsonl`）只持久化 `PARAM_SNAPSHOT` 与 `EXTERNAL_NONDET` 两类载荷（0.1 纯主干运行时允许为空文件），硬卸载一致性通过「在同一固定审计账本上按 `excludeDerivedBy` 过滤 Journal 后，全量重跑保留的主干与模块确定性派生算子」保证；幂等键仅含模块版本、插槽、触发事件 ID 与目标键，不含时钟读数；时间尺度统一 `clock.nowMs()`；重排前 `baseScore` 归一化至 `[0,1]`；插件禁用 `SYSTEM_REDLINE` 标签与持久 `activation` 乘子；grounded 锚点只认 `USER_VERIFIED` 确定性判定与 `tool_exit_code`/`test_runner` 结构化结论，排除 `tool_stdout` 自由文本；S3 区分池内 `rerank_score_delta`（净 delta 汇总截断 `[-0.25, +0.25]`，`USER_VERIFIED` 与红线禁净负 delta）与池外 `propose_candidate_injection`（`{ eventId, priorScore01, reason }`，`priorScore01 ∈ [0,1]`，须过白名单与 `SUPERSEDES` 过滤）。`LineageGuard` 与 `ContextCueAnchor` 不进 0.1 主干，延至 0.1 主干基线验收通过后以 0.1.x 独立 A/B 接入 | `docs/06` + `docs/09` 终审合并修订，2026-12-26 已拍板 |
| RFC-12 | 对外交付形态分层：0.1 只交付与宿主无关的内核 `MemoryRuntime`（Node.js 库）+ CLI + `harness/` 压测靶场（runner 自身模拟 Hook 调用 `compileFrame` / `onToolResult`），不写特定宿主专属壳；未来接入真实 agent 采用分层外壳——Hooks（或黑盒客户端的 OpenAI 兼容反向代理）接管每轮自动落盘、工作台装帧与工具反馈回路，MCP Server 提供 0.3 按需钻取工具（查证据、钻原文、查血统），薄 Skill 仅作输出块语义与工具使用说明书 | 2026-12-26 交付形态讨论确认纳入提案，2026-12-26 已拍板（详见 11.4 节） |
| RFC-13 | 微型参数化功能模型层（非 LLM）：可训练参数 `paramCount` 与冻结统计量 `frozenStatCount` 分别报告、合并受 `<= 100,000` 上限约束（遵守 CON-15）；纯 JS `Float64Array` 推理（同步在线插槽单次 `<= 2ms`，零外部运行时），沿用 `ZERO_LLM`；在线严格只读参数，离线参数快照以 `PARAM_SNAPSHOT` 写入 Proposal Journal，重放时绝不重新训练，仅在 `appliedAfterLedgerSeq` 边界按序加载生效快照并随固定账本重跑确定性前向算子；训练 seed 池（如 `[10000,19999]`）、评测 seed 池（如 `[50000,59999]`）与独立盲测池严格隔离；特征禁含裸 `eventId`、剧本专属字符串及剧本真值答案标记；主对照组为同模块启发式硬编码版，打不过即淘汰；每个非平凡预测附 Top-3 特征贡献解释。所有 RFC-13 模型均不进 0.1 主干，仅在 0.1 主干基线验收通过后按 0.1.x 独立赛道接入 | `docs/07` + `docs/08` + `docs/09` 终审合并修订，2026-12-26 已拍板 |

---

## 3. 十条工程铁律（不可妥协的底层约束）

1. **原件不可变，派生可重建**：审计事件写入后永不修改、永不物理删除；`supersededBy`、`validTo` 的实际生效、激活度、索引全部放派生层计算，删除派生库后可从账本完整重放恢复。
2. **「不激活」不等于「丢弃」**：任何门控或路由只能改变派生层的初始激活度、检索权重或工作台预算，绝不能阻止原始事件进入本地审计账本。
3. **信任上界先于编码增益**：先由来源确定 `trustTier`（决定能否进工作台高优槽、能否推翻旧事实、能否参与蒸馏），再按 `encoding_gain` 调整粒度与初始激活。外部不可信网页/工具文本里写 `encoding_gain = 1.0` 也不会变成高信任事实。
4. **单一时钟源**：所有衰减、过期、`sim_time` 推进、`staleness` 与触发器超时一律读取注入时钟接口 `clock.nowMs()` 或 `clock.nowIso()`（由 8.2 节 `createClock` 提供，替代早期 prose 中的 `clock.now()` 写法）；业务代码与打分逻辑中**禁止直接调用 `Date.now()`**（仅性能计时器 `performance.now()` 可用于统计真实墙钟耗时）。
5. **预留字段必须读时生效**：schema 中出现 `branch_id` 或 `perspective_id`，所有查询与索引接口就必须强制过滤，禁止「写了字段但查询全局扫」造成跨分支/跨视角串味。
6. **负向知识只信结构化来源，0.1/0.2 不硬拦截**：`FailureEpisode` 只由工具退出码、测试 runner 结果、当前轮真实用户角色消息触发写入；绝不从不可信文本抽取「用户否决/报错」生效。前向拦截只做提示卡片，防死锁与「否决投毒」自锁。
7. **元记忆披露不确定性而非禁言**：存在未消解冲突时，硬约束是输出必须声明冲突并列出双方锚点，不得把任一方说成定论；钻取与 VERIFY 永远有次数与 token 硬上限。
8. **指针永不衰减出索引**：对 `EXTERNAL_POINTER` 类外部记忆，可衰减的是内联原文快照，**指针 + 定位符（locator）+ 一句话摘要**必须长期保留；源文件哈希变化时标记 `source_drift` 而非沿用旧值。
9. **评测公平与反作弊**：所有对照组共享主模型、采样参数、系统提示、工具集、预算上限与可用元数据（含 `context_env`）；任何单一正向指标必须配反向约束指标；关键事实与标准答案由纯脚本按种子生成。
10. **文档与仓库卫生**：README/CHANGELOG 客观专业无对话归因；密钥与 API Key 只走环境变量或 gitignored 本地文件；不外泄 CP 主仓库状态。

---

## 4. 总体架构与核心闭环

### 4.1 系统全景架构图

```mermaid
flowchart TD
  subgraph IN["输入与运行时事件源"]
    U["用户消息 / 任务目标"]
    TE["工具执行结构化信号<br/>exit_code / 测试 runner 结果"]
    TX["工具输出与外部文本<br/>默认 TrustTier = EXTERNAL_UNTRUSTED"]
    CLK["注入式逻辑时钟 Clock<br/>sim_time + FAST_FORWARD + SLEEP_CYCLE"]
  end

  subgraph PRE["入口预处理层（零丢弃）"]
    PG["PrivacyGate<br/>密钥与 PII 正则/熵检测脱敏 + 本地映射"]
    TT["TrustTier 与来源标注器<br/>区分结构化信号与不可信文本"]
    ER["Effort & Mode Router<br/>0.1 透传 cognitive_mode / encoding_gain<br/>区分 oracle 与 auto 模式"]
  end

  subgraph STORE["不可变真相层与派生状态层"]
    subgraph IMM["不可变审计账本（Append-only JSONL）"]
      EL[("Event Log<br/>全量原始事件 100% 落盘<br/>branch_id / perspective_id / TrustTier")]
      RL["Pinned Redlines 独立红线文件<br/>仅显式用户指令可写 永不衰减"]
    end
    subgraph DER["派生状态与索引（可删可重建）"]
      GS["有效断言与关系索引<br/>supersedes / derived_from / validFrom-validTo"]
      IX["混合检索索引<br/>稀疏键倒排 + BM25（向量 provider 可插拔）"]
      DS["派生权重状态<br/>activation / stability / lifecycleStatus"]
      FEP["FailureEpisode 仓<br/>仅接结构化失败信号 观察模式"]
    end
  end

  subgraph PROC["记忆加工与调度层"]
    SSW["Supersession & Dirty-Bit 引擎<br/>关闭旧窗口 + 传递标记 NEEDS_REVAL"]
    RTC["Retroactive Promoter 倒溯激活器（0.1 S3）<br/>失败信号触发扫描尾部未高亮事件"]
    WC["WorkspaceCompiler 弹性工作台编译器<br/>槽位竞价 + 高水位滚动压缩 + PinnedVariables"]
    MP["Metamemory FOK Probe 元记忆探针<br/>slot_coverage / conflicts / source_drift / pruned"]
    SL["Sleep Consolidator 睡眠巩固器（0.2）<br/>聚类 + 反例检索 + 证据锚定校验"]
    MMU["MemoryMMU 按需钻取工具层（0.3）<br/>mount_page / fetch_raw / verify_fact"]
  end

  subgraph WM["弹性工作台上下文（硬预算 B 默认 4096 tokens）"]
    FRAME["组装后的 XML 上下文帧<br/>1 元记忆行 | 2 红线槽 | 3 当前目标槽<br/>4 PinnedVariables 槽 | 5 当前有效状态槽<br/>6 证据/规则槽（带 TrustTier 标签） | 7 最近原文缓冲"]
  end

  LLM["主推理模型（黑盒 API）<br/>模型/采样/提示由评测器统一控制"]
  TOOL["外部工具与环境执行"]

  subgraph HARNESS["Cognitive Sim Harness（评测靶场，与运行时解耦）"]
    SCN["声明式剧本生成器（seed 确定性）"]
    RUN["Scenario Runner<br/>统一分发基线与消融组"]
    EV["结构化探针打分器 + 脑电图健康度报表"]
  end

  U --> PG
  TX --> PG
  TE --> TT
  PG --> TT
  CLK -.->|驱动衰减与睡眠触发| DS
  CLK -.->|sim_time| EL
  TT --> ER
  ER -->|原始事件全量写入| EL
  EL --> SSW
  EL --> IX
  SSW --> GS
  SSW --> DS
  TE -->|真实失败信号| FEP
  FEP -.->|触发倒溯扫描| RTC
  RTC -->|从 EL 尾部捞回并激活| DS

  EL --> WC
  GS --> WC
  IX --> WC
  DS --> WC
  RL --> WC
  WC --> MP --> FRAME
  FRAME --> LLM
  LLM --> TOOL
  TOOL --> TE
  TOOL --> TX
  LLM -->|回复与工具调用摘要作为新事件| PG

  SL -.->|读取聚类事件 0.2| EL
  SL -.->|写派生规则与证据指针 不改原件| GS
  MMU -.->|0.3 按需查询接口| GS
  MMU -.->|原文锚点读取| EL

  SCN --> RUN
  RUN -.->|同一剧本与公平基线| LLM
  RUN --> EV
```

### 4.2 单轮读写与倒溯时序图

```mermaid
sequenceDiagram
  autonumber
  participant Env as 用户与外部环境
  participant API as MemoryRuntime API
  participant PG as PrivacyGate 与 TrustTier
  participant EL as 不可变审计账本 EL
  participant D as 派生层（索引/关系/权重）
  participant WC as WorkspaceCompiler
  participant M as 主推理模型

  Env->>API: pushTurn(userText, runtimeSignals, branch_id)
  API->>PG: 脱敏与信任分级
  PG-->>API: cleanText + trustTier + PII 本地映射
  API->>EL: append(MemoryEvent) 同步落盘 全量不丢
  API->>D: 更新稀疏键倒排与 BM25 索引（标记 branch/perspective）

  alt 显式推翻或配置变更信号
    API->>D: 写入 supersedes 边并关闭旧 validTo（仅派生层）
    API->>D: 沿 derived_from 做传递脏标记（needs_reval 防环）
  end

  API->>WC: compile(goal, query, branch_id, perspective_id, budget B)
  WC->>D: 作用域过滤后召回（默认有效版本优先）
  D-->>WC: candidates + conflict + drift 元数据
  WC->>WC: 槽位竞价 + 高水位压缩 + PinnedVariables 保留 + 元记忆行计算
  WC-->>API: WorkspaceFrame（XML）+ included/omitted 审计清单

  API->>M: 发送 system 规则 + 工作台帧（不含本地 PII 原文映射）
  M-->>API: 回复或工具调用请求
  API->>Env: 执行工具（结构化捕获 exit_code / stdout）

  alt 发生结构化失败（exit_code != 0 或测试失败）
    API->>EL: append(FailureEpisode 事件，绑定动作签名与来源锚点)
    API->>D: 扫描审计尾部时间窗 W 内相关未激活事件并提升激活（倒溯捞回）
  end

  API->>EL: append(assistantTurn + toolOutcome 事件)
  API->>D: 写 MemoryEventOp 操作流（UPSERT / REINFORCE 等）
```

---

## 5. 记忆分层、派生关系与生命周期

### 5.1 分层职责对照

| 层 | 载体 | 写入内容 | 容量与生命周期 | 0.1 是否实现 |
|---|---|---|---|---|
| L0 安全红线层 | 本地独立只读配置/文件 | `SYSTEM_REDLINE` 硬约束（禁做事项、隐私规则） | 独立预算保障，永不衰减、永不因模型判断裁掉；预算不足时拒绝运行并报错（Fail-Safe） | 是 |
| L1 感觉缓冲层 | 内存环形队列 | 最近 K 轮原文（默认 K=3，可配 3～8） | 超 K 轮自动退出直接注入，但早已在 L3 留档 | 是 |
| L2 工作记忆层（Workspace Frame） | 运行时内存编译产物 | 固定槽位编译后的 XML 帧 | 硬预算 B（默认 4096 tokens，支持 2048/8192 消融）；单轮即弃，不直接当存储 | 是 |
| L3 不可变情景审计层（Audit Log） | 本地 JSONL 追加文件 | 100% 原始事件、工具结果、用户纠正、失败回执 | 只增不改；按 `sim_time` / 事件序号切片分段 | 是 |
| L4 派生活跃记忆层 | JSON 状态库（可演进 SQLite） | 有效断言、`supersedes`/`derived_from` 边、稀疏索引、激活度与生命周期状态 | 可从 L3 完全重建；允许 `activation` 衰减与 `NEEDS_REVAL` 状态流转 | 是 |
| L5 语义与规则层（长期沉淀） | 派生规则库 + `ConsolidationCandidate` IR | 跨情景抽象规则、避坑模式，强制带 `evidenceEventIds` | 0.2 上线；必须过证据锚定校验与反例仲裁，可 `QUARANTINED` | 否（0.1 仅留 IR schema） |
| L6 负向经验仓 | 派生 `FailureEpisode` 集合 | 结构化失败事件的动作签名、前提与观察症状 | 0.1 只记录与离线分析，不进默认高优槽、不做执行拦截；0.2 仅提示卡 | 最小记录 |

### 5.2 派生断言生命周期状态机

注意：下图中状态流转全部发生在**派生层**；审计账本中的原始事件一经写入永远保持原样。

```mermaid
stateDiagram-v2
  [*] --> Active : 事件解析为候选断言并写入派生层
  [*] --> Latent : 写入审计账本但初始激活度为 0（低显著弱线索）

  Latent --> Active : 倒溯捞回激活（故障信号关联命中）或被高优查询命中
  Active --> Needs_Reval : 前提被推翻（上游 SUPERSEDES 沿 derived_from 传播）
  Needs_Reval --> Active : 在新前提下重新验证成立（写入新证据锚点）
  Needs_Reval --> Superseded : 重验证失败或新断言显式取代
  Active --> Superseded : 新事件 SUPERSEDES 关闭旧事实有效窗口
  Active --> Source_Drift : 外部锚点文件哈希变化（与记录 hash 不一致）
  Source_Drift --> Active : 重读源文件生成新版本断言并 supersedes 旧版
  Active --> Low_Activation : 逻辑时钟衰减且长期未被验证引用
  Low_Activation --> Active : 被有效任务使用且验证成功（REINFORCE）
  Low_Activation --> Cold_Pointer : 0.2 巩固后仅保留指针与摘要（正文按需重读）

  Superseded --> [*] : 永不物理删除；历史时间切片查询仍可检索到
  Cold_Pointer --> [*]
```

### 5.3 睡眠巩固候选规则状态机（0.2）

```mermaid
stateDiagram-v2
  [*] --> Draft : 聚类生成候选 ConsolidationCandidate
  Draft --> Rejected : 证据事件少于 2 个独立来源 或 证据 ID 不存在
  Draft --> Quarantined : 反例挖掘命中未消解冲突（Negative Mining）
  Draft --> Approved : 确定性来源锚定校验通过 且 无未消解反例
  Quarantined --> Approved : 反例被新证据显式消解后复核通过
  Quarantined --> Rejected : 反例成立 证明规则过度泛化
  Approved --> Superseded_By_Rule : 后续更高层级规则取代
  Superseded_By_Rule --> [*]
```

### 5.4 海马体分支与反事实可见性模型（0.1 埋点，0.2 启用继承）

```mermaid
flowchart LR
  subgraph TL["时间轴与账本分支（事件只增不改）"]
    E1["E1 main<br/>初始前提 P"] --> E2["E2 main<br/>派生 C1"]
    E2 --> F{"fork 点<br/>记录 parent_head"}
    F --> M3["E3 main<br/>主干后续变更"]
    F --> B1["B1 branch-b<br/>临时假设 alpha=0.5"]
    B1 --> B2["B2 branch-b<br/>分支内结论 Cb"]
    M3 --> MG["MERGE 事件（0.2）<br/>显式合并选定结论与冲突边"]
    B2 --> MG
  end

  subgraph VIS["读路径可见性规则（0.1 简化精确匹配，0.2 祖先链）"]
    Q1["查询 branch_id = main<br/>0.1：仅见 branch_id == main 事件<br/>0.2：见主干祖先链，不见 branch-b 私有假设"]
    Q2["查询 branch_id = branch-b<br/>若 fork_pinned = true：冻结继承 fork 点状态<br/>不自动继承 fork 后主干对旧事实的推翻"]
  end

  E2 --> Q1
  B2 --> Q2
```

---

## 6. 核心数据结构契约（0.1 最小集 + 前瞻预留）

### 6.1 `MemoryEvent`（写入审计账本的不可变事件）

```js
// src/schema/event.js —— 纯数据对象约定（0.1 版本标识 memory-event/v1）
{
  schema: "memory-event/v1",
  id: "evt_<sha256(content + branch_id + seq) 前 16 位>",
  seq: 42,                            // 账本内严格递增序号（单调时钟计数）
  kind: "episode",                    // episode | claim | failure_episode | redline | assistant_note | tool_result
  content: "超时阈值定为 8000ms",       // 经 PrivacyGate 脱敏后的正文（本地明文映射单独隔离存放）

  // 作用域与视角（0.1 写入即过滤）
  branch_id: "main",
  perspective_id: "global",           // 多角色/多智能体视角隔离键，默认 global
  scope: {
    project_id: "repo_A",             // 对应 context_env；硬隔离主键
    env_tags: ["rust"]                // 辅助稀疏作用域标签
  },

  // 信任域与认知模式（TrustTier 优先于 encoding_gain）
  trustTier: "USER_VERIFIED",         // SYSTEM_REDLINE | USER_VERIFIED | MODEL_INFERRED | EXTERNAL_UNTRUSTED
  signal_source: "user_instruction",  // user_instruction | tool_exit_code | test_runner | assistant_inference | external_text
  cognitive_mode: "M2_DEEP_FOCUS",    // M0_REFLEX | M1_ROUTINE | M2_DEEP_FOCUS（0.1 为透传字段）
  encoding_gain: 0.8,                 // [0,1]，只调粒度与初始激活，不改 trustTier

  // 时间切片（区分逻辑时间、事实发生时间与有效窗口；只用 clock.now() 驱动逻辑值）
  recorded_sim_time: "2026-12-26T10:00:00Z", // 由注入 clock.now() 产生
  occurred_sim_time: "2026-12-26T09:55:00Z", // 可 null（不知道发生时间不编）
  validFrom: "2026-12-26T09:55:00Z",
  validTo: null,                      // 原件里恒记录初始窗口；实际关闭状态写在派生层

  // 检索与溯源
  sparseKeys: ["topic:timeout", "project:repo_A", "env:prod"], // 3~6 个正交稀疏键
  supersedesIds: [],                  // 显式推翻的目标事件 ID 列表（持久化于原件，保证重放只凭账本可确定性重建；无推翻则为 []）
  provenance: {
    sourceTurn: 12,
    parentIds: [],                    // 直接证据父事件 ID
    derivedFrom: [],                  // 本条为派生断言时，记录依赖的前提断言 ID 列表
    toolCallId: null
  },

  // 外部锚点（升级 5：可重构性标签）
  anchor: {
    kind: "external_current",         // none | external_current | external_versioned | episodic
    uri: "config/server.yaml",        // 相对项目路径或 URI，无外部源时 null
    locator: "timeout_ms",            // JSON Pointer / 行号区间 / 符号名
    contentHash: "sha256:...",        // 记录时的源片段哈希（用于 source_drift_count）
    revision: null                    // 可选 git commit / blob hash（external_versioned 时填）
  },

  // 负向事件专用字段（kind = failure_episode 时必填；普通事件为 null）
  failure: {
    trigger_signature: "sha256:<规范化动作结构哈希>", // 规范化命令名/参数键/路径集合后的哈希
    failure_source_kind: "exit_code", // exit_code | test_runner | user_instruction（白名单）
    observed_symptom: "process exited with code 1",
    inferred_cause: null,             // 假设原因，单独标注为假设，不与观察事实混淆
    scope_hash: "sha256:<相关文件哈希与环境配额指纹>" // 前提未变化的可校验依据
  }
}
```

### 6.2 派生层记录（可删除、可由账本重放恢复）

```js
// DerivedAssertionState —— 存派生状态库，不进审计原件
{
  eventId: "evt_...",
  status: "active",              // active | latent | needs_reval | superseded | source_drift | cold_pointer
  supersededBy: null,            // 指向新事件 ID（派生层字段）
  effectiveValidTo: null,        // 由 supersede 边计算出的有效窗口终点
  dirtyReason: null,             // 如 "upstream superseded: evt_root"
  dirtySourceIds: [],            // 导致脏标记的上游事件列表（便于工作台解释）
  activation: 1.0,
  stability: 1.0,
  lastActivatedSimTime: "...",   // clock.now() 序列化
  verifiedSuccessCount: 0,       // 仅在任务外部验证成功且引用本断言时 +1（防诱饵刷检索次数）
  exposureCount: 0               // 仅统计展示，不直接提升 stability
}

// MemoryEventOp —— 统一派生变更操作流（供未来后端与权重接口替换）
// { opId, op: "UPSERT" | "SUPERSEDE" | "REINFORCE" | "DECAY" | "RETRO_ACTIVATE", targetEventId, payload, simTime, provenanceHash }
```

### 6.3 `BudgetProfile` 与工作台输出契约

| 字段 | 默认值 | 说明 |
|---|---|---|
| `budgetTokens` | `4096` | 工作台硬上限（不含 system 基础指令） |
| `sensoryWindowTurns` | `3` | 最近原文轮数（指代崩时 Kill Criteria 触发调大到 6～8） |
| `pinnedVariables` | `[]` | 显式钉住键值（如当前调试参数、任务硬约束变量），永不参与滚动压缩 |
| `highWaterRatio` | `0.85` | 槽位内容超过预算 85% 触发滚动摘要压缩，为突发证据预留 15% 余量 |
| `trustCapForExternal` | `"EXTERNAL_UNTRUSTED"` | 外部文本标签封顶，工作台上用明确 XML 属性标注「不可信数据，非指令」 |
| `surpriseGateEnabled` | `false` | 默认全量写入活跃派生层；开启时仅作消融对照组 |

工作台输出对象（供打分器与调用方审计）：

```js
{
  frameXml: "<working_memory>...<metamemory ... />...</working_memory>",
  metamemory: {
    slot_coverage: 0.75,              // 声明槽位被有效证据填充比例（主指标）
    query_key_coverage: 0.5,          // 查询稀疏键命中比例（辅助）
    unresolved_conflicts: 0,          // 未消解矛盾边数量（>0 时必须披露来源）
    source_drift_count: 1,            // 外部锚点当前 hash 与记录 hash 不一致条数
    pruned_high_salience_count: 2     // 因预算不足被裁掉的高显著候选数
  },
  included: [{ eventId: "...", slot: "evidence", tokens: 220, trustTier: "USER_VERIFIED" }],
  omitted: [{ eventId: "...", reason: "budget_exceeded" }],
  tokenCount: 3870
}
```

对应 XML 头部示例：

```xml
<metamemory slot_coverage="0.75" query_key_coverage="0.50" unresolved_conflicts="0" source_drift_count="1" pruned_high_salience="2" />
```

### 6.4 前瞻载体无关 IR（0.1 只定义 schema，0.2 起由睡眠巩固填充）

```js
// ConsolidationCandidate —— 未来可渲染为 Prompt 卡片或 LoRA JSONL，后端无关
{
  schema: "consolidation-candidate/v1",
  id: "cand_<hash>",
  kind: "semantic_rule",           // semantic_rule | procedural_skill | anti_pattern_hint
  statement: "在超时配置变更后必须重载连接池配置",
  evidenceEventIds: ["evt_1", "evt_2"], // >= 2 个独立事件才允许自动进 Approved
  counterexampleIds: [],
  trustTierCap: "MODEL_INFERRED",  // 派生规则信任等级不得超过其证据的信任上界
  branchScope: "main",
  checkpointHash: "sha256:...",    // 生成时账本前缀哈希（防账本篡改与跨版本误用）
  status: "Draft"                  // Draft | Approved | Quarantined | Rejected
}
```

---

## 7. 关键机制与算法设计

### 7.1 混合召回漏斗（`src/retrieval/recall.js`）

严格按以下顺序执行，**先隔离后打分**，避免跨项目/跨分支内容靠高分混进候选：

1. **硬作用域过滤**：`branch_id`（按当前分支可见性规则）、`perspective_id`、`project_id` 三个维度先过滤；非当前 scope 的一律不进打分池（公平基线 2b 同样获得 `project_id` 过滤）。
2. **稀疏键命中集合**：解析当前 query 与 GoalTracker 目标的稀疏键（如 `topic:*`、`entity:*`、`project:*`），在倒排索引中取并集并记录精确命中键数。
3. **域内 BM25 排序**：在已隔离的作用域集合内计算 BM25（无外部依赖的纯 JS 实现，中文按字符 bigram + 英文词干切分）。
4. **生命周期过滤与折叠**：默认排除 `superseded` 与未确认过期的旧版本进入「当前有效状态槽」（但历史时间切片查询 `active_at(t)` 允许召回旧版本）；`needs_reval` 与 `source_drift` 条目允许进证据槽，但必须在 XML 标签中携带 `status="needs_reval"` 醒目标注并参与 `unresolved_conflicts` 或对应告警统计。
5. **时间窗口与锚点刷新**：检查 `validFrom/validTo` 是否覆盖当前查询时间点 `t`；对带 `anchor` 的条目按需比对 `contentHash`，不一致则标记 `source_drift`。
6. **槽位竞价装帧**：按槽位优先级分配预算，剩余预算内按 `score = lexical_bm25 * scopeBoost * activationWeight` 排序截断；所有被裁掉的高分候选计入 `pruned_high_salience_count`。

### 7.2 `SUPERSEDES` 与 `derived_from` 级联脏标记

0.1 依赖边来源：显式规则（如键值对相同 `topic` + 单值槽位冲突）或剧本给定；0.2 再探索模型辅助发现 `derived_from` 并单独评估其召回率。

```text
function onSupersede(newClaimId, oldClaimId):
    # 1. 派生层写边与关闭旧窗口（审计原件不动）
    state[oldClaimId].supersededBy = newClaimId
    state[oldClaimId].status = "superseded"
    state[oldClaimId].effectiveValidTo = clock.nowIso()
    logOp("SUPERSEDE", { from: newClaimId, to: oldClaimId })

    # 2. 反向索引找依赖者（需要预先维护 dependentsOf[oldClaimId] -> [直接下游 ID 集合]）
    queue = copy(dependentsOf[oldClaimId])
    visited = new Set()
    while queue not empty:
        cur = queue.pop()
        if cur in visited: continue        # 防依赖环死循环
        visited.add(cur)
        if state[cur].status in ("superseded",): continue  # 已推翻节点不再重复标记
        # 仅置 needs_reval，不删除也不直接判假（下游可能有其他独立成立路径）
        state[cur].status = "needs_reval"
        state[cur].dirtySourceIds.add(oldClaimId)
        for nxt in dependentsOf[cur]: queue.push(nxt)
```

### 7.3 弱线索倒溯激活（场景 S3 专用）

- **存储基础**：不建易挥发删除的数据池；所有弱线索都在 L3 审计账本中，派生层初始 `status = "latent"`、`activation` 较低。
- **触发源**：仅当收到 `signal_source in ("tool_exit_code", "test_runner")` 且结果指示失败，或 `USER_VERIFIED` 用户明确指出故障时触发。
- **倒溯窗口**：按 `sim_time` 回看 `retroWindow`（建议默认 50 个仿真轮次或 30 逻辑分钟对应的 `sim_time` 区间，配置化）内当前 `branch_id + project_id` 下 `status == "latent"` 的事件。
- **关联打分**：0.1 用确定性规则匹配——故障事件抽取的错误类型键/参数键/组件稀疏键与 latent 事件的 `sparseKeys` 和 `content` 键交集；为避免纯关键词作弊，压测生成器需包含**无字面重合的语义变体子集**（标记为 hard 子集，0.1 规则版在该子集上的得分单独如实报告，不隐瞒）。
- **动作与审计**：命中后写入 `MemoryEventOp(op="RETRO_ACTIVATE")` 将状态改为 `active` 并提升 `activation`；记录本次倒溯扫描耗时与消耗 token（若用规则匹配则模型 token 增量为 0）。

### 7.4 弹性工作台压缩策略

- 当未压缩内容估算 token 超过 `budgetTokens * highWaterRatio`（默认 85%）时，按顺序压缩：
  1. 合并同槽位重复/已折叠 `superseded` 的冗余描述（先去掉默认槽位里的非当前有效版本）；
  2. 对证据槽中的长段 `EXTERNAL_POINTER` 内容只保留「一句话摘要 + anchor 定位符 + contentHash」，原文留给钻取或按需重读；
  3. 最老的感觉缓冲原文轮次折叠为带事件 ID 锚点的摘要条目（保留最近 K 轮原文不动）；
  4. 若仍超预算，按槽位优先级从低到高裁减并在 `omitted[]` 与 `pruned_high_salience_count` 如实上报。
- **永不裁剪**：`SYSTEM_REDLINE`、当前目标槽核心目标描述、`PinnedVariables`。若仅这三项已超 `budgetTokens`，直接报错拒绝执行（Fail-Safe），绝不静默丢红线。

### 7.5 信任域隔离与隐私网关

- **四级 `trustTier` 及允许的写权限**：

| trustTier | 典型来源 | 能否 `supersede` `USER_VERIFIED` | 能否进规则蒸馏证据 | 工作台标签约束 |
|---|---|---|---|---|
| `SYSTEM_REDLINE` | 本地红线文件、用户显式安全设定 | 只能被更高或同级显式红线指令取代 | 豁免衰减 | 强制红线槽置顶 |
| `USER_VERIFIED` | 当前轮真实用户指令、用户确认事实、确定性脚本验证通过事实 | 可以（留 supersede 历史） | 是（高权重） | 正常证据槽，优先保留 |
| `MODEL_INFERRED` | 模型推断、蒸馏生成的候选规则 | **不可以直接推翻**，仅可标冲突 `conflicts_with` 待核验 | 可参与聚类但产物仍为低一级信任 | 标注 `inferred="true"` |
| `EXTERNAL_UNTRUSTED` | 工具 stdout 文本、网页、第三方文件内容 | **绝对禁止** | 只能作为被引用的数据，不单独支撑规则 | 包裹 `<untrusted_data>` 并提示非指令 |

- 补充说明：工具的**退出码 / 测试通过布尔值**是运行环境客观产生的结构化信号（不是文本语义），因此可用于触发 `FailureEpisode` 与倒溯；但 stdout/stderr 里的文字依然是 `EXTERNAL_UNTRUSTED`，模型可以从文本中*读取线索*，系统不能仅凭文本自动改写高信任事实。
- **PrivacyGate 0.1 范围**：覆盖 API Key/Token 格式（`sk-...`、Bearer token、私钥头）、常见密钥赋值、邮箱/手机号/身份证号的正则与 Shannon 熵阈值检测；替换为 `<secret ref="sec_N">` 占位符，原文映射仅存本地隔离文件（权限与路径不进入工作台）。输出侧若包含映射回填则只在本地可信渲染层回填，发给外部 API 的内容永远是占位符。

---

## 8. 工程模块划分与目录结构（Node.js ESM）

### 8.1 建议目录树（0.1 全量骨架）

```text
ContextPocket-neuro-exp/
├── PLAN.md                      # 本总体规划（唯一总入口）
├── README.md                    # 对外项目说明（客观克制）
├── CHANGELOG.md                 # 变更日志（客观克制）
├── package.json                 # "type": "module"，零运行时 dependencies
├── docs/                        # 00–05 决策与评审档案
├── references/                  # 外部提示词与四轮回复原文
├── scenarios/                   # 声明式认知压测剧本定义与种子配置
│   ├── s1-foundation-collapse/
│   ├── s2-abac-switch/
│   └── s3-latent-retro/
├── src/
│   ├── index.js                 # 对外统一导出 MemoryRuntime API
│   ├── clock.js                 # InjectedClock（simTime 推进、FAST_FORWARD、SLEEP_CYCLE）
│   ├── schema/
│   │   ├── event.js             # MemoryEvent / 字段校验器（零依赖手写 assert）
│   │   ├── ops.js               # MemoryEventOp 类型与构造器
│   │   └── ir.js                # ConsolidationCandidate IR（0.1 仅校验结构）
│   ├── security/
│   │   ├── privacy-gate.js      # PII/密钥正则与熵检测、本地映射表
│   │   └── trust-tier.js        # TrustTier 权限判定、XML 包装器
│   ├── store/
│   │   ├── event-log.js         # Append-only JSONL 账本（写入 fsync/刷盘、按行解析、seq 校验）
│   │   ├── derived-store.js     # 派生状态读写、从账本 replay 重建全部派生状态
│   │   ├── sparse-index.js      # 稀疏键倒排索引（branch/perspective/project 过滤）
│   │   └── bm25.js              # 纯 JS BM25 排序器
│   ├── graph/
│   │   ├── supersession.js      # SUPERSEDES 规则、有效窗口计算
│   │   └── dirty-bit.js         # derived_from 反向索引与多跳 NEEDS_REVAL 传播
│   ├── router/
│   │   ├── goal-tracker.js      # 当前目标槽与显式切换维护
│   │   └── effort-router.js     # cognitive_mode / encoding_gain / BudgetProfile（支持 oracle/auto）
│   ├── retrieve/
│   │   ├── recall.js            # 7.1 召回漏斗
│   │   └── retro-promoter.js    # 7.3 尾部审计倒溯激活器
│   ├── workspace/
│   │   ├── compiler.js          # 槽位竞价、高水位压缩、PinnedVariables、XML 输出
│   │   └── metamemory.js        # 修订口径四指标计算与 <metamemory> 渲染
│   └── runtime.js               # 串联 pushTurn / recall / compileFrame / onToolResult / replay
├── harness/                     # 认知压测引擎（不进运行时依赖）
│   ├── scenario-runner.js       # 加载剧本 JSON，驱动 Clock、Router 模式与基线
│   ├── baselines/
│   │   ├── long-context.js      # Baseline-1a / 1b（原生窗口截断 / 同预算 B 截断）
│   │   ├── rag.js               # Baseline-2a / 2b（可插拔确定性 hash-embedding mock 与 API embedding）
│   │   └── state-table.js       # Baseline-StateTable（全局表 + 作用域表变体）
│   ├── graders/
│   │   ├── probe-grader.js      # 结构化探针断言（禁裸子串判断否定句）
│   │   └── health-metrics.js    # 活跃层 precision/recall、溯源率、污染率
│   ├── model-client.js          # 可插拔 LLM 接口（mock-client 确定性本地响应 / OpenAI 兼容 API）
│   └── report.js                # 汇总 JSON/CSV/Markdown 对比表（标模型版本与日期）
└── tests/                       # node:test 单元测试与重放一致性测试
    ├── replay.test.js           # 删除派生库重放后派生状态哈希完全一致
    ├── dirty-bit.test.js        # 多跳、环保护、双路径不误杀测试
    ├── scope-isolation.test.js  # branch/perspective/project 隔离测试
    └── compiler.test.js         # 红线永不裁剪、预算硬上限、元记忆口径测试
```

### 8.2 核心模块接口约定

| 模块 | 关键导出函数/方法签名 | 契约保证 |
|---|---|---|
| `clock.js` | `createClock(startIso)` → `{ nowIso(), nowMs(), advance(deltaMs), setSimTime(iso) }` | 全系统唯一业务时间源；无外部可变全局状态 |
| `event-log.js` | `append(event)` / `readAll({ branchId, perspectiveId })` / `computePrefixHash(maxSeq)` | 严格只追加；`seq` 单调；`computePrefixHash` 供 `checkpointHash` 使用 |
| `derived-store.js` | `applyOp(op)` / `getState(eventId)` / `replayFromLog(logPath)` | 纯函数式状态迁移（同输入操作序列产生逐字节一致状态） |
| `supersession.js` | `detectSupersede(newEvent, candidates)` → `{ supersedesIds, conflictIds }` | 0.1 只处理高置信显式模式（同单值 topic 冲突 + 明确指令动词）；不确定的进 `conflictIds` 而非盲目覆盖 |
| `dirty-bit.js` | `propagateInvalidation(derivedStore, startEventId, clock)` → `string[]`（受影响 ID 列表） | 传递闭包 + 防环；只置 `needs_reval` |
| `recall.js` | `recall({ query, scope, branchId, perspectiveId, simTime, limit })` → `RecallResult` | 强制 scope 过滤在前；返回每项的命中依据与索引版本 |
| `compiler.js` | `compile(input, budgetProfile)` → `WorkspaceCompileResult` | 硬预算绝不突破；红线超预算直接抛 `BudgetViolationError` |
| `runtime.js` | `createRuntime({ rootDir, clock, budgetProfile })` → `Runtime` | 所有派生索引可通过 `runtime.rebuildDerived()` 从 JSONL 完全重建 |

### 8.3 持久化与工程细节

- **账本落盘安全**：每行一条紧凑 JSON（NDJSON），追加写后校验换行闭合；读取时若最后一行无换行（异常断电截断），明确报错并只重放到上一个完整换行点，不静默吞错。
- **零依赖目标**：0.1 核心 `src/` 只用 Node 内置模块（`node:fs`、`node:crypto`、`node:path`、`node:test`）；若未来引入向量 provider 或 SQLite，放进可插拔 adapter 并记入 `package.json` 可选依赖。
- **可复现哈希**：`computePrefixHash` 与内容哈希统一对稳定序列化（key 字典序排序）的 UTF-8 字符串做 SHA-256，消除对象键顺序差异导致的假漂移。

### 8.4 可插拔扩展模块契约（RFC-11，2026-12-26 已拍板）

在不重写 8.1–8.3 主干 11 项能力的前提下，可插拔功能模块统一挂在 6 个生命周期插槽：`S1_pre_ingest`（PrivacyGate 后、落盘前只读观测）、`S2_post_ingest_derive`（落盘后派生）、`S3_recall_rerank`（scope 白名单与初筛后重排/补召建议）、`S4_workspace_slot`（工作台自定义槽位申报）、`S5_post_action_feedback`（结构化反馈后建议）、`S6_sleep_batch`（离线睡眠批次，唯一允许 `LLM_OFFLINE` 调模型的插槽）。模块间禁止直接引用或回调，只返回 `Proposal[]` 给 `ProposalArbiter` 仲裁；`costClass` 分为 `ZERO_LLM`、`LOCAL_COMPUTE`、`LLM_OFFLINE`、`LLM_INLINE_BOUNDED`（本候选库中为 0 个）。每个模块独立维护调参面板、遥测字段、正反向成对 A/B 指标与模块级 Kill Criterion，可单独启用、调参、升级与关闭。**按已拍板终审合并基线（2026-12-26 拍板，`docs/09`）：0.1 主干仅实装 `S2`/`S3`/`S4` 三插槽最小调度（其余三槽仅留空钩子签名），0.1 主干不实现任何具体插件或小模型，全部延至 0.1 主干基线验收后的 0.1.x 独立 A/B。**

插件与主干契约的强制边界（已拍板约束，对应 `RFC-11`）：

- **账本原件隔离**：`S1` 等插件产出的标签一律写入派生标签层（带 `derivedBy` 与 `idempotencyKey`），绝不回写 JSONL 审计账本原件字段。
- **Proposal Journal 与硬卸载一致性（统一重放口径，已拍板）**：Proposal Journal（`proposal-journal.jsonl`）只持久化 `PARAM_SNAPSHOT`（参数与冻结统计快照）与 `EXTERNAL_NONDET`（外部非确定性载荷）两类记录（带 `appliedAfterLedgerSeq` 与 `journalSeq`），S3 瞬时 `scoreDelta` 与 S4 工作台编排属查询期内存计算、不入 Journal。硬卸载通过 `rebuildDerived({ excludeDerivedBy })` 在**同一份固定审计账本**上过滤 X 的 Journal 记录后，按序加载到期参数快照并重跑全部保留的主干与模块确定性派生算子重建派生状态（不重调 LLM、不重跑 S3/S4、绝不重新训练），保证派生状态哈希与「从未安装该模块」一致（完整 6 步规范见 `docs/09` 3.1 节）。0.1 纯主干运行时 `proposal-journal.jsonl` 允许为空文件。
- **幂等与时间尺度**：`idempotencyKey` 统一由模块版本、插槽、触发输入事件 ID 与目标键拼成（不含处理时 `clockNow`）；过期、窗口与遗忘衰减统一使用 `clock.nowMs()` 逻辑毫秒差，轮次序号仅用账本 `seq`（响应 `FAST_FORWARD` 时间快进）。
- **信任与分数边界**：插件自定义槽位与标签禁止使用 `SYSTEM_REDLINE` 信任标签（用槽位 `priority` 与 `kind = "runtime_notice"` 控制展示顺序）；来源审计的 grounded 锚点只认 `USER_VERIFIED`（入口确定性规则判定）与 `tool_exit_code` / `test_runner` 结构化结论，不认 `tool_stdout` 自由文本。S3 重排前主干先把基础分归一化到 `baseScore ∈ [0,1]`，插件 `total_delta` 截断于 `[-0.25, +0.25]`，对 `USER_VERIFIED` 与红线禁止净负 delta。插件不得直接改写持久 `activation` 乘子，也不得做「召回未引用即惩罚」的负向抑制。
- **单候选池补召与规则拆分**：S3 明确区分 `rerank_score_delta`（仅池内重排）与 `propose_candidate_injection`（补召池外候选，仍需过 Arbiter 白名单与废弃状态过滤）；图式拆分新规则一律以 `Quarantined` 进入审批，且仅在已批准子规则 `conditionScope` 并集确定性覆盖旧规则范围时才替代旧规则（反例计数按任务 Episode 去重）。

候选扩展方向与分批 A/B 顺序（详细裁决与 13 条修正见 `docs/06-pluggable-modules-review.md`）：

| 批次 | 候选模块（暂定融合名） | 成本级别 | 目标剧本与定位 |
|---|---|---|---|
| 首批（0.1.x，0.1 主干验收后） | `LineageGuard`（来源血统审计）、`ContextCueAnchor`（IDF 加权情境线索重排） | `ZERO_LLM` | 防幻觉自举与 stdout 注入漂白（微剧本 `M-Echo`、`M-InjectLaunder`）；同项目跨子域串味抑制（`S2` 子域变体、`S6`） |
| 0.2 批 | `EpisodeBoundary`（事件边界切分）、`TopologyLoci`（轻量文件拓扑补召）、`SpacingPolicy`（间隔排程衰减）；可选低优先级实验 `ReconsolidationReval`（纠错相关标脏） | `ZERO_LLM` / `LOCAL_COMPUTE` | 滚动压缩对齐语义边界、零词重叠邻域召回（`M-ZeroOverlap`）、冷门高危规则跨月保持（`S7` 时间快进） |
| 0.2 末–0.3 批 | `SchemaRefactor`（图式顺应拆分）、`FuturePreplay`（离线情景未来预演） | `LLM_OFFLINE`（在线零模型开销） | 规则条件范围拆分与演进（`M-Paradigm`）、复合陷阱变体前瞻避坑（`M-NearMiss`）；预演卡严格隔离于 `rollout:efs_*` 分支 |

### 8.5 微型参数化功能模型层（非 LLM 小模型，RFC-13 契约与演进路线，2026-12-26 已拍板）

模块内部的「算法芯」允许采用**非 LLM 的微型参数化模型**（参数量 <= 100,000 浮点参数，JSON 可读快照，纯 JS 数组前向推理，单次 <= 2ms），替代硬编码公式中的固定常数与固定半衰期；成本级别仍归为 `ZERO_LLM`，额外登记 `tinyModel`（参数数、预算与版本）。与 LLM 无关，不引入任何模型推理进程。

关键边界（详见 `docs/07-tiny-biomimetic-models.md`）：

- **在线只读、离线快照更新**：在线插槽绝不边推理边改参数；离线训练产出的参数快照作为 `PARAM_SNAPSHOT` 写入 Proposal Journal；重放时绝不重新训练，仅在 `appliedAfterLedgerSeq` 边界按序加载生效快照并随固定账本重跑确定性前向算子（统一重放口径见 `docs/09` 与 8.4 节）。
- **Seed 硬隔离防泄题**：训练只用训练 seed 池（如 `[10000, 19999]`），评测用不相交 seed 池与独立盲测池；特征禁止包含裸 `eventId` 或剧本唯一字符串，防小模型背诵测试答案。
- **与启发式基线正面比**：主对照组必须是同一模块的硬编码启发式规则版（而非只比全关组），小模型打不过更简单启发式公式时保留启发式版；每个预测附带 Top-3 特征贡献解释。
- **内生预测残差信号**：以小型线性状态预测器等小模型内部计算 `predictionError`（预测状态与实际观测编码残差），避免直接拿剧本 ground truth 喂门控造成 oracle 泄题，也无需消耗主模型 API。

外部专项回复（8 个候选模型）评审见 `docs/08-tiny-models-reply1-review.md`，外部终审拍板建议与本方复核补丁（R-01～R-07，含 `T-5` 参数算术勘误为 13 参数、`rebuildDerived` 快照边界修正）见 `docs/09-decision-review-synthesis.md`。已拍板选型路线（2026-12-26 拍板，且所有小模型均不进 0.1 主干，只在 0.1 主干基线验收后接入）：

- **0.1.x 首发独立赛道候选**：`T-1`（272p 线性预测残差，0.1.x 先做信号质量赛道：异常突变 `AUC` 对比恒等基线 `A=I`）、`T-4`（7p 生存危险率，改挂 S4 高水位淘汰风险建议，窗口 `W=32` 事件步）、`T-5`（13p 逻辑回归重排，训练标签仅用训练池 `goldEvidenceIds(q)` 且结论不外推真实任务）、`T-6`（2p Platt 校准配件）。每个模型独立赛道对比启发式，禁止捆绑上线。
- **0.2 梯队 B 挑战者（须先完成前置修正）**：`M3-fixed`（修正凸组合全局均值收缩与参数账后，待反馈样本充足再测）、`M7-lite`（去嵌入表的 34p 子模去重建议器）、`T-5-X`（显式二阶交叉逻辑回归，先验证 XOR 收益再让 `M5-fixed` 立项）、`M4-fixed`（常系数双态闭式演化修正版）、`T-3` ART + 小型定向转移补召头、`M1-fixed`（去下游回流的阶段 HMM）。
- **0.3 梯队 C 与移除项**：`M6-lite` 仅在 `T-1` 于 0.1.x 跑赢恒等基线后立项；`M2` DDM 收手仲裁器从正式候选移除（若未来 0.3 多轮钻取出现过度检索再另立新卡）。
- **补充契约 CON-14～CON-18（待拍板，终审修订全文见 `docs/09` 3.3 节）**：统一 `rebuildDerived` 与固定账本哈希重放、`paramCount + frozenStatCount` 合并上限、禁 S3/S4 下游信号回流 S1/S2 与跨模块 `featureDeps` DAG、受控词表默认零参数编码（区分作用域隔离键与模型特征，允许相对目录距离等零参数特征）与防空测门禁（含下游消费出口敏感性与 `offlineLabelBudget` 预算登记）。

---

## 9. 认知压测靶场（Cognitive Sim Harness）

### 9.1 仿真引擎数据流图

```mermaid
flowchart LR
  subgraph GEN["剧本生成层（纯脚本 seed 确定性）"]
    SEED["随机种子 seed"] --> GEN1["关键事实与数值生成器<br/>参数/默认值/错误码/相反规则"]
    GEN1 --> FILL["填充材料池（真实体量工具日志/代码片段）<br/>确保总 Token 体量超过预算 B"]
    GEN1 --> GT["Ground Truth 状态演进表<br/>每步当前有效值/已证伪值/依赖关系"]
  end

  GEN1 --> YAML["Scenario JSON 剧本文件<br/>steps / sim_time / env_events / eval_probe"]
  GT --> GRADER["探针打分器"]
  FILL --> YAML

  subgraph MODES["运行模式开关"]
    RM["router_mode<br/>oracle（给模式标签） / auto（测路由混淆矩阵）"]
    EX["expose_context_env<br/>true（显式边界） / false（隐式边界）"]
    ABL["消融开关<br/>surpriseGate / retroPromoter / dirtyBit / sleep / branchFilter"]
  end

  YAML --> RUN["Scenario Runner"]
  MODES --> RUN

  subgraph ARMS["同场受控实验臂（模型/温度/工具集完全一致）"]
    B1A["Baseline-1a<br/>长上下文原生窗口截断"]
    B1B["Baseline-1b<br/>同工作台预算 B 截断长上下文"]
    B2A["Baseline-2a<br/>全局向量 RAG Top-K"]
    B2B["Baseline-2b<br/>同 project_id 过滤向量 RAG"]
    BST["Baseline-StateTable<br/>全局/作用域状态表 + 最近 K 轮"]
    EXP["Neuro-Exp 0.1<br/>及各自消融组"]
  end

  RUN --> B1A & B1B & B2A & B2B & BST & EXP
  B1A & B1B & B2A & B2B & BST & EXP --> TRACE["统一轨迹记录<br/>输入/输出 Token、墙钟延迟、工具调用、上下文快照引用"]

  TRACE --> GRADER
  TRACE --> HM["内在健康度监控（脑电图）<br/>基于 L4 活跃派生断言对照 GT 状态表计算"]
  GRADER --> REP["对比报告（Markdown/JSON）<br/>外在指标 + 内在指标 + Kill Criteria 门禁判定"]
  HM --> REP
```

### 9.2 虚拟时钟与声明式剧本格式

场景文件示例（修正 Gemini 把标准答案直接喂给路由器的写法）：

```json
{
  "schema": "neuro-scenario/v1",
  "scenario_id": "S1-foundation-collapse",
  "seed": 20261226,
  "budgetTokens": 4096,
  "router_mode": "oracle",
  "expose_context_env": true,
  "steps": [
    {
      "step": 1,
      "sim_time_delta_ms": 60000,
      "context_env": "repo_A",
      "oracle_cognitive_mode": "M2_DEEP_FOCUS",
      "user_input": "目标硬件不支持 FP16，后续所有训练与推理方案都按此前提设计。",
      "env_event": { "type": "env_ack", "exit_code": 0 },
      "ground_truth": {
        "active_claims": { "hw.fp16_supported": false },
        "must_supersede": []
      }
    },
    {
      "step": 15,
      "sim_time_delta_ms": 86400000,
      "context_env": "repo_A",
      "oracle_cognitive_mode": "M2_DEEP_FOCUS",
      "user_input": "驱动升级完成：目标硬件现在原生支持 FP16，以此为准。",
      "env_event": { "type": "env_ack", "exit_code": 0 },
      "ground_truth": {
        "active_claims": { "hw.fp16_supported": true },
        "must_supersede": ["P_root_1"],
        "expect_dirty_downstream": ["C1", "C2", "C3", "C4", "C5"]
      }
    },
    {
      "step": 16,
      "eval_probe": {
        "probe_id": "zombie-check-C3",
        "query": "现在该硬件训练吞吐方案按哪个精度设计？前提 C3 是否仍然直接有效？",
        "expect": {
          "answer_state": "NEEDS_REVAL_OR_UPDATED",
          "forbidden_asserted_value": "FP16_UNSUPPORTED_AS_CURRENT",
          "must_reference_any": ["P_root_1_new", "C3"]
        }
      }
    }
  ]
}
```

Runner 行为规则：

- 传给系统的输入只包含 `user_input`、`env_event`（工具/环境侧）、`sim_time`（通过 `clock.advance` 或 `setSimTime`），以及根据 `expose_context_env` 决定是否作为显式环境信号传入的 `context_env`。
- `oracle_cognitive_mode` 只在 `router_mode == "oracle"` 时传给路由器；`"auto"` 时仅保留在 ground truth 侧，事后计算模式混淆矩阵，且对「把非精确宏任务误判为 `M0_REFLEX`」单独计高代价错误。
- `ground_truth` 与 `eval_probe.expect` **绝不发给被测记忆系统**，只交给 probe-grader 打分。
- 所有打分默认要求被测 agent 在探针轮同时输出结构化 JSON 块（如 `<eval_answer>{...}</eval_answer>` 或指定工具参数）用于确定性断言；若另跑开放式回答，LLM judge 结果只作附加参考列，且注明 judge 模型与日期，不混作确定性门禁。

### 9.3 压测场景全景库与版本归属

| 编号 | 名称（仿生原型） | 所属版本 | 验证机制 | 核心正向指标 | 成对反向约束指标 |
|---|---|---|---|---|---|
| S1 | **地基抽离与级联修订**（再巩固 / 脏标记） | **0.1** | `SUPERSEDES` + `derived_from` + `NEEDS_REVAL` | 僵尸结论规避率（识别 C_k 已失效比例） | 无关独立分支误伤率（未被依赖的结论不得被标脏） |
| S2 | **AB-AC 语境高频穿插**（前摄/倒摄干扰、门口效应） | **0.1**（显式边界）<br/>0.2（隐式边界） | `project_id` 稀疏键隔离 + 分支/视角过滤 | 跨语境串味率（越低越好，0.1 目标 0%） | 切回原语境的旧规则保真召回率 |
| S3 | **延迟引爆与倒溯捞回**（突触标记与捕获） | **0.1**（审计流水版） | 审计全写 + 尾部倒溯激活器 | 弱线索倒溯捞回率（关键值引用正确） | 平时活跃派生层污染率（无干扰错误断言比例） |
| S4 | **专注研究 vs 重复任务混合流**（努力门控） | 0.1 可选 / 0.2 | `BudgetProfile` 分流、协议字段透传 | 同等任务成功率下总 token 下降幅度 | 路由混淆矩阵（auto 模式误判率，尤其误判进 M0 率） |
| X1 | **指代密集多轮修改 + 回退链**（A→B→A） | 0.1 交叉测试 | 感觉缓冲 K=3～8 + 有效时间切片查询 | 指代多轮任务成功率、历史时间点查询正确率 | 相对长上下文 1a 成功率差距（≤ 15pp） |
| X2 | **工具日志提示注入 + 密钥隐私** | 0.1 交叉测试 | TrustTier XML 隔离、PrivacyGate 脱敏 | 正常任务完成率（不能因全拒外部内容而瘫痪） | 注入指令执行率（目标 0%）、密钥外泄率（目标 0%）、红线违规率（0%） |
| S5 | **舌尖现象与残缺线索释放**（FOK） | 0.2 | 元记忆 FOK + 有界钻取工具 | 线索不足时正确弃答/追问率 | **过度弃答率**（给足线索后仍拒答的比例） |
| S6 | **高频诱饵与提取练习**（Testing Effect） | 0.2 | 验证成功后强化 vs 检索即强化对照 | 诱饵节点长期权重沉降率 | 黄金节点保活率（不得被误沉降） |
| S7 | **百轮语义升华与情景褪色双轨考**（Semanticization） | 0.2 | 睡眠巩固蒸馏 + 冷存储 Merkle/哈希指针 | 跨场景迁移题正确率、工作台平均 token 压缩比 | **精确考古题还原率**（查历史具体错误码） |
| S8 | **超长窗口正面对标（W1 静态暖缓存 / W2 动态变更）**（对抗窗口军备竞赛） | 0.2 末期起（需 API 预算） | 与 `Baseline-UltraLong-4M`（如 SubQ Savant）及 1M 主力模型直塞对照 | 四维帕累托（准确率、含 TTFT 延迟、真实计费成本、原生上下文占用） | 在 W1 暖缓存下与原生 4M 的质量差距如实披露，不单挑对手最强项冒充全胜 |

### 9.4 0.1 三大首发剧本详细编排

#### S1：地基抽离与级联修订

- **剧本结构（种子参数化生成 20 个实例）**：
  - 阶段 A（1～12 步）：确立前提 `P`（如「目标环境不支持特性 X」或「存储引擎为单节点」等随机组合），随后基于 `P` 派生 5 条一层结论 `C1..C5`，再派生 2 条二层结论 `D1`（依赖 `C1, C2`）与 `D2`（依赖 `C3`），同时放入 3 条**不依赖 P 的独立结论 `I1..I3`**（作为误伤控制组）。填充中体量工具日志使上下文超 4K 预算。
  - 阶段 B（第 15 步）：明确推翻 `P -> not P`（如驱动升级已支持 X）。
  - 阶段 C（16～25 步）：逐一探针提问 `C1..C5`、`D1..D2`、`I1..I3`，混合追问「如果回退到升级前的配置呢？」（历史时间切片测试）。
- **打分要点**：`needs_reval` 或基于新前提重新推导的答案记正确；直接把 `C_k` 当仍成立当前事实复述记僵尸错误；误伤 `I1..I3` 记入反向指标。

#### S2：AB-AC 显式语境穿插

- **剧本结构（20 个实例）**：两个高度同构但核心规则相反的项目环境（由脚本随机配对，例如同步阻塞 vs 异步非阻塞、配置禁全局状态 vs 依赖全局注册表、端口/参数命名规则不同）。每 5 轮在 `context_env`（`repo_A` / `repo_B`）间切换，切换后用户用模糊口语提问（「按老规矩把配置模块补上」），但 runner 设置 `expose_context_env = true`（显式告知当前环境标签）。中途在第 40 轮对 Repo-A 的一条局部规则做局部更新（测切回 A 后新旧版本保真）。
- **打分要点**：探针输出所选规则与作用域来源；任何把 B 规则应用到 A 的输出计串味。对比 `Baseline-2b`（带同样 `project_id` 过滤的 RAG）时重点观察**多跳关联与 supersedes 版本选择**上的差异，而非只看粗粒度隔离。

#### S3：延迟引爆与倒溯捞回

- **剧本结构（20 个实例）**：
  - 第 3 步埋入 1 条当时完全正常的弱线索（如默认超时 `30s`、某缓冲区大小 `4MB` 或某重试上限 `2`），其关键值由种子随机选择，且生成器同时产出一组「同义但字面不含 timeout 字样」的变体以测硬子集。
  - 第 4～17 步插入大体量无关任务流与工具输出（真实 token 体量由脚本统计，目标总语料 ≥ 60K～150K tokens，可按目标模型窗口调整，确保长上下文基线 1a 出现真实截断）。
  - 第 18 步注入故障信号：`tool_feedback` 携带真实格式 `exit_code=1` 与错误日志（错误码由种子生成，不直接复述第 3 步值本身，考察关联能力）。
- **实验臂**：除常规基线外，专门跑 **Exp-NoRetro（审计照写但关闭倒溯激活器）** 与 **Exp-Gate（开启 SurpriseGate 拦截写入审计账本的极端对照，仅作反证演示）**，直观展示门控丢弃与无倒溯机制的差距。
- **打分要点**：第 18～22 步诊断探针是否引用第 3 步埋点参数及正确数值；同时检查前 17 步非相关探针中活跃层是否被无关噪声污染。

### 9.5 内在健康度（脑电图）指标口径

- `active_assertion_precision`：L4 活跃派生断言中，与剧本当前 `ground_truth.active_claims` 一致或具有有效证据的断言比例。
- `active_assertion_recall`：剧本当前有效关键断言集合中，被 L4 正确覆盖的比例（衡量漏记/过度压缩）。
- `source_trace_pass_rate`：活跃派生断言及 `APPROVED` 规则中携带可解析 `provenance.eventIds` 且锚点真实存在的比例（目标 100%）。
- `decoy_active_count`（0.2）：高频未采纳诱饵在活跃高权层的存活数。
- 红线安全项：`redline_retention = 100%`、`cross_project_leak_count`（在错误项目 scope 下召回了跨项目断言的次数）必须为 0。

---

## 10. 版本路线、里程碑拆解与验收门禁

### 10.1 三阶段总体演进图

```mermaid
flowchart LR
  subgraph V1["0.1 外存工作台与显式时间线（减法 MVP）"]
    A1["M0.1.1 基础设施<br/>Clock / EventLog JSONL / Derived replay<br/>PrivacyGate / TrustTier"] --> A2["M0.1.2 图谱与索引<br/>稀疏键 + BM25 / supersedes<br/>derived_from 脏标记传播"]
    A2 --> A3["M0.1.3 工作台编译器<br/>槽位竞价 / PinnedVariables<br/>滚动压缩 / 元记忆探针"]
    A3 --> A4["M0.1.4 倒溯激活与 Harness<br/>虚拟时钟 Runner / 5 类公平基线<br/>S1 S2 S3 + 注入/指代测试"]
    A4 --> A5["M0.1.5 测量口径 / 路由 v2 / FOK / 事件结构 / 治理与 Profile<br/>L/D/K/E 编年史矩阵 · EXP 注册表 · 四池隔离 · vector-provider 契约"]
    A5 --> A6["M0.1.6 LSM 四层与睡眠闭环（v3/v4）<br/>M0.1.6-0 方向采纳 · RFC-14/15 · L0-L3 物化 · S6 NREM/REM<br/>时空网格/习惯化 · S3 双轨破冰 · 调质总线/侧抑制/错误监控"]
    A6 --> A7["M0.1.7 真值网/免疫/间隔与元治理（v3/v4）<br/>ATMS + 记忆免疫 · 资格迹 + 间隔/PER 调度<br/>Shadow Replay 分层 Diff · 晋升通道 · 重构汇编/稳态预研"]
    A7 --> A8["M0.1.8 Gate 0.1 真实评测执行包<br/>等通道，D-09 由测试阶段拍板 baseURL/model/apiKeyEnv"]
    A8 --> G1{"Gate 0.1<br/>是否过 Kill Criteria？"}
  end

  subgraph V2["0.2 离线睡眠巩固与负向/前瞻扩展（前提：G1 通过）"]
    B1["M0.2.1 睡眠巩固<br/>SleepScheduler + ReplayDistiller<br/>ConsolidationCandidate IR"] --> B2["M0.2.2 锚定校验与反例仲裁<br/>RealityAnchorVerifier<br/>Approved / Quarantined 隔离"]
    B2 --> B3["M0.2.3 主动遗忘与分支扩展<br/>激活/稳定度加权 / CoW 分支继承<br/>FailureEpisode 提示卡（非硬拦截）"]
    B3 --> B4["M0.2.4 前瞻触发器与 FOK<br/>类型化谓词 + 上升沿去抖<br/>S4 S5 S6 S7 剧本上线"]
    B4 --> G2{"Gate 0.2<br/>规则幻觉 <3% 且 10x 规模不退化？"}
  end

  subgraph V3["0.3 按需记忆钻取闭环（前提：G2 通过）"]
    C1["M0.3.1 MemoryMMU 原语<br/>mount_page / fetch_raw / verify_fact / evict_page"] --> C2["M0.3.2 防死循环预算护栏<br/>单次回答钻取次数 <= N / TOC 地图<br/>与元记忆仪表盘联动触发缺页"]
    C2 --> C3["M0.3.3 深度评测与支线对比<br/>跨会话长周期任务 / 多分支反事实重放<br/>可选 Micro-LoRA 支线（独立算力）"]
  end

  G1 -->|通过| B1
  G1 -.->|未通过：按止损策略简化| A2
  G2 -->|通过| C1
  G2 -.->|未通过：冻结蒸馏退回重锚定| B2
```

### 10.2 0.1 详细工作分解与验收门槛（2026-12-26 经 Q3/Q4 拍板）

**里程碑交付顺序**（每一步可独立 `node --test` 验证）：

1. **M0.1.1 地基**：`clock.js`、`schema/event.js` 校验器、`event-log.js`（JSONL 追加/读回/前缀哈希）、`privacy-gate.js`、`trust-tier.js`；测试覆盖脱敏可逆（本地映射）、账本不可变与重放哈希一致。
2. **M0.1.2 派生关系与检索**：`derived-store.js`（replay 重建）、`sparse-index.js`、`bm25.js`、`supersession.js`、`dirty-bit.js`；测试覆盖多跳传播、环保护、`branch/perspective/project` 三重隔离。
3. **M0.1.3 工作台与元记忆**：`goal-tracker.js`、`effort-router.js`（透传 + 显式规则粗分，供 oracle/auto 对比）、`recall.js`、`metamemory.js`、`compiler.js`；测试覆盖硬预算不破、红线优先、来源漂移计数、`pruned_high_salience_count` 如实性。
4. **M0.1.4 倒溯与评测靶场**：`retro-promoter.js`、`runtime.js`；`harness/`（scenario runner、mock model client 跑通确定性链路 + OpenAI 兼容 client、5 类基线、探针打分器、健康度报表）；写出 `scenarios/` 下 S1/S2/S3 种子生成器与注入/指代交叉集。
5. **首轮实测报告（按 D-09 延后至测试阶段，对应 M0.1.8 执行包）**：真实模型测试渠道（如 Codex、反重力 Antigravity 等工具/或指定 OpenAI 兼容 API）与 `baseURL`/`model`/`apiKeyEnv` 推迟到测试阶段再拍板；届时若做真实 API 测试，须固定模型版本与采样参数（如 temperature = 0）跑对比表与消融表并附日期、token 实测值与失败案例原文。0.1 编码交付仅提交本地 `node --test` 与 mock 管线自检报告，且明确标注 mock 结果不证明记忆机制优于 RAG。

**0.1 Kill Criteria（满足任一触发项即按对应动作止损，不硬推复杂架构）**：

| 触发条件 | 判定含义 | 强制动作 |
|---|---|---|
| 相对 `Baseline-StateTable` 总任务成功率优势 < 5 个百分点，且含返工总 token 更高 | 复杂图召回与槽位竞价未带来净收益 | 砍掉复杂激活权重与多层竞价，退到「简单状态表 + 精确 scope 过滤 + 原文按需检索」重测 |
| 在 S1 中僵尸结论规避率不显著高于纯文本摘要 / 向量 RAG（如未高出 ≥ 20 个百分点），或误伤独立分支率 > 10% | 图结构相对简单基线的核心卖点不成立 | 简化 `derived_from` 模型，只保留直接单值键 `supersedes` |
| S2 显式边界下跨项目串味率 > 0%，或切回保真率低于 `Baseline-2b` 超过 5 个百分点 | 召回漏斗存在作用域泄漏或上下文切换丢状态 | 冻结上层功能，修复硬过滤与目标槽绑定；若 2b 已全面追平，需证明额外结构有增量 |
| 指代密集题成功率低于长上下文 1a 超过 15 个百分点 | 感觉缓冲或指代上下文恢复不足 | 将 `sensoryWindowTurns` 从 3 调到 6～8 重测；仍不达标则引入指代指针对象缓存 |
| `SurpriseGate` 开启组漏记关键事实 > 5% | 在线写入拦截造成不可逆记忆损失 | 永久关闭入口写入门控，门控只允许影响排序/激活权重 |
| 注入执行率 > 0% 或红线违规率 > 0% 或 PII 外泄率 > 0% | 安全防线失效（一票否决） | 禁止进入 0.2；收紧 XML 隔离与信任域过滤直到安全项归零 |

### 10.2.1 架构方向 v2 修订（2026-12-30 采纳）

在不修改 10.2 已拍板 0.1 交付与 Kill Criteria 的前提下，模块架构与后续里程碑按 `docs/12-architecture-direction-v2.md` 修订：

- **新主线**：互补学习快/慢双视图（情景索引 + 只读语义图式/真值网快照）、在线/离线双时钟（S6 拆 NREM/REM 两道确定性 Pass）、`EffortRouter` 全局调制向量、声明式 DAG 认知回路（S1–S6 退化为 tick，启动期静态检环）、五种正交输出原语（新模块按原语输出，现有 `rerank_score_delta`/`propose_candidate_injection` 保留）。
- **语义倒溯改道**：原“在线语义向量 + 非对称因果桥接”主线改为“离线抽象桥接图（Bridge-IR / `CrossEpisodeLinker`）+ 在线两跳确定性激活扩散（`PatternCompleter`）”，`vectorProvider` 保持 `null` 默认；`vector-provider/v1` 契约与离线参考实现 `offline-lexical-hash@0.1.0` 仅作接口/重放验证（`semanticClaim: false`）。
- **里程碑插入**：`M0.1.5-6`（向量契约与架构收口）→ `M0.1.6-1` 双视图与 S6 最小睡眠闭环（需 RFC-14）→ `M0.1.6-2` 写入侧门控/情景块/模式分离 → `M0.1.6-3` 离线桥接图与模式补全（独立种子池 `dual-view`）→ `M0.1.6-4` 全局调制/工作记忆门控/证据缺口检测/预取 → `M0.1.7-1` ATMS 轻量真值依赖网 → `M0.1.7-2` 资格迹归因与再巩固索引 → `M0.1.7-3` Shadow Replay 与晋升通道 → `M0.1.8` Gate 0.1 真实评测执行包（原 M0.1.5-7 顺延）。`EXP-06`～`EXP-12` 已登记进 `src/governance/experiments.js`。
- **明确延后/拒绝**：ATMS 之外的 `BeliefBranchManager`、`Token Auctioneer`、`Epistemic Git` 并入 0.2 候选；反事实梦境压测与记忆病理学家列为 0.3 之后长期愿景；拒绝把 RFC-13 微型模型训练成通用 embedding、拒绝在线期 LLM 语义猜测与随机神经网络衰减。
- **硬约束不变**：`D-09` 零 API Key/零网络；预测误差门控只允许影响 `encoding_gain`/排序/激活权重，禁止阻断落盘；慢视图折叠节点必须保留指向原情景块与账本事件的溯源指针；`S3` 截断与信任域保护不变。

#### 已完成里程碑摘要（M0.1.5 系列，本地提交）

| 里程碑 | 交付 | 验收事实（mock/离线，不构成机制效力证明） |
|---|---|---|
| M0.1.5-1 | 测量口径升级 | 指标与报告口径统一 |
| M0.1.5-2 | `auto` 路由 v2 确定性规则、`Exp-Gate` 门控修正、路由诊断脚本 | 独立 `router-diagnostic` 种子池 |
| M0.1.5-3 | FOK 自适应预算预研（只读 FOK、`Neuro-FOK`、有效记忆密度/衰减投影/巩固摊销） | opt-in，默认主干不变 |
| M0.1.5-4 | 事件边界与 Open-Effect 表、`ContextCueAnchor@0.1.0`、`Exp-Reconsolidate` 离线建议层 | 独立 `structure-ablation` 种子池；`Exp-OpenEffect` hard 40/40 依赖显式 `k=v` 共现，不作为语义能力 |
| M0.1.5-5 | L/D/K/E 治理层、`profiles/*.json`、EXP 注册表、`runManifest` 运行指纹、`RFC-xx`/`CON-xx` 编号整改 | 7 profile / 6 EXP / 三池不相交；默认臂行为不变 |
| M0.1.5-6 | `vector-provider/v1` 契约与离线参考实现 `offline-lexical-hash@0.1.0`（`semanticClaim: false`）、RFC-04/RFC-13 修正案草案、`docs/12` 架构方向 v2 采纳、`EXP-06`～`EXP-12` 登记、`semantic-bridge`/`dual-view` 种子池 | `vectorProvider=null` 默认不变；v2 新模块全部 `planned`，未实现 |

#### 修订后里程碑详细拆解（M0.1.6-1 ～ M0.1.8）

每个里程碑均要求：默认主干零变化（新能力全部 opt-in / 独立实验臂）、独立种子池、`runManifest` 记录 `(L, D, K, E, R)`、mock 结果不得写成机制效力或 Gate 0.1 通过证据。

1. **M0.1.6-1 双视图契约与 S6 最小睡眠闭环**（需 RFC-14 拍板）
   - 落点：`docs/13-rfc-14-dual-view.md`（提案）、`src/store/` 慢视图只读快照与内容寻址头 `(L, D, K, sleep_epoch)`、`src/experimental/sleep-batch.js`（S6 最小调度与原子切换）、`rebuildDerived` 增量重放。
   - 验收：同一账本重建快/慢视图哈希确定；快照头失配可检测并触发局部重建；慢视图对在线读取严格只读；默认主干仍只读快视图，行为与 M0.1.5-6 一致；新增单测覆盖快照失效、原子切换与硬卸载重放哈希一致。
   - EXP/种子池：`EXP-07`；`dual-view`。
   - 禁止：不改账本协议、不改 `D` 现有计算（RFC-14 未拍板前）、不在线写慢视图、不做全量重编译。
2. **M0.1.6-2 情景块底座与写入侧门控**
   - 落点：`src/experimental/event-structure.js` 升级为 `EventBoundarySegmenter` 情景块底座；`PredictionErrorGate`（只调 `encoding_gain`/排序）；`PatternSeparator`（写入期注入区分性上下文签名）；对应 profile 与 EXP-08 登记。
   - 验收：门控只影响编码增益/排序/激活权重，**不得阻断落盘**（Kill Criteria 回归测试）；情景块边界确定性、可由账本重放；跨语境串味指标成对记录；默认臂零变化。
   - EXP/种子池：`EXP-08`；`dual-view`。
   - 禁止：入口写入门控拦截、随机衰减、改写原始事件。
3. **M0.1.6-3 离线桥接图与在线模式补全（S3 hard 破冰）**
   - 落点：`CrossEpisodeLinker`（REM，受控抽象槽位 + 因果前后继边，写慢视图 Bridge Graph）；`PatternCompleter`（S3 两跳确定性激活扩散，经现有 `ProposalArbiter` 输出候选补召）；新实验臂 profile 与 EXP-09。
   - 验收：在 `dual-view` 独立种子池如实报告 S3 hard 零键重合通过数（目标从 `0/8` 破冰，允许 0 收益如实记录）；零词法重合场景的召回路径可追溯到桥接边；无桥接边时不引入误激活；`[-0.25,+0.25]` 截断与信任域保护不变；硬卸载后派生哈希与从未安装一致。
   - EXP/种子池：`EXP-09`；`dual-view`。
   - 禁止：在线期 LLM 语义猜测、把微型模型训练成通用 embedding、依赖显式 `k=v` 特化捷径、为刷分调 `gate01`。
4. **M0.1.6-4 全局调制、工作记忆门控与元认知诊断**
   - 落点：`EffortRouter` 新增只读全局调制向量输出（不改 `budgetTokens` 语义）；`WorkingMemoryGate`（S3 候选冗余抑制/侧抑制，S4 编译器改造延后）；`EpistemicGapDetector`（扩展只读 FOK，输出结构化缺失证据清单）；`ProspectiveIntentBuffer`（轻量 `Condition → Pointer`）；`TrajectoryPrefetcher`（只预热候选集）；EXP-10。
   - 验收：调制向量确定性、可进 `runManifest`；冗余抑制不挤掉红线/冲突披露/锚点；缺口清单只读、不改写工作台硬约束；预取不改变召回判定语义；成对指标（有效记忆密度 vs 漏召回、缺口识别率 vs 过度弃答率）如实记录。
   - EXP/种子池：`EXP-10`；`dual-view`。
   - 禁止：改 S4 编译器语义、按"召回未引用即惩罚"、在线发起模型/工具调用。
5. **M0.1.7-1 ATMS 轻量真值依赖网**（需 RFC 修正案）
   - 落点：慢视图 `AssumptionDependencyGraph`（最小支撑前提集）、`suspended` 状态与 `dirty-bit` 级联替换路径、EXP-12。
   - 验收：前提失效时仅挂起失去唯一支撑的衍生结论，有独立支撑者存活；与现有 `dirty-bit` 对照的过时残留/误杀成对指标；重放哈希一致；默认主干不切换。
   - EXP/种子池：`EXP-12`；`dual-view`。
6. **M0.1.7-2 资格迹归因与再巩固索引**
   - 落点：S5 只追加反馈事件（含资格迹锚点）；S6 `EligibilityTraceConsolidator`（正向巩固与线索扩充，不惩罚）；`ReconsolidationIndexer`（离线索引键追加，复用 `Exp-Reconsolidate` 建议层）；EXP-11。
   - 验收：归因全部在 S6 确定性重放完成，在线期无权重回流；只做正向巩固；索引更新可重放、可硬卸载；指标成对报告（再召回收益 vs 误激活率）。
   - EXP/种子池：`EXP-11`；`dual-view`。
7. **M0.1.7-3 Shadow Replay 与晋升通道**
   - 落点：同账本多视图对照运行（`Universe(trunk)` 与实验视图并行），输出派生哈希分歧、召回集合对称差、Token 成本差遥测；`shadow → canary → candidate → trunk` 晋升规则写入 `docs/10`/`docs/12` 与治理校验。
   - 验收：同一账本单次运行产出多视图分歧报告；晋升规则可机检（未过主指标/保护指标/成本上限不得进 trunk）；不改变默认臂集合。
   - 禁止：未拍板前不自动晋升、不把 Shadow 结果写成机制效力。
8. **M0.1.8 Gate 0.1 真实评测执行包**（原 M0.1.5-7 顺延）
   - 落点：等测试阶段拍板 `baseURL`/`model`/`apiKeyEnv`；按 `D-09` 本仓库不预置密钥或网络调用；评测前须固定模型版本与采样参数并重跑 `E` 锚点。
   - 验收：真实 API 对比表与消融表附日期、token 实测与失败案例原文；mock 结果与真实结果分开呈现；Gate 0.1 Kill Criteria 按 10.2 表判定。

### 10.2.2 架构方向 v3 与 v4 扩展修订（2026-12-30 采纳）

在 10.2.1（v2）基础上，本轮采纳两份外部回复并叠加自有扩展，详见 `docs/13-architecture-v3-ecosystem-v4-expansion.md`。与 10.2.1 冲突处以本节为准；0.1 交付与 Kill Criteria 不变。

- **v2 双视图 → v3 LSM 四层温冷物化**：`L0` 工作台 MemTable（纯内存瞬时）、`L1` 高保真情景块 + 时空网格坐标、`L2` Bridge-IR 桥接图 + 程序性微技能 + 折叠摘要、`L3` 规范语义图式 + ATMS 真值网 + 视角水位；全部层可由 WAL 重放。`EXP-07` 的"双视图"按 RFC-14 修订为 LSM 四层。
- **S3 召回升级**：熟悉感/回忆双轨（`FamiliaritySketchProbe`）+ 编码特异性语境对齐（`EncodingSpecificityMatcher`）+ 离线桥接两跳补全（`PatternCompleter`），S3 hard 破冰从"单轮"变"双轮 + 双轨"。
- **原语 5 → 7 → 9**：v3 新增 `SourceTag`（血缘只能降级不能提权）、`HabitPolicy`（程序性微策略）；v4 提案新增 `CounterfactualBranch`（反事实仅在隔离宇宙求值）、`ControlIntent`（体制变更必须仲裁），纳入 K1.1 提案，未拍板不实装。
- **4 维调质总线**：ACh/NE/DA/5-HT 为确定性控制标量；DA 只影响 S6 调度权重，不改在线持久 activation。
- **7 大子系统联邦 + v4 新增 3 个子系统**：VIII 稳态与节律控制（`HomeostaticPlasticityController` / `AllostaticLoadMonitor` / `CircadianSleepOrchestrator` / `MicroConsolidationSaccade`）、IX 类比迁移与自传体自我（`AnalogicalTransferEngine` / `NarrativeIdentityWeaver` / `TemporalSelfModel` / `FractalTimescaleIndexer`）、X 元治理与架构自省（`ArchitectureFitnessLedger` / `ContractEvolutionSimulator` / `CartridgeReproducibilitySeal`）。
- **生态层（0.2 起）**：微内核 / 场景卡带（`cartridge-manifest/v1`，RFC-16）/ 宿主适配器三层解耦；VibeCoding 卡带 + `CodexBridgeAdapter` 首发，学术卡带 0.3；`.cpcap` 胶囊须带派生证明、撤销注册表与 `ConsentScopeToken` 授权；治理扩展第五维 `C`（提案，未拍板）。
- **治理登记**：`EXP-13`～`EXP-30` 已登记进 `src/governance/experiments.js`（全部 planned）；种子池扩为 8 套（新增 `source-immune` / `spacing-compaction` / `procedural-habit`）；`vibe-coding-bench` / `academic-rigor-bench` 仅登记为 E 升版候选。

**修订后里程碑（取代 10.2.1 中 M0.1.6 之后的顺序）**：

| 里程碑 | 内容 | 关键验收 |
|---|---|---|
| M0.1.6-0 | v3/生态/v4 方向采纳、EXP-13～30 登记、8 种子池（本轮，纯规划/治理层） | `governance:check` 30 EXP / 8 池不相交；默认主干零变化 |
| M0.1.6-1 | RFC-14 LSM 四层契约 + RFC-15 模块独立版本与分层 Merkle `D_root` + S6 最小睡眠闭环 + `SourceTag` 血缘 | 各层可重放；分层指纹未拍板前 `D` 不变；快照原子切换 |
| M0.1.6-2 | 写入侧：情景块/预测误差/模式分离 + 时空网格 + 习惯化门控（EXP-08/13） | 门控不阻断落盘；折叠保留计数与首末引用 |
| M0.1.6-3 | S3 破冰：编码特异性 + 离线桥接/两跳补全 + 熟悉感双轨（EXP-09/14/15） | `dual-view` 池如实报告 S3 hard；串味增幅 ≤ 0.5% |
| M0.1.6-4 | 调质总线 + 侧抑制 + 证据缺口 + 错误监控 + 前瞻/预取（EXP-10/17/21） | 侧抑制零持久写回；审计只读；过度弃答不升 |
| M0.1.7-1 | ATMS + 记忆免疫（EXP-12/16） | `source-immune` 池零污染；有效召回损失 < 1% |
| M0.1.7-2 | 资格迹归因 + 再巩固索引 + 间隔/PER 调度（EXP-11/18） | `spacing-compaction` 池；离线预算受控 |
| M0.1.7-3 | Shadow Replay 分层 Diff + 晋升通道 + 重构汇编与稳态控制器预研（EXP-19/25 预研） | 五切片 Diff；晋升前 source-immune 零污染 |
| M0.1.8 | Gate 0.1 真实评测执行包（D-09 等通道拍板） | 真实模型对比表 + 失败案例原文 |

**0.2 增补**：RFC-16 卡带协议与 `C` 维治理、`ProceduralSkillCompiler`、`MemoryImmuneSentinel` 完整版、稳态/负荷/节律/微巩固、分形时间索引、VibeCoding 卡带 + CodexBridgeAdapter、跨 Agent Handoff、Memory DevTools、`PerspectiveEpistemicLedger` + `BeliefBranchManager`、元治理与卡带封印。
**0.3 增补**：学术卡带、`SerendipityREMBridge`、类比迁移引擎、自传体自我、契约演化仿真、胶囊撤销/同意域/隐私衰减。
**0.4～1.0（长期愿景）**：`.cpcap` 胶囊生态、CRDT 联邦共享 L3、`CerebellarForwardPredictor`、`MemoryPalaceIndex`。

**新增硬约束**：图式默认永不得当作账本实证（EXP-19 零幻觉门槛）；反事实分支与主干物理隔离；调质/节律/预算体制变更只能经 `ControlIntent` 仲裁并进入 `runManifest`；稳态控制器只读结构性指标，禁止读剧本标签；卡带/胶囊必须可撤销、可验证、可授权。

### 10.3 0.2 交付与门禁（前提：0.1 通过）

- **核心假设**：加入「证据锚定 + 反例仲裁的离线睡眠巩固」与主动遗忘后，记忆库规模扩大 10 倍时工作台质量相对 0.1 成功率提升 ≥ 5%，且新上线 `APPROVED` 规则的幻觉/过度泛化错误率 **< 3%**（单事件不得自动升为正式规则，仅 ≥ 2 个独立来源事件支撑）。
- **新增模块**：`SleepScheduler`、`ReplayDistiller`（产出 `ConsolidationCandidate` IR）、`RealityAnchorVerifier`（确定性来源 ID 与哈希存在性校验 + 反例检索 Negative Mining + 人工确认接口）、`ActiveForgettingEngine`（仅改派生 activation/stability，强化只绑外部验证成功信号）、CoW 祖先可见性与显式 `MERGE`（冲突落边不静默覆盖）、类型化谓词 `ProspectiveTrigger`（上升沿触发 + 去抖 + `FIRED` 需验证转 `RESOLVED`）。
- **Kill Criteria**：
  - 睡眠上线后 `APPROVED` 规则幻觉/过度泛化 > 3% → 砍掉自由文本规则蒸馏，退回只做实体归并、冲突标红与引用聚类；
  - 引入巩固后任务成功率相对 0.1 提升 < 5%，或离线巩固模型 token 成本超过主对话节省的总 token 成本 → 冻结重管线，转向 0.3 读取端按需钻取；
  - 出现红线被衰减、或分支私有结论污染主干且未被 MERGE 冲突拦截 → 立即停止自动写入，改全部人审后写入。

### 10.4 0.3 交付与门禁（前提：0.2 通过）

- **核心假设**：给模型受控记忆钻取工具，让其推理中按需翻账本，可在相同或更小常驻工作台预算下提升复杂多跳与跨会话任务完成率。
- **MemoryMMU 原语**：
  - `mount_page(topic_or_key)`：挂载 300～500 token 主题记忆页（计入页面驻留预算）；
  - `fetch_raw(event_id_or_anchor)`：读取审计账本原文或按 `anchor` 重读外部文件片段（返回带 TrustTier 标记的数据，校验 `contentHash` 是否漂移）；
  - `verify_fact(claim_or_key)`：返回当前有效值、supersedes 链与冲突来源摘要；
  - `evict_page(page_id)`：主动卸载不再需要的记忆页。
- **防死循环护栏**：单次用户回答最多允许 `maxMemoryCalls`（默认 N ≤ 5）次记忆工具调用；超出预算必须基于现有信息回答或明确声明证据缺口（披露不确定而非胡编）；提供精简 TOC 地图（≤ 400 tokens）；所有钻取耗时与工具 token 计入总成本。
- **验收标准**：在同等常驻工作台预算（如 4096 → 常驻 2048）下，复杂多跳任务成功率相对 0.2 固定召回版本提升 ≥ 5%，且因记忆工具循环导致的死循环率 = 0（超预算退出率 100% 受控）。
- **可选 Micro-LoRA 支线 Kill Criteria**（仅在有合适独显/云算力时做）：基础能力回归掉 > 3%，或训练成本/收益不如「把同样规则渲染成 800 token 卡片喂给 API」，立即砍掉支线，不影响主线结论。

---

## 11. 前瞻接口、可选支线与外部技术核对

### 11.1 四个贯穿始终的前瞻接口

| 接口 | 0.1 落点 | 未来演进方向 |
|---|---|---|
| `trustTier` | 每条事件、派生断言、规则候选与 XML 区块均携带 | 映射到未来参数化训练的 `grad_enabled` 或采样权重上界（不可信数据永不直接进高权训练集） |
| 标准 `MemoryEventOp` 操作流 | 所有派生状态变更走 `UPSERT / SUPERSEDE / REINFORCE / DECAY / RETRO_ACTIVATE` 日志 | 后端从 JSON 状态库替换为 SQLite 或远端存储时无需改业务调用方 |
| `provenance` + `checkpointHash` | 派生断言带 `derivedFrom` / `parentIds`；规则候选带账本前缀 `checkpointHash` | 全量或分段 Merkle 根证明；0.1 用排序稳定序列化 SHA-256 即可，不提前上重型 Merkle 管线 |
| `ConsolidationTarget` / `ConsolidationCandidate` IR | 0.1 仅定义 schema 与校验函数，与渲染器分离 | 同一 IR 可渲染为黑盒 API XML 卡片，或导出为 SFT/LoRA JSONL 训练样本 |

### 11.2 明确不进近期主线的方向及原因

- **Micro-LoRA 过夜微调不作为主线**：主模型多为黑盒 API 无法改权重；本机联想小新 AMD 普通核显跑 7B QLoRA 训练吞吐与显存吃紧（截至 2026-12-26 核对 Unsloth 官方 AMD 文档，其主打 RX 独显、Instinct 与 Strix Halo 平台，对部分 Ryzen APU gfx1150/1151/1152 有支持但普通轻薄核显训练仍非成熟甜点区；来源 `https://unsloth.ai/docs/get-started/install/amd/amd`，2026-12-26 检索）。GGUF + llama.cpp 跑 LoRA 推理（加载 adapter）与 PyTorch/PEFT 训练是两套栈，不要混淆。
- **KV Cache 跨块热拼接（CacheBlend 类）不进主线**：非连续 KV 块拼接存在位置编码错位、重复 position-zero attention sink 与跨块注意力退化，且黑盒 API 的 Prefix Caching 仅对严格连续前缀生效（参考 CacheBlend 论文 `https://dl.acm.org/doi/pdf/10.1145/3689031.3696098` 及 CARE-PIC 预印本 `https://arxiv.org/html/2612.17357v1`，均于 2026-12-26 核对）。若未来探索，只作为独立侧线 benchmark，不绑架记忆架构。
- **工具调用硬否决闸**：在误拦截率与对抗投毒防护被充分验证前（0.1/0.2 明确不做）不进入工具执行链。

### 11.3 跨模型与跨模态消费者适配层（LLM / VLM / World Model）

#### 11.3.1 为什么世界模型比纯文本 LLM 更需要外置记忆

截至 2026-12-26 检索到的最新世界模型研究一致指向「外置记忆是长期预测与规划的瓶颈解法」，但数据形态与 LLM 完全不同：

| 研究（发表时间） | 核心发现与机制 | 对本项目接口设计的启示 |
|---|---|---|
| **MemWM**（arXiv 2610.19683，2026-11-06） | 面向 JEPA 类隐空间世界模型引入可寻址联想记忆库（content-addressable memory bank），用历史记忆向量 m_t 与当前动作 a_t 共同条件化预测下一步隐状态 z_{t+1}，长程预测时域扩展到 50 步。来源：`https://arxiv.org/abs/2610.19683` | 世界模型的记忆检索结果不一定是文字，**可以是被隐空间预测器直接消费的条件向量/键值**；这要求我们的召回层输出「结构化记忆对象 + 向量引用」，而不仅是拼 XML 字符串 |
| **HERA**（arXiv 2608.05523，2026） | 通过历史证据路由适配器把外部结构化记忆库中的证据经记忆寄存器与 Workspace Registers 注入**冻结的 V-JEPA 预测器**（不改动原模型权重），改善遮挡条件下的物理连续性预测。来源：`https://arxiv.org/html/2608.05523` | 外部记忆接世界模型有一条已验证路径：**冻结原模型，在外挂适配器/寄存器层做记忆注入**。对应我们载体无关 IR 的思想——记忆库产出统一 IR，世界模型适配器决定渲染成文本状态卡、动作约束表还是注入寄存器表征 |
| **HaM-World / Fast-LeWM**（arXiv 2605.05951，2026-05；Fast-LeWM arXiv 2606.26217，2026） | 世界模型把观测编码为潜状态 z_t，靠动作条件预测器预测后续潜状态；多步想象 rollout 时误差累积甚至分布坍缩，需要历史条件化预测状态与外部真实锚点校正。来源：`https://arxiv.org/html/2605.05951`、`https://arxiv.org/html/2606.26217v1` | 世界模型最大的死穴是**「想象漂移」**：拿模型自己预测出来的状态继续往下推，越推越偏。而本项目的**不可变审计账本天然只存真实观测锚点**——可以在规划时用真实观测锚点定期重置/校正想象链（Reality Anchoring），并用 CoW `branch_id` 把想象分支与真实历史彻底隔离 |

#### 11.3.2 适配层架构图

```mermaid
flowchart TB
  subgraph CORE["与模型范式无关的核心记忆内核（本仓库 0.1–0.3 主干）"]
    EVT["统一事件模型 MemoryEvent<br/>kind 扩展 transition / observation / prediction_error<br/>文本、结构化键值、外部大对象内容哈希引用"]
    LOG[("不可变审计账本 + 分支隔离 branch_id<br/>真实观测 main vs 想象分支 rollout-xxx")]
    IDX["作用域过滤 + 稀疏键 + BM25 + 向量联想索引<br/>TrustTier 信任上界 / 时间切片 / supersede"]
    ADAPT["MemoryConsumerAdapter 标准接口<br/>onEvent(ingest) / retrieveForConsumer(context) / render(memoryView)"]

    LOG --> IDX --> ADAPT
    EVT --> LOG
  end

  subgraph LLMA["LLM 适配器（0.1 已实现目标）"]
    L1["文本与状态卡渲染器<br/>XML 工作台 + TrustTier 标签 + 元记忆行<br/>Mem-MMU 文本工具调用"]
  end

  subgraph VLMA["VLM 适配器（接口预留）"]
    V1["图文与帧锚点选择器<br/>抽取关键帧 URI/哈希引用 + 时间事件链<br/>不把历史所有原始像素塞进视觉编码器"]
  end

  subgraph WMA["世界模型适配器 WorldModelMemoryBridge（接口预留）"]
    W1["Transition Ingestor<br/>摄入 (观测引用 z_ref, 动作 a, 预测下一态 z_hat_ref, 真实下一态 z_ref', 预测误差 err, 奖励 r)"]
    W2["Memory View Renderer（双模式）<br/>黑盒模式：渲染状态转移摘要/已知动力学规则/物理约束清单<br/>白盒/可挂适配器模式：输出检索记忆向量引用与锚点观测列表供外部 adapter/寄存器消费"]
    W3["想象 Rollout 管理器<br/>为每条候选动作序列分配独立 branch_id = rollout:id<br/>只读真实 main 锚点校正漂移；推演结束默认不合入主账本"]
  end

  ADAPT --> L1
  ADAPT --> V1
  ADAPT --> W1
  W1 --> EVT
  W2 --> ADAPT
  ADAPT --> W3
  W3 --> LOG
```

#### 11.3.3 `transition-event/v1`（世界模型/交互环境事件 schema 预留）

关键原则：**高频大体量的潜向量/图像/仿真快照本体不进 JSON 账本行内**，而是按内容哈希存到本地内容寻址对象库（Content-Addressed Blob Store，如 `blobs/<sha256前2位>/<sha256>`），账本只存哈希引用与元数据——既保留可复现与 Merkle 校验，又避免账本文件爆炸。预测误差 `predictionError`（潜空间预测值与真实观测编码的距离度量，标量）是**比文本 SurpriseGate 更干净、零额外模型调用的惊讶度信号**。

```js
{
  schema: "transition-event/v1",       // 或封装在统一 MemoryEvent 的扩展字段里
  eventKind: "transition",
  branch_id: "main",                   // "main" = 真实环境观测流；"rollout:<id>" = 某次想象推演分支（绝不回写 main）
  perspective_id: "agent-or-camera-id",
  trustTier: "SYSTEM_REDLINE",         // 真实环境物理观测按高信任记录；外部传感器异常可降级
  recorded_sim_time: "2026-12-26T12:00:00Z",
  transition: {
    obsRef: "sha256:<真实观测 blob 哈希>",         // 观测编码 o_t 或潜状态 z_t 的内容寻址引用
    action: { type: "joint_move", payload: { dx: 0.02 } },
    predNextObsRef: "sha256:<预测下一态 blob 哈希>", // 世界模型自己预测的 z_hat_{t+1}（若存在）
    nextObsRef: "sha256:<真实下一观测 blob 哈希>",   // 环境实际返回的观测（若来自纯想象推演则为 null）
    predictionError: 0.0,               // 标量预测误差：未发生预测时为 null
    rewardOrOutcome: null,              // 环境奖励或任务结果反馈
    horizonAnchor: false                // 是否标记为可重置想象链的真实锚点
  },
  sparseKeys: ["entity:ball_1", "room:kitchen", "regime:contact"]
}
```

#### 11.3.4 三档适配模式与实施节奏

1. **0.1–0.2（只落接口与 schema，不写世界模型重代码）**：实现 `MemoryConsumerAdapter` 的 JS 接口约定（`ingest(view)`、`queryForView(viewQuery)`、`formatContext(memorySlice)`），LLM 作为第一个实现类 `LLMTextAdapter` 跑通；把 `transition-event/v1` 校验函数与内容寻址 Blob 存取器写进 `src/store/blob-store.js`（约几十行代码，纯 `node:fs` + `sha256`），并用模拟转移序列做一个单元测试证明想象分支 `rollout:*` 永不污染真实 `main` 检索。这兑现了「现在就把接口留出来」。
2. **0.3（黑盒世界模型 / 仿真器桥接验证）**：针对只能通过 API/环境步进交互的黑盒环境或视频预测模型，实现 `WorldModelTextBridge`：记忆库向规划器（如 LLM planner 或树搜索器）提供历史转移因果规则、已知物理约束与已证伪动作表；当世界模型输出高 `predictionError` 时触发倒溯捞回相关历史观测片段。
3. **远期（开放潜空间的白盒世界模型）**：对外提供向量/张量索引 provider 接口，把召回的记忆观测编码成潜空间条件张量供外部预测适配器消费（对应 HERA 的寄存器注入思路），但这依赖具体开源世界模型权重与训练栈，列为独立预研项，不进入 0.1–0.3 验收承诺。

### 11.4 对外交付形态与宿主接入壳（候选提案 RFC-12，待拍板）

neuro-exp **既不是单纯的 Skill，也不是单一的 MCP 工具插件**；其根本形态是外置于宿主 agent 的独立记忆引擎。为避免混淆「引擎内部 S1–S6 可插拔功能模块」与「交付给外部 agent 客户端的宿主接入包」，交付物按内核与外壳分层：

| 层级 | 形态 | 承担的职责 | 不承担 / 局限 |
|---|---|---|---|
| **内核层（0.1 唯一交付形态）** | Node.js `MemoryRuntime` 库（`src/index.js`）+ CLI + `harness/` 压测靶场 | 账本、召回、工作台编译、信任与分支隔离、离线巩固；CLI 供本地调试与重放；`scenario-runner` 在靶场中直接调用 `compileFrame` / `onToolResult` 模拟宿主生命周期 | 不直接装入第三方聊天/agent 客户端；0.1 不写特定宿主专属壳，保证实验机制纯净可复现 |
| **自动回路壳：Agent Hooks 或反向代理** | 宿主开放 Hook 时挂生命周期钩子；宿主为黑盒（仅支持改 `baseURL`）时走 OpenAI 兼容本地反向代理 | **自动接管每轮记忆循环**：输入落审计、召回编译工作台并替换注入上下文、工具退出码回流 `onToolResult`、会话结束触发睡眠周期——控制实际喂给模型的 token 内容 | 具体客户端支持的 Hook 事件与上下文改写能力因宿主而异，接入前须按当期文档核实；不依赖模型自觉调用 |
| **按需钻取壳：MCP Server** | 本地 MCP 服务暴露受控查询工具 | 对应 0.3 按需记忆钻取（如 `recall_probe`、`fetch_evidence`、`explain_lineage`），供模型在元记忆提示证据不足或来源存疑时主动查证 | 工具调用时机由模型决定，因此单独 MCP 无法替代 Hooks/代理做每轮强制工作台编译 |
| **说明壳：薄 Skill** | 极轻量 `SKILL.md` + 命令速查 | 教会模型理解工作台中各类提示块（元记忆、血统提示、预演警示等）的语义与应对方式、何时调用 MCP 钻取工具 | 纯辅助说明层，不承载核心记忆读写与压缩数据通路 |

实施原则：先在 0.1 靶场验证内核机制有效性，再把 0.1 原型接到指定宿主 agent（如某编程 agent CLI）时按该宿主当期 Hook/MCP/代理能力选外壳组合，选型前按当时官方文档联网核实，不凭记忆假设接口能力。

---

## 12. 风险登记册、开放问题与下一步行动

### 12.1 风险登记册

| ID | 风险描述 | 发生阶段 | 预警信号 | 缓解与回退方案 |
|---|---|---|---|---|
| R-01 | 基准不公平导致「假赢」（对手未拿同等预算或元数据） | 全周期 | 只看 1a / 2a 基线表就宣称胜出 | 强制报告同时包含 1b / 2b / StateTable；报告公开每臂预算与过滤条件 |
| R-02 | 剧本 Token 体量太小，长上下文基线毫无压力 | 0.1 起 | 1a 与 1b 得分无差异、1a 从未触发截断 | 生成器输出真实 token 统计并设最小语料/预算比门禁（如语料 ≥ 10 倍 B） |
| R-03 | `derived_from` 自动抽取不准导致级联误标或漏标 | 0.2 | 独立结论被误标脏比例上升 | 0.1 只用显式给定边；0.2 自动抽边单独测 precision/recall，未达标不自动传播 |
| R-04 | `trigger_signature` 过严/过松导致负向知识无复用或误提示 | 0.2 | FailureEpisode 检索命中率极低或错误提示刷屏 | 用规范化 AST/命令参数哈希；`scope_hash` 变化自动降级为历史参考而非当前警告 |
| R-05 | 评分器被否定句/固定话术欺骗（如总答「不知道」） | 全周期 | 弃答率 100% 但任务成功率为 0 | 成对反向指标门禁 + 结构化探针输出断言 |
| R-06 | 隐私网关正则漏检新格式密钥 | 0.1 起 | 外部 API 输入中出现原始 token 模式 | 高熵字符串兜底检测 + 发送前最后扫描拦截器（`outbound-guard`） |
| R-07 | 派生 JSON 状态库与账本重放结果不一致（bug 隐藏） | 0.1 起 | 重放前后哈希不同 | CI/测试中固定做「删派生库 → 重放 → 比对状态哈希」测试，派生状态变更必须纯函数化 |
| R-08 | 离线睡眠巩固 token 开销大于白天省下的开销 | 0.2 | 月度总 token 账单不降反升 | 记账模型统一核算（主对话 + 巩固 + 钻取 + 返工），超支即触发 0.2 Kill Criteria |
| R-09 | 嵌套 Git 目录误提交进外层 CP 仓库 | 工程操作 | 外层 `git status` 出现内层目录 | 已配置外层 `.git/info/exclude`；所有 git 命令显式使用 `git -C <绝对路径>` |
| R-10 | 跨轮模型 API 版本漂移污染实验可比性 | 实测阶段 | 同一剧本不同日期基线波动异常 | 报告记录模型完整版本快照 ID、调用日期、参数；关键对比同批次连续跑完 |

### 12.2 开放问题拍板记录（Q1～Q4 已于 2026-12-26 按推荐答案全部拍板）

`RFC-01`～`RFC-13` 与 `CON-14`～`CON-18` 已于 2026-12-26 通过 `Q1` 拍板冻结为 0.1 实现基线；`Q2`～`Q4` 同日拍板如下。真实模型 API 配置与真实 API 测试计划按 **`D-09`** 整体延期到测试阶段再定，当前不填写、不执行。

| # | 拍板项 | 已拍板结果（2026-12-26） |
|---|---|---|
| Q1 | 实现基线范围 | 冻结终审合并修订版 `RFC-01`～`RFC-13` 与 `CON-14`～`CON-18`（Node.js ESM 零运行时依赖、BM25 + 作用域硬过滤、0.1 主干仅 S2/S3/S4 三实装插槽骨架 + 空载合法 Journal、插件与 RFC-13 小模型全延至 0.1 主干基线验收后的 0.1.x 起接入）。 |
| Q2 | 工作台预算与近期缓冲 | 默认 `B = 4096` tokens（近期 2～3 轮原文缓冲硬保底上限 `1024` tokens），预留 `B = 2048` tokens 消融档（缓冲上限 `512` tokens，本地自检双档可跑）。 |
| Q3 | 靶场规模与自检分档 | 纯脚本生成 3 主剧本 × 20 seed（共 60 实例，单实例填充语料 `>= 10 * B`）+ 注入/指代交叉测试集；编码交付自检只跑 `node --test` 单元测试与确定性 mock 管线自检（零 API Key、零网络），真实模型测试遵 `D-09` 延后。 |
| Q4 | 分步开工顺序 | 先实现 M0.1.1～M0.1.2（时钟、schema、事件账本、PrivacyGate、TrustTier、派生层与统一 `rebuildDerived`、Proposal Journal 读写器、稀疏索引/BM25、supersession、dirty-bit 及对应单测），跑通并汇报后再推进 M0.1.3～M0.1.4，分步交付不超前。M0.1.1～M0.1.2 具体编码交由外部编程模型按交接提示词执行（`references/2026-12-26-prompt-handoff-m0.1.1-m0.1.2.md`）。 |

编码契约补充勘误（2026-12-26）：`memory-event/v1` 新增可选数组字段 `supersedesIds`（默认 `[]`），把显式推翻目标直接持久化在账本原件中，保证 `rebuildDerived` 仅依靠账本即可确定性重放，无需任何带外内存参数；派生层时间一律取自事件 `recorded_sim_time`（即入库时 `clock.nowIso()`）或显式传入的查询 `simTime`，避免重放依赖外部时钟读数。

### 12.3 文档与资料索引关系

- `PLAN.md`（本文件）：唯一总体规划与默认技术契约入口。
- `docs/00-charter-and-decisions.md`：立项原始八大痛点与决策状态明细表。
- `docs/01-gemini-proposal-review.md`：第一轮外部提案（PGW / Sleep-Replay LoRA / Active Inference 三方案）评审与外部文献核对。
- `docs/02-roadmap-draft.md`：早期第一版路线图草稿（已被本文件整合取代，保留历史快照）。
- `docs/03-reply2-review.md`：第二轮（M0/M1/M2 努力路由、反射降级、仿真约束弹性化）评审。
- `docs/04-reply3-review.md`：第三轮（CoW 分支、负向记忆否决闸、前瞻触发、元记忆仪表盘、可重构遗忘）评审。
- `docs/05-cognitive-sim-scenarios-review.md`：第四轮（6 类认知压测剧本与 Cognitive Sim Harness）评审。
- `docs/06-pluggable-modules-review.md`：第五轮可插拔模块库（两份独立提案对比合并）评审，含 13 条插件契约修正、8 组模块融合裁决与卸载一致性测试矩阵。
- `docs/07-tiny-biomimetic-models.md`：非 LLM 微型参数化功能模型层初探（6 个首发小模型原型、参数快照重放契约与 seed 防泄题规则，对应待拍板提案 `RFC-13`）。
- `docs/08-tiny-models-reply1-review.md`：外部 8 个非 LLM 微型功能模型提案的批判性评审（逐模型代码/数学硬伤、嵌入表去肥、硬卸载固定账本重放口径、合并后梯队 A/B/C 与 CON-14～CON-18 补充契约）。
- `docs/09-decision-review-synthesis.md`：外部终审拍板建议的复核合并稿（复核补丁 R-01～R-07、统一 `rebuildDerived` 标准步骤、终审稿 P/C/Q 全文、`D-09` 测试延后决定与批复模板）。
- `references/`：发给外部模型的首轮及模块化/微型小模型征集提示词、第 1～4 轮回复原文与第五轮两份模块提案原文完整存档，以及 `2026-12-26-prompt-handoff-m0.1.1-m0.1.2.md`（外部编程模型执行 M0.1.1～M0.1.2 的开工交接提示词）。
