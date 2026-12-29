# 终审拍板建议复核合并稿（含测试执行延后决定）

- 日期：2026-12-26
- 状态：**已拍板合并基线（2026-12-26）**。`Q1`～`Q4` 已于 2026-12-26 按第 4 节推荐答案全部拍板，`RFC-01`～`RFC-13` 修订文本与 `CON-14`～`CON-18` 正式转为已拍板实现基线；按 `Q4` 分步原则，M0.1.1～M0.1.2 先行开工。下文残留的「待拍板」「提案」字样仅保留作评审合并时点历史记录，状态以本行与 `PLAN.md` 第 2.2、12.2 节为准。
- 输入材料：
  - 外部终审提示词：`references/2026-12-26-prompt-to-gemini4neon-decision-review.md`。
  - 外部终审回复原文：`references/2026-12-26-decision-review-reply-1.md`（193 行；下文行号 `Lxx` 均指该文件）。

## 1. 本轮已确认的决定与文档勘误（非待拍板项）

- **新增已拍板决定 `D-09`（测试执行与 API 配置延后）**：真实模型评测/测试执行推迟到测试阶段再进行，届时由人选用 Codex、反重力（Antigravity）等工具或渠道测试；主模型 API 的 `baseURL`、`model`、`apiKeyEnv` 及真实 API 冒烟/全量验收运行计划当前**不锁定、不填写、不执行**。0.1 编码阶段的自检仅指代码自带的 `node:test` 单元测试与基于虚拟时钟 + 确定性 mock client 的本地管线测试（零 API Key、零外部网络调用），且 mock 自检结果不得作为「记忆机制优于基线」的效力证明。
- **修正 `D-02` 过时文字**：`PLAN.md` 原 `D-02` 写「当前阶段不推远端、仅在本地独立 Git 仓提交」，与此前已确认的 GitHub Private 私有远端推送事实不一致。现统一修正为：`纯实验线：不打 tag、不发 GitHub Release、不发 npm；远端仅限 GitHub Private 仓库 main 分支（推送私有 main 前确认，严禁转 Public）`。规则本身不变，仅消除文档矛盾。

### 关于「到时候用 Codex / 反重力测试」的架构边界提醒（测试阶段前须定清）

Codex、反重力（Antigravity）等属于完整编码 Agent 宿主或 Agent 环境，届时有两种完全不同的用法，必须在测试方案里二选一或明确组合：

1. **当「测试编排者与执行器」（推荐，零架构冲突）**：由它们运行 `harness/` CLI、`node --test`、驱动剧本生成与基线脚本、分析失败案例。这完全兼容现有 `MemoryRuntime` 架构——被测的上下文帧仍由我们的 `compiler.js` 严格按预算 `B` 生成，主模型推理通过可控 client 调用，token 输入可精确计量与回放。
2. **当「黑盒被测模型」直接跑对话任务**：它们自带系统提示词、工具上下文管理与自动压缩机制。若直接让它们自由对话，喂给模型的实际输入并不受 `B = 4096` 约束，`Baseline-1b` / `Baseline-2b` 也无法保证同权输入与精确 token 计量。若未来确要把它们当黑盒被测体，必须走反向代理或上下文拦截钩子替换输入帧，并先**按当期日期联网核实其官方接口、Hook 与额度规则**（工具/SDK 能力属时效信息，不凭当前记忆预写契约）。

## 2. 对外部终审回复的复核补丁（R-01～R-06）

Gemini 本次终审回复整体质量较高，其以下核心判断予以采纳：0.1 主干只实装 S2/S3/S4 三插槽骨架（S1/S5/S6 仅留空钩子签名），所有具体插件（`LineageGuard`、`ContextCueAnchor`）与 RFC-13 小模型一律推迟到 0.1 主干基线验收后接入；`Baseline-UltraLong-Native` 在 0.1 只留接口不实跑；统一重放以「固定账本 + 确定性算子重跑」为核心；把 `T-4` 改挂 S4 淘汰风险建议（适配 0.1 无 S6 睡眠调度器的现实）；`M3-fixed` 降 0.2 防空桶；`M2` DDM 从正式候选移除。

但其原文仍有 6 处代码/逻辑漏洞或自相矛盾处，直接照抄会留下重放哈希不等或空测隐患，合并时已全部打上补丁：

### R-01 参数快照生效锚点 off-by-one（阻塞级重放 bug）

