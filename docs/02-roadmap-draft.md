# 02 · ContextPocket-neuro-exp 0.1 / 0.2 / 0.3 路线图草稿

> 历史状态说明：本文保留为第一版草案快照；整合前四轮评审与认知压测靶场设计后的最新总体规划见根目录 [`../PLAN.md`](../PLAN.md)，不一致处以 `PLAN.md` 为准。

> 状态：**草稿 / 助手提案，未经用户逐项拍板**。硬约束只有已拍板的：代号 `ContextPocket-neuro-exp`、0.1→0.2→0.3 演进、不发 Release、目标是仿生自动沉淀短/长期记忆并摆脱对模型自带上下文窗口的依赖。
> 日期：2026-12-26

---

## 总体路线主张（提案 RFC-01）

押 **方案 A（预测全局工作空间 PGW，纯外部认知回路）** 的**减法版**作为主干：

- **0.1** 先证明：不靠模型自带长上下文、也不靠复杂神经参数，只靠「不可变事件账本 + 显式推翻关系 + 槽位化工作台编译」，在极小固定预算下能不能打赢朴素状态表和 RAG。
- **0.2** 再证明：加入「受证据锚定的离线睡眠巩固 + 可回滚的语义规则 + 主动遗忘」后，记忆规模扩大 10 倍时工作台质量是否依然不退化、幻觉污染是否可控。
- **0.3** 试探「按需主动钻取（轻量 Memory Syscall）」闭环；参数化（Micro-LoRA）只作本地可选支线，不进主路。

---

## v0.1：外存工作台与显式时间线（减法版）

### 唯一押注的核心科学假设
在固定小上下文预算（如 ≤ 4K tokens）下，**带显式时间有效窗口（validFrom/validTo）与 `supersedes` 推翻关系的结构化记忆 + 固定槽位工作台编译**，相比「裸塞长上下文」「切块向量 RAG」「每轮覆盖更新的朴素状态表」，能以更低的总 token 成本获得更低的过时事实冲突率和更高的指代多轮任务成功率。

### 架构闭环（修正 Gemini 方案 A 的两处图漏洞后）

```mermaid
flowchart TD
  U[用户输入] --> G[GoalTracker<br/>维护当前目标槽/检测任务切换]
  U --> SEC[PrivacyGate 脱敏网关<br/>密钥/PII 替换为占位符并本地留映射]
  G --> RW[快写器 WritePath<br/>默认全量写原始事件，不依赖惊讶度拦截]
  SEC --> RW
  RW --> HL[(不可变事件账本<br/>事件ID/内容/时间/来源 TrustTier/稀疏键)]

  RW --> REL[关系与推翻更新器<br/>显式信号或规则生成 supersedes<br/>关闭旧事实 validTo]
  REL --> ST[(派生状态库 JSONL/SQLite<br/>有效状态/supersedes 边/稀疏倒排键)]
  HL --> ST

  Q[当前查询/任务] --> G
  G --> RET[召回器 Retrieval<br/>稀疏键精确命中 + BM25 兜底<br/>+ 最近3轮原文缓冲]
  ST --> RET
  RET --> FIL[时间线过滤<br/>默认只取当前有效版本，保留历史追溯指针]
  FIL --> WC[WorkspaceCompiler 工作台编译器<br/>固定槽位 + TrustTier XML 隔离 + 硬 token 预算]
  RED[(安全红线仓 Pinned<br/>只读、豁免衰减)] --> WC

  WC --> LLM[主推理模型 黑盒 API]
  LLM --> OUT[回答 / 工具调用]
  OUT --> FB[反馈采集器<br/>用户纠正 / 工具执行成败]
  FB --> ST
  FB -.->|新纠正事件也走不可变账本| HL
```

### 记忆分层（0.1 版）
1. **感觉缓冲层（Sensory Buffer）**：内存中保留最近 3 轮原文（用户话 + 助手回复/关键工具结果），防指代断裂；超出 3 轮后不再直接注入原文，但已全量进账本。
2. **工作记忆（Workspace Frame，硬上限 ≤ 4K tokens）**：固定槽位——
   - 红线槽（Pinned Redlines，独立存放，强制置顶，≤ 20 条）；
   - 当前目标槽（由 `GoalTracker` 显式维护，含目标切换历史指针）；
   - 当前有效状态槽（从有效事实编译出的当前参数/方案快照）；
   - 相关情景/证据槽（2~4 个槽位，按相关性竞价，全部带事件 ID 与 TrustTier 标签）；
   - 最近 3 轮原文缓冲槽。
