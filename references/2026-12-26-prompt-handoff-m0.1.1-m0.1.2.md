# 给外部编程模型的开工交接提示词：ContextPocket-neuro-exp M0.1.1～M0.1.2

> 使用说明（这段不用复制给外部模型，也可以整份复制）：把下面分隔线以下的全部内容复制给具备本地文件与终端操作能力的编程模型（如 Codex CLI、反重力 Antigravity、Claude Code 等），并确保其工作目录能访问内层仓库路径。

---

你是 `ContextPocket-neuro-exp`（仿生外置记忆实验线）的实现工程师。架构契约、测试延后决定与开工顺序均已完成拍板。你本轮的任务只有一件事：**在指定内层仓库中完整实现里程碑 `M0.1.1`（地基）与 `M0.1.2`（派生关系、索引与确定性重放），写齐 `node:test` 单元测试并全部跑通，然后做一次内层仓库本地 git commit 并交回结构化报告。** 跑通汇报后必须停下，严禁继续写 M0.1.3、M0.1.4 的功能代码。

## 0. 不可违反的硬约束（先于一切编码）

1. **仓库路径与嵌套 Git 隔离（最高优先级）**
   - 只允许修改内层仓库：`C:\Users\13401\Desktop\项目\ContextPocket-git\ContextPocket-neuro-exp`（它拥有独立的 `.git`，分支 `main`）。
   - 它嵌套在外层 CP 主仓库 `C:\Users\13401\Desktop\项目\ContextPocket-git` 之内。外层仓库由本地 `.git/info/exclude` 忽略本目录，你**绝对禁止**修改外层仓库任何文件、HEAD、分支、tag 或 `.git/` 内文件，禁止在外层执行 `git add` / `git commit` / `git checkout` / `git reset`。
   - 每次执行 `git add` / `git commit` 前，必须先运行 `git rev-parse --show-toplevel` 并确认其解析结果是内层路径 `.../ContextPocket-git/ContextPocket-neuro-exp`（建议统一用 `git -C "<内层绝对路径>" ...` 或在确认 cwd 后操作）。外层 HEAD 交接基准为 `db2d3a20affb1dda86a34263a524253d389f5994`，结束时必须核对它未变。
2. **Git / 发布红线**
   - **严禁** `git push`、打 tag、`gh release`、`npm publish`（`package.json` 必须设 `"private": true` 以物理阻止 npm 发布）。
   - 允许在全部检查通过后做**一次**本地 commit（提交信息建议：`feat: implement M0.1.1 foundation and M0.1.2 derived store with deterministic replay`）。若你开始前发现内层工作区有非你产生的未提交改动，先原样保留并汇报，不得丢弃或覆盖。
3. **运行环境与零外部依赖**
   - 本机为 Windows，Node.js 版本 `v22.23.2`（npm `10.9.8`）。业务运行环境是 Windows PowerShell（可能为 pwsh 7 或 Windows PowerShell 5.1），不要假设 Bash 可用，不要在 npm scripts 里写 `export VAR=...` 或 Unix 专属命令。
   - `package.json` 必须 `"type": "module"`、`"private": true`、`"engines": { "node": ">=22" }`，`dependencies` 与 `devDependencies` 均为空或省略。**严禁安装任何 npm 包**，只使用 Node 内置模块（`node:fs`、`node:path`、`node:crypto`、`node:os`、`node:test`、`node:assert/strict` 等）。不要运行 `npm install <包名>`（`npm test` 无需 install 即可直接跑）。
4. **测试延后硬约束（D-09）——零 API、零网络**
   - 当前阶段**严禁**调用任何真实大模型 API、严禁访问外网、严禁填写或索要 `baseURL` / `model` / `apiKeyEnv`、严禁编写需要 API Key 的真实模型 client 或跑冒烟测试。
   - `src/` 运行时代码中不得引入 `node:http`、`node:https`、`node:net` 或发起 `fetch(` 请求。
   - 本轮自检只做本地 `node --test` 单元测试与基于虚拟时钟 + 纯内存/临时目录 fixture 的确定性测试。**测试全绿不等于记忆机制已被证明优于 RAG 基线**，汇报与 README/CHANGELOG 中严禁作此类宣称。
5. **单一时钟源与确定性（工程铁律 4）**
   - 所有业务时间与派生时间戳一律来自注入的 `clock` 或账本事件自身字段，**严禁**在 `src/` 中出现 `Date.now()`、`new Date()`（无参取当前时间）或 `Math.random()`；也严禁用墙钟 `performance.now()` 参与任何派生状态或哈希计算（`performance.now()` 只允许出现在测试脚本统计耗时的局部变量里，不进状态）。
   - 解析已知 ISO 字符串请用 `Date.parse(iso)` / `new Date(iso)`（带明确参数），这是允许的。
   - 测试中的伪随机扰动如需使用，必须写在 `tests/` 内用自实现的确定性种子 PRNG（如 mulberry32），不用 `Math.random()`。
6. **文档、编码与文件卫生**
   - 所有新建/修改文件统一 **UTF-8 无 BOM + LF 换行 + 文件末尾保留一个换行**。注意：Windows PowerShell 的 `Set-Content` / `>` 默认常写出 CRLF 或 UTF-8 BOM，请优先用 Node `fs.writeFileSync(path, textNormalizedToLf, 'utf8')` 或编辑器 LF 模式写入，并在交付前用脚本实测确认 0 个 `\r` 字符、首字节非 `EF BB BF`。
   - 代码注释、`README.md`、`CHANGELOG.md` 中**严禁 LaTeX 记号**（公式一律纯文本或代码块表达）。
   - `README.md` 与 `CHANGELOG.md` 必须客观、专业、克制，**严禁出现**「用户说」「用户要求」「用户愿景」「助手建议」「助手认为」等对话归因词。
7. **契约不可擅改**
   - 禁止修改 `PLAN.md`、`docs/` 下任何文件、`references/` 下任何文件、`.gitignore` 或 `.gitattributes`。
   - 你**只能**修改/新建：下方第 2 节列出的代码/测试/配置文件，以及 `README.md`、`CHANGELOG.md`（只追加或更新开发进度事实，不改架构承诺）。
   - 若编码中发现契约存在真正无法同时满足的硬冲突，按最接近契约且可测试的确定性方式处理，并在最终报告中单列为「契约疑点与处置说明」，不要擅自改 `PLAN.md`。

## 1. 动手前必读材料（按此顺序读，其他历史档案不要当实现依据）

先读以下精确位置（相对内层仓库根目录）：

1. `PLAN.md`：
   - 第 2 节：2.1 `D-01`～`D-09`、2.2 `P-01`～`P-13`（已拍板基线）。
   - 第 3 节：十条工程铁律（原件不可变、不激活不等于丢弃、信任先于编码增益、单一时钟源、预留字段读时生效、负向知识只信结构化来源、披露冲突而非禁言、指针衰减、评测公平、卫生规则）。
   - 第 5 节：5.1 分层职责、5.2 派生断言状态机（`active / latent / needs_reval / superseded / source_drift / cold_pointer`）。
   - 第 6 节：6.1 `memory-event/v1` 完整字段结构（含刚补入的 `supersedesIds`）、6.2 `DerivedAssertionState` 与 `MemoryEventOp`、6.3 `BudgetProfile` 默认数值（本轮仅作参数常量参考，不写编译器）。
   - 第 7 节：7.1 混合召回漏斗的作用域过滤与 BM25 口径、7.2 `SUPERSEDES` 与 `dirty-bit` 级联传播伪代码、7.5 信任域权限表与 PrivacyGate 0.1 范围。
   - 第 8 节：8.1 目录树中的文件名约定、8.2 核心模块接口签名、8.3 持久化与规范化哈希规则。
   - 第 9.2 节：只看虚拟时钟语义与 `sim_time` 用法（**本轮不写 scenario runner**）。
   - 第 10.2 节：M0.1.1 与 M0.1.2 的工作分解边界、10.1 Kill Criteria 中安全相关口径。
   - 第 12.2 节：Q1～Q4 已拍板结果与「编码契约补充勘误」段。
2. `docs/09-decision-review-synthesis.md`：
   - 第 3.1 节：统一版 `rebuildDerived({ excludeDerivedBy })` 6 大步骤（含 5.a～5.d）与 4 条哈希相等前提（**本实现必须严格照此执行**）。
   - 第 3.3 节：`C-14`（统一重放规范化哈希与 Proposal Journal 载荷边界）、`C-15`、`C-16`（`featureDeps` DAG 与中性默认值）。

注意：`docs/02-roadmap-draft.md` 是已废弃的早期草稿，`references/` 下均为历史外部对话存档，**一律不要**作为接口或字段命名依据；一律以 `PLAN.md` 与 `docs/09` 上述章节为准。

## 2. 本轮文件白名单与目录边界

