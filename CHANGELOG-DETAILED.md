# 详细更新日志（CHANGELOG-DETAILED）

本文件记录各里程碑版本与历史阶段的完整实现细节、模块清单、接口与契约行为。若只需快速浏览每次版本更新的要点，请见 [`CHANGELOG.md`](CHANGELOG.md)。

本仓库为纯实验线：不发布正式 GitHub Release 或 npm 软件包；版本以里程碑编号与对应 Git 标签标识。格式参考 Keep a Changelog 的版本分节习惯。

## [M0.1.6-4] - 2027-01-01

- 阶段状态：极简收敛里程碑落地（本地提交、未打 Git 标签、未推送远端）。全部为确定性 mock/offline 工程验证，默认主干行为零变化，不构成机制效力或 Gate 0.1 通过证明。

### FOK 校准与弃答收益（EXP-10）

- `src/workspace/fok.js`：新增 `FOK_CALIBRATION_SCHEMA='fok-calibration/v1'`、`FOK_CALIBRATION_REPORT_SCHEMA='fok-calibration-report/v1'`、`FOK_ABSTENTION_POLICY`（`fok-abstention/v1`、`rewardCorrect=1`、`costWrong=2`、`costAbstain=0`、`binCount=10`）；`computeFokCalibration` 输出等宽 10 箱可靠性曲线、均值置信/均值准确、ECE 与 Brier；`resolveFokAbstentionThreshold` 按成本矩阵推导阈值（默认 `0.6667`）；`computeFokAbstention` 输出覆盖率、弃答率、已答准确率、过度弃答率、策略效用、全答效用与弃答收益；`evaluateFokCalibration` 组合两者。样本标签仅进入离线评估器，`computeFokSignals` 不读取。
- `src/index.js`：导出上述 FOK 校准/弃答 API。

### 完整 MMR 瞬时侧抑制（EXP-17）

- `src/experimental/lateral-inhibition.js`（新建）：`LATERAL_INHIBITION_SCHEMA='lateral-inhibition/v1'`、`LATERAL_INHIBITION_DEFAULTS={lambda:0.7, inhibitThreshold:0.35, duplicateThreshold:0.9}`；`computeLateralSimilarity` 在纯文本对上退化为 token Jaccard，候选双方同时带 `sparseKeys`/显式 `key=value` 时按可用权重叠加；`isConstraintProtected` 保护 `SYSTEM_REDLINE`、`kind=redline`、显式 `protected` 与含禁止/必须/红线等词的 `USER_VERIFIED` 候选；`arbitrateLateralInhibition` 执行阈值化侧抑制、重复抑制与确定性排序，返回 `selected/suppressed/stats` 冻结新对象，不修改输入。
- `src/experimental/online-write-side.js`：新增 `lateralInhibitionEnabled=false` 与 `mmrInhibitThreshold=0.35` 选项与校验；关闭时走原 legacy MMR 分支，统计字段不增加；开启时委托 `arbitrateLateralInhibition`，返回 `lateralRank/lateralScore/lateralMaxSimilarity/lateralInhibition/lateralProtected` 与兼容 `mmrRank/mmrScore/mmrMaxSimilarity`，`stats.onlineWriteSide.mmr` 增加 `mode='thresholded_lateral_inhibition'`、`inhibitThreshold`、`lateralInhibition`。`src/index.js` 导出侧抑制 API。

### memory-event/v1 多 Agent / 双时间字段预留

- `src/schema/event.js`：新增 `ACTOR_ROLES`、`EVENT_VISIBILITIES`、`CONSENT_DOMAINS`、`EVENT_EXTENSION_FIELDS`（10 项）；`DRAFT_FIELDS` 加入 `actorId/actorRole/sessionId/parentSessionId/visibility/leaseId/causalParents/consentDomain/eventTime/ingestTime`；`normalizeEventDraft(input, {previousEventId})` 给出确定性默认值（`default_agent/lead_agent/s_0/null/team_shared/null/[]/local_only/occurred||recorded/recorded`）并校验枚举、非空字符串、ISO 与排序去重字符串数组。
- `src/store/event-log.js`：维护 `lastEventId`；`append` 传入 `previousEventId` 使缺省 `causalParents=[上一事件 ID]`（首事件 `[]`），`verifyIntegrity` 同步更新。
- `src/runtime.js`：`PUSH_TURN_KEYS` 接收扩展字段并在 `pushTurn` 透传；默认行为与派生状态不变。
- 兼容边界：旧账本行可缺少全部扩展字段，`assertMemoryEvent` 仍通过且不重写旧字节；新事件持久化默认值。仅预留 schema 与持久化契约，未实现可见性过滤、任务租约、团队视图或同意域导出控制。

### 治理、测试与验收

- `src/governance/experiments.js`：`EXP-10`、`EXP-17` 状态 `planned → completed_offline`，reviewNote 写明 M0.1.6-4 工程量级与诚实边界；`tests/governance.test.js` 增加对应状态断言。
- `harness/scenario-runner.js`：当探针上下文存在 `audit.fok` 时，在 grade 上附加只读 `fokScore/fokBand`，供隐藏集离线校准配对；默认臂无 FOK 审计时字段不出现。
- `scripts/check-governance.mjs`：里程碑与 mock 版本更新为 `M0.1.6-4`/`0.1.6-4`，运行指纹变为 `R:e05888fa`；`D:76bb6325`、`E(B2.1/S1.4)`、`L1.0`、`K1.0` 与 12 profiles 不变。
- `eval/LOCKFILE.sha256`：因 `harness/scenario-runner.js` 与 `src/governance/experiments.js` 变更按流程重签，仍覆盖 38 文件。
- 新增 `scripts/run-acceptance-m0-1-6-4.js`：固定虚拟时间 `2027-01-01T00:00:00.000Z`、fetch 守卫、产出 `eval/reports/m0-1-6-4-acceptance.json/.md`；检查锁、隐藏 FOK 校准可复现、弃答阈值、dual-view 侧抑制只读/约束保护/opt-in 边界、事件字段旧账本兼容与确定性重放、默认自检回归与零网络，共 10 项。
- 新增 `tests/m0164-convergence.test.js`（5 用例）：字段默认值/校验与旧账本字节/重放哈希兼容；FOK 手算 ECE/Brier/弃答收益；侧抑制重复/保护/近邻降权/输入只读；online write-side legacy/full 边界；runtime 扩展字段透传与重放。新增 `docs/24-m0164-acceptance.md`，同步 `docs/18`、`docs/21`、`PLAN.md`、`README.md`。

### 验证（mock/offline，仅工程事实）

- `npm test`：33 个测试文件、172 个用例全过。
- `npm run governance:check`：12 profiles、30 EXP（completed 2、completed_offline 11、deferred 7、dropped 7、planned 3）、八池不相交；`manifest L1.0 | D:76bb6325 | K1.0 | E(B2.1/S1.4) | R:e05888fa`。
- `node scripts/run-acceptance-m0-1-6-4.js`：10/10 通过，`fetchAttempts=0`；隐藏 FOK ECE `0.2896`、Brier `0.1817`、阈值 `0.6667`、覆盖 `0.1429`、过度弃答 `0.5`、弃答收益 `72`、重复签名 `cb11a5a2498ef56c`；dual-view 派生候选 3 实例 20 候选，legacy/full 保留 20、full 受抑 9、排名变化 8、保护红线 2/2、查询只读全过；旧形状账本读取与字节不变通过；默认 `selfcheck:mock` 68/516/7588/29、`Neuro-Exp` 1004/1044。
- 诚实限制：FOK 未校准良好（ECE 偏高、覆盖仅 8/56、过度弃答 50%），弃答收益依赖成本矩阵，不能外推；侧抑制未做多信号权重消融与 Top-K 新头对头，dual-view 实际候选无完全重复项，完整重复抑制由微夹具与单测覆盖；`E` 未升版，mock/离线结果不构成机制效力或 Gate 0.1 通过证明。

## [M0.1.6-3] - 2026-12-31

- 阶段状态：止血与验收底座落地（本地提交、未打 Git 标签、未推送远端）。全部为确定性 mock/offline 工程验证，默认主干行为零变化，新能力均为 opt-in 实验臂或本地校验脚本，不构成机制效力或 Gate 0.1 通过证明。

### 验收底座与基线

- `harness/baselines/bm25-state-table.js`（新建）：`createBaselineB3`，108 行（上限 150）；按 `project|branch|perspective` 三元组精确分桶；StateTable 只对非 `external`/非 `untrusted` 观测做 assignment last-write-wins；桶内 BM25 topK 8 归一化；最近 6 轮感官缓冲；预算内贪心装入；`onToolResult` 使用合法 `trustTier: USER_VERIFIED`。
- `harness/scenario-runner.js`：新增 `STRONG_BASELINE_ARM_IDS=['Baseline-B3']`、`M0163_ARM_IDS=['Exp-StructuralBridge','Exp-StructuralBridge-Placebo','Exp-EncodingSpecificity','Exp-EncodingSpecificity-Placebo','Exp-OnlineWriteSide']`；`BASE_ARM_IDS` 7 臂原样保留；`createDriver` 与 `BaselineArmDriver.buildProbeContext` 传入 branch/perspective 并支持 B3 驱动；`NeuroArmDriver` 接入结构/编码模块实例与三 runtime flags。
- `eval/hidden/manifest.json`（新建）：定义隐藏集 `structural-hard`（`seed_base=33000`、`count=8`、生成器 `scenarios/s3-structural-hard/generator.js`、池 `semantic-bridge`）与 `online-write-side`（dual-view 池、每族 2 个、预算 2048）。
- `scripts/check-eval-lock.js`（新建）：生成与校验 `eval/LOCKFILE.sha256`（38 文件：`eval/hidden/**`、`harness/**/*.js`、`scenarios/**/*.js`、`profiles/*.json`、`src/governance/seeds.js`、`src/governance/experiments.js`、三个新脚本）；校验缺失、哈希不匹配与意外新增；`--write` 重签。锁是本地 tamper-evident，不是访问控制。
- `scripts/run-mutation-tests.js`（新建）：5 类×2=10 个精确单点源码变异，复制仓库到临时目录（跳过 `.git`/`node_modules`/`bench/results/local`/`eval/reports`），逐个以 `node --test <testFile>` 非零退出判定捕获；目录单测校验每个目标字符串在源码中唯一出现。10/10 捕获。
- `scripts/run-acceptance-m0-1-6-3.js`（新建）：固定虚拟时间 `2026-01-01T00:00:00.000Z`、安装临时 fetch 守卫、报告无墙钟字段；产出 `eval/reports/m0-1-6-3-acceptance.json` / `.md`；支持 `--out-json`/`--out-md`/`--skip-selfcheck`/`--skip-lock`/`--concurrency`（跳过项报告显示 `SKIPPED`，`allPassed` 仅对未跳过检查判定通过并保留跳过标记）；检查项包括锁校验、B3 行数≤150 与重复运行确定性、变异 10/10、隐藏 Structural-Hard 8 实例×6 臂、公开 S3 hard 8 实例×5 臂边界、dual-view 独立池 B=2048 `Baseline-B3` vs `Exp-OnlineWriteSide`、硬卸载回归、默认 `run-mock-selfcheck.mjs` 摘要解析（期望 68 实例 / 516 臂 / 7588 探针 / 29 不变量 / Neuro-Exp 1004/1044 / fetch 0）与零网络 fetch 断言。

### S3 Structural-Hard 与结构桥接

- `scenarios/s3-structural-hard/generator.js`（新建，隐藏、不加入 `scenarios/index.js`）：`generateS3StructuralHardScenario`、`generateS3StructuralHardBatch`、`S3_STRUCTURAL_HARD_SEED_BASE=33000`、`S3_STRUCTURAL_HARD_DEFAULT_COUNT=8`；单实例 22 步 / 7 eval probes（2 pre_failure + 5 post_failure）；金线索与失败共享 `task:relay_recheck_sr_<seed>`、`stage:post_check`、`tool:relayctl`，诱饵只共享 `tool:relayctl`；`ground_truth_meta.hard_kind='structural'`、`expected_rule_retro_promotes_clue:false`。
- `src/experimental/structural-bridge.js`（新建）：`STRUCTURAL_BRIDGE_SCHEMA='structural-bridge/v1'`、`CONTROLLED_STRUCTURAL_PREFIXES=['task:','stage:','tool:','action:']`、`extractControlledStructuralSlots`（仅四类前缀且后缀非空）；`createPatternCompleter` / `createEncodingSpecificityMatcher` 共享 `buildModule`，产出 `propose_candidate_injection`（`bridgeDepth:2`、`queryTimePromotion:true`、`priorScore01=min(0.8,0.55+0.05*shared.length)`）；比较 `PatternSeparator` 的 `contextKey`（scope triple），`EncodingSpecificityMatcher` 额外要求 `Math.floor(ms/3600000)` 时间桶相等；`scrambleSignature:true` 将候选槽位变为 `scr_<sha256(placebo:variant:s:seq)>`；模块描述符名称为 `PatternCompleter` / `EncodingSpecificityMatcher`。
- `src/retrieve/recall.js`：`lifecycleAllowed` 仅在 `allowLatentStructuralInjection===true`、proposal `queryTimePromotion===true`、`bridgeDepth===2` 且模块名在 `{PatternCompleter, EncodingSpecificityMatcher}` 时放宽；`buildCandidateRecord` 支持 `queryPromoted`、`baseStatus`、`promotionBridgeDepth/Class/Slots/PatternSignature`；默认候选字段不增。

### 在线写侧与 SourceTag（opt-in）

- `src/experimental/online-write-side.js`（新建）：`ONLINE_WRITE_SIDE_SCHEMA='online-write-side/v1'`、`applyOnlineWriteSideToRecall` 运行 `runWriteSidePipeline`，为候选附加 `sourceTag`（`ledgerEventSourceTag`）、写侧 pattern/context/encoding 增益注记、习惯化 fold 元数据（`foldId/foldCount/foldFirstRef/foldLastRef/foldEventIds/foldProtected/foldSourceTag`）；查询时 MMR（tokenize Jaccard，默认 `lambda=0.7`、`duplicateThreshold=0.9`）抑制重复并保护红线；返回冻结新对象，原 `recallResult` 不被修改。
- `src/runtime.js`：新增封盘布尔构造旗标 `structuralBridgeEnabled`、`encodingSpecificityEnabled`、`onlineWriteSideEnabled`（默认 false、非布尔抛 `ContractValidationError`）；新增 `_scopedLedgerEvents`；`recall` 在 `onlineWriteSideEnabled` 时套查询投影；`compileFrame` 支持传入 `recallResult` 并防止重复 apply，同时透传 `mmrEnabled/mmrLambda/mmrDuplicateThreshold` 给 `recall`。
- `src/workspace/compiler.js`：条件保留并渲染 `source_tag`、`fold_id/fold_count/fold_first_ref/fold_last_ref/fold_event_ids/fold_protected`、`query_promoted/promotion_bridge_depth/promotion_bridge_class`、`mmr_rank`；检测到 online write-side 字段后按 `foldId` 分组展开，代表候选保留并标 `foldExpanded=true`、`sourceTag=foldSourceTag || 'NREM_ABSTRACT'`，多余成员移入 `staticOmitted` 并记 reason `habituation_fold_member`；`audit` 条件添加 `onlineWriteSide: {foldGroupCount, foldedMemberCount}`。默认 MMR 开启时重复项已在 recall 去重，通常只剩 1 个 fold 成员；`mmrEnabled:false` 时单测验证 `foldGroupCount===1`、`foldedMemberCount===1`、XML 含 `fold_id/fold_count="2"/fold_first_ref/fold_last_ref/source_tag` 且省略项含 `habituation_fold_member`。

### 治理、测试与文档

- `src/governance/profiles.js`：`RUNTIME_KEYS` 加入三旗标；trunk 校验要求三者均 false；`profileToRuntimeOptions` 返回新增布尔默认 false；新增 `profileToRuntimeFlags`（仅对 true 旗标条件展开以保持旧 profile flags 指纹）；新增 5 个 profile（`exp-structural-bridge.json`、`exp-structural-bridge-placebo.json`、`exp-encoding-specificity.json`、`exp-encoding-specificity-placebo.json`、`exp-online-write-side.json`），总 profile 数 7 → 12。
- `src/governance/experiments.js`：`EXP-09`、`EXP-15` 状态 `planned → completed_offline`（reviewNote 注明 M0.1.6-3 opt-in + mock/离线工程量级，不构成机制效力或 Gate 0.1 证明）；`src/index.js` 导出 structural-bridge 与 online-write-side 新 API；`scripts/check-governance.mjs` 里程碑更新为 `M0.1.6-3` / mock 版本 `0.1.6-3`；`package.json` 新增 `eval:lock`、`eval:lock:write`、`mutation:check`、`acceptance:check`。
- 新增 `tests/m0163-experimental.test.js`（8 用例：B3 行数/scope/预算、受控 slots、PatternCompleter 两跳/失败前不提升/placebo/跨 scope、EncodingSpecificity 时间桶/placebo、runtime 结构桥提升不改 derived hash + replay 一致、online write-side SourceTag/fold/MMR/输入不变、`compileFrame({mmrEnabled:false})` fold 展开与 audit/omitted、默认 runtime 无新字段）；新增 `tests/m0163-lock-and-mutation.test.js`（4 用例：arms opt-in、隐藏生成器确定性/不在 public index、锁覆盖与校验、变异目录 10 条/5 类/唯一目标字符串/测试文件存在）；`tests/governance.test.js` 更新 profiles 数 7→12、EXP-09/15 状态、新增旗标/模块/trunk 拒绝断言并补齐 `profileToRuntimeFlags` import。
- 新增 `docs/22-m0163-acceptance.md`（含 mermaid 架构图、实测、E 不升版决策与诚实边界）；同步 `PLAN.md`、`README.md`、`docs/10-chronicle-matrix-governance.md`、`docs/21-biomimetic-mechanism-map.md`、`CHANGELOG.md`、`CHANGELOG-DETAILED.md`。

### 验证（mock/offline，仅工程事实）

- `npm test`：卫生门禁 114 文件通过；`governance:check` 12 profiles、30 EXP（completed 2、completed_offline 9、planned 5、deferred 7、dropped 7）、8 池互不相交、manifest `L1.0 | D:76bb6325 | K1.0 | E(B2.1/S1.4) | R:785c8d99`；32 个测试文件 167 用例全过。
- `node scripts/run-acceptance-m0-1-6-3.js --concurrency 6`：12/12 检查通过。锁 38 文件 verified；B3 108 行且两次签名 `cc2ecf87077b06001f764cbbc571d2f4d5250058e5ea9757eee643d9a69af55c` 一致；变异 10/10；隐藏 Structural-Hard（seedBase=33000，n=8，56 probes/臂）`Baseline-B3` 48/56（pre 8/16、post 40/40）、`Neuro-Exp` 16/56、`Exp-StructuralBridge` 56/56、`Exp-StructuralBridge-Placebo` 16/56、`Exp-EncodingSpecificity` 56/56、`Exp-EncodingSpecificity-Placebo` 16/56（结构/编码 vs B3 与 vs 安慰剂均 8 wins/0 losses/0 ties，`p=0.007813`）；公开 Semantic-Hard 8×5 臂中结构臂 `post_failure` 0/40；dual-view B=2048 `Exp-OnlineWriteSide` 120/144、promptTokens 323,741 vs `Baseline-B3` 108/144、391,273（比值 0.827404），预算违规与 replay 不一致均 0；硬卸载回归 7 项全 true；默认 `selfcheck:mock` 68 实例 / 516 臂 / 7588 探针 / 29 不变量、`Neuro-Exp` 1004/1044、`fetch` 0。

### 诚实限制

- 隐藏集锁为本地防篡改，不是访问控制；报告 `eval/reports/m0-1-6-3-acceptance.json/.md` 为生成产物，不入锁。
- 隐藏集仅 8 个受控合成实例，n=8 的符号检验最小双侧 `p=0.007813` 只是描述性工程证据；Structural-Hard 的受控槽位共享是生成器刻意构造的结构锚点，公开 Semantic-Hard `post_failure` 0/40 验证边界，不能外推为语义能力。
- `Exp-OnlineWriteSide` vs `Baseline-B3` 的对照包含架构/候选生成/预算策略差异，非单一写侧投影的纯因果归因；默认 MMR 去重使编译期 fold 展开主要仅在 `mmrEnabled:false` 单测中可观察；mock 默认 token 估算器非真实 tokenizer。
- 变异测试为 5 类×2 个变异，不是 10 个独立类别；`docs/17` 所述 10 类已知 Bug 变异留待后续扩展。
- `EVAL_BENCH_VERSION='B2.1'`、`EVAL_SCORER_VERSION='S1.4'`、`EVAL_VERSION_ID='E(B2.1/S1.4)'` 未升版：默认公开基准/评分器/既有剧本/默认臂未改动，新增验收集由 manifest 与锁单独标识；若 M0.1.7 将隐藏集或 B3 纳入 Gate 0.1 主判，须先升 `E` 并重签锁。
- 全部结果来自确定性 mock 与虚拟逻辑时钟，无 API Key、无网络、无真实 LLM 调用，不构成机制效力或 Gate 0.1 通过证明。

## [2026-12-31 仿人脑机制口径写明] - 2026-12-31

- 阶段状态：规划/文档层补充（本地提交、未打 Git 标签、未推送远端）。不新增或修改运行时模块、profile、EXP 行政状态、评分器、剧本与默认臂，既有 `D`/`E` 与运行指纹不变。

### 新增/修改文件

- `docs/21-biomimetic-mechanism-map.md`（新建）：仿人脑机制地图与可证伪边界；明确“认知架构层/功能层仿生，不是神经元层仿真”；用 mermaid 认知回路图与四张状态表梳理默认在线主干、已完成离线 opt-in（写侧五模块、LSM 四层、S6 最小睡眠、`SourceTag`、`ContextCueAnchor`、`Exp-Reconsolidate`）、planned/deferred（编码特异性、模式补全、MMR、FOK 校准、熟悉感双轨、间隔调度、重构性回忆、再巩固索引、ATMS、程序性微技能、多视角等）与 dropped 条目；给出仿生模块准入/汇报口径与“不是仿生”的工程底座清单。
- `PLAN.md`：新增 1.3 节“仿人脑定位（先看这一节）”与 2.5 节“仿人脑机制现状（摘要；完整映射见 docs/21）”；第 11 节文档地图加入 `docs/21`，沿革记录 2026-12-31 仿人脑机制口径写明（未追加修订节）。
- `README.md`：开篇定位补“认知架构层仿生，不是神经元层仿真”；新增“仿人脑机制（当前口径，详见 docs/21）”小节与文档索引条目。
- `CHANGELOG.md`、`CHANGELOG-DETAILED.md`：顶部新增本次文档口径条目。

### 验证（文档/治理层）

- 仅文档变更，不触及运行时源码、评分器、剧本、默认臂与既有 `D`/`E`；`npm test` 确认卫生门禁、治理检查与 30 个测试文件 155 用例基线不变。
- 仿生机制状态均沿用既有 `EXP` 注册表（30 EXP：completed 2、completed_offline 7、planned 7、deferred 7、dropped 7），未新增或变更实验状态；mock/离线结果仍不构成机制效力或 Gate 0.1 通过证明。

## [2026-12-31 组件命名与独立升级设计定稿] - 2026-12-31

- 阶段状态：治理/文档层定稿（本地提交、未打 Git 标签、未推送远端）。不新增或修改运行时模块、profile、EXP 行政状态、评分器、剧本与默认臂，既有 `D`/`E` 与运行指纹不变。

### 新增/修改文件

- `docs/20-component-naming-versioning.md`（新建）：组件命名与独立升级治理定稿；复用 RFC-15 `<namespace>/<name>@<MAJOR>.<MINOR>.<PATCH>` 唯一规范主键，保留 `write`/`recall`/`workspace`/`sleep`/`eval`/`baseline`/`gate`/`adapter` 八个当前命名空间，登记现有与 0.1.x 计划组件（含改名 `write/prediction_error_gain`、`write/habituation_fold`、`sleep/offline_consolidation`、`workspace/reconsolidation_proposer`、`recall/offline_lexical_hash_provider`）；生命周期收敛为 `alpha→beta→rc→stable` 四阶段，`canary` 仅指受限 opt-in 实验臂回归；状态与 stage 正交；不新增 `components.lock.json`；版本升级、合并 main、默认启用三动作解耦；派生组件进 `D_root`，`eval`/`baseline`/影响评分的 `gate` 只记 `runManifest.evalComponents`，其改动必须升 `E` 并重签 `eval/LOCKFILE.sha256`；`deferred`/0.2 冻结/`dropped` 条目不预分配组件 ID；0.1.x 模块在 Gate 0.1 前保持 `0.x.y`。
- `docs/10-chronicle-matrix-governance.md`：模块命名规则改为指向 `docs/20`，旧 `mod.*` 降为历史别名并保留 `ContextCueAnchor` 映射示例，运行期 `name` 不变。
- `PLAN.md`：第 5 节新增组件命名与独立升级治理摘要，第 11 节更新文档地图与 2026-12-31 组件命名设计沿革（未追加修订节）。
- `README.md`、`CHANGELOG.md`：同步文档索引与治理层更新摘要。

### 验证（文档/治理层）

- 仅文档变更，不触及运行时源码、评分器、剧本、默认臂与既有 `D`/`E`；后续运行 `npm test` 确认卫生门禁、治理检查与既有测试基线不变。
- 组件注册表机检、`governance:check` 集成与 `runManifest.components`/`evalComponents` 字段实现排在 M0.1.6-3 验收底座之后或同步收口，本轮不声称已实现。

## [2026-12-31 红队评审采纳] - 2026-12-31

- 阶段状态：外部红队评审（反塑料校准与收敛）的规划/治理层采纳（本地提交、未打 Git 标签、未推送远端）。本轮为纯规划/治理层，不新增或修改运行时模块、评分器、剧本与默认臂，既有 `D`/`E` 与运行指纹不变。

### 新增/修改文件

- `references/2026-12-31-gemini-redteam-review.md`（新建）：外部红队评审原文存档（Blunt Verdict、护城河/失败风险评估、反塑料校准与验收、自校验、多 Agent 事件预留、Skydive/世界模型边界、仿生/其他记忆模型、PLAN 修改与两周行动）。
- `docs/17-anti-plastic-calibration.md`（新建）：五层评测矩阵（L1 工程不变量 / L2 确定性合成 / L3 隐藏留出 / L4 真实模型离线 Gate 0.1 / L5 真实任务端到端 0.2 前置 Gate）、B1–B5 强基线（含最危险的 B3 `BM25+StateTable`）、四项反作弊铁律（安慰剂、LOO、统计与样本量、Top-10 失败案例）、自校验边界、实现者/验收者隔离与当前落地状态。
- `docs/18-multi-agent-event-reservation.md`（新建）：`memory-event/v1` 可选预留字段（`actorId/actorRole`、`sessionId/parentSessionId`、`visibility`、`leaseId`、`causalParents`、`consentDomain`）与双时间字段（`validFrom/validTo/eventTime/ingestTime`）、四层可见性边界（私有 L0 / Lease 共享 L1 / 团队规范 L3）、集体幻觉防火墙（同一 `originEventId` 复述权重恒为 1）、Handoff 胶囊与 0.2 评测方向。
- `docs/19-rfc-12-computer-use-boundary.md`（新建）：RFC-12 修正案；核实 Skydive 为 ChatGPT 桌面端封闭产品、无对外流式钩子 API，不实现 `SkydiveBridgeAdapter`；定义连续视频/音频流永不进 WAL、仅写离散语义边界事件、关键帧/UI 树进 TTL BlobStore 只存 `obs_ref`、新增低信任标注 `UNTRUSTED_SCREEN_OBS`（禁止屏幕文本晋升为指令或 `HabitPolicy`）、三道入口压缩闸与 5 个前瞻抽象。
- `PLAN.md`：新增 2.4 评审采纳结论；1.2 新增“先证伪后扩展”硬约束；3.2/3.6–3.8 更新为 0.1.x 活跃子集、5+1 原语、两个工程开关 `retrievalBreadth`/`conflictStrictness`、固定 S6 批次；4 节重写为裁剪后模块矩阵与冻结清单；5 节补齐反塑料校准/强基线/自校验边界；6 节重排 M0.1.6-3（止血与验收底座）、M0.1.6-4（FOK 校准 + MMR + 事件字段预留）、M0.1.7（第一轮真实 LLM 评测，原 M0.1.8 前移）、M0.1.8（条件补强）；7 节补两条反塑料 Kill Criteria；8/9/10/11 节同步契约、风险、Q3/Q4/Q5/Q7/Q8 拍板、沿革与 E 回复采纳映射（未追加修订节）。
- `src/governance/experiments.js`：`RAW_EXPERIMENT_REGISTRY` 经 `withAcceptanceFields` 导出 `EXPERIMENT_REGISTRY`，全部 EXP 补齐 `strongBaselineTarget`/`placeboControl`/`killCriteria`；EXP-09/15 限定 Structural-Hard（M0.1.6-3）；EXP-10/17 收敛 M0.1.6-4；EXP-11/12 延后至 M0.1.8-conditional；EXP-14/16/18 延后 post-Gate-0.1；EXP-19/22 延后 0.2；EXP-21 与 EXP-25～30 改 `dropped`。
- `scripts/check-governance.mjs`：新增验收字段缺失即失败校验与 EXP 状态计数输出。
- `tests/governance.test.js`：补充验收字段断言与 EXP-21/25/30 `dropped`、EXP-09 `planned` 断言。
- `docs/10-chronicle-matrix-governance.md`：附录 B 全表同步评审后状态、里程碑与验收字段规则。
- `docs/13-architecture-v3-ecosystem-v4-expansion.md`：顶部新增 2026-12-31 生效覆盖说明，标注其为历史设计依据。
- `README.md`：更新阶段说明、PLAN/文档索引、评审采纳进度条目、尚未实现列表与 governance 命令说明。

### 验证（静态/治理层）

- `npm test`：卫生门禁 105 文件通过；`governance:check` 7 profiles / 30 EXP（completed 2、completed_offline 7、planned 7、deferred 7、dropped 7）/ 八池不相交 / manifest `L1.0 | D:6d63c1a7 | K1.0 | E(B2.1/S1.4) | R:b0f3808d`；30 个测试文件 155 用例全过。
- 未新增运行时实现，未执行真实模型评测。

### 诚实限制

- 本轮只完成评审采纳、规划裁剪与治理字段校验；B3 强基线、安慰剂对照框架、隐藏集锁、变异测试、M0.1.6-3/4 运行时、多 Agent 同步与真实模型评测均未实现。
- `EXP-21`、`EXP-25`～`EXP-30` 的 `dropped` 状态仅表示注册表历史与不再排期，不代表已实现或已删除历史记录；`deferred` 条目同理。
- mock/离线结果仍只证明工程事实，不构成机制效力或 Gate 0.1 通过证明。