- **原文位置**：3.2 节步骤 6（L53）：`将索引中所有 anchorEventSeq <= e.seq ... 的载荷按序生效`。
- **问题**：若快照是在账本已处理完第 50 条事件（`anchorEventSeq = 50`）之后才被 Arbiter 接受的，在线运行时第 50 条事件用的是**旧快照**，新快照从第 51 条事件才生效；而 `anchorEventSeq <= e.seq` 会在重放遍历到 `seq = 50` 时（执行第 50 条事件的算子之前）就提前装上新快照，导致重放第 50 步用了新参数、与在线结果不一致。
- **精确修正**：定义快照记录的锚点字段为 `appliedAfterLedgerSeq`（提案被 Arbiter 接受时刻，账本**已处理完毕**的最后一条事件 `seq`；尚未处理任何事件时取 `0`）。在遍历 `e.seq` 的事件循环开始前（或等价地，对 `e.seq > appliedAfterLedgerSeq` 的事件生效），应用所有满足 `appliedAfterLedgerSeq < e.seq` 且尚未应用的记录；同一目标模块有多条满足条件的快照时按 `(appliedAfterLedgerSeq, journalSeq)` 升序应用、后到者覆盖先到者。`EXTERNAL_NONDET` 载荷同理按此锚点生效，保证非确定性文本在真实运行被接受之后才进入派生状态。

### R-02 `rebuildDerived` 步骤残留 S5，与三插槽冻结矛盾

- **原文位置**：3.1 节（L35）与 3.2 节步骤 7（L59）写「S2/受控 S5 派生」，而 4.1 节（L95）与 RFC-11 修订文本（L24）规定 0.1 只实装 S2/S3/S4，S5 仅留空钩子。
- **精确修正**：0.1 版 `rebuildDerived` 第 7 步只执行「主干持久派生算子 + 启用模块的 `S2_post_ingest_derive` 确定性算子」。未来版本若开放 S5/S6 产生持久派生状态，须在同一规范下按这些算子**在线真实的触发事件类型与账本序位置**执行重算（例如 S6 只在账本中存在确定性 `sleep_tick` 事件时触发，绝不由后台墙钟触发）；S3/S4 查询期瞬时计算任何版本都不在 `rebuildDerived` 内调用。

### R-03 规范化哈希序列化会静默吞掉 NaN / Infinity

- **原文位置**：3.2 节步骤 8（L62）只写「浮点 `-0` 归零与 IEEE-754 固定字符串化序列化」。
- **问题**：JS 原生 `JSON.stringify` 遇到 `NaN` 或 `Infinity` 会静默输出 `null`。一旦某次计算出现数值溢出，可能把「一组全坏成 NaN 的状态」和「另一组全坏成 NaN 的状态」序列化成相同的 `null` 而误判哈希相等。
- **精确修正**：规范化序列化前递归遍历所有浮点字段，遇到非有限值（`NaN` / `Infinity` / `-Infinity`）直接抛出 `NonFiniteStateError`（验收测试同时判失败），绝不序列化为 `null`；`-0` 统一归一为 `0`；普通对象键按 UTF-8 字典序排序；整数与浮点统一使用 JS 最短往返数值字符串表示（`Number.prototype.toString()` 等价输出）；`Map`/`Set` 先转为排序后的数组结构再序列化。

### R-04 CON-18 防空测门禁补「下游有效消费」与 `T-1` 定位修正

- **原文位置**：3.3 节 CON-18 修订（L81）只要求「开启 vs 关闭输出存在非零差异」；4.2 节 `T-1`（L114）消费通道仅写「输出内生 `predictionError` 派生特征」，Kill 条件写「召回/排序未超恒等基线或 MSE 改善 `< 5%`」。
- **问题**：往派生层写一个没有任何主干或评测探针读取的字段，「输出差异」必然非零，但任务指标完全不变（死字段空测）。此外 `T-1` 用「或」字连接两个淘汰条件，逻辑关系含糊（到底是两者都满足才留，还是任一不满足即砍？）。
- **精确修正**：
  - CON-18 补充：防空测断言除检查提案字段变化外，还必须检查**已声明的下游消费出口**（主干某个具体排序键/槽位优先级/保留分数参数，或该赛道明确声明的信号质量评测指标）对模型输出确实敏感；禁止以「私有派生表多了一个无人读取的字段」充当非空测证明。
  - `T-1` 在 0.1.x 采用**信号质量赛道**定位（先证明内生残差信号本身有效，不强行在 0.1.x 就改动重排权重）：主指标为 `predictionError` 对未来 `H` 步内发生「显式 `SUPERSEDES` 级联 / `FailureEpisode` 首发 / 剧本声明的地基突变」事件的异常检测 `AUC` 与 `Precision@K`（`H` 在 `paramVersion` 中固定，默认 `H = 8` 个事件），对照 `A = I, b = 0` 恒等预测基线与简单事件类型计数熵基线。Kill 条件明确为：**在评测池上相对恒等基线的 `AUC` 绝对提升 `< 0.03` 或 MSE 改善 `< 5%` 即淘汰**。若信号质量达标，后续接入下游（如倒溯激活权重或再巩固阈值）时再单独做任务指标 A/B。