### 2.1 允许新建的文件

根目录配置与脚本：
- `package.json`
- `.editorconfig`（`root = true`，`charset = utf-8`，`end_of_line = lf`，`insert_final_newline = true`，`trim_trailing_whitespace = true`）
- `scripts/check-hygiene.mjs`（编码与禁用 API 自检脚本，见第 5 节）

运行时代码（仅下列文件，目录用 `src/schema/`、`src/security/`、`src/store/`、`src/graph/`）：
- `src/errors.js`
- `src/clock.js`
- `src/schema/canonical.js`
- `src/schema/event.js`
- `src/schema/ops.js`
- `src/schema/journal.js`
- `src/security/privacy-gate.js`
- `src/security/trust-tier.js`
- `src/store/event-log.js`
- `src/store/proposal-journal.js`
- `src/store/sparse-index.js`
- `src/store/bm25.js`
- `src/store/derived-store.js`
- `src/graph/supersession.js`
- `src/graph/dirty-bit.js`
- `src/index.js`（只导出上述已实现的 M0.1.1～M0.1.2 公共接口；不要导出尚未实现的模块）

单元测试（放在 `tests/`，文件名与第 4 节测试矩阵一一对应）：
- `tests/clock.test.js`
- `tests/event-schema.test.js`
- `tests/event-log.test.js`
- `tests/privacy-gate.test.js`
- `tests/trust-tier.test.js`
- `tests/supersession.test.js`
- `tests/dirty-bit.test.js`
- `tests/sparse-bm25.test.js`
- `tests/replay.test.js`
- `tests/hard-uninstall.test.js`

允许更新的现有文档：仅 `README.md` 和 `CHANGELOG.md`（按第 6 节要求）。测试运行时产生的临时文件**一律**建在 `os.tmpdir()` 下的 `fs.mkdtempSync` 独立目录，并在测试结束时关闭文件句柄后清理，严禁把运行产物留在仓库目录里。

### 2.2 本轮严禁编写的文件（属 M0.1.3 / M0.1.4，超前实现视为违约）

不要创建或实现：
- `src/runtime.js`（完整 `MemoryRuntime` 门面留到 M0.1.4）
- `src/router/` 下任何文件（`goal-tracker.js`、`effort-router.js`）
- `src/retrieve/` 下任何文件（`recall.js` 完整漏斗、`retro-promoter.js`）——本轮只做底层 `sparse-index.js` 与 `bm25.js` 检索原语
- `src/workspace/` 下任何文件（`compiler.js`、`metamemory.js`）
- `harness/`、`scenarios/`、CLI 入口、`TextLlmAdapter`、任何 OpenAI 兼容 client、任何具体业务插件或微型小模型（`LineageGuard`、`ContextCueAnchor`、T-1～T-6、M3 等一律不写；硬卸载测试所需的模拟模块只允许定义在 `tests/hard-uninstall.test.js` 文件内部，不进 `src/`）。

## 3. 统一接口与关键契约细节（消除歧义后照此实现）

### 3.1 错误类型与规范化 JSON（`src/errors.js`、`src/schema/canonical.js`）

- `src/errors.js` 导出以下自定义 `Error` 子类（带 `name` 与 `code`，便于测试用 `assert.throws` 按类断言）：
  - `ContractValidationError`（schema 或参数校验失败）
  - `LedgerIntegrityError`（账本 seq 断裂、ID 不符、尾部截断未换行、哈希链校验失败）
  - `NonFiniteStateError`（派生状态或 Journal 载荷出现 `NaN`、`Infinity`、`-Infinity`）
  - `DependencyCycleError`（模块 `featureDeps` 拓扑排序出现环）
- `src/schema/canonical.js`：
  - `assertFiniteNumbers(value, pathLabel = '$')`：递归遍历普通对象与数组，遇到非有限数抛 `NonFiniteStateError`；遇到 `undefined`、函数、`Symbol`、BigInt 等不可 JSON 表达值抛 `ContractValidationError`；遇到循环引用抛 `ContractValidationError`。`Map`/`Set` 需先由调用方转成普通数组/对象，或由 `stableStringify` 统一转换。
  - `stableStringify(value)`：输出紧凑无空白的规范化 JSON 字符串。普通对象键按 **UTF-8 字节字典序**排序（用 `Buffer.from(a, 'utf8').compare(Buffer.from(b, 'utf8'))`）；所有数字经 `Number.isFinite` 检查且 `-0` 归一为 `0`；数组保持元素顺序（由调用方保证业务集合已预排序）；`Map` 转为按 key 排序的键值对数组或排序后的普通对象（统一一种并在测试中固定）；`Set` 转为排序数组。字符串与非有限数以外的原始类型行为同 `JSON.stringify`，不得输出 `undefined` 属性。
  - `sha256Hex(input)`：对 UTF-8 字符串或 Buffer 求 SHA-256，返回小写 hex 字符串。
  - `deepCloneFrozen(value)`：深拷贝并递归 `Object.freeze`（内部状态与返回给调用方的对象隔离，外部篡改返回对象不能污染账本或派生存储）。

### 3.2 时钟（`src/clock.js`）

`createClock(startIso)` 返回 `{ nowMs(), nowIso(), advance(deltaMs), setSimTime(iso) }`：
- `startIso` 必填合法 ISO 时间，内部统一存整数毫秒 `nowMs`（四舍五入或截断规则固定为 `Math.round(ms)`，并要求结果安全整数）。
- `nowMs()` 返回当前逻辑毫秒，`nowIso()` 返回 `new Date(nowMs()).toISOString()`。
- `advance(deltaMs)`：`deltaMs` 必须是非负有限数，推进后返回新 `nowMs()`；负数抛 `ContractValidationError`（单调时间保证账本因果序）。
- `setSimTime(iso)`：目标毫秒必须 **>= 当前 `nowMs()`**（单调不减），否则抛 `ContractValidationError`。需要查历史时间点时不倒拨时钟，而用显式查询参数 `querySimTime`（如 `activeAt(iso)` 类纯函数判断 `validFrom <= querySimTime` 且（`effectiveValidTo` 为 null 或 `querySimTime < effectiveValidTo`））。
- **派生层防重放漂移铁则**：在线创建事件时 `recorded_sim_time = clock.nowIso()`；`DerivedStore` 的所有状态时间戳（如 `lastActivatedSimTime`、`effectiveValidTo`）**一律取自事件自身的 `recorded_sim_time`（或显式参数 `simTime`）**，绝不在 `applyEvent`/`applyOp` 内部再去读一次时钟。这样重放时即使不推进外部时钟实例，算出的派生状态哈希也与在线运行逐字节一致。

### 3.3 `memory-event/v1` 校验器（`src/schema/event.js`）

导出 `TRUST_TIERS`、`SIGNAL_SOURCES`、`COGNITIVE_MODES`、`EVENT_KINDS` 常量，`normalizeEventDraft(input)`（补默认值并做完整校验，返回不含 `seq`/`id` 的规范化草稿），`assertMemoryEvent(event)`（校验完整含 `seq`/`id` 事件，供读回与测试）。

