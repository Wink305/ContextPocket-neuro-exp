# RFC-04 / RFC-13 修正案（提案）：`vector-provider/v1` 契约与非对称因果桥接接口预留

文档状态：2026-12-29 起草（M0.1.5-6 第一刀），**提案待拍板**；不修改 `RFC-04` / `RFC-13` 已冻结语义，仅做增量补充。
适用里程碑：`M0.1.5-6`（EXP-06 语义向量与非对称因果桥接离线预研）。

## 1. 缺口

`RFC-04` 已规定 `vectorProvider` 默认 `null`，但现有实现（`src/retrieve/recall.js` 的 `createRecall`）只做鸭子类型校验：

```js
vectorProvider === null || typeof vectorProvider.search === 'function'
// search(queryText, filter) => Promise<Array<{ eventId?, id?, score }>>
```

这留下四个缺口：

1. **无描述符**：`vectorProvider` 只靠 `name` 字符串进入 `D` 指纹（`versioning.js` 的 `normalizeVectorProvider`），无法区分 provider 类型、维度、成本级别与是否联网。
2. **无网络门控**：`D-09`（零 API Key、零网络）只靠调用方自觉；联网 provider 在 mock 环境下没有被显式拦截。
3. **无离线参考实现**：`vectorProvider` 分支（`recallHybrid`）缺少可复现、确定性的测试替身，无法在不联网的前提下验证接口、重放一致性与 `D` 指纹接线。
4. **无非对称接口**：`search()` 是单向查询，无法表达"因→果"与"果→因"不同的桥接方向，也没有为 `EXP-06` 预留方向字段。

## 2. 提案 A：`vector-provider/v1` 描述符

新增 `src/retrieve/vector-provider.js`，定义描述符 schema：

| 字段 | 类型 | 说明 |
|---|---|---|
| `schema` | string | 固定 `vector-provider/v1` |
| `name` | string | provider 名（进入 `D` 指纹） |
| `version` | string | provider 版本（进入 `D` 指纹） |
| `kind` | string | `offline-lexical-hash` / `external-embedding` / `unspecified` |
| `dims` | int \| null | 向量维度 |
| `costClass` | string | `ZERO_LLM` / `LOCAL_COMPUTE` / `LLM_OFFLINE` / `unknown` |
| `network` | bool \| null | 是否声明需要网络 |
| `semanticClaim` | bool | 是否声明具备语义泛化能力（参考实现恒为 `false`） |

- `describeVectorProvider(provider)` 接受 `null`、字符串、`{ name, version }`、`{ descriptor }` 与实现 `getDescriptor()` 的实例；`null` 保持 `null`（`RFC-04` 默认不变）。
- `toDerivationProviderSpec(provider)` 只取 `{ name, version }` 送入 `computeDerivationFingerprint`，与现有 `D` 计算兼容，不改变已有指纹格式。
- `createRecall` 的鸭子类型校验保持不变（`K1.x` 兼容）；描述符是增量可选能力。

## 3. 提案 B：`D-09` 网络门控

`assertOfflineVectorProvider(provider, { allowNetwork = false })`：当描述符 `network === true` 且未显式 `allowNetwork` 时抛 `ContractValidationError`。

- mock/离线脚本一律不得传 `allowNetwork: true`。
- 真实评测阶段（按 `D-09` 由测试阶段拍板）才允许对已登记的外部 provider 放行，且必须把 provider 描述符写入 `runManifest.D` 与 `extra.vectorProvider`。
- 门控是"声明式"的：provider 必须如实声明 `network`；它不能证明实现真的不联网，只是把承诺写进可审计指纹。

## 4. 提案 C：离线确定性参考实现 `offline-lexical-hash@0.1.0`

`createHashedLexicalVectorProvider({ events, dims = 64, name, version })`：