### R-05 `T-5` 真值标签的适用范围与 `T-4` 窗口参数固定

- **`T-5` 的 `goldEvidenceIds(q)` 标签（L116）**：仅用于训练 seed 池离线监督标签在规则上成立（答案不进模型输入特征就不构成在线 oracle 泄题），但必须写明两条边界：
  1. 输入特征提取器严禁直接或间接读取 `goldEvidenceIds` 或剧本答案生成器的内部标记；置换测试（打乱 ID 与表面文本）照常适用。
  2. 用剧本真值集训练得到的 `T-5` 只验证「在合成靶场的可学习结构规律内，参数化重排能否优于固定 IDF 公式」，其结论**不得外推为真实代码仓库任务有效**；真实任务有效性只能由后续外部强锚点标签或真实评测臂检验。
  - Kill 指标中的「跨池泛化掉点 `> 3%`」精确化为「盲测池相对评测池的 `MRR` 相对下降幅度 `> 10%`（或 `Recall@K` 绝对下降 `> 3` 个百分点）」，避免「3%」歧义。
- **`T-4` 的未来窗口 `W`（L115）**：「未来窗口 `W` 步」必须给出固定默认值 `W = 32` 个账本事件步（写入 `paramVersion` 元数据，同一快照训练与标签生成保持一致，重放不改 W）；特征计算时刻取候选进入当前工作台淘汰候选集时的只读状态，严禁使用 `e.seq` 之后的漂移计数。主对照启发式同步固定为「`source_drift_count` 降序优先 + 逻辑年龄次之的固定规则」，与模型公平竞争。

### R-06 Gemini 内部开工范围表述不一致

- **原文位置**：新版 Q5（L135）写批复后「立即开工 M0.1.1～M0.1.4」，而一键批复模板第 4 条（L192）写「立即开工 M0.1.1～M0.1.2」。
- **精确修正**：合并进新 `Q4` 并采用**分步交付不超前**默认（匹配既定开发协作习惯）：确认 `Q1`～`Q3` 后先实现并交付 **M0.1.1～M0.1.2**（含统一 `rebuildDerived` 与单测），跑通 `node --test` 并汇报后再推进 M0.1.3～M0.1.4；全程只做 mock/确定性本地自检（遵 `D-09`），不触碰真实 API 测试。

### R-07 `T-5` 参数量算术勘误与 12 维特征清单固定

- **来源问题**：`docs/07-tiny-biomimetic-models.md` 原 T-5 写「12 个归一化特征 + 12 个权重 + 1 截距 = 25 个参数」——逻辑回归是线性组合 `w[0]*x[0] + ... + w[11]*x[11] + b`，12 个特征只对应 12 个权重而非 24 个独立数，真实参数量是 **12 + 1 = 13**（外部 Gemini 及 `docs/08` 评审沿用了 25 这个误加值，还据此写了「24 维权重 + 1 截距」）。
- **精确修正**：默认 `T-5` 统一采用 **12 维固定特征 + 12 权重 + 1 截距 = `paramCount = 13`（`frozenStatCount = 0`）**，并同步更正 `docs/07` 与 `PLAN.md` 中的旧数字。12 维输入特征固定为（全部归一化到 `[-1,1]` 或 `[0,1]`，严禁含裸 ID 与真值标记）：
  1. `baseScore`（归一化 BM25 分）；2. `sparseKeyOverlap`（查询与候选稀疏键重合比例）；3. `idfFingerprintSim`（IDF 加权状态指纹相似度）；4. `logAgeNorm`（`log1p(dtMs)/86400000` 截断到 `[0,1]` 的逻辑年龄）；5. `trustTierOrdinal`（`TrustTier` 离散序号线性映射到 `[0,1]`，仅作特征不提权）；6. `needsRevalFlag`（`NEEDS_REVAL` 0/1）；7. `entityDistNorm`（查询实体与候选实体的最小图跳距除以 `max(1, maxDepth)` 截断 `[0,1]`，无路径取 1）；8. `isFailureEpisode`（0/1）；9. `sourceDriftNorm`（`min(source_drift_count, 10)/10`）；10. `sameBranchFlag`（同 `branch_id` 0/1）；11. `dirtyNeighborFlag`（其 1 跳关联节点存在脏标记 0/1）；12. `hasStrongAnchor`（含 `USER_VERIFIED` 或 `test_runner` 结构化锚点 0/1）。

