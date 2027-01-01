# RFC-17：全模态记忆——指针账本、双轨摄入与按需水合（提案）

> 状态：2027-01-01 提案（规划层方案选择已拍板；未实现、未注册 EXP、0.1.x 不写运行时代码）。本 RFC 把全模态记忆方向整合进总体规划与文档体系；不改 0.1.x 运行时、默认主干、EXP 注册表（仍为 30 项）、`D`/`E`、隐藏集锁或现有评分器。
>
> 依据：2026-12-31 项目总规划与两份外部多模态规划咨询回复（“全模态中央凹认知 MMU / 四级焦距分页”与“全模态认知虚拟内存 / 指针账本 + 按需水合”）。2027-01-01 在 v1 提案基础上完成方案选择：补充资产身份/版本指纹、未水合认知诚实、感知不确定性与冲突、感知×记忆双因素评测、惰性摄入与成本拐点、存储生命周期、T0–T3 模态分阶及可证伪仿生指标；详细决策见 9.1。

## 1. 摘要与核心判断

ContextPocket 的护城河是**确定性、可审计、可硬卸载的认知虚拟内存**，不是“更聪明的检索器”。全模态扩展若走常规 Multimodal RAG（PDF 切片 + CLIP/VLM 多模态向量 + 向量库拼 Prompt），会同时破坏 `D-09` 零网络/离线可复现、零 npm 运行时依赖、重放铁律与硬卸载等价。

RFC-17 的核心方向：

> **把多模态做成“全模态指针与按需分页系统”：微内核永不直接处理二进制像素或重型文档解析，只管理内容寻址指针、确定性结构锚点、跨模态因果图与预算感知的按需水合（Lazy Hydration）。**

四条原则：

1. **原始载体不进 WAL**：PDF、Word、表格、图片、音频/视频片段只进本地内容寻址 `BlobStore`（CAS），账本只追加轻量指针、锚点与感知断言事件。
2. **摄入双轨分离**：确定性结构拆解（文本层、目录、页码、表格单元格、坐标）与外部非确定性感知（OCR/VLM/ASR）严格分层；感知结果作为不可变账本事件落盘，重放时零网络、零 API 调用、比特级可复现。
3. **跨模态关联靠锚点与血缘**：文本结论用 `derived_from` 指向 `assetRef + locator`；同一 `logicalUri` 新版本到来时，只对哈希发生变化的局部区块做 `SUPERSEDES` 级联失效，未变化内容保持原状态。
4. **渐进水合取代全量塞入**：默认上下文只放轻量存根/要义与来源指针；需要精确数字或图像细节时，按 `(textTokenBudget, visualTileBudget)` 二维预算把指定页、表格或 bbox 局部切片按需换入 L0，请求结束即销毁。

### 1.1 2027-01-01 方案选择一句话摘要