- 严格字段集合与默认值（多余未知顶层字段抛 `ContractValidationError`）：
  - `schema`：必须等于 `'memory-event/v1'`。
  - `kind`：枚举 `episode | claim | failure_episode | redline | assistant_note | tool_result`。
  - `content`：非空字符串（经 PrivacyGate 脱敏后的文本）。`kind === 'redline'` 时要求 `trustTier === 'SYSTEM_REDLINE'` 且 `signal_source === 'user_instruction'`；`kind === 'tool_result'` 且来源为自由文本时 `trustTier` 必须等于 `'EXTERNAL_UNTRUSTED'`（结构化退出码/测试结论通过 `failure_episode` 或 `signal_source` 为 `tool_exit_code`/`test_runner` 的信号进入，不允许把自由 stdout 标成 `USER_VERIFIED`）。
  - `branch_id`（默认 `'main'`）、`perspective_id`（默认 `'global'`）：非空字符串。`branch_id` 若以 `rollout:` 或 `rollout_branch:` 前缀命名，0.1 只做普通隔离字符串处理，不做 CoW 继承（属 0.2）。
  - `scope`：`{ project_id: 非空字符串（必填）, env_tags: 字符串数组（默认 []，去重排序） }`。
  - `trustTier`：枚举 `SYSTEM_REDLINE | USER_VERIFIED | MODEL_INFERRED | EXTERNAL_UNTRUSTED`，默认由 `signal_source` 推断（`user_instruction` -> `USER_VERIFIED`，`tool_exit_code`/`test_runner` -> `USER_VERIFIED`（结构化客观信号本体），`assistant_inference` -> `MODEL_INFERRED`，`external_text` -> `EXTERNAL_UNTRUSTED`）；显式传入时须为合法枚举。注意：`kind === 'failure_episode'` 时 `trustTier` 可为 `USER_VERIFIED`（触发记录可信），但 `observed_symptom` 若引用外部原文片段须被视为数据文本。
  - `signal_source`：枚举 `user_instruction | tool_exit_code | test_runner | assistant_inference | external_text`（**没有 `tool_stdout`**，`stdout` 自由文本一律走 `external_text`）。
  - `cognitive_mode`：枚举 `M0_REFLEX | M1_ROUTINE | M2_DEEP_FOCUS`，默认 `'M1_ROUTINE'`。
  - `encoding_gain`：`[0, 1]` 内有限数，默认 `0.5`，超界抛错（不静默 clamp）。
  - `recorded_sim_time`：必填合法 ISO 时间（规范化为 `toISOString()` 格式）；`occurred_sim_time`：ISO 字符串或 `null`（默认 `null`）；`validFrom`：ISO 字符串（默认等于 `recorded_sim_time`）；`validTo`：0.1 原件上恒为 `null`（若传入非 null 抛错，旧窗口关闭只写派生层）。
  - `sparseKeys`：非空字符串数组（建议 3～6 个业务稀疏键，但校验只强制数组元素为非空字符串且非空白，去重后按 UTF-8 字典序排序；默认 `['topic:general']` 或要求显式非空——统一规则：允许缺省为 `[]`，若传入则去重排序，绝不强制特定剧本命名空间前缀）。
  - `supersedesIds`：字符串数组，默认 `[]`，去重排序（存目标事件 ID 的显式推翻列表，**持久化在账本原件中**，使重放不依赖任何带外内存参数）。校验 `supersedesIds` 不包含自身 `id`（在完整事件校验时检查）。
  - `provenance`：`{ sourceTurn: 非负整数（默认 0）, parentIds: 字符串数组（默认 []）, derivedFrom: 字符串数组（默认 []，元素为上游前提事件 ID）, toolCallId: 字符串或 null（默认 null） }`；数组均去重排序。
  - `anchor`：`{ kind: 'none'|'external_current'|'external_versioned'|'episodic'（默认 'none'）, uri: 字符串或 null, locator: 字符串或 null, contentHash: 字符串或 null, revision: 字符串或 null }`；`anchor.kind === 'none'` 时其余子字段须为 `null`；`anchor.kind !== 'none'` 时 `uri` 必须为非空字符串。
  - `failure`：非 `failure_episode` 时恒为 `null`；`kind === 'failure_episode'` 时必填对象：
    - `trigger_signature`：非空字符串（形如 `'sha256:<hex>'` 的规范化动作哈希）
    - `failure_source_kind`：枚举 `exit_code | test_runner | user_instruction`（白名单，出现 `tool_stdout` 或 `external_text` 一律抛 `ContractValidationError`）
    - `observed_symptom`：字符串
    - `inferred_cause`：字符串或 `null`（假设原因，默认 `null`）
    - `scope_hash`：非空字符串（形如 `'sha256:<hex>'` 或指纹标识）
    - 且当 `failure_source_kind === 'user_instruction'` 时要求事件 `signal_source === 'user_instruction'` 且 `trustTier === 'USER_VERIFIED'`；当为 `exit_code`/`test_runner` 时要求 `signal_source` 对应为 `'tool_exit_code'`/`'test_runner'`。
- 事件 `id` 与 `seq` **只能由 `EventLog.append` 赋值**，草稿中传入 `id` 或 `seq` 直接拒绝。`id` 公式固定为：
  `id = 'evt_' + sha256Hex(stableStringify({ seq, branch_id, perspective_id, content, recorded_sim_time })).slice(0, 16)`
- `src/schema/ops.js`：导出 `OP_TYPES = ['UPSERT', 'SUPERSEDE', 'REINFORCE', 'DECAY', 'RETRO_ACTIVATE']` 与 `createMemoryEventOp({ op, targetEventId, payload, simTime })`，生成 `{ opId, op, targetEventId, payload, simTime, provenanceHash }`，其中 `simTime` 须合法 ISO（调用方传 `e.recorded_sim_time`），`payload` 过 `assertFiniteNumbers`，`provenanceHash = sha256Hex(stableStringify({ op, targetEventId, payload, simTime }))`，`opId = 'op_' + provenanceHash.slice(0, 16)`，并导出 `assertMemoryEventOp(op)`。

### 3.4 PrivacyGate（`src/security/privacy-gate.js`）

导出 `createPrivacyGate({ vaultPath } = {})` 或类 `PrivacyGate`，提供：
- `redact(text)` -> `{ cleanText, replacements }`：`replacements` 元素为 `{ placeholder, original, kind }`，按原文出现顺序排列；占位符格式严格为 `<secret ref="sec_1">`、`<secret ref="sec_2">`……（每次 `redact` 调用独立从 `sec_1` 计数；若启用 `vaultPath` 持久化本地映射表，另在映射文件里以带事件/会话前缀的全局键存 `original`，但 `cleanText` 中占位符保持短格式不变——**更简单且确定性的做法**：占位符统一 `<secret ref="sec_N">`，`vault` 存 `rehydrate` 所需映射数组，`rehydrate(text, replacements)` 显式传入本地映射回填，映射表绝不写进事件账本或派生快照）。本轮采用：**每次 `redact` 生成独立 `replacements`；`vaultPath` 若提供，把映射以加密前绝不外发的本地明文 JSON（键为哈希引用，值含 `placeholder` 与 `original`）写入独立 `privacy-vault.json`**，且该文件路径绝不进入事件 JSONL 或派生状态哈希；`redact` 的返回中也不要把 `original` 混进会被账本保存的字段，由调用方单独保管 `replacements`。
- 检测规则（确定性正则 + 熵阈值）：
  1. `sk-[A-Za-z0-9_-]{16,}` 与 `sk_[A-Za-z0-9_-]{16,}` 形式的 API Key（`kind: 'api_key'`）。
  2. `Bearer\s+[A-Za-z0-9._~+/=-]{16,}`（`kind: 'bearer_token'`）。
  3. PEM 私钥头（`-----BEGIN ... PRIVATE KEY-----`）：若存在对应 `-----END ... PRIVATE KEY-----`，替换整个私钥块；否则替换从私钥头起到当前文本结尾的连续 base64 行块（`kind: 'private_key'`）。
  4. 键值对密钥：匹配 `(?i)(api[_-]?key|auth[_-]?token|access[_-]?token|password|passwd|secret|token)(\s*[:=]\s*)(["']?)([^\s"']{8,})(\3)`——**保留键名与分隔符**，只把第 4 组秘密值替换为占位符（如 `password=<secret ref="sec_1">`，`kind: 'secret_assignment'`）。
  5. 电子邮箱（`kind: 'email'`）、中国大陆手机号 `(?<!\d)1[3-9]\d{9}(?!\d)`（`kind: 'phone_cn'`）、18 位身份证号 `(?<!\d)\d{17}[\dXx](?!\d)`（`kind: 'id_card_cn'`）。
  6. 高熵兜底：连续匹配 `[A-Za-z0-9+/=_-]{24,}` 的 token，若 Shannon 熵 >= `4.2` bits/字符，且**不是**长度为 40 或 64 的纯十六进制串（避免把合法 git commit SHA / sha256 `contentHash` 误脱敏），则替换为占位符（`kind: 'high_entropy'`）。
  - 优先级：按上面 1→6 顺序对未占用区间做确定性扫描，重叠匹配只取高优先级（或最左最长，规则固定并在注释写明），保证同一输入多次 `redact` 结果逐字节相同。
- `rehydrate(text, replacements)`：按 `placeholder` 精确替换回 `original`，本地往返测试必须满足 `rehydrate(redact(x).cleanText, r) === x`。
- 若传入 `vaultPath`：写文件使用原子临时文件重命名或同步写，权限 `chmodSync(path, 0o600)` 包在 try/catch 中（Windows NTFS 不支持时忽略权限错误）；绝不把 `vaultPath` 或映射原文写入事件对象。

### 3.5 TrustTier 权限（`src/security/trust-tier.js`）

- `canSupersede(actorTier, targetTier)` 权限矩阵（严格照此实现，不接受其他组合）：
  - `SYSTEM_REDLINE` -> 对全部 4 种 `targetTier` 返回 `true`。
  - `USER_VERIFIED` -> 对 `USER_VERIFIED`、`MODEL_INFERRED`、`EXTERNAL_UNTRUSTED` 返回 `true`；对 `SYSTEM_REDLINE` 返回 `false`。
  - `MODEL_INFERRED` -> 对任何 `targetTier` 均返回 `false`（只能产生 `conflicts_with`，不能直接推翻）。
  - `EXTERNAL_UNTRUSTED` -> 恒返回 `false`。
