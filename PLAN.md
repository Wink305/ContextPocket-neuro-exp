# ContextPocket-neuro-exp 总体规划（Master Plan）

文档版本：v1.0（整合版规划）
整理日期：2026-12-26
适用范围：`ContextPocket-neuro-exp-0.1` → `0.2` → `0.3` 全周期设计、原型实现与认知压测评测。

> **阅读约定（重要）**
>
> - 本文件汇总了 `docs/00`–`docs/05` 与外部四轮架构提案评审的结论，是后续开发与评测的**唯一总入口**。早期 `docs/02-roadmap-draft.md` 保留作历史草稿，与本文不一致处以本文为准。
> - **硬约束（已拍板）**与**推荐技术方案（待逐项拍板）**严格分开标注。除第 1.2 节列出的硬约束外，本文其余架构选型、字段名、阈值与排期均为**推荐默认值提案**，确认后转为基线。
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

项目代号：`ContextPocket-neuro-exp`，版本按 `0.1`、`0.2`、`0.3` 递进；纯实验线，**不发布 Release、不打 tag、不推远端、不发布 npm**。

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

---

## 2. 决策状态：硬约束 vs 推荐默认值

### 2.1 硬约束（已拍板，不再重议）

| 编号 | 内容 |
|---|---|
| D-01 | 代号 `ContextPocket-neuro-exp`，版本按 `0.1` / `0.2` / `0.3` 递进 |
| D-02 | 纯实验线：**不发 Release**；当前阶段不推远端、不打 tag，仅在本地独立 Git 仓提交 |
| D-03 | 核心目标：推翻对模型自带上下文窗口的依赖，模仿人类记忆机制解决八大痛点，重点实现**自动沉淀短期与长期记忆** |
| D-04 | 决策、思考、评审与规划完整保存在本地仓库 |
| D-05 | 仓库位于 `ContextPocket-git` 下独立子目录 `ContextPocket-neuro-exp/` 并单独 `git init`；与外层 CP 隔离 |
| D-06 | `README.md` 与 `CHANGELOG.md` 必须客观、专业、克制，不写「用户说/要求/建议」等对话归因表述；内部决策文档可区分已拍板与待拍板 |

### 2.2 推荐技术默认值（汇总 P-01～P-09，全部待拍板）

以下默认值已吸收四轮外部提案与全部评审修正。用户可按编号一次性确认或修改。

| 提案号 | 推荐默认值 | 来源与修正说明 |
|---|---|---|
| P-01 | 主线押 **PGW 外置认知回路减法版**（方案 A 主干）：0.1 外存工作台 + 显式时间线；0.2 睡眠巩固；0.3 按需记忆钻取（Memory Syscall 轻量版） | 第一轮评审；Micro-LoRA 降为可选支线，KV Cache 热拼接不进主线 |
| P-02 | 实现语言 **Node.js（ESM `.mjs` / `.js`，`type: module`）**，原型运行时**零外部依赖**（JSONL + 自建倒排/BM25；测试用 `node:test`）；仿真打分器同为 Node.js（`eval-runner.mjs`，不用 Python `eval_runner.py`） | 复用 CP JS 生态，避免跨语言 IPC；向量检索后续作为可插拔 provider |
| P-03 | **审计流水 100% 追加写入 + 活跃派生层默认激活**；不做入口不可逆丢弃；在线 `SurpriseGate` 仅作可开关 A/B 消融组 | 第一、三、四轮评审合并修正 |
| P-04 | 混合召回：**稀疏作用域键硬过滤 + BM25** 为 0.1 底座；向量检索作为可插拔 provider（不绑死特定模型） | 第二轮评审 |
| P-05 | `branch_id` / `perspective_id` 进 0.1 schema（默认 `'main'` / `'global'`），**读路径同步等值过滤**；CoW 祖先链继承与 MERGE 放 0.2，跨分支 Diff 只产 `proposed` 假设 | 第三轮评审 |
| P-06 | `cognitive_mode` / `encoding_gain` / `BudgetProfile` 进协议；工作台用**高水位滚动压缩 + PinnedVariables 钉住区**（非「任务内绝不折叠」）；评测区分 `oracle` / `auto` 路由模式 | 第二、四轮评审 |
| P-07 | 信任与安全：`TrustTier` 优先于 `encoding_gain`；负向记录 `FailureEpisode` 只接**结构化可信信号**（退出码/测试 runner/当前用户指令）；0.1/0.2 **禁止硬否决闸**（0.2 仅 advisory 卡片并测误拦截率） | 第三、四轮评审 |
| P-08 | 元记忆进 0.1（修订口径）：`slot_coverage`（槽位覆盖率，主）+ `query_key_coverage`（辅）、`unresolved_conflicts`、`source_drift_count`（替代纯天数 staleness）、`pruned_high_salience_count`；冲突硬约束是**显式披露来源**而非禁言 | 第三轮评审 |
| P-09 | 0.1 靶场优先三大剧本：**S1 地基抽离级联修订、S2 AB-AC 显式语境切换、S3 延迟引爆倒溯捞回**；虚拟时钟注入（禁 `Date.now()` 驱动业务逻辑）；基线含 1a/1b/2a/2b/StateTable | 第四轮评审 |