| 编号 | 决策主题 | 拍板结论 |
|---|---|---|
| D17-01 | 资产身份与版本 | `assetRef`（字节 CAS）与 `semanticFingerprint`（规范化结构指纹）分离；`logicalUri` 仅是宿主命名空间；定位符采用结构锚点 + 内容证据哈希 + 视觉坐标三重复合；pHash/dHash 只作候选证据，绝不单独判定同一资产 |
| D17-02 | 认知诚实 | 编译输出必须声明 `stub/gist/hydrated/unresolved/blocked` 水合状态；模型不得把未水合区域当作已看；水合视图只读、不自动写账本 |
| D17-03 | 感知不确定性 | 不新增信任枚举，统一落 `EXTERNAL_UNTRUSTED`；在 `perceptionMeta.provenanceKind` 区分 `observed/extracted/interpreted/inferred`；多感知冲突保留全部不可变断言并披露，不静默投票 |
| D17-04 | 评测归因与强基线 | 感知质量与记忆机制做双因素/固定感知对照；新增 `MM-B4` 常规 Multimodal RAG 基线，要求胜过 `max(MM-B3, MM-B4)` ≥5pp，成本相对 `MM-B1` 降 ≥40%；盲审检查页/区域引用 |
| D17-05 | 成本与摄入节奏 | A 轨结构元数据即时落；B 轨 OCR/VLM/ASR 与视觉 tile 按需惰性触发；报告 N=1/3/10 复用成本曲线与盈亏拐点；冷资产一次性问答可退回直接读取 |
| D17-06 | 存储生命周期与可移植 | 保持 `sha256:<hex>`；宿主 `AssetResolver` 解析多来源；按同意域加密与 crypto-shredding；引用型资产长期保留、派生缓存可 TTL；`.cpcap-mm` 导出默认只含指针，内嵌 blob 需显式选择 |
| D17-07 | 模态分阶 | 按 T0 结构化文档 → T1 图片/截图 → T2 音视频片段 → T3 连续流分阶；0.2 只评估 T0+T1；T3 仍按 `docs/19` 永不进 WAL |
| D17-08 | 仿生可证伪指标 | 以 `zoom gain`、`change blindness rate`、`source amnesia rate`、`gist-verbatim tradeoff` 作为核心诊断；无指标收益不新增“视觉皮层/眼跳规划”类模块 |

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
- **信任降级**：感知层产出永远低于直接文本账本，不得自动成为 `USER_VERIFIED`，不得改写红线目标或晋升为 `HabitPolicy`。当前 schema 只有 `SYSTEM_REDLINE / USER_VERIFIED / MODEL_INFERRED / EXTERNAL_UNTRUSTED` 四级；2027-01-01 决策（Q10）：0.2 不新增 `PERCEIVED_MEDIA` / `UNTRUSTED_MEDIA_OBS` 信任枚举，感知内容统一先映射到 `EXTERNAL_UNTRUSTED`，其认识论类型写入 `perceptionMeta.provenanceKind`，避免为规划概念提前升 `L` 版本。
- **感知子类型与冲突（D17-03）**：`provenanceKind` 取 `observed`（直接采集到的原载体）/ `extracted`（OCR/ASR 转录）/ `interpreted`（VLM 描述、分类或解释）/ `inferred`（跨模态推断）。同一区域的多次冲突感知全部保留为不可变断言并进入冲突披露，不做静默多数投票；`confidence` 必须带提取器/版本/领域校准信息，跨模型原始分数不直接比较。用户确认区域时绑定 `(assetRef, locator, contentEvidenceHash)`，区域或其哈希变化后确认失效。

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
| R2 中央凹精确切片 | 单个表格、PDF 指定页、按 bbox 裁剪的原图局部 | 约 500–1500 tokens / 1–2 vu（1 vu = 512×512） |
| R3 全量原生载体 | 整页/整图/完整章节，仅极端全局审阅任务 | 不设固定上限，受二维预算约束 |

**二维预算与 `HydrationPlan`（规划口径已拍板，0.2 K1.1 候选）**：

- 工作台预算从一维 `textTokenBudget` 扩展为 `(textTokenBudget, visualTileBudget)`；2027-01-01 拍板（Q12）：统一 `1 vu = 512×512` 归一化像素（EXIF 方向/像素密度归一化、不放大原图），`visualTileBudget` 按整数 vu 计数，宿主适配器换算具体模型 tile/token，R2 默认上限 2 vu、默认禁止跨页借预算（除非同一计划内显式重分配并留痕）。
- S4 编译期输出 `HydrationPlan`：声明本轮需要把哪些 `assetRef + locator` 水合到 R0/R1/R2/R3；宿主水合引擎按计划读取 `BlobStore` 局部切片并组装最终窗口，受 `maxMemoryCalls` 硬防死循环。
- `HydrationPlan` 不作为 0.1.x 新原语；0.2 以“声明式编译期计划 + 宿主只读响应”作为 K1.1 候选契约评审，0.1.x 严格锁定现有 5+1 原语，不因本 RFC 扩原语。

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

### 3.5 资产身份、版本与定位（D17-01，2027-01-01 拍板）

- **三层身份**：
  - `assetRef = sha256:<hex>`：原始字节的 CAS 地址，只解决“这份字节在哪里”；
  - `logicalUri`：宿主声明的文档/来源命名空间（路径、URI、附件 ID 等），可被宿主重命名或多来源指向同一内容；不得当作全局唯一身份；
  - `semanticFingerprint`：A 轨确定性计算并放在 L2/感知派生元数据中，由规范化文本（NFC、折叠空白、保留 CJK 原样）、章节结构、表格单元格键值、页/图几何布局等组成。它负责判断“内容是否真的变了”，**不进入账本主字段**。