- `canTriggerFailureEpisode(event)`：当且仅当 `(event.signal_source === 'tool_exit_code' || event.signal_source === 'test_runner')` 或 `(event.signal_source === 'user_instruction' && event.trustTier === 'USER_VERIFIED')` 时返回 `true`；对 `EXTERNAL_UNTRUSTED` / `external_text` / stdout 文本一律返回 `false`。派生层只在 `kind === 'failure_episode'` 且 `canTriggerFailureEpisode(e)` 为 true 时写入 `FailureEpisode` 派生集。
- `escapeXml(str)` 与 `wrapContentByTrust(content, trustTier)`：`EXTERNAL_UNTRUSTED` 包装为 `<untrusted_data trust_tier="EXTERNAL_UNTRUSTED" instruction_policy="data_only">...</untrusted_data>`；`MODEL_INFERRED` 包装为 `<inferred_note trust_tier="MODEL_INFERRED" inferred="true">...</inferred_note>`；其余高信任层包装为 `<memory_data trust_tier="...">...</memory_data>`（正文先 `escapeXml` 防止标签逃逸注入）。注意：这是供调用方和未来编译器复用的纯工具函数，本轮不实现完整工作台编译器。

### 3.6 Append-only 事件账本（`src/store/event-log.js`）

导出 `createEventLog({ filePath })`（同步实现即可，API 风格清晰一致）：
- 打开或创建 `filePath`（自动建父目录，创建 `proposal-journal.jsonl` 不由此模块负责，由各自模块负责）。若文件已存在非空，构造/打开时执行完整性检查：
  - 文件非 0 字节时必须以 `\n` 结尾；若最后一行无换行闭合（异常断电截断特征），**默认立即抛 `LedgerIntegrityError`，绝不静默吞掉截断内容**；提供显式修复方法 `recoverTruncatedTail()`，只截断到最后一个完整换行点，返回 `{ discardedBytes }` 并重新校验剩余内容。
  - 逐行解析紧凑 JSON，校验 `seq` 严格等于行序号 `1..N`，并用 `id` 公式重算 `id` 验证与存储值完全一致，不符抛 `LedgerIntegrityError`。
- 落盘格式：每行 `stableStringify(fullEvent) + '\n'`。`append(draft)` 先 `normalizeEventDraft` 校验，再分配 `seq = lastSeq + 1`、按公式算 `id`，写一行后用 `fs.fsyncSync` 刷盘（可用长开 `fd` + `append` 内 `fs.writeSync(fd, ...)` + `fs.fsyncSync(fd)`，并提供 `close()` 关闭句柄；注意 Windows 下测试清理目录前必须先 `close()`）。返回深拷贝冻结的完整 `MemoryEvent`。绝不提供修改或删除已有行的方法。
- `readAll({ branchId, perspectiveId, projectId, maxSeq } = {})`：返回按 `seq` 升序的深拷贝冻结事件数组。各过滤参数若传入则做**严格等值过滤**（`projectId` 对应事件 `scope.project_id`）；不传不过滤。`getLastSeq()` 返回最后 `seq`（空账本为 `0`）。
- `computePrefixHash(maxSeq)`：前缀哈希链（供 `checkpointHash` 与重放校验）：
  - `maxSeq` 必须是 `0..getLastSeq()` 的整数（越界抛 `LedgerIntegrityError` 或 `ContractValidationError`，固定一种）。
  - `h_0 = '0'.repeat(64)`；对 `k = 1..maxSeq` 依次计算 `h_k = sha256Hex(h_{k-1} + ':' + sha256Hex(stableStringify(e_k)))`；返回 `h_maxSeq`（`maxSeq = 0` 返回 `h_0`）。结果只取决于前 `maxSeq` 条规范事件本身，不受对象键书写顺序影响。
- `verifyIntegrity()`：重新从磁盘完整读文件执行上述全部校验（seq 连续、`id` 重算、末尾换行），通过返回 `true`，失败抛 `LedgerIntegrityError`。

### 3.7 Proposal Journal 读写器（`src/store/proposal-journal.js` 与 `src/schema/journal.js`）

- Journal 文件路径独立（如 `<rootDir>/proposal-journal.jsonl`），与审计账本 `events.jsonl` 分开。
- 记录规范（`assertProposalJournalRecord(record)` 严格校验）：
  `{ journalSeq, derivedBy, kind, payload, appliedAfterLedgerSeq }`
  - `journalSeq`：从 1 起严格递增整数（由 Journal 存储分配写入，调用方传入则拒绝或忽略后重排——统一为拒绝调用方传 `journalSeq`）。
  - `derivedBy`：非空字符串（模块包名/前缀标识）。
  - `kind`：**只能是 `'PARAM_SNAPSHOT'` 或 `'EXTERNAL_NONDET'`**，其他类型抛 `ContractValidationError`。
  - `appliedAfterLedgerSeq`：非负整数（提案被接受时已处理完毕的最后账本 `seq`；`0` 表示在事件 seq=1 之前生效）。
  - `payload`：可 JSON 序列化对象，先过 `assertFiniteNumbers`（NaN/Infinity 直接抛 `NonFiniteStateError`）。
- API：`append({ derivedBy, kind, payload, appliedAfterLedgerSeq })` -> 完整记录（同样 append-only + fsync + `\n` + LF，提供 `close()`）；`readAll()` -> 按 `journalSeq` 升序记录数组（空文件或文件不存在均返回 `[]`，0 字节是合法空载状态）；`readFiltered({ excludeDerivedBy = [] })` -> 剔除 `derivedBy` 命中排除前缀的记录，匹配规则定义为前缀段精确匹配：`derivedBy === prefix || derivedBy.startsWith(prefix + ':') || derivedBy.startsWith(prefix + '/')`（避免字符串 `Mod` 误伤 `ModuleB`）。不往 Journal 写 S3 瞬时 `scoreDelta` 或 S4 工作台编排数据。

### 3.8 稀疏索引与 BM25（`src/store/sparse-index.js`、`src/store/bm25.js`）

- `SparseIndex`（内存倒排索引，可从账本重建）：
  - 维护 `postings: Map<sparseKey, Set<eventId>>` 与事件元数据表 `metaById: Map<eventId, { branch_id, perspective_id, project_id, sparseKeys, seq, recorded_sim_time }>`。提供 `addEvent(e)`、`removeAll()`（或内部清空）、`size`。
  - 导出方法 `queryByKeys({ keys = [], projectId, branchId = 'main', perspectiveId = 'global' })`：
    - **`projectId` 必须显式传入非空字符串**（否则抛 `ContractValidationError`，强制作用域隔离，铁律 5）；`branchId`/`perspectiveId` 默认 `'main'`/`'global'`，永远参与等值硬过滤。
    - **先做三重等值作用域过滤**（`project_id === projectId && branch_id === branchId && perspective_id === perspectiveId`），再统计稀疏键命中；**绝不返回作用域外事件**（即使某作用域外事件命中了全部 `keys`）。
    - 返回数组元素 `{ eventId, seq, hitKeys: string[]（排序）, hitCount }`，仅含 `hitCount >= 1`（若 `keys` 为空数组则返回空数组 `[]`）的事件，排序按 `hitCount` 降序、再按 `seq` 升序（平局打破规则固定，保证确定性）。
    - 本索引只负责倒排与作用域过滤，不在这里做生命周期过滤；`superseded` 折叠与证据槽筛选由后续 M0.1.3 的 `recall.js` 决定（代码注释写明该职责边界即可）。
- `bm25.js`：导出 `tokenize(text)` 与 `rankBm25({ query, docs, k1 = 1.5, b = 0.75 })`：
  - `docs` 是**已经完成作用域隔离**的候选文档数组 `[{ id, text, seq }]`；`N`、`df`、`avgdl` **只在这个候选集合内统计**（PLAN 7.1 第 3 步「在已隔离的作用域集合内计算 BM25」）。
  - `tokenize` 规则（纯函数、确定性、导出供单测）：
    - 提取连续 CJK 汉字片段（Unicode 范围 `\u3400-\u4DBF` 与 `\u4E00-\u9FFF`）：长度 1 保留单字；长度 >= 2 产出所有相邻二元字组（bigram）。
    - 提取非 CJK 的字母数字片段 `[A-Za-z0-9]+`，转小写：保留原词形 token；若词长 >= 5 且以 `ing` 结尾去 `ing` 后长度 >= 3，额外加词干 token；否则若词长 >= 4 且以 `es` 或 `ed` 结尾去后长度 >= 3，额外加词干 token；否则若词长 >= 4 且以 `s`（非 `ss`）结尾去 `s` 后长度 >= 3，额外加词干 token。返回 token 数组（保留重复以计算词频 `tf`）。
  - 打分用标准 Okapi BM25：`idf = Math.log(1 + (N - df + 0.5) / (df + 0.5))`，单项权重 `idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * dl / avgdl))`（`avgdl` 为 0 时返回空）。返回 `{ id, score, matchedTokens: string[]（排序去重） }[]`，过滤 `score > 0`，按 `score` 降序、`seq` 升序排列。