- 分词与 `ContextCueAnchor` 同族：小写拉丁词 `w:` + CJK 二元组 `c:`；
- 64 维有符号特征哈希（FNV-1a 32 位，奇偶位定符号），L2 归一化，输出四舍五入到 6 位小数；
- `embed(text)`、`cosineSimilarity(a, b)`、`search(queryText, filter)`（异步，遵循 `RFC-04` 鸭子类型；按 `projectId/branchId/perspectiveId` 过滤、按 `score` 降序、`eventId` 升序稳定排序）；
- `costClass: 'ZERO_LLM'`、`network: false`、`semanticClaim: false`；
- 快照进、快照出：不读时钟、不随机、不写 `DerivedStore` / `Journal` / 账本。

**诚实边界**：这是词袋哈希，不是语义嵌入。它只能验证"接口契约、重放确定性、`D` 指纹敏感性与网络门控"是否接通，**不能**作为"语义向量带来召回收益"的证据，也不得进入 Gate 0.1 主判。真正语义向量需要外部 embedding provider，按 `D-09` 推迟。

## 5. 提案 D：非对称因果桥接接口预留（M0.1.5-6 第二刀）

`EXP-06` 的第二部分（模块本体）登记为 S3 `ZERO_LLM` 候选模块 `Exp-SemanticBridge`，接口预留：

- 方向字段：`bridgeDirection: 'cause_to_effect' | 'effect_to_cause' | 'symmetric'`，默认 `symmetric` 仅用于对照；
- 非对称性来源：查询与候选各自抽取因果角色片段（因果连接词前为 `cause`、后为 `effect`），只允许"查询的角色 → 候选的相反角色"匹配得分，同角色不匹配；
- 产出仅限 `rerank_score_delta` / `propose_candidate_injection`，遵守 `RFC-11` 的 `[-0.25, +0.25]` 截断、`USER_VERIFIED`/`SYSTEM_REDLINE` 不罚、不改持久 `activation`、不写账本/派生层；
- 默认 `vectorProvider = null`；`offline-lexical-hash` 仅作接口联调与重放验证，若要评估语义收益必须等待真实 provider 与测试阶段拍板；
- 消融脚本使用独立种子池 `semantic-bridge`，四臂对照：主干、仅方向桥接（无向量）、仅向量（对称）、方向+向量；全部 opt-in，不进 `BASE_ARM_IDS`。

## 6. 评测、隔离与停止条件

- 新种子池 `SEMANTIC_BRIDGE_SEED_POOL`：`{ id: 'semantic-bridge', s1: 13000, s2: 23000, s3: 33000, x1: 43000, x2: 43100 }`，与 `gate01` / `router-diagnostic` / `structure-ablation` 互不相交（`assertSeedPoolsDisjoint` 已纳入 `npm run governance:check`）。
- 评测口径 `E(B2.1/S1.4)` 不变；`semantic-bridge` 池结果只作预研诊断，不进入 Gate 0.1 主判，不与 `gate01` 分数直接相减。
- 主指标 / 保护指标 / 停止条件以 `src/governance/experiments.js` 的 `EXP-06` 登记为准；停止条件为"若桥接收益不显著或需破坏 `vectorProvider=null` 默认，则不进入 Gate 0.1 主判"。

## 7. 待拍板问题

- **Q1**：`vector-provider/v1` 描述符是否随 `K1.0` 以"可选字段"形式发布，还是等 `K1.1` 再正式纳入契约？
- **Q2**：离线参考实现是否允许出现在 `src/` 主库（当前选择：允许，位于 `src/retrieve/vector-provider.js`，标记 `semanticClaim: false`、默认不启用），还是应移入 `src/experimental/`？
- **Q3**：`Exp-SemanticBridge` 是否必须等真实 embedding provider 到位后才允许立项模块本体，还是允许先用 `offline-lexical-hash` 做接口/重放联调（当前选择：允许联调，但报告必须标注 `semanticClaim: false` 且不得宣称语义收益）？