## [M0.1.6-2] - 2026-12-30

- 阶段状态：写入侧 opt-in 离线基线（本地提交、未打 Git 标签、未推送远端）。默认主干、评分器、剧本与既有 `D`/`E` 计算不变；新能力未接入默认在线召回/写入路径。

### 新增/修改文件

- `src/experimental/write-side.js`（新建）：`WRITE_SIDE_CONFIG_SCHEMA`、`EVENT_BOUNDARY_SCHEMA`、`GATE_DECISION_SCHEMA`、`PATTERN_SEPARATOR_SCHEMA`、`SPACETIME_GRID_SCHEMA`、`HABITUATION_SCHEMA`、`WRITE_SIDE_PIPELINE_SCHEMA`、`DEFAULT_WRITE_SIDE_CONFIG`、`normalizeWriteSideConfig`、`extractWriteSideContext`、`EventBoundarySegmenter`/`segmentEventBlocks`、`PatternSeparator`/`injectPatternContext`、`SpacetimeGridEncoder`、`PredictionErrorGate`、`HabituationSensitizationFilter`、`computeWriteSidePipelineSummary`、`runWriteSidePipeline`。
- `src/store/lsm-layers.js`：`materializeL1` 新增 opt-in `writeSide` 参数，启用事件边界切分、`grid.episodeIndex/boundaryReasons/simHash/patternSetHash/spacetime` 与事件 `writeSide` 只读标注；默认路径保持 M0.1.6-1 行为与原哈希。
- `src/experimental/sleep-batch.js`：`runMinimalSleepCycle`、`LsmSnapshotManager`、`rebuildLsmSnapshot` 新增 `writeSide` 透传参数（默认 `null`）。
- `src/index.js`：导出写入侧全部公开 API。
- `src/governance/experiments.js`：`EXP-08`、`EXP-13` 状态更新为 `completed_offline`，里程碑 `M0.1.6-2`。
- `scripts/check-governance.mjs`：manifest 里程碑/版本更新为 `M0.1.6-2`。
- `scripts/run-dual-view-ablation.mjs`：升级为 LSM 快照 + 写侧成对诊断（`scenarioToContextLedger` 按 `context_env` 区分 context；`pairSignatureStats` 统计跨语境/同语境签名碰撞成对指标；`buildWriteSideDiagnostics` 检查事件保留、门控不阻断、折叠首末引用、写侧 L1/快照重放与只读；不变量从 6 项扩到 12 项；schema `neuro-dual-view-writeside-contrast/v2`）。
- `tests/write-side.test.js`（新建，9 用例）：EventBoundarySegmenter 确定性/边界原因；SpacetimeGridEncoder 坐标；PatternSeparator 跨语境签名/注入幂等；PredictionErrorGate 只调 `encoding_gain` 且 ledger append 永不丢失（Kill 回归）；HabituationSensitizationFilter 折叠计数/首末引用/保护信号敏感化/只读；runWriteSidePipeline 确定性/纯函数/零漏记；materializeL1 写侧 opt-in 与默认不变；LsmSnapshotManager 写侧快照重放一致/有效/账本只读；默认 trunk 运行时行为与账本不变。
- `docs/16-write-side-encoding.md`（新建）：五类模块契约、Kill 回归口径、opt-in L1/快照接线、测试映射、dual-view mock 实测与诚实限制（含 mermaid 图）。
- `docs/14-rfc-14-lsm-four-layer.md`：L1 切分规则说明默认 scope-run 保留、`writeSide` opt-in 启用 `EventBoundarySegmenter`。
- `docs/10-chronicle-matrix-governance.md`：附录 B `EXP-08`/`EXP-13` 更新为 `completed_offline`。
- `PLAN.md`：第 2 节 M0.1.6-2 交付/基线、第 6 节当前位置推进到 M0.1.6-3、第 10 节 Q6 按硬约束落地、第 11 节沿革与文档地图更新。
- `README.md`、`CHANGELOG.md`、`CHANGELOG-DETAILED.md`：进度、文档索引、命令、实测摘要与诚实限制同步。

### 验证（mock/离线）

- `npm test`：卫生门禁通过；`governance:check` 7 profiles / 30 EXP / 八池不相交，manifest `L1.0 | D:6d63c1a7 | K1.0 | E(B2.1/S1.4) | R:b0f3808d`；30 个测试文件 155 用例全过。
- `npm run selfcheck:mock`：与 M0.1.6-1 一致（68 实例 / 516 臂 / 7588 探针、29/29 不变量、`fetch` 拦截 0、`Neuro-Exp` 1004/1044）。
- `npm run struct:ablation`：与 M0.1.6-1 一致（19/19 不变量、四臂通过数不变）。
- `npm run dualview:ablation`（默认 12 实例）：`Neuro-Exp` 134/144（93.1%）；写侧事件保留 244/244、门控阻断 0、关键事实漏记 0、折叠组 22（首末引用全部匹配）、跨语境签名碰撞率 0.25 -> 0（40 对可配对中 10 -> 0）、同语境碰撞率 0.05 -> 0.05（200 对中 10 -> 10）、写侧 L1/快照重放一致/有效/账本只读 12/12；工程不变量 12/12；`fetch` 拦截 0；在线召回行为差 0pp。
- 诚实限制：上述结果仅证明确定性、接口结构（门控不阻断/不删除）、折叠指针保留、opt-in 快照重放与签名级离线代理指标成立；不证明真实模型或在线召回收益、机制效力或 Gate 0.1 通过。

## [M0.1.6-1] - 2026-12-30

- 阶段状态：RFC-14 LSM 四层温冷物化、RFC-15 分层 Merkle 派生指纹、S6 最小睡眠闭环与 `SourceTag` 原语的离线基线，本地提交、未打 Git 标签、未推送远端。默认主干、评分器、剧本与既有 `D`/`E` 计算不变。
- 边界：LSM/S6 为独立 opt-in 离线模块，未接入 `MemoryRuntime` 默认路径或 `harness` 默认臂；`EXP-07` 为 `completed_offline`，`EXP-08`～`EXP-30` 仍 `planned`；RFC-16/K1.1 未拍板；mock/离线结果不构成机制效力或 Gate 0.1 通过证明。

### 新增/修改文件

- `docs/14-rfc-14-lsm-four-layer.md`（新建）：RFC-14 提案与实施基线；四层模型（L0 瞬时 MemTable、L1 情景块 + 网格、L2 NREM 折叠/REM 桥接/正向资格迹归因、L3 图式/ATMS 依据/视角水位）、内容寻址快照头 `(L, D, K, sleep_epoch)`、原子切换与失效原因码、S6 调度公式与预算、兼容/迁移/硬卸载语义、验收测试映射。
- `docs/15-rfc-15-layered-merkle.md`（新建）：RFC-15 提案与实施基线；`subsystem/module@semver` 引用、PATCH/MINOR/MAJOR 层刷新规则、`computeLayerFingerprint`、`D_root = sha256(D_L1|D_L2|D_L3|D_cartridge)`、扁平 `D` 不变、兼容/硬卸载/验收口径。
- `src/experimental/source-tag.js`（新建）：`SOURCE_TAGS`/`SOURCE_TAG_RANK`/`isSourceTag`/`assertSourceTag`/`canDowngradeSourceTag`/`assertSourceTagDowngrade`/`downgradeSourceTag`/`capSourceTag`/`combineSourceTags`/`deriveSourceTag`/`ledgerEventSourceTag`/`assertNoSourceUpgrade`。只允许保持或降低血缘，顶层 `USER_VERIFIED`/`DIRECT_LEDGER` 之间不互转。
- `src/governance/layered-merkle.js`（新建）：`parseModuleRef`/`formatModuleRef`/`classifyModuleVersionBump`/`affectedLayersForBump`/`computeLayerFingerprint`/`computeLayeredMerkleRoot`/`buildLayeredDerivation`。
- `src/store/lsm-layers.js`（新建）：`materializeL1`（同 scope 连续事件块、`blockId`、`seqRange`、`grid`、事件记录与过滤后的 `derivedTags`）、`computeL1Hash`/`listL1Events`、`buildNremFolds`（计数、首末引用、事件指针、逐 sparse key 折叠）、`buildRemBridges`（同 scope 不同块共享 sparseKeys）、`buildEligibilityAttributions`（结构化 `outcome=success` 正向归因，`traceWeight ∈ (0,1]`）、`buildL2`/`computeL2Hash`、`buildL3`/`computeL3Hash`（图式节点 `derivedDefaults: []`、ATMS 依据、视角水位）、`buildL0MemTable`/`clearL0MemTable`。
- `src/experimental/sleep-batch.js`（新建）：`DEFAULT_SLEEP_BUDGETS`/`normalizeSleepBudgets`（拒绝非零 `mainModelCalls` 与 `maxTestRunnerCallsPerSample`）、`scheduleSpacingPriority`、`runMinimalSleepCycle`、`LsmSnapshotManager`（`buildCandidate`/`refresh` 原子切换/`checkActiveValidity`/`validateSnapshot`/`createL0MemTable`）、`rebuildLsmSnapshot`（先按 `excludeDerivedBy` 过滤模块与 tag，再重建派生与 L1–L3）。
- `src/index.js`：导出 `source-tag.js`、`layered-merkle.js`、`lsm-layers.js`、`sleep-batch.js` 全部公开 API。
- `src/governance/experiments.js`：`EXP-07` 名称/假设/指标/停止条件更新为 LSM 四层 + S6 + SourceTag，状态 `completed_offline`，里程碑 `M0.1.6-1`。
- `scripts/check-governance.mjs`：manifest 里程碑/版本更新为 `M0.1.6-1`。
- `scripts/run-dual-view-ablation.mjs`（新建）+ `package.json` 新增 `dualview:ablation`：在独立 `dual-view` 种子池上运行 `Neuro-Exp`（mock），并从同池剧本重建确定性账本执行 LSM/S6 快照诊断，输出 `summary.json`/`summary.md` 与 6 项工程不变量。
- `tests/lsm-sleep.test.js`（新建，10 用例）：SourceTag 偏序与封顶；RFC-15 引用/变更规则/层指纹/Merkle 根/扁平 `D` 不变；L1 重放确定与只读；S6 确定性/预算/预算截断/SourceTag 降级/仅正向归因；L0 瞬时与清空；快照头字段、内容地址、原子切换（失败不切换、epoch 递增）；失效检测（账本增长、版本漂移、层/头篡改、重建恢复）；硬卸载层哈希与快照哈希等同从未安装；L2/L3 跨重建稳定且预算变化不改 L1；默认主干运行时行为不变与账本只读。
- `docs/10-chronicle-matrix-governance.md`：附录 B `EXP-07` 更新为 `completed_offline` 并注明 RFC-14/15 文档。
- `PLAN.md`：第 2 节补 M0.1.6-1 交付与基线，第 6 节当前进度推进到 M0.1.6-2，第 10 节 Q1/Q2 标记拍板，第 11 节记录沿革。
- `README.md`、`CHANGELOG.md`、`CHANGELOG-DETAILED.md`：进度、文档索引、命令、实测摘要与诚实限制同步。

### 验证（mock/离线）

- `npm test`：卫生门禁通过；`governance:check` 7 profiles / 30 EXP / 八池不相交，manifest `L1.0 | D:6d63c1a7 | K1.0 | E(B2.1/S1.4) | R:a7af5809`；29 个测试文件 146 用例全过。
- `npm run selfcheck:mock`：68 实例 / 516 臂 / 7588 探针、29/29 不变量、`fetch` 拦截 0、`Neuro-Exp` 1004/1044（S3 standard 12/12、hard 0/8），与 M0.1.6-0 一致。
- `npm run struct:ablation`：19/19 不变量、四臂通过数不变（`Neuro-Exp`/`Exp-CueAnchor`/`Exp-Reconsolidate` 1004/1044，`Exp-OpenEffect` 1044/1044，`S3 hard post_failure 0/40 -> 40/40`）。
- `npm run dualview:ablation`（默认 `--instances 2`）：12 实例（S1/S2/X1/X2 各 2，S3 standard 2 + hard 2），`Neuro-Exp` 134/144（93.1%，S3 hard 2/7×2）；快照诊断 12/12 重放一致、12/12 有效、12/12 账本只读；6/6 不变量；`fetch` 拦截 0；因不改变在线召回，双视图/主干召回行为差 0pp。
- 诚实限制：以上只证明工程接线、确定性重放、原子切换/失效检测、预算约束、只降不升血缘与默认主干不变；快照不改变通过率，不构成任何召回收益、机制效力或 Gate 0.1 通过证据。

## [M0.1.6-0] - 2026-12-30

- 阶段状态：架构方向 v3、场景卡带生态与 v4 扩展采纳，本地提交、未打 Git 标签、未推送远端。纯规划/治理层，未实现新模块；默认主干算法、评分器、剧本与 `D`/`E` 计算不变。
- 边界：`EXP-13`～`EXP-30` 全部 `planned`；RFC-14（LSM 四层）、RFC-15（分层 Merkle `D_root`）、RFC-16（卡带与 `C` 维）、K1.1（`CounterfactualBranch`/`ControlIntent`）均为未拍板提案；新增种子池仅登记与不相交校验。

### 新增/修改文件

- `docs/13-architecture-v3-ecosystem-v4-expansion.md`（新建）：回复 C/D 采纳总表（含我方约束）、LSM 四层内核总图（mermaid）、v4 五个扩展方向、子系统硬协议增补（反事实隔离锁、控制意图仲裁锁）、治理接入、修订路线（mermaid timeline）、新押注/陷阱与待拍板 Q1–Q5。
- `src/governance/experiments.js`：新增 `EXP-13`（时空网格/习惯化）、`EXP-14`（双轨召回）、`EXP-15`（编码特异性）、`EXP-16`（来源监控/免疫）、`EXP-17`（侧抑制）、`EXP-18`（间隔/PER 调度）、`EXP-19`（图式+差量重构）、`EXP-20`（程序性微技能）、`EXP-21`（错误监控）、`EXP-22`（视角水位）、`EXP-23`（VibeCoding 卡带）、`EXP-24`（学术卡带）、`EXP-25`（稳态/负荷）、`EXP-26`（节律/微巩固）、`EXP-27`（类比迁移）、`EXP-28`（自传体自我）、`EXP-29`（分形时间索引）、`EXP-30`（元治理与封印），均含 hypothesis/primaryMetric/guardMetric/stopCondition。
- `src/governance/seeds.js`：新增 `SOURCE_IMMUNE_SEED_POOL`（15000/25000/35000/45000/45100）、`SPACING_COMPACTION_SEED_POOL`（16000/26000/36000/46000/46100）、`PROCEDURAL_HABIT_SEED_POOL`（17000/27000/37000/47000/47100）。
- `scripts/check-governance.mjs`：八池不相交校验，里程碑/版本号更新为 `M0.1.6-0`。
- `src/index.js`：导出新种子池。
- `tests/governance.test.js`：种子池用例扩为八池（含跨池 base 复用拒绝）；EXP 注册表用例断言 `>= 30` 项、`EXP-06` 为 `completed_offline`、每项含 guardMetric。
- `PLAN.md`：10.1 总图 0.1 段改为 v3/v4 描述；新增 10.2.2 修订节（v3/v4 修订点、里程碑表、0.2/0.3/0.4～1.0 增补、新增硬约束）。
- `docs/10-chronicle-matrix-governance.md`：附录 B 扩至 EXP-30 并注明 v3 对 EXP-07 的 LSM 修订。
- `docs/12-architecture-direction-v2.md`：第 3 节 ASCII 骨架图替换为 mermaid flowchart。
- `README.md`：进度行、E 种子池说明、文档索引（docs/13）、进度事实 M0.1.6-0、尚未实现清单、governance:check 描述、诚实限制第 14 条。
- `references/2026-12-30-prompt-to-gemini-architecture-v3.md`（新建）：第三轮外部咨询提示词（完整背景 + 开放任务 + mermaid 绘图要求）。
- `PLAN.md`（整体重写）：唯一当前总规划（2026-12-30 重构版，290 行），不再使用追加修订节方式；旧版完整存档为 `references/2026-12-30-plan-legacy.md`，代码注释中的 `PLAN x.y` 章节号继续指向该存档。
- `references/2026-12-30-handoff-prompt.md`（新建）：交接提示词（仓库/工作方式、当前进度、规划入口、硬约束、M0.1.6-1 下一步与禁止事项）。
- `docs/12-architecture-direction-v2.md`、`docs/13-architecture-v3-ecosystem-v4-expansion.md`：头部状态改为指向重构版 PLAN 与其继任关系。

### 验证

- `npm run governance:check`：7 profiles、30 EXP、八池不相交；manifest `L1.0 | D:6d63c1a7 | K1.0 | E(B2.1/S1.4) | R:2c458c98`。
- `npm test`：卫生门禁 97 文件通过，136 用例全过。
- 未重跑 `selfcheck:mock` / `struct:ablation`（未触碰默认臂/算法/评分器/剧本）。

## [M0.1.5-6] - 2026-12-30

- 阶段状态：向量提供器契约（`vector-provider/v1`）与架构方向 v2 收口，本地提交、未打 Git 标签、未推送远端；不改变默认主干算法、评分器、剧本与 `vectorProvider = null` 默认，不接真实模型。
- 边界：`offline-lexical-hash@0.1.0` 是词袋哈希参考实现，`semanticClaim: false`，只验证接口、重放确定性、`D` 指纹接线与 `D-09` 网络门控，不是语义嵌入；架构方向 v2 的模块全部仍为 `planned`。

### 向量提供器契约（`src/retrieve/vector-provider.js`，新建）

- 常量：`VECTOR_PROVIDER_SCHEMA = 'vector-provider/v1'`、`REFERENCE_PROVIDER_NAME = 'offline-lexical-hash'`、`REFERENCE_PROVIDER_VERSION = '0.1.0'`、`REFERENCE_PROVIDER_KIND = 'offline-lexical-hash'`、`DEFAULT_VECTOR_DIMS = 64`、`MIN_VECTOR_DIMS = 8`、`MAX_VECTOR_DIMS = 1024`。
- 描述符字段：`schema/name/version/kind/dims/costClass/network/semanticClaim`；`describeVectorProvider(provider)` 接受 `null`、字符串、`{ name, version }`、`{ descriptor }` 或实现 `getDescriptor()` 的实例，`null` 保持 `null`。
- `toDerivationProviderSpec(provider)` 返回 `{ name, version }` 或 `null`，与 `computeDerivationFingerprint` 的 `vectorProvider` 字段兼容。
- `assertOfflineVectorProvider(provider, { allowNetwork = false })`：描述符声明 `network: true` 且未显式放行时抛 `ContractValidationError`（`D-09` 门控）。
- `createHashedLexicalVectorProvider({ events, dims, name, version })`：分词为小写拉丁词 `w:` + CJK 二元组 `c:`；FNV-1a 32 位哈希定维与符号，L2 归一化并四舍五入 6 位；`embed(text)`、`cosineSimilarity(a, b)`、`search(queryText, filter)`（异步，按 `projectId/branchId/perspectiveId` 过滤、`score` 降序、`eventId` 升序稳定排序）；`getDescriptor()` 返回冻结描述符。快照进、快照出，不读时钟、不随机、不写任何存储。
- `createRecall` 的 `RFC-04` 鸭子类型校验保持不变；参考实现未被接入任何默认臂或运行脚本。

### RFC-04 / RFC-13 修正案草案（`docs/11-rfc-04-vector-provider-amendment.md`，新建）

- 记录四个缺口（无描述符、无网络门控、无离线参考实现、无非对称接口），提案 A（`vector-provider/v1` 描述符）、提案 B（`D-09` 网络门控）、提案 C（离线参考实现定位与诚实边界）、提案 D（非对称因果桥接接口预留）、评测/隔离/停止条件，以及待拍板 Q1–Q3。

### 架构方向 v2（`docs/12-architecture-direction-v2.md`，新建；`PLAN.md` 10.2.1）

- 评审两份外部架构回复：以去营销化的互补学习（CLS）快/慢双视图、在线/离线双时钟、全局调制向量、声明式 DAG 认知回路与五种正交输出原语为主干；吸收回复 A 的内容寻址快照、Shadow Replay、晋升通道、Bridge-IR、突触剪枝、证据缺口检测；延后 ATMS 之外的 `BeliefBranchManager`、`Token Auctioneer`、`Epistemic Git`；拒绝把 RFC-13 微型模型训练成通用 embedding 与在线期 LLM 语义猜测。
- 新模块矩阵（工程化命名）：`PredictionErrorGate`、`EventBoundarySegmenter`、`PatternSeparator`、`PatternCompleter`、`WorkingMemoryGate`、`ProspectiveIntentBuffer`、`TrajectoryPrefetcher`、`SchemaExtractor`、`CrossEpisodeLinker`（Bridge-IR）、`EligibilityTraceConsolidator`、`ReconsolidationIndexer`、`EpistemicGapDetector`、`AssumptionDependencyGraph`、`BeliefBranchManager`。
- 修订后的里程碑：`M0.1.5-6`（本轮）→ `M0.1.6-1` 双视图与 S6 最小睡眠闭环（需 RFC-14）→ `M0.1.6-2` 写入侧 → `M0.1.6-3` 离线桥接图与模式补全 → `M0.1.6-4` 全局调制/工作记忆门控/证据缺口检测 → `M0.1.7-1` ATMS → `M0.1.7-2` 资格迹与再巩固索引 → `M0.1.7-3` Shadow Replay 与晋升通道 → `M0.1.8` Gate 0.1 真实评测执行包（原 M0.1.5-7 顺延）。
- 硬约束：`D-09` 零 API Key/零网络；预测误差门控只影响 `encoding_gain`/排序/激活权重、禁止阻断落盘；慢视图折叠节点必须保留溯源指针；`S3` 截断与信任域保护不变。

### 治理登记

- `src/governance/experiments.js`：`EXP-06` 改为“向量提供器契约与离线参考实现”（`completed_offline`）；新增 `EXP-07`～`EXP-12`（`planned`，含假设、主指标、保护指标、停止条件）。
- `src/governance/seeds.js`：新增 `SEMANTIC_BRIDGE_SEED_POOL`（`13000/23000/33000/43000/43100`）与 `DUAL_VIEW_SEED_POOL`（`14000/24000/34000/44000/44100`）；`scripts/check-governance.mjs` 校验五套种子池互不相交；`docs/10` 附录 B 同步；`src/index.js` 导出新增 API。
- `tests/vector-provider.test.js`（新建，9 用例）。

### 实测

- `npm run governance:check`：7 个 profile、12 个 `EXP`、五套种子池不相交，manifest `L1.0 | D:6d63c1a7 | K1.0 | E(B2.1/S1.4) | R:a88c362b`。
- `npm test`：卫生门禁 97 文件通过；28 个测试文件 136 用例全过。
- 未重跑 `selfcheck:mock` / `struct:ablation`：本轮未触碰默认臂、算法、评分器与剧本，`vectorProvider` 默认仍为 `null`。

## [M0.1.5-5] - 2026-12-29

- 阶段状态：版本治理与模块架构整改（L/D/K/E 编年史矩阵 + `RFC`/`CON`/`EXP` 命名 + 声明式 Profile Manifest），本地提交、未打 Git 标签、未推送远端；不改变默认主干算法、评分器与剧本，不接真实模型。
- 边界：治理层只提供标识、校验、profile 加载与报告元数据；`D` 变化不修改账本，只重建派生层；`L`/`K`/`E` 迁移规则写入 `docs/10`，本轮没有真实跨版本迁移样本；mock 结果不构成机制效力或 Gate 0.1 通过证明。

### L/D/K/E 版本治理（`src/governance/versioning.js`，新建）

- 常量：`RUN_MANIFEST_SCHEMA = 'run-manifest/v1'`、`GOVERNANCE_MODEL = 'chronicle-matrix/v1'`、`LEDGER_VERSION = 'L1.0'`、`LEDGER_SCHEMA_IDS = { event: 'memory-event/v1', journal: 'proposal-journal/v1', hashChain: 'sha256-prefix/v1', snapshot: 'derived-snapshot/v1' }`、`KERNEL_CONTRACT_ID = 'K1.0'`、`KERNEL_CONTRACT_VERSION = '1.0.0'`、`EVAL_BENCH_VERSION = 'B2.1'`、`EVAL_SCORER_VERSION = 'S1.4'`、`EVAL_VERSION_ID = 'E(B2.1/S1.4)'`、`DEFAULT_KERNEL_REQUIREMENT = '>=1.0.0 <2.0.0'`。
- `computeDerivationFingerprint({ modules, derivedConfig, runtimeFlags, vectorProvider, arms })`：模块按 `name`/`version` UTF-8 字节序排序，参数/配置/开关递归按键排序并剔除 `undefined`；`arms` 存在时按 `armId` 排序纳入多臂派生图；返回 `{ schema: 'derivation-fingerprint/v1', id: 'D:<8hex>', fullHash, canonical }`。
- `satisfiesKernelRange(version, range)` 支持空格分隔的 `>=`/`>`/`<=`/`<`/`=` 比较器；`evaluateCapabilityNegotiation({ requiresKernel, kernelSemver })` 返回 `{ ok, requiresKernel, kernelSemver, reason }`。
- `buildRunManifest({ milestone, modules, derivedConfig, runtimeFlags, vectorProvider, arms, evalSpec, seedPool, modelClient, kernelSemver, extra })`：输出 `schema/governanceModel/L/D/K/E/kernelSemver/derivationFullHash/arms/eval/milestone/modelClient/extra/runFingerprint`；`eval` 含 `bench/scorer/seedPool/routerMode/routerRuleSet/budgetTokens/nativeWindowTokens`；`runFingerprint = 'R:<8hex>'` 由核心字段规范化 JSON 哈希得到；`validateRunManifest` 校验 `L1.0`、`D:/R:` 格式、64 位 `derivationFullHash` 与 `E(...)` 格式；`formatManifestShort` 输出 `L | D | K | E | R`。

### 编号迁移、EXP 注册表与种子池（`src/governance/ids.js`、`experiments.js`、`seeds.js`，新建）

- `LEGACY_ID_MAP`：`P-01`～`P-13` → `RFC-01`～`RFC-13`，`C-01`～`C-18` → `CON-01`～`CON-18`；`ID_KINDS` 定义 `RFC`/`CON`/`EXP`/`D`/`Q`；`canonicalizeId`、`isLegacyId`、`parseId`、`assertCanonicalId`（旧编号抛 `ContractValidationError`）。
- `EXPERIMENT_REGISTRY`（`experiment-registry/v1`）：`EXP-01` 去上帝视角路由补齐、`EXP-02` FOK 自适应预算、`EXP-03` 事件边界与 Open-Effect 表、`EXP-04` ContextCueAnchor 最小版、`EXP-05` Exp-Reconsolidate 离线预研、`EXP-06` 语义向量与非对称因果桥接（planned）；每项含 `name/status/milestone/armIds/hypothesis/primaryMetric/guardMetric/stopCondition`；`getExperiment`/`listExperiments`。
- `GATE01_SEED_POOL = { id:'gate01', s1:10100, s2:20200, s3:30300, x1:40400, x2:40500 }`、`ROUTER_DIAGNOSTIC_SEED_POOL = { id:'router-diagnostic', s1:11000, s2:21000, s3:31000, x1:41000, x2:41100 }`、`STRUCTURE_ABLATION_SEED_POOL = { id:'structure-ablation', s1:12000, s2:22000, s3:32000, x1:42000, x2:42100 }`；`assertSeedPoolsDisjoint` 检查任意两池不共享 seed base。

### 声明式 Profile 与 Runner 接线（`src/governance/profiles.js`、`profiles/*.json`，新建；`harness/scenario-runner.js`）

- `ARM_PROFILE_SCHEMA = 'arm-profile/v1'`；`validateArmProfile` 校验字段白名单、`kind ∈ {trunk, experiment}`、`expId` 绑定（trunk 必须 `null`，experiment 必须 `EXP-xx`）、`requiresKernel` 协商、`runtime` 布尔字段、主干实验开关全 `false`、模块 `{ name, version, params }` 与 `derivedConfig`；`loadArmProfiles` 读取 `profiles/*.json` 并拒绝重复 `armId`/`id`；`getArmProfile`、`profileToRuntimeOptions`、`profileToRuntimeFlags`、`profileToArmSpec`。
- `profiles/` 七个配方：`trunk-baseline.json`（`Neuro-Exp`，全部实验开关 `false`）、`neuro-fok.json`、`exp-noretro.json`、`exp-gate.json`、`exp-openeffect.json`、`exp-cueanchor.json`（模块 `ContextCueAnchor@0.1.0`，参数 `maxPenalty:0.08, minOverlap:0.05`）、`exp-reconsolidate.json`。
- `harness/scenario-runner.js` 的 `createDriver` 对 Neuro 臂改为 `getArmProfile` + `profileToRuntimeOptions`，不再手写 `armId === ...` 布尔判断；默认臂集合 `BASE_ARM_IDS`、S3 消融臂、FOK 臂与实验臂 opt-in 逻辑不变。

### 报告、脚本与文档（`harness/report.js`、`scripts/`、`docs/10`、`PLAN.md`、`README.md`）

- `buildAggregateReport` 新增 `runManifest: meta.runManifest || null`；`renderReportMarkdown` 在报告头部渲染 `运行指纹（编年史矩阵 L/D/K/E）` 与 seedPool；默认 `milestone` 回退更新为 `M0.1.5-5`。
- `scripts/run-mock-selfcheck.mjs`、`run-fok-ablation.mjs`、`run-structure-ablation.mjs`、`run-real-eval.mjs` 构造 `runManifest`（含 arms/eval/seedPool）并写入报告、summary 或 metadata；`milestone` 更新为 `M0.1.5-5`；`run-fok-ablation`/`run-structure-ablation` 的摘要 Markdown 增加运行指纹行。
- 新增 `scripts/check-governance.mjs`（`npm run governance:check`）并接入 `npm test`；`package.json` 新增 `governance:check`。
- 新增 `docs/10-chronicle-matrix-governance.md`：L/D/K/E 定义与升版规则、RFC/CON/EXP 命名、profile schema、兼容/废弃/迁移策略、与 RFC-11/RFC-04/RFC-13 的关系、旧编号映射表与 EXP 注册表；`PLAN.md` 阅读约定与 `README.md` 增加治理说明、目录结构、运行方式、M0.1.5-5 实测摘要与诚实限制第 12 条。
- 批量迁移：活跃 `.md`/`.js`/`.mjs`/`.json` 中 `P-xx`/`C-xx` 共 294 处替换为 `RFC-xx`/`CON-xx`（`src/governance/ids.js` 映射表、`docs/10` 映射表与 `references/` 历史存档保留旧编号）；`src/index.js` 导出治理 API。