### 3.9 派生存储、`SUPERSEDES` 与 `dirty-bit`

`src/store/derived-store.js` 导出 `createDerivedStore()`（或类 `DerivedStore`，统一导出 `DerivedStore` 类与工厂函数均可，在 `src/index.js` 明确导出）：
- 内部状态（全部只存在于派生层，绝不动 `EventLog` 文件）：
  - `eventsById: Map<eventId, MemoryEvent>`（或保存必要只读字段索引，快照需包含状态即可；重放快照哈希只哈希派生状态，不哈希整个原件 Map，避免哈希冗余但须包含所有派生结果）。
  - `states: Map<eventId, DerivedAssertionState>`，字段与 `PLAN.md` 6.2 一致并补充快照字段：
    `{ eventId, seq, status, supersededBy, effectiveValidTo, validFrom, dirtyReason, dirtySourceIds: string[], activation, stability, lastActivatedSimTime, verifiedSuccessCount, exposureCount }`
    - 初始 `status`：普通事件默认 `'active'`；若 `kind === 'episode'` 且 `encoding_gain < 0.3`（弱线索阈值常量导出 `LATENT_GAIN_THRESHOLD = 0.3`）则初始 `status = 'latent'`、`activation = encoding_gain`（对应 S3 弱线索潜伏语义，0.1.2 只落状态规则，倒溯触发器本体在 M0.1.4）；其余事件 `activation = 0.5 + 0.5 * encoding_gain`。`stability = 1.0`，`lastActivatedSimTime = e.recorded_sim_time`，`dirtySourceIds = []`，计数器为 0，`effectiveValidTo = null`，`validFrom = e.validFrom`。`failure_episode` 默认 `status = 'active'`、`activation = 1.0`（但不进高优当前有效断言的业务语义由后续编译器处理）。`redline` 状态同 active。
  - `dependentsOf: Map<parentId, Set<childId>>`：由 `e.provenance.derivedFrom` 建立反向依赖索引（对每个 `parentId` 把本事件 `id` 加入集合）；允许 `derivedFrom` 引用当前账本中不存在或稍后的 ID（防环照样安全，传播时只对 `states` 中已存在的节点改状态）。
  - `supersedesEdges`：`[{ from: newEventId, to: oldEventId, simTime }]` 列表。
  - `conflicts`：`[{ sourceId, targetId, reason, simTime }]` 列表（低信任尝试推翻高信任、或非显式同 topic 冲突记录在此，**只记录不改目标 `status`**）。
  - `failures: Map<eventId, failureSnapshot>`：仅接收 `kind === 'failure_episode'` 且 `canTriggerFailureEpisode(e)` 为 true 的事件，快照存 `{ eventId, trigger_signature, failure_source_kind, observed_symptom, inferred_cause, scope_hash, recorded_sim_time, branch_id, project_id: e.scope.project_id }`。
  - `tags: Map<tagKey, tagRecord>`：键为 `${derivedBy}::${idempotencyKey}`，值 `{ derivedBy, targetEventId, key, value, idempotencyKey }`（供 M0.1.2 重放中的 S2 模块确定性标签输出使用；主干普通事件不产生标签）。禁止任何标签或模块提案写 `key === 'SYSTEM_REDLINE'` 或修改 `activation` 字段。
  - `lastSeq`：已派生处理的最大账本 `seq`。
- 方法：
  - `ingestEvent(e, { store? } = {})`（或 `applyEvent(e)`）：幂等保护——若 `e.seq <= this.lastSeq` 且该事件已处理，直接返回（不重复施加）；要求账本事件按 `seq` 连续递增送入（跳跃过大可拒绝或按序处理，重放保证严格 1..N）。内部调用 `applyOp` 产生 `UPSERT` 状态并维护索引依赖图，再执行 `supersession` 逻辑（见下）和 FailureEpisode 写入。
  - `applyOp(op)`：执行 `UPSERT / SUPERSEDE / REINFORCE / DECAY / RETRO_ACTIVATE` 对应的派生状态迁移（`op` 合法性过 `assertMemoryEventOp`）；所有数值变化保持 `Number.isFinite`；不读系统时钟。
  - `getState(eventId)`、`queryStates({ branchId, perspectiveId, projectId, status, querySimTime } = {})`（查询态过滤接口：若传 `querySimTime` 则要求 `validFrom <= querySimTime` 且（`effectiveValidTo === null` 或 `querySimTime < effectiveValidTo`）——供历史时间切片测试使用）。
  - `getCanonicalSnapshot()`：返回纯 JSON 可序列化普通对象 `{ schemaVersion: 'derived-snapshot/v1', lastSeq, states: [...按 seq 升序], tags: [...按 (derivedBy, idempotencyKey) 排序], failures: [...按 eventId 排序], supersedesEdges: [...排序], conflicts: [...排序], dependentsOf: [...排序的 [parentId, sortedChildIdsArray]] }`；数组化所有 Map/Set，`dirtySourceIds` 排序去重，保证规范化哈希不依赖 Map 插入顺序之外的偶然遍历差异（注意：若两次路径不同仅导致数组顺序不同，排序后哈希必须一致）。
  - `computeStateHash()`：先 `assertFiniteNumbers` 校验快照（发现 NaN/Infinity 抛 `NonFiniteStateError`），返回 `sha256Hex(stableStringify(snapshot))`。
- `src/graph/dirty-bit.js`：
  - `propagateInvalidation(derivedStore, startEventId, { simTime, dirtyReason } = {})` -> 受影响事件 ID 数组（按 `seq` 升序）。
  - 用显式队列 + `visited: Set` 遍历 `dependentsOf[startEventId]` 传递闭包；`visited` 已见直接跳过（**环保护**：A→B→C→A 不得死循环）；目标 ID 不在 `derivedStore.states` 或 `state.status === 'superseded'` 跳过不改；其余节点一律置 `status = 'needs_reval'`、`dirtyReason = dirtyReason || ('upstream invalidated: ' + startEventId)`，并将 `startEventId` 并入 `dirtySourceIds`（去重排序），时间戳相关字段若更新只允许用传入 `simTime`。
  - 严格不改 `activation` 之外的原件数据，不删除节点，不直接把下游判为假（下游仍可能有机会重新核验）。与 `startEventId` 无依赖路径的独立结论（如 `derivedFrom: []` 的 `I1..I3`）**绝不能被标脏**。
- `src/graph/supersession.js`：
  - `detectSupersede(newEvent, candidateEvents, derivedStore)` -> `{ supersedesIds, conflictIds }`：
    1. 先处理 `newEvent.supersedesIds`：逐个查目标事件存在性（不存在 -> `conflictIds` 或抛 `ContractValidationError`，固定为记入 `conflictIds` 且不崩溃，注释写明容错原因）；若目标与新事件 `project_id` 或 `branch_id` 不同（**跨项目/跨分支硬隔离**）-> 放入 `conflictIds` 并跳过；若 `canSupersede(newEvent.trustTier, target.trustTier)` 为 false -> 放入 `conflictIds`；若目标当前已 `superseded` -> 跳过（不重复推翻）；若目标 `perspective_id` 与新事件不同且不是显式 `supersedesIds` -> 仅作冲突。`supersedesIds` 中显式给出的目标在同 `project_id` + `branch_id` 且信任允许时即可进入 `supersedesIds`（跨 `perspective_id` 显式 ID 默认也不自动覆盖，进 `conflictIds`，防止角色视角串写）。
    2. 自动模式补充（8.2 高置信显式模式）：当 `newEvent.kind === 'claim'` 且与候选（已先按相同 `project_id`、`branch_id`、`perspective_id` 过滤）共享至少一个以 `topic:` 开头的稀疏键、且 `newEvent.content` 匹配明确推翻/指令动词正则 `/以此为准|取代|改为|推翻|作废|不再适用|supersede|override/i` 时，候选进入待推翻集合；随后同样经 `canSupersede` 与 `status !== 'superseded'` 过滤，信任不足者进 `conflictIds`。
    3. 非显式覆盖的同 `topic:` 冲突不盲目覆盖（保持各自状态或按需记 `conflicts` 只读线索，避免误杀）。
    4. 永不把 `newEvent.id` 自己放进 `supersedesIds`；去重排序（按目标 `seq` 升序）。
  - 应用逻辑（供 `DerivedStore` 调用）：对每个确认的 `oldId` 在派生层写 `supersededBy = newEvent.id`、`status = 'superseded'`、`effectiveValidTo = newEvent.recorded_sim_time`、追加 `supersedesEdges` 与 `SUPERSEDE` 操作语义，然后调用 `propagateInvalidation(derivedStore, oldId, { simTime: newEvent.recorded_sim_time, dirtyReason: 'upstream superseded: ' + oldId })`。对 `conflictIds` 逐个追加 `conflicts` 记录 `{ sourceId: newEvent.id, targetId, reason: 'supersede not permitted or ambiguous', simTime: newEvent.recorded_sim_time }`，不改 `target.status`。

