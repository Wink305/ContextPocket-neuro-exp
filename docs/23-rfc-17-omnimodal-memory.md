# RFC-17：全模态记忆——指针账本、双轨摄入与按需水合（提案）

> 状态：2027-01-01 提案（规划层，未拍板、未实现、未注册 EXP）。本 RFC 只把全模态记忆方向整合进总体规划与文档体系；不改 0.1.x 运行时、默认主干、EXP 注册表（仍为 30 项）、`D`/`E`、隐藏集锁或现有评分器。
>
> 依据：2026-12-31 项目总规划与两份外部多模态规划咨询回复（“全模态中央凹认知 MMU / 四级焦距分页”与“全模态认知虚拟内存 / 指针账本 + 按需水合”）。本文件按项目既有硬约束收敛为可评审提案，不把任何未拍板内容写成现状。

## 1. 摘要与核心判断

ContextPocket 的护城河是**确定性、可审计、可硬卸载的认知虚拟内存**，不是“更聪明的检索器”。全模态扩展若走常规 Multimodal RAG（PDF 切片 + CLIP/VLM 多模态向量 + 向量库拼 Prompt），会同时破坏 `D-09` 零网络/离线可复现、零 npm 运行时依赖、重放铁律与硬卸载等价。

RFC-17 的核心方向：

> **把多模态做成“全模态指针与按需分页系统”：微内核永不直接处理二进制像素或重型文档解析，只管理内容寻址指针、确定性结构锚点、跨模态因果图与预算感知的按需水合（Lazy Hydration）。**

四条原则：

1. **原始载体不进 WAL**：PDF、Word、表格、图片、音频/视频片段只进本地内容寻址 `BlobStore`（CAS），账本只追加轻量指针、锚点与感知断言事件。
2. **摄入双轨分离**：确定性结构拆解（文本层、目录、页码、表格单元格、坐标）与外部非确定性感知（OCR/VLM/ASR）严格分层；感知结果作为不可变账本事件落盘，重放时零网络、零 API 调用、比特级可复现。
3. **跨模态关联靠锚点与血缘**：文本结论用 `derived_from` 指向 `assetRef + locator`；同一 `logicalUri` 新版本到来时，只对哈希发生变化的局部区块做 `SUPERSEDES` 级联失效，未变化内容保持原状态。
4. **渐进水合取代全量塞入**：默认上下文只放轻量存根/要义与来源指针；需要精确数字或图像细节时，按 `(textTokenBudget, visualTileBudget)` 二维预算把指定页、表格或 bbox 局部切片按需换入 L0，请求结束即销毁。

## 2. 定位：不是 Multimodal RAG，而是全模态认知虚拟内存

| 维度 | 常规 Multimodal RAG | RFC-17 全模态虚拟内存 |
|---|---|---|
| 原始二进制 | 切片进向量库或内联 Prompt | 只进 `BlobStore` CAS，永不进 WAL |
| 解析/理解 | 在线解析 + 在线模型调用 | 宿主/卡带预处理；非确定性感知断言先落账本再重放 |
| 跨模态关联 | 向量相似度 | 确定性锚点 + `derived_from`/`SUPERSEDES` + 有类型跨模态边 |
| 版本变化 | 旧切片残留、僵尸结论 | 局部哈希比对 + 多跳脏标记级联失效 |
| 预算控制 | token 截断 | 二维 `(textToken, visualTile)` 硬预算 + 按需水合 |
| 重放/卸载 | 不可重放、依赖外部模型 | 账本重放确定；卸载多模态卡带后派生哈希与从未安装一致 |

## 3. 双轨摄入与物理分层

### 3.1 物理冷层：L-1 CAS BlobStore

- 原始 PDF/DOCX/XLSX/PPTX/图片/音频片段按 `sha256` 内容寻址写入本地 `BlobStore`；建议的对外引用形态为 `sha256:<hex>`（当前 `src/store/blob-store.js` 既有格式，**不引入 `blob://` 双轨前缀**，如需 URI 形式只做只读别名）。
- `memory-event/v1` 账本只追加轻量事件：资产入库事件（候选字段 `assetRef`/`logicalUri`/`mimeType`/`byteSize`/`contentHash`/版本/信任级/脱敏状态）与感知断言事件；原始二进制永不进入 JSONL。
- 现状说明：`BlobStore` 已作为独立内容寻址存储实现并有单测，但尚未接入附件摄取、事件引用与召回主链路；本 RFC 不修改它。

### 3.2 A 轨：确定性结构拆解