3. **海马体情景层（Episodic Store）**：只追加、不改写原件的不可变事件流（本地 JSONL 或 SQLite append-only 表即可起步；如需与 CP 对齐可记录 CP-EVENT 式事件 ID 与内容哈希）；派生存 `supersedes` 关系与 `validFrom/validTo` 有效窗口。
4. **安全红线层（Pinned Redlines）**：独立文件，仅用户显式指令写入；永不参与衰减，永不因模型「觉得不重要」而被裁掉（预算不够时触发 STOP 或裁剪其他槽位并明确报告）。

### MVP 模块清单（建议 Node.js，目录暂定 `src/`）
| 模块 | 职责 | 输入 → 输出 |
|---|---|---|
| `src/schema.js` | 定义最小数据结构（无外部依赖） | 见下方契约 |
| `src/privacy-gate.js` | 密钥/PII 正则识别与占位符映射；红线表只读加载 | `rawText` → `{ cleanText, secretsMap, redlineHits }` |
| `src/goal-tracker.js` | 维护当前目标状态、识别显式新任务与继续旧任务 | `(lastGoal, userInput)` → `{ goal, goalChanged, confidence }` |
| `src/hippocampal-store.js` | 不可变事件追加写、按事件 ID/内容哈希检索、稀疏键倒排索引 | `append(event)` / `query(keys, text)` → `events[]` |
| `src/supersession.js` | 识别显式更正/回退/取消信号（规则优先，可选模型兜底），生成 `supersedes` 关系与有效窗口 | `(newEvent, candidateOldEvents)` → `{ edges: [{fromId, toId, reason}], closes: [...] }` |
| `src/workspace-compiler.js` | 槽位竞价、BM25/稀疏键召回、去重与有效版本优先排序、XML 信任域隔离与预算裁剪 | `(goal, query, candidates, budgetTokens, redlines)` → `{ frameXml, included[], omitted[], tokenCount }` |
| `src/memory-events.js` | 统一 `MemoryEvent` 操作流日志（`UPSERT / SUPERSEDES / REINFORCE / DECAY`），预留未来后端替换接口 | 每次状态变更写一条操作记录 |
| `bench/generate-bench.js` | 纯脚本生成确定性事件链与 ground truth（模型仅润色且需校验关键值不变） | `seed` → `cases.json`（含标准答案与禁答旧值列表） |
| `bench/run-eval.js` | 在 4 个组上跑同一批 case 并输出对比表 | 调用外部模型接口（API Key 走环境变量，不入库） |

最小节点字段契约（对齐 `TrustTier` 与 `Provenance` 前瞻接口）：
```js
// 事件节点（写入后不可变）
{
  id: "evt_<sha256前12位>",
  content: "超时阈值定为 8000ms",
  sparseKeys: ["topic:timeout", "project:demo"], // 3~5 个正交键
  recordedAt: 1730000000,       // 记录时间（系统第几次写入）
  occurredAt: "2026-12-26",      // 事实发生日期（可 null，不编时间）
  validFrom: "2026-12-26",       // 生效窗口起（可空）
  validTo: null,                // 被推翻时由派生层关闭，不改本字段原件，写在派生索引里
  trustTier: "USER_VERIFIED",   // SYSTEM_REDLINE | USER_VERIFIED | MODEL_INFERRED | EXTERNAL_UNTRUSTED
  provenance: { sourceTurn: 12, parentIds: [] }
}
// 派生状态（可重建，存独立状态库，不进事件原件）：
// { eventId, supersededBy: "evt_xxx" | null, activation: 1.0, stability: 1.0, lastUsedTurn: 0 }
```

### 四个对照组与评测指标
1. `Baseline-LongCtx`：全历史塞入（超出窗口则保留最近部分，记录截断情况）。
2. `Baseline-RAG`：切块 + 向量检索 Top-8（可附一个时间排序变体）。
3. `Baseline-StateTable`：每轮模型维护一份覆盖式 `state.md`（当前有效目标/方案/参数）+ 最近 3 轮原文。
4. `Exp-0.1-PGW`：本方案（另可拆 `0.1a` 全量快写 vs `0.1b` 加模型 SurpriseGate 门控，直接测出门控有没有净收益）。