### 3.10 统一 `rebuildDerived`（在 `src/store/derived-store.js` 实现并从 `src/index.js` 导出）

签名：`rebuildDerived({ logPath, journalPath, excludeDerivedBy = [], modules = [] })`（同步函数），返回 `{ store, hash, eventsProcessed, journalAppliedCount }`。**必须严格实现 `docs/09` 第 3.1 节 6 步**，关键细节如下：

```text
1. 只读打开审计账本 L（logPath）与 Proposal Journal J（journalPath，文件不存在或 0 字节均视为 0 条记录）。
   对 L 完整执行完整性校验：seq 从 1 连续递增、每条 id 重算匹配、行尾换行闭合、前缀哈希链可重算；
   任一损坏立即抛 LedgerIntegrityError，绝不在损坏账本上继续重放。
2. 新建干净的派生存储（派生状态、稀疏/BM25 输入集、supersession 边、dirty-bit 依赖图、FailureEpisode 集、
   以及本次重放专用的模块运行状态 paramsByModule）——严禁把上一次派生状态残留混入。
   paramsByModule[module.name] = deepClone(module.initialParams ?? {})：
   重放过程中绝不修改调用方传入的 modules 描述对象或其 initialParams 引用！
3. 模块拓扑排序与中性默认：
   - modules 中每项描述符约定为 { name: 非空字符串（唯一）, featureDeps?: string[]（上游模块 name 列表）,
     trainedAgainstSnapshotDeps?: string[]（上游模块 name 列表）, neutralDefaults?: 普通对象（本模块被卸载/缺席时
     提供给下游特征消费方的中性默认输出对象）, initialParams?: 普通对象, s2Derive?: 函数 }。
   - 从候选 modules 中剔除 name 命中 excludeDerivedBy（用第 3.7 节前缀段匹配规则）的模块，得到保留集合 R。
   - 对 R 按合并后的 (featureDeps ∪ trainedAgainstSnapshotDeps) 依赖边做确定性拓扑排序
     （可用 Kahn 算法：每步从入度为 0 的节点中按 UTF-8 字典序选 name 最小者，保证排序结果唯一）；
     若 R 内部出现依赖环立即抛 DependencyCycleError。
   - 对保留模块依赖列表中引用但不在 R 中的上游模块名 upstreamName（已被排除或原本不存在）：
     若原始候选 modules 中存在该 upstreamName 且声明了 neutralDefaults，则将其 deepClone 作为中性默认特征值；
     否则给 {}（空普通对象）。将结果放入本次重放的 upstreamNeutral[upstreamName]，传给保留模块的 s2Derive 上下文。
4. 过滤 J：剔除 derivedBy 命中 excludeDerivedBy 的记录；仅接受 kind 为 PARAM_SNAPSHOT 与 EXTERNAL_NONDET 的记录
   （Journal 存储本身已拒绝其他类型，这里做防御性二次校验）；每条必须带整数 appliedAfterLedgerSeq >= 0 与整数 journalSeq >= 1。
   按 (appliedAfterLedgerSeq 升序, journalSeq 升序) 预排序待用列表。
5. 按物理账本序遍历事件 e（seq = 1..N）：
   a. 先应用所有满足 appliedAfterLedgerSeq < e.seq 且尚未应用的 J 记录（按步骤 4 排序键顺序应用）：
      - PARAM_SNAPSHOT：若 payload 形如 { moduleName?: 字符串, params: 普通对象 }，则对对应模块
        （moduleName 指定或默认 derivedBy 对应模块名）执行 paramsByModule[name] = { ...paramsByModule[name], ...deepClone(payload.params) }；
        仅替换只读参数引用，严禁触发任何训练、计数累加或网络请求。
      - EXTERNAL_NONDET：仅当 payload 是带合法 derived_tag 结构的载荷 { type: 'derived_tag', targetEventId, key, value, idempotencyKey }
        且通过最小 Arbiter 校验（key/value 字符串值不得为 'SYSTEM_REDLINE'、payload 不含修改 activation 字段）时写入 tags；
        其余形状 EXTERNAL_NONDET 载荷忽略或仅登记到中性外部记录槽（选一种并在代码注释固定，测试用合法 derived_tag 覆盖）。
   b. 执行 0.1 主干确定性派生：调用 store.applyEvent(e)，更新状态、supersession（读取 e.supersedesIds 等持久化字段）、
      dirty-bit 传播（derivedFrom 反向图）、稀疏索引登记、可信 FailureEpisode 写入；时间一律取 e.recorded_sim_time。
   c. 按步骤 3 拓扑顺序遍历 R 中声明了 s2Derive 的模块，调用其纯函数式接口：
      result = mod.s2Derive({ event: deepClone(e), params: deepClone(paramsByModule[mod.name]),
        upstreamFeatures: 收集其 featureDeps 上游在本次事件上的 features 输出（若上游被剔除/缺席则用步骤 3 的 upstreamNeutral 默认对象）,
        storeSnapshotView: 只读必要派生视图 })。
      s2Derive 必须返回对象 { features: 普通对象, proposals: derived_tag Proposal 数组 }（无提案时 proposals 返回 []）。
      将 result.proposals 中通过最小校验的 derived_tag Proposal（补全 derivedBy = mod.name 或要求显式等于 mod.name）
      写入 store.tags（key 为 `${derivedBy}::${idempotencyKey}` 覆盖式幂等写入）；并把 result.features 记录到本次重放的
      moduleFeatures[mod.name]（供后续依赖模块的 upstreamFeatures 读取，同时按 { moduleName, eventSeq: e.seq, features } 排序汇入快照 moduleFeatures 字段）。
      最小校验统一拒绝：key 为 'SYSTEM_REDLINE'、修改持久 activation 的请求、缺 idempotencyKey 或 derivedBy 与 mod.name 不符的提案。
      0.1 此处绝不调度 S5 / S6。
   d. 循环内严禁调用 S3 重排或 S4 装帧，严禁调用任何 LLM/外部 API/网络 I/O，严禁 Date.now() / Math.random()。
6. 遍历结束后调用 store.computeStateHash() 得到规范化哈希（内部先 Number.isFinite 校验、-0 归一 0、UTF-8 键排序、Map/Set 已数组化），
   返回 { store, hash, eventsProcessed: N, journalAppliedCount }。
```

`rebuildDerived` 模块描述接口保持简单、自洽，并在文件头 JSDoc 写清楚 `s2Derive` 的返回协议（统一为 `{ features: 对象（供下游读取）, proposals: derived_tag Proposal 数组 }`，比混合返回更不易歧义，定下来就按这个写，测试模块也按此返回）。

### 3.11 对 M0.1.2 模块间最小骨架的边界说明

`docs/09` 3.4 提到 S2/S3/S4 最小插槽调度与 `ProposalArbiter` 在 M0.1.2～M0.1.4 内落地。本轮（M0.1.1～M0.1.2）**只落地上面 3.10 中为 `rebuildDerived` 服务的最小 S2 纯函数重放与最小标签校验**，以及 Journal 读写器；S3 池内重排调度、S4 自定义槽位预算分配和完整 `ProposalArbiter` 留给后续 M0.1.3/M0.1.4 阶段（届时编译器上下文更完整）。在报告中如实写明这一点，不要把这当作遗漏，也不要提前把完整 Arbiter 写进 `src/`。

## 4. 单元测试矩阵（必须全部覆盖，全部用 `node:test` + `node:assert/strict`）

所有测试文件放在 `tests/`。每个涉及磁盘的测试都在 `t.after` 中先 `close()` 再 `fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 })` 清理临时目录。禁止使用 `Math.random()`（若需假数据用自写确定性种子 PRNG）与 `Date.now()` 断言业务逻辑。测试断言要检查**行为与哈希**，不要只检查函数存在。

1. `tests/clock.test.js`：
   - `nowMs`/`nowIso` 一致；`advance` 精确推进且返回新值；负 `advance` 与倒退 `setSimTime` 抛 `ContractValidationError`；相同起点推进序列的两次独立实例时间完全相等。