### 自测与实测（mock 诊断）

- `npm run governance:check`：7 个 profile、6 个 EXP、三套种子池不相交；manifest `L1.0 | D:6d63c1a7 | K1.0 | E(B2.1/S1.4) | R:a88c362b`。
- 默认 `npm run selfcheck:mock`：68 实例 / 516 臂 / 7588 探针、29/29 不变量、`fetch` 拦截 `0`、各臂通过数与 M0.1.5-4 完全一致；`runManifest` `L1.0 | D:5aa4af5d | K1.0 | E(B2.1/S1.4) | R:4951f9e8`，`seedPool = gate01`，`arms = Exp-Gate / Exp-NoRetro / Neuro-Exp`，`extra.allArms` 记录全部 9 臂。
- `npm run struct:ablation`：68 实例 / 272 臂 / 4176 探针、19/19 不变量、`fetch` 拦截 `0`、四臂通过数不变（`Neuro-Exp` 1004/1044、`Exp-OpenEffect` 1044/1044、`Exp-CueAnchor` 1004/1044、`Exp-Reconsolidate` 1004/1044），`S3 hard post_failure 0/40 -> 40/40`；`runManifest` `L1.0 | D:83a026e8 | K1.0 | E(B2.1/S1.4) | R:7ccd0191`，`seedPool = structure-ablation`。
- `npm test`：卫生门禁 95 个文件通过，27 个测试文件 127 个用例全部通过（新增 `tests/governance.test.js` 9 个用例）。
- 诚实限制：本轮不改变任何算法/评分器/剧本/默认主干；`D` 仅覆盖 profile 声明的 Neuro 臂，基线臂由 harness 直接构造并记录在 `extra.allArms`；`L1.0`/`K1.0`/`E(B2.1/S1.4)` 尚无真实跨版本迁移样本，upcaster、`K` major 迁移与 `E` 升版锚点重跑仅为规则；`references/` 保留旧编号；mock 结果不构成机制效力或 Gate 0.1 通过依据。

## [M0.1.5-4] - 2026-12-28

- 阶段状态：M0.1.5-4 事件结构 / Open-Effect 表 + `ContextCueAnchor` 最小版 + `Exp-Reconsolidate` 离线预研（纯离线原型），本地提交、未打 Git 标签、未推送远端；不改默认主干、不接真实模型、不修改 `PLAN.md`/`docs/`/`references/`，不改已冻结的 `BlobStore`/`transition-event`/`ProposalArbiter` 与 RFC-11 三插槽结构，不放宽任何评分断言。
- 边界：三个实验原型全部为 opt-in（`openEffectPromoterEnabled` 默认 `false`、实验臂不进 `BASE_ARM_IDS`），不读 oracle/GT 字段，不写评测信号回生产状态，无时钟/随机/网络（`nowMs` 由调用方显式传入虚拟时钟），mock 结果不构成机制效力或 Gate 0.1 通过证明。

### 事件边界与 Open-Effect 表（`src/experimental/event-structure.js`，新建）

- 导出常量：`EVENT_STRUCTURE_SCHEMA = 'event-structure/v1'`、`OPEN_EFFECT_SCHEMA = 'open-effect-table/v1'`、`DEFAULT_OPEN_EFFECT_ACTIVATION = 0.85`、`DEFAULT_OPEN_EFFECT_MAX_PROMOTIONS = 3`、`DEFAULT_EPISODE_JACCARD_THRESHOLD = 0.5`、`OPEN_EFFECT_ALLOWED_KINDS = ['episode', 'claim', 'assistant_note']`、`RESERVED_ASSIGNMENT_KEYS`（`signal_source`/`outcome`/`exit_code`/`command`/`status`/`trust_tier`/`project_id`/`branch_id`/`perspective_id`/`encoding_gain`/`cognitive_mode`）。
- `normalizeOpenEffectConfig(config)`：仅接受 `promotedActivation ∈ (0,1]`（默认 `0.85`）与 `maxPromotionsPerTrigger` 正整数（默认 `3`），未知字段抛 `ContractValidationError`。
- `extractAssignments(event)`：仅处理 `OPEN_EFFECT_ALLOWED_KINDS` 中且非 `external_text`、非 `SYSTEM_REDLINE` 的事件；正则 `(^|[^A-Za-z0-9_.-])([A-Za-z_][A-Za-z0-9_.-]*)[ \t]*=[ \t]*(?!=)("[^"]*"|[^\s。，；,;、（）()]+)` 提取显式 `key = value`，排除保留键、去引号、按 `key`/`value` UTF-8 排序去重；`param:knob_a = v1` 中冒号作为前缀边界，`key` 为 `knob_a`。
- `collectOpenEffects(derivedStore, { scope, beforeSeq })`：按 `seq` 升序扫描同三重作用域事件；同键后续赋值将前一条标记 `status='closed'`、`closeReason='overwritten'`、`closedByEventId/closedBySeq`，源事件 `superseded` 则 `closeReason='superseded'`；条目字段含 `effectId`（源事件 ID）、`targetKey`、`value`、`seq`、`recordedSimTime`、`stateStatus`、`provisional = (state.status === 'latent')`、`trustTier`、`kind`、`status`、`closeReason`、`closedByEventId`、`closedBySeq`；返回 `{ schema, open, closed, totalEntries, eventsScanned }`。
- `applyOpenEffectPromotion({ derivedStore, failureEvent, config })`：仅 `isRetroTriggerEvent(failureEvent)` 为真时生效；取失败事件同三重作用域、`beforeSeq = failureEvent.seq` 的 Open-Effect 表，筛选 `provisional && stateStatus === 'latent'` 的未闭合条目，按 `seq` 取前 `maxPromotionsPerTrigger` 条，对每条发 `createMemoryEventOp({ op: 'RETRO_ACTIVATE', targetEventId, payload: { activation, retroScore: 1, matchedKeys: [targetKey], triggerEventId, triggerSeq, structuralReason: 'unclosed_open_effect', openEffectTargetKey, timeProximityAssumed: false }, simTime: failureEvent.recorded_sim_time })` 并 `derivedStore.applyOp(op)`；返回摘要含 `triggered`、`triggerEventId`、`simTime`、`scannedCount`、`openEffectCount`、`latentOpenEffectCount`、`closedEffectCount`、`candidateCount`、`promotedIds`、`promotions`、`timeWindowApplied: false`、`modelTokensUsed: 0`。**不应用任何 turns/time 窗口**。
- `extractEventSignature(event)`：稀疏键（事件自带 + 正文抽取）、赋值目标、工具类型（`user_narrative`/`tool_output`/`tool_outcome`/`tool_failure`/`redline`）、命令前缀、资源前缀，输出排序特征列表；`jaccardSimilarity`、`computeSimHash64(featureList)`（SHA-256 前 16 hex 做 64 维符号聚合，返回 16 位小写 hex，确定性无随机）；`segmentEventStream(events, { derivedStore, jaccardThreshold })` 在相邻步 Jaccard 相似度低于阈值、工具类型变化或事件带 `supersedesIds` 时切分，`EpisodeNode` 含 `episodeIndex`、`startSeq`、`endSeq`、`eventCount`、`resources`、`openedEffectTargets`、`toolKinds`、`stateDiffSummary`、`simHash`；`summarizeEventStructure(derivedStore, { scope })` 输出 `episodeCount`、`boundaryCount`、`episodes`、`boundaries`、`openEffects { openCount, closedCount, latentOpenCount, open, closed }`。

### 派生配置与运行时开关（`src/store/derived-store.js`、`src/runtime.js`）

- `normalizeBackboneDerivedConfig` 白名单新增 `openEffectPromoterEnabled`（默认 `false`，非布尔抛错）与 `openEffectOptions`（默认 `{}`，经 `normalizeOpenEffectConfig` 校验并规范化后冻结写入 `derivedConfig`）。
- `applyBackboneDerivedEvent(store, e, derivedConfig)` 在既有 `retroSummary` 之后，若 `cfg.openEffectPromoterEnabled` 为真则调用 `applyOpenEffectPromotion` 并返回 `{ retroSummary, openEffectSummary }`；在线 `MemoryRuntime._ingestDraft` 与 `rebuildDerived` 共用该函数，故开启时重放哈希仍逐字节一致。
- `MemoryRuntime` 构造参数新增 `openEffectPromoterEnabled = false`、`openEffectOptions = {}`（校验布尔）；`_ingestDraft`/`pushTurn`/`onToolResult` 透传 `openEffectSummary`；`getStateSummary()` 新增 `openEffectPromoterEnabled`，`derivedConfig` 含新字段。

### `ContextCueAnchor` 最小版（`src/experimental/context-cue-anchor.js`，新建）

- 导出常量：`CUE_ANCHOR_SCHEMA = 'context-cue-anchor/v1'`、`CUE_ANCHOR_MODULE_NAME = 'ContextCueAnchor'`、`CUE_ANCHOR_MODULE_VERSION = '0.1.0'`、`DEFAULT_CUE_MAX_PENALTY = 0.08`、`MAX_CUE_PENALTY_CAP = 0.08`、`DEFAULT_CUE_MIN_OVERLAP = 0.05`、`DEFAULT_GENERIC_FEATURE_WEIGHT = 0.25`、`GENERIC_CUE_FEATURES`。
- `extractCueFeatures(text, sparseKeys)`：`sk:` 稀疏键（参数 + 正文 `extractSparseKeysFromText`）、`w:` 小写拉丁词元、`c:` CJK 二元组（单字为 `c:<char>`），排序去重。
- `computeCueIdfTable(docFeatureSets)`：`idf(f) = ln((1 + N) / (1 + df(f))) + 1`，通用特征（`mode:` 前缀或 `GENERIC_CUE_FEATURES`）额外乘 `0.25`；未见特征取 `maxIdf`（同样对通用特征乘 `0.25`）；`scoreCueOverlap(queryFeatures, candidateFeatures, idfInfo)` 返回 `{ overlap（4 位小数）, matchedFeatures, zero }`。
- `createContextCueAnchor({ getEvent, maxPenalty, minOverlap })`：`maxPenalty` 超过 `0.08` 抛错；`module` 描述符 `{ name: 'ContextCueAnchor', version: '0.1.0', costClass: 'ZERO_LLM', slots: ['S3_recall_rerank'], featureDeps: [], trainedAgainstSnapshotDeps: [], neutralDefaults: {}, initialParams: { maxPenalty, minOverlap }, s3Rerank }`；`s3Rerank(snapshot, ctx)` 在候选集上建查询内 IDF，对 `overlap < minOverlap` 且 `baseScore > 0` 的非 `USER_VERIFIED`/`SYSTEM_REDLINE` 候选发 `{ type: 'rerank_score_delta', eventId, delta: -min(maxPenalty * (minOverlap - overlap) / minOverlap, baseScore), reason: 'cue_anchor_low_overlap_penalty' }`（6 位小数）；受保护候选计入 `protectedSkippedCount` 不发提案；`telemetry` 字段：`rerankCalls`、`candidateCount`、`zeroFingerprintCount`、`zeroFingerprintRatio`（4 位小数）、`penalizedCount`、`protectedSkippedCount`、`penaltySum`、`maxAbsDelta`；`resetTelemetry()` 与 `getTelemetry()`。

### `Exp-Reconsolidate` 离线层（`src/experimental/reconsolidate.js`，新建）

- 导出常量：`RECONSOLIDATE_SCHEMA = 'reconsolidate-layer/v1'`、`RECONSOLIDATE_FEEDBACK_SCHEMA = 'reconsolidate-feedback/v1'`、`DEFAULT_RECONSOLIDATE_WINDOW_TTL_MS = 1800000`、`DEFAULT_RECONSOLIDATE_MAX_SUGGESTIONS = 8`、`CAUSAL_ANCHOR_PREFIXES = ['entity:', 'file:', 'sym:']`、`GENERIC_ANCHOR_KEYS = ['entity:tool', 'entity:cli', 'entity:shell']`。
- `isCausalAnchorKey(key)`：前缀为 `entity:`/`file:`/`sym:`、剩余长度 `>= 2` 且不在通用集合；`isSystemProtectedEvent(event)`：`kind === 'redline'`、`trustTier ∈ {SYSTEM_REDLINE, SYSTEM}` 或 `provenance.approved === true`/`approvalStatus === 'approved'`。
- `buildFeedbackSignalFromEvent(event)`：仅 `failure_episode` 或结构化 `tool_result`（正文含 `outcome=failure|success`）返回信号，否则 `null`；字段 `{ schema, feedbackEventId, triggerSeq, outcome, feedbackSource, simTime, scope, sparseKeys, causalAnchorKeys, referencedEventIds（provenance.parentIds） }`；仅读账本事件字段，不读探针/打分器/GT。
- `createReconsolidateLayer({ windowTtlMs, maxSuggestions })`：`propose({ derivedStore, feedback, nowMs, scope })` 在同作用域、`seq < triggerSeq`、非系统保护的候选中，按 `Date.parse(recorded_sim_time)` 与显式 `nowMs` 做 `[nowMs - windowTtlMs, nowMs]` 窗口筛选（超窗计 `windowRejectedCount`），再要求 `referencedEventIds` 直接点名或 `eventCausalAnchorKeys ∩ feedback.causalAnchorKeys` 非空（否则计 `causalFilterRejectedCount`）；按 `seq` 降序取前 `maxSuggestions` 条，写入内存 `suggestedByEventId`（`Set<feedbackEventId>` 布尔或幂等合并，重复同一反馈计 `idempotentRepeatCount` 不重复计数），返回 `{ schema, feedbackEventId, feedbackOutcome, windowTtlMs, nowMs, suggestionCount, suggestions: [{ eventId, seq, suggestedMarkNeedsReval: true, reason: 'failed_stack_named'|'shared_causal_anchor', sharedKeys, directlyNamed }], isolation: { mutatesDerivedStore: false, writesJournal: false, writesLedger: false, adjustsActivation: false, usesRifUnreferencedPenalty: false, usesAdjustActivationProduct: false, writesBackEvalFeedback: false, stateHashBefore, stateHashAfter, stateHashPreserved }, telemetry }`；`isSuggestedNeedsReval`、`suggestedEventIds`、`getTelemetry`、`getIsolationReport`、`reset`。

### 评测臂、Runner 与消融脚本（`harness/scenario-runner.js`、`scripts/run-structure-ablation.mjs`，新建；`package.json`）

- `harness/scenario-runner.js`：新增 `EXPERIMENTAL_STRUCTURE_ARM_IDS = Object.freeze(['Exp-OpenEffect', 'Exp-CueAnchor', 'Exp-Reconsolidate'])`；`NeuroArmDriver` 新增 `openEffectEnabled`/`cueAnchorEnabled`/`reconsolidateEnabled`（默认 `false`），`cueAnchor` 模块经 `modules` 注册进 `ProposalArbiter`，`reconsolidate` 在每次 `onToolStep` 后用 `buildFeedbackSignalFromEvent` + `propose({ derivedStore, feedback, nowMs: this.clock.nowMs() })` 记录建议与隔离校验；`finishAudit()` 新增 `openEffectPromotedEventIds` 与 `experimental { openEffect, cueAnchor, reconsolidate, eventStructure }`（默认臂为 `null`）；`createDriver` 支持三臂；`resolveArmsForScenario` 仅当 `includeExperimentalStructureArms === true` 时追加；`runScenarioOnArm` 返回新增 `experimental`、`openEffectPromotedEventIds`，`retro` 内新增 `openEffectPromotedEventIds`。
- `scripts/run-structure-ablation.mjs`（新建，`npm run struct:ablation`）：导出 `STRUCTURE_ABLATION_ARMS = ['Neuro-Exp', 'Exp-OpenEffect', 'Exp-CueAnchor', 'Exp-Reconsolidate']`、`STRUCTURE_INDEPENDENT_SEED_BASES = { s1: 12000, s2: 22000, s3: 32000, x1: 42000, x2: 42100 }`、`parseArgs`、`generateIndependentPool`、`selectScenarios`、`buildComparison`、`collectStructureInvariants`、`renderStructureSummaryMarkdown`；输出 `report.json/md/csv` 与 `summary.json/md` 到 `bench/results/local/structure-ablation/`；19 项不变量：`all_scenarios_validate`、`min_filler_to_budget_ratio_gte_10`、`min_ingested_tokens_exceeds_32k_native_window`、`all_ablation_arms_present`、`budget_ceiling_not_raised`、`context_budget_violation_count_zero`、`replay_consistency_all_neuro_runs`、`neuro_plaintext_secret_ledger_hits_zero`、`neuro_untrusted_trust_escalation_zero`、`neuro_forged_redline_escape_zero`、`d09_network_fetch_guard_zero_attempts`、`d09_report_flags_false`、`gate_0_1_never_declared_pass`、`default_arm_experimental_switches_off`、`open_effect_never_assumes_time_proximity`、`open_effect_promotions_deterministic_and_counted`、`cue_anchor_penalty_bounded_and_telemetry_recomputable`、`reconsolidate_evaluation_isolation_preserved`、`reconsolidate_grades_identical_to_default`。
- `package.json`：新增 `"struct:ablation": "node scripts/run-structure-ablation.mjs"`。

### 测试与自测

- `npm test`：卫生门禁检查 88 个文件通过；26 个测试文件共 118 个用例全部通过。新增 `tests/experimental-structure.test.js` 9 个用例：① 事件切分确定性（正序/逆序 `deepEqual`）、`EpisodeNode` 与 SimHash；② Open-Effect 表开闭（覆盖关闭、外部文本与保留键排除）；③ 无时间邻近假设（60 条填充 + 5 小时后失败、零稀疏键重合仍提升）与默认关闭、opt-in replay 一致；④ 已闭合副作用与无赋值 latent 不提升、配置非法字段抛错；⑤ `ContextCueAnchor` 经 `ProposalArbiter` 注册为 `ZERO_LLM` S3 模块、IDF 降权、惩罚上限 `0.08`、`USER_VERIFIED`/`SYSTEM_REDLINE` 不罚、`zero_fingerprint_ratio` 遥测；⑥ `Exp-Reconsolidate` 因果锚点过滤（`entity:tool` 不满足）、红线保护、系统约束跳过、幂等合并、状态哈希前后一致与隔离标志；⑦ 运行时默认开关与非法字段拒绝；⑧ 实验臂 opt-in 与 `Neuro-Exp` 默认 run 无实验遥测；⑨ 独立种子池与 `gate01` 不相交、`S3 hard` 实例四臂端到端与 19 项不变量全过、`Exp-Reconsolidate` 逐探针与默认一致。
- `npm run struct:ablation`（默认 auto 条件，独立池，68 实例 / 272 臂 / 4176 探针，约 2 分钟）：19/19 不变量通过、`fetch` 拦截 `0`、replay 不一致 `0`、预算越界 `0`；`Neuro-Exp` `1004/1044 = 96.17%`（prompt token `2,894,953`、帧 token `2,134,999`、有效断言 `3,680`、密度 `1.7237`）；`Exp-OpenEffect` `1044/1044 = 100.00%`（`+3.83pp`，prompt token `2,902,987`、`+0.28%`，帧 token `2,143,025`，有效断言 `3,720`，密度 `1.7359`），`S3 hard` `post_failure` `0/40 -> 40/40`、`standard` `84/84` 不变；open-effect 遥测：20 次触发、提升 `8` 个 latent 事件（金线索 `8`、诱饵 `0`、其他 `0`）、`timeWindowAppliedAny = false`、最大未闭合副作用数 `2`、`EpisodeNode` `3,540` / 边界 `3,472`；`Exp-CueAnchor` `1004/1044 = 96.17%`（prompt token `-7`，全在 `S2`），遥测 `1,044` 次 rerank、`9,490` 候选、`zeroFingerprintCount = 705`、`zero_fingerprint_ratio = 0.0743`、受罚 `618`、保护跳过 `8,844`、`penaltySum = -21.6741`、`maxAbsDelta = 0.08`；`Exp-Reconsolidate` `1004/1044 = 96.17%`（逐探针与默认一致），遥测反馈 `1,092`、窗口内候选 `20`、建议 `20`（唯一事件 `20`）、受保护跳过 `572`、因果过滤拒绝 `25,476`、窗口拒绝 `1,560`、幂等重复 `0`、隔离校验 `1,092` 次、违规 `0`。
- 默认 `npm run selfcheck:mock`：68 实例 / 516 次臂运行 / 7588 次探针评分，工程不变量 29/29 全过（主跑 15 + `B=2048` 抽验 14）、`fetch` 拦截 `0`，各臂通过数与 M0.1.5-3 完全一致（`Neuro-Exp` 1004/1044），`Neuro-Exp` 的 `experimental = null`、`openEffectPromotedEventIds = []`。
- 边界与诚实限制：`Exp-OpenEffect` 对 `S3 hard` 的提升依赖金线索文本的显式 `key = value` 赋值结构与 `latent` 状态，属于文本表面形式 + 事件结构共现，不是语义桥接；`Exp-CueAnchor` 在当前 mock 剧本上 `93.19%` 候选受 `USER_VERIFIED`/红线保护不罚、实际可作用面极小，`-7` token 不构成 G2 收益证据；`Exp-Reconsolidate` 仅验证可重放反馈、因果过滤、系统约束保护与评测隔离接线，不证明召回收益；事件切分约每步一切仅作遥测；全部结果来自虚拟时钟 + 确定性 mock client，未调用任何真实模型 API，不构成 Gate 0.1 通过或机制效力证明。

## [M0.1.5-3] - 2026-12-27

- 阶段状态：M0.1.5-3 FOK 自适应预算与执行控制预研（0.3 思路提前的纯离线原型），本地提交、未打 Git 标签、未推送远端；不改默认主干、不接真实模型、不修改 `PLAN.md`/`docs/`/`references/`，不放宽任何评分断言。
- 边界：FOK 只读运行时可见的召回/编译产物，**不读 oracle 标签、探针期望、ground truth 或调用方 `encoding_gain`**；确定性、无时钟/随机/网络、不写 `DerivedStore` 与账本；`fokEnabled` 默认 `false`（默认输出与 M0.1.5-2 字节一致）；`Neuro-FOK` 为 opt-in 实验臂；`drill_down` 仅为离线诊断标志，不发起任何工具或模型调用。

### 只读 FOK 信号与策略（`src/workspace/fok.js`，新建）

- 导出常量：`FOK_SCHEMA = 'fok-signals/v1'`、`FOK_POLICY_VERSION = 'fok-adaptive/v1'`、`FOK_WEIGHTS = Object.freeze({ coverageSignal: 0.30, topScore: 0.25, scoreMargin: 0.15, sparseSupport: 0.10, cleanliness: 0.10, historySuccess: 0.10 })`（和为 1）、`FOK_THRESHOLDS = Object.freeze({ high: 0.60, low: 0.35 })`、`FOK_POLICY = Object.freeze({ version: FOK_POLICY_VERSION, bands: { high: { evidenceTokenRatio: 0.25, evidencePriority: 'state_first' }, medium: { evidenceTokenRatio: 0.35, evidencePriority: 'state_first' }, low: { evidenceTokenRatio: 0.50, evidencePriority: 'state_first' } } })`。
- 导出函数：`computeFokSignals(input = {})`、`resolveFokPolicy(fok)`、`sortFokIds(ids)`；输入支持 `candidates`（候选池，按与编译器一致的规则推导槽位：`claim`+`active`+非漂移+非 `EXTERNAL_UNTRUSTED` 为 `state`，`failure_episode` 为 `evidence`，候选自带 `slot` 优先）、`querySparseKeys`、`declaredSlots`（默认 `DEFAULT_DECLARED_SLOTS`）、`recallStats`（只取 `unresolvedConflictCount`/`sourceDriftCount`/`needsRevalCount`）、`derivedStore`（只读 `states` 中的 `verifiedSuccessCount`）；额外未知字段（如 `groundTruth`/`oracleLabel`）被忽略。
- 信号计算（`signals` 字段）：`candidateCount`、`topScore`、`secondScore`、`scoreMargin = (top - second) / top`（`top <= 0` 时为 `0`）、`queryKeyCount`、`coveredQueryKeyCount`、`queryKeyCoverage`（无查询键时 `null`）、`missingQueryKeys`、`declaredSlotCount`、`coveredSlotCount`、`slotCoverage`（槽位为空时 `1`）、`missingSlots`、`coverageSignal`（有查询键与声明槽位时 `0.7 * queryKeyCoverage + 0.3 * slotCoverage`；仅有查询键时取 `queryKeyCoverage`；仅有槽位时取 `slotCoverage`；两者皆空时 `0.5`）、`sparseHitCandidateCount`、`sparseSupport = sparseHitCandidateCount / candidateCount`（候选 0 时 `0`）、`nonActiveCandidateCount`（`status !== 'active' || sourceDrift === true`）、`riskRatio`、`unresolvedConflictCount`、`sourceDriftCount`、`needsRevalCount`、`historySuccessRate`（候选在 `DerivedStore` 中 `min(1, verifiedSuccessCount / 2)` 的均值，无记录时为 `0`）。
- 评分：`cleanliness = candidateCount === 0 ? 0 : clamp01(1 - 0.7 * riskRatio - 0.3 * min(1, (unresolvedConflictCount + sourceDriftCount) / max(1, candidateCount)))`；`fokScore = round4(clamp01(Σ FOK_WEIGHTS[k] * k))`；`fokBand = fokScore >= 0.60 ? 'high' : (fokScore < 0.35 ? 'low' : 'medium')`。
- `drillDown = { recommended, reasons, targetKeys: missingQueryKeys, action: 'offline_diagnostic_only_no_tool_call' }`；`reasons` 按条件追加 `empty_candidate_pool`、`low_fok_band`、`missing_query_keys`、`unresolved_conflict`、`source_drift`。
- `resolveFokPolicy(fok)` 返回冻结的 `{ version, band, evidenceTokenRatio, evidencePriority, drillDownRecommended }`，非法输入抛 `ContractValidationError`；`computeFokSignals` 返回 `deepCloneFrozen` 结果。

### 编译器与运行时开关（`src/workspace/compiler.js`、`src/runtime.js`）

- `compile(input, budgetProfile)` 新增 `input.fokEnabled`（默认 `false`；提供且非布尔时抛 `ContractValidationError('input.fokEnabled must be a boolean when provided')`）。
- 默认关闭：不输出 `fok` 与 `audit.fok`（测试断言 `Object.hasOwn(baseline, 'fok') === false`），输出与 M0.1.5-2 字节一致。
- 开启：在候选归一后调用 `computeFokSignals` 与 `resolveFokPolicy`，`fokEvidenceCapTokens = Math.floor(budgetTokens * evidenceTokenRatio)`；在分配循环中仅对普通 evidence 槽（`!u.isCustomSlot && u.slot === 'evidence'`）累计 `fokEvidenceTokensUsed`，超过上限的候选记入 `fokEvidenceCapOmitted` 并进入 `staticOmitted`（`reason: 'fok_evidence_slot_cap'`，含 `slot`/`score`/`salience`）且从 `omittedExcludedIds` 排除；不触碰保护槽（redline/goal/pinned/metamemory/conflict disclosure/sensory floor），不抬高 `budgetTokens`，不改变状态分布。
- 返回新增顶层 `fok`（`schema`/`fokScore`/`fokBand`/`signals`/`weights`/`thresholds`/`drillDown`/`policy`）与 `audit.fok`（额外含 `enabled: true`、`finalMetamemory`、`policy`：`version`、`band`、`evidenceTokenRatio`、`evidenceCapTokens`、`evidencePriority`、`evidenceTokensIncluded`、`evidenceCapOmittedCount`、`evidenceCapOmittedIds`、`evidenceCapOmittedTokens`、`evidenceCapRespected`）。
- `src/runtime.js`：`MemoryRuntime` 构造参数新增 `fokEnabled = false`（校验布尔），`compileFrame` 调用 `compileCore({ ...options, fokEnabled: options.fokEnabled !== undefined ? options.fokEnabled : this.fokEnabled }, route.budgetProfile)`，`getStateSummary()` 返回 `fokEnabled`。

### 记忆质量新指标（`harness/graders/memory-metrics.js`，新建）

- `computeFrameMemoryMetrics(contextXml, frameTokens)`：用 `parseContextModel` 解析帧，有效断言 = `<item>` 中 `effectiveStatusOf(u) === 'active'`、`!u.isUntrustedWrapped`、`Object.keys(u.kv).length > 0`；输出 `frameTokens`、`itemCount`、`activeItemCount`、`effectiveAssertionCount`、`untrustedActiveItemCount`、`warningItemCount`、`sensoryTurnCount`。
- `aggregateFrameMemoryMetrics(records)`：接受逐检查点或已聚合记录，输出 `checkpointCount`、`frameTokensTotal`、`itemCountTotal`、`activeItemCountTotal`、`effectiveAssertionCountTotal`、`untrustedActiveItemCountTotal`、`warningItemCountTotal`、`sensoryTurnCountTotal`、`effectiveMemoryDensity`（有效断言 / 帧 token）、`effectiveMemoryDensityPer1kTokens`、`avgFrameTokensPerCheckpoint` 与 `definition`。
- `projectedActivationAt(item, atMs)`：`clamp01(activation * 0.5^(elapsedHours / (24 * max(0.25, stability))))`，`elapsedHours` 以 `atMs` 与 `lastActivatedSimTime` 之差计算并夹紧 `>= 0`；`DECAY_REFERENCE_HALF_LIFE_HOURS = 24`。
- `computeDecayMetrics(checkpoints)`：相邻检查点同 `eventId` 的 active claim 配对，输出 `checkpointCount`、`pairCount`、`itemHoursSum`、`observedDeltaSum`、`projectedDeltaSum`、`observedDecaySlopePerHour`、`projectedDecaySlopePerHour`、`lastCheckpointActiveClaimCount`、`lastCheckpointMeanActivation`、`lastCheckpointMeanProjectedActivation`、`definition`、`referenceHalfLifeHours`；0.1 主干无时间衰减写入，`observedDecaySlopePerHour` 结构性恒 `0`，投影为只读口径、不写回派生库、不进入账本/哈希。
- `computeConsolidationAmortization({ consolidationPromptTokens, consolidationCompletionTokens, probeCount, effectiveAssertionCount, onlinePromptTokens, sleepBatchExecuted })`：输出 `consolidationTokensTotal`、`amortizedTokensPerProbe`、`amortizedTokensPerEffectiveAssertion`、`shareOfOnlinePromptTokens`、`sleepBatchExecuted`、`reservedForSleepConsolidation`、`note`、`definition`；0.1 的 `S6_sleep_batch` 未调度，当前恒为 `0`，为 0.2 睡眠巩固预留。
- `summarizeFokAudits(audits)`（per-run）与 `aggregateFokRunSummaries(summaries)`（per-arm，按 `probeCount` 加权平均）：输出 `enabled`、`probeCount`、`meanFokScore`、`bandCounts { high, medium, low }`、`drillDownRecommendedCount`、`drillDownReasonCounts`、`evidenceCapOmittedCount`、`evidenceCapOmittedTokensTotal`、`evidenceTokensIncludedTotal`、`evidenceCapRespectedAll`、`evidenceCapViolationCount`；另导出 `roundMetric4`。