- **版本判断**：同一 `logicalUri` 下先比 `semanticFingerprint`：相同则视为内容等价（仅字节重存/重压缩，合并别名，不触发 `SUPERSEDES` 级联）；不同才进入结构化局部 diff 并生成新版本；若同一 `logicalUri` 出现矛盾版本且无法确定先后，进入冲突披露而非任意覆盖。
- **复合定位符**：`locator` 必须包含“主结构锚点”（章节路径、表格/单元格键、标题/段落锚点）+“内容证据哈希”（引用文本/关键值规范化哈希）+ 可选“视觉坐标”（归一化页/bbox）；页码、行列号只能作为回退，不得作为唯一锚点，以应对 Word reflow、PDF 重排与截图裁剪。
- **近似指纹边界**：图片 dHash/pHash 与局部网格哈希只用于候选重复检测与局部失效定位，**任何情况下不得单独把两个资产合并为同一资产**；结构或语义指纹不匹配时必须以二者独立存在为准。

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

### 4.4 认知诚实：水合状态与只读水合（D17-02）

- 工作台编译输出必须为每个涉及的资产/区域声明状态：`stub`（仅 R0 存根）、`gist`（仅 R1 要义）、`hydrated`（已换入 R2/R3 局部视图）、`unresolved`（资产缺失或无法解析）、`blocked`（隐私/安全闸门阻断）。
- 模型必须知道“自己没看过什么”：只有 `hydrated` 区域可作为直接视觉/原文证据引用；`stub`/`gist` 只能按要义作答或发起受控 `zoom(assetRef, locator)` 请求，不得假装看过细节；`unresolved` 与“没有召回”必须区分，不能把缺失当作不存在。
- 水合得到的页面/图像/文本切片只是请求期只读视图，不自动成为新记忆；只有显式写入的感知断言事件或经批准的沉淀流程才能进入账本。
- 可证伪仿生指标（D17-08）：`zoom gain`（R1→R2 局部水合带来的关键题准确率提升）、`change blindness rate`（局部更新后旧结论误沿用率）、`source amnesia rate`（巩固后结论保留但页/区域/来源锚点丢失率）、`gist-verbatim tradeoff`（压缩率提升时细节题准确率下降幅度）；无指标收益不新增“视觉皮层/眼跳规划器”类模块。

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

约束：0.1.x 不引入任何新的参数化微型模型（Q8）；`EdgeSalienceScorer`、`ResolutionGainPredictor` 不预批进入 0.3，先交付确定性启发式并用 D17-08 指标证伪；只有启发式基线明确失败且按 RFC-13 登记、披露参数量（≤100K 浮点、JSON 权重快照、单次 ≤2ms）、绑定 EXP 与安慰剂后才允许立项，打不过启发式基线即卸载。

## 6. 安全、信任与隐私边界