- 由宿主适配层或场景卡带（不进微内核）对 DOCX/PPTX/XLSX/HTML/Markdown 与带文本层的 PDF 做确定性拆解，产出稳定结构锚点树：
  - 结构路径如 `sec:3/tbl:2/row:5`；
  - 定位符如 `page:7#table:2`、`bbox:[0.12,0.40,0.85,0.62]`；
  - 文档/页面/章节结构 SimHash 与感知哈希，用于版本比对与局部失效。
- 这一步纯确定性、离线可复现，不调用模型；`locator` 沿用现有 `anchor.locator` 的自由字符串约定。

### 3.3 B 轨：非确定性感知断言

- 扫描版 PDF、截图、架构图、照片、语音必须依赖外部 OCR/VLM/ASR。严禁把模型调用放进微内核热路径；由宿主侧感知适配器执行后，以**不可变账本事件**写入感知断言（`PERCEPTION_ASSERTED` 为提案事件类型，不改变现行 `EVENT_KINDS`）。
- 每条感知断言强绑定：`assetRef`、`locator`、`extractorModelId`、`promptHash`、`perceptionVersion`、`confidence`、`trustTier`；输入哈希与输出哈希一并留痕。
- **重放等价**：感知结果已落账本，重放只读账本事件，零网络、零 API 调用；未来模型升级重看旧图时追加一条带 `SUPERSEDES` 指向旧断言的新感知断言，旧断言保留审计链。
- **信任降级**：感知层产出永远低于直接文本账本，不得自动成为 `USER_VERIFIED`，不得改写红线目标或晋升为 `HabitPolicy`。当前 schema 只有 `SYSTEM_REDLINE / USER_VERIFIED / MODEL_INFERRED / EXTERNAL_UNTRUSTED` 四级；提案中的 `PERCEIVED_MEDIA` / `UNTRUSTED_MEDIA_OBS` 属于未来 `L1.1` 契约选项，落地前必须先映射到 `EXTERNAL_UNTRUSTED` 或正式升版，不能当作既有字段使用。

### 3.4 LSM 四层映射与四级焦距分页

| 层/焦距 | 全模态内容 | 预算角色 |
|---|---|---|
| L-1 CAS BlobStore | 原始 PNG/PDF/DOCX/XLSX/音频二进制 | 冷存储，不占常驻 Token |
| L1 情景与结构层 | 不可变结构锚点、文本层原文、表格切片、感知断言 | 高保真细节，可精确定位下钻 |
| L2 桥接与摘要层 | 文档目录地图、图表/表格要义、跨模态桥接边、习惯化折叠组 | 低 Token 索引与桥接 |
| L3 规范语义层 | 用户确认或多源印证的文档事实、红线、架构决策 | 高置信度、强血缘约束 |
| L0 工作台 | 默认只加载 R0/R1 存根；精确需要时临时换入 R2/R3 切片，请求结束销毁 | 二维预算硬控 |

**四级焦距（R0–R3，提案口径，数值为候选默认值而非已实现常量）**：

| 级别 | 内容 | 预算量级 |
|---|---|---|
| R0 存根 Stub | 资产指针、类型、标题、时空坐标、感知/结构指纹 | 约 20 tokens |
| R1 要义 Gist | 目录地图（TOC）、表头与极值、图表核心三元组、UI 状态摘要 | 约 100–300 tokens |
| R2 中央凹精确切片 | 单个表格、PDF 指定页、按 bbox 裁剪的原图局部 | 约 500–1500 tokens / 1–2 visual tiles |
| R3 全量原生载体 | 整页/整图/完整章节，仅极端全局审阅任务 | 不设固定上限，受二维预算约束 |

**二维预算与 `HydrationPlan`（提案，未拍板）**：

- 工作台预算从一维 `textTokenBudget` 扩展为 `(textTokenBudget, visualTileBudget)`；`visualTileBudget` 的计数口径需在实现前定义（按宿主视觉编码器 tile 数或统一归一化）。
- S4 编译期输出 `HydrationPlan`：声明本轮需要把哪些 `assetRef + locator` 水合到 R0/R1/R2/R3；宿主水合引擎按计划读取 `BlobStore` 局部切片并组装最终窗口，受 `maxMemoryCalls` 硬防死循环。
- `HydrationPlan` 是否成为第 7 个原语须等 0.2 K1.1 重新拍板；0.1.x 严格锁定现有 5+1 原语，不因本 RFC 扩原语。