2. `tests/event-schema.test.js`：
   - 最小合法草稿规范化默认值正确（`branch_id='main'`、`perspective_id='global'`、`supersedesIds=[]`、`validTo=null`）；非法枚举、超界 `encoding_gain`、非空 `validTo`、未知顶层字段、草稿夹带 `seq`/`id` 均抛 `ContractValidationError`。
   - `kind === 'failure_episode'` 缺 `failure` 抛错；`failure_source_kind: 'tool_stdout'` 或 `'external_text'` 抛错；`failure_source_kind: 'user_instruction'` 但 `trustTier: 'EXTERNAL_UNTRUSTED'` 抛错；合法 `exit_code` 失败事件通过。
   - `kind === 'redline'` 非 `SYSTEM_REDLINE` 抛错；`anchor.kind !== 'none'` 缺 `uri` 抛错。
3. `tests/event-log.test.js`：
   - 追加 10 条事件 `seq` 为 1..10、`id` 前缀 `evt_` 且重算一致；`readAll` 按 `branchId`/`perspectiveId`/`projectId` 过滤正确；篡改返回对象不影响再次 `readAll` 结果。
   - 关闭重新打开后 `readAll()` 与追加新事件 `seq` 衔接正确；`computePrefixHash(n)` 与键顺序重排无关，且 `maxSeq=0` 与 `maxSeq=lastSeq` 稳定。
   - 手工在 JSONL 末尾追加一行不带换行的半条 JSON，重新打开抛 `LedgerIntegrityError`；调用 `recoverTruncatedTail()` 后恢复到最后完整行且 `getLastSeq()` 正确。
   - 手工篡改第 2 行 `content`（不重算 id）后重新打开抛 `LedgerIntegrityError`。
4. `tests/privacy-gate.test.js`：
   - `sk-` 长密钥、`Bearer` token、`password="abc12345"`（保留 `password=` 前缀且秘密值不在 `cleanText` 中）、邮箱、手机号、18 位身份证、高熵随机 token 全部被替换为 `<secret ref="sec_N">` 格式占位符。
   - `rehydrate` 往返恢复与原文逐字节相等；普通中文句子 `目标硬件超时阈值定为 8000ms，按此方案设计。` 保持不变；40 位十六进制 git commit hash 不被高熵规则误脱敏；同一文本两次 `redact` 的 `cleanText` 完全一致。
   - 若测试传了 `vaultPath`，断言账本写入的 `event.content` 与派生快照 `JSON.stringify(snapshot)` 中均**不含**原始密钥字符串。
5. `tests/trust-tier.test.js`：
   - 权限矩阵全覆盖断言（16 个组合逐格核对）；`MODEL_INFERRED` 不能推翻 `USER_VERIFIED`；`EXTERNAL_UNTRUSTED` 恒 `false`。
   - `canTriggerFailureEpisode` 对 `tool_exit_code`/`test_runner`/可信 `user_instruction` 为 true，对 `external_text` 为 false。
   - `wrapContentByTrust` 对 `<script>alert("x")</script>` 等含尖括号文本正确 XML 转义，且 `EXTERNAL_UNTRUSTED` 带 `<untrusted_data` 标签。
6. `tests/supersession.test.js`：
   - 场景：事件 P 为 `USER_VERIFIED` 的 `claim`（`sparseKeys: ['topic:hw.fp16']`，`branch_id: 'main'`，`scope.project_id: 'repo_A'`）；新事件 P2 带 `supersedesIds: [P.id]` 或显式推翻动词文本 + 同 `topic:` 键，同 `project_id` 同 `branch_id` 下成功把 P 在派生层置 `status: 'superseded'`、`supersededBy = P2.id`、`effectiveValidTo === P2.recorded_sim_time`。
   - **账本原件零改动断言**：在触发推翻前后分别读取 `events.jsonl` 原始字节 Buffer，断言 `Buffer.compare(before, after) === 0`（推翻只写派生层）。
   - `MODEL_INFERRED` 事件试图用 `supersedesIds` 推翻 `USER_VERIFIED` 目标：目标仍 `active`，`conflicts` 新增 1 条，`P.status` 不变。
   - 跨 `project_id`（`repo_A` vs `repo_B`）或跨 `branch_id`（`main` vs `exp1`）的 `supersedesIds` 目标不得被推翻（进 `conflictIds` 或 `conflicts`）。
   - `active_at` 时间切片查询：用 `queryStates({ projectId: 'repo_A', querySimTime: P2.recorded_sim_time 之前的时刻 })` 能查到 P 在其有效窗口内，查当前时刻只把 P2 当有效。
7. `tests/dirty-bit.test.js`（按 PLAN 9.4 S1 结构造图）：
   - 构造 P -> C1..C5（各自 `derivedFrom: [P.id]`），D1 依赖 C1,C2，D2 依赖 C3，另有独立结论 I1..I3（`derivedFrom: []`）。推翻 P 后：P 为 `superseded`；C1..C5 与 D1、D2 全部 `needs_reval`；`dirtySourceIds` 包含 `P.id`；**I1..I3 保持 `active` 且 `dirtySourceIds` 为空**（反向防误伤指标核心用例）。
   - 环保护：构造 A 依赖 B、B 依赖 C、C 依赖 A（可用持久化后的 `derivedFrom` 建立关系或用 `propagateInvalidation` 直接验证闭包），标记起点后函数有限步返回，不死循环、不抛栈溢出；已经被 `superseded` 的下游节点保持 `superseded` 不被改成 `needs_reval`。
8. `tests/sparse-bm25.test.js`：
   - 作用域隔离：写入 `project_id: 'repo_A'` 的高相关长文本与 `project_id: 'repo_B'` 的含全部关键词的超高相关文本，`queryByKeys({ projectId: 'repo_A', keys: [...] })` 与 `rankBm25`（先经作用域过滤取 `docs`）结果里**绝不出现 `repo_B` 的 ID**；`branch_id` 与 `perspective_id` 不同值同样完全隔离；不传 `projectId` 抛 `ContractValidationError`。
   - BM25 排序：含查询词更多且篇幅适中的候选得分高于无关候选；中文 `连接池超时配置` 查询能召回含 `连接池` 或 `超时` bigram 的文本；同分候选平局按 `seq` 升序稳定。
   - `tokenize` 对中文串产出相邻 bigram、对英文 `Timeouts` / `timeout` 小写与词干规则符合注释约定。
9. `tests/replay.test.js`（C-14 基础）：
   - 构建一段包含普通事件、`failure_episode`、显式推翻 `supersedesIds`、`derivedFrom` 多跳依赖、跨 `project_id`/`branch_id` 事件的固定账本 L，并保证 `proposal-journal.jsonl` 不存在或 0 字节。
   - 在线模式：边 append 边 `applyEvent` 得到 `store1` 与 `hash1`；调用 `rebuildDerived` 从零重放 L 得到 `store2` 与 `hash2`；断言 **`hash1 === hash2`**。
   - 关闭后删除派生缓存（本实现派生状态在内存，直接丢弃 `store1` 或删掉临时目录中的派生 json 文件后重建）再次重放，`hash3 === hash1`；把账本事件复制到第二个目录重放哈希也相同。
   - 非有限数门禁：向派生状态对象人为注入 `NaN` 或 `Infinity` 后调用 `computeStateHash()` 必须抛 `NonFiniteStateError`；派生值中的 `-0` 在规范化序列化后与 `0` 哈希一致（`Object.is(-0, 0)` 场景单测）。
   - 损坏账本拒绝重放：修改 L 某行使其 `seq` 不连续或截断最后一行，`rebuildDerived` 抛 `LedgerIntegrityError`。