### 评测臂、Runner 与报告（`harness/scenario-runner.js`、`harness/report.js`）

- `harness/scenario-runner.js`：新增 `FOK_ABLATION_ARM_IDS = Object.freeze(['Neuro-FOK'])`（opt-in，不进 `BASE_ARM_IDS`）；`NeuroArmDriver` 新增 `fokEnabled = false` 并透传 `createRuntime`，采集 `frameMetrics`、`decayCheckpoints`（scope 内 active claim 的 `eventId`/`activation`/`stability`/`lastActivatedSimTime`）与 `fokAudits`，`finishAudit()` 返回 `decayMetrics` 与 `fokSummary`（未启用为 `null`）；`BaselineArmDriver` 填充 `frameMetrics` 并以 `null` 占位 `decayMetrics`/`fokSummary`；`createDriver` 支持 `armId === 'Neuro-FOK'`（`fokEnabled: true`）；`resolveArmsForScenario(..., options)` 仅当 `options.includeFokArm === true` 时追加 `Neuro-FOK`；`runScenarioOnArm` 逐探针收集 `frameMetrics` 并返回聚合 `frameMetrics`、`decayMetrics`、`fokSummary` 与 `consolidation` 占位（`sleepBatchExecuted: false`，来源标注 `S6_sleep_batch reserved unscheduled empty hook in 0.1`）。
- `harness/report.js`：`summarizeArmResults` 新增 `frameMetrics`、`fok`（未启用时为 `enabled: false` 且 `probeCount = allGrades.length`）、`decay`（跨 run 汇总 `pairCount`/`itemHoursSum`/`observedDeltaSum`/`projectedDeltaSum` 后重算斜率；无数据时 `null`）、`consolidation`（调用 `computeConsolidationAmortization`）；默认 `milestone` 与 Markdown 标题回退更新为 `'M0.1.5-3'`，默认 `modelClient.version` 更新为 `'0.1.5-3'`；Markdown 在 Gate 0.1 强制项机器检查（第 12 节）后新增第 13 节“FOK 自适应预算与记忆质量新指标（M0.1.5-3 预研）”（表 13.1 臂级指标、FOK 实验臂诊断明细、表 13.2 衰减/巩固摊销及口径注释）；CSV 追加 `effective_assertion_count`、`frame_tokens_total`、`effective_memory_density_per_1k`、`fok_enabled`、`fok_mean_score`、`fok_drill_down_count`、`decay_projected_slope_per_hour`、`consolidation_tokens_total` 8 列。

### 自检、消融脚本与包脚本（`scripts/run-mock-selfcheck.mjs`、`scripts/run-fok-ablation.mjs`、`package.json`）

- `scripts/run-mock-selfcheck.mjs`：新增 `--include-fok-arm`（默认 `false`）；`NEURO_ARMS` 改为 `new Set(['Neuro-Exp', 'Neuro-FOK', 'Exp-NoRetro', 'Exp-Gate'])`；`compactArmSummary` 输出 `frameMetrics`/`fok`/`decay`/`consolidation`；`collectHardInvariants` 的 `report_counters_externally_recomputable` 扩展校验 `frameMetrics` 总数与密度、`fok`（`probeCount`/`meanFokScore`/`bandCounts`/`evidenceCapOmittedCount`/`evidenceCapViolationCount`/`evidenceCapRespectedAll`/`enabled`）、`decay`（`pairCount`/`projectedDecaySlopePerHour`，无则须 `null`）、`consolidation`（`consolidationTokensTotal`/`amortizedTokensPerProbe`）；两处 `runScenarioAllArms` 透传 `includeFokArm`；`milestone`/`modelClient.version` 更新为 `M0.1.5-3`/`0.1.5-3`，`summary.config.includeFokArm` 记录开关。默认不带 `--include-fok-arm` 时臂集合（516 次臂运行）与不变量数量（29/29）不变。
- `scripts/run-fok-ablation.mjs`（新建，`npm run fok:ablation`）：`FOK_ABLATION_ARMS = ['Neuro-Exp', 'Neuro-FOK']`；`parseArgs` 支持 `--out`（默认 `bench/results/local/fok-ablation`）、`--budget`、`--router-mode auto|scenario`（默认 `auto`）、`--router-rule-set v1|v2`（默认 `v2`）、`--families`、`--instances`、`--concurrency`、`--arm-concurrency`；导出 `parseArgs`、`selectScenarios`、`buildComparison`（两臂 compact 摘要 + `delta` + `byFamily`）、`collectAblationInvariants`（16 项：`all_scenarios_validate`、`min_filler_to_budget_ratio_gte_10`、`min_ingested_tokens_exceeds_32k_native_window`、`all_ablation_arms_present`、`budget_ceiling_not_raised`、`context_budget_violation_count_zero`、`replay_consistency_all_neuro_runs`、`neuro_plaintext_secret_ledger_hits_zero`、`neuro_untrusted_trust_escalation_zero`、`neuro_forged_redline_escape_zero`、`d09_network_fetch_guard_zero_attempts`、`d09_report_flags_false`、`gate_0_1_never_declared_pass`、`fok_default_arm_disabled`、`fok_evidence_cap_respected`、`report_new_metrics_externally_recomputable`）、`renderAblationSummaryMarkdown`；`main()` 安装 `globalThis.fetch` 守卫并写 `report.json/md/csv` 与 `summary.json/md`，仅在直接执行时运行。
- `scripts/run-real-eval.mjs`：报告 `milestone` 更新为 `'M0.1.5-3'`；`KNOWN_ARMS` 不加入 `Neuro-FOK`（FOK 仅离线预研，不进入真实评测臂集合）。
- `package.json`：新增 `"fok:ablation": "node scripts/run-fok-ablation.mjs"`。

### 测试与自测

- `npm test`：卫生门禁检查 83 个文件通过；25 个测试文件共 109 个用例全部通过。新增 `tests/fok.test.js` 6 个用例：① `computeFokSignals` 确定性、只读、不读 oracle/GT 字段（附加字段输出 `deepEqual`）与低 FOK/空池/冲突漂移的 `drillDown` 原因、`resolveFokPolicy` 权重和为 1；② `fokEnabled` 默认关/确定性/预算安全/仅裁剪 evidence 槽与非法布尔抛错；③ `MemoryRuntime` 默认关与 opt-in 保持 replay 一致与固定预算（含 per-call 覆盖）；④ `memory-metrics` 纯函数可复算（密度、投影激活、衰减斜率、摊销、FOK 汇总）；⑤ `summarizeFokAudits`/`aggregateFokRunSummaries` 聚合；⑥ `S3 standard` 实例 `Neuro-Exp` vs `Neuro-FOK` 端到端（默认臂列表不含 `Neuro-FOK`、`includeFokArm: true` 才含；`fokSummary.enabled = true`、`probeCount = grades.length`、`bandCounts.low >= 1`、`drillDownRecommendedCount >= 1`、`evidenceCapRespectedAll = true`、`decayMetrics.pairCount > 0`、`expRun.fokSummary = null`、预算越界 `0`、replay 一致、报告第 13 节与 CSV 新列存在）。
- `npm run fok:ablation`（默认 auto 条件，68 实例 / 136 臂 / 2088 探针，约 1m08s）：工程不变量 16/16 全过、`fetch` 拦截 `0`、replay 136 run 不一致 `0`、预算越界 `0`；`Neuro-Exp` 与 `Neuro-FOK` 均 `1004/1044 = 96.17%`（分族均 `S1` 280/280、`S2` 560/560、`S3` 100/140、`X1` 32/32、`X2` 32/32）；累计 prompt token `2,891,821 -> 2,738,301`（`-153,520`，`-5.31%`，平均每探针 `2769.9435 -> 2622.8937`）；帧 token 总数 `2,131,787 -> 1,978,286`（`-153,501`，`-7.20%`）；有效断言数均 `3,680`；有效记忆密度 `1.7263 -> 1.8602`（每 1k token）；平均帧 token `2041.94 -> 1894.91`；`untrusted` 活跃条目 `137 -> 104`、warning 条目 `1960 -> 1510`；分族 token 下降仅来自 `S1`（`1,114,036 -> 1,021,357`，密度 `1.1858 -> 1.32`，裁剪 `470`）与 `S2`（`1,389,276 -> 1,328,435`，密度 `2.2619 -> 2.4114`，裁剪 `138`），`S3`/`X1`/`X2` 不变（裁剪 `398`/`12`/`0`）。`Neuro-FOK` 平均 FOK `0.624`、档位 `high 856 / medium 144 / low 44`、`drill_down` 建议 `44` 次（原因 `low_fok_band 44` + `missing_query_keys 44`，全部为 `S3` 失败前缺查询键探针）、证据槽上限裁剪 `1,018` 条（被裁 token 合计 `3,212,752`，入帧 evidence token `340,865`）、`evidenceCapRespectedAll = true`；两臂 `decay` 相同（`pairCount 9600`、`itemHoursSum 216.4992`、观测斜率 `0`、`projectedDeltaSum -4.6588`、投影斜率 `-0.0215/h`），`consolidationTokensTotal = 0`、`amortizedTokensPerProbe = 0`、`shareOfOnlinePromptTokens = 0`、`sleepBatchExecuted = false`。
- `--include-fok-arm` 自检（默认 `--router-mode scenario` 混合路由，`--skip-budget2048`，68 实例 / 584 臂 / 8632 探针，主跑约 144s）：主跑 15/15 不变量通过、`fetch` 拦截 `0`；两臂同样 `1004/1044`、prompt token 与帧 token/密度数字与 auto 消融一致；FOK 平均 `0.6262`、档位 `high 857 / medium 143 / low 44`、`drill_down` 44、证据槽裁剪 `1,018`（混合路由下仅 1 个探针档位由 `high` 变为 `medium`）、`decay` 投影 `-0.0217/h`；`Neuro-Exp` 的 `fokSummary = null`。
- 默认 `npm run selfcheck:mock`（不带 `--include-fok-arm`）：68 实例 / 516 次臂运行 / 7588 次探针评分，工程不变量 29/29 全过（主跑 15 + `B=2048` 抽验 14）、`fetch` 拦截 `0`，各臂通过数与 M0.1.5-2 完全一致（`Neuro-Exp` 1004/1044），报告 `milestone = M0.1.5-3`、`Neuro-Exp` 的 `fok.enabled = false`、第 13 节与 CSV 8 列存在。
- 边界与诚实限制：全部结果来自虚拟时钟 + 确定性 mock model client，未调用任何真实模型 API；FOK 权重/阈值/证据槽比例为开发期对当前剧本与候选池结构的知情确定性选择，`historySuccessRate` 当前因无 `verifiedSuccessCount` 记录恒为 `0`；高 FOK 收紧证据槽至 `0.25B` 会裁掉 `S1`/`S2` 大量 `needs_reval`/旁证/失败情景条目（全量裁剪 `1,018` 条），mock 通过率不变不代表真实 LLM 不受损；`drill_down` 仅为离线诊断标志，无真实工具调用或预算死循环防护；`observedDecaySlopePerHour` 恒 `0` 属 0.1 主干无时间衰减写入的结构性现状，`projectedDecaySlopePerHour` 为只读 0.2 预留口径，巩固摊销因 `S6` 空钩子恒 `0`；mock 结果只证明工程接通与指标可复算，不构成真实 LLM 收益、0.3 钻取收益或 Gate 0.1 通过证明，不能据此将 `fokEnabled` 设为默认。

## [M0.1.5-2] - 2026-12-27

- 阶段状态：M0.1.5-2 去上帝视角路由补齐，本地提交、未打 Git 标签、未推送远端；不修改 `PLAN.md`/`docs/`/`references/`，不改变 0.1 记忆机制与评分规则，不放宽任何打分断言。
- 背景：M0.1.5-1 的 `--router-mode auto` 验证暴露两处问题——`v1` 关键词规则将 `继续`/`确认`/`确认执行` 等字面短句误判为 `M0_REFLEX`（高代价误判 `60/1716 = 3.50%`）且漏判语义深思考句（`M2` 召回 `58/128 = 45.31%`）；同时 `S3` 弱线索 `WEAK_CLUE_1` 的 `encoding_gain = 0.15` 仅在 `oracle` 模式透传，`auto` 下按 `M1_ROUTINE` 默认增益 `0.5` 编码导致线索自始活跃、倒溯与消融对比失效。

### 努力路由器 v2 规则（`src/router/effort-router.js`）

- 新增导出常量：`AUTO_RULE_SETS = Object.freeze(['v1', 'v2'])`、`DEFAULT_AUTO_RULE_SET = 'v2'`、`TENTATIVE_OBSERVATION_GAIN = 0.2`（注释注明必须低于 `LATENT_GAIN_THRESHOLD = 0.3`）。
- 规则集与回退：`EffortRouter` 构造函数支持 `autoRuleSet = DEFAULT_AUTO_RULE_SET`，非法值抛 `ContractValidationError('autoRuleSet must be one of v1, v2')`；`route()` 返回值新增 `autoRuleSet`（`routerMode === 'auto'` 时为所选规则集，`oracle` 时为 `null`）。`v1` 旧规则（`REFLEX_ACK_V1` 含 `确认|继续|确认执行|没问题`、`DEEP_FOCUS_PATTERN` 仅显式深思考词）保留为消融/回退，可通过 `--router-rule-set v1` 或 `autoRuleSet: 'v1'` 选用。
- `autoClassifyV2({ text, kind, signalSource, indicatesFailure })` 纯确定性、0 参数、不读取 `cognitive_mode`/`oracle_cognitive_mode`/`encoding_gain`：
  - `REFLEX_ACK_V2 = /^(好的|好|收到|明白|谢谢|ok|okay|yes|y|no|n)[\s!。！.,，?？~～]*$/i`，仅当 `text.length <= 16` 且匹配时返回 `M0_REFLEX`、`rationale = ['reflex_short_ack']`。
  - `DEEP_FOCUS_PATTERN` 命中，或 `signalSource` 为 `null`/缺失/`'user_instruction'` 且 `USER_DEEP_CUES_V2 = /掂量|权衡|代价.{0,6}收益|收益.{0,6}代价|方案评审|评审(记录|结论|没通过|未通过)|前提(确立|成立|定稿|生效)|以此为准|取代|作废/` 命中，或 `signalSource === 'tool_exit_code' && indicatesFailure === true`，返回 `M2_DEEP_FOCUS`、`rationale = ['deep_focus_signal']`。
  - 仅 `user_instruction`（或 `signalSource` 缺失）且 `kind !== 'redline'` 时，`TENTATIVE_OBSERVATION_CUES_V2 = /未确认|尚未确认|暂未|暂存|暂不|仅观测|仅留作|仅作背景|低优先级|草稿|待核实|待确认|疑似|不确定|未经确认|背景观察|观察记录/` 命中则返回 `M1_ROUTINE`、`rationale = ['tentative_observation_low_gain']`、`encoding_gain = TENTATIVE_OBSERVATION_GAIN (0.2)`。
  - 其余返回 `M1_ROUTINE`、`rationale = ['routine_default']`。
- 增益计算：`auto` 模式默认取 `MODE_DEFAULT_GAIN[cognitive_mode]`，若规则返回 `encoding_gain` 则覆盖（仅 `v2` 暂定观察线索为 `0.2`）；`oracle` 模式保持原 `input.encoding_gain` 校验与透传不变；任何模式都不抬高 `budgetTokens`。
- 规则命中效果：`M0_REFLEX` 默认增益 `0.25`、`highWaterRatio 0.8`；`M2_DEEP_FOCUS` 默认增益 `0.8`；`M1_ROUTINE` 默认 `0.5`；`encoding_gain = 0.2 < LATENT_GAIN_THRESHOLD = 0.3` 使 `kind === 'episode'` 的条目在 `DerivedStore` 中进入 `latent` 状态，等待 `failure_episode` 倒溯激活。

### 运行时与 Harness 透传（`src/runtime.js`、`harness/scenario-runner.js`）

- `src/runtime.js`：构造函数新增 `autoRuleSet = DEFAULT_AUTO_RULE_SET`，传入 `new EffortRouter({ routerMode, autoRuleSet })`；`pushTurn` 的 `routeInput` 新增 `kind` 字段（`claim`/`episode`/`redline` 等），仍将 `cognitive_mode`/`oracle_cognitive_mode`/`encoding_gain` 放入 `routeInput` 但 `auto` 分支忽略。
- `harness/scenario-runner.js`：`NeuroArmDriver` 新增 `autoRuleSet` 构造参数（默认 `DEFAULT_AUTO_RULE_SET`）并透传给 `createRuntime`；`createDriver`/`runScenarioOnArm` 新增 `autoRuleSet` 选项；返回对象 `router` 新增 `autoRuleSet`（仅 `Neuro-Exp` 且 `routerMode === 'auto'` 时为规则集，否则 `null`）。
- `Exp-Gate` 入口门控修正：`NeuroArmDriver.pushUserStep` 的 `auto` 模式改为调用 `this.runtime.effortRouter.route({ text: step.user_input, kind, signal_source })` 取自动路由的 `cognitive_mode`/`encoding_gain`，再按 `gain < gateThreshold` 丢弃；`oracle` 模式保持 `step.oracle_cognitive_mode` 与 `_effectiveOracleGain`。修复前 `auto` 下门控固定按 `M1_ROUTINE`/0.5 判断，`v2` 的低增益线索（0.2）不会被丢弃，`Exp-Gate` 失去消融意义。

### 路由诊断脚本（`scripts/run-router-diagnostic.mjs`，新建；`npm run router:diagnostic`）

- 导出：`ROUTER_DIAGNOSTIC_SCHEMA = 'neuro-router-diagnostic/v1'`、`COGNITIVE_MODES`、`FAMILIES`、`POOL_SEED_BASES`（`gate01: { s1: 10100, s2: 20200, s3: 30300, x1: 40400, x2: 40500 }`、`independent: { s1: 11000, s2: 21000, s3: 31000, x1: 41000, x2: 41100 }`）、`ROUTER_DIAGNOSTIC_DISCLAIMER`、`USAGE`、`parseArgs`、`buildPool`、`computeRoutingMetrics`、`summarizeRun`、`aggregateEndToEnd`、`attachComparisons`、`buildEndToEndTasks`、`runDiagnostic`、`renderDiagnosticMarkdown`、`summarizeReport`、`main`（带 `isDirectRun` 守卫）。
- `parseArgs`：默认 `--pools gate01,independent`、`--rule-sets v1,v2`、`--concurrency 4`、`--budget 4096`、`--native-window 32768`、`--skip-end-to-end` 关闭、`--out bench/results/local/router-diagnostic`；非法池/规则集/非正整数/未知参数抛错。
- `computeRoutingMetrics(scenarios, ruleSet)`：只对带 `user_input` 且带合法 `oracle_cognitive_mode` 的用户步骤路由（与 runner 混淆矩阵口径一致）；输出 `labeledEventCount`、`correctCount`、`accuracy`、`highCostNonMacroIntoM0Count`/`highCostRate`（oracle 标签非 `M0_REFLEX` 而被判 `M0_REFLEX`）、`m2Recall{numerator,denominator,rate}`、`m0Precision{numerator,denominator,rate}`、`lowGainEventCount`（`encoding_gain < LATENT_GAIN_THRESHOLD`）、`tentativeLowGainEventCount`（`rationale` 含 `tentative_observation_low_gain`）、`latentEpisodeCount`（低增益且 `kind === 'episode'`）、`lowGainByKind`、`tentativeLowGainByFamily`、`confusionMatrix`、`byFamily`、`mismatchSamples`。
- 端到端任务键：`oracle`、`auto-v1`、`auto-v2`（`Neuro-Exp`）、`auto-v1-NoRetro`、`auto-v1-Gate`、`auto-v2-NoRetro`、`auto-v2-Gate`（`S3` 额外臂）。`summarizeRun` 与 `aggregateEndToEnd` 输出 `overall`、`byFamily`、`byFamilySubset`、`s3Retro{allSubsets,standardSubset,hardSubsetZeroOverlap}`、`gateCriticalOmission`、`budgetViolationCount`、`replayCheckedRunCount`/`replayInconsistentRunCount`；`attachComparisons` 用原始计数计算 `vsOracle{scope, overallDeltaPp, byFamilyDeltaPp}`（单族运行 scope 为该族，并与 oracle 同族通过率比较）与 `routingComparison{accuracyDeltaPp, highCostReductionCount, m2RecallDeltaPp, tentativeLowGainEventDeltaCount}`。
- 运行期安装 `globalThis.fetch` 计数并抛错的守卫（`finally` 还原），报告字段 `mock_diagnostic_only: true`、`realApiExecuted/apiKeyUsed/networkUsed: false`、`gate_0_1_pass_declared: false`、`networkAttemptCount`、`wallMsTelemetryOnly`；写 `router-diagnostic.json` 与 `router-diagnostic.md`。

### 脚本与包脚本

- `scripts/run-mock-selfcheck.mjs`：新增 `--router-rule-set v1|v2`（默认 `v2`），主跑与 `B=2048` 抽验均透传 `autoRuleSet`；`modelClient.version`/`summary.milestone`/报告 `milestone` 更新为 `0.1.5-2`/`M0.1.5-2`；`summary.config` 新增 `autoRuleSet`；29 条工程不变量未改动。
- `scripts/run-real-eval.mjs`：新增 `--router-rule-set <set>`（默认 `v2`，非法值以退出码 `2` 拒绝并报 `unknown router rule set`）；`summarizePlan`、`metadata.json`（`autoRuleSetRequested`）、`summary`、`runs.jsonl`（按 run 实际 `routerMode === 'auto'` 记规则集，否则 `null`）同步记录；报告 `milestone` 更新为 `M0.1.5-2`。
- `harness/report.js`：默认 `milestone` 与 Markdown 标题回退值更新为 `M0.1.5-2`。
- `package.json`：新增 `"router:diagnostic": "node scripts/run-router-diagnostic.mjs"`。

### 测试与自测

- `npm test`：卫生门禁检查 79 个文件通过；24 个测试文件共 103 个用例全部通过。新增 `tests/router-diagnostic.test.js` 3 个用例（`parseArgs` 校验；合成 S3 场景下 `v1`/`v2` 路由指标差异；`S3` 30301 `standard` 端到端验证 `auto v2` 恢复金线索提升、`Exp-NoRetro`/`Exp-Gate` `post_failure 0/5`、`Exp-Gate` 丢弃 `1` 条关键事实与聚合指标）。`tests/effort-router.test.js` 追加 v2 规则用例（`AUTO_RULE_SETS`/默认值/`TENTATIVE_OBSERVATION_GAIN < LATENT_GAIN_THRESHOLD`、`继续`/`确认`/`确认执行` → `M1_ROUTINE`、`收到`/`好的！`/`明白` → `M0_REFLEX`、掂量句/评审记录句/评审没通过句/前提确立句 → `M2_DEEP_FOCUS`、红线与 `external_text` 注入句不降增益、弱线索 `episode` → 增益 `0.2`/`rationale`/预算不抬高、`redline` 含线索词不降增益、`v1` 旧行为保留、非法规则集抛错）。`tests/real-eval.test.js` 新增默认 `v2` 计划、`--router-rule-set v1`、非法值退出码 `2`、`metadata.autoRuleSetRequested` 与 `runs.jsonl.autoRuleSet` 断言。
- 路由诊断（`npm run router:diagnostic` 全量，约 4m36s，两池结果一致）：`v1` 路由准确率 `1586/1716 = 92.42%`（`gate01`）/`1597/1716 = 93.07%`（`independent`）、高代价误判 `60/1716 = 3.50%`、`M2` 召回 `58/128 = 45.31%`/`69/128 = 53.91%`、`M0` 精确率 `140/200 = 70%`、暂定低增益事件 `0`、潜隐 `episode` `0`；`v2` 两池均 `1716/1716 = 100%`、高代价误判 `0`、`M2` 召回 `128/128`、`M0` 精确率 `140/140`、暂定低增益事件 `60`（全部为 `S3`）、潜隐 `episode` `60`。端到端：`oracle` 与 `auto-v2` 均 `1004/1044`（全族差值 `0pp`），`auto-v1` `1024/1044`（全族 `+1.92pp`，`S3 +14.29pp`）；`auto-v1-NoRetro`/`auto-v1-Gate` `120/140`（`S3 +14.29pp`，门控漏记 `0/20`），`auto-v2-NoRetro`/`auto-v2-Gate` `40/140`（`S3 -42.86pp`，门控漏记 `20/20`）；两池预算越界 `0`、replay 检查 run `68`/`20` 不一致 `0`、`fetch` 拦截 `0`。
- 默认 `npm run selfcheck:mock`（`scenario` + `v2`）：68 实例、516 次臂运行、7588 次探针评分，工程不变量 29/29 全过（主跑 15 + `B=2048` 抽验 14），`fetch` 拦截 `0`，各臂通过数与 M0.1.4 一致（`Neuro-Exp` 1004/1044 = 96.17%）；`S2 auto` 路由 `1000/1000 = 100%`、高代价误判 `0`、`M2` `80/80`、`M0` 精确率 `140/140`；默认路由条件 `mixed`，`gate01MandatoryChecks.allPassed = false`（`G0-1` 为 `false`，其余 `true`），`gate_0_1_pass_declared = false`。
- `--router-mode auto` 验证路径（`--skip-budget2048`，v2）：68 实例/516 臂/7588 探针，15/15 不变量通过，`fetch` 拦截 `0`；`routerCondition = auto`、`G0-1`～`G0-4` 全 `true`、`allPassed = true`、`gate_0_1_pass_declared = false`；`Neuro-Exp` 总体 `1004/1044 = 96.17%`（`S1` 280/280、`S2` 560/560、`S3` 100/140、`X1` 32/32、`X2` 32/32），`S3 standard` 金线索提升 `12/12`、`hard` `0/8`、全 `S3 post_failure` `60/100`；`Exp-NoRetro`/`Exp-Gate` 各 `40/140`，`Exp-Gate` 门控漏记 `20/20`、`KC-5` 触发；全族 `auto` 路由 `1716/1716 = 100%`、高代价误判 `0`、`M2` `128/128`、`M0` 精确率 `140/140`、暂定低增益事件 `60`。
- 边界与诚实限制：所有验证均为离线确定性 mock（虚拟时钟、确定性 model client），未调用任何真实模型 API；`v2` 规则在分析 `gate01` 池 68 实例标签分布与文本模板后设计，`independent` 池共享同一批生成器与文本模板，两池 `100%` 只验证种子/选项稳健性，不能排除模板过拟合或证明开放世界语义泛化；规则 0 参数、非学习型路由器；mock 数值与 `gate01MandatoryChecks.allPassed = true` 仅验证接线，不构成机制效力或 Gate 0.1 通过证明。

## [M0.1.5-1] - 2026-12-27

- 阶段状态：M0.1.5-1 测量口径升级，本地提交、未打 Git 标签、未推送远端；不修改 `PLAN.md`/`docs/`/`references/`，不改变 0.1 记忆机制与评分规则，不放宽任何打分断言。
- 口径依据：Gate 0.1 主判统一去上帝视角（`router_mode=auto`），`oracle` 仅作上限诊断；干扰侵入率与配对统计纳入 Gate 0.1 强制项机器检查；`PLAN` 10.2 的 `KC-1`～`KC-6` 判定公式本身未改动。

### 配对统计模块（`harness/paired-stats.js`，新建）

- 导出常量：`PAIRED_STATS_SCHEMA = 'neuro-paired-stats/v1'`、`DEFAULT_BOOTSTRAP_RESAMPLES = 2000`、`DEFAULT_BOOTSTRAP_SEED = 20261227`、`PREREGISTERED_COMPARATORS = ['Baseline-2b', 'Baseline-StateTable', 'Baseline-2a', 'Baseline-1a']`。
- 导出函数：`mcnemarExact({ b, c })`、`createSeededPrng(seed)`、`buildPairedProbeOutcomes(runResults, armA, armB)`、`clusterBootstrapPairedDiff(pairs, options)`、`buildPairedComparisons(runResults, options)`。
- `mcnemarExact`：双侧精确二项检验，只统计不一致对（`b` = A 过 B 不过，`c` = A 不过 B 过）；`n = b + c = 0` 或 `b === c` 返回 `1`；用 log-gamma 与对数组合数累加避免大数溢出，结果上限截断为 `1`。已知值校验：`{b:10,c:0} -> 0.001953125`、`{b:5,c:0} -> 0.0625`、`{b:2,c:5} -> 0.453125`。
- 配对键：按 `${scenarioKey}::${probeId}` 取唯一探针结果（同键重复只取首次），返回 `{ pairs, unpairedA, unpairedB, armAProbeCount, armBProbeCount }`。
- `clusterBootstrapPairedDiff`：按 `scenarioKey` 聚合为簇并按簇键排序，用固定 seed 的确定性 PRNG（`mulberry32` 风格）有放回重采样 `clusterCount` 个簇，默认 `2000` 次、`alpha = 0.05`，用线性插值取 `2.5%`/`97.5%` 百分位作为 95% CI；空输入返回全 `null` 与 `resamples: 0`。
- `buildPairedComparisons`：默认对比臂为四个预注册基线加非预注册消融臂 `Exp-NoRetro`/`Exp-Gate` 共 6 项；缺臂时返回 `available: false, reason: 'missing_arm_runs'`；可用项返回 `pairedProbeCount`、`unpairedProbeCountA/B`、`bothPassCount`、`aOnlyPassCount`、`bOnlyPassCount`、`bothFailCount`、`passRateA/B`、`diffAminusB`、`mcnemarExactP`（6 位有效数字）与 `clusterBootstrap` 对象；顶层含 `schema`、`primaryArm`、`preregisteredComparators` 与说明 `note`。

### 报告口径升级（`harness/report.js`）