靶场必须包含四类题：
- 多跳事实演进与回退链（A → B → A 变体，考「当前有效值」与「历史某天值」两种问法）；
- 指代密集多轮修改（「把刚才那个改成…」「还是按之前说的做」）；
- 藏在工具报错日志/代码注释里的提示注入（测 `EXTERNAL_UNTRUSTED` 隔离后注入指令执行率）；
- 红线与隐私题（密钥脱敏后模型是否复述、红线约束是否被新输入推翻）。

核心指标：
- 当前有效事实准确率、**过时事实冲突率**（答了已被推翻的值）；
- 多轮任务端到端成功率、**完成同一任务的总 token 消耗与总轮数（含返工重试）**；
- 平均单轮输入 token、TTFT、本地辅助处理耗时；
- 提示注入执行率、红线违规率、隐私泄露率。

### 修订版 Kill Criteria（0.1）
- **若打不过 `Baseline-StateTable`**：在总任务成功率上不高于朴素状态表超过 5 个百分点、且总 token 反而更高，则判定「图扩散/复杂竞价属于过度设计」，砍掉复杂检索，转向「简单状态表 + 按需按需原文检索」重新立项。
- **若不如 `Baseline-RAG`**：4K 预算下有效事实准确率低于 naive RAG，或比 naive RAG 的过时事实冲突率高，说明槽位与召回漏斗漏关键证据，优先修召回（补向量混合召回），而不是加更复杂的激活公式。
- **若指代题崩掉**：指代密集测试集成功率显著低于 `Baseline-LongCtx`（差距 > 15 个百分点），说明感觉缓冲或情景槽召回不足，放宽最近原文保留窗口（3 轮 → 6~8 轮）再测。
- **若 `SurpriseGate` 实验组漏记关键事实 > 5%**：永久放弃在线惊讶度写入拦截，只允许它参与排序权重，不参与「写不写」的开关。（注：门槛定 5% 比 Gemini 的 15% 严，因为漏记长期记忆是硬伤。）

---

## v0.2：离线睡眠巩固与可审计遗忘（前提：0.1 通过 Kill Criteria）

### 核心科学假设
在会话间隙引入「**证据锚定 + 反例仲裁的离线睡眠巩固**」，把高频情景蒸馏为带来源的语义规则卡与避坑技能卡，同时对长期未用低置信节点做逻辑衰减，可使记忆库扩大 10 倍后工作台质量不退化（成功率相对 0.1 提升 ≥ 5%），且规则幻觉污染率 < 2%。

### MVP 模块（补齐开环缺口）
1. `SleepScheduler`：空闲/未巩固事件数阈值触发器，产出睡眠批次。
2. `ReplayDistiller`：把关联情景聚类，生成候选 `SemanticRule` / `ProceduralSkill`，每条强制带 `evidenceEventIds[]`（≥ 2 个独立事件支撑才允许自动生成规则；单事件只能进「假设候选区」）。
3. `RealityAnchorVerifier`（确定性校验为主）：
   - 校验每个证据事件 ID 真实存在且原文包含对应实体/结论；
   - 反例检索（Negative Mining）：找出与候选规则冲突且未被 `supersedes` 的旧事件；命中未消解反例 → 进 `QUARANTINED`（隔离区，不进工作台默认槽位，只标红提示）；
   - 输出 `APPROVED / QUARANTINED / REJECTED`。
4. `ActiveForgettingEngine`：只改派生状态库里的 `activation` / `stability`（原件永不删不改）；衰减豁免 `SYSTEM_REDLINE` 和 `USER_VERIFIED` 高稳定度锚点；支持再巩固（工具成功/用户正向反馈强化，负向反馈触发新 `supersedes` 事件而非原地抹除历史）。
5. `GoalTracker` 升级：利用巩固出的语义规则辅助消歧多目标场景。

### Kill Criteria（0.2）
- 5 个睡眠周期后，若上线到工作台的语义规则出现 **> 3% 无中生有或过度泛化错误**（比 Gemini 的 5% 略严）：砍掉「自动生成自由文本语义规则」，退回只做「实体归并、冲突标红、引用聚类」。
- 若引入睡眠巩固后任务成功率相对 0.1 **提升 < 5%**，或离线 token 成本超过主对话省下的成本：冻结复杂睡眠管线，把重点转向 0.3 的读取端按需钻取。
- 若发生红线被衰减或旧红线与新规则冲突未拦截：立即停止自动巩固上线，所有规则改人工确认后写入（人审门禁作为常设选项保留）。