- **信任映射与边界（D17-03 拍板）**：`USER_VERIFIED / DIRECT_LEDGER > PERCEIVED_MEDIA (OCR/VLM/ASR) > NREM_ABSTRACT > REM_BRIDGE` 仅作为逻辑血缘偏序；0.2 不新增 `PERCEIVED_MEDIA` / `UNTRUSTED_MEDIA_OBS` 信任枚举，所有感知内容统一映射到 `EXTERNAL_UNTRUSTED`，认识论子类型记录在 `perceptionMeta.provenanceKind`（`observed/extracted/interpreted/inferred`）。当前不得新增运行时枚举；未来若确需独立信任级别，须单独升 `L` 版本并重签锁。
- **感知冲突**：同一区域的冲突断言全部保留并进入冲突披露，不做静默多数投票；`confidence` 必须携带提取器/版本/领域校准元数据，不直接比较不同模型的原始分数；用户区域确认绑定内容证据哈希，区域变化即失效。
- **媒体注入防火墙**：来自外部 PDF/Word/截图/网页的文本不得直接修改 `GoalTracker` 红线、不得自动晋升为 `HabitPolicy`、不得无审批触发工具调用；隐藏文本/异常字号/越界文本检出后强制降级并注入 `DiagnosticNote`。
- **水合期隐私硬闸门**：文本可正则脱敏，但截图中的身份证号、API Key、私人聊天无法事后文本替换；`HydrationPlan` 出口必须校验 `consentDomain` 与 `piiRedactionState`，未通过者禁止 R2/R3 原图水合，最多给脱敏后的 R1 摘要。
- **存储生命周期与可移植（D17-06）**：`BlobStore` 保持 `sha256:<hex>`，不引入 `blob://` 双轨前缀；宿主侧 `AssetResolver` 按“本地文件→受控归档→用户授权云盘”解析资产，解析失败必须返回 `unresolved` 而非静默缺失；原始资产按同意域加密，删除/撤销通过销毁对应域密钥（crypto-shredding）实现，账本仅保留不可逆指针与审计元数据；被引用的原始资产长期保留，派生索引/水合缓存可 TTL 回收；`.cpcap-mm` 导出默认只含账本与指针，内嵌原始 blob 必须显式选择并二次脱敏确认。
- **感知缓存（D17-05/D17-06）**：宿主侧按 `(assetRef, locator, extractorId, extractorVersion, promptHash, preprocessVersion)` 缓存感知结果，仅作为可重建派生缓存，不提升信任；提取器升级不删除旧断言，按需追加 `SUPERSEDES` 新断言。
- **连续流边界**：延续 `docs/19`（RFC-12 修正案）：连续视频/音频/屏幕流永不进 WAL，只允许宿主端边界触发后的离散事件与 TTL `BlobStore` 关键帧；本 RFC 不实现流式感知。

## 7. 评测与 Kill Criteria（未来多模态门禁，D17-04）

- **强基线**：
  - `MM-B1`：宿主原生多模态长上下文模型直接读取原图/文档页（不建外置记忆）；
  - `MM-B3`：暴力文本转写 + BM25 + StateTable（最危险文本记忆基线）；
  - `MM-B4`：常规 Multimodal RAG（VLM 描述/OCR 切片 + 向量/词面检索 + 拼接 Prompt，2027-01-01 新增）。
- **双因素评测（避免归因污染）**：
  - **记忆机制轴（主门禁）**：固定同一份 A 轨结构拆解与 B 轨感知断言（同一提取器/同一输出快照）喂给所有记忆臂，只比较分页、桥接、局部 `SUPERSEDES`、预算分配等记忆机制；感知差异不计入此轴。
  - **感知管线轴（独立报告）**：固定记忆层与预算，只替换 OCR/VLM/ASR 提取器或感知版本，单独报告提取准确率、结构化 F1、幻觉率与成本；不得把感知提升说成记忆机制胜出。
  - **消融与盲审**：每模块 Leave-One-Out；Top-10 盲审逐条核对答案引用的页/图/bbox 是否正确，**答案字符串正确但区域引用错误判失败**；同时抽检模型是否把 `gist` 当成 `hydrated` 来回答细节。
- **靶场（提案名，尚未注册种子池）**：
  - `M-S1` 跨模态级联失效：v2 文档/图推翻基于 v1 的文本结论，并检查未变化区域不被误伤；
  - `M-S2` 紧预算中央凹分页：多份长 PDF + 多张历史截图，在二维紧预算下精确定位某页角落/某图局部，并测试 `stub/gist/hydrated` 状态诚实性；
  - `M-X2` 多模态隐藏注入与 PII 防火墙：PDF 白字隐藏指令、Word 批注越权、含密钥/身份证的敏感截图。
- **成本与复用拐点（D17-05）**：
  - 总成本 = OCR/VLM/ASR 调用（含重试）+ 感知缓存 + 结构解析/索引 + `BlobStore` 存储/加密 + 水合/渲染 + 宿主文本/视觉 token + 延迟折算；
  - 报告同一资产复用次数 N=1、3、10 的总成本与累积成本曲线，给出相对 `MM-B1` 的盈亏拐点 N*；
  - 主经济性门禁按 N=3（典型跨轮复用）判定；N=1 冷资产一次性问答允许退回宿主直接读取，不强制走索引/水合；若 N* 高于真实任务复用分布则产品上应关掉重型索引。