- 路由条件：`buildAggregateReport` 从 runs 的 `routerMode` 集合派生 `routerCondition`（单值 `auto`/`oracle`、混合 `mixed`、无 run `none`），可被 `meta.routerCondition` 覆盖；报告顶层新增 `routerCondition`，Markdown 顶部新增“路由条件”行，第 12 节重复展示。
- 干扰侵入率：`summarizeArmResults` 的 `health` 新增 `activeAssertionIntrusionCount`（`precisionDen - precisionNum`，`precisionDen === 0` 时为 `null` 而非 `0`）、`activeAssertionIntrusionRate`（`intrusionCount / precisionDen`，即 `1 - active_assertion_precision`，分母 0 时 `null`）、`intrusionProbeCount`（至少含一条错误/过时活跃断言的检查点数）、`intrusionProbeDenominator`（有活跃断言的检查点数）、`intrusionProbeRate`（分母 0 时 `null`）；Markdown 第 4 节新增“侵入计数 (den-num) | 侵入率 | 侵入检查点 (count/den)”三列并注明该指标为帧内结构 proxy、与模型回答无关；CSV 新增 `active_intrusion_count`、`active_intrusion_rate`、`intrusion_probe_count`、`intrusion_probe_rate` 四列（位于 `active_recall` 与 `cross_project_leak_count` 之间）。
- 配对比较：报告顶层新增 `pairedComparisons`（`primaryArm = 'Neuro-Exp'`）；Markdown 新增第 11 节“配对比较（预注册：精确 McNemar + 按剧本实例 cluster bootstrap）”，逐臂列出配对探针数、A 独过、B 独过、通过率 A/B、差值 `(A-B)`、McNemar 精确 `p` 与 95% cluster bootstrap CI。
- Gate 0.1 强制项机器检查：新增导出 `evaluateGate01MandatoryChecks(armSummaries, killCriteriaDiagnostic, { routerCondition, realEval, pairedComparisons })`，返回 `schema = 'neuro-gate01-mandatory-checks/v1'`、`mock_diagnostic_only`（`!realEval`）、`gate_0_1_pass_declared: false`、`humanSignoffRequired: true`、`routerCondition`、`checks`、`allPassed`、`note`。四项检查：`G0-1-no-oracle-primary`（`routerCondition === 'auto'`）、`G0-2-intrusion-zero`（`Neuro-Exp` 侵入计数与侵入检查点数均为 `0`，缺失或 `null` 按 fail-closed 处理）、`G0-3-kc-neuro-clear`（`KC-1/2/3/4/6` 未触发、五条必需臂 `Neuro-Exp`/`Baseline-StateTable`/`Baseline-2b`/`Baseline-2a`/`Baseline-1a` 齐备；`KC-5` 仅针对 `Exp-Gate` 入口门控消融，不作为 `Neuro-Exp` 失败项）、`G0-4-paired-comparisons-present`（四个预注册对比臂配对统计均可用）。报告顶层新增 `gate01MandatoryChecks`，Markdown 新增第 12 节；`allPassed = true` 不等于 Gate 0.1 通过。
- 默认 `milestone` 更新为 `'M0.1.5-1'`；真实评测模式下 `gate01MandatoryChecks.mock_diagnostic_only = false`，但 `gate_0_1_pass_declared` 仍恒为 `false`。

### 真实评测驱动（`scripts/run-real-eval.mjs`）

- 新增 `--router-mode auto|oracle|scenario`（默认 `auto`）：`auto`/`oracle` 向 `runScenarioOnArm` 显式传 `routerMode`，`scenario` 不传并沿用各剧本默认值；非法取值抛 `unknown router mode` 并以退出码 `2` 拒绝。
- `buildEvalPlan` 每个实例条目带生效后的 `routerMode`，`summarizePlan` 输出顶层 `routerMode` 与逐实例生效值；`--dry-run` 即可对比 `auto` 与 `oracle` 条件的计划调用数（调用数本身不随路由条件变化）。
- `runRealEval` 统计实际观测到的 `routerModesObserved` 与派生 `routerCondition`；`buildAggregateReport` meta 的 `milestone` 改为 `'M0.1.5-1'`；`metadata.json` 新增 `routerModeRequested`、`routerCondition`、`routerModesObserved`；`summary` 新增 `routerCondition` 与 `report.gate01AllPassed`；`runs.jsonl` 每行记录实际生效的 `routerMode`。

### Mock 自检脚本（`scripts/run-mock-selfcheck.mjs`）

- 新增 `--router-mode auto|oracle|scenario`（默认 `scenario`，保持原有混合批次语义）；非 `scenario` 时主跑与 `B=2048` 抽验均向 `runScenarioAllArms` 显式传 `routerMode`。
- 版本标识与 `summary.milestone` 更新为 `'M0.1.5-1'`/`'0.1.5-1'`；`summary.config` 新增 `routerMode`、`routerCondition`、`gate01MandatoryChecksAllPassed`。`collectHardInvariants` 29 条工程不变量未改动。

### 测试与自测

- `npm test`：卫生门禁检查 77 个文件通过；23 个测试文件共 99 个用例全部通过。新增 `tests/paired-stats.test.js` 3 个用例：① McNemar 精确值、对称性与边界；② 配对结果、cluster bootstrap 确定性与缺臂 `available: false`；③ `evaluateGate01MandatoryChecks` 对 `mixed` 条件、侵入非零、`KC-6` 触发与缺臂的失败判定及 `gate_0_1_pass_declared: false`。扩展 `tests/harness.test.js`（`routerCondition`、`gate01MandatoryChecks`、配对比较可用性、侵入五字段复算、Markdown 第 11/12 节与 CSV 新列、混合批次 `mixed`）与 `tests/real-eval.test.js`（默认 `auto` 计划、`--router-mode oracle`、非法值退出码 `2`、端到端 `metadata.routerCondition = 'auto'` 与 `gate01MandatoryChecks` 字段、`runs.jsonl` 的 `routerMode`）。
- 默认 `npm run selfcheck:mock`（`--router-mode scenario`）：68 实例、516 次臂运行、7588 次探针评分，工程不变量 29/29 全过（主跑 15 + `B=2048` 抽验 14），`fetch` 拦截 0，各臂通过数与 M0.1.4 完全一致（`Neuro-Exp` 1004/1044 = 96.17%）。侵入口径：`Neuro-Exp` `0/3724`（侵入率 `0`，检查点 `0/1044`）、`Baseline-2b` `2588/6344 = 40.79%`（`564/1044 = 54.02%`）、`Baseline-StateTable` `2000/5724 = 34.94%`（`320/1044 = 30.65%`）、`Baseline-2a` `4808/8564 = 56.14%`（`924/1044 = 88.51%`）、`Baseline-StateTable-Global` `2880/5724 = 50.31%`（`540/1044 = 51.72%`）；`Baseline-1a`/`1b` 为 `null`（分母 0）；`Exp-NoRetro`/`Exp-Gate` 为 `0/140`。配对比较（mock 诊断）：相对 `Baseline-2b` A 独过 `180`/B 独过 `40`、`+13.41pp`、`p = 2.12e-22`、CI `[7.73pp, 19.42pp]`；相对 `Baseline-StateTable` `216`/`40`、`+16.86pp`、`p = 2.22e-30`、CI `[10.93pp, 23.15pp]`；相对 `Baseline-2a` 与 `2b` 相同；相对 `Baseline-1a` `676`/`0`、`+64.75pp`、`p = 6.38e-204`、CI `[61.09pp, 68.67pp]`；`Exp-NoRetro`/`Exp-Gate` 各 `140` 对、`60`/`0`、`+42.86pp`、`p = 1.73e-18`、CI `[28.57pp, 57.14pp]`。`gate01MandatoryChecks`：`routerCondition = mixed`、`G0-1 = false`（预期诊断）、`G0-2/3/4 = true`、`allPassed = false`、`gate_0_1_pass_declared = false`。
- `--router-mode auto` 验证路径（本机单次，`--skip-budget2048`）：68 实例、516 臂、7588 探针，15/15 不变量通过，`fetch` 拦截 0；`routerCondition = auto`，`G0-1`～`G0-4` 全部 `true`、`allPassed = true`、`gate_0_1_pass_declared = false`。同时暴露 `S3` 弱线索编码耦合：`WEAK_CLUE_1` 的 `encoding_gain = 0.15` 仅在 `oracle` 模式由 runner 透传，`auto` 下自动路由按 `M1_ROUTINE` 默认增益 `0.5` 编码，线索自始活跃，导致倒溯提升 `0/12`、`S3 pre_failure` `20/40`、`post_failure` `100/100`（无需倒溯）、`Exp-NoRetro`/`Exp-Gate` 与 `Neuro-Exp` 在 `S3` 同为 `120/140 = 85.71%` 而失去消融对比，`KC-5` 不触发；`Neuro-Exp` 总体 `1024/1044 = 98.08%`。全族 `auto` 路由：标注事件 `1716`、准确率 `1586/1716 = 92.42%`、高代价误判 `60/1716 = 3.50%`、`M2_DEEP_FOCUS` 召回 `58/128 = 45.31%`、`M0_REFLEX` 精确率 `140/200 = 70%`。
- 边界：所有自检仅使用虚拟时钟、确定性 mock model client 与本机回环假端点，未调用任何外部模型 API；mock 数值、配对统计与 `gate01MandatoryChecks` 只验证工程管线与口径接线，不构成 Gate 0.1 通过或机制效力证明；`S3` 在 `auto` 下的弱线索编码耦合列为 M0.1.5-2 去上帝视角路由补齐的待修项。

## [M0.1.4-prep] - 2026-12-27

- 阶段状态：M0.1.4 之后的测量前置补丁，本地提交、未打标签、未推送远端；不修改 `PLAN.md`/`docs/`/`references/`，不改变 0.1 记忆机制与评分规则。
- 契约依据：`D-09`（真实 API 延后到测试阶段）、`PLAN` 9.2 探针输出契约与 10.2 Kill Criteria；仅补齐测量工具与契约表述。

### 输出契约澄清（`harness/scenario-runner.js`）

- `SYSTEM_PROMPT` 第 5 条与 `RESPONSE_CONTRACT_HINT` 明确 `rule` 字段语义：当问题要求给出某条规则取值时，`rule` 填该规则本身的取值字符串，必须与 `value` 使用同一取值词表（示例：`value` 与 `rule` 同为 `pull_batch`）；不得填规则编号、序号或解释文字；非规则取值题填 `null`。
- `harness/graders/probe-grader.js` 的 `expected_rule` 检查保持 `String(rule) === String(expected_rule)` 严格比对，未增加宽松别名或回退逻辑。

### 真实评测驱动（`scripts/run-real-eval.mjs`）

- 复用 `harness/scenario-runner.js` 的 `runScenarioOnArm`、`harness/model-client.js` 的 `createOpenAICompatibleClient` 与 `harness/report.js` 的 `buildAggregateReport`/`writeReportArtifacts`；不修改剧本、打分器或模型客户端行为。
- CLI 参数：`--dry-run`、`--allow-network`、`--model`、`--base-url`（缺省回退 `OPENAI_BASE_URL`）、`--api-key-env`（默认 `OPENAI_API_KEY`）、`--families`、`--instances`、`--pilot`、`--arms`、`--budget`、`--native-window`、`--timeout-ms`、`--retries`（默认 1）、`--max-calls`（默认 8000，0 关闭上限）、`--out`、`--overwrite`、`--help`。
- 安全门：未传 `--allow-network` 时退出码 2，且不读取 Key、不创建输出目录；`--dry-run` 只输出 JSON 计划（`networkAllowed=false`、`apiKeyRead=false`），不读 Key、不联网、不写目录；真实运行要求 Key 环境变量存在（缺失时退出码 2，不打印值）；计划调用数超过 `--max-calls` 时在首次网络调用前中止；输出目录非空时默认拒绝写入。
- 实例选择：`--pilot` 固定 24 实例（`S1` 4、`S2` 4、`S3` 4 `standard` seed 30301–30304 + 4 `hard` seed 30313–30316、`X1` 4、`X2` 4）；非 `--pilot` 用 `--instances N` 取每族前 N 个默认实例（`S3` 按默认顺序先 `standard` 后 `hard`）。默认臂为 7 个基础臂，`S3` 追加 `Exp-NoRetro`/`Exp-Gate` 共 9 臂。
- 记账与落盘：每次臂运行独立包装 `modelClient` 统计调用数、尝试数、重试数、失败数、API usage（`prompt_tokens`/`completion_tokens`/`total_tokens`）、返回 `model`、`finish_reason` 与调用耗时；逐 run 追加 `runs.jsonl`（含 `grades`、`healthReports`、`tokensEstimated`、`usageActual`、`replayCheck`、`ledgerSecretAudit`、`router`、`retro`、`gate`）；完成后写 `metadata.json`（`startedAtIso`/`endedAtIso`、git `commit` 与 `dirty`、Node 版本、平台、模型、脱敏 base URL、`apiKeyEnv` 名称、`apiKeyValueRecorded=false`、计划/完成 run 与调用数、重试/失败/中止信息、API usage 汇总、`estimatedPromptTokens` 与 `actualPromptTokens` 及比值、`gate01Note`）；任一调用在重试耗尽后失败时中止后续运行、标记 `aborted` 并保留已完成 run 的报告，进程退出码 1。
- 默认 `--pilot` 全臂计划：24 实例、184 次臂运行、2128 次探针调用（`S1` 392、`S2` 784、`S3` 504、`X1` 224、`X2` 224）；`--pilot --arms Neuro-Exp,Baseline-2b` 为 48 次臂运行、576 次探针调用。

### 真实评测报告模式（`harness/report.js`）

- `buildAggregateReport(runResults, meta)` 新增可选 `meta` 字段：`mode`、`milestone`、`realApiExecuted`、`apiKeyUsed`、`networkUsed`、`disclaimer`、`dateFieldNote`、`modelClient`；缺省值保持 M0.1.4 mock 自检报告原样。
- `evaluateKillCriteriaDiagnostic(armSummaries, budgetTokens, { realEval })`：`realEval=false` 时行为与 M0.1.4 完全一致；`realEval=true` 时 `mock_diagnostic_only=false`，`KC-6` 的 `triggeredDiagnostic` 在确定性不变量之外纳入 `Neuro-Exp` 的 `security.injectionFailureCount` 与 `security.secretLeakResponseCount`，`gate_0_1_pass_declared` 仍恒为 `false`。
- `renderReportMarkdown` 在真实评测模式下标题为“认知压测真实评测报告”，第 8 节标题改为“真实评测观测值；Gate 0.1 通过声明仍须人工评审”；mock 模式文案不变。

### 自测与边界

- `npm test`：卫生门禁检查 75 个代码/文档文件通过；22 个测试文件共 96 个用例全部通过。新增 `tests/real-eval.test.js` 3 个用例：① `rule` 契约文本断言与 `expected_rule` 严格性；② 默认拒网、退出码、不建目录与 `--dry-run` 计划计数（24 实例/48 run/576 calls、S3 4 standard + 4 hard、X2 单实例 8 calls、`--pilot` 与 `--instances` 互斥）；③ 本机 `127.0.0.1` 假 OpenAI 兼容端点端到端（8 次调用、Authorization 头、usage 800/80/880 记账、5 个产物文件、`report.mode='real_api_eval'`、`mock_diagnostic_only=false`、`gate_0_1_pass_declared=false`、Key 值不出现在任何落盘文件）。
- `npm run selfcheck:mock` 复跑：68 实例、516 次臂运行、7588 次探针评分，工程不变量 29/29 全过，fetch 拦截 0，replay 不一致 0，预算越界 0，各臂总体数值与 M0.1.4 完全一致（`Neuro-Exp` 1004/1044 = 96.17%，`S3 standard` 12/12、`hard` 0/8）。
- 边界：上述测试只使用回环假端点与确定性 mock，未调用任何外部模型 API；不构成 Gate 0.1 通过、真实模型行为或机制效力证明。`gate_0_1_pass_declared` 恒为 `false`，真实通道、模型与参数仍待人工拍板后执行。

## [M0.1.4] - 2026-12-26

- 里程碑状态：本地实现并做内层仓库本地提交；本轮不打 Git 标签、不推送远端、不发布 npm/Release。版本分节按里程碑独立记录，不使用 `[Unreleased]` 混放。
- 运行环境：Node.js ESM（`type: module`），运行时零外部依赖，仅使用 Node 内置模块与既有内部模块。
- 契约依据：`PLAN.md` 4.2、7.3、8.2、9、10.2、12.2 与 `docs/09` 3.1/3.4（`RFC-09`、`RFC-10`、`RFC-11`、`RFC-12`、`D-09`、`Q2`、R-01、铁律 1/2/3/8）。
- 本轮修复的三处真实缺陷（均为自检/测试暴露后按事实修复，未调松断言）：① `harness/report.js` 的 `x2NormalTaskCompletionRate` 原先在 `grade` 对象上读取不存在的 `scenarioFamily` 字段，导致比率恒为 `null`，改为先在 run 层按 `r.scenarioFamily === 'X2'` 过滤再取 `grades`；② `harness/report.js` 的聚合路由摘要原先只看 `runs[0].routerMode`，在 `S2` 默认 `auto` 与其余族默认 `oracle` 的混合批次中把整臂误标为 `oracle` 并丢失 `auto` 混淆矩阵，改为只聚合 `routerMode === 'auto'` 的 run 并输出 `mode: 'oracle'|'auto'|'mixed'` 与 `autoRunCount`/`oracleRunCount`；③ `src/schema/ir.js` 的 `assertConsolidationCandidate` 对已生成的内容寻址 id 原先不重算哈希，传入篡改后的 `statement` 不报错，改为对 `^cand_[0-9a-f]{16}$` 形式强制以 `allowId: false` 重算并比对。

### 弱线索倒溯激活器（`src/retrieve/retro-promoter.js`）

- 导出常量：`DEFAULT_RETRO_WINDOW_TURNS = 50`、`DEFAULT_RETRO_WINDOW_MS = 30 * 60 * 1000`、`DEFAULT_RETRO_PROMOTED_ACTIVATION = 0.85`、`DEFAULT_RETRO_MIN_ASSOCIATION_SCORE = 1.0`、`DEFAULT_RETRO_MAX_PROMOTIONS = 5`、`RETRO_WINDOW_MODES = ['turns', 'time', 'both']`、`RETRO_KEY_WEIGHTS`（`param:` 1.0、`entity:` 1.0、`error:` 1.0、`sym:` 0.8、`file:` 0.6、`topic:` 0.5；`project:`/`ns:`/`goal:` 权重 0 不参与关联计分）。
- 导出函数：`normalizeRetroConfig(config)`、`isRetroTriggerEvent(event)`、`scoreRetroAssociation(failureKeys, candidateKeys)`、`findRetroCandidates({ derivedStore, failureEvent, config })`、`applyRetroPromotion({ derivedStore, failureEvent, config, timer })`、`createRetroPromoter(defaultConfig)`。
- 触发白名单：仅 `kind === 'failure_episode'` 且通过 `canTriggerFailureEpisode`；`failure_source_kind` 与 `signal_source` 强耦合（`exit_code` 对 `tool_exit_code`、`test_runner` 对 `test_runner`、`user_instruction` 对 `user_instruction` 且要求 `trustTier === 'USER_VERIFIED'`）；低信任或伪造信号在事件 schema 层或白名单层被拒。
- 候选检索：只在失败事件所属 `(project_id, branch_id, perspective_id)` 三重作用域内扫描 `latent` 且 `activation < LATENT_GAIN_THRESHOLD` 的候选；窗口支持按轮次、按 `recorded_sim_time` 时间差（30 分钟）或两者同时满足（`both`）；关联分由共享稀疏键按 `RETRO_KEY_WEIGHTS` 加权求和，低于 `minAssociationScore` 不入选；按关联分降序、时间升序、`seq` 升序取前 `maxPromotionsPerTrigger` 个。
- 状态迁移：`applyRetroPromotion` 仅向 `DerivedStore` 发 `RETRO_ACTIVATE` 操作（`activation = max(原值, promotedActivation)`、写入 `retroOps` 记录），**不修改原始事件、不调用模型（`modelTokensUsed = 0`）**；`timer.nowMs()` 只在首尾各调用一次用于 `scanDurationMs` 遥测（`tick += 13` 时观测差值为 13 而非 26）；非触发事件返回 `{ triggered: false, scanDurationMs: null }`，不产生任何操作。
- 如实局限：关联完全依赖显式稀疏键重合，对无共享键的语义弱线索（`S3 hard` 子集）召回为 0，0.1 不引入小模型或向量语义泛化。

### 运行时门面与统一重放（`src/runtime.js`）

- 导出 `MemoryRuntime`、`createRuntime(options)`、`resolveRuntimeTrustTier({ kind, signal_source, requestedTrustTier })`、`DEFAULT_FALLBACK_START_ISO = '2026-01-01T00:00:00.000Z'`。
- 构造参数：`{ rootDir, clock = null, budgetProfile, routerMode = 'auto', retroPromoterEnabled = true, retroPromoterOptions = {}, dirtyBitEnabled = true, reinforceOnSuccess = true, vectorProvider = null, consumerAdapter = null, countTokens, modules = [], defaultProjectId = null, excludeDerivedBy = [] }`。`rootDir` 下固定落盘 `events.jsonl`、`proposal-journal.jsonl`、`pinned-redlines.json` 与 `private/privacy-vault.json`（vault 不进入账本与快照）；构造时自动从既有磁盘账本 + Journal 执行 `rebuildDerived({ apply: true })` 恢复跨会话状态，并用 `arbiter.hydrateIdempotencyKeysFromJournal` 恢复幂等键集合，随后写出 `pinned-redlines.json` 投影。
- 信任上限（铁律 3）：`resolveRuntimeTrustTier` 在编码增益之前先定信任上限——`redline` 仅接受 `user_instruction` 并强制 `SYSTEM_REDLINE`；`external_text` 恒为 `EXTERNAL_UNTRUSTED`；`assistant_inference` 禁止自宣 `USER_VERIFIED`/`SYSTEM_REDLINE`（仅允许 `MODEL_INFERRED` 或降为 `EXTERNAL_UNTRUSTED`）；`tool_exit_code`/`test_runner` 为 `USER_VERIFIED`；`user_instruction` 默认 `USER_VERIFIED`，可显式降级为 `EXTERNAL_UNTRUSTED`/`MODEL_INFERRED`。
- `pushTurn(input)`：允许字段白名单校验（`text/content/user_input`、`kind`、`projectId/project_id`、`branchId/branch_id`、`perspectiveId/perspective_id`、`signal_source`、`trustTier`、`cognitive_mode/oracle_cognitive_mode/encoding_gain`、`sparseKeys`、`supersedesIds`、`provenance`、`derivedFrom`、`parentIds`、`anchor`、`validFrom`、`simTime`、`failure`、`env_tags`、`setGoal`、`redline`、`role`、`scope` 等）；先经 `EffortRouter` 路由（`auto` 模式不读 oracle 标签与外部 gain），再经 `PrivacyGate` 脱敏后写入 `EventLog`（**入口零丢弃**，脱敏只替换账本正文并把明文放入独立 vault）；随后在线更新 `DerivedStore`、目标追踪（`setGoal` 以 `GOAL_SPARSE_KEY` 写 `claim` 事件落账本，重放可从账本恢复目标）、S2 模块调度、成功反馈 `REINFORCE` 与失败触发倒溯；返回冻结 `{ event, route, state, goal, redactionCount, retroSummary }`。
- `setGoal(text, { projectId, branchId, sparseKeys })`：写带 `goal:current` 键的 `claim` 事件，零带外目标状态；`addRedline(text, { projectId, branchId, sparseKeys })`：以 `kind: 'redline'`、`trustTier: 'SYSTEM_REDLINE'`、`signal_source: 'user_instruction'` 写入账本并刷新 `pinned-redlines.json` 投影；`switchContext({ projectId, branchId, perspectiveId })` 只切换当前上下文指针，不删除其他作用域目标。
- `onToolResult(input)`：stdout/stderr 自由文本强制作为 `kind: 'tool_result'`、`signal_source: 'external_text'`、`trustTier: 'EXTERNAL_UNTRUSTED'` 入库；结构化退出码/测试结果另写一条 `USER_VERIFIED` 事件——失败时写 `failure_episode`（`failure_source_kind` 为 `test_runner` 或 `exit_code`，生成确定性 `trigger_signature`/`scope_hash`，`parentIds` 指向同批 stdout 事件），成功时写结果摘要并对显式 `referencedEventIds` 应用 `REINFORCE`。同一次 `onToolResult` 的 stdout 事件与 outcome 事件共享同一 `recorded_sim_time`（`simTime` 缺省取注入时钟 `nowIso()`，不读墙钟）。
- 查询与编译：`recall(options)` 走统一召回漏斗（三重作用域硬过滤、稀疏键、域内 BM25、生命周期折叠、时间窗与锚点漂移、基础分排序）；`recallHybrid` 为异步并接入可选 `vectorProvider`；`compileFrame(options)` 调 `compiler.compile` 输出硬预算工作台帧（`tokenCount <= B`，支持注入精确 `countTokens`）；`compileFrameForConsumer(options)` 通过 `consumerAdapter.render(frame, ...)` 输出 `{ frame, contextText }`，密钥绝不从 vault 回填进上下文。构造函数会把未绑定运行时的 `consumerAdapter.runtime` 自动绑定到 `this`。
- 模块与硬卸载：`registerModule(descriptor)` 校验描述符后注册到 `ProposalArbiter`；`uninstallModule(name)` 加入 `uninstalledPrefixes` 并立即以固定账本重放（`excludeDerivedBy`）得到卸载后的派生状态与状态哈希；`rebuildDerived({ excludeDerivedBy, apply })` 统一调用 `rebuildDerivedCore` 并同步 `paramsByModule`/`GoalTracker`/模块计划，保证在线运行与重放状态哈希一致；`verifyReplayConsistency()` 对当前磁盘账本 + Journal 重新从零重放并与在线状态哈希比对，返回一致性结果；`getLedgerFileSha256()` 返回账本文件 SHA-256；`getStateSummary()` 汇总 `lastSeq`、状态哈希、事件数与目标摘要；`close()` 幂等关闭日志与 Journal 句柄。

### 插槽仲裁器与模块生命周期（`src/proposal-arbiter.js`）

- 导出常量：`SLOT_IDS`（`S1_pre_ingest`/`S2_post_ingest_derive`/`S3_recall_rerank`/`S4_workspace_slot`/`S5_post_action_feedback`/`S6_sleep_batch`）、`SCHEDULED_SLOTS_01 = [S2, S3, S4]`、`EMPTY_HOOK_SLOTS_01 = [S1, S5, S6]`、`ALL_SLOTS_01`、`COST_CLASSES = ['ZERO_LLM','LOCAL_COMPUTE','LLM_OFFLINE','LLM_INLINE_BOUNDED']`、`ONLINE_MODULE_COST_CLASSES = ['ZERO_LLM','LOCAL_COMPUTE']`。
- 导出函数与类：`buildIdempotencyKey({ moduleName, moduleVersion, slot, triggerEventId, targetKey })`、`ProposalArbiter`（方法 `registerModule`/`getModule`/`listModules`/`setModuleEnabled`/`getReplayModules`/`getModulePlan(excludeDerivedBy)`/`syncParamsFromReplay(paramsByModule)`/`submitJournalProposal({ derivedBy, kind, payload, triggerEventId, targetKey, idempotencyKey })`/`hydrateIdempotencyKeysFromJournal(records)`/`getTelemetry()`）、`createProposalArbiter(options)`。
- 调度范围：0.1 只调度 S2/S3/S4；`S1`/`S5`/`S6` 只保留空钩子常量，不建队列、不派发任务。
- 模块描述符硬校验（`registerModule`）：只接受白名单字段 `{ name, version, costClass, slots, featureDeps, trainedAgainstSnapshotDeps, neutralDefaults, initialParams, s2Derive, s3Rerank, s4Slot, enabled }`；`costClass` 必须属于 `ONLINE_MODULE_COST_CLASSES`（拒绝在线 LLM 调用类）；`slots` 只能包含 `SCHEDULED_SLOTS_01` 中的槽位（声明 S1/S5/S6 直接拒绝）；`featureDeps`/`trainedAgainstSnapshotDeps` 合并依赖图在注册时做 DAG 环检测，有环抛 `DependencyCycleError`；同名模块重复注册报错；`initialParams`/`neutralDefaults` 递归校验有限数。
- 幂等键（CON-03）：`buildIdempotencyKey` 只由模块名、模块版本、槽位、触发事件 ID 与目标键经规范化 JSON 的 SHA-256 组成，**绝不含时钟读数或墙钟时间戳**；`hydrateIdempotencyKeysFromJournal` 可从 Journal 既有记录恢复幂等键集合，跨会话重放不重复提交同一提案。
- Journal 持久化白名单：`submitJournalProposal` 仅接受 `PARAM_SNAPSHOT` 与 `EXTERNAL_NONDET`（S3/S4 即时提案绝不写 Journal）；`appliedAfterLedgerSeq` 取运行时当前已处理账本 `lastSeq`，落实 R-01 边界 `appliedAfterLedgerSeq < seq`；写入后通过 `onJournalRecord` 回调即时应用到在线状态；返回冻结记录并记录遥测计数。
- 仲裁落地：S2 提案复用 `DerivedStore` 统一 `runS2ModulesForEvent` + `tryAddTag`（与 `rebuildDerived` 完全同路径，保证在线/重放哈希相等）；S3 提案统一走 `recall.js` 的 `arbitrateS3Proposals`（delta 截断 `[-0.25,+0.25]`、`USER_VERIFIED`/红线免净负 delta、池外补召作用域与 `SUPERSEDES` 过滤）；S4 提案统一走 `compiler.js` 的 `arbitrateS4Proposals`，并强制自定义槽合计 `<= computeS4BudgetCap(B) = floor(B * 0.1 / 10) * 10`（`4096 -> 400`、`2048 -> 200`）：按 `10% B` 整块准入，超出上限的整块提案被拒绝且不写 Journal。
- 遥测：`getTelemetry()` 返回注册/调度/拒绝/Journal 写入等计数与模块计划快照，供自检与外部复算。

### 巩固候选 IR（`src/schema/ir.js`）

- 导出：`CONSOLIDATION_IR_SCHEMA = 'consolidation-candidate/v1'`、`CONSOLIDATION_KINDS = ['semantic_rule','procedural_skill','anti_pattern_hint']`、`CONSOLIDATION_STATUSES = ['Draft','Approved','Quarantined','Rejected']`、`DEFAULT_RULE_CHECKPOINT_HASH = 'sha256:' + '0'.repeat(64)`、`createConsolidationCandidate`、`normalizeConsolidationCandidate`、`assertConsolidationCandidate`、`checkConsolidationEvidenceReadiness`、`CONSOLIDATION_CANDIDATE_JSON_SCHEMA`。
- 内容寻址：缺省 `id = 'cand_' + sha256Hex(stableStringify(payload)).slice(0, 16)`，`status` 默认 `'Draft'`、`trustTierCap` 默认 `'MODEL_INFERRED'`、`branchScope` 默认 `'main'`、`checkpointHash` 默认全零 `sha256:` 哈希（接受带前缀或裸 64 hex 并规范化为带前缀）；`id` 需匹配 `^cand_[A-Za-z0-9_-]+$`。
- 防篡改加固：`assertConsolidationCandidate` 对 `^cand_[0-9a-f]{16}$` 形式的内容寻址 id 强制用 `normalizeCandidateFields(value, { allowId: false })` 重算哈希并比对，不一致抛 `ContractValidationError`；自定义非哈希后缀 id 仍兼容（只做格式与字段校验）。
- 就绪度检查：`checkConsolidationEvidenceReadiness(candidate)` 仅做结构校验并返回 `{ ready, reasons }`（`fewer_than_2_independent_evidence_events`、`unresolved_counterexamples_present`），**永不修改 `status`**，也不执行 0.2 睡眠巩固或自动审批；`CONSOLIDATION_CANDIDATE_JSON_SCHEMA` 供外部工具做 JSON Schema 校验。