## 3. 合并后的终审基线全文（已于 2026-12-26 拍板）

### 3.1 统一版 `rebuildDerived({ excludeDerivedBy })` 标准步骤（已含 R-01～R-03 修正）

```text
输入：固定审计账本 L（JSONL 事件流）、Proposal Journal J（JSONL 流水）、excludeDerivedBy 模块前缀集合、当前候选模块注册表 registry。
1. 只读打开 L 与 J，逐条校验 L 的 seq 连续性与前缀哈希链完整性；损坏立即抛 LedgerIntegrityError 中止。
2. 清空派生存储 derived-store，全部恢复确定性初始状态（稀疏倒排/BM25 统计、supersession 边图、dirty-bit 集合、
   FailureEpisode 派生集、元记忆计数、goal-tracker 状态，以及启用模块各自的在线滤波状态初值）。
3. 从候选注册表中剔除包名命中 excludeDerivedBy 的模块；对剩余模块合并 featureDeps 与 trainedAgainstSnapshotDeps
   做拓扑排序（出现环立即抛 DependencyCycleError）；若某模块依赖的上游特征所属模块已被剔除，绑定契约声明的中性默认值。
4. 扫描 J，丢弃 derivedBy 命中 excludeDerivedBy 的记录；只接受两类载荷类型：
   PARAM_SNAPSHOT 与 EXTERNAL_NONDET（其余任何历史确定性派生缓存记录一律忽略）；
   校验每条记录均带合法 appliedAfterLedgerSeq（提案被接受时账本已处理完毕的最后 seq，未处理事件则为 0）与 journalSeq。
5. 按账本物理序 seq = 1..N 逐条取出事件 e（所有模块内部状态按 branch_id / perspective_id 隔离读写）：
   a. 先应用所有满足 appliedAfterLedgerSeq < e.seq 且尚未应用的 J 记录（同模块按 journalSeq 升序，后到覆盖先到）：
      - PARAM_SNAPSHOT：替换对应模块只读参数/冻结统计引用（严禁触发任何在线训练或计数累加）；
      - EXTERNAL_NONDET：经 ProposalArbiter 白名单与权限红线校验后写入对应派生槽位。
   b. 执行 0.1 主干确定性派生算子：更新倒排/BM25、supersession 边、dirty-bit 传播、goal-tracker；
      仅当 e 携带可信结构化反馈（退出码 / test_runner 结构化结论 / 用户显式确认）时更新 FailureEpisode。
   c. 按步骤 3 的拓扑顺序，执行保留模块的 S2_post_ingest_derive 确定性前向算子，输出提案经最小 ProposalArbiter
      校验后写入 derived-store（0.1 版不在此处调度 S5/S6 算子）。
   d. 严禁在本循环内调用 S3 重排、S4 工作台编译、任何外部 LLM / 网络 I/O、Date.now() 或 Math.random()。
6. 遍历结束后对 derived-store 做规范化序列化（先校验全部浮点 Number.isFinite，非有限值抛 NonFiniteStateError；
   -0 归一为 0；对象键按 UTF-8 字典序排序；Map/Set 转排序数组），计算 H_full = SHA-256(canonicalBytes)。
```

**`H_full(硬卸载 X)` 与 `H_full(从未安装 X)` 逐字节相等的前提**：
1. 对比双方使用**同一份逐字节相同的固定审计账本 L**（禁止拿两次不同交互产生的不同账本互比）。
2. 所有主干与模块派生算子均为纯确定性函数（无墙钟、无随机数、无未排序的集合遍历依赖）。
3. X 从未回写账本原件 L；X 产生的 `PARAM_SNAPSHOT` 与 `EXTERNAL_NONDET` 记录都准确标注 `derivedBy = X` 及正确的 `appliedAfterLedgerSeq`。
4. 其他模块在 X 缺席时严格使用契约中性默认值，且不把自己在 X 影响下算出的确定性结果缓存进 Journal。