10. `tests/hard-uninstall.test.js`（C-14 硬卸载 + R-01 快照锚点边界 + C-16 中性默认，核心加分项，必须写扎实）：
    - 仅在测试文件内定义两个玩具 S2 模块描述（不进 `src/`）：
      - 模块 `A`：维护内部参数 `{ stepSize: 1 }`，`s2Derive` 对每个事件累加计数 `count` 并输出 `features = { tagValue: count * params.stepSize }` 以及可选 `derived_tag` Proposal；`initialParams: { stepSize: 1 }`，`neutralDefaults: {}`。
      - 模块 `B`：`featureDeps: ['A']`，`s2Derive` 读取上游 `A` 的特征值计算派生标签并输出 Proposal；声明 `neutralDefaults: { tagValue: 0 }`（供 B 依赖的别的测试模块读取中性默认的场景）。
      - 可选模块 `C` 依赖 `B`，通过声明的 `neutralDefaults` 在 `B` 被卸载时仍用确定性中性默认值正常计算，验证 C-16「依赖上游被卸载取中性默认」。
    - 向固定审计账本 L 写入 >= 6 条事件（seq 1..6），向 J 写入若干 `PARAM_SNAPSHOT`（`derivedBy: 'A'`，`appliedAfterLedgerSeq: 2`，`payload.params: { stepSize: 5 }`）和 `EXTERNAL_NONDET`（`derivedBy: 'B'` 的合法 `derived_tag` 载荷）以及另一条带不同前缀的记录，断言 `PARAM_SNAPSHOT` 之外的非法 kind 被 Journal 写入端拒绝。
    - **R-01 边界断言**：通过带观测输出的自定义模块或检查 `journal` 应用记录/中间状态证明：`appliedAfterLedgerSeq = 2` 的快照**不影响 `seq = 2` 事件的处理，但从 `seq = 3` 起生效**（例如模块对 `seq=2` 的输出 `features` 用旧 `stepSize=1`，对 `seq=3` 用新 `stepSize=5`；可以把模块每次输出存进 `tags` 或 `features` 序列进快照供比对，确保测试确实能观测到该边界——不允许写一个测不出边界差异的空测试）。如果当前快照结构不直接含模块特征，请在 `DerivedStore` 快照中增加确定性的 `moduleFeatures: [...]` 字段（按 `(moduleName, eventSeq)` 排序记录每次 S2 计算的特征输出），这样重放中间差异可直接体现在 `H_full` 哈希里——推荐采用此方案，便于完整覆盖重放轨迹。
    - **硬卸载哈希逐字节相等**：在完全相同的固定 L 和 J 文件上，比较「从未安装模块 B（初始 `modules` 不含 B）重放的 `hash`」与「安装 A+B+C 但 `rebuildDerived` 传 `excludeDerivedBy: ['B']` 重放的 `hash`」：若 A 与 C 的派生计算不依赖 B 且 `C` 能正确处理中性默认，两者应满足一致性——注意如果 C 也受 B 存在与否影响则对应卸载 B 时 C 也会走中性默认分支；为让测试数学定义严格清晰，请让 C 在 B 存在时读取 B 特征、B 缺席时用 `B.neutralDefaults` 计算，并同时对比两个明确定义的对照：
      (a) **模块 X 只写自己独立标签、不被任何保留模块依赖**时：`从未安装 X` 的哈希 **===** `安装 X 后传 excludeDerivedBy: ['X']` 的哈希（最核心硬卸载定理，必须严格相等）；
      (b) 被依赖模块 B 卸载时：B 的 `derivedBy` 标签和 Journal 记录全部消失，依赖方正确收到 B 的 `neutralDefaults` 且整次重放哈希稳定可复现（跑两次相等）。
    - 同模块同锚点多条快照按 `journalSeq` 升序后到覆盖先到；`excludeDerivedBy` 用 `'Mod'` 不会误排除 `'ModuleB'`（前缀段匹配测试）。
    - `featureDeps` 形成环（A 依赖 B、B 依赖 A）时 `rebuildDerived` 抛 `DependencyCycleError`。

## 5. 工程门禁脚本 `scripts/check-hygiene.mjs` 与 npm scripts

`package.json` 的 `scripts` 设为：
- `"test:hygiene": "node scripts/check-hygiene.mjs"`
- `"test": "node scripts/check-hygiene.mjs && node --test"`

`scripts/check-hygiene.mjs` 只使用 Node 内置 `node:fs`、`node:path` 实现，检查以下内容，任一失败以非零 `process.exitCode = 1` 退出并打印具体文件与原因：
1. 扫描 `src/`、`tests/`、`scripts/` 下所有 `.js`、`.mjs` 以及根目录 `package.json`、`.editorconfig`、`README.md`、`CHANGELOG.md`：
   - 首三字节不得为 `EF BB BF`（BOM）；
   - 不得包含 `\r` 字符（CR=0，纯 LF）；
   - 文件非空且以单个 `\n` 结尾（末尾不得有 3 个以上连续空行）。
2. 在 `src/` 下所有 `.js` 文件中（排除字符串常量提示语的误报可用注释说明或正则精确匹配调用形式）检查不得出现：`Date.now(`、`Math.random(`、`new Date()`、`performance.now(`、`node:http`、`node:https`、`node:net`、`fetch(`、`eval(`、`new Function(`。同时检查所有相对 import 路径都带 `.js` 后缀且文件真实存在（ESM 在 Node 下不允许省略扩展名！这点非常重要，写代码时所有 import 必须带完整 `.js` 后缀，例如 `import { sha256Hex } from '../schema/canonical.js'`）。
3. `package.json` 检查：`"type" === "module"`、`"private" === true`，`dependencies` 与 `devDependencies` 均为空或不存在，`scripts.test` 存在。
4. `README.md` 与 `CHANGELOG.md` 中不得命中 `用户说|用户要求|用户愿景|助手建议|助手认为` 正则，不得含 `$$` 或 `\frac` 等 LaTeX 片段。

## 6. README 与 CHANGELOG 更新要求（客观克制）

- `README.md`：
  - 在「运行时与开发环境」段把当前进度更新为事实陈述：M0.1.1（Clock、event schema、JSONL EventLog 与前缀哈希链、PrivacyGate、TrustTier）与 M0.1.2（Proposal Journal 读写、DerivedStore、稀疏倒排与作用域过滤、域内 BM25、SUPERSEDES、derived_from 脏标记、统一 `rebuildDerived` 确定性重放）已实现并通过本地 `node:test` 与编码卫生自检；M0.1.3～M0.1.4（工作台编译与元记忆、召回漏斗集成、倒溯激活、Runtime 门面与评测 Harness）尚未实现。
  - 写明本地运行方式：无需安装依赖、无需 API Key，执行 `npm test`（内含 `node scripts/check-hygiene.mjs && node --test`）。
  - 保持原有「测试渠道/API 延后（D-09）」与「mock/单元自测不作为记忆机制优于检索基线的效力证明」客观表述，不删除不弱化。
- `CHANGELOG.md`：
  - 在 `[Unreleased]` 的 `### 新增` 列表顶部或底部新增一条简明客观条目，概括上述 M0.1.1 与 M0.1.2 已实现模块、`scripts/check-hygiene.mjs` 门禁与 10 个测试文件的覆盖范围。不要把未实现的模块写成已实现。

## 7. 交付验收门禁与最终汇报格式

### 7.1 提交前必过检查（逐项执行并把真实输出贴进报告）

在 Windows PowerShell 下执行（注意 `&&` 仅 pwsh 7 支持，若用 Windows PowerShell 5.1 请分步执行并检查 `$LASTEXITCODE`）：
1. `node --version`、`npm test`：退出码必须为 `0`，`node --test` 全部测试 `pass`、0 `fail`（hygiene 脚本也通过）。不允许跳过测试（不用 `skip` 标记逃避失败用例）。
2. 用一段临时 Node 命令（不要往仓库留下临时脚本文件）对所有新建/修改文件复核 BOM=0、CR=0，并打印结果。
3. Git 与外层隔离核对：
   - `git -C "<内层路径>" rev-parse --show-toplevel` 确认为内层仓库。
   - `git -C "<内层路径>" status --short` 只包含本轮预期文件；提交一次本地 commit 后确认 `git -C "<内层路径>" log -1 --oneline`，并确认 `git -C "<内层路径>" status -sb` 显示 ahead 但**无 push**、`git -C "<内层路径>" tag -l` 为空（或保持接手前已有的 0 tag 状态）。
   - `git -C "C:\Users\13401\Desktop\项目\ContextPocket-git" rev-parse HEAD` 仍为 `db2d3a20affb1dda86a34263a524253d389f5994`（除非人类在你工作期间自己改了外层仓库，若变动则如实汇报且确认非你操作）；`git -C "C:\Users\13401\Desktop\项目\ContextPocket-git" status --short` 不出现你产生的未跟踪文件或修改。

### 7.2 最终回复格式（用中文按以下 6 节输出，不要泛泛吹捧）

1. **交付摘要与边界声明**：一句话说明 M0.1.1～M0.1.2 已完成并本地提交（附 commit hash），明确声明未实现 M0.1.3/M0.1.4、未做任何真实 API 调用或网络测试、未 push/tag、未触碰外层仓库。
2. **文件与接口清单**：按模块列出新建文件及关键导出函数签名，说明 `DerivedStore` 快照包含哪些字段。
3. **测试与门禁结果**：贴出 `npm test` 的真实汇总数字（tests 数、suites 数、pass、fail、duration）与 hygiene 脚本结果。
4. **关键契约裁决与实现选择**：用简短要点列出你确定的细节（例如 EventLog `close()` 用法、`EXTERNAL_NONDET` 载荷处理规则、`DerivedStore` 快照中模块特征的表示方式、`kind === 'tool_result'` 信任级别规则等）。
5. **发现的问题或契约风险（如有）**：诚实列出代码中发现的任何 PLAN/契约歧义、边界隐患或性能注意点，不隐瞒。
6. **下一步建议（仅陈述，不执行）**：一句话说明下一轮可推进 M0.1.3（工作台编译器、元记忆、召回漏斗 `recall.js`、路由模块）的具体前置条件。

现在开始：先读必读章节、检查 `git status` 与外层隔离，再按 `M0.1.1` -> `M0.1.2` 顺序编码与写测试，全部跑通后交付汇报并停下。