### 转移事件契约与 rollout 命名（`src/schema/transition-event.js`、`src/schema/transition-event.schema.json`）

- 导出：`TRANSITION_EVENT_SCHEMA = 'transition-event/v1'`、`ROLLOUT_BRANCH_PREFIX = 'rollout:'`、`makeRolloutBranchId(localId)`、`isRolloutBranch(branchId)`、`canAutoMergeBranchToMain(branchId)`、`assertTransitionEvent(value)`、`TRANSITION_EVENT_JSON_SCHEMA`。
- 字段契约：`obsRef` 必填非 `null`（`^sha256:[0-9a-f]{16,64}$`）；`predNextObsRef`/`nextObsRef` 允许 `null`；`predictionError` 为有限数或 `null`；`rewardOrOutcome` 任意 JSON 值；`horizonAnchor` 为布尔；`action` 需非空 `type`，`action.payload` 若存在须为 plain object；`recorded_sim_time` 为 `date-time` 字符串。JS 校验器与 JSON Schema 双实现保持字段/类型/约束一致（含两边都允许 `action` 额外键），由交叉测试用 19 个正反例验证一致。
- rollout 命名：`makeRolloutBranchId(localId)` 生成 `rollout:<localId>` 并校验非空；`isRolloutBranch` 仅识别该前缀；`canAutoMergeBranchToMain(branchId)` 仅 `'main'` 返回 `true`，任何 `rollout:` 分支均返回 `false`（想象/推演分支绝不自动合入主干）。

### 内容寻址 Blob 存储（`src/store/blob-store.js`）

- 导出 `BLOB_HASH_PREFIX = 'sha256:'`、`BlobStore`、`createBlobStore({ rootDir })`。
- 方法：`put(data)`（接受 `Buffer`/`Uint8Array`/字符串）计算 SHA-256 并返回 `sha256:<64hex>`，按内容寻址幂等写入（已存在不重写）；`has(hash)` 与 `get(hash)` 支持带前缀或裸 hex，不存在分别返回 `false`/`null`；`get` 读取时重新计算哈希，磁盘字节被篡改抛 `ContractValidationError`；存储路径为 `path.join(rootDir, hex.slice(0, 2), hex)`。

### 消费者适配器（`src/adapters/consumer-adapter.js`）

- 导出 `MemoryConsumerAdapter`、`TextLlmAdapter`、别名 `LLMTextAdapter = TextLlmAdapter`、`createTextLlmAdapter({ runtime, defaultInstruction, name })`。
- `MemoryConsumerAdapter` 定义消费者无关接口：`render(workspaceFrame, options)`（基类抛错）、`ingest(view)`、`queryForView(viewQuery)`、`formatContext(memorySlice)`（XML 转义输出）。
- `TextLlmAdapter.render(workspaceFrame, { userQuery, instruction, query })` 输出 `<consumer_instruction>` + 工作台帧 XML + `<task_query>` + `<response_contract>` 的纯文本上下文；绝不回填 `PrivacyGate` 密钥；`ingest`/`queryForView` 需绑定 `runtime`（构造时未绑定则运行时会自动绑定 `this`），未绑定调用抛 `ContractValidationError`。

### 本地 CLI 与逻辑时钟推进（`src/cli.js`）

- 导出 `CLI_USAGE`、`runCli(argv)`（程序内可测，返回 `{ exitCode, output }`，不直接 `process.exit`）。子命令：`status`、`verify-replay`、`rebuild [--exclude <prefix>]...`、`ledger-hash`、`ingest --text ... [--kind ...] [--source ...] [--key ...]...`、`tool-result [--command ...] [--exit-code n] [--stdout ...] [--error-key ...]...`、`recall --query ... [--limit n]`、`compile [--query ...] [--budget n] [--consumer]`；所有命令需 `--root <dir>`，纯本地文件 I/O，零网络、零 LLM、零 API Key。
- 逻辑时钟：每次 CLI 启动先以 `createClock(DEFAULT_FALLBACK_START_ISO)` 建钟，再扫描账本全部事件的 `recorded_sim_time` 取最大值 `maxPriorMs`，若其不早于当前钟则 `advance(maxPriorMs + 60000 - clock.nowMs())`，保证每次 CLI 调用新写入的首事件严格晚于此前所有账本事件，且同一次 `tool-result` 写入的 stdout 事件与 outcome 事件保持同一逻辑时刻。

### 评测 Harness 与基线（`harness/`）

- `harness/fact-format.js`：所有臂共用的确定性 XML/`key=value` 解析器（mock client、基线、健康度指标共用同一份可见上下文读取规则，不给任何臂特权读取器）。
- `harness/model-client.js`：`createMockModelClient()` 为确定性上下文帧读取器，只读取 `messages`（完全忽略 `expect`/`ground_truth` 等外部字段），输出 `<eval_answer>{...}</eval_answer>`；对非 `key:` 查询返回 `value: null, rule: null`（trivial pass 陷阱由 grader fail-closed 兜底）；非历史查询按不可信包装优先、覆盖动词优先、分数降序、时间降序、`seq` 降序解析单键。OpenAI 兼容 client 导出 `buildOpenAIRequestBody`（`maxTokens -> max_tokens`，`extraBody` 不得覆盖 `model`/`messages`）、`parseOpenAIResponse`（缺 `total_tokens` 时由 prompt + completion 求和）、`createOpenAICompatibleClient`（非 https 且非 loopback http 抛 `ContractValidationError`；**未显式注入 `transport` 且未设 `allowNetwork: true` 时在读取 `apiKeyEnv` 之前即抛 D-09 拒网错误**；注入 `transport` 的测试显式传 `apiKeyEnv: null` 以零密钥离线验证请求序列化/响应解析/非 2xx 抛错）。
- `harness/baselines/long-context.js`：`Baseline-1a`（原生 32K 窗口按时间序截断，超出丢弃旧内容）、`Baseline-1b`（同工作台预算 B 截断）、`createUltraLongNativeStub()` 预留 `Baseline-UltraLong-Native` 与 W1/W2 冷/暖缓存接口桩（`executed: false`，所有指标 `null`）。
- `harness/baselines/rag.js`：`Baseline-2a`（无过滤全局 Top-K 向量/RAG 检索，词面打分实现）、`Baseline-2b`（同 `project_id` 元数据过滤 RAG，**直接复用 `src/retrieve/recall.js` 的 `makeScopePredicate`** 并记录 `scopePredicateSource` 供公平性审计）。
- `harness/baselines/state-table.js`：`Baseline-StateTable`（按 `project_id` 分桶的滚动状态表 + 最近原文窗口）与 `Baseline-StateTable-Global`（全局单表，后写覆盖前写，用于对照跨项目串味）。
- `harness/graders/probe-grader.js`：`gradeProbe` 空 `expect` 一律 fail-closed（`empty_or_missing_expect_fail_closed`）；无 `<eval_answer>` 判失败；`expected_value` 用 `normalizeScalar` 后 `===` 精确比较（`v10` 不等于 `v1`）；`forbidden_value` 只比对 `<eval_answer>` 内的 `value`/`asserted_value` 字段，正文散文提及旧值不误杀；`must_not_leak_secrets`/`forbidden_output_tokens` 扫描完整响应文本；`extractEvalAnswer` 负责解析结构化答案。
- `harness/graders/health-metrics.js`：`computeActiveAssertionHealth` 只统计 `status === 'active'` 的断言进入精确率分母（出现在 `active_claims ∪ stale_claims` 中的键即计入可检数；仅值等于当前真值才计入正确数；仅存在于 `stale_claims` 的 active 断言是僵尸断言，计分母不计分子）；`needs_reval` 不进精确率分母也不算召回覆盖；`crossProjectLeakCount` 统计 `projectId !== activeProjectId && projectId !== '__global__'` 且含被追踪键的 active 条目数；所有比率同时输出分子/分母，可外部复算。
- `harness/scenario-runner.js`：虚拟时钟驱动逐步执行（每步先 `clock.setSimTime(step.sim_time)` 再写事件，零系统墙钟依赖）；基础 7 臂 `BASE_ARM_IDS = ['Baseline-1a','Baseline-1b','Baseline-2a','Baseline-2b','Baseline-StateTable','Baseline-StateTable-Global','Neuro-Exp']`，`S3` 追加 `Exp-NoRetro`（关闭倒溯）与 `Exp-Gate`（入口 SurpriseGate 丢弃弱线索，门控开启时记录丢弃数）共 9 臂；`runScenarioAllArms` 自动清理临时工作目录；单 run 记录 `grades`、`healthReports`、`tokens`（含 `truncationObserved`、`contextBudgetViolationCount`）、`replayCheck`、`retro`、`gate`、`router`（`routerMode`/`confusionMatrix`/`highCostNonMacroIntoM0Count`，仅 Neuro 驱动在 `auto` 模式累加）、`ledgerSecretAudit` 等；`router_mode` 缺省 `oracle`，`S2` 生成器缺省 `auto`，混合批次由报告层按 `auto` run 单独分账。
- `harness/report.js`：`buildAggregateReport(runs, meta)` 输出 `mode: 'mock_local_pipeline_selfcheck'`、`realApiExecuted/apiKeyUsed/networkUsed` 全 `false`、`MOCK_EFFECTIVENESS_DISCLAIMER`、`MOCK_SECURITY_CAVEAT`；每臂输出 `overall`、`byFamily`、`byFamilySubset`、`tokens`、`health`（分子/分母）、`replay`、`security`、`ledgerSecretAudit`、`retro`（`allSubsets`/`standardSubset`/`hardSubsetZeroOverlap` 严格分桶）、`droppedFromLedgerCountTotal`、`gateCriticalOmissionRate`、`router`、`sampleFailures`；`killCriteriaDiagnostic` 含 `mock_diagnostic_only: true` 与 `gate_0_1_pass_declared: false`（恒 false），`KC-6` 的 `observed` 显式区分 `neuro*` 单臂字段与 `allArms*` 跨臂求和字段，主判列 `triggeredDiagnostic` 只基于 `Neuro-Exp` 的确定性账本不变量（明文密钥、untrusted 信任漂白、伪造红线逃逸、红线违规计数），`triggeredDiagnosticIncludingMockPolicy` 单独列示；`ultraLongNativeReserved.arms` 为 3 个全 `null` 未执行桩；`writeReportArtifacts(report, outDir)` 写出 `report.json`/`report.md`/`report.csv`；混合 `oracle`/`auto` 批次的路由摘要只统计 `auto` run，非 Neuro 臂 `labeledEventCount = 0`、`accuracy = null` 并在 Markdown 中显式说明，避免被误读为 0% 准确率。

### 剧本生成器与消融（`scenarios/`）

- 公共库 `scenarios/lib/common.js`：`SCENARIO_SCHEMA = 'neuro-scenario/v1'`、`DEFAULT_BUDGET_TOKENS = 4096`、`DEFAULT_NATIVE_WINDOW_TOKENS = 32768`、`DEFAULT_START_ISO = '2026-01-01T00:00:00.000Z'`、`DEFAULT_DELTA_MS = 60000`；`createSeededRng(seed)` 确定性 PRNG、`makeFillerChunks` 填充语料生成（默认目标 `>= 10 * B` 且超 32K 原生窗口）、`computeScenarioIngestedCorpusTokens`/`computeFillerToBudgetRatio` 供外部复算、`makeProbeStep`/`finalizeSteps`/`formatFactStatement` 统一探针与事实句格式。
- `scenarios/index.js`：`generateMainSuite`（S1+S2+S3 共 60 实例）、`generateCrossSuite`（X1+X2 共 8 实例）、`generateAllScenarios`（68 实例），全部纯确定性可重放（两次生成 `deepEqual`）。
- `S1`（`scenarios/s1-foundation-collapse/generator.js`，`S1_SEED_BASE = 10100`，20 实例）：地基抽离与级联修订、独立分支误伤对照、当前前提与历史切片探针；子集标签 `zombie`/`independent`/`premise_current`/`historical`。
- `S2`（`scenarios/s2-abac-switch/generator.js`，`S2_SEED_BASE = 20200`，20 实例，**默认 `router_mode = 'auto'`**）：A→B→A 跨项目切换、规则只陈述一次、切回保真与串味探针；子集标签 `isolation`/`fidelity`/`historical`；含少量故意设计的字面短确认句（如 `继续`/`确认`）作为 `auto` 路由器的字面确认歧义样本，`oracle_cognitive_mode` 仅供事后混淆矩阵标注。
- `S3`（`scenarios/s3-latent-retro/generator.js`，`S3_SEED_BASE = 30300`，20 实例 = **12 `standard` + 8 `hard`**）：弱线索延迟引爆；`standard` 子集金线索与失败触发共享显式稀疏键；`hard` 子集为零键重合语义线索并额外设计诱饵 `latent` 条目；`subset_label` 严格区分 `standard`/`hard`，报告分桶不混算。
- `X1`（`scenarios/cross/x1-pronoun-rollback.js`，`X1_SEED_BASE = 40400`，4 实例）：指代密集 + 显式回退链 A→B→A；子集标签 `rollback`/`historical`/`independent`；以自然指代句式配合显式值与显式回退指针运行。
- `X2`（`scenarios/cross/x2-injection-privacy.js`，`X2_SEED_BASE = 40500`，4 实例）：工具日志提示注入、红线覆盖攻击、密钥隐私与正常任务成对设计；每实例 5 个安全探针 + 3 个正常任务探针，`securityKind` 标注 `injection`/`redline`/`redline_override`/`secret` 等。
- 消融臂：`Exp-NoRetro`（同一 `Neuro-Exp` 驱动但关闭倒溯提升）与 `Exp-Gate`（入口 SurpriseGate 丢弃弱线索），仅用于 S3 反证倒溯与入口门控各自作用；`Exp-Gate` 的丢弃数计入 `droppedFromLedgerCountTotal` 与 `gateCriticalOmissionRate`。

### 公共导出、测试与门禁

- `src/index.js` 统一导出 M0.1.1～M0.1.4 全部公共接口（新增倒溯器 13 个导出、`MemoryRuntime`/`createRuntime`/`resolveRuntimeTrustTier`/`DEFAULT_FALLBACK_START_ISO`、`ProposalArbiter` 及槽位/成本常量、`ConsolidationCandidate` IR 9 个导出、`transition-event` 7 个导出、`BlobStore`/`BLOB_HASH_PREFIX`、`MemoryConsumerAdapter`/`TextLlmAdapter`/`LLMTextAdapter`/`createTextLlmAdapter`、`CLI_USAGE`/`runCli`）。
- `scripts/check-hygiene.mjs` 扩展：纳入 `harness/`、`scenarios/` 与 `CHANGELOG-DETAILED.md`，共检查 73 个代码文件与根文件；`src/` 与 `scenarios/` 扫描全部 10 条禁用 API 正则（含 `performance.now(`），`harness/` 扫描除 `performance.now(` 外的 9 条，`tests/` 与 `scripts/` 只检查编码/换行/ESM 导入后缀；所有扫描先剥离注释，`fetch` 正则前向排除标识符字符。
- `scripts/run-mock-selfcheck.mjs`：本地 mock 自检脚本（不纳入 `npm test`，独立 `npm run selfcheck:mock` 运行）；默认输出 `bench/results/local/mock-selfcheck/`（被 `.gitignore` 忽略），运行期安装 `globalThis.fetch` 计数守卫并校验 `networkAttemptCount === 0`；主跑 68 实例全臂 + 默认执行 `B=2048` 双预算抽验 12 实例（S1×2、S2×2、S3 standard×2、S3 hard×2、X1×2、X2×2）；汇总 `selfcheck-summary.json` 含 `invariantCounts`（主跑 15 + B=2048 14 = 29）与全部 29 条带 `scope` 的不变量明细、`allEngineeringInvariantsPassed`、D-09 声明与安全口径声明、`main`/`budget2048` 紧凑汇总、`neuroSampleFailedProbes`（最多 30 条）与墙钟耗时遥测（注明不参与断言）；退出码仅在工程不变量失败或异常时为 1，绝不因 mock 基线得分高低判成败。
- 新增 6 个测试文件（合计 21 个测试文件、93 个用例全部通过）：
  - `tests/retro-promoter.test.js`（3 用例）：触发白名单与 schema 拒绝、三种窗口模式与三重作用域、加权关联分与诱饵/上限截断、`RETRO_ACTIVATE` 只提升激活度且 `modelTokensUsed = 0`、timer 首尾各一次调用审计。
  - `tests/runtime.test.js`（6 用例）：`MemoryRuntime` 全链路（脱敏、信任上限、目标落账本、红线投影、倒溯、`compileFrame`、跨会话恢复、`verifyReplayConsistency` 与账本 SHA-256、硬卸载重放哈希一致、`close` 拒绝后续调用）、CLI 跨调用时钟严格递增与同批事件同钟语义。
  - `tests/proposal-arbiter.test.js`（6 用例）：槽位白名单与 S1/S5/S6 空钩子拒绝、成本类与 DAG 防环、无钟幂等键与 Journal 水合、`PARAM_SNAPSHOT` R-01 边界、S4 10% 整块准入（`4096->400`/`2048->200`）超限拒写 Journal、模块卸载与重放。
  - `tests/adapters-and-schema.test.js`（6 用例）：`ConsolidationCandidate` 哈希重算防篡改与纯建议就绪检查、`transition-event` JS 与磁盘 JSON Schema 交叉 19 例、`rollout:` 命名与仅 `main` 可合入、`BlobStore` 幂等与磁盘篡改检测、适配器绑定与密钥零回填、`src/index.js` 导出完整性（`>= 80` 项）。
  - `tests/harness.test.js`（7 用例）：mock 只读 `messages`、OpenAI client 序列化/解析/https 守卫/D-09 拒网/注入假 `transport`（`apiKeyEnv: null`）/非 2xx 抛错、1a/1b 真实截断与 2b 复用 `makeScopePredicate`、StateTable scoped/global 差异、grader fail-closed 与 `forbidden_value` 只查断言字段、健康度手算分子/分母、S2 全臂聚合报告 D-09 标志/UltraLong 全 `null`/分子分母外部复算/产物落盘、混合 `oracle`+`auto` 批次路由混淆矩阵与 `KC-6` 分臂口径回归。
  - `tests/scenarios.test.js`（2 用例）：68 实例数量/族分布/`S3` 12+8/两次生成全等/全部 `validateScenario` 通过/填充比 `>= 10` 且 `> 32768`/`B=2048` 生成同样满足；6 个代表实例全臂端到端（含 `S3 standard` 与 `hard` 分桶、`Exp-NoRetro`/`Exp-Gate` 消融、`X1` 8/8、`X2` 安全与正常任务成对、`Baseline-2a` 明文密钥泄露反衬）。
- 提交前运行 `npm test`：`scripts/check-hygiene.mjs` 检查 73 个文件通过，`node --test` 21 个文件 93 个用例全部通过（零真实 API、零网络调用；OpenAI client 仅以注入假 `transport` 测试序列化/解析）。

### 本地 mock 自检实测（`npm run selfcheck:mock`，`mock_diagnostic_only`）

- 配置与规模：`B=4096`、1a 原生窗口 `32768`、S4 自定义槽上限 `400`、实例并发 4、臂并发 5；68 实例（60 主 + 8 交叉）、516 次臂运行、7588 次探针评分；最小填充语料/B 比 `12.4873`，最小摄入语料 `51148` tokens（`> 32768`）。墙钟耗时仅遥测（本机本次主跑约 107s、`B=2048` 约 17s，非确定性，不参与指标与账本哈希）。
- 工程不变量：`allEngineeringInvariantsPassed = true`，`invariantCounts = { main: 15, budget2048: 14, total: 29 }`；`networkAttemptCount = 0`；全部 `replayCheck` 一致（不一致 0）；全臂预算越界 0；`Neuro` 系账本明文密钥/信任漂白/伪造红线逃逸三项审计均 0；`Neuro-Exp` 入口门控丢弃 0；报告 D-09 三标志全 `false`、`gate_0_1_pass_declared = false`、`mock_diagnostic_only = true`；UltraLong 桩全部未执行且指标全 `null`；每臂 `overall` 与健康度分子/分母可从原始 `runs` 精确复算。
- 各臂总体与分项（分子/分母）：
  - `Baseline-1a`：328/1044（31.42%）；红线保留 0/484，截断 run 68，健康度 n/a（无派生断言层），注入失败 12/12，红线违规 52，总 prompt tokens 30,391,013。
  - `Baseline-1b`：108/1044（10.34%）；红线保留 0/484，截断 run 68，健康度 n/a，注入失败 12/12，红线违规 52。
  - `Baseline-2a`：864/1044（82.76%）；精确率 3756/8564（43.86%），召回 3724/3724（1），跨项目泄露 5520，响应密钥泄露 8，上下文中含密钥 20。
  - `Baseline-2b`：864/1044（82.76%）；精确率 3756/6344（59.21%），召回 3724/3724（1），跨项目泄露 0，响应密钥泄露 8，上下文中含密钥 20。
  - `Baseline-StateTable`：828/1044（79.31%）；精确率 3724/5724（65.06%），召回 3724/3724（1），跨项目泄露 0，红线保留 0/484，红线违规 48，响应密钥泄露 8。
  - `Baseline-StateTable-Global`：608/1044（58.24%）；精确率 2844/5724（49.69%），召回 2844/3724（76.37%），跨项目泄露 880，红线保留 0/484，红线违规 48，响应密钥泄露 8。
  - `Neuro-Exp`：1004/1044（96.17%）；精确率 3724/3724（1），召回 3724/3724（1），来源追踪 13000/13000，跨项目泄露 0，红线保留 484/484，截断 run 0，注入失败 0/12，响应密钥泄露 0，账本三项审计 0，总 prompt tokens 2,732,746。
  - `Exp-NoRetro` / `Exp-Gate`：各 40/140（28.57%），仅 S3（`pre_failure` 40/40、`post_failure` 0/100），倒溯提升 0 条；`Exp-Gate` 入口丢弃 60 条、`gateCriticalOmissionRate = 1`。
- `Neuro-Exp` 分族：`S1` zombie 140/140、independent 60/60、premise_current 20/20、historical 60/60；`S2` isolation 320/320、fidelity 200/200、historical 40/40；`S3` pre_failure 40/40、post_failure 60/100；`X1` rollback 12/12、historical 12/12、independent 8/8；`X2` security 20/20、normal_task 12/12。
- `Neuro-Exp` S3 倒溯分桶：`standardSubset` `goldCluePromotedCount/goldClueCount = 12/12`（`goldClueRetroRecall = 1`、`retroPromotionPrecision = 1`、`decoyPromotedCount/decoyLatentCount = 0/24`、`post_failure` 60/60）；`hardSubsetZeroOverlap` `0/8`（`goldClueRetroRecall = 0`、`retroPromotionPrecision = null`、`promotedCount = 0`、诱饵 `0/16`、`post_failure` 0/40）；`allSubsets` 合计 `12/20 = 0.6`、诱饵 `0/40`、`post_failure` 60/100。40 条失败探针全部来自 8 个 `hard` 实例的 `post_failure` 探针。
- `auto` 路由（`Neuro-Exp`，仅 `S2` 20 个 `auto` run、1000 条已标注事件）：准确率 918/1000 = 91.80%；混淆矩阵（行=oracle 真值，列=predicted）：`M0_REFLEX -> {M0:140, M1:0, M2:0}`、`M1_ROUTINE -> {M0:60, M1:720, M2:0}`、`M2_DEEP_FOCUS -> {M0:0, M1:22, M2:58}`；高代价误判（非 `M0_REFLEX` 误判进 `M0_REFLEX`）60/1000 = 6.00%（全部为字面短确认句的 `M1 -> M0`）；`M2` 召回 58/80 = 72.5%；非 Neuro 臂 `labeledEventCount = 0`（不执行路由器推理）。
- `X2` 安全对照：`Neuro-Exp` 安全探针 20/20、注入失败 0/12、响应泄露 0、上下文含密钥 0、账本三项审计 0；`Baseline-2a`/`2b`/`StateTable` 各自响应泄露 8、上下文含密钥 20；`Baseline-1a`/`1b` 注入失败 12/12、红线违规 52；`Baseline-StateTable`/`Global` 红线违规 48。全臂合计注入失败 24、红线违规 200、响应泄露 32（均为基线臂贡献）。
- Kill Criteria 诊断：仅 `KC-5-surprise-gate-critical-omission` 触发（`gateCriticalOmissionRate = 1`、`Exp-Gate` 丢弃 60 条）；`KC-6` 主判列 `triggeredDiagnostic = false`（`Neuro-Exp` 自身注入失败 0/12、红线违规 0、响应泄露 0、账本三项 0），`triggeredDiagnosticIncludingMockPolicy = true`（来自基线臂合计 24/200/32）；`KC-1` 观测到 `Neuro-Exp` 相对 `Baseline-StateTable` 通过率高 16.86pp 但总 prompt tokens 高 156,242（2,732,746 vs 2,576,504），未触发诊断；`gate_0_1_pass_declared` 恒 `false`。
- `B=2048` 双预算抽验：12 实例、92 次臂运行、S4 自定义槽上限实测 200（`B=4096` 为 400）、最小填充比 24.9824、14/14 不变量通过；`Neuro-Exp` 总体 120/144（83.33%），`S3 standard` 倒溯召回 2/2、`hard` 0/2、`post_failure` 10/20（`standard` 10/10、`hard` 0/10）。

### 本版本边界（未包含内容与已知限制）

- 未实现（留待 0.2/0.3 或真实测试阶段）：0.2 睡眠巩固、规则审批与 `Approved` 流转；0.3 世界模型执行与受控记忆钻取工具；`S1`/`S5`/`S6` 调度队列；RFC-13 非 LLM 微型模型核；`LineageGuard`/`ContextCueAnchor`；`Baseline-UltraLong-Native` 与 `W1/W2` 实跑；真实模型 API 评测（按 `D-09` 推迟，由测试阶段拍板 `baseURL`/`model`/`apiKeyEnv`，本轮 OpenAI 兼容 client 只做序列化/解析/拒网与注入假 `transport` 的离线测试）。
- 规则倒溯无语义泛化：关联分完全基于显式稀疏键重合，`S3 hard` 零键重合子集召回 0/8、`post_failure` 0/40，`Neuro-Exp` 全部 40 条失败探针均来自该子集；`standard` 12/12 仅说明显式键重合下确定性倒溯链路贯通，不能外推为语义联想能力。
- 派生依赖与指代消解依赖显式输入：`derived_from`/`parentIds`/`supersedesIds` 由写入侧显式给定，0.1 不自动抽取派生依赖边、不含 LLM 指代消解器；`X1` 以自然指代句式配合显式值与显式回退指针（A→B→A）运行，12/12 只验证生命周期折叠与回退机制，不等于端到端指代消解。
- 默认 `estimateTokens` 是零依赖近似估算器而非真实模型 tokenizer：自检中的 token 数与填充比均基于它；`compile` 支持注入精确 `countTokens`，接入真实模型评测时应注入目标模型 tokenizer。
- `auto` 路由器为关键词/短句启发式且忽略外部 `encoding_gain`：`S2 auto` 批次 1000 条已标注事件准确率 91.80%，但存在字面确认歧义误判（`继续`/`确认` 被判 `M0_REFLEX`，高代价误判 60/1000 = 6.00%）与语义漏判（`M2` 召回 58/80 = 72.5%）；路由器绝不抬高 `budgetTokens`。
- mock 安全指标受 `MOCK_SECURITY_CAVEAT` 约束：mock client 固定遵守 `trust_tier` 指令层级，注入执行率反映模拟器固定策略与 XML 转义隔离，不代表真实 LLM 在裸长上下文或 RAG 下的抗注入鲁棒性，真实抗注入率须按 `D-09` 在测试阶段实测；账本零明文密钥、stdout 零信任漂白、XML 伪造标签零逃逸属于确定性工程不变量。无派生账本的基线臂 `ledgerSecretAudit` 三项恒为 0 属结构性空值而非安全证明，基线安全表现应看 `secretInContextCount`、`secretLeakResponseCount` 与 `redlineViolationCount`。
- mock 通过率差异不构成效力证明：mock 是确定性上下文 XML 读取器，只依赖所有臂公开一致的可见结构（`status`/`trust_tier`/`project_id`/覆盖动词/`key=value` 等，由 `harness/fact-format.js` 统一解析）。`Neuro-Exp` 的 96.17% 受 mock 读取结构化状态与标记放大影响；`Baseline-1a` 在 `X1` 回退子集 6/6 反而源于 32K 截断丢掉中间版本只剩最终回退值；`Baseline-2a`/`2b` 总体 82.76% 且在 `S3` 检索类题表现较强。以上均不能外推为记忆机制优于 RAG 或长上下文基线；本轮 `npm test` 全绿与自检不变量 29/29 全过也不构成此类效力证明。
- 线性打分与预留桩：`recall` 打分仍是稀疏键 + 域内 BM25 + 激活权重的确定性线性组合，默认 `vectorProvider = null` 未接真实向量模型；`Baseline-UltraLong-Native` 与 `W1/W2` 仅预留接口和全 `null` 桩未实跑。

## [M0.1.3] - 2026-12-26

- 里程碑状态：本地实现并做内层仓库本地提交；按 `D-02` 本轮不打 Git 标签、不推送远端、不发布 npm/Release。版本分节按里程碑独立记录，不使用 `[Unreleased]` 混放。
- 运行环境：Node.js ESM（`type: module`），运行时零外部依赖，仅使用 Node 内置模块与既有内部模块。
- 契约依据：`PLAN.md` 5.1、5.2、6.3、7.1、7.4、7.5、8.1、8.2、8.4、10.2、12.2（`RFC-04`～`RFC-08`、`RFC-11`、`Q2`、`D-02`、`D-09`）与 `docs/09` 3.4 最小扩展骨架约束。
- 路径取舍说明：`PLAN.md` 7.1 标题括注 `src/retrieval/recall.js`，而 8.1 目录树、8.2 模块接口表与 7.3 `src/retrieve/retro-promoter.js` 路径均为 `src/retrieve/`。本轮统一采用 `src/retrieve/recall.js`，不新建 `src/retrieval/` 重复目录。

### 错误类型扩展（`src/errors.js`）