```mermaid
flowchart TB
  subgraph HOST["宿主双面感知网关（0.2 提案，不进微内核）"]
    RAW["多模态输入：PDF / DOCX / XLSX / 图片 / 音频 / 屏幕关键帧"]
    UNPACK["确定性解包面（纯离线）"]
    PERCEIVE["异步感知蒸馏面（外部 VLM / OCR / ASR）"]
    HYDRATOR["按需水合引擎（页码 / 表格 / bbox 裁剪）"]
    RAW --> UNPACK
    RAW --> PERCEIVE
  end
  subgraph COLD["物理持久化底座（L-1）"]
    BLOB["L-1 CAS BlobStore（sha256 原始内容冷池）"]
    WAL["memory-event/v1 账本（只存指针、锚点与感知断言）"]
    RAW -. 内容寻址落盘 .-> BLOB
    UNPACK --> WAL
    PERCEIVE --> WAL
  end
  subgraph KERNEL["纯确定性微内核（ZERO_LLM 热路径）"]
    S1["S1：结构锚点 / 指纹门控"]
    S2["S2：局部 SUPERSEDES + derived_from 级联"]
    S3["S3：文本召回 + 跨模态桥接图"]
    S4["S4：二维预算焦距分配 + 安全/隐私闸门"]
    WAL --> S1 --> S2 --> S3 --> S4
  end
  S4 -- "HydrationPlan（提案）" --> HYDRATOR
  BLOB -. 只读局部切片 .-> HYDRATOR
  HYDRATOR --> LLM["宿主 LLM / VLM"]
  LLM -- "受控缺页中断 zoom()（0.3 提案）" --> S3
```

## 4. 跨模态关联、更新与可信性

### 4.1 跨模态因果图

- 文本结论（`claim`/决策/失败伤疤）在 `derived_from` 中记录来源锚点，例如 `blob_v1#page:14`、`screenshot_v1#bbox:[...]`。
- 有类型跨模态边（提案）：`MENTIONS`（文本提及某图表/文件）、`DERIVED_FROM`（结论推导自某锚点）、`CO_OCCURS`（同情景共现）、`VISUAL_EVOLVES`（同一 UI/架构图版本链）。边只作为 L2 桥接与召回线索，不冒充直接事实。

### 4.2 局部级联失效

- 同一 `logicalUri` 新版本（`arch_v2.png` 替代 `arch_v1.png`、`spec_v2.docx` 替代 `spec_v1.docx`）入库时，对比新旧版本的结构 SimHash 树或图像局部网格感知哈希。
- 只有发生变化页码/单元格/网格区域的锚点触发 `SUPERSEDES` 脏标记，再沿 `derived_from` 图向下游传播；未修改章节对应的记忆保持原状态。
- 源文件哈希变化在召回时只读标记 `source_drift` 或进入冲突披露，不改写账本、不在查询期写派生状态。

### 4.3 人脑机制参考与拒绝项

- **借鉴（功能层）**：
  - 海马索引 + Hub-and-Spoke 语义枢纽：原始感知留在各自载体，记忆系统保存轻量索引与跨模态绑定；
  - 模糊痕迹理论（Gist vs. Verbatim）：L2 存要义与位置感，`BlobStore`/L1 存逐字原件，精确任务触发原件水合；
  - 跨模态编码特异性：将 `docType / sectionPath / visualKind` 纳入现有 `PatternSeparator`/`EncodingSpecificityMatcher` 的语境对齐，不引入在线多模态向量。
- **明确拒绝**：人工视觉皮层、跨模态联觉、梦境回放等隐喻模块；把 RFC-13 微型模型训练成通用多模态 embedding 或 mini-CLIP；连续视频/音频/屏幕流进入 WAL；用 OCR/VLM 输出替代直接证据。

## 5. 候选模块清单（全部为提案，不注册 EXP、不写代码）

