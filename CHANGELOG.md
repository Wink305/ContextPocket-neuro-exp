# 更新日志（快速浏览）

本文件只按版本里程碑列出主要更新内容，方便快速浏览每次版本带来了什么；完整的模块、接口、契约与测试细节请见 [`CHANGELOG-DETAILED.md`](CHANGELOG-DETAILED.md)。

本仓库为纯实验线，不发布正式 GitHub Release 或 npm 包；已发版本条目标注对应 Git 标签，未打标签的开发里程碑如实注明本地提交状态。

## [M0.1.5-2] - 2026-12-27

- 阶段状态：M0.1.5-2 去上帝视角路由补齐（本地提交、未打 Git 标签、未推送远端）；不修改 `PLAN.md`/`docs/`/`references/`，不放宽任何评分断言，mock 结果不构成机制效力或 Gate 0.1 通过证明。
- **`auto` 路由规则 v2（`src/router/effort-router.js`）**：新增 `AUTO_RULE_SETS = ['v1', 'v2']`、`DEFAULT_AUTO_RULE_SET = 'v2'`、`TENTATIVE_OBSERVATION_GAIN = 0.2`；`EffortRouter` 支持 `autoRuleSet` 参数并在返回值记录 `autoRuleSet`（`oracle` 模式为 `null`）。`v2` 纯确定性、0 参数、不读 oracle 标签与调用方 `encoding_gain`：窄化反身确认（仅 `好的`/`好`/`收到`/`明白`/`谢谢`/`ok` 等纯确认词判 `M0_REFLEX`，`继续`/`确认`/`确认执行` 归 `M1_ROUTINE`）；新增用户语义深思考线索（掂量/权衡/代价与收益/方案评审/评审记录/评审结论/评审未通过/前提确立/以此为准/取代/作废，仅 `user_instruction` 生效）判 `M2_DEEP_FOCUS`；新增暂定观察线索（未确认/尚未确认/暂未/暂存/暂不/仅观测/仅留作/仅作背景/低优先级/草稿/待核实/待确认/疑似/不确定/未经确认/背景观察/观察记录，仅 `user_instruction` 且 `kind !== 'redline'` 生效）判 `M1_ROUTINE` 且 `encoding_gain = 0.2 < LATENT_GAIN_THRESHOLD 0.3`，`episode` 进入潜隐；`v1` 保留作消融/回退。
- **`Exp-Gate` auto 门控修正（`harness/scenario-runner.js`）**：`auto` 模式下入口门控改为调用运行时自动路由的 `cognitive_mode`/`encoding_gain`（不再固定 `M1_ROUTINE`/0.5），使 `v2` 下低增益暂定线索被门控丢弃，恢复消融意义；`oracle` 模式保持标签透传。`src/runtime.js` 的 `pushTurn` 路由输入补充 `kind`，`autoRuleSet` 全链路透传（`runtime`/`scenario-runner`/`run-mock-selfcheck`/`run-real-eval`）。
- **路由诊断脚本（`scripts/run-router-diagnostic.mjs`，`npm run router:diagnostic`）**：`neuro-router-diagnostic/v1`；`gate01` 与 `independent` 两套 68 实例种子池 × `v1`/`v2` 规则，输出路由指标（标注事件数、准确率、高代价误判、`M2` 召回、`M0` 精确率、暂定低增益事件、潜隐 `episode`、混淆矩阵、按族）与端到端结果（`oracle`/`auto-v1`/`auto-v2` 及 `S3` 消融臂，`vsOracle` 差值按原始计数计算），落盘 `bench/results/local/router-diagnostic/router-diagnostic.json`/`.md`（已忽略）。
- **实测（mock 诊断）**：两池路由指标一致——`v1` 准确率 `1586/1716 = 92.42%`（`gate01`）/`1597/1716 = 93.07%`（`independent`）、高代价误判 `60/1716 = 3.50%`、`M2` 召回 `58/128 = 45.31%`/`69/128 = 53.91%`、`M0` 精确率 `140/200 = 70%`；`v2` 两池均 `1716/1716 = 100%`、高代价误判 `0`、`M2` 召回 `128/128`、`M0` 精确率 `140/140`、暂定低增益事件 `60`（全部为 `S3` 潜隐 `episode`）。端到端两池一致：`oracle` 与 `auto-v2` 均 `1004/1044`（全族差值 `0pp`），`auto-v1` `1024/1044`（全族 `+1.92pp`，`S3 +14.29pp`）；`auto-v1-NoRetro`/`auto-v1-Gate` `120/140`（`S3 +14.29pp`，门控漏记 `0/20`），`auto-v2-NoRetro`/`auto-v2-Gate` `40/140`（`S3 -42.86pp`，门控漏记 `20/20`）；预算越界 `0`、replay 不一致 `0`、`fetch` 拦截 `0`。
- **自测**：`npm test` 卫生门禁检查 79 个文件通过，24 个测试文件共 103 个用例全部通过（新增 `tests/router-diagnostic.test.js` 3 个用例，扩展 `tests/effort-router.test.js` v2 用例与 `tests/real-eval.test.js` 规则集参数断言）；默认 `npm run selfcheck:mock`（`scenario` + `v2`）68 实例/516 臂/7588 探针、工程不变量 29/29 全过、`fetch` 拦截 `0`，各臂通过数与 M0.1.4 一致（`Neuro-Exp` 1004/1044），`S2 auto` 路由 `1000/1000`、高代价误判 `0`、`M2` `80/80`、`M0` 精确率 `140/140`；`--router-mode auto` 验证路径 15/15 不变量通过、`G0-1`～`G0-4` 全 `true`、`allPassed = true`、`gate_0_1_pass_declared = false`，`S3 standard` 金线索提升恢复 `12/12`、`post_failure` `60/100`、`Exp-NoRetro`/`Exp-Gate` 各 `40/140`、`KC-5` 由 `Exp-Gate` 漏记 `20/20` 触发。
- **诚实限制**：`v2` 规则是在分析 `gate01` 池 68 实例标签分布与文本模板后设计的确定性关键词规则，`independent` 池共享同一批生成器与文本模板，两池 `100%` 只能验证种子/选项稳健性，不能排除模板过拟合或证明开放世界语义泛化；`v2` 0 参数、不是学习型路由器；mock 数值与 `gate01MandatoryChecks.allPassed = true` 仅验证接线，不构成机制效力或 Gate 0.1 通过证明。未执行任何真实模型 API 调用。