```mermaid
flowchart LR
    L[("固定审计账本 L<br/>只读 + 前缀哈希校验")] --> Loop["按 seq 逐事件遍历"]
    J[("Proposal Journal J<br/>仅 PARAM_SNAPSHOT 与 EXTERNAL_NONDET")] --> Filt["剔除 excludeDerivedBy 记录<br/>索引 appliedAfterLedgerSeq 与 journalSeq"]
    Filt --> Loop
    Loop --> S1["应用满足 appliedAfterLedgerSeq < seq 的到期快照/外部载荷"]
    S1 --> S2["主干持久派生算子<br/>索引 / SUPERSEDES / dirty-bit / FailureEpisode"]
    S2 --> S3["保留模块 S2 确定性算子<br/>按 featureDeps 拓扑序前向"]
    S3 --> Loop
    Loop -->|"遍历完所有 seq"| Hash["有限浮点校验 + 规范化 JSON<br/>输出派生状态 SHA-256"]
    Q["查询期瞬时 S3 重排 / S4 装帧"] -.->|"不入 Journal，不在重放循环执行"| Loop
```

### 3.2 `RFC-01`～`RFC-13` 终审合并文本（2026-12-26 已拍板，同步写入 `PLAN.md` 2.2）

未列修改的提案保持原文：`RFC-01`、`RFC-02`、`RFC-03`、`RFC-05`、`RFC-07`、`RFC-08`、`RFC-12` 原文通过。修订项如下：

- **RFC-04**：混合召回：0.1 必选底座为「稀疏作用域键（至少含 `branch_id`、`perspective_id` 及实体/命名空间键）等值硬过滤 + 自建 BM25」；0.1 仅预留只读异步 `VectorRetrieverProvider` 接口（默认 `null` 空实现），不引入本地 embedding 运行时；`Baseline-2b` 必须复用与被测系统完全一致的作用域硬过滤谓词以保证公平对比。
- **RFC-06**：`cognitive_mode` / `encoding_gain` / `BudgetProfile` 进 0.1 协议；工作台采用高水位滚动压缩 + `PinnedVariables` 钉住区 + 固定保留最近 2～3 轮原始对话缓冲（纳入硬保底预算，不得被滚动压缩或插件槽位挤出，上限由 Q2 规定）；`effort-router.js` 在 0.1 仅支持 `oracle`（剧本标签透传）与 `auto`（显式确定性规则粗分）两种模式并分账报告评测指标。
- **RFC-09**：0.1 靶场优先三大主剧本（S1 地基抽离级联修订、S2 AB-AC 显式语境切换、S3 延迟引爆倒溯捞回）与注入/指代交叉测试集；全链路注入虚拟时钟 `clock.nowMs()`，禁止业务模块直接调用 `Date.now()`；基线组固定包含 Baseline-1a/1b/2a/2b/StateTable；`Baseline-UltraLong-Native`（原生超长上下文直塞）与冷/暖缓存双工况在 0.1 仅预留 runner 接口、报告字段与 mock 适配桩，不纳入 0.1 强制实跑门禁（真实 API 实跑整体按 D-09 延后到测试阶段决定）。
- **RFC-10**：0.1 仅定义 `MemoryConsumerAdapter` 接口规范（`render(workspaceFrame, options)`）及默认 `TextLlmAdapter` 实现，并在 `schema/` 目录落盘 `transition-event/v1` JSON Schema 草案与 `rollout_branch` 命名约定；VLM 图文卡片适配器、世界模型状态/转移约束适配器及想象 rollout 隔离运行逻辑全部延后至 0.2/0.3，不在 0.1 编写非文本渲染或模拟代码。
- **RFC-11**：可插拔模块契约：保留 6 插槽命名规范，但 0.1 主干仅实装 `S2_post_ingest_derive`、`S3_recall_rerank`、`S4_workspace_slot` 三插槽调度与最小 `ProposalArbiter`，`S1_pre_ingest`/`S5_post_action_feedback`/`S6_sleep_batch` 仅留空钩子签名（不写调度队列）；插件标签只写派生层不写账本原件；Proposal Journal（`proposal-journal.jsonl`）只持久化 `PARAM_SNAPSHOT` 与 `EXTERNAL_NONDET` 两类载荷（0.1 纯主干运行时允许为空文件），硬卸载一致性通过「在同一固定审计账本上按 `excludeDerivedBy` 过滤 Journal 后，全量重跑保留的主干与模块确定性派生算子」保证；幂等键仅含模块版本、插槽、触发事件 ID 与目标键，不含时钟读数；时间尺度统一 `clock.nowMs()`；重排前 `baseScore` 归一化至 `[0,1]`；插件禁用 `SYSTEM_REDLINE` 标签与持久 `activation` 乘子；grounded 锚点只认 `USER_VERIFIED` 确定性判定与 `tool_exit_code`/`test_runner` 结构化结论，排除 `tool_stdout` 自由文本；S3 区分池内 `rerank_score_delta`（净 delta 汇总截断 `[-0.25, +0.25]`，`USER_VERIFIED` 与红线禁净负 delta）与池外 `propose_candidate_injection`（`{ eventId, priorScore01, reason }`，`priorScore01 ∈ [0,1]`，须过白名单与 `SUPERSEDES` 过滤）。`LineageGuard` 与 `ContextCueAnchor` 不进 0.1 主干，延至 0.1 主干基线验收通过后以 0.1.x 独立 A/B 接入。
- **RFC-13**：微型参数化功能模型层（非 LLM）：可训练参数 `paramCount` 与冻结统计量 `frozenStatCount` 分别报告、合并受 `<= 100,000` 上限约束（遵守 CON-15）；纯 JS `Float64Array` 推理（同步在线插槽单次 `<= 2ms`，零外部运行时），沿用 `ZERO_LLM`；在线严格只读参数，离线参数快照以 `PARAM_SNAPSHOT` 写入 Proposal Journal，重放时绝不重新训练，仅在 `appliedAfterLedgerSeq` 边界按序加载生效快照并随固定账本重跑确定性前向算子；训练 seed 池（如 `[10000,19999]`）、评测 seed 池（如 `[50000,59999]`）与独立盲测池严格隔离；特征禁含裸 `eventId`、剧本专属字符串及剧本真值答案标记；主对照组为同模块启发式硬编码版，打不过即淘汰；每个非平凡预测附 Top-3 特征贡献解释。所有 RFC-13 模型均不进 0.1 主干，仅在 0.1 主干基线验收通过后按 0.1.x 独立赛道接入。