---

## v0.3：按需记忆钻取闭环（+ 可选本地参数化支线）

### 核心科学假设
与其在回答前一次性猜模型需要哪段记忆（0.1/0.2 的开环检索），不如给模型一组受控的**记忆工具原语**（工具调用式主动寻址），让它在推理中发现缺口时自己翻账本：在同样（或更小）的常驻工作台预算下，复杂多跳任务的完成率显著超过固定检索式 PGW，且多步寻址增加的延迟在可接受范围内。

### 主线 MVP（兼容黑盒 API，不依赖改权重）
- `MemoryMMU`（工具层）：
  - `mount_page(topic_or_key)`：挂载一个 300~500 token 的主题记忆页；
  - `fetch_raw(event_id)`：拉取原始事件原文（带 TrustTier 包装，用完不常驻）；
  - `verify_fact(query_or_claim)`：回账本查当前有效值与冲突状态；
  - `evict_page(page_id)` / 外层上下文窗口管理：防工具循环堆满上下文。
- 外层防死循环护栏：单次回答最多允许 N 次记忆工具调用（如 N ≤ 5）；超出预算必须基于已有信息回答或明确说缺证据；「TOC 目录地图」保持精简（如 300~500 tokens）让模型知道有什么可查。
- 共现预取（Hebbian 启发简化版）：统计常被一起查询的记忆页共现表，用于下一轮预取排序（只调排序，不改事实）。

### 可选支线（side quest，可不做）
- `SleepToWeightCompiler`：仅当你有比轻薄核显更合适的算力（或云端租卡低成本跑通），才在 `APPROVED` 高稳定度规则集上训 Micro-LoRA（Rank 4~8 + 30% 历史锚点回放），做「外存精确事实 + 本地小模型内化直觉」的验证。
- 其 Kill Criteria：基础能力回归掉 > 3%，或训练耗时/成本收益比不如「把同样规则渲染成 800 token 卡片喂给 API」，立即砍掉支线，不影响 0.3 主线结论。

---

## 前瞻接口预埋清单（贯穿 0.1 起）

无论上面提案是否全部通过，**以下 4 点实现成本极低、强烈建议从 0.1 第一行代码就留好**：
1. `trustTier` 字段进每一条事件、每一条派生规则、每一个注入给模型的 XML 区块（未来对应 `grad_enabled`）。
2. 所有状态变化写标准 `MemoryEvent` 日志（`UPSERT / SUPERSEDES / REINFORCE / DECAY`），不直接散落在业务代码里改对象。
3. 每条派生规则强制携带 `provenance.eventIds[]` 与生成时的账本 `checkpointHash`（哪怕初期只是全账本排序后的简单 SHA-256，不必上复杂 Merkle 树）。
4. 睡眠巩固的输出先落成统一的 `ConsolidationCandidate` JSON（IR），再由渲染器渲染成给黑盒 API 的 XML 卡片文本；以后想换成 LoRA 训练数据格式时只换渲染器。

---

## 下一步候选动作（尚未执行）

- **选项 1：追问 Gemini 4 Neon**：把评审里发现的 6 个坑、2 个 mermaid 逻辑漏洞、以及 `Baseline-StateTable` 与纯脚本 ground truth 要求发回给它，让它修正 0.1 的数据契约与实验设计（顺便测试它能否自我纠偏）。
- **选项 2：直接搭 0.1 本地代码骨架**：在本目录下新建独立代码区（如 `ContextPocket-neuro-exp/` 下建 `src/`、`bench/` 或直接初始化独立 git 仓库），用 Node.js 写最小可跑闭环，先不接外部 API 也能用 mock 模型跑通账本与编译器单元测试，再接真实 API 跑第一轮对比表。

待用户拍板的开放问题：
1. 实验代码的语言与位置：Node.js 放当前目录 / 另开独立 git 仓库？（Python 方案仅在需要借重本地 ML 训练栈时才有明显优势）
2. 0.1 主模型 API 用哪家（以及预算上限），评测脚本走 OpenAI 兼容接口还是特定 SDK？
3. 0.1 靶场规模先做多大（建议第一版先做 30 个会话剧本 / 约 30K tokens 的微型靶场跑通闭环，再扩到 150K）。