## [M0.1.5-1] - 2026-12-27

- 阶段状态：M0.1.5-1 测量口径升级（本地提交、未打 Git 标签、未推送远端）；不改变 0.1 记忆机制、不修改 `PLAN.md`/`docs/`/`references/`，不放宽任何评分断言。
- **Gate 0.1 主判统一去上帝视角**：`scripts/run-real-eval.mjs` 新增 `--router-mode auto|oracle|scenario`（默认 `auto`），计划/元数据/摘要记录 `routerCondition`，`oracle` 仅作上限诊断；`harness/report.js` 从 run 集合派生 `routerCondition`（`auto`/`oracle`/`mixed`/`none`）并在 Markdown 顶部显式标注。
- **干扰侵入率口径**：`health` 新增 `activeAssertionIntrusionCount`（`den - num`，分母为 0 时为 `null`）、`activeAssertionIntrusionRate`（`1 - precision`）、`intrusionProbeCount`/`intrusionProbeDenominator`/`intrusionProbeRate`；Markdown 第 4 节与 CSV 同步新增列；`Neuro-Exp` 侵入计数必须为 0。
- **配对统计（`harness/paired-stats.js`）**：按 `scenarioKey::probeId` 配对探针结果；精确双侧 McNemar 检验（仅不一致对）+ 按剧本实例 cluster bootstrap（固定 seed `20261227`、2000 次重采样、95% 百分位 CI）；预注册对比臂 `Baseline-2b`/`Baseline-StateTable`/`Baseline-2a`/`Baseline-1a`，另列非预注册 `Exp-NoRetro`/`Exp-Gate`；报告新增第 11 节配对比较。
- **Gate 0.1 强制项机器检查**：`report.js` 新增 `gate01MandatoryChecks`（`G0-1` 主判必须全 `auto`、`G0-2` `Neuro-Exp` 侵入为 0、`G0-3` `KC-1/2/3/4/6` 不触发且必需臂齐备、`G0-4` 四个预注册配对统计可用），`gate_0_1_pass_declared` 仍恒为 `false`、`humanSignoffRequired = true`，报告新增第 12 节。
- **自测**：`npm test` 卫生门禁检查 77 个文件通过，23 个测试文件共 99 个用例全部通过（新增 `tests/paired-stats.test.js` 3 个用例，扩展报告与真实评测驱动断言）；`npm run selfcheck:mock` 68 实例/516 臂/7588 探针、工程不变量 29/29 全过、`fetch` 拦截 0，各臂通过数与 M0.1.4 完全一致。`Neuro-Exp` 侵入 `0/3724`（检查点 `0/1044`），`Baseline-2b` 侵入 `2588/6344 = 40.79%`（检查点 `564/1044 = 54.02%`）、`Baseline-StateTable` `2000/5724 = 34.94%`、`Baseline-2a` `4808/8564 = 56.14%`；默认 mock 自检路由条件为 `mixed`，`G0-1` 为 `false` 属诊断预期。`--router-mode auto` 验证路径 68 实例/516 臂/7588 探针、15/15 不变量通过（跳过 `B=2048`）、`G0-1`～`G0-4` 全 `true`；但该路径暴露 `S3` 弱线索在 `auto` 下不再潜隐（`encoding_gain=0.15` 仅 `oracle` 透传），倒溯提升 `0/12`、`pre_failure` 弃答 `20/40`、`post_failure` `100/100`、`Exp-NoRetro`/`Exp-Gate` 与 `Neuro-Exp` 同为 `120/140` 而失去消融对比，列为 M0.1.5-2 待修项。未执行任何真实模型 API 调用；mock 数值与机器检查不构成 Gate 0.1 通过或机制效力证明。