### 3.3 补充契约 `CON-14`～`CON-18` 最终文本（2026-12-26 已拍板）

- **CON-14**：硬卸载与重放一致性测试必须在「同一份逐字节固定的审计账本 L」上按第 3.1 节 `rebuildDerived` 规范重算派生状态并比对规范化 SHA-256（前置 `Number.isFinite` 校验，`-0` 归零，键名 UTF-8 字典序排序）。S3 瞬时 `rerank_score_delta` 与 S4 工作台编排均属查询期内存态计算，不写入 Proposal Journal 且不在重放循环内触发。Proposal Journal 仅持久化 `PARAM_SNAPSHOT` 与 `EXTERNAL_NONDET` 两类载荷（均带 `appliedAfterLedgerSeq` 与 `journalSeq`）；重放时所有保留的确定性主干与模块算子按账本物理序从零初态重新前向执行，严禁复用跨模块确定性缓存。
- **CON-15**：分别报告 `paramCount`（可训练权重浮点数）与 `frozenStatCount`（快照内供推理读取的离线冻结统计浮点数），二者之和计入 `maxParamCount` 且 `<= 100,000`。
- **CON-16**：禁止把 S3 重排结果或 S4 工作台占用率/引用率作为 S1/S2 在线输入特征；跨模块只读派生特征须在模块清单声明 `featureDeps` 并与 `trainedAgainstSnapshotDeps` 合并做 DAG 无环校验；被依赖模块未启用或已被卸载时，特征取契约声明的中性默认值。
- **CON-17**：受控结构词表默认采用确定性指示向量、显式标签 Jaccard 重合度或固定低维投影，默认不分配可学习标签嵌入表。模型特征向量禁止使用裸文件路径字符串哈希桶（精确文件路径仅作为作用域隔离键与稀疏倒排键，不进参数模型特征向量）；但允许零参数的相对结构关系特征（预定义模块拓扑层级与扩展名类别枚举、同文件精确命中布尔值、共享目录前缀比例、目录树相对距离）。若确需引入可学习嵌入表，须单独通过与零参数编码的 A/B 对比并附防坍缩正则或冻结锚点证明。
- **CON-18**：每个微型模型须在契约头声明唯一主干消费通道（标准 Proposal 类型或主干显式策略接口，或明确声明为「信号质量验证赛道」并指定唯一外部可观测评测指标）及卸载恢复行为。正式 A/B 对比前须在独立于评测 seed 池的开发验证子集上断言「开启 vs 关闭在声明的消费出口或评测指标上产生非零差异」（禁止用评测池做防空测调参，禁止用无人读取的派生字段充当有效消费）。离线标签生成须登记 `offlineLabelBudget`（样本数上限、单样本最大 `test_runner` 调用次数、主模型调用次数默认 0、总墙钟预算上限），禁止将反事实消融笼统标注为 CPU 秒级。