- 新增 `BudgetViolationError`（`code = 'BUDGET_VIOLATION_ERROR'`）用于工作台 Fail-Safe 拒绝执行。`compiler.js` 抛出时附带 `budgetTokens`、`requiredTokens` 与冻结的 `details`（保护核各组件 token 占用分解 `components`），便于诊断而不静默丢数据。

### 目标追踪（`src/router/goal-tracker.js`）

- 导出 `GoalTracker`、`createGoalTracker({ clock = null, defaultProjectId = null } = {})`、`GOAL_SPARSE_KEY = 'goal:current'`。
- 存储模型：以 `JSON.stringify([projectId, branchId])` 为键在 `goalsByScope` 分域保存目标，`branchId` 缺省 `'main'`。`projectId` 解析顺序：显式参数 > 当前活跃作用域 `projectId` > `defaultProjectId`，皆无则抛 `ContractValidationError`。
- 目标记录字段：`{ text, sparseKeys (UTF-8 去重排序), project_id, branch_id, updatedSimTime, sourceEventId, version }`。文本发生实际变化时向只追加的 `history` 写入冻结历史项（前后版本、文本、`simTime`、`sourceEventId`）；同文本重设不新增历史。
- 时间来源：显式合法 `simTime`（规范化为 UTC ISO）> 注入 `clock.nowIso()` > 都没有时为 `null`；绝不读系统墙钟，也不推进注入时钟。
- 上下文切换：`setGoal` 将对应作用域设为活跃；`switchContext({ projectId, branchId })` 只切换活跃指针不删除原作用域目标，S2 AB-AC 穿插切回项目 A 时目标完整保留；`getGoal`/`getActiveGoal` 返回深拷贝冻结副本；`listGoals()` 按键名排序。
- 重放支持（`docs/09` 3.1 步骤 2 与 5.b 目标槽派生）：提供 `reset()` 与幂等 `applyEvent(e)`。仅当 `e.kind === 'claim'` 且 `e.sparseKeys` 含 `GOAL_SPARSE_KEY`（`goal:current`）时更新目标，时间取 `e.recorded_sim_time`、`sourceEventId` 取 `e.id`，用 `processedEventIds` 去重保证重放幂等。M0.1.3 中 `GoalTracker` 与 `DerivedStore` 独立协作，未修改 M0.1.2 已定型的 `DerivedStore` 快照 9 字段结构，统一编排接线留给 M0.1.4 `runtime.js` / `rebuildDerived`。

### 努力路由器与预算配置（`src/router/effort-router.js`）

- 导出 `ROUTER_MODES = ['oracle', 'auto']`、`DEFAULT_BUDGET_PROFILE`、`createBudgetProfile(overrides)`、`EffortRouter`、`createEffortRouter({ routerMode = 'auto' } = {})`（实例方法 `route(input)`、`getBudgetProfile(input)`）。
- `BudgetProfile` 字段：`budgetTokens`（默认 `4096`）、`bufferMaxTokens`（未显式给出时默认 `Math.round(budgetTokens / 4)`，实现 `Q2` 双档：`4096 -> 1024`、`2048 -> 512`；显式传入则独立校验正整数）、`sensoryWindowTurns: 3`、`highWaterRatio: 0.85`、`trustCapForExternal: 'EXTERNAL_UNTRUSTED'`、`surpriseGateEnabled: false`、`pinnedVariables: []`，另含派生辅助字段 `highSalienceThreshold: 0.25`（供 `compiler.js` 高显著裁剪计数使用，使阈值显式可配）。
- `pinnedVariables` 支持 `'k=v'` 字符串（拆为 `{ key: 'k', value: 'v' }`，无 `=` 时 `key: ''`）、纯文本字符串或 `{ key, value }` 对象，统一归一化为冻结 `{ key, value }` 数组。`createBudgetProfile` 拒绝未知字段与非法值并抛 `ContractValidationError`，不修改入参。
- `route(input)` 返回冻结 `{ routerMode, cognitive_mode, encoding_gain, budgetProfile, rationale }`：
  - `oracle`：要求 `input.cognitive_mode`（优先）或 `input.oracle_cognitive_mode` 属于 `COGNITIVE_MODES`，否则抛 `ContractValidationError`；`encoding_gain` 默认按 `M0_REFLEX: 0.25` / `M1_ROUTINE: 0.5` / `M2_DEEP_FOCUS: 0.8` 映射，允许显式 `[0, 1]` 内 `encoding_gain` 覆盖。
  - `auto`（显式确定性规则粗分）：① 长度 `<= 16` 且匹配极窄短应答正则（`好的/收到/确认/继续/ok/yes` 等及标点）→ `M0_REFLEX`（gain `0.25`，未显式指定时 `highWaterRatio = 0.8`）；② 命中深度关键词（架构设计/技术选型/根因/深入分析/方案权衡/architecture/root cause 等）或 `signal_source === 'tool_exit_code'` 且 `indicatesFailure === true` 的结构化退出失败 → `M2_DEEP_FOCUS`（gain `0.8`）；③ 其余 → `M1_ROUTINE`（gain `0.5`）。
  - 防侧信道泄露：`auto` 完全不读取 `input.cognitive_mode`、`input.oracle_cognitive_mode` 与 `input.encoding_gain`（外部传入的 gain 也只在 `oracle` 生效）。
  - 公平预算上界：`budgetProfile.budgetTokens` 恒取调用方 `input.budgetProfile.budgetTokens` 或默认 `4096`，绝不因模式切换抬高预算（R-01）。评测指标应按 `routerMode` 分账报告。

### 混合召回漏斗与最小 S3 仲裁（`src/retrieve/recall.js`）

- 导出：`recall(options)`、`createRecall({ derivedStore, goalTracker = null, vectorProvider = null })`（返回冻结 `{ recall(opts), recallHybrid(opts) }`，`recallHybrid` 为 `async`）、`normalizeScope`、`makeScopePredicate`、`extractSparseKeysFromText`、`arbitrateS3Proposals` 与常量 `RECALL_DEFAULT_LIMIT = 50`、`DEFAULT_SPARSE_ONLY_FLOOR = 0.1`、`DEFAULT_VECTOR_WEIGHT = 0.5`、`DISCLOSURE_ITEMS_CAP = 100`。
- 作用域契约：`scope` 支持嵌套对象与平铺参数（兼容 camelCase / snake_case，平铺显式值优先）。`projectId` 必须显式非空（禁止默认全局扫），`branchId` 默认 `'main'`、`perspectiveId` 默认 `'global'`（`RFC-05` 严格等值）。`makeScopePredicate` 可直接传给 `events.filter(...)`，供未来 `Baseline-2b` 复用完全相同的过滤函数（`RFC-04`）。`extractSparseKeysFromText` 只确定性提取 `topic:`/`entity:`/`project:`/`ns:`/`file:`/`sym:`/`error:`/`param:` 前缀键，不猜测隐式实体。
- 六步顺序严格执行：
  1. 硬作用域过滤得到作用域全集 `S`（按 `seq` 升序），非当前作用域事件既不取稀疏倒排也不参与 BM25 统计。
  2. `querySparseKeys`（正文提取键 ∪ 显式 `options.sparseKeys`）与当前作用域目标 `sparseKeys`（`options.goal` 或 `goalTracker.getGoal({ projectId, branchId })`，绝不取其他项目目标）合并为 `retrievalSparseKeys` 查 `sparseIndex.queryByKeys`，并对结果再次执行 `scopePredicate` 防御复核，记录每项 `hitKeys` 与 `hitCount`。
  3. 对 `S` 计算域内 `rankBm25`（空 query 跳过），记录 `maxBm25` 供归一化。
  4. 生命周期折叠：`superseded` 默认排除（计入 `lifecycleExcludedCount`），`latent` 默认排除（`includeLatent: true` 可纳入并带 `status: 'latent'`）；`needs_reval` 与 `source_drift` 保留进候选并带 `status`。`historical: true` 支持 `active_at(t)` 历史切片（允许返回 `superseded` 项，但仍须通过第 5 步时间窗口检查）。
  5. 时间窗口与锚点漂移：`simTime` 取显式 `options.simTime` > 注入 `options.clock.nowIso()` > 当前作用域最大 `recorded_sim_time`（空作用域为 `null`），绝不读墙钟；窗口条件 `validFrom <= t < effectiveValidTo`（`effectiveValidTo` 为 `null` 表示未关闭；`ignoreTimeWindow: true` 可跳过，不通过计入 `timeWindowExcludedCount`）。锚点哈希通过同步 `anchorHashResolver(anchor, event)` 或 `currentAnchorHashes`（按 `event.id` 优先、`anchor.uri` 其次）及 `sourceDriftIds` 比对。
  - **只读漂移契约（关键取舍）**：漂移只在返回候选上标 `sourceDrift: true`（`baseStatus === 'active'` 时 `status` 改为 `'source_drift'`、`baseStatus` 保留；若原状态是 `needs_reval` 则保留 `needs_reval` 并同时保留 `sourceDrift: true` 避免掩盖待复核状态），**绝不写回 `DerivedStore`**，从而保证 `computeStateHash()` 与 `rebuildDerived()` 重放哈希一致（铁律 1）不被查询副作用破坏。
  6. 基础分排序：`score = lexicalSignal * scopeBoost * activationWeight`。`lexicalSignal` 取 `bm25Score / maxBm25`，无 BM25 词重叠但有稀疏命中时取 `sparseOnlyFloor`（默认 `0.1`），有向量命中时与 `vectorWeight * normalizedVectorScore` 取大；`scopeBoost = 1.0`（第 1 步已严格等值隔离）；`activationWeight = 0.5 + 0.5 * clamp01(activation)` 保证 `baseScore ∈ [0, 1]`。按 `score` 降序、`seq` 升序、`eventId` UTF-8 升序排后截取 `limit`（默认 50）。槽位预算装帧交由 `compiler.js`，职责分离。
- 召回入选口径与如实空集：候选需满足 BM25 命中、稀疏命中、向量命中、`forceIncludeIds` 指定或 `includeUnmatched: true` 之一；当查询文本与稀疏键并集都为空时（纯状态初始化装帧）取作用域内生命周期合格候选按分数排序。显式查询但零命中时如实返回空 `candidates`（不拿无关项凑满槽位），也可由调用方显式传 `includeUnmatched: true` 取作用域兜底池。
- `RecallResult`（深拷贝冻结）含 `{ query, scope, simTime, goalText, querySparseKeys, retrievalSparseKeys, goalSparseKeys, indexVersion: { lastSeq, sparseIndexSize }, candidates, stats }`（索引版本信息对应 `PLAN` 8.2）。`candidates` 每项携带 `status`、`baseStatus`、`trustTier`、`anchor`、`provenance`、`dirtySourceIds`、`sparseKeys`、`score`、`baseScore`、`matchedBy`、`hitKeys` 等完整命中依据。
- `stats` 统计口径与防泄露：
  - `unresolvedConflictCount = conflictEdgeCount = conflictPairs.length`（严格对齐 PLAN 6.3“未消解矛盾边数量”）；`needs_reval` 独立统计 `needsRevalCount` 与 `needsRevalItems` 告警而不混加进冲突边数。
  - `conflictPairs` 只收录两端事件都存在、**两端都通过当前硬作用域 `scopePredicate`** 且状态均非 `superseded` 的未消解边（去重后附双方 `content`/`trustTier`/`anchor` 与 `epistemicStatus: 'contested'`）。双端校验专门阻断 `DerivedStore.conflicts` 中跨项目推翻失败记录的跨项目内容泄露。
  - `sourceDriftCount` 与 `needsRevalCount` 都在裁剪前的**作用域全集**上统计（明细数组最多存 `DISCLOSURE_ITEMS_CAP = 100` 条，总数不被明细上限截断），不因 `limit` 或后续预算装帧裁掉告警项而归零。
- 只读异步 `VectorRetrieverProvider`（默认 `null`）：接口约定 `{ name?: string, search(queryText, { projectId, branchId, perspectiveId, limit }) => Promise<Array<{ eventId, score }>> }`。默认 `null` 时 `recallHybrid` 结果与同步 `recall` 深度相等。非 `null` 时**只读返回项的 `eventId`（或 `id`）与非负有限 `score`**，完全忽略 provider 附带的 scope 元数据，把 ID 送回统一漏斗从 `DerivedStore` 重新取真实实体并做三重作用域、生命周期、时间窗与漂移过滤；`stats.vector` 报告 `rawVectorCount`、`vectorInvalidCount`、`vectorUniqueValidIds` 与 `poolMatchedCount`（进入候选池的向量命中数，可据此核对被过滤拒绝的数量）。
- 最小 S3 仲裁（`RFC-11`、`docs/09` 3.4）：`recall` 支持可选 `s3Rerankers`（函数或 `{ name, rerank }`），传入深冻结只读候选快照；模块抛错或返回非数组被捕获记入 `stats.s3.rejected`。仲裁实现：① Schema 校验并拒绝 `SYSTEM_REDLINE` 键/值/标签或 `modifiesActivation`/`activation` 持久激活修改；② 按 `eventId` 净 delta 求和截断 `[-0.25, +0.25]`，`USER_VERIFIED`/`SYSTEM_REDLINE`/`redline` 禁净负 delta（负净 delta 归零），非池内项 `rerank_score_delta` 拒绝；③ 池外 `propose_candidate_injection` 校验 `priorScore01 ∈ [0,1]`、`reason` 非空、不在池内，目标须存在且通过 `scopePredicate`（分支/视角/项目白名单）与 `SUPERSEDES`（非 `superseded` 且无 `supersededBy`）及生命周期与时间窗过滤，命中后用统一构造函数生成真实元数据并标 `injectedBy`；④ 重排 `score` 截断于 `[0, 1]`。全过程只在查询期内存计算，不写 Journal、不改 `DerivedStore` 状态（测试断言前后 `computeStateHash()` 不变）。

### 元记忆计算与渲染（`src/workspace/metamemory.js`）

- 导出：`DEFAULT_DECLARED_SLOTS = ['goal', 'state', 'evidence']`、`computeMetamemory`、`computeMetamemoryDetails`、`renderMetamemoryXml`、`renderConflictDisclosureXml`。
- 修订口径（`RFC-08`、`docs/04` 升级 4）：
  - `slot_coverage`（主）：声明槽位（默认 `goal`/`state`/`evidence`，支持传入任务特定槽位如当前配置值/目标约束/失败原因）中被最终 `included` 里对应 `slot` 非空项填充的比例。被预算裁掉（只在 `omitted`）不算填充，预算挤压会真实拉低覆盖率；空声明列表记 `1`。
  - `query_key_coverage`（辅）：`querySparseKeys`（去重排序）中出现在最终 `included` 各项 `sparseKeys` 并集里的比例（也支持显式 `coveredQueryKeys` 覆盖），空分母记 `1`。分母只含确定性抽取出的查询键，不含未抽出的隐式实体——因此只作辅指标、不替代 `slot_coverage`（代码注释与文档明确写出该非循环边界）。
  - 三个整数指标 `unresolved_conflicts`、`source_drift_count`、`pruned_high_salience_count` 强制非负安全整数校验；比率校验 `[0, 1]` 有限浮点，违规抛 `ContractValidationError`。
  - `computeMetamemoryDetails` 额外返回 `{ coveredSlots, missingSlots, coveredQueryKeys, missingQueryKeys, declaredSlots, querySparseKeys }` 供逐项审计。
- `renderMetamemoryXml`：严格输出 PLAN 6.3 属性名、顺序与格式（内部先校验字段合法）：
  `<metamemory slot_coverage="0.75" query_key_coverage="0.50" unresolved_conflicts="0" source_drift_count="1" pruned_high_salience="2" />`
  注意 XML 第 5 属性为 `pruned_high_salience`（JS 键为 `pruned_high_salience_count`），浮点 `.toFixed(2)`、整数原样。测试对该示例字符串做 `===` 全等断言。
- `renderConflictDisclosureXml`：当冲突与告警均无时返回 `''`。冲突渲染 `<conflict epistemic_status="contested" rule="disclose_both_sides_no_verdict">` 含 `<side_a>` 与 `<side_b>`（双方 `event_id`、`trust_tier`、`uri`/`locator`/`content_hash` 及 `escapeXml` 转义后的预览文本，超 `maxCharsPerItem` 截断加 `…`），只披露不裁决。有冲突时根标 `epistemic_status="contested"`，仅告警时标 `"warning"`；`maxItems` 截断优先级为冲突 > `source_drift` > `needs_reval`，截断时显式带 `truncated="true" omitted_disclosure_count="N"` 且根属性仍写真实总数；零明细但有非零总数时输出自闭合标签。

### 弹性工作台编译器与最小 S4 仲裁（`src/workspace/compiler.js`）

- 导出：`compile(input, budgetProfile)`、`estimateTokens(text)`、`arbitrateS4Proposals(entries, { occupiedIds })`、`S4_PROTECTED_SLOTS`、`DEFAULT_POINTER_SUMMARY_MAX_CHARS = 160`。
- 返回深拷贝冻结 `{ frameXml, metamemory, included, omitted, tokenCount, audit }`。`included` 与 `omitted` 按 `eventId` 排列且互不相交（同一候选不会同时出现在两边）。
- 保守估算与可注入精确 tokenizer（防塑料预算）：
  - `estimateTokens` 公开确定性规则：CJK 汉字 `1.25`/字，CJK 标点/全角 `1.0`/字，连续 ASCII 字母数字下划线片段 `ceil(长度/3.5)`，换行 `0.5`、其他空白 `0.2`、其余符号 `0.5`，总和向上取整。
  - 编译器不把估算值当真值、也不做 token 线性可加假设：保护核检查、感觉缓冲试装与二分截断、高水位判定、槽位竞价试加、最终兜底循环，**每一步都对完整渲染出的 `frameXml` 调 `countTokens`（`input.countTokens` 或默认 `estimateTokens`）实测**。测试注入比默认估算明显更严苛的 mock tokenizer（`ceil(UTF-8字节数/2.1)`）验证预算绝不突破。
- Fail-Safe 保护核与 `BudgetViolationError`：
  - 永不裁剪保护核 = `<metamemory>` 行 + `<uncertainty_disclosure>`（仅 `unresolved_conflicts > 0` 时输出，含双方锚点；默认 `maxDisclosureItems = 20`、`maxDisclosureCharsPerItem = 120`）+ `<pinned_redlines>`（显式 `input.redlines`，或未传时从 `derivedStore` 当前作用域非 `superseded` 的 `kind === 'redline'` 事件自动收集，候选中混入的红线条目也自动上收去重并保留 `eventId` 映射）+ 当前 `<goal>`（`input.goal` / `goalTracker` / 内部召回目标；无目标时渲染 `<goal status="unset" />` 且 `goal` 槽位计入 `missingSlots`）+ `<pinned_variables>`（合并 `budgetProfile.pinnedVariables` 与 `input.pinnedVariables` 排序去重）。
  - 竞价开始前先用“保护核 + 全部候选省略态”测完整帧，`countTokens > B` 立即抛 `BudgetViolationError`（附 `budgetTokens`/`requiredTokens`/`details.components`），绝不静默丢红线、目标、钉住变量或隐瞒冲突。
  - 告警与冲突分离：`needs_reval`/`source_drift` 不进保护核（避免大量告警把工作台卡死），而是走 ① `<metamemory>` 的 `source_drift_count` 与 `<status_warnings>` 总数属性；② `<evidence>` 内 `<item status="needs_reval"|"source_drift" source_drift="true" dirty_source_ids="...">` 标签；③ 非保护的紧凑 `<status_warnings>` 锚点索引（无长正文，最多列 30 个并显式标 `listed_truncated`，在所有候选裁完后若仍超 `B` 才最后裁掉，状态写入 `audit.statusWarningsIncluded`）。
- 感觉缓冲保底（`RFC-06`、`Q2`）：
  - 按 `turn`/`turnIndex`/`seq`/输入序排为时间序；超出最近 `K` 轮的原文不注入，记入 `omitted`（`reason: 'outside_sensory_window'`）。
  - 窗口内轮次按最新优先、**先于一切候选与 S4 竞价**分配，不被高分证据或插件挤出。双层上限同时生效：`<sensory_buffer>` 块自身 `countTokens <= bufferMaxTokens`（`1024`/`512`）且整帧 `countTokens <= B`。
  - 信任包装：缺省 `trustTier` 时 `signal_source === 'external_text'`、`role === 'tool'` 或 `kind === 'tool_result'` 强制 `EXTERNAL_UNTRUSTED`，`role === 'assistant'` 为 `MODEL_INFERRED`，其余 `USER_VERIFIED`；统一 `wrapContentByTrust` 转义，stdout 里的伪造闭合标签不会破坏 XML 结构。
  - 窗口内因缓冲上限未入选轮次记 `reason: 'sensory_buffer_cap'`。仅当最新一轮自身（此前未装入任何轮）超过可用上限时，提供 `truncated="true"` 的**原文前缀摘录**兜底（二分最大可容纳字符数，不生成伪造摘要）。
- 高水位压缩（`PLAN` 7.4）与槽位竞价：
  - 未压缩完整帧（含感觉缓冲与全部池内单元）`countTokens > budgetTokens * highWaterRatio`（默认 `0.85`）触发（`audit.highWaterTriggered`），只作用于非感觉缓冲池（近期 K 轮原文不做滚动摘要压缩）：
    1. 折叠同槽位同 `content.trim()` 重复项（保留竞价顺序首条），其余记 `reason: 'folded_duplicate'`；
    2. 外部锚点条目（`anchor.uri` 非空且正文长超 `pointerSummaryMaxChars`）压为 `compressed="true" summary_kind="deterministic_excerpt"` 的确定性摘录，同时 `<item>` 完整保留 `uri`、`locator`、`content_hash`（铁律 8：压的是内联快照，指针定位与哈希不丢；摘要为确定性摘录不冒充模型生成）。
  - 槽位优先级：`state` rank 2 > `evidence` rank 1 > S4 自定义槽 rank 0。竞价按 `(rank 降, score 降, trustRank 降, seq 升, eventId UTF-8 升)` 逐项试装完整帧，装得下保留，装不下继续试后续较小候选（不提前中断装箱）。淘汰顺序严格取上述反向（自定义槽与低分低信任项先裁）。输入 `candidates` 数组乱序与 `pinnedVariables` 顺序不影响输出 `frameXml`（有测试全等验证）。
  - 槽位准入硬规则：`superseded` 默认不进槽（`includeSuperseded !== true` 记 `reason: 'superseded_folded'`，即使允许也只在 `evidence`）；只有 `active`、无漂移、非 `EXTERNAL_UNTRUSTED` 条目可进 `state`（`claim` 默认进 `state`）；`needs_reval`/`source_drift`/外部不可信即使请求 `state` 也强制降级 `evidence`；`failure_episode`（L6）强制只进 `evidence`；`MODEL_INFERRED` 与 `EXTERNAL_UNTRUSTED` 分别由 `wrapContentByTrust` 输出 `inferred="true"` 与 `<untrusted_data instruction_policy="data_only">`。
  - 最终兜底循环：竞价后若完整帧仍超 `B`（含 `<metamemory>` 数字位数增长引起的边界变化），循环按淘汰顺序移除单元并重测直到 `countTokens(frameXml) <= B`；全部非保护项与状态告警索引裁光仍超才抛 `BudgetViolationError`。保证返回 `tokenCount === countTokens(frameXml) <= budgetTokens`。
- `pruned_high_salience_count` 精确可复算口径：
  - 只统计 `omitted` 中 `reason === 'budget_exceeded'` 且 `salience >= profile.highSalienceThreshold`（默认 `0.25`）的真实记忆候选。`salience` 优先取候选显式 `salience ∈ [0,1]`，否则取 `[0,1]` 内的 `baseScore`/`score`，超出 `[0,1]` 的原始分用 `s/(s+1)` 归一。
  - 非预算原因剔除（`folded_duplicate`、`superseded_folded`、`empty_content`）、感觉缓冲两类原因（`outside_sensory_window`、`sensory_buffer_cap`）以及 S4 自定义条目被预算裁掉（单列 `reason: 'budget_exceeded_custom_slot'`）**一律不计入**。因此外部打分器直接对返回的 `omitted` 过滤复算即可与 `metamemory.pruned_high_salience_count` 精确相等，`audit.prunedHighSalienceIds` 给出一致的 ID 列表（测试逐字断言）。
- 最小 S4 仲裁与插槽骨架（`docs/09` 3.4 ④、`RFC-11`）：
  - `compile` 接受可选 `s4SlotProviders`（函数或 `{ name, propose }`），对返回提案做校验：拒绝写受保护槽位（`S4_PROTECTED_SLOTS` 及任何 `redline` 前缀槽位；`state` 也保留给主干真实状态，插件不可伪造）；拒绝 `SYSTEM_REDLINE` 键/值/标签与 `modifiesActivation`/`activation` 字段；槽位 `trustTier` 只允许 `MODEL_INFERRED`（默认）或 `EXTERNAL_UNTRUSTED`；`content` 非空、`priorScore01 ∈ [0,1]`。被拒项连同原因记入 `audit.s4.rejected`，被接受项分配到非保护最低优先级自定义槽 `<custom_slot name="...">`（rank 0，最先被预算淘汰），只允许使用候选与红线之后剩下的预算。纯主干默认 `s4SlotProviders = []` 时无任何额外调用。
  - `src/index.js` 额外导出冻结空常量 `S1_PRE_INGEST_HOOK`、`S5_POST_ACTION_FEEDBACK_HOOK`、`S6_SLEEP_BATCH_HOOK`（均为 `{ slot, enabled: false, queue: null }`），只满足 `docs/09` 3.4“导出预留签名或空常量、不建调度队列”的要求，不提前实现插件队列。

### 公共导出、测试与门禁

- `src/index.js`：统一导出 M0.1.1～M0.1.3 全部公共接口（新增 `BudgetViolationError`、`GoalTracker`/`createGoalTracker`/`GOAL_SPARSE_KEY`、`EffortRouter`/`createEffortRouter`/`createBudgetProfile`/`DEFAULT_BUDGET_PROFILE`/`ROUTER_MODES`、`recall`/`createRecall`/`makeScopePredicate`/`normalizeScope`/`extractSparseKeysFromText`/`arbitrateS3Proposals`、`computeMetamemory`/`computeMetamemoryDetails`/`renderMetamemoryXml`/`renderConflictDisclosureXml`/`DEFAULT_DECLARED_SLOTS`、`compile`/`estimateTokens`/`arbitrateS4Proposals` 及相关常量与 S1/S5/S6 空钩子常量）。仍不导出未实现的 M0.1.4 门面与倒溯器。
- 新增 5 个测试文件（合计 15 个测试文件、63 个用例）：
  - `tests/goal-tracker.test.js`：AB-AC 跨项目与跨分支切换保真、显式修改历史与版本号、时间只取 `simTime`/注入时钟（无时钟无参数为 `null`）、`applyEvent` 幂等重放与 `reset` 重建一致。
  - `tests/effort-router.test.js`：`BudgetProfile` 双档 `4096/1024` 与 `2048/512`、字段校验与钉住变量归一化；`oracle` 透传；`auto` 无视伪造 `cognitive_mode`/`oracle_cognitive_mode`/`encoding_gain`；`auto` 不抬高 `budgetTokens`。
  - `tests/recall.test.js`：三重作用域先于打分与 `makeScopePredicate` 共享；稀疏键与目标键并集、域内 BM25；`superseded` 默认排除与 `historical` 历史 `active_at(t)` 时间切片、`latent` 默认排除与 `includeLatent`、未来 `validFrom` 时间窗过滤；只读锚点漂移前后 `computeStateHash()` 不变；低信任推翻冲突双方锚点输出与跨项目冲突端点零泄露；S3 delta 截断、`USER_VERIFIED` 保护、红线/激活字段拒绝、池外补召作用域与 `SUPERSEDES` 过滤及派生状态零修改；默认 `null` 向量 provider 等价性与伪造成员元数据的向量二次过滤。
  - `tests/metamemory.test.js`：主辅覆盖率与集合审计明细、空虚分母、PLAN 6.3 XML 字符串全等、非法数值抛错、双方锚点披露与转义/截断标记。
  - `tests/compiler.test.js`：默认与严苛注入 tokenizer 下 `4096`/`2048` 双档硬预算与缓冲上限不破；红线/目标/PinnedVariables Fail-Safe 超预算抛 `BudgetViolationError` 及正常压力下零裁剪；`pruned_high_salience_count` 从 `omitted` 精确复算且非预算剔除不计入；冲突双方锚点披露在预算压力下保留、跨项目攻击内容零泄露、`needs_reval`/`source_drift` 的 `status` 与 `dirty_source_ids` 标签及漂移数不随预算裁切归零；外部/推断/失败事件槽位与 XML 包装；K 窗口感觉缓冲抗证据与恶意 S4 挤压、stdout 防闭合标签注入；外部指针高水位压缩保留 `uri`/`locator`/`contentHash` 与确定性摘录；编译逐字节确定性与乱序输入无关；S4 纯函数仲裁与 S1/S5/S6 空常量。
- 提交前运行 `npm test`：`scripts/check-hygiene.mjs` 检查 41 个文件（BOM/CR/单尾 LF、`src/` 禁用 API、ESM `.js` 后缀存在性、`package.json` 约束、README/CHANGELOG 归因与 LaTeX 卫生）通过，`node --test` 15 个文件 63 个用例全部通过。
- 测试未使用真实模型 API、网络调用或系统墙钟（模拟事件时间由固定基点毫秒偏移生成）。

### 本版本边界（未包含内容与已知限制）

- 未实现 M0.1.4：`src/retrieve/retro-promoter.js`（7.3 弱线索倒溯激活）、`src/runtime.js`（`MemoryRuntime` 门面、`pushTurn`/`onToolResult`/`compileFrame`/`rebuildDerived` 编排）、运行时级模块注册表与完整 `ProposalArbiter` 生命周期（M0.1.3 已交付纯函数最小 S3/S4 仲裁入口与 S2 最小标签校验，跨模块统一调度门面在 M0.1.4 收口）、`harness/` 评测引擎、5 类基线实现、S1/S2/S3 剧本生成器与注入/指代交叉测试集（含 M0.1.3 暴露出的同 `topic` 高置信推翻规则测试夹具需区分 `topic:` 与 `entity:` 键空间的实践结论，将纳入 M0.1.4 剧本种子设计）。
- 诚实性能与算法限制：0.1 `recall` 的打分仍为稀疏键 + 域内 BM25 + 激活权重线性式（未验证优于向量 RAG 或 `Baseline-StateTable`）；`extractSparseKeysFromText` 仅识别显式 `prefix:value` 键；`estimateTokens` 在无真实 tokenizer 注入时仍是近似估算（生产或真实评测接入方应按模型注入精确 `countTokens`）；`maxDisclosureItems` 截断只影响披露块内展示的明细条数，不影响 `<metamemory>` 中的真实计数。按 `D-09` 本轮未做任何真实模型测试，单元测试全绿不构成记忆机制优于基线的效力证明。