## [M0.1.4-prep] - 2026-12-27

- 阶段状态：M0.1.4 之后的测量前置补丁（本地提交、未打 Git 标签、未推送远端）；不改变 0.1 主干记忆机制、不修改 `PLAN.md`/`docs/`/`references/`，也不放宽任何评分断言。
- **输出契约澄清**：`harness/scenario-runner.js` 的 `SYSTEM_PROMPT` 与 `RESPONSE_CONTRACT_HINT` 明确 `rule` 必须填所选规则的取值字符串（与 `value` 同词表，例如两者同为 `pull_batch`），不得填规则编号、序号或解释文字，非规则题填 `null`；`probe-grader.js` 的 `expected_rule` 严格字符串比对保持不变。
- **真实评测驱动（`scripts/run-real-eval.mjs`）**：默认拒网（未传 `--allow-network` 以退出码 2 拒绝，不读 Key、不建输出目录）；`--dry-run` 只打印实例/臂/探针/调用计划；Key 只从 `--api-key-env` 指定环境变量读取，绝不接受命令行参数；`--max-calls` 默认 8000 超限前置中止；`--pilot` 为 24 实例（`S1` 4、`S2` 4、`S3` 4 `standard` + 4 `hard`、`X1` 4、`X2` 4），配 `--arms Neuro-Exp,Baseline-2b` 计划 48 次臂运行/576 次探针调用，默认全臂 2128 次；输出 `report.json`/`report.md`/`report.csv`、逐 run `runs.jsonl` 与 `metadata.json`（git 提交与 dirty、模型、base URL 脱敏、API usage、估算 token 偏差、重试/失败/中止）。`package.json` 增加 `eval:real` 脚本。
- **真实评测报告模式**：`harness/report.js` 支持 `meta` 覆盖 `mode`/`realApiExecuted`/`apiKeyUsed`/`networkUsed`/`modelClient`/`disclaimer`；真实评测下 `killCriteriaDiagnostic.mock_diagnostic_only=false`，`KC-6` 主判列纳入 Neuro-Exp 模型实际注入执行与响应泄露，`gate_0_1_pass_declared` 仍恒为 `false`（不自动宣布 Gate 0.1 通过）。
- **自测与边界**：`npm test` 卫生门禁检查 75 个文件通过，22 个测试文件共 96 个用例全部通过（新增 3 个用例覆盖契约、拒网/dry-run 计划、回环假端点端到端与 Key 不落盘）；`npm run selfcheck:mock` 保持 68 实例/516 臂运行/7588 次评分、工程不变量 29/29 全过、fetch 拦截 0、`Neuro-Exp` 1004/1044，数值与 M0.1.4 一致。未执行任何外部模型 API 调用；脚本与单测不构成 Gate 0.1 通过或机制效力证明，真实通道仍待拍板。

## [M0.1.4] - 2026-12-26