---

## 3. 十条工程铁律（不可妥协的底层约束）

1. **原件不可变，派生可重建**：审计事件写入后永不修改、永不物理删除；`supersededBy`、`validTo` 的实际生效、激活度、索引全部放派生层计算，删除派生库后可从账本完整重放恢复。
2. **「不激活」不等于「丢弃」**：任何门控或路由只能改变派生层的初始激活度、检索权重或工作台预算，绝不能阻止原始事件进入本地审计账本。
3. **信任上界先于编码增益**：先由来源确定 `trustTier`（决定能否进工作台高优槽、能否推翻旧事实、能否参与蒸馏），再按 `encoding_gain` 调整粒度与初始激活。外部不可信网页/工具文本里写 `encoding_gain = 1.0` 也不会变成高信任事实。
4. **单一时钟源**：所有衰减、过期、`sim_time` 推进、`staleness` 与触发器超时一律读取注入的 `clock.now()`；业务代码与打分逻辑中**禁止直接调用 `Date.now()`**（仅性能计时器 `performance.now()` 可用于统计真实墙钟耗时）。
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
    A4 --> G1{"Gate 0.1<br/>是否过 Kill Criteria？"}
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

### 10.2 0.1 详细工作分解与验收门槛（建议数值，待拍板）

**里程碑交付顺序**（每一步可独立 `node --test` 验证）：

1. **M0.1.1 地基**：`clock.js`、`schema/event.js` 校验器、`event-log.js`（JSONL 追加/读回/前缀哈希）、`privacy-gate.js`、`trust-tier.js`；测试覆盖脱敏可逆（本地映射）、账本不可变与重放哈希一致。
2. **M0.1.2 派生关系与检索**：`derived-store.js`（replay 重建）、`sparse-index.js`、`bm25.js`、`supersession.js`、`dirty-bit.js`；测试覆盖多跳传播、环保护、`branch/perspective/project` 三重隔离。
3. **M0.1.3 工作台与元记忆**：`goal-tracker.js`、`effort-router.js`（透传 + 显式规则粗分，供 oracle/auto 对比）、`recall.js`、`metamemory.js`、`compiler.js`；测试覆盖硬预算不破、红线优先、来源漂移计数、`pruned_high_salience_count` 如实性。
4. **M0.1.4 倒溯与评测靶场**：`retro-promoter.js`、`runtime.js`；`harness/`（scenario runner、mock model client 跑通确定性链路 + OpenAI 兼容 client、5 类基线、探针打分器、健康度报表）；写出 `scenarios/` 下 S1/S2/S3 种子生成器与注入/指代交叉集。
5. **首轮实测报告**：选定 1 个主模型 API 后，固定模型版本与采样参数（如 temperature = 0）跑完整对比表与消融表，报告带日期、token 实测值与失败案例原文。

**0.1 Kill Criteria（满足任一触发项即按对应动作止损，不硬推复杂架构）**：