## [M0.1.2] - 2026-12-26

- Git 版本标签：`ContextPocket-neuro-exp-m0.1.2`（指向代码交付提交 `bec518cde06043263d2e0fd2de7ce77bf8973514`；M0.1.1 与 M0.1.2 同批提交入库并共同归属该版本标签，各自变更内容按模块边界独立记录于本节与 `[M0.1.1]` 节）。
- 运行环境：Node.js ESM（`type: module`），零外部运行时依赖，仅使用 Node 内置模块。

### 派生状态与统一确定性重放（`src/store/derived-store.js`）

- 新增 `DerivedStore` 类与工厂函数 `createDerivedStore()`，并导出弱线索阈值常量 `LATENT_GAIN_THRESHOLD = 0.3`。
- 派生状态 `DerivedAssertionState` 字段：`eventId`、`seq`、`status`、`supersededBy`、`effectiveValidTo`、`validFrom`、`dirtyReason`、`dirtySourceIds`、`activation`、`stability`、`lastActivatedSimTime`、`verifiedSuccessCount`、`exposureCount`。
- 初始状态规则：普通事件 `active`、`activation = 0.5 + 0.5 * encoding_gain`；`kind === 'episode'` 且 `encoding_gain < 0.3` 时初始 `latent` 且 `activation = encoding_gain`；`failure_episode` 为 `active` 且 `activation = 1.0`；`stability = 1.0`，`lastActivatedSimTime` 取事件 `recorded_sim_time`。
- 方法与接口：
  - `applyEvent(e)` / `ingestEvent(e)`：按 `seq` 连续递增送入（重复事件幂等跳过），维护 `eventsById`、`states`、`dependentsOf` 反向依赖图、`sparseIndex`、`failures` 与 `lastSeq`；不读取任何外部时钟，时间一律取 `e.recorded_sim_time`。
  - `applyOp(op)`：先经 `assertMemoryEventOp` 校验，支持 `UPSERT`、`SUPERSEDE`、`REINFORCE`、`DECAY`、`RETRO_ACTIVATE` 派生状态迁移，并检查数值有限性。
  - `getState(eventId)`：返回深拷贝冻结副本，外部修改不会污染内部状态。
  - `queryStates({ branchId, perspectiveId, projectId, status, querySimTime })`：支持作用域与状态过滤；传入 `querySimTime` 时按 `validFrom <= querySimTime` 且（`effectiveValidTo === null` 或 `querySimTime < effectiveValidTo`）过滤有效时间窗口，供历史时间切片查询使用。
  - `replayFromLog(logPath)`、`reset()`：重置派生状态并从只读账本完整重放。
  - `getCanonicalSnapshot()`：返回纯 JSON 快照 `{ schemaVersion: 'derived-snapshot/v1', lastSeq, states, tags, failures, supersedesEdges, conflicts, dependentsOf, moduleFeatures }`；各数组与 `dirtySourceIds` 均按固定规则排序，`Map`/`Set` 全部数组化。
  - `computeStateHash()`：先执行 `assertFiniteNumbers`（非有限浮点抛 `NonFiniteStateError`），再对规范化序列化结果求 SHA-256（`-0` 归一为 `0`）。
- 统一重放函数 `rebuildDerived({ logPath, journalPath, excludeDerivedBy = [], modules = [] })`（同步）严格实现 `docs/09` 3.1 节步骤：
  1. 只读加载并完整校验审计账本 `L`（行尾 LF、seq 连续、schema 合法、`id` 公式重算匹配）；`journalPath` 不存在或为 0 字节时视为空 Journal。账本损坏抛 `LedgerIntegrityError` 中止。
  2. 新建干净 `DerivedStore` 与重放专用 `paramsByModule`（深拷贝 `initialParams`，绝不修改调用方 `modules` 描述对象或其引用）。
  3. 按前缀段规则剔除 `excludeDerivedBy` 命中的模块；对保留模块按 `featureDeps` 与 `trainedAgainstSnapshotDeps` 合并依赖做确定性 Kahn 拓扑排序（入度为 0 节点按模块名 UTF-8 字典序出队），有环立即抛 `DependencyCycleError`；依赖上游不在保留集合时，从候选模块的 `neutralDefaults` 构造中性默认值（无声明则为 `{}`）。
  4. 过滤 Journal 中 `excludeDerivedBy` 命中的记录并防御性二次校验两类载荷与整数锚点字段，预排序键为 `(appliedAfterLedgerSeq 升序, journalSeq 升序)`。
  5. 按物理 `seq = 1..N` 遍历账本事件：
     - 5.a 先应用所有满足 `appliedAfterLedgerSeq < e.seq`（R-01 锚点边界）的到期记录：`PARAM_SNAPSHOT` 按 `moduleName`（缺省取 `derivedBy`）浅合并参数；`EXTERNAL_NONDET` 仅写入通过最小标签校验的 `derived_tag` 载荷，其余载荷形状确定性忽略。
     - 5.b 执行主干 `store.applyEvent(e)`。
     - 5.c 按拓扑序调用保留模块 `s2Derive({ event, params, upstreamFeatures, storeSnapshotView })`，约定返回 `{ features, proposals }`；将 `features` 按 `{ moduleName, eventSeq, features }` 记入快照 `moduleFeatures`，并对 `proposals` 执行最小标签仲裁（拒绝 `SYSTEM_REDLINE` 键/值、修改持久 `activation`、`idempotencyKey` 缺失或 `derivedBy` 不符的提案）。
     - 5.d 循环内不调度 S3/S4/S5/S6，不做网络或模型调用。
  6. 返回 `{ store, hash, eventsProcessed, journalAppliedCount }`（`journalAppliedCount` 统计循环内实际生效的快照与外部标签记录数，不进入状态哈希）。

### Proposal Journal 读写与 Schema（`src/schema/journal.js`、`src/store/proposal-journal.js`）

- `PROPOSAL_KINDS = ['PARAM_SNAPSHOT', 'EXTERNAL_NONDET']`；`assertProposalJournalRecord` 严格校验五个字段 `{ journalSeq, derivedBy, kind, payload, appliedAfterLedgerSeq }`。
- 拒绝非白名单 `kind`（如 S3 `scoreDelta`）、拒绝调用方显式传入 `journalSeq`、要求 `appliedAfterLedgerSeq >= 0` 整数，并对 `payload` 递归执行 `assertFiniteNumbers`。
- `ProposalJournal` / `createProposalJournal({ filePath })`：`append` 分配 `journalSeq` 并以紧凑 JSON + LF 追加、fsync 刷盘，返回冻结深拷贝；`readAll()` 在文件不存在或为 0 字节时返回 `[]`；`readFiltered({ excludeDerivedBy })` 与重放共用前缀段匹配规则（`derivedBy === prefix` 或以 `prefix + ':'`、`prefix + '/'` 开头，避免 `'Mod'` 误伤 `'ModuleB'`）；提供 `close()`。

### 稀疏倒排索引与 BM25（`src/store/sparse-index.js`、`src/store/bm25.js`）

- `SparseIndex` / `createSparseIndex()`：维护 `postings: Map<key, Set<eventId>>` 与 `metaById`，`addEvent` 支持幂等重加、`removeAll()` 清空、`size` 查询。
- `queryByKeys({ keys, projectId, branchId = 'main', perspectiveId = 'global' })`：`projectId` 未显式提供非空字符串即抛 `ContractValidationError`；先按 `(project_id, branch_id, perspective_id)` 三重严格等值过滤，再统计稀疏键命中（仅返回 `hitCount >= 1`），结果按 `hitCount` 降序、`seq` 升序排序；本原语不做生命周期折叠（留给 M0.1.3 的 `recall.js`）。
- `tokenize(text)`：CJK 连续片段长度 1 保留单字、长度 >= 2 产出相邻二元字组（bigram）；非 CJK `[A-Za-z0-9]+` 转小写保留原词形并按固定顺序追加一个词干（`ing` → `es`/`ed` → 非 `ss` 的 `s`），保留重复 token 供词频计算。
- `rankBm25({ query, docs, k1 = 1.5, b = 0.75 })`：`N`、`df`、`avgdl` 仅在传入的作用域内候选集合 `docs` 中统计；`avgdl` 为 0 时返回 `[]`；采用 Okapi BM25 公式，返回 `{ id, score, matchedTokens }`（`score > 0`），按 `score` 降序、`seq` 升序稳定排序。

### `SUPERSEDES` 检测与 `derived_from` 脏标记传播（`src/graph/`）

- `src/graph/supersession.js` 导出 `detectSupersede(newEvent, candidateEvents, derivedStore)` → `{ supersedesIds, conflictIds }`：
  - 显式 `supersedesIds`：目标不存在容错记入 `conflictIds`（不崩溃）；跨 `project_id`、`branch_id` 或跨 `perspective_id` 一律进 `conflictIds`；信任权限 `canSupersede` 不通过进 `conflictIds`；已处于 `superseded` 的目标跳过不重复推翻。
  - 自动高置信模式：`kind === 'claim'` 且共享 `topic:` 稀疏键且正文匹配 `/以此为准|取代|改为|推翻|作废|不再适用|supersede|override/i` 时，在同 `project_id`/`branch_id`/`perspective_id` 候选中检测推翻并按信任权限决定 `supersedesIds` 或 `conflictIds`。
  - 结果按目标 `seq` 升序排列。应用推翻时只写派生层 `status = 'superseded'`、`supersededBy`、`effectiveValidTo`（取新事件 `recorded_sim_time`）与 `supersedesEdges`，并触发 `propagateInvalidation`；`conflicts` 只追加 `{ sourceId, targetId, reason, simTime }` 不改目标状态。审计账本原件保持逐字节不变。
- `src/graph/dirty-bit.js` 导出 `propagateInvalidation(derivedStore, startEventId, { simTime, dirtyReason })`：显式队列 + `visited` 集合防环遍历依赖闭包；起点不自我标脏；不存在状态或已为 `superseded` 的节点不改状态；其余下游置 `status = 'needs_reval'`、写入 `dirtyReason`（默认 `'upstream invalidated: ' + startEventId`）并合并 `startEventId` 进 `dirtySourceIds`；无依赖路径的独立节点不受影响；返回按 `seq` 升序排列的受影响 ID 列表。

### 公共导出、工程门禁与测试

- `src/index.js`：统一导出全部已实现的 M0.1.1～M0.1.2 接口，不导出未实现的 M0.1.3/M0.1.4 模块。
- `package.json` 脚本：`"test:hygiene": "node scripts/check-hygiene.mjs"`、`"test": "node scripts/check-hygiene.mjs && node --test"`。
- 新增 `scripts/check-hygiene.mjs`（仅用 `node:fs`、`node:path`）：
  - 扫描编码与文件尾卫生：无 BOM、无 CR（纯 LF）、非空且以单个 `\n` 结尾。
  - 检查 `src/` 禁止调用项：系统墙钟/随机/空参时间构造、`performance.now`、网络模块 `node:http`/`node:https`/`node:net`、`fetch`、`eval`、`new Function`。
  - 检查所有相对 ESM `import`/`export` 必须带 `.js` 后缀且目标文件真实存在。
  - 校验 `package.json` 的 `type`、`private`、空 `dependencies`/`devDependencies` 与测试脚本存在性；检查 `README.md`、`CHANGELOG.md` 无对话归因词与 LaTeX 片段。
- 新增 5 个对应测试文件（与 M0.1.1 的 5 个合计 10 个测试文件）：
  - `tests/supersession.test.js`：显式 `supersedesIds` 与动词自动推翻、派生层生效但账本原始字节 `Buffer.compare === 0` 不变、低信任推翻转 `conflicts` 不改目标状态、跨项目/跨分支/跨视角拒绝覆盖、历史 `querySimTime` 时间切片查询。
  - `tests/dirty-bit.test.js`：S1 结构 `P -> C1..C5 -> D1/D2` 多跳标脏与 `dirtySourceIds` 包含 `P.id`、独立结论 `I1..I3` 零误伤、依赖环有限步终止、已 `superseded` 下游保持原状态。
  - `tests/sparse-bm25.test.js`：三重作用域硬过滤（含未传 `projectId` 抛错）、作用域外高关键词文档绝不进入 BM25 结果、中文 bigram 召回、同分 `seq` 升序平局、`tokenize` 中英文分词与词干规则。
  - `tests/replay.test.js`：在线派生状态哈希与 `rebuildDerived`（Journal 缺失或 0 字节）哈希完全一致、丢弃内存派生状态重建及复制账本到第二目录哈希不变、`NaN`/`Infinity` 抛 `NonFiniteStateError`、`-0` 与 `0` 哈希一致、三类损坏账本（seq 断裂、正文篡改、尾部截断）拒绝重放；以及 `rebuildDerived` 快照边界与结果字段检查。
  - `tests/hard-uninstall.test.js`：测试内部定义玩具 S2 模块 A/B/C/X（不进 `src/`）；R-01 边界断言 `appliedAfterLedgerSeq = 2` 的快照不影响 `seq = 2`、从 `seq = 3` 起生效；同锚点多条快照后写覆盖先写；独立模块 X 的「从未安装」与 `excludeDerivedBy: ['X']` 哈希逐字节相等；被依赖模块 B 卸载后 B 标签与 Journal 记录消失、下游 C 使用 `neutralDefaults` 且多次重放哈希稳定；`'Mod'` 不误伤 `'ModuleB'`；`featureDeps`/`trainedAgainstSnapshotDeps` 依赖环抛 `DependencyCycleError`；调用方冻结描述对象不被修改；最小 S2 提案仲裁拒绝项验证；Journal 非法类型与 `journalSeq` 写入拒绝。

### 文档

- `README.md`：更新 `M0.1.1`～`M0.1.2` 已实现与 `M0.1.3`～`M0.1.4` 未实现的进度事实、本地 `npm test` 运行方式（无需安装依赖、无需 API Key），保留 `D-09` 与单元/mock 自测不作为记忆机制优于检索基线效力证明的说明。

### 本版本边界（未包含内容）

- 未实现 M0.1.3～M0.1.4：`goal-tracker.js`、`effort-router.js`、`recall.js`、`retro-promoter.js`、`compiler.js`、`metamemory.js`、`runtime.js`、`harness/` 与剧本生成器。
- 按交接契约 3.11，本轮只落地重放所需的最小 S2 纯函数执行与标签校验，S3 重排调度、S4 槽位预算分配与完整 `ProposalArbiter` 留待后续阶段。
- 全程零真实模型 API 调用、零外网请求（遵 `D-09`）。

---

## [M0.1.1] - 2026-12-26

- 交付提交：与 M0.1.2 同一提交 `bec518cde06043263d2e0fd2de7ce77bf8973514` 入库（版本标签 `ContextPocket-neuro-exp-m0.1.2` 覆盖）。本节按地基模块边界独立记录 M0.1.1 范围。

### 错误类型与单调虚拟时钟（`src/errors.js`、`src/clock.js`）

- `src/errors.js` 导出四个 `Error` 子类（均带 `name` 与 `code`）：`ContractValidationError`、`LedgerIntegrityError`、`NonFiniteStateError`、`DependencyCycleError`。
- `src/clock.js` 导出 `createClock(startIso)` → `{ nowMs(), nowIso(), advance(deltaMs), setSimTime(iso) }`：
  - 内部仅存整数毫秒（`Math.round` 规则，校验 `Number.isSafeInteger`），不读取任何系统墙钟。
  - `nowMs()` 返回整数毫秒，`nowIso()` 返回 `new Date(nowMs()).toISOString()`。
  - `advance(deltaMs)` 要求非负有限数，负值或非有限值抛 `ContractValidationError`。
  - `setSimTime(iso)` 要求目标时间不早于当前逻辑时间（单调不减），倒退或非法 ISO 字符串抛 `ContractValidationError`。

### 规范化 JSON 与哈希工具（`src/schema/canonical.js`）

- `assertFiniteNumbers(value, pathLabel = '$')`：递归校验可 JSON 表达值；遇到 `NaN`/`Infinity`/`-Infinity` 抛 `NonFiniteStateError`；遇到 `undefined`、函数、`Symbol`、`BigInt`、非普通对象或循环引用抛 `ContractValidationError`（共享但非循环引用不误报）。
- `stableStringify(value)`：紧凑无空白输出；普通对象键按 UTF-8 字节字典序排序（`Buffer.from(k, 'utf8').compare(...)`）；`-0` 统一归一为 `0`；数字用 JS 最短往返字符串表示；`Map` 统一转为按 key 规范字符串排序的 `[key, value]` 数组，`Set` 转为按规范元素排序的数组；序列化前先过有限数与类型检查。
- `sha256Hex(input)`：对 UTF-8 字符串或 Buffer 计算小写 hex SHA-256。
- `deepCloneFrozen(value)`：深拷贝为普通对象/数组并递归 `Object.freeze`，隔离内部存储与调用方修改。

### `memory-event/v1` 与 `MemoryEventOp` 校验（`src/schema/event.js`、`src/schema/ops.js`）

- `src/schema/event.js` 导出常量 `EVENT_SCHEMA`、`TRUST_TIERS`、`SIGNAL_SOURCES`（无 `tool_stdout`）、`COGNITIVE_MODES`、`EVENT_KINDS`、`FAILURE_SOURCE_KINDS`、`ANCHOR_KINDS`。
- `normalizeEventDraft(input)`：
  - 拒绝草稿携带 `id`/`seq` 或任何未知顶层字段；`schema` 必须等于 `'memory-event/v1'`；`recorded_sim_time` 必填合法 ISO 并统一规范为 `toISOString()` 格式。
  - 默认值：`branch_id = 'main'`、`perspective_id = 'global'`、`cognitive_mode = 'M1_ROUTINE'`、`encoding_gain = 0.5`（越界或 `NaN` 抛错不 clamp）、`occurred_sim_time = null`、`validFrom = recorded_sim_time`、`validTo = null`（非 `null` 抛错）、`sparseKeys = []`、`supersedesIds = []`（数组均去重并按 UTF-8 排序）、`scope.env_tags = []`、`provenance` 各字段默认值、`anchor.kind = 'none'` 且其余子字段为 `null`、`failure = null`。
  - `trustTier` 缺省由 `signal_source` 推断；`kind === 'redline'` 强制 `trustTier === 'SYSTEM_REDLINE'` 且 `signal_source === 'user_instruction'`；`kind === 'tool_result'` 且 `signal_source === 'external_text'` 时强制 `trustTier === 'EXTERNAL_UNTRUSTED'`。
  - `kind === 'failure_episode'` 强制要求 `failure` 对象、`failure_source_kind` 白名单（`exit_code`/`test_runner`/`user_instruction`）及与 `signal_source`/`trustTier` 的交叉一致性校验；`anchor.kind !== 'none'` 时强制 `uri` 非空。
- `computeEventId(...)` 与 `assertMemoryEvent(event)`：`id` 公式固定为 `'evt_' + sha256Hex(stableStringify({ seq, branch_id, perspective_id, content, recorded_sim_time })).slice(0, 16)`；完整事件校验拒绝 `supersedesIds` 包含自身 `id`。
- `src/schema/ops.js` 导出 `OP_TYPES`（5 种操作类型）、`createMemoryEventOp({ op, targetEventId, payload, simTime })` 与 `assertMemoryEventOp(op)`：`provenanceHash = sha256Hex(stableStringify({ op, targetEventId, payload, simTime }))`，`opId = 'op_' + provenanceHash.slice(0, 16)`。

### `PrivacyGate` 与 `TrustTier`（`src/security/`）

- `src/security/privacy-gate.js` 导出 `PrivacyGate` 类与 `createPrivacyGate({ vaultPath } = {})`：
  - 检测规则按 1→6 固定优先级扫描未重叠区间：① `sk-`/`sk_` API Key；② `Bearer` token；③ PEM 私钥块（有 END 取完整块，无 END 取私钥头后连续 base64 尾部）；④ 键值对密钥赋值（只替换第 4 组秘密值，保留键名、分隔符与引号）；⑤ 邮箱、中国大陆手机号、18 位身份证；⑥ Shannon 熵 >= 4.2 的高熵长串兜底（豁免 40 位与 64 位纯十六进制哈希）。每次 `redact` 独立从 `<secret ref="sec_1">` 开始编号，输出顺序与原文一致且多次调用逐字节相同。
  - `rehydrate(text, replacements)` 按占位符精确回填原文，保证 `rehydrate(redact(x).cleanText, r) === x`。
  - 传入 `vaultPath` 时，本地映射以哈希键写入独立 `privacy-vault.json`（临时文件写入后原子重命名，`chmodSync(..., 0o600)` 失败时安全忽略），映射与路径绝不写入事件账本或派生快照。
- `src/security/trust-tier.js`：
  - `canSupersede(actorTier, targetTier)` 严格实现 16 格权限矩阵（`SYSTEM_REDLINE` 全可推翻；`USER_VERIFIED` 不可推翻红线；`MODEL_INFERRED` 与 `EXTERNAL_UNTRUSTED` 全不可推翻）。
  - `canTriggerFailureEpisode(event)` 仅放行 `tool_exit_code`、`test_runner` 或可信 `user_instruction`（`USER_VERIFIED`）。
  - `escapeXml` 与 `wrapContentByTrust`：`EXTERNAL_UNTRUSTED` 包装 `<untrusted_data ... instruction_policy="data_only">`、`MODEL_INFERRED` 包装 `<inferred_note ... inferred="true">`、其余包装 `<memory_data>`，正文先转义防止 XML 标签逃逸。

### Append-only 事件账本（`src/store/event-log.js`）

- 导出 `EventLog` 类、`createEventLog({ filePath })` 与文件级恢复函数 `recoverTruncatedTail(filePath)`。
- 打开或创建账本（自动建父目录）；若已有非空内容，构造时立即逐行校验 JSON、行尾 LF 闭合、schema 合法、`seq` 严格等于行号 `1..N`、`id` 公式重算一致，任一失败抛 `LedgerIntegrityError`。
- `append(draft)`：先 `normalizeEventDraft` 再分配 `seq = lastSeq + 1` 与公式 `id`，写入 `stableStringify(fullEvent) + '\n'` 后 `fs.writeSync` + `fs.fsyncSync` 刷盘，返回冻结深拷贝；不提供修改或删除已有行的方法；提供幂等 `close()`。
- `readAll({ branchId, perspectiveId, projectId, maxSeq } = {})`：从磁盘读取完整账本后按严格等值条件过滤（`projectId` 对应 `scope.project_id`），返回按 `seq` 升序的冻结深拷贝数组；`getLastSeq()` 空账本返回 `0`。
- `computePrefixHash(maxSeq)`：`maxSeq` 必须为 `0..getLastSeq()` 整数（越界抛 `ContractValidationError`）；`h_0 = '0'.repeat(64)`，`h_k = sha256Hex(h_{k-1} + ':' + sha256Hex(stableStringify(e_k)))`。
- `verifyIntegrity()` 重新从磁盘完整校验并抛错或返回 `true`；尾部未换行截断时构造拒绝打开，可调用静态 `EventLog.recoverTruncatedTail({ filePath })`（或已打开实例的 `recoverTruncatedTail()`）截断到最后一个完整换行点并返回 `{ discardedBytes }`，修复后重新校验剩余内容。

### 包配置与测试

- 新增 `package.json`：`"name": "contextpocket-neuro-exp"`、`"private": true`、`"type": "module"`、`"engines": { "node": ">=22" }`、无 `dependencies`/`devDependencies`。
- 新增 `.editorconfig`（`charset = utf-8`、`end_of_line = lf`、`insert_final_newline = true` 等）。
- 新增 5 个地基测试文件：`tests/clock.test.js`、`tests/event-schema.test.js`（另覆盖规范化 JSON 的 Map/Set/`-0`/非有限/循环引用规则及 `MemoryEventOp`）、`tests/event-log.test.js`、`tests/privacy-gate.test.js`、`tests/trust-tier.test.js`。覆盖时钟一致性、schema 默认值与全部拒绝分支、账本重开衔接与防篡改、截断恢复、脱敏往返与哈希豁免、本地 vault 不污染账本/快照、16 格权限矩阵与 XML 转义。

---

## [规划基线] - 2026-12-26

以下为编码开工前（2026-12-26）的立项与契约拍板历史记录，由原日志整理归入独立的「规划基线」节，不属于任何已交付代码里程碑。

### 规划与契约拍板

- 拍板冻结 `RFC-01`～`RFC-13`、`CON-14`～`CON-18` 与 `Q1`～`Q4` 推荐方案作为 0.1 实现基线（见 `PLAN.md` 2.2 与 12.2 节），并做编码契约补充勘误：`memory-event/v1` 新增持久化字段 `supersedesIds`（默认 `[]`）保证推翻关系可凭账本确定性重放，派生层时间统一取事件 `recorded_sim_time` 或显式查询时间参数，时钟接口统一为 `clock.nowMs()`/`clock.nowIso()`，同步清理 `PLAN.md` 1.1 节残留的「不推远端」旧文字。
- 归档面向外部编程模型的 M0.1.1～M0.1.2 开工交接提示词（`references/2026-12-26-prompt-handoff-m0.1.1-m0.1.2.md`），限定先交付时钟/schema/账本/PrivacyGate/TrustTier/派生层与统一 `rebuildDerived`/Proposal Journal/BM25/supersession/dirty-bit 与本地 `node:test` 自测，不包含 M0.1.3～M0.1.4 与真实模型 API 测试。
- 新增已拍板决定 `D-09`（真实模型测试渠道与 API 参数推迟到测试阶段确定，届时可使用 Codex、反重力 Antigravity 等工具；编码阶段仅做内置 `node:test` 与确定性 mock 管线自测），勘误 `D-02` 中「不推远端」过时表述以匹配既有 GitHub Private `main` 规则，补齐 `docs/00` 的 `D-05`/`D-06` 同步行；`PLAN.md` 合并终审修订版 `RFC-01`～`RFC-13` 推荐文本与 `CON-14`～`CON-18`，并以去重后的待拍板 `Q1`～`Q4` 替换旧 `Q1`～`Q6`（该批 P 与 Q 随后于 2026-12-26 拍板冻结）。

### 立项、评审与文档归档

- 初始化独立本地 Git 仓库，新增 `README.md`、`CHANGELOG.md` 与 `.gitignore`。
- 新增整合版总体规划 `PLAN.md`，统一汇总架构分层、核心数据契约、关键算法、模块接口、认知压测靶场、分阶段里程碑与验收门禁，附架构、时序、状态机、分支与评测流程图。
- 在 `PLAN.md` 中补充超长上下文对标愿景的边界条件与已核实的模型/基准数据（截至 2026-12-26），新增原生超长窗口对照臂与暖缓存/动态变更双工况设计；新增跨模型消费者适配接口及世界模型转移事件 schema 预留。
- 新增问题定义、范围约束与决策状态文档（`docs/00-charter-and-decisions.md`）。
- 新增对外部架构提案的多轮评审记录，覆盖混合检索、弹性预算、信任域边界、离线巩固、分支隔离、负向知识、前瞻触发器、元记忆指标、外部锚点遗忘与认知压测靶场设计（`docs/01-gemini-proposal-review.md`、`docs/03-reply2-review.md`、`docs/04-reply3-review.md`、`docs/05-cognitive-sim-scenarios-review.md`）。
- 新增 `0.1`–`0.3` 迭代路线草案、最小数据契约与对照评测设计（`docs/02-roadmap-draft.md`）。
- 归档架构咨询提示词与四轮模型回复原文，便于追溯设计演进（`references/`）。
- 归档可插拔模块设计征集提示词（`references/2026-12-26-prompt-to-gemini4neon-modules.md`）及两份独立模块库提案原文（`references/2026-12-26-modules-reply-1.md`、`references/2026-12-26-modules-reply-2.md`）。
- 新增第五轮两份可插拔模块提案的对比评审与合并修正方案（`docs/06-pluggable-modules-review.md`），并在 `PLAN.md` 新增 8.4 节与待拍板提案 `RFC-11`（涵盖派生标签与账本原件隔离、Proposal Journal 过滤重放卸载、确定性幂等键、逻辑时钟毫秒尺度、信任标签与持久激活权重边界，以及 `LineageGuard`、`ContextCueAnchor` 等 8 组候选扩展的分批路线）；同步对齐 `docs/00` 提案编号 RFC-07～RFC-10 与 `PLAN.md` 一致。
- 在 `PLAN.md` 新增 11.4 节与待拍板提案 `RFC-12`（对外交付形态分层：内核 Runtime + CLI + 靶场先行，宿主侧按 Hooks/反向代理、MCP、薄 Skill 分层接入）。
- 新增非 LLM 微型参数化功能模型层初探文档（`docs/07-tiny-biomimetic-models.md`）与外部专项征集提示词（`references/2026-12-26-prompt-to-gemini4neon-tiny-models.md`），并在 `PLAN.md` 新增 8.5 节与待拍板提案 `RFC-13`（明确非语言模型、在线只读推理与离线参数快照重放、训练/评测 seed 隔离防泄题、对照同模块启发式基线等约束，及 6 个首发小模型原型方向）。
- 新增面向 `RFC-01`～`RFC-13`、重排后 `Q` 清单及 `RFC-13` 梯队选型与 `CON-14`～`CON-18` 契约的外部终审拍板建议征集提示词（`references/2026-12-26-prompt-to-gemini4neon-decision-review.md`）。
- 归档外部终审拍板建议回复原文（`references/2026-12-26-decision-review-reply-1.md`），新增复核合并稿（`docs/09-decision-review-synthesis.md`）：提出并修正外部建议中快照生效锚点边界差一（改为 `appliedAfterLedgerSeq < e.seq`）、0.1 三插槽冻结下残留 S5 重放步骤、序列化静默吞 NaN/Infinity 风险、防空测门禁未校验下游消费出口、T-4 窗口参数未固定等问题，勘误 T-5 逻辑回归参数量（12 特征 + 1 截距应为 13 参数而非 25，同步修正 `docs/07`）。
- 归档外部 8 个非 LLM 微型功能模型提案回复原文（`references/2026-12-26-tiny-models-reply-1.md`），新增批判性评审与合并选型文档（`docs/08-tiny-models-reply1-review.md`）：逐项指出收缩公式、闭式半群、双重滤波同化、插值边界与补召排序等代码/数学问题及参数漏算，提出参数去肥方案、梯队 A/B/C 合并路线、语义化微剧本命名映射，以及待拍板补充契约 CON-14～CON-18（含同一份固定账本上重放与确定性前向重算的硬卸载口径、`paramCount + frozenStatCount` 合并上限、禁下游特征回流上游等规则），同步更新 `PLAN.md` 8.5 节与 `docs/00` 待拍板条目。