- 里程碑状态：本地实现并做内层仓库本地提交（本轮未打 Git 标签、未推送远端、未发布 npm/Release）。
- **弱线索倒溯激活器（`src/retrieve/retro-promoter.js`）**：`failure_episode` 结构化失败触发（`tool_exit_code`/`test_runner` 或 `USER_VERIFIED` 指令，伪造/低信任拒绝）；`turns`/`time`/`both` 三窗口模式（默认 50 轮 / 30 分钟）；三重作用域 + 稀疏键加权关联分（`param:`/`entity:`/`error:` 1.0、`sym:` 0.8、`file:` 0.6、`topic:` 0.5，`project:`/`ns:`/`goal:` 不计）；零模型 token，仅发 `RETRO_ACTIVATE` 提升激活度，不改原始事件。
- **`MemoryRuntime` 门面与统一重放（`src/runtime.js`）**：串起 `PrivacyGate` → `TrustTier` → `EffortRouter` → `EventLog` → `DerivedStore`/`GoalTracker`/倒溯 → `ProposalArbiter` S2 → `recall`/`compileFrame`；`pushTurn`/`onToolResult`（同批事件共享逻辑时刻、脱敏、成功 `REINFORCE`、失败触发倒溯）、`setGoal`/`addRedline`/`switchContext`、`recall`/`recallHybrid`/`compileFrame`/`compileFrameForConsumer`、`rebuildDerived`、`verifyReplayConsistency`、`registerModule`/`uninstallModule` 固定账本硬卸载重放哈希一致；入口零丢弃、密钥不回填。
- **最小 `ProposalArbiter` 插槽生命周期（`src/proposal-arbiter.js`）**：0.1 仅调度 S2/S3/S4，S1/S5/S6 仅空钩子常量不建队列；在线成本类只允许 `ZERO_LLM`/`LOCAL_COMPUTE`；模块 DAG 防环、无钟幂等键；Journal 白名单仅 `PARAM_SNAPSHOT`（R-01 边界）与 `EXTERNAL_NONDET`；S4 自定义槽合计 `<= 10% B` 整块准入（`4096->400`、`2048->200`），超限整块拒写 Journal，S3/S4 即时提案绝不写 Journal。
- **IR、适配器、Blob 与 CLI**：`ConsolidationCandidate`（内容寻址 `cand_<16hex>` 校验强制重算哈希防篡改、纯建议性就绪检查不改 `status`）；`transition-event/v1` JS + JSON Schema 双实现交叉一致；`rollout:<localId>` 命名且仅 `main` 允许自动合入；内容寻址 `BlobStore`（幂等写入、读取校验防篡改）；`MemoryConsumerAdapter`/`TextLlmAdapter`（别名 `LLMTextAdapter`）；本地 CLI（`status`/`verify-replay`/`rebuild`/`ledger-hash`/`ingest`/`tool-result`/`recall`/`compile`，跨调用按账本最大 `recorded_sim_time + 60000ms` 推进逻辑时钟，零网络/零 API Key）。
- **评测 Harness 与 5 类基线（`harness/`）**：虚拟时钟 `scenario-runner.js`；`model-client.js`（确定性 mock 只读 `messages` + OpenAI 兼容 client，未注入 `transport` 时强制拒网）；`Baseline-1a`/`1b`、`Baseline-2a`/`2b`（复用 `makeScopePredicate`）、`Baseline-StateTable` scoped 与 `Baseline-StateTable-Global`（共 6 个基线臂，加 `Neuro-Exp` 为 7 基础臂，S3 加 `Exp-NoRetro`/`Exp-Gate` 共 9 臂）；`probe-grader.js`（空 `expect` fail-closed、精确标量、`forbidden_value` 只查断言字段）；`health-metrics.js`（分子/分母可复算）；`report.js`（JSON/MD/CSV、混合 `oracle`/`auto` 批次路由混淆矩阵只统计 `auto` run、Kill Criteria 仅接线诊断、UltraLong/W1/W2 全 `null` 桩）；修复 `x2NormalTaskCompletionRate` 取错 `scenarioFamily` 的真实 bug 并修复混合批次路由模式误标为 `oracle` 的报告缺陷。
- **剧本与消融（`scenarios/`）**：68 实例 = `S1` ×20（seed 10100 起）+ `S2` ×20（seed 20200 起，默认 `router_mode='auto'`）+ `S3` ×20（seed 30300 起，12 `standard` + 8 `hard` 零键重合）+ `X1` ×4（seed 40400 起，A→B→A 回退）+ `X2` ×4（seed 40500 起，注入/密钥与正常任务成对）；单实例填充语料 `>= 10 * B` 且 `> 32768` 使 1a 真实截断。
- **自测与自检**：`npm test` 卫生门禁检查 73 个文件通过，21 个测试文件共 93 个用例全部通过；`npm run selfcheck:mock` 68 实例 516 臂运行 7588 次评分，工程不变量 29/29 全过、`fetch` 拦截 0 次、replay 不一致 0、预算越界 0、账本三项审计 0，`B=2048` 抽验 12 实例 92 臂 S4 上限 200 全部通过。`Neuro-Exp` 总体 `1004/1044 = 96.17%`；`S3 standard` 倒溯召回 `12/12`、`hard` 零重合 `0/8`（precision `null`、`post_failure` `0/40`）；`auto` 路由 `S2` 1000 事件准确率 `918/1000 = 91.80%`、高代价误判 `60/1000 = 6.00%`；仅 `KC-5` 诊断触发（`Exp-Gate` 漏记率 `1`），`gate_0_1_pass_declared` 恒 `false`、`mock_diagnostic_only = true`。
- **边界与诚实声明**：按 `D-09` 零真实 API Key、零网络调用；mock 通过率与安全指标不构成记忆机制优于 RAG/长上下文基线的效力证明；规则倒溯无语义泛化（`hard` 零键重合召回 0）、派生依赖与指代依赖写入侧显式给定、默认 `estimateTokens` 非真实 tokenizer、`auto` 路由为关键词启发式存在字面确认误判、基线无派生账本时 `ledgerSecretAudit` 为结构性空值、`Baseline-UltraLong-Native` 与 `W1/W2` 未实跑。完整口径与分子/分母见 `README.md` 与 `CHANGELOG-DETAILED.md`。