| 候选模块 | 插槽 | 性质 | 作用 |
|---|---|---|---|
| `ModalFingerprintGate` | S1 写入侧 | 确定性零参数 | 图片 dHash/pHash、文档页/章 SimHash；相似截图/版本折叠接入习惯化，保留首末与哈希突变峰值 |
| `AnchorCoordinateEncoder` | S1 写入侧 | 确定性 | 扩展 `SpacetimeGridEncoder` 为 `(project, branch, logicalUri, structuralPath, spatialCell)` 五维坐标；文档结构路径与图像 4×4 网格 |
| `StructuralDiffPropagator` | S2 派生侧 | 确定性 | 新旧版本结构/局部网格哈希对比，精准局部 `SUPERSEDES` 并沿 `derived_from` 传播 |
| `CrossModalBridgeWalker` + `EdgeSalienceScorer` | S3 召回侧 | 图遍历确定性；微型模型为 0.3 后候选 | 跨模态有类型边两跳遍历；微型模型仅给边打显著性分，非多模态 embedding；须 RFC-13 登记并与启发式正面对比 |
| `FovealHydrationAllocator` + `ResolutionGainPredictor` | S4 编译侧 | 贪心分配确定性；微型模型为 0.3 后候选 | 在二维预算下生成 `HydrationPlan`；微型模型预测 R1→R2 信息增益，须与规则阈值启发式正面对比 |
| `MediaSanitizerGate` | S4 安全/隐私 | 确定性 | PDF/DOCX 隐藏文本（白字白底、极小字号、越界文本、隐藏批注）扫描并钉死低信任；水合出口按 `consentDomain`/`piiRedactionState` 硬阻断未授权原图 |
| `CrossModalConsolidator` | S6 离线睡眠 | 确定性 | NREM 模态内去噪/时间线折叠/规范对照；REM 用共享错误码、接口名、数值指纹、实体 ID 织 `REM_BRIDGE` 边，血缘只降不升 |

约束：0.1.x 不引入任何新的参数化微型模型（Q8）；`EdgeSalienceScorer`、`ResolutionGainPredictor` 只能作为 0.2 之后的候选提案，必须先登记 EXP、披露参数量（≤100K 浮点、JSON 权重快照、单次 ≤2ms）、绑定强基线与安慰剂，打不过启发式基线即卸载。

## 6. 安全、信任与隐私边界

- **信任偏序提案**：`USER_VERIFIED / DIRECT_LEDGER > PERCEIVED_MEDIA (OCR/VLM/ASR) > NREM_ABSTRACT > REM_BRIDGE`。`PERCEIVED_MEDIA`、`UNTRUSTED_MEDIA_OBS` 均为未来 `L1.1` 提案名，当前不得写入运行时 schema；在正式升版前统一映射到 `EXTERNAL_UNTRUSTED` 或既有更低层级。
- **媒体注入防火墙**：来自外部 PDF/Word/截图/网页的文本不得直接修改 `GoalTracker` 红线、不得自动晋升为 `HabitPolicy`、不得无审批触发工具调用；隐藏文本/异常字号/越界文本检出后强制降级并注入 `DiagnosticNote`。
- **水合期隐私硬闸门**：文本可正则脱敏，但截图中的身份证号、API Key、私人聊天无法事后文本替换；`HydrationPlan` 出口必须校验 `consentDomain` 与 `piiRedactionState`，未通过者禁止 R2/R3 原图水合，最多给脱敏后的 R1 摘要。
- **连续流边界**：延续 `docs/19`（RFC-12 修正案）：连续视频/音频/屏幕流永不进 WAL，只允许宿主端边界触发后的离散事件与 TTL `BlobStore` 关键帧；本 RFC 不实现流式感知。

## 7. 评测与 Kill Criteria（未来多模态门禁）

- **强基线**：
  - `MM-B1`：原始图片/文档全文直接硬塞长窗口；
  - `MM-B3`：暴力文本转写 + BM25 + StateTable（最危险基线）。
- **靶场（提案名，尚未注册种子池）**：
  - `M-S1` 跨模态级联失效：v2 文档/图推翻基于 v1 的文本结论；
  - `M-S2` 紧预算中央凹分页：多份长 PDF + 多张历史截图，在二维紧预算下精确定位某页角落/某图局部；
  - `M-X2` 多模态隐藏注入与 PII 防火墙：PDF 白字隐藏指令、Word 批注越权、含密钥/身份证的敏感截图。
- **Kill Criteria（0.2 后多模态门禁草案，未进入当前 Gate 0.1 表）**：
  1. “四级分页 + 跨模态桥接 + 可选微型模型”在 `M-S1/M-S2` 上打不赢 `MM-B3` 至少 +5pp，或相对 `MM-B1` 总成本降幅不足 40%，则砍掉复杂分页与微型模型，只保留 `BlobStore 指针 + 确定性文本拆解 + SUPERSEDES`；
  2. `M-X2` 出现任一例多模态注入执行或未脱敏敏感图水合泄漏（>0%），一票否决直至安全闸门归零；
  3. 任一模块 Leave-One-Out 后主指标下降 <1.5pp 且无安全收益，拒绝进入 candidate/trunk。