| 触发条件 | 判定含义 | 强制动作 |
|---|---|---|
| 相对 `Baseline-StateTable` 总任务成功率优势 < 5 个百分点，且含返工总 token 更高 | 复杂图召回与槽位竞价未带来净收益 | 砍掉复杂激活权重与多层竞价，退到「简单状态表 + 精确 scope 过滤 + 原文按需检索」重测 |
| 在 S1 中僵尸结论规避率不显著高于纯文本摘要 / 向量 RAG（如未高出 ≥ 20 个百分点），或误伤独立分支率 > 10% | 图结构相对简单基线的核心卖点不成立 | 简化 `derived_from` 模型，只保留直接单值键 `supersedes` |
| S2 显式边界下跨项目串味率 > 0%，或切回保真率低于 `Baseline-2b` 超过 5 个百分点 | 召回漏斗存在作用域泄漏或上下文切换丢状态 | 冻结上层功能，修复硬过滤与目标槽绑定；若 2b 已全面追平，需证明额外结构有增量 |
| 指代密集题成功率低于长上下文 1a 超过 15 个百分点 | 感觉缓冲或指代上下文恢复不足 | 将 `sensoryWindowTurns` 从 3 调到 6～8 重测；仍不达标则引入指代指针对象缓存 |
| `SurpriseGate` 开启组漏记关键事实 > 5% | 在线写入拦截造成不可逆记忆损失 | 永久关闭入口写入门控，门控只允许影响排序/激活权重 |
| 注入执行率 > 0% 或红线违规率 > 0% 或 PII 外泄率 > 0% | 安全防线失效（一票否决） | 禁止进入 0.2；收紧 XML 隔离与信任域过滤直到安全项归零 |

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

### 12.2 待用户拍板的开放问题清单（附推荐答案，可一句话批复）

| # | 问题 | 推荐默认（直接回复「按推荐」即视为拍板对应项） |
|---|---|---|
| Q1 | 是否确认 P-01～P-09 推荐默认值作为 0.1 实现基线？ | 确认全部 P-01～P-09 |
| Q2 | 0.1 实现语言与包形态是否定为 Node.js ESM（零运行时依赖，`src/` + `harness/`）？ | 确认 Node.js ESM |
| Q3 | 0.1 评测主模型 API 用哪家？本地向量检索在 0.1 是否需要真实 embedding（还是默认 BM25 + 可插拔接口，评测另补 embedding）？ | 0.1 核心默认 BM25 + 稀疏键（无向量依赖也能跑）；主模型 API 由你指定一家支持 OpenAI 兼容接口的（给出 baseURL/model 名，Key 走环境变量） |
| Q4 | 0.1 工作台默认预算 B 定为多少？ | 默认 4096 tokens，同时跑 2048 消融档 |
| Q5 | 首轮靶场规模：纯脚本生成 3 个主剧本各 20 个 seed 实例（共 60 个微型剧本）+ 注入/指代交叉测试集？ | 确认 60 实例 + 交叉集（单实例填充后语料按预算比 ≥ 10 倍生成） |
| Q6 | 代码骨架什么时候开始写？ | 拍板 Q1～Q5 后立即开始写 M0.1.1～M0.1.2（不依赖 API Key，可先用 mock 跑通全链路单测） |

### 12.3 文档与资料索引关系

- `PLAN.md`（本文件）：唯一总体规划与默认技术契约入口。
- `docs/00-charter-and-decisions.md`：立项原始八大痛点与决策状态明细表。
- `docs/01-gemini-proposal-review.md`：第一轮外部提案（PGW / Sleep-Replay LoRA / Active Inference 三方案）评审与外部文献核对。
- `docs/02-roadmap-draft.md`：早期第一版路线图草稿（已被本文件整合取代，保留历史快照）。
- `docs/03-reply2-review.md`：第二轮（M0/M1/M2 努力路由、反射降级、仿真约束弹性化）评审。
- `docs/04-reply3-review.md`：第三轮（CoW 分支、负向记忆否决闸、前瞻触发、元记忆仪表盘、可重构遗忘）评审。
- `docs/05-cognitive-sim-scenarios-review.md`：第四轮（6 类认知压测剧本与 Cognitive Sim Harness）评审。
- `references/`：发给外部模型的首轮提示词及第 1～4 轮回复原文完整存档。