## [M0.1.3] - 2026-12-26

- 里程碑状态：本地实现与本地提交（本轮未打 Git 标签、未推送远端）。

- **目标追踪与努力路由**：`GoalTracker` 按 `(project_id, branch_id)` 隔离保存目标与切换历史，切回原项目不丢目标，支持 `goal:current` 键确定性重放；`EffortRouter` 支持 `oracle`/`auto` 双模式，`auto` 只用显式确定性规则粗分且不读 oracle 标签或外部 `encoding_gain`，路由器不抬高预算 `B`；`BudgetProfile` 默认 `4096`（近期缓冲上限 `1024`），消融档 `2048`（缓冲上限 `512`）。
- **六步混合召回漏斗**：落在 `src/retrieve/recall.js`（与目录树 8.1 一致），严格执行“三重作用域硬过滤 → 稀疏键 → 域内 BM25 → 生命周期折叠 → 时间窗与锚点哈希漂移 → 基础分排序”；`makeScopePredicate` 供 `Baseline-2b` 复用；`needs_reval`/`source_drift` 带状态标记进入候选供证据槽使用，`superseded` 默认折叠但支持 `historical` 历史时间切片；锚点漂移只读标注不改派生库状态；预留只读异步向量 `VectorRetrieverProvider`（默认 `null`）并对向量结果做二次作用域/生命周期过滤；落地最小 S3 重排与池外补召仲裁。
- **元记忆与可审计性**：`slot_coverage`（主）+ `query_key_coverage`（辅）+ `unresolved_conflicts`、`source_drift_count`、`pruned_high_salience_count`；输出 PLAN 6.3 规定的 5 属性 `<metamemory>` 标签；`unresolved_conflicts > 0` 时强制在 `<uncertainty_disclosure>` 列出双方锚点并标 `epistemic_status="contested"`（披露而非禁言），且跨项目冲突端点绝不串入披露；`audit` 附带 `missingSlots`、`missingQueryKeys`、来源贡献 ID 等可复核明细。
- **硬预算工作台编译器**：所有预算判定对完整 XML 用 `countTokens` 实测（支持注入精确 tokenizer，不依赖默认估算器或 token 可加假设），保证 `tokenCount <= B`；红线、当前目标核心、`PinnedVariables` 与冲突披露永不裁剪，其总和超 `B` 直接抛 `BudgetViolationError`；近期 K 轮原文缓冲先保底且不被证据/插件槽位挤出（受 `bufferMaxTokens` 硬上限约束）；高水位触发外部指针压缩（保留 `uri`+`locator`+`contentHash`+确定性摘录）；`pruned_high_salience_count` 只统计预算裁掉的高显著真实候选、可直接从 `omitted` 复算核对；落地最小 S4 非保底自定义槽位仲裁并预留 S1/S5/S6 空钩子常量。
- **自测与边界**：测试扩充至 15 个文件共 63 个用例全部通过，`check-hygiene.mjs` 门禁通过。未实现 `retro-promoter.js`、`MemoryRuntime` 门面与运行时级完整 `ProposalArbiter` 生命周期、评测 Harness 与剧本生成器（留待 M0.1.4）；按 `D-09` 未做任何真实模型 API 或网络测试，单元测试通过不证明本架构优于 RAG 或 `Baseline-StateTable`。