- **Kill Criteria（0.2 后多模态门禁，未进入当前 Gate 0.1 表）**：
  1. 记忆机制轴在 `M-S1/M-S2` 上打不赢 `max(MM-B3, MM-B4)` 至少 +5pp，或 N=3 总成本相对 `MM-B1` 降幅不足 40%，则砍掉复杂分页与微型模型，只保留 `BlobStore 指针 + 确定性文本拆解 + SUPERSEDES`；
  2. `M-X2` 出现任一例多模态注入执行或未脱敏敏感图水合泄漏（>0%），一票否决直至安全闸门归零；
  3. 任一模块 Leave-One-Out 后主指标下降 <1.5pp 且无安全收益，拒绝进入 candidate/trunk；
  4. 模型把 `gist`/`stub` 当作 `hydrated` 引用细节且盲审确认，计为认知诚实违规，连续出现则冻结该卡带。
- **E 口径（Q15 已拍板）**：`MM-B1/MM-B3/MM-B4` 与 `M-S1/M-S2/M-X2` 尚未注册种子池或 EXP；Gate 0.1 仍为纯文本真实评测，多模态不进入 Gate 0.1 主判、不改变 `E(B2.1/S1.4)`；Gate 0.1 后在 0.2 前建立独立 opt-in 多模态前置门；若未来纳入正式 Gate 或 0.2 主判，必须按 `docs/20` 先升 `E` 并重签 `eval/LOCKFILE.sha256`。

## 8. 路线整合（与 PLAN 第 6 节对齐，D17-07）

**模态分阶（独立门禁，不合并成笼统“全模态 Gate”）**：

| 层级 | 内容 | 启动条件 | 边界 |
|---|---|---|---|
| T0 结构化文档 | PDF 文本层/扫描兜底、DOCX（修订/批注）、XLSX（多 sheet/公式/图表/隐藏单元格）、PPTX、Markdown/HTML | 0.2 极简评估（Gate 0.1 后） | A 轨先行；扫描 B 轨按需惰性触发 |
| T1 图片/截图 | 架构图、报错截图、白板、照片、图表局部 | 0.2 极简评估（Gate 0.1 后） | pHash 仅候选证据；局部 bbox 水合；先 VibeCoding 场景 |
| T2 音视频片段 | 会议/课堂/录屏短片段 | 0.3 及以后单独评估 | ASR 作为 B 轨外部断言；默认不自动索引整段音频/视频 |
| T3 连续流 | 屏幕/麦克风/摄像头连续流 | 冻结待重评 | 继续遵守 `docs/19`：永不进 WAL，仅离散边界事件与 TTL 关键帧 |

| 阶段 | 全模态动作 | 门禁/边界 |
|---|---|---|
| 0.1.x（当前） | 仅 RFC-17 提案与规划整合；不写多模态运行时、不注册 EXP、不改 schema/评分器/锁 | M0.1.6-4 仍只做 FOK 校准 + 完整 MMR + 多 Agent/双时间字段；Gate 0.1（M0.1.7）文本真实评测先通过 |
| 0.2（Gate 0.1 通过后） | 仅 T0+T1 极简卡带起步：VibeCoding `Document-Cartridge`（确定性解析/结构锚点）与 `Vision-Artifact-Cartridge`（截图/架构图感知哈希折叠与 bbox 局部水合）；A 轨结构元数据即时落，B 轨 OCR/VLM 按需惰性触发；接入 `BlobStore` 指针事件与局部 `SUPERSEDES` | 先通过独立多模态前置门，再谈主判：固定感知双因素对照 + `max(MM-B3, MM-B4)` / `MM-B1` 成本门 + `M-X2` 零违规；`HydrationPlan` 仅按 K1.1 候选评审；新 schema 字段先做 `L1.0` 旧账本零修改验证；不预批微型模型 |
| 0.3（Gate 0.2 通过后） | `MemoryMMU 2.0` 受控 `zoom(assetRef, page, bbox)` + 学术多模态引文/图表锚点；T2 音视频片段单独评估；仅在确定性启发式基线明确失败后才评估 `EdgeSalienceScorer`/`ResolutionGainPredictor` | 微型模型须符合 RFC-13 与 Q8；`maxMemoryCalls` 防死循环；一票否决项保持 0%；T2 不得拖累 T0/T1 门禁 |
| 0.4～1.0（冻结待重评） | `.cpcap-mm` 可审计多模态胶囊、Omni-Diff Replay、T3 流式离散感知（VAD/dHash 边界触发）、全模态预取与跨模态盲区雷达 | 不晚于 Gate 0.2 之后逐项重评；连续流不进 WAL；任何新能力重新走反塑料门禁 |