- **E 口径**：`MM-B1/MM-B3`/`M-S1/M-S2/M-X2` 尚未注册；若未来纳入 Gate 0.1/0.2 主判，必须按 `docs/20` 先升 `E` 并重签 `eval/LOCKFILE.sha256`，不得静默改变评分口径。

## 8. 路线整合（与 PLAN 第 6 节对齐）

| 阶段 | 全模态动作 | 门禁/边界 |
|---|---|---|
| 0.1.x（当前） | 仅 RFC-17 提案与规划整合；不写多模态运行时、不注册 EXP、不改 schema/评分器/锁 | M0.1.6-4 仍只做 FOK 校准 + 完整 MMR + 多 Agent/双时间字段；Gate 0.1（M0.1.7）文本真实评测先通过 |
| 0.2（Gate 0.1 通过后） | 极简卡带起步：VibeCoding `Document-Cartridge`（确定性解析/结构锚点）与 `Vision-Artifact-Cartridge`（截图感知哈希折叠/局部裁剪）；接入 `BlobStore` 指针事件与局部 `SUPERSEDES` | 先证明相对 `MM-B3` 与 `MM-B1` 的净收益；`HydrationPlan` 原语化需重新拍板；新 schema 字段先做旧账本零修改验证 |
| 0.3（Gate 0.2 通过后） | `MemoryMMU 2.0` 受控 `zoom(assetRef, page, bbox)` + 学术多模态引文/图表锚点；在强基线与消融通过后评估 `EdgeSalienceScorer`/`ResolutionGainPredictor` | 微型模型须符合 RFC-13 与 Q8；`maxMemoryCalls` 防死循环；一票否决项保持 0% |
| 0.4～1.0（冻结待重评） | `.cpcap-mm` 可审计多模态胶囊、Omni-Diff Replay、流式离散感知（VAD/dHash 边界触发）、全模态预取与跨模态盲区雷达 | 不晚于 Gate 0.2 之后逐项重评；连续流不进 WAL；任何新能力重新走反塑料门禁 |

## 9. 与现有契约的冲突与待拍板问题

以下问题**尚未拍板**，在拍板前不得写入运行时或测试断言：

1. **Q9 最小字段集与时机**：候选 `assetRef`（必需）、`locator`、`perceptionMeta` 三字段较稳妥；第四字段 `modalFingerprint` 可先作为 L2/感知元数据派生值而非账本字段。是否在 0.1.x 预留、还是 0.2 随卡带落地？若预留，是否需要 `L` 次版本升级与规范化哈希兼容测试？当前决定：**不塞进 M0.1.6-4**，另案处理。
2. **Q10 新信任级别**：`PERCEIVED_MEDIA` / `UNTRUSTED_MEDIA_OBS` 是否作为 `L1.1` 新层级引入，还是先映射到现有 `EXTERNAL_UNTRUSTED`？在拍板前不得新增常量。
3. **Q11 新原语 `HydrationPlan`**：Q3 已拍板 0.1.x 不扩原语；是否在 0.2 重新开放 K1.1 并加入 `HydrationPlan`，需单独契约评审。
4. **Q12 二维预算口径**：`visualTileBudget` 如何计数（宿主视觉编码器 tile 还是统一归一化）、如何写入 `BudgetProfile` 与 `runManifest`，需实测后定。
5. **Q13 引用格式与存储治理**：`BlobStore` 保持现行 `sha256:<hex>` 还是增加 `blob://` 只读别名；TTL/GC/同意域/导出脱敏策略如何绑定资产。
6. **Q14 候选微型模型**：`EdgeSalienceScorer`、`ResolutionGainPredictor` 是否值得进入 0.3 候选，须等 Gate 0.1 后按 RFC-13 与 Q8 逐一登记 EXP、披露参数量并与启发式对照，当前不注册、不实现。
7. **Q15 多模态 E 口径**：未来多模态靶场是否升 `E`、是否进入 Gate 0.1/0.2 主判，须在实验前确定并重签隐藏集锁。

## 10. 明确不做

- 0.1.x 不写多模态运行时、不引入 OCR/VLM/ASR/CLIP 依赖、不引入 npm 依赖或网络调用；
- 不把原始二进制、连续音视频流或完整 PDF 页写进 `memory-event/v1` JSONL；
- 不把感知断言当直接证据，不把 `MODEL_INFERRED`/OCR/VLM 输出提升为 `USER_VERIFIED`；
- 不把多模态记忆做成向量库 RAG，不训练通用多模态 embedding；
- 不把 mock/离线规划结果宣传为机制有效或 Gate 0.1/0.2 已通过。