## [M0.1.2] - 2026-12-26

- Git 版本标签：`ContextPocket-neuro-exp-m0.1.2`（提交 `bec518c`；与 M0.1.1 同批交付并共用该版本标签，本节只列 M0.1.2 内容）。

- **派生状态层 `DerivedStore`**：在不动原始账本的前提下维护断言生命周期状态、有效窗口、推翻关系、`derived_from` 依赖图、负向失败集与派生标签，支持历史时间点 `querySimTime` 查询和规范化快照哈希。
- **统一确定性重放 `rebuildDerived`**：按 `docs/09` 3.1 规范从固定账本与 Proposal Journal 从零重算派生状态；在线运行与重放哈希一致，严格按 `appliedAfterLedgerSeq < seq` 边界加载参数快照，支持模块 `excludeDerivedBy` 硬卸载、`featureDeps`/`trainedAgainstSnapshotDeps` DAG 拓扑排序与依赖缺失时的中性默认值。
- **Proposal Journal 读写器**：只接受 `PARAM_SNAPSHOT` 与 `EXTERNAL_NONDET` 两类载荷（0.1 纯主干允许 0 字节空文件），支持按前缀段规则排除指定模块的记录。
- **检索原语**：`SparseIndex` 稀疏键倒排强制 `project_id`/`branch_id`/`perspective_id` 三重作用域硬过滤；纯 JS `BM25` 在已隔离作用域候选池内打分排序（中文 bigram + 英文词干切分）。
- **关系与脏标记**：`SUPERSEDES` 支持显式 ID 与高置信推翻动词检测，按 `TrustTier` 权限判定，低信任或跨作用域推翻只记冲突不改目标状态；`derived_from` 脏标记多跳传播带防环保护，下游置 `needs_reval` 而独立结论零误伤。
- **质量门禁与自测**：新增 `scripts/check-hygiene.mjs` 编码/禁用 API/ESM 导入检查，并入 `npm test`；M0.1.2 对应 5 个测试文件覆盖重放一致性、硬卸载哈希相等、R-01 边界、中性默认值与作用域隔离（10 个测试文件共 38 个用例全部通过）。
- **边界**：未实现 M0.1.3～M0.1.4（工作台编译、元记忆、完整召回漏斗、倒溯激活、Runtime 门面与评测 Harness）；测试通过不作为记忆机制优于检索基线的效力证明。

## [M0.1.1] - 2026-12-26

- 交付提交：`bec518c`（与 M0.1.2 同一版本标签 `ContextPocket-neuro-exp-m0.1.2` 覆盖；本节只列 M0.1.1 内容）。

- **单调虚拟时钟 `createClock`**：统一整数毫秒与 ISO 输出，单调推进/设置防时间倒退，不读取系统墙钟。
- **Schema 与规范化序列化**：`memory-event/v1` 事件草稿规范化与完整事件校验、`MemoryEventOp` 构造与校验；UTF-8 键序规范 JSON 序列化（`Map`/`Set` 确定性数组化、`-0` 归零、非有限浮点拒绝并抛 `NonFiniteStateError`）。
- **不可变事件账本 `EventLog`**：Append-only JSONL 落盘（fsync）、严格 `seq`/`id` 重算完整性校验、链式前缀哈希 `computePrefixHash`、按作用域过滤读取、未换行截断尾拒绝打开及显式 `recoverTruncatedTail` 修复。
- **隐私与安全网关**：`PrivacyGate` 覆盖 API Key/Bearer/私钥块/密钥赋值/PII/高熵串检测，支持 `rehydrate` 本地无损回填与隔离 `vault` 文件（绝不进入账本与快照）；`TrustTier` 提供 16 格推翻权限矩阵、结构化失败信号判定与防注入 XML 包装。
- **包基础与自测**：Node.js ESM（`type: module`、`private: true`、零依赖、`engines.node >=22`）与 5 个对应地基测试文件。

## [规划基线] - 2026-12-26

- 编码开工前完成架构规划与基线拍板：冻结 `P-01`～`P-13`、`C-14`～`C-18` 与 `Q1`～`Q4` 推荐基线，确立 `D-09`（真实模型测试与 API 参数延后到测试阶段，当前只做本地确定性自测）以及 M0.1.1 → M0.1.2 → M0.1.3 → M0.1.4 分步交付顺序。详细规划文档索引见 `PLAN.md` 与 `docs/`。
