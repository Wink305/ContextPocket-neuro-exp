# RFC-12 修正案：Computer-Use 与世界模型边界（2026-12-31）

文档状态：2026-12-31 采纳（按外部红队评审修订 RFC-12 预留边界；不新增运行时模块）。
依据：`PLAN.md` 第 8 节前瞻接口；外部评审原文 `references/2026-12-31-gemini-redteam-review.md` 第五节。

## 1. 事实背景与边界判断

OpenAI Skydive 于 2026-12-14 在 ChatGPT 桌面端发布（macOS 首发；官方中文页 2026-12-18 更新称接入 Windows 版 ChatGPT 桌面应用，早期报道多称 Windows 筹备中，具体平台覆盖以最新官方资料为准）。公开资料显示：Skydive 以实时桌面视频流 + 语音/文字流运行，可点击、输入、导航、屏幕叠加标注，用户可随时接管或双击 Esc 急停；高风险动作暂停确认，默认不保存原始屏幕视频与麦克风音频。

架构判断：
- Skydive 是封闭的 ChatGPT 桌面端 computer-use 产品界面，截至 2026-12-30 没有面向外部记忆系统的开放流式钩子 API。
- 当前不实现 `SkydiveBridgeAdapter`；不得把无公开 API 的产品写成已适配宿主。
- 将 Skydive 作为“实时高权限 Computer-Use / 具身代理”的参考范型：ContextPocket 的定位是外置任务情景记忆、程序性动作宏记忆与安全审计边界层，不是录屏存储库，也不重复实现 OS 级沙箱、实时隐私马赛克渲染器或系统级高危弹窗拦截器。

## 2. 核心原则：连续流不进账本

1. 连续屏幕视频/音频流永远不进入 `memory-event/v1` JSONL 账本。
2. 账本只记录离散、经显著性/边界切分的结构化语义事件。
3. 原始关键帧截图或 DOM/Accessibility Tree 快照只进内容寻址 `BlobStore`，带 TTL 自动清理，事件只保存 `obs_ref`（sha256 指针 + ttlPolicy）。
4. 任何来自屏幕观测的文本强制标注低信任级 `UNTRUSTED_SCREEN_OBS`，物理禁止其晋升为指令或 `HabitPolicy`；所有跨应用动作的记忆引用必须经过血缘校验，防止屏幕间接提示注入变成持久化记忆投毒。

## 3. 通用 ComputerUseAdapter / EmbodiedAdapter 最小事件契约（0.2/0.3 预留）

| 事件类型 | 是否进 WAL 账本 | 是否进 BlobStore（带 TTL） | 关键字段与隐私处理 |
|---|---|---|---|
| `SessionControl` / `Utterance` | 进账本 | 音频不存，仅存转写文本 | `sessionId`, `actorId`, `intentText`（脱敏后） |
| `AppFocusChange` / `ObsKeyframe` | 仅边界变化时进账本 | 仅存低频关键帧哈希 + UI 树摘要 | `appName`, `windowTitleHash`, `blobSha256`, `eventTime`, `ingestTime` |
| `ActionIntent` & `ActionOutcome` | 进账本 | 可选存执行前后状态差量 | `actionType`, `targetSemantic`（绝不存明文密码框/支付输入）, `status` |
| `UserTakeover` / `SafetyStop` / `ConfirmationGate` | 强制高优进账本（红线敏感化） | 存触发前 1 帧脱敏摘要 | `triggerReason`, `approved`, `overrideAction`；程序性避坑最高价值信号 |

入口三道压缩闸（在 Adapter 层完成）：
- 视觉/UI 树去重：相邻帧 Accessibility Tree 哈希无实质变化或仅光标/动画微动，直接丢弃。
- 动作微批折叠：连续滚动、逐字打字、鼠标移动折叠为单条 `ActionSpan(type, target, durationMs)`。
- 事件边界与异常触发：仅在切换应用、弹窗、提交动作、报错、用户接管、安全暂停时写入 L1 情景事件。
- 人工接管与拒绝高危动作经 S6 睡眠提炼为程序性避坑规则（如“某系统导出前必须先选日期范围”），下次同 `appName + taskIntent` 前置提醒。

## 4. 世界模型 / 具身接口：现在预留的 5 个极简抽象

1. `obs_ref`：内容寻址 sha256 外部大对象指针 + `ttlPolicy`，不把二进制塞进 JSONL。
2. `eventTime` 与 `ingestTime`：双时间字段，支持观测延迟与离线回放。
3. `worldTrack`：区分 `real_world` 与 `counterfactual_sim`，仿真结果物理隔离，不污染真实账本。
4. `capabilityManifest`：声明宿主是否支持只读观测、动作确认门控、用户接管中断。
5. `provenance` 与 `piiRedactionState`：血缘与脱敏审计标记。

推迟到 0.3+（过度设计）：在线多模态 Embedding 管线、跨模态世界模型状态预测器、实时视频流帧级检索、通用机器人控制闭环。

## 5. 与现有 0.1.x 约束的关系

- 0.1.x 仍零网络、零 API Key、零依赖；本修正案只改 schema/文档预留，不新增运行时模块。
- 新增 `UNTRUSTED_SCREEN_OBS` 信任级别将在后续 schema 变更中按 `L` 次版本（L1.1）升级，并保持旧账本重放哈希不变。
- 该修正案与 `PLAN.md` 第 8 节“世界模型/多模态消费者适配与内容寻址 BlobStore 仅作 schema 预留（RFC-12）”一致，不改变 M0.1.6-3 主线。