### 3.4 0.1 最小扩展骨架与 0.1.x 小模型首发清单（2026-12-26 已拍板）

**0.1 主干最小扩展骨架**（M0.1.2～M0.1.4 内实现骨架，不实现任何具体插件或小模型权重）：
- 插槽：`S2` / `S3` / `S4` 实装最小调度；`S1` / `S5` / `S6` 只导出名预留函数签名或空常量，不建调度队列。
- 最小 `ProposalArbiter` 仅 4 项硬校验：① Schema/字段类型校验，拒绝 `SYSTEM_REDLINE` 与持久 `activation` 修改；② S3 净 delta 求和截断 `[-0.25, +0.25]` 并对 `USER_VERIFIED`/红线禁净负 delta；③ S3 池外补召强制过 `branch_id`/`perspective_id` 白名单与 `SUPERSEDES` 过滤；④ S4 提案只作用于非保底剩余预算，硬保护红线、`PinnedVariables`、近期 2～3 轮原文缓冲与元记忆区块。
- `proposal-journal.jsonl` 在 M0.1.1/M0.1.2 提供追加读写器与两类载荷 schema 校验，0.1 纯主干下文件允许为空（0 条记录）。

**0.1 主干基线验收通过后（0.1.x）的独立赛道清单**（每个模型只在独立 A/B 中开启，不与其它小模型捆绑）：

| 模型 | 参数量（paramCount + frozenStatCount） | 挂载点与消费出口 | 唯一监督标签公式（仅训练池 `[10000,19999]`） | 主对照启发式 | Kill 判据（评测池 `[50000,59999]` + 独立盲测池复核） |
|---|---|---|---|---|---|
| `T-1` 线性预测残差（信号质量赛道） | 272 + 0 | S2 计算 `predictionError`；赛道出口指标为对后续 `H = 8` 步内结构突变/失败事件的残差分数 | 自监督下一状态回归 `y_t = x_{t+1}`（固定确定性 16 维状态向量），最小二乘拟合 `A*x_t + b` | 恒等预测 `A = I, b = 0` 残差分数 + 事件类型计数熵基线 | 相对恒等基线 `AUC` 绝对提升 `< 0.03` 或预测 MSE 改善 `< 5%` 即淘汰 |
| `T-4` 生存危险率淘汰建议 | 7 + 0 | S4 高水位滚动压缩的 `eviction_risk_score` 建议（`superseded`/`Rejected` 淘汰优先级恒为最高，保底项豁免） | `y(e) = 1` 当且仅当 `e` 在未来 `W = 32` 个账本事件步内被显式 `SUPERSEDES` 推翻，否则 `0`（特征只用淘汰决策时刻已知的 `source_drift_count` 等） | 固定规则「`source_drift_count` 高优先折叠 + 逻辑年龄次之」 | 有效证据留存率不高于固定规则，或真值保底证据误折叠率高出固定规则 `> 0.5` 个百分点即淘汰 |
| `T-5` 小逻辑回归重排 | 13 + 0（12 权重 + 1 截距，R-07 勘误后） | S3 `rerank_score_delta`（截断内） | `y(q,e) = 1` 当且仅当 `e ∈ goldEvidenceIds(q)`（剧本生成器真值证据集，仅作离线标签）且未被有效 `SUPERSEDES` 推翻，否则 `0` | 纯 BM25 + 固定 IDF 公式启发式版 | 评测池 `Recall@K`/`MRR` 未超过固定 IDF 版，或盲测池 `MRR` 相对评测池掉点 `> 10%`（或 `Recall@K` 绝对掉点 `> 3` 个百分点）即淘汰；结论仅限合成靶场不外推 |
| `T-6` Platt 校准头（配件） | 2 + 0 | 元记忆区块置信度校准只读参考值（非硬门禁） | `y(q) = 1` 当且仅当该探针在训练轨迹中的强锚点评分达标，否则 `0` | 原始未校准 `slot_coverage` 分数 | 评测池 `ECE`（10 分箱）未低于原始分数即移除 |

