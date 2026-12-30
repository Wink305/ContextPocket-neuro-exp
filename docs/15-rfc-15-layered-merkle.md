# RFC-15：模块独立版本与分层 Merkle 派生指纹

文档状态：2026-12-30 提案与实施基线（M0.1.6-1）。决策问题 **Q2 已按建议拍板为“是”**：采用 `subsystem/module@semver` 模块独立版本与分层 Merkle 根 `D_root`；**现有扁平 `D` 计算（`computeDerivationFingerprint`）保持不变**，本 RFC 只新增分层指纹 API 与快照头接线。

## 1. 动机

扁平 `D:<8hex>` 把全部模块、参数、开关混入一个哈希：任一模块的语义级改动都会使整张派生表失效，无法表达“L1 情景切分未变、只升级 L3 图式抽提”或“PATCH 级实现修正必须逐位一致”的治理语义。RFC-15 将派生指纹拆到 LSM 四层，并引入独立版本号规则：

- `L1` 高保真情景块；`L2` 桥接/程序层；`L3` 语义图式/真值格；`cartridge` 场景卡带绑定（RFC-16 预留，0.1.x 为空集）。
- 分层哈希支持按层增量重放与精准消融（Shadow Replay 五切片的基础）。
- 与 RFC-14 的层内容哈希分工：`layerHashes` 是“物化出的内容”的 sha256；`D_L*`/`D_root` 是“生成这些内容的派生图”的指纹。

## 2. 模块引用与独立版本

- 规范形式：`subsystem/module@MAJOR.MINOR.PATCH`，`subsystem` 与 `module` 为 `[a-z][a-z0-9_-]*`，版本为严格三段 semver。
- API：`parseModuleRef`、`formatModuleRef`、`classifyModuleVersionBump`。
- 兼容规则（`affectedLayersForBump(layer, bump)`）：

| 版本变更 | 重放语义 | 需要刷新的层 |
|---|---|---|
| `equal` | 相同 | 无 |
| `patch` | 必须 Bit-exact 重放一致；不得改变默认参数或输出 | 无（`[]`） |
| `minor` | 默认参数下 `D` 与层哈希不变；仅显式非默认参数进入层指纹 | 无（`[]`；参数变化本身经层指纹体现） |
| `major` | 刷新本层及所有下游层 | `LAYER_CHAIN` 从该层到末尾：L1 → `[L1,L2,L3,cartridge]`；L2 → `[L2,L3,cartridge]`；L3 → `[L3,cartridge]`；cartridge → `[cartridge]` |

模块描述符可带 `ref`（规范模块引用）与 `layer`（`L1|L2|L3|cartridge`；缺省视为 `L1`）。旧描述符（无 `ref`/`layer`）可继续用于扁平 `D`。

## 3. 分层指纹与 Merkle 根

- 层指纹：`computeLayerFingerprint({ layer, modules, derivedConfig, runtimeFlags, vectorProvider })`
  - 仅纳入归属该层的模块；先按既有 `computeDerivationFingerprint` 规范化（模块按 name/version 排序、参数与配置键排序、去 `undefined`）；
  - 外层规范 JSON：`{ schema: 'layer-derivation/v1', layer, derivation: <扁平规范串> }`；
  - `fullHash = sha256(canonical)`，短标识 `D_<layer>:<8hex>`。
- Merkle 根：`computeLayeredMerkleRoot({ L1, L2, L3, cartridge })`
  - 精确公式：`D_root = sha256(utf8(D_L1) + "|" + utf8(D_L2) + "|" + utf8(D_L3) + "|" + utf8(D_cartridge))`，其中每个 `D_*` 为该层 64 位十六进制 `fullHash`；
  - 返回 `{ schema: 'layered-merkle/v1', algorithm: 'sha256(D_L1|D_L2|D_L3|D_cartridge)', concat, id: 'D_root:<8hex>', fullHash }`。
- 一键构建：`buildLayeredDerivation({ modules, derivedConfig, runtimeFlags, vectorProvider })` 输出 `{ flatId, flatFullHash, layers: { L1, L2, L3, cartridge }, root }`；`flatId` 与既有 `computeDerivationFingerprint` 完全一致。
- 快照头接线（RFC-14）：`head.derivationRoot = { id, fullHash }`，切换校验时与当前 `layeredDerivation.root.fullHash` 比对；失配原因码 `derivation_root_mismatch`。

```mermaid
flowchart TB
  MOD["模块列表 + derivedConfig + runtimeFlags + vectorProvider"] --> F["computeDerivationFingerprint（扁平 D，未改动）"]
  MOD --> L1["computeLayerFingerprint L1"]
  MOD --> L2["computeLayerFingerprint L2"]
  MOD --> L3["computeLayerFingerprint L3"]
  MOD --> LC["computeLayerFingerprint cartridge（空集）"]
  L1 --> R["D_root = sha256(D_L1|D_L2|D_L3|D_cartridge)"]
  L2 --> R
  L3 --> R
  LC --> R
  R --> H["LSM 快照头 derivationRoot"]
```

## 4. 与现有治理的关系

- `runManifest.D`、报告、`governance:check` 仍使用扁平 `D:<8hex>`；本 RFC 不改写任何既有报告字段。
- 现有 profile（`arm-profile/v1`）字段不变；旧模块描述符无需改 `version` 格式即可继续工作，只有新增分层指纹/模块引用校验时才要求 semver。
- `D_root` 是分层派生的完整表达，不替代 `R` 运行指纹；`R` 仍由 `buildRunManifest` 按既有字段计算。
- `docs/10-chronicle-matrix-governance.md` 第 2.2/5 节继续描述扁平 `D`；RFC-15 为其增量扩展，两者并存。

## 5. 兼容、迁移与硬卸载

- **兼容**：扁平 `D` 不变；旧账本、旧快照（无 `derivationRoot`）可继续用原接口；启用分层接口时以新快照头为准。
- **迁移**：现有 profile/模块无需迁移；如需分层消融，按模块归属给描述符补充 `ref` 与 `layer` 即可（缺省层 `L1`）。
- **硬卸载**：`rebuildLsmSnapshot` 在计算 `layeredDerivation` 与 `D` 前，先按 `excludeDerivedBy` 段前缀过滤模块，因此被排除模块对 `D_L*`、`D_root` 与层内容哈希零贡献；“卸载后与从未安装一致”同时覆盖派生内容与分层派生指纹。
- **默认主干零变化**：不传入模块/不启用 LSM 时，`computeDerivationFingerprint` 与既有 manifest 输出与 M0.1.6-0 完全相同。

## 6. 验收

| 验收项 | 测试（`tests/lsm-sleep.test.js`） |
|---|---|
| 模块引用解析/格式化与非法输入拒绝 | `RFC-15 module refs ...` |
| PATCH/MINOR/MAJOR 层刷新规则 | 同上（`affectedLayersForBump`） |
| 分层指纹确定性、模块顺序无关、层隔离、参数敏感 | 同上（L2 参数改动只改变 L2/L3 与根，不改变 L1） |
| `D_root` 精确公式 | 同上（与 `computeLayeredMerkleRoot` 手工复算一致） |
| 扁平 `D` 未变 | 同上（`a.flatId === computeDerivationFingerprint(...).id`） |
| 硬卸载与从未安装一致 | `hard uninstall ...`（含 `derivationRoot` 相同的快照哈希一致） |
