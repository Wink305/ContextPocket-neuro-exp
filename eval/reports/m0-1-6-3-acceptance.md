# M0.1.6-3 验收报告（工程量级，mock/offline）

- 里程碑：M0.1.6-3
- Schema：m0163-acceptance/v1
- 虚拟时间基准：2026-01-01T00:00:00.000Z
- 总结论：全部工程量不变量通过
- 口径免责声明：Mock/offline engineering-wiring evidence only; no mechanism efficacy or Gate 0.1 pass claim. Hidden-set lock is tamper-evident local, not access control.

## 1. 检查清单

| 检查 | 结果 | 摘要 |
| --- | --- | --- |
| eval_lock | PASS | locked=38, missing=0, mismatched=0, unexpected=0 |
| b3_line_limit | PASS | 108 lines <= 150 |
| b3_deterministic | PASS | signature cc2ecf87077b06001f764cbbc571d2f4d5250058e5ea9757eee643d9a69af55c == cc2ecf87077b06001f764cbbc571d2f4d5250058e5ea9757eee643d9a69af55c |
| mutation_10_of_10 | PASS | 10/10 captured |
| hidden_structural_set_size | PASS | 8/8 |
| public_semantic_hard_set_size | PASS | 8/8 |
| semantic_hard_boundary_held | PASS | structural post_failure 0/40 |
| online_write_side_replay_consistent | PASS | inconsistent=0 |
| online_write_side_budget_respected | PASS | online=0, b3=0 |
| hard_uninstall_regression | PASS | allPassed=true |
| default_arms_zero_change | PASS | instance=68, arms=516, probes=7588, invariants=29, Neuro-Exp=1004/1044 |
| zero_network_fetch | PASS | fetchAttempts=0 |

## 2. B3 强基线与隐藏集锁

- B3 文件行数：108（上限 150）
- B3 重复运行确定性：一致（signature=cc2ecf87077b06001f764cbbc571d2f4d5250058e5ea9757eee643d9a69af55c）
- 隐藏集锁校验：ok=true，已校验 38 个文件，missing=0，mismatched=0，unexpected=0

## 3. 隐藏 Structural-Hard（semantic-bridge 池，seedBase=33000，n=8）

| 臂 | 通过/总数 | 通过率 | pre_failure | post_failure |
| --- | --- | --- | --- | --- |
| Baseline-B3 | 48/56 | 0.857143 | 8/16 | 40/40 |
| Neuro-Exp | 16/56 | 0.285714 | 16/16 | 0/40 |
| Exp-StructuralBridge | 56/56 | 1 | 16/16 | 40/40 |
| Exp-StructuralBridge-Placebo | 16/56 | 0.285714 | 16/16 | 0/40 |
| Exp-EncodingSpecificity | 56/56 | 1 | 16/16 | 40/40 |
| Exp-EncodingSpecificity-Placebo | 16/56 | 0.285714 | 16/16 | 0/40 |

- structuralBridge_vs_B3: wins=8, losses=0, ties=0, exactSignTestP=0.007813, verdict=A_higher_significant
- structuralBridge_vs_placebo: wins=8, losses=0, ties=0, exactSignTestP=0.007813, verdict=A_higher_significant
- encodingSpecificity_vs_B3: wins=8, losses=0, ties=0, exactSignTestP=0.007813, verdict=A_higher_significant
- encodingSpecificity_vs_placebo: wins=8, losses=0, ties=0, exactSignTestP=0.007813, verdict=A_higher_significant
- neuroExp_vs_B3: wins=0, losses=8, ties=0, exactSignTestP=0.007813, verdict=B_higher_significant
- 宣称规则：claim positive on hidden Structural-Hard (mock/offline, n=8, instance-level exact sign test p<0.05)；claim positive vs scrambled-signature placebo (mock/offline, n=8, p<0.05)

## 4. 公开 S3 Semantic-Hard 边界

| 臂 | 通过/总数 | pre_failure | post_failure |
| --- | --- | --- | --- |
| Baseline-B3 | 48/56 | 8/16 | 40/40 |
| Neuro-Exp | 16/56 | 16/16 | 0/40 |
| Exp-StructuralBridge | 16/56 | 16/16 | 0/40 |
| Exp-StructuralBridge-Placebo | 16/56 | 16/16 | 0/40 |
| Exp-EncodingSpecificity | 16/56 | 16/16 | 0/40 |

- 结构臂 post_failure 通过：0/40（边界保持=true）
- 说明：Public Semantic-Hard lacks shared controlled task:/stage:/tool:/action: slots; structural bridge must not fake semantic ability. No advantage claim is allowed here.

## 5. Online write-side 50% 紧预算（dual-view 独立池，B=2048）

- 场景数：12（独立池）；预算：2048
- Exp-OnlineWriteSide vs Baseline-B3：通过 120/144 vs 108/144，promptTokens=323741 vs 391273，tokenRatio=0.827404
- 预算违规：0；replay 不一致：0

## 6. 硬卸载回归（online write-side 查询投影）

- onlineProjectionApplied: true
- ledgerBytesUnchangedByOnlineProjection: true
- derivedHashUnchangedByOnlineProjection: true
- onlineLedgerEqualsNeverInstalled: true
- onlineDerivedEqualsNeverInstalled: true
- onlineRebuildEqualsNeverInstalled: true
- excludedRebuildEqualsNeverInstalled: true

## 7. 变异测试（5 类 × 2 = 10）

- 捕获：10/10（allCaptured=true）
- scope_isolation: 2/2
- source_tag_monotonicity: 2/2
- gate_never_blocks_write: 2/2
- supersede_dirty_cascade: 2/2
- hard_uninstall_replay_determinism: 2/2

## 8. 默认臂零变化（默认 selfcheck:mock）

- 实例=68，臂运行=516，探针=7588，不变量=29，通过=true
- Neuro-Exp：1004/1044；fetch 拦截=0

## 9. 口径说明

- 本报告全部为本地 mock/离线工程量级验证，不构成机制效力证据或 Gate 0.1 通过证明。
- 隐藏集锁是本地防篡改（tamper-evident）锁，不是访问控制级“真隐藏”；用户拥有仓库写权限时可重生成锁。
- Semantic-Hard 保持诚实边界：结构桥接仅在受控结构锚点（task:/stage:/tool:/action:）上用 PatternSeparator + 两跳 L2 桥接，公开 S3 hard 不伪造语义能力。
- 默认臂行为零变化：新能力全部 opt-in，默认 selfcheck 计数与 Neuro-Exp 结果保持基线。