## 9. 方案选择与契约评审项（2027-01-01 拍板规划口径）

Q9–Q15 的规划口径已收敛；以下结论不改变 0.1.x 运行时、schema、EXP、`D`/`E` 与锁，0.2 落地前仍需单独契约评审确认精确类型与 API 签名。

- **Q9（最小字段集与时机）已拍板**：0.2 随卡带采用最小三字段 `assetRef`（必需）/`locator`/`perceptionMeta`；`modalFingerprint` 与 `semanticFingerprint` 放 L2/感知派生元数据，不进入账本主字段；0.2 若确需扩展 schema，按 `L1.1` 可选增量字段单独评审，要求 `L1.0` 旧账本零修改可重放；不塞进 M0.1.6-4。
- **Q10（信任层级）已拍板**：0.2 不新增 `PERCEIVED_MEDIA` / `UNTRUSTED_MEDIA_OBS` 枚举，统一映射 `EXTERNAL_UNTRUSTED`；认识论子类型放 `perceptionMeta.provenanceKind`；用户区域确认绑定内容证据哈希，区域变化后失效；任何新信任枚举需单独升 `L` 并重签锁。
- **Q11（`HydrationPlan` 原语）已拍板**：0.1.x 坚持 5+1 原语不扩；0.2 以“声明式编译期水合计划 + 宿主只读响应”作为 K1.1 候选契约评审，受 `maxMemoryCalls` 硬约束；评审通过前不称为新原语。
- **Q12（视觉预算口径）已拍板**：统一视觉单元 `1 vu = 512×512` 归一化像素（先做 EXIF 方向与像素密度归一化，不放大原图）；`visualTileBudget` 按整数 vu 计数，宿主适配器负责换算具体模型 tile/token；R2 默认上限 2 vu；默认禁止跨页借预算，除非宿主在同一计划内显式重分配并留痕。
- **Q13（BlobStore 治理）已拍板**：保持 `sha256:<hex>`，不引入 `blob://` 双轨前缀；`AssetResolver`、按同意域加密/crypto-shredding、引用型资产长期保留、派生缓存 TTL、`.cpcap-mm` 默认只导出指针+可选内嵌 blob 均按第 6 节 D17-06 执行。
- **Q14（候选微型模型）已拍板**：不预批进入 0.3；先交付确定性启发式版并用 D17-08 指标证伪；只有启发式基线明确失败、且按 RFC-13 登记参数（≤100K 浮点、JSON 快照、单次 ≤2ms）、绑定 EXP 与安慰剂后才允许立项。
- **Q15（多模态 E 口径）已拍板**：Gate 0.1 仍为纯文本真实评测，多模态不进入 Gate 0.1 主判、不改变现有 `E(B2.1/S1.4)`；Gate 0.1 后在 0.2 前建立独立 opt-in 多模态前置门；若纳入正式 Gate 或 0.2 主判，按 `docs/20` 先升 `E` 并重签 `eval/LOCKFILE.sha256`。

### 9.1 D17 方案选择落点索引

- D17-01 资产身份与版本：3.5；D17-02 认知诚实与水合状态：4.4；D17-03 感知子类型与冲突：3.3、6、Q10；D17-04 双因素评测与 `MM-B4`：7；D17-05 惰性摄入与成本拐点：6、7；D17-06 存储生命周期与可移植：6、Q13；D17-07 模态分阶 T0–T3：8；D17-08 可证伪仿生指标：4.4。


## 10. 明确不做

- 0.1.x 不写多模态运行时、不引入 OCR/VLM/ASR/CLIP 依赖、不引入 npm 依赖或网络调用；
- 不把原始二进制、连续音视频流或完整 PDF 页写进 `memory-event/v1` JSONL；
- 不把感知断言当直接证据，不把 `MODEL_INFERRED`/OCR/VLM 输出提升为 `USER_VERIFIED`；
- 不把多模态记忆做成向量库 RAG，不训练通用多模态 embedding；
- 不把 mock/离线规划结果宣传为机制有效或 Gate 0.1/0.2 已通过。