**梯队其余调整（2026-12-26 已拍板）**：
- 移入 0.2（原 0.1.x 候选）：`M3-fixed`（修正收缩公式与参数账后，待 0.2 真实多轮工具反馈样本充足再测，避免 320 桶空稀疏）。
- 维持 0.2 梯队 B：`M7-lite`（34p 子模去重建议器）、`T-5-X`（显式交叉项逻辑回归）、`M4-fixed`（修半群后）、`T-3` ART + 定向转移补召头、`M1-fixed`（阶段 HMM）。`M5-fixed` 仅在 `T-5-X` 显著跑赢纯线性基线后才允许立项。
- 维持 0.3 梯队 C：`M6-lite`（仅当 `T-1` 先在 0.1.x 跑赢恒等基线时才允许立项，否则随 `T-1` 一并终止）。
- 移除正式候选：`M2` DDM 收手仲裁器（从项目候选库移除；若未来 0.3 多轮工具钻取实测出现模型过度检索问题，届时另起针对「钻取预算建议」的新模型卡，不沿用 M2 卡片）。

## 4. 去重后的拍板清单（新 `Q1`～`Q4`，已于 2026-12-26 拍板）与延期项

旧 `Q1`～`Q6` 全部废止替换。原真实 API 配置、真实 API 冒烟子集与原生超长窗口真实 API 实跑问题**整体移出拍板清单**，归入 `D-09` 测试阶段延期事项（届时再定，不在现在填空）。剩余只需拍板以下 4 项：

| 新编号 | 与旧编号对应 | 拍板问题 | 推荐答案 |
|---|---|---|---|
| **Q1** | 替换旧 Q1，吸收旧 Q2 及旧 Q3 的 embedding 部分 | 是否确认按终审合并修订版冻结 `RFC-01`～`RFC-13` 与 `CON-14`～`CON-18` 作为实现基线（含 Node.js ESM 零依赖、BM25 + 作用域硬过滤无本地向量依赖、0.1 主干仅三实装插槽骨架 + 空载合法 Journal、插件与 RFC-13 小模型全延至 0.1 主干验收后）？ | 确认全部终审版 `RFC-01`～`RFC-13` 与 `CON-14`～`CON-18`。 |
| **Q2** | 对应旧 Q4 | 0.1 工作台默认上下文预算 `B` 与近期原文缓冲硬保底上限定为多少？ | 默认 `B = 4096` tokens（近期 2～3 轮原文缓冲硬保底上限 `1024` tokens），同时预留 `B = 2048` tokens 消融档（缓冲上限 `512` tokens，本地 mock 自检双档可跑）。 |
| **Q3** | 对应旧 Q5（剔除真实 API 冒烟安排） | 0.1 靶场规模与本地自检分档如何确定？ | 纯脚本生成 3 主剧本 × 20 seed（共 60 实例，单实例填充语料 `>= 10 * B`）+ 注入/指代交叉测试集；0.1 交付自检跑 `node --test` 单元测试与全量 60 实例 + 交叉集的确定性 mock 管线自检（免费、无需 API Key）；真实模型测试按 `D-09` 整体延后到测试阶段由人定夺。 |
| **Q4** | 对应旧 Q6 | 代码开工顺序如何安排？ | 批复 `Q1`～`Q3` 后先实现 **M0.1.1～M0.1.2**（时钟、schema、事件账本、PrivacyGate、TrustTier、派生层与统一 `rebuildDerived`、Proposal Journal 读写器、稀疏索引/BM25、supersession、dirty-bit 及对应单测），跑通后汇报，再按指令推进 M0.1.3～M0.1.4；分步交付不超前。 |

## 5. 人类一键批复模板（已于 2026-12-26 使用第一项完成批复）

- **全部按推荐拍板**：直接回复「`Q1～Q4 全部按推荐拍板，开始写 M0.1.1～M0.1.2`」。
- **部分例外**：回复「`Q1～Q4 按推荐，但 Q2 / P-xx 改为：……；先开工 M0.1.1～M0.1.2`」。

真实模型测试参数（API 或 Codex / 反重力用法）**不用现在填**，等代码写好、进入测试阶段时再定。
