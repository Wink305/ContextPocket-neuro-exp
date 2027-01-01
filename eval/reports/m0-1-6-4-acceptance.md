# M0.1.6-4 验收报告（工程量级，mock/offline）

- 里程碑：M0.1.6-4
- Schema：m0164-acceptance/v1
- 虚拟时间基准：2027-01-01T00:00:00.000Z
- 总结论：全部工程量不变量通过
- 口径免责声明：Mock/offline engineering-wiring evidence only; no mechanism efficacy, real-LLM benefit, or Gate 0.1 pass claim. Hidden-set lock is tamper-evident local, not access control.

## 1. 检查清单

| 检查 | 结果 | 摘要 |
| --- | --- | --- |
| eval_lock | PASS | locked=38, missing=0, mismatched=0, unexpected=0 |
| fok_hidden_calibration_reproducible | PASS | samples=56, ece=0.2896, brier=0.1817, signature=cb11a5a2498ef56c |
| fok_abstention_threshold_reproducible | PASS | threshold=0.6667, benefit=72, coverage=0.1429, overAbstention=0.5 |
| lateral_inhibition_readonly | PASS | scenarios=3, candidates=20, fullSuppressed=0, fullInhibited=9 |
| lateral_inhibition_constraint_protection | PASS | protectedInput=2, legacy=2, full=2 |
| lateral_inhibition_opt_in_boundary | PASS | legacy/full boundary=true, fixtureOrder=f1>f4>f3 |
| memory_event_extension_legacy_safe | PASS | oldShapeRead=true, oldBytesUnchanged=true, causal=true, newFields=true |
| memory_event_extension_deterministic_replay | PASS | legacyHash=4ceb058b90e06e1f, prefixHashStable=true |
| default_arms_zero_change | PASS | instance=68, arms=516, probes=7588, invariants=29, Neuro-Exp=1004/1044 |
| zero_network_fetch | PASS | fetchAttempts=0 |

## 2. FOK 校准（隐藏 Structural-Hard，Neuro-FOK）

- 场景数=8，探针=56，样本=56；重复计算一致=true，signature=cb11a5a2498ef56c
- ECE=0.2896，Brier=0.1817，均值置信=0.3819，均值准确=0.2857
- 弃答阈值=0.6667（cost_matrix_bayes），覆盖=0.1429，答对率=1，过度弃答=0.5
- 弃答收益=72（策略效用 8 vs 全答 -64），按样本=1.2857
- 档位计数：{"low":31,"high":8,"medium":17}

| bin | 区间 | count | meanConfidence | empiricalAccuracy | gap |
| --- | --- | --- | --- | --- | --- |
| 0 | [0, 0.1) | 0 | null | null | null |
| 1 | [0.1, 0.2) | 0 | null | null | null |
| 2 | [0.2, 0.3) | 18 | 0.2639 | 0.4444 | 0.1806 |
| 3 | [0.3, 0.4) | 22 | 0.3426 | 0 | 0.3426 |
| 4 | [0.4, 0.5) | 8 | 0.408 | 0 | 0.408 |
| 5 | [0.5, 0.6) | 0 | null | null | null |
| 6 | [0.6, 0.7) | 0 | null | null | null |
| 7 | [0.7, 0.8) | 8 | 0.7294 | 1 | 0.2706 |
| 8 | [0.8, 0.9) | 0 | null | null | null |
| 9 | [0.9, 1) | 0 | null | null | null |

## 3. EXP-17 瞬时侧抑制（dual-view 派生候选，只读投影）

- 场景数=3，预算=2048；候选=20，legacy 保留/抑制=20/0，full 保留/抑制=20/0
- full 受抑候选=9，排名变化=8；受保护输入/legacy/full=2/2/2
- 查询只读（输入/状态哈希/账本字节/重放）全过=true，受保护保留=true，legacy/full 边界=true
- 合成微夹具：顺序=f1 > f4 > f3，抑制=f2，受抑=1，排名变化=1

| 场景 | 候选 | legacy 保留 | legacy 抑制 | full 保留 | full 抑制 | full 受抑 | rankShift | 只读 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S1-foundation-collapse__seed_14001 | 13 | 13 | 0 | 13 | 0 | 6 | 6 | true |
| S2-abac-switch__seed_24001 | 4 | 4 | 0 | 4 | 0 | 3 | 2 | true |
| S3-latent-retro__seed_34013 | 3 | 3 | 0 | 3 | 0 | 0 | 0 | true |

## 4. memory-event/v1 多 Agent / 双时间可选字段预留

- 旧账本形状读取=true，旧账本字节未改=true，新事件追加因果前驱=true，默认字段持久化=true，前缀哈希可复现=true

## 5. 默认自检回归（默认 selfcheck:mock）

- 实例=68，臂运行=516，探针=7588，不变量=29，通过=true
- Neuro-Exp：1004/1044；fetch 拦截=0

## 6. 口径说明

- 全部为本地 mock/离线工程量级验证，不证明机制效力、真实 LLM 收益或 Gate 0.1 通过。
- FOK 校准样本来自隐藏 Structural-Hard 探针的“FOK 分数 vs 评分器通过与否”离线配对；标签只进入评估器，不进入 computeFokSignals；弃答阈值为成本矩阵推导的固定 Bayes 阈值 0.6667，未在隐藏集上反调参。
- 侧抑制为查询时只读投影；legacy MMR 路径与 `Exp-OnlineWriteSide` 默认行为保持 M0.1.6-3 不变，完整侧抑制需显式 `lateralInhibitionEnabled:true`。
- 多 Agent / 双时间字段仅做 schema 预留、默认值与确定性持久化，未实现权限过滤、租约调度或团队视图运行时。

