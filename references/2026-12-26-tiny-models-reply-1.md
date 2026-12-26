## 模型一：隐境相变追踪核

### 1. 基本信息
- **名称与标识**：隐境相变追踪核 / `LatentPhaseHMMTracker` / `cp-tiny-phase-hmm`
- **挂接插槽**：`S2_post_ingest_derive`、`S3_recall_rerank`
- **成本级别**：`costClass: "ZERO_LLM"`
- **参数预算块**：
  ```json
  "tinyModel": {
    "paramCount": 202,
    "maxParamCount": 500,
    "inferenceBudgetMs": 0.25,
    "trainingCostClass": "OFFLINE_CPU_SECONDS"
  }
  ```
- **创新标签**：`[跨域启发假设]`
- **建议接入版本**：`0.2`
- **插件类别**：新增旁路（推断不可见任务隐阶段，驱动 S3 阶段条件化偏置，替代「所有阶段一视同仁使用固定记忆类型加权」的人工常数）

### 2. 认知原型与启发映射边界
- **认知理论对应**：前额叶皮层（PFC）的隐状态信念追踪（Latent State Inference, Gershman & Niv）与语境切换门控机制。人脑在切换「排错」与「设计」模式时，会整体切换对不同记忆类型的提取先验。
- **严格数学对应**：6 状态离散隐马尔可夫模型（HMM）的前向滤波递推 `alpha_t(k) = norm(emit(o_t | k) * sum_j(alpha_{t-1}(j) * A[j][k]))`，在只读参数下具有严格概率语义与确定性。
- **工程隐喻边界**：真实前额叶的隐状态是无限层级且由多模态刺激驱动的；本模型将隐状态硬限制为 6 个离散结构态（对应探索、定型、实现、排错、重构、验收的统计聚类），不理解自然语言语义，仅依赖事件流的结构遥测统计。

### 3. 独立解决的失效模式与可证伪假设
- **失效模式**：现有 S3 对 `error_trace`、`spec_constraint`、`patch_diff` 等记忆类型采用静态人工加权。在「排错期」静态权重过低导致关键历史报错被淹没；进入「收尾验收期」后，排错期遗留的临时报错记录仍不断挤占槽位（在 S4 混合流与 S7 百轮双轨考古中尤为明显）。
- **可证伪假设**：相比「按最近 3 条事件类型硬编码规则切换权重」的启发式基线，本模型在未见过 seed 的 S4/S7 剧本上，阶段相关记忆的 Recall@8 提升 >= 6%，且错误阶段记忆误入 Top-5 的比例下降 >= 15%。

### 4. 模型输入特征与参数定义
- **输入特征（8 维结构/数值特征，不含裸 eventId 与自由文本）**：
  1. `ev_entropy_w8`：最近 8 步事件类型分布的归一化香农熵 `[0, 1]`
  2. `fail_ratio_w8`：最近 8 步中 `tool_exit_code != 0` 或 `FailureEpisode` 占比 `[0, 1]`
  3. `supersede_rate_w8`：最近 8 步触发 `SUPERSEDES` 边的比率 `[0, 1]`
  4. `branch_switch_w8`：最近 8 步 `branch_id` 切换频率 `[0, 1]`
  5. `wm_fill_ratio`：当前工作记忆槽位占用率 `usedTokens / B` `[0, 1]`
  6. `log_dt_norm`：`log(1 + clamp(dtMs, 0, 86400000) / 1000) / 11.4` `[0, 1]`
  7. `kind_diversity_w8`：最近 8 步去重后的规范记忆类型数 / 10 `[0, 1]`
  8. `test_run_ratio_w8`：最近 8 步包含 `test_runner` 结构化结论的事件占比 `[0, 1]`
- **参数张量与精确计数**：
  - `logPi`（初始状态对数概率）：形状 `[6]` -> 6
  - `logA`（状态转移对数矩阵）：形状 `[6, 6]` -> 36
  - `emitMean`（对角高斯发射均值）：形状 `[6, 8]` -> 48
  - `emitLogVar`（对角高斯发射对数方差）：形状 `[6, 8]` -> 48
  - `kindAffinity`（隐状态到 10 种规范记忆类型的亲和度矩阵）：形状 `[6, 10]` -> 60
  - `gateWeights`（亲和度缩放、信念熵阻尼、近因调制、截距）：形状 `[4]` -> 4
  - **参数总数**：`6 + 36 + 48 + 48 + 60 + 4 = 202`

### 5. 在线纯函数前向推理伪代码（JavaScript）
```javascript
// 只读 params（Float64Array 视图），零随机数，纯函数确定性执行
export function inferPhaseHMM_S2(prevBelief, windowStats, params) {
  const K = 6, D = 8;
  // 防背诵特征提取：仅消费聚合结构标量，丢弃所有原始 ID 与字符串
  const obs = new Float64Array([
    clamp01(windowStats.evEntropyW8),
    clamp01(windowStats.failRatioW8),
    clamp01(windowStats.supersedeRateW8),
    clamp01(windowStats.branchSwitchW8),
    clamp01(windowStats.wmFillRatio),
    Math.log1p(Math.min(Math.max(windowStats.dtMs, 0), 86400000) / 1000) / 11.4,
    clamp01(windowStats.uniqueKindsW8 / 10),
    clamp01(windowStats.testRunRatioW8)
  ]);

  const logPost = new Float64Array(K);
  let maxLog = -Infinity;
  for (let k = 0; k < K; k++) {
    // 预测步：log-sum-exp(log(prevBelief[j]) + logA[j*K + k])
    let predSum = 0;
    for (let j = 0; j < K; j++) {
      const p = prevBelief ? prevBelief[j] : Math.exp(params.logPi[j]);
      predSum += p * Math.exp(params.logA[j * K + k]);
    }
    let logEmit = 0;
    const base = k * D;
    for (let d = 0; d < D; d++) {
      const diff = obs[d] - params.emitMean[base + d];
      const lv = params.emitLogVar[base + d];
      logEmit += -0.5 * (lv + (diff * diff) * Math.exp(-lv));
    }
    logPost[k] = Math.log(Math.max(predSum, 1e-12)) + logEmit;
    if (logPost[k] > maxLog) maxLog = logPost[k];
  }

  const nextBelief = new Float64Array(K);
  let denom = 0;
  for (let k = 0; k < K; k++) {
    nextBelief[k] = Math.exp(logPost[k] - maxLog);
    denom += nextBelief[k];
  }
  let entropy = 0;
  for (let k = 0; k < K; k++) {
    nextBelief[k] /= denom;
    if (nextBelief[k] > 1e-12) entropy -= nextBelief[k] * Math.log(nextBelief[k]);
  }
  return { belief: Array.from(nextBelief), normEntropy: entropy / Math.log(K) };
}

export function scorePhaseRerank_S3(belief, normEntropy, candidate, params) {
  const K = 6, M = 10;
  const kindIdx = Math.min(Math.max(candidate.canonicalKindIdx | 0, 0), M - 1);
  let aff = 0;
  for (let k = 0; k < K; k++) {
    aff += belief[k] * params.kindAffinity[k * M + kindIdx];
  }
  const [wAff, wEnt, wRec, bias] = params.gateWeights;
  const rawDelta = (wAff * aff + wRec * candidate.recencyScalar + bias) * (1 - wEnt * normEntropy);
  let delta = Math.max(-0.25, Math.min(0.25, rawDelta));
  if ((candidate.trustTier === "USER_VERIFIED" || candidate.isRedline) && delta < 0) delta = 0;
  return delta;
}
```
- **复杂度与耗时**：S2 前向 `O(K^2 + K*D) = 84` 次浮点乘加，约 `0.02ms`；S3 单候选 `O(K)`，对 64 候选批量评分约 `0.04ms`。

### 6. 离线参数学习与 `propose_param_snapshot` 提案契约
- **训练数据与客观标签**：在训练 seed 池 `[10000, 19999]` 上先以无监督 Baum-Welch（EM）拟合 `logPi/logA/emitMean/emitLogVar`，再用离线回放的客观标签拟合 `kindAffinity/gateWeights`。标签来源：**严格拒绝**「某记忆被召回且最终任务成功」的弱标签；改用「反事实槽位消融（Leave-One-Out）」结合 `test_runner` / `tool_exit_code == 0` 变化，以及账本中后续明确建立 `derived_from` 依赖链的记忆类型作为正样本。
- **防过拟合与正则化**：`emitLogVar` 施加下界截断 `>= -4.0` 防方差坍缩；`logA` 施加对称 Dirichlet 伪计数平滑 `alpha_dir = 0.5`；`kindAffinity` 施加 L2 正则 `lambda = 0.05`，按 5 折 seed 交叉验证早停。
- **提案契约**：离线脚本生成 `paramVersion`（如 `phase_hmm_v20261226_01`）与规范 JSON 序列化的 `paramsSha256`，通过 `propose_param_snapshot` 提交给 ProposalArbiter 记入 Journal，附带 `trainSeedRange: [10000, 19999]` 与 `evalHoldoutMetrics`。重放时严格按 Journal 接受序号加载只读快照，永不重跑 EM。

### 7. 私有状态、参数命名空间与硬卸载
- **命名空间**：`mod_phase_hmm` 存储 `{ activeSnapshotHash, branchBeliefs: Map<branch_id, Float64Array(6)>, lastWindowStats }`（按 `branch_id` 与 `perspective_id` 键隔离，绝不跨分支泄漏）。
- **硬卸载**：从 Proposal Journal 过滤掉所有 `derivedBy === "cp-tiny-phase-hmm"` 的派生提案及 `propose_param_snapshot(target="cp-tiny-phase-hmm")` 记录，从空派生状态全量重放，所得状态树哈希与「从未安装本模型」100% 一致。

### 8. 正交性与组合规则
- 与 `SUPERSEDES` / `NEEDS_REVAL` 正交：被 `SUPERSEDES` 取代的旧记录先由主干硬过滤或降权，本模型不复活已取代记录；若候选带 `NEEDS_REVAL` 脏标记，本模型对其正向 `rerank_score_delta` 乘以 `0.5` 阻尼。
- 与其他 S3 模型共享 `rerank_score_delta`：ProposalArbiter 对所有 S3 模型输出的 delta 求和后统一执行 `clamp(sumDelta, -0.25, +0.25)`，并对 `USER_VERIFIED` 与红线条目强制 `max(0, sumDelta)`。

### 9. 成对 A/B 评测方案
- **对照组**：主对照 `Baseline-Heuristic`（用最近 3 步事件类型 if-else 规则查表给记忆类型加分）；辅助对照为全关基线。
- **剧本与泛化**：既有剧本 `S4`（混合流）、`S7`（百轮双轨考古）、`S8`（W1/W2 动态变更）+ 新增微剧本 `M-001`（频繁在排错与架构修订间交替的多阶段长程任务）。在未见过 seed 池 `[50000, 59999]` 评测，并做「背诵检测」：随机置换所有 `eventId` 与表面文本词元后，验证 `belief` 向量 L1 差异严格为 `0.0`。
- **成对指标**：正向核心指标为阶段匹配记忆 Recall@8 与 `test_runner` 首次通过轮次缩短率；反向约束指标为跨阶段关键约束漏召率（须 <= 基线 + 0.5%）与 S2+S3 增量 P99 耗时（须 <= 0.5ms）。

### 10. 针对性调参面板
| 超参名 | 默认值 | 合理搜索范围 | 调大收益 | 调大副作用 | 调小收益 | 调小副作用 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `numStates (K)` | 6 | 4 ~ 8 | 区分更细粒度任务子阶段 | 转移矩阵稀疏，跨 seed 过拟合 | 信念估计更稳健、参数更少 | 混叠排错与重构阶段 |
| `dirichletSmooth` | 0.5 | 0.1 ~ 2.0 | 抑制极端转移锁死，切换更平滑 | 相变响应滞后 2~3 步 | 阶段切换极灵敏 | 偶发单次报错导致信念抖动 |
| `entropyDampInit` | 0.6 | 0.2 ~ 1.0 | 不确定时自动退回中性重排 | 模糊期模型几乎无增益 | 全程保持强偏置 | 高熵期误把错误类型顶上前 |
| `affinityL2` | 0.05 | 0.005 ~ 0.5 | 防止个别稀有记忆类型权值爆炸 | 削弱高辨识度类型的加分幅度 | 拟合训练集极佳 | 新 seed 泛化下降 |

### 11. 遥测字段与模块级 Kill Criterion
- **遥测字段**：`phase_hmm.belief_entropy_mean`（信念熵均值，监控退化为均匀分布）、`phase_hmm.state_occupancy_hist[6]`（6 态占用直方图，监控单态坍缩）、`phase_hmm.delta_abs_p95`（S3 delta 幅度分布）、`phase_hmm.transition_kl_drift`（线上转移频次与离线 `logA` 的 KL 散度漂移）。
- **Kill Criterion**：在盲测 seed 池上，若阶段匹配 Recall@8 相比启发式版提升 `< 2.0%`，或出现任意单态占用率 `> 85%`（状态坍缩），或关键约束漏召率上升 `> 1.5%`，则判定失效并退回启发式规则版。

---

## 模型二：漂移扩散收手仲裁器

### 1. 基本信息
- **名称与标识**：漂移扩散收手仲裁器 / `DriftDiffusionStopper` / `cp-tiny-ddm-stopper`
- **挂接插槽**：`S4_workspace_slot`、`S5_post_action_feedback`
- **成本级别**：`costClass: "ZERO_LLM"`
- **参数预算块**：
  ```json
  "tinyModel": {
    "paramCount": 146,
    "maxParamCount": 500,
    "inferenceBudgetMs": 0.15,
    "trainingCostClass": "OFFLINE_CPU_SECONDS"
  }
  ```
- **创新标签**：`[高投机探索]`
- **建议接入版本**：`0.2`
- **插件类别**：替换人工常数（替换 S4 固定的检索轮数上限与静态工作记忆饱和阈值，动态输出「收手/继续补召/请求澄清」与预留 token 比例提案）

### 2. 认知原型与启发映射边界
- **认知理论对应**：基底节-皮层环路的证据累积与紧迫度门控漂移扩散模型（Ratcliff DDM + Cisek Urgency-Gating Model）。当信息边际增益低于机会成本时，折叠边界（Collapsing Bounds）迫使大脑停止检索并立即行动。
- **严格数学对应**：确定性离散时间漂移扩散方程 `x_{t+1} = x_t + u(t) * v(f_t)` 与折叠上下界 `+/- a(t) = +/- a0 * exp(-lambda * t)`，去除了随机布朗噪声项以保证 100% 重放确定性。
- **工程隐喻边界**：神经科学 DDM 常含随机扩散项 `sigma * dW` 以解释反应时分布方差；此处为满足审计重放零随机性，将不确定性编码进双输出残差头（预测继续检索的期望收益与预留预算），而非注入随机数。

### 3. 独立解决的失效模式与可证伪假设
- **失效模式**：当前工作记忆编译器按固定规则填满接近 `B = 4096` tokens 或跑满固定检索步数。在 S5 残缺线索中，明明证据高度矛盾或缺失却强行收手导致盲猜；在 S8 W1 静态暖缓存中，首轮已拿到完整 `USER_VERIFIED` 锚点却仍机械执行多余补召，浪费槽位并引入噪声。
- **可证伪假设**：相比「固定 top1_score >= 0.75 且 token >= 0.6*B 即收手」的启发式基线，本模型在 S5 与 S8 剧本上可将无效补召轮次降低 >= 25%，同时将证据不足时的误收手率降低 >= 12%。

### 4. 模型输入特征与参数定义
- **输入特征（12 维工作记忆证据态标量，不含任何 ID/文本）**：
  1. `top1_score`：当前槽位最高归一化分 `[0, 1]`
  2. `top1_top2_margin`：Top-1 与 Top-2 分差 `[0, 1]`
  3. `grounded_anchor_cov`：槽位中 `USER_VERIFIED` 或 `test_runner` 锚点覆盖关键槽类比例 `[0, 1]`
  4. `dirty_mark_ratio`：带 `NEEDS_REVAL` 标记的候选占比 `[0, 1]`
  5. `contradiction_density`：槽位内存在冲突边/未决 `SUPERSEDES` 候选密度 `[0, 1]`
  6. `budget_used_ratio`：`usedTokens / B` `[0, 1]`
  7. `marginal_info_gain`：本步新增槽位带来的分数/覆盖率边际增量 `[-1, 1]`
  8. `failure_ep_proximity`：当前上下文与历史 `FailureEpisode` 结构相似度最大值 `[0, 1]`
  9. `step_index_norm`：`min(retrievalStep, 8) / 8` `[0, 1]`
  10. `pool_exhaust_ratio`：候选池剩余未入槽高分条目占比 `[0, 1]`
  11. `phase_entropy_in`：若主干有阶段熵则读入，否则填常数 `0.5`（不直接 import 模型一，仅读账本/上下文只读视图）
  12. `rollout_flag`：是否处于 `rollout:*` 想象分支 `0` 或 `1`
- **参数张量与精确计数**：
  - `wDrift`（漂移率权重）：形状 `[12]` -> 12
  - `bDrift`（漂移率偏置）：形状 `[1]` -> 1
  - `boundParams`（初始边界 `a0`、折叠速率 `lambda`、起点偏置 `z0`）：形状 `[3]` -> 3
  - `urgencyKnots`（4 个时间节点的位置与紧迫度增益）：形状 `[4, 2]` -> 8
  - `reserveMLP_W1`（12 -> 8）：形状 `[8, 12]` -> 96
  - `reserveMLP_b1`：形状 `[8]` -> 8
  - `reserveMLP_W2`（8 -> 2，输出预留 token 比例与弃权置信度）：形状 `[2, 8]` -> 16
  - `reserveMLP_b2`：形状 `[2]` -> 2
  - **参数总数**：`12 + 1 + 3 + 8 + 96 + 8 + 16 + 2 = 146`

### 5. 在线纯函数前向推理伪代码（JavaScript）
```javascript
export function stepDDMStopper_S4(prevEvidenceX, stepIdx, wmFeatures, params) {
  const f = new Float64Array(12);
  for (let i = 0; i < 12; i++) f[i] = Math.max(-1, Math.min(1, wmFeatures[i] || 0));

  // 1. 计算确定性漂移率 v
  let v = params.bDrift[0];
  for (let i = 0; i < 12; i++) v += params.wDrift[i] * f[i];

  // 2. 分段线性插值计算紧迫度门控 u(t)
  const tNorm = Math.min(stepIdx, 8) / 8;
  let urgency = params.urgencyKnots[1];
  for (let k = 0; k < 3; k++) {
    const t0 = params.urgencyKnots[k * 2], u0 = params.urgencyKnots[k * 2 + 1];
    const t1 = params.urgencyKnots[(k + 1) * 2], u1 = params.urgencyKnots[(k + 1) * 2 + 1];
    if (tNorm >= t0 && tNorm <= t1) {
      const ratio = (t1 > t0) ? (tNorm - t0) / (t1 - t0) : 0;
      urgency = u0 + ratio * (u1 - u0);
      break;
    }
  }

  // 3. 更新证据累积量与折叠边界
  const [a0, lambdaCollapse, z0] = params.boundParams;
  const xStart = stepIdx === 0 ? z0 : prevEvidenceX;
  const nextX = xStart + Math.max(0.1, urgency) * v;
  const bound = Math.max(0.15, a0 * Math.exp(-Math.max(0, lambdaCollapse) * stepIdx));

  // 4. 轻量 MLP 估计预留 token 比例与澄清倾向
  const h = new Float64Array(8);
  for (let j = 0; j < 8; j++) {
    let s = params.reserveMLP_b1[j];
    const row = j * 12;
    for (let i = 0; i < 12; i++) s += params.reserveMLP_W1[row + i] * f[i];
    h[j] = s > 0 ? s : 0.01 * s; // LeakyReLU
  }
  const out = [params.reserveMLP_b2[0], params.reserveMLP_b2[1]];
  for (let o = 0; o < 2; o++) {
    for (let j = 0; j < 8; j++) out[o] += params.reserveMLP_W2[o * 8 + j] * h[j];
  }
  const reserveRatio = 0.05 + 0.35 / (1 + Math.exp(-out[0])); // 截断到 [0.05, 0.40]

  let decision = "CONTINUE_RETRIEVE";
  if (nextX >= bound) decision = "STOP_AND_ACT";
  else if (nextX <= -bound) decision = "STOP_REQUEST_CLARIFICATION";

  return { nextX, bound, decision, reserveRatio, marginToBound: bound - Math.abs(nextX) };
}
```
- **复杂度与耗时**：约 140 次浮点运算，单次调用 `< 0.02ms`。

### 6. 离线参数学习与 `propose_param_snapshot` 提案契约
- **训练数据与客观标签**：在 `[10000, 19999]` 训练 seed 池中，对每条检索轨迹枚举提前截断点 `t = 1..T`，计算离线客观效用 `U(t) = 1.0 * I(test_runner_pass_or_user_verified_match) - 0.08 * t - 0.5 * I(missing_grounded_anchor)`。取最大化 `U(t)` 的最优停时 `t*` 作为监督目标；若全轨迹 `U(t) < 0`（如 S5 不可解残缺线索），目标标签为下边界 `STOP_REQUEST_CLARIFICATION`。
- **防过拟合与正则化**：采用带 L2 权重衰减（`1e-3`）的确定性坐标下降 + L-BFGS 优化；对 `urgencyKnots` 强制单调非减约束；`rollout_flag` 特征施加 Dropout-like 屏蔽正则以防只在想象分支过拟合。
- **提案契约**：离线产出快照，经 `propose_param_snapshot` 写入 Proposal Journal，包含 `paramsSha256`、`optimalStopRegretOnVal` 等元数据；重放时仅读取当时生效快照。

### 7. 私有状态、参数命名空间与硬卸载
- **命名空间**：`mod_ddm_stopper` 仅保存当前回合瞬态累积器 `{ turnId, stepIdx, evidenceX, lastDecision }`（回合结束清空，绝不写入持久记忆激活乘子）及 `activeSnapshotHash`。
- **硬卸载**：过滤 Proposal Journal 中 `derivedBy === "cp-tiny-ddm-stopper"` 的预算/停机建议提案与快照记录后重放，派生状态哈希 100% 还原。

### 8. 正交性与组合规则
- 不得覆写 S4 硬安全约束：若工作记忆中缺失任何必需的红线约束，Arbiter 忽略 `STOP_AND_ACT` 提案并继续补召。
- 与模型七（槽位编译器）解耦：本模型只提出 `propose_stop_signal` 与 `propose_token_reserve_ratio`（上限受 `[0.05, 0.40]` 约束），具体装填哪些条目由槽位编译器在剩余预算 `B * (1 - reserveRatio)` 内决定。

### 9. 成对 A/B 评测方案
- **对照组**：主对照 `Baseline-Heuristic`（硬编码：轮数 `>= 3` 或 `top1 >= 0.75 && usedTokens >= 0.6*B` 则停，矛盾密度 `> 0.4` 则请求澄清）；辅助对照为全关（固定跑满默认轮数）。
- **剧本与泛化**：`S5`（残缺线索）、`S8`（W1 静态暖缓存 vs W2 动态变更）、`S3`（延迟引爆）+ 新增微剧本 `M-002`（前两轮高分诱饵误导、第三轮才出现 `USER_VERIFIED` 反证）。在 `[50000, 59999]` 测试；背诵检测将所有候选文本替换为随机同长度占位符但保持结构分数不变，输出 `decision` 与 `nextX` 须 100% 相同。
- **成对指标**：正向核心指标为平均检索轮次下降率、S5 缺证据正确触发澄清率；反向约束指标为 `M-002` 过早收手导致错过反证的比率（须 `<= 2%`）与 `test_runner` 最终通过率（不得低于启发式基线）。

### 10. 针对性调参面板
| 超参名 | 默认值 | 合理搜索范围 | 调大收益 | 调大副作用 | 调小收益 | 调小副作用 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `stepCostPenalty` | 0.08 | 0.02 ~ 0.25 | 更早收手，显著省算力与 token | 在延迟引爆/深层反证场景过早停机 | 更谨慎、多查几轮 | 暖缓存场景空转浪费 |
| `missingAnchorPenalty` | 0.5 | 0.2 ~ 1.5 | 强迫找齐可信锚点再收手 | 容易频繁触发「请求澄清」打断用户 | 回答更果断 | 残缺线索下容易盲猜 |
| `maxCollapseRate` | 0.35 | 0.05 ~ 0.8 | 保证长尾场景必在有限步收敛 | 后期边界过窄导致草率决策 | 保持高标准证据门槛 | 难任务容易触顶最大步数 |
| `mlpWeightDecay` | 0.001 | 0.0001 ~ 0.05 | 预留比例曲线平滑稳定 | 对极端预算场景反应迟钝 | 贴合精细预算分布 | 跨 seed 预留比例震荡 |

### 11. 遥测字段与模块级 Kill Criterion
- **遥测字段**：`ddm.stop_step_mean`（平均收手步数）、`ddm.early_stop_regret_rate`（事后发现下轮存在高分反证的比例）、`ddm.clarify_trigger_rate`（触及下边界比例）、`ddm.evidence_x_p90`（证据累积量分布漂移监控）。
- **Kill Criterion**：在盲测池上，若总检索步数节省 `< 10%`，或 `M-002` / `S3` 上因过早收手导致任务失败率比启发式基线高 `> 1.5%`，直接砍除并回退启发式停机规则。

---

## 模型三：分层共轭证据后验核

### 1. 基本信息
- **名称与标识**：分层共轭证据后验核 / `HierarchicalBetaEvidence` / `cp-tiny-hier-beta`
- **挂接插槽**：`S5_post_action_feedback`、`S3_recall_rerank`
- **成本级别**：`costClass: "ZERO_LLM"`
- **参数预算块**：
  ```json
  "tinyModel": {
    "paramCount": 360,
    "maxParamCount": 1000,
    "inferenceBudgetMs": 0.08,
    "trainingCostClass": "OFFLINE_CPU_SECONDS"
  }
  ```
- **创新标签**：`[工程已知组合]`
- **建议接入版本**：`0.1.x`（首批推荐）
- **插件类别**：替换人工常数（替换对不同条件/来源记忆的固定先验可信系数，严格不碰离散 `trustTier` 标签）

### 2. 认知原型与启发映射边界
- **认知理论对应**：贝叶斯大脑假说中的分层经验贝叶斯（Hierarchical Empirical Bayes）与语境条件化可信度估计。人类不会只记「某条规则绝对可靠或不可靠」，而是记住「在某类工程语境下，这类经验的命中率是多少」。
- **严格数学对应**：16 个结构语境桶 × 10 种记忆类型的 Beta-Bernoulli 共轭后验均值 `(alpha0 + s_eff) / (alpha0 + beta0 + n_eff)` 与后验方差计算，加经验贝叶斯超先验收缩。
- **工程隐喻边界**：真实认知能动态分裂新的语境类别；本模型将语境空间固定离散化为 16 个结构特征桶，仅统计与 `tool_exit_code` / `test_runner` / `USER_VERIFIED` 锚定一致的客观命中率，绝不修改原件 `trustTier`。

### 3. 独立解决的失效模式与可证伪假设
- **失效模式**：现有引擎仅有粗粒度离散 `trustTier`，在同一 `trustTier` 下，不同类型记忆（如自动推导规则 vs 历史补丁结论）在不同复杂度/分支深度语境下的真实失效率差异巨大；固定常数无法区分「高样本高命中」与「仅试过一次碰巧成功」的记忆。
- **可证伪假设**：相比「同 `trustTier` 下固定静态加权 + 简单胜率 `wins/(wins+losses)`」的启发式基线，本模型在 S2（AB-AC）与 S6（高频诱饵）上可将高置信误导条目的 Top-3 入选率降低 >= 18%，且 Brier Score 降低 >= 0.03。

### 4. 模型输入特征与参数定义
- **输入特征（全部为可泛化结构特征，严禁裸 eventId）**：
  - 语境分桶 4 bit 结构编码（组成 `0..15` 桶索引 `ctxBucket`）：
    1. `isHighBranchDepth`（分支深度 >= 3）
    2. `isDirtyContext`（当前分支存在未决 `NEEDS_REVAL` 比例 > 0.2）
    3. `isStrictTestEnv`（近期存在 `test_runner` 锚点）
    4. `isHighChurnRepo`（近期 `SUPERSEDES` 频率 > 0.15）
  - 候选记忆属性：`canonicalKindIdx`（`0..9`）、来自离线汇总的该桶-类型对的有效折现成功数 `s_eff` 与有效折现总次数 `n_eff`（只读快照统计量，在线不更新）。
- **参数张量与精确计数**：
  - `priorAlpha`（各语境桶×记忆类型先验成功伪计数）：形状 `[16, 10]` -> 160
  - `priorBeta`（各语境桶×记忆类型先验失败伪计数）：形状 `[16, 10]` -> 160
  - `ctxShrinkageTau`（各语境桶向全局收缩强度）：形状 `[16]` -> 16
  - `kindShrinkageKappa`（各记忆类型向全局收缩强度）：形状 `[10]` -> 10
  - `kindDecayGamma`（离线统计时各记忆类型的指数时间折现率）：形状 `[10]` -> 10
  - `rerankHead`（后验均值权重、后验标准差惩罚、有效样本量 `log1p(n_eff)` 权重、截距）：形状 `[4]` -> 4
  - **参数总数**：`160 + 160 + 16 + 10 + 10 + 4 = 360`

### 5. 在线纯函数前向推理伪代码（JavaScript）
```javascript
export function computeContextBucket(ctxStruct) {
  const b0 = ctxStruct.branchDepth >= 3 ? 1 : 0;
  const b1 = ctxStruct.dirtyRatio > 0.2 ? 1 : 0;
  const b2 = ctxStruct.hasTestRunnerAnchor ? 1 : 0;
  const b3 = ctxStruct.supersedeRate > 0.15 ? 1 : 0;
  return (b3 << 3) | (b2 << 2) | (b1 << 1) | b0; // 严格 [0, 15]
}

export function scoreHierBeta_S3(ctxStruct, candidate, snapshotStats, params) {
  const bucket = computeContextBucket(ctxStruct);
  const kind = Math.min(Math.max(candidate.canonicalKindIdx | 0, 0), 9);
  const idx = bucket * 10 + kind;

  const a0 = Math.max(0.1, params.priorAlpha[idx]);
  const b0 = Math.max(0.1, params.priorBeta[idx]);
  const tau = Math.max(0.01, params.ctxShrinkageTau[bucket]);
  const kappa = Math.max(0.01, params.kindShrinkageKappa[kind]);

  // 只读快照中的有效折现计数（在线 S3/S5 绝不修改权重或计数）
  const sEff = snapshotStats.sEff[idx] || 0;
  const nEff = snapshotStats.nEff[idx] || 0;
  const fEff = Math.max(0, nEff - sEff);

  const shrinkScale = 1 / (1 + tau + kappa);
  const alphaPost = a0 + shrinkScale * sEff;
  const betaPost = b0 + shrinkScale * fEff;
  const total = alphaPost + betaPost;

  const postMean = alphaPost / total;
  const postStd = Math.sqrt((alphaPost * betaPost) / (total * total * (total + 1)));

  const [wMean, wStd, wN, bias] = params.rerankHead;
  const rawDelta = wMean * (postMean - 0.5) - wStd * postStd + wN * Math.log1p(nEff) + bias;
  let delta = Math.max(-0.25, Math.min(0.25, rawDelta));
  if ((candidate.trustTier === "USER_VERIFIED" || candidate.isRedline) && delta < 0) delta = 0;
  return { delta, postMean, postStd };
}
```
- **复杂度与耗时**：单候选 `O(1)`（约 25 次标量算术），对 64 候选批量计算 `< 0.02ms`。

### 6. 离线参数学习与 `propose_param_snapshot` 提案契约
- **训练数据与客观标签**：在 `[10000, 19999]` 训练 seed 池的历史账本中，只采集带强客观锚点的事件对：`USER_VERIFIED` 确认/否决记录、以及通过 `derived_from` 明确关联到某次 `test_runner` / `tool_exit_code` 结论（通过=1，失败=0）的记忆。**绝不把无因果关联的「同回合召回后任务成功」当正样本**。S5 在线插槽只发射结构化观测计数提案（不改权重），离线重算脚本按 `kindDecayGamma` 汇总 `sEff/nEff` 并用边际最大似然（Type-II ML / 经验贝叶斯）拟合 `priorAlpha/priorBeta/tau/kappa` 与 `rerankHead`。
- **防过拟合与正则化**：对 `priorAlpha/priorBeta` 施加弱 Gamma 先验（防止某冷门桶拟合出 0 或极大伪计数），最小有效伪计数 `a0 + b0 >= 2.0`。
- **提案契约**：离线脚本打包 `{ params, snapshotStats }`（固定长度 360 + 320 浮点数组）计算 `paramsSha256`，经 `propose_param_snapshot` 提交 Arbiter 记入 Journal。

### 7. 私有状态、参数命名空间与硬卸载
- **命名空间**：`mod_hier_beta` 存储 `{ activeSnapshotHash, readonlyStats }`；在 S5 仅输出只读遥测观测提案 `record_evidence_observation`（不含裸 eventId，仅含 `ctxBucket, kind, groundedOutcome`），不直接修改任何在线权重。
- **硬卸载**：过滤 Journal 中 `derivedBy === "cp-tiny-hier-beta"` 的全部提案与参数快照后重放，派生状态与未安装时哈希 100% 匹配。

### 8. 正交性与组合规则
- **绝对红线**：只输出 `rerank_score_delta` 与只读 `evidence_posterior` 展示指标，永不修改 `trustTier`、永不覆盖 `SYSTEM_REDLINE`。
- 与 `SUPERSEDES` 协同：某条记忆被 `SUPERSEDES` 取代后，离线训练脚本自动将其历史失败归因计入对应 `ctxBucket/kind` 的负观测，但不追溯篡改原账本。

### 9. 成对 A/B 评测方案
- **对照组**：主对照 `Baseline-Heuristic`（同一分桶下使用人工拉普拉斯平滑 `(s+1)/(n+2)` + 固定线性系数 `0.3*(p-0.5)`）；辅助对照为全关。
- **剧本与泛化**：`S2`（AB-AC 干扰）、`S6`（高频诱饵）、`S1`（地基抽离）+ 微剧本 `M-003`（同一类自动派生记忆在严格测试分支可靠、在脏分支不可靠）。跨 `[50000, 59999]` 验证；背诵检测将所有实体名与事件 ID 哈希打乱后，输出 `postMean` 与 `delta` 零偏差。
- **成对指标**：正向核心指标为后验校准 Brier Score 下降量、S6 高频诱饵 Top-3 误排率下降量；反向约束指标为冷启动桶（样本数 < 5）的 Recall@5 波动幅度（须 <= 1%）。

### 10. 针对性调参面板
| 超参名 | 默认值 | 合理搜索范围 | 调大收益 | 调大副作用 | 调小收益 | 调小副作用 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `minPriorStrength` | 2.0 | 1.0 ~ 10.0 | 冷门桶极端值被压平，极稳健 | 真实差异需要更多样本才能显现 | 少量样本即可快速拉开区分度 | 偶然 1~2 次报错导致整类被误杀 |
| `stdPenaltyBound` | 0.15 | 0.0 ~ 0.3 | 压制低样本高方差投机记忆 | 过度保守，压抑新出现的有效类型 | 鼓励探索新记忆类型 | 噪声条目容易冒头 |
| `decayHalfLifeDays` | 14 | 3 ~ 60 | 长期统计更平滑、方差小 | 架构切换后旧统计拖尾过久 | 快速适应新项目环境变化 | 有效样本量下降、估计抖动 |
| `shrinkageReg` | 0.05 | 0.005 ~ 0.5 | 跨桶信息共享更强 | 抹平不同语境桶的特异性 | 桶间差异最大化 | 稀疏桶容易过拟合训练 seed |

### 11. 遥测字段与模块级 Kill Criterion
- **遥测字段**：`hier_beta.brier_score_rolling`（与强锚点对比的滚动 Brier 分）、`hier_beta.ece_10bin`（10 分箱预期校准误差）、`hier_beta.cold_bucket_ratio`（落入 `n_eff < 5` 桶的查询占比）、`hier_beta.delta_clamp_hit_rate`（触及 `+/-0.25` 截断上限的比例）。
- **Kill Criterion**：在盲测池上，若 Brier Score 相比拉普拉斯启发式基线改善 `< 0.015`，或 `ece_10bin > 0.12`，或 S6 诱饵误排率无显著下降（`< 5%`），则退回简单拉普拉斯启发式。

---

## 模型四：双指数记忆痕迹动力学核

### 1. 基本信息
- **名称与标识**：双指数记忆痕迹动力学核 / `BiExponentialTraceKernel` / `cp-tiny-biexp-trace`
- **挂接插槽**：`S2_post_ingest_derive`、`S6_sleep_batch`
- **成本级别**：`costClass: "ZERO_LLM"`
- **参数预算块**：
  ```json
  "tinyModel": {
    "paramCount": 125,
    "maxParamCount": 500,
    "inferenceBudgetMs": 0.12,
    "trainingCostClass": "OFFLINE_CPU_SECONDS"
  }
  ```
- **创新标签**：`[高投机探索]`
- **建议接入版本**：`0.1.x`（首批推荐）
- **插件类别**：替换人工常数（高一代替换固定遗忘半衰期与现有 7 参数静态 logistic 生存模型；引入突触标记-捕获双时间尺度耦合动力学，显式刻画间隔效应、睡眠巩固迁移与 `FAST_FORWARD` 后的非线性衰减）

### 2. 认知原型与启发映射边界
- **认知理论对应**：突触标记与捕获理论（Synaptic Tagging and Capture, Frey & Morris）与级联突触记忆模型（Fusi et al.）。短期痕迹（`tag`，快衰减）只有在经历间隔复习或睡眠巩固窗口时，才按转移率 `k_transfer` 固化为长期蛋白痕迹（`capture`，慢衰减），从而自然涌现「分散练习优于集中死记（Spacing Effect）」与抗干扰保护。
- **严格数学对应**：耦合双态动力学方程的解析闭式积分解（无需数值 ODE 步进，直接按 `clock.nowMs()` 的时间差 `dt` 精确求解，保证 `FAST_FORWARD` 任意跨度下步长无关性与绝对确定性）。
- **工程隐喻边界**：真实突触蛋白合成涉及复杂的分子通路与树突局部竞争；此处压缩为标量双态 `(tag_fast, capture_slow)` 与 Weibull 形状修正，且通过派生检索分提案生效，**绝不修改**原件的持久 `activation` 乘子。

### 3. 独立解决的失效模式与可证伪假设
- **失效模式**：单指数固定半衰期或 7 参数静态 logistic 生存模型存在两大致命缺陷：①在 S6（高频诱饵）中，短时间内密集重复的噪声条目被当成「高复现重要记忆」长期保留；②在 S7（百轮双轨考古）与 `FAST_FORWARD` 快进后，经过跨天间隔验证的核心决策与刚产生的临时笔记按同一曲线衰减，导致长期关键事实被遗忘。
- **可证伪假设**：相比「单指数半衰期 + 静态 7 参数 logistic 危险率」基线，本模型在 S7 考古与 `FAST_FORWARD` 后检索测试中，长程关键记忆 Recall@10 提升 >= 10%，且 S6 短时密集诱饵的误保留率下降 >= 20%。

### 4. 模型输入特征与参数定义
- **输入特征（14 维结构/时间动力学特征，无裸 eventId）**：
  - `canonicalKindIdx`（`0..9`）
  - `dtSinceLastMs`（由 `clock.nowMs()` 计算的逻辑时间间隔）
  - `dtSinceCreateMs`（距创建的逻辑时间）
  - 14 维事件动力学特征向量 `f_dyn`：是否带 `USER_VERIFIED` 锚点、是否带 `test_runner` 锚点、派生入度 `log1p(inDegree)`、派生出度 `log1p(outDegree)`、被 `SUPERSEDES` 邻居波及次数 `source_drift_count`、当前 `NEEDS_REVAL` 深度、间隔比 `log1p(dtSinceLast / medianDt)`、近 1 小时复现密度（抓集中刷屏诱饵）、跨天复现次数（抓真正间隔复习）、分支唯一性、是否处于 `rollout:*`、`FailureEpisode` 关联标记、结构惊讶度标量、工作记忆引用率。
- **参数张量与精确计数**：
  - `kindDynamics`（10 种记忆类型 × 6 动力学参数：`logTauFast`, `logTauSlow`, `kTransfer`, `optSpacingLogDt`, `weibullShape`, `reboundGain`）：形状 `[10, 6]` -> 60
  - `tagEncoderW`（14 特征 -> 3 动力学驱动量：快标记注入、捕获门控、干扰敏感度）：形状 `[3, 14]` -> 42
  - `tagEncoderB`：形状 `[3]` -> 3
  - `sleepCouplingW`（睡眠批处理 3×3 状态迁移矩阵）：形状 `[3, 3]` -> 9
  - `sleepCouplingB`：形状 `[3]` -> 3
  - `interferenceW`（8 个冲突/漂移衰减权重）：形状 `[8]` -> 8
  - **参数总数**：`60 + 42 + 3 + 9 + 3 + 8 = 125`

### 5. 在线纯函数前向推理伪代码（JavaScript）
```javascript
// 严格基于虚拟逻辑时钟 dtMs 的闭式解析演化，支持任意 FAST_FORWARD 步长无误差
export function evolveBiExpTrace_S2(prevTrace, kindIdx, dtMs, fDyn14, driftVec8, params) {
  const k = Math.min(Math.max(kindIdx | 0, 0), 9);
  const pOff = k * 6;
  const tauFast = Math.exp(params.kindDynamics[pOff]);       // 单位：小时
  const tauSlow = Math.exp(params.kindDynamics[pOff + 1]);   // 单位：小时，离线约束 tauSlow > tauFast
  const kTrans  = 1 / (1 + Math.exp(-params.kindDynamics[pOff + 2])) * 0.5;
  const optLogDt = params.kindDynamics[pOff + 3];
  const wShape  = 0.5 + 1.5 / (1 + Math.exp(-params.kindDynamics[pOff + 4]));
  const rebGain = Math.max(0, params.kindDynamics[pOff + 5]);

  const dtH = Math.max(0, dtMs) / 3600000;
  // 1. 先按解析闭式演化旧状态（带 Weibull 形状修正的快慢衰减与耦合迁移）
  const decayFast = Math.exp(-Math.pow(dtH / Math.max(tauFast, 1e-3), wShape));
  const decaySlow = Math.exp(-dtH / Math.max(tauSlow, 1e-2));
  const oldFast = prevTrace ? prevTrace.tagFast : 0;
  const oldSlow = prevTrace ? prevTrace.captureSlow : 0;

  // 间隔效应门控：间隔越接近 optLogDt，快->慢固化迁移越强；短时高频刷屏(dt极小)迁移趋近0
  const spacingDist = Math.log1p(dtH) - optLogDt;
  const spacingGate = Math.exp(-0.5 * spacingDist * spacingDist);

  const transferred = oldFast * kTrans * spacingGate * (1 - decayFast);
  let nextFast = oldFast * decayFast;
  let nextSlow = oldSlow * decaySlow + transferred;

  // 2. 编码当前事件注入量
  const drv = [0, 0, 0];
  for (let o = 0; o < 3; o++) {
    let s = params.tagEncoderB[o];
    for (let i = 0; i < 14; i++) s += params.tagEncoderW[o * 14 + i] * (fDyn14[i] || 0);
    drv[o] = 1 / (1 + Math.exp(-s));
  }
  // 干扰衰减项
  let interf = 0;
  for (let i = 0; i < 8; i++) interf += params.interferenceW[i] * (driftVec8[i] || 0);
  const interfDamp = Math.exp(-Math.max(0, interf));

  nextFast = Math.min(2.0, (nextFast + drv[0] * (1 + rebGain * spacingGate)) * interfDamp);
  nextSlow = Math.min(2.0, (nextSlow + drv[1] * nextFast * spacingGate * 0.25) * Math.pow(interfDamp, drv[2]));

  // 映射为派生记忆保真度分数 [0, 1]，绝不修改原件 activation
  const traceScore = 1 - Math.exp(-(0.35 * nextFast + 0.65 * nextSlow));
  return { tagFast: nextFast, captureSlow: nextSlow, traceScore };
}
```
- **复杂度与耗时**：单条目 `O(1)`（约 90 次浮点运算），单次 `< 0.015ms`；S6 睡眠批处理 1000 条记忆 `< 12ms`。

### 6. 离线参数学习与 `propose_param_snapshot` 提案契约
- **训练数据与客观标签**：在 `[10000, 19999]` 训练 seed 池（含多种 `FAST_FORWARD` 跨度：1h、24h、7d、30d）中，构造客观生存与有效复用标签：某记忆在未来 `T` 时刻仍未被 `SUPERSEDES` 且被后续有效测试/决策链通过 `derived_from` 引用记为 1；已被 `SUPERSEDES` 或引发 `FailureEpisode` 记为 0。用负对数似然 + 时间校准误差联合优化 125 个参数。
- **防过拟合与正则化**：硬参数化约束 `logTauSlow >= logTauFast + 1.5` 保证双时间尺度物理分离；`tagEncoderW` 施加 L1+L2 弹性网正则，抑制冗余特征。
- **提案契约**：离线脚本生成 `propose_param_snapshot`，包含 `paramsSha256`、`fastForwardCalibrationLoss`；S6 睡眠巩固阶段仅按已接受快照执行前向耦合计算并提出 `propose_trace_score_update` 派生提案，绝不在线改参数。

### 7. 私有状态、参数命名空间与硬卸载
- **命名空间**：`mod_biexp_trace` 存储每个记忆条目的派生双态 `{ tagFast, captureSlow, lastClockMs, traceScore }` 与 `activeSnapshotHash`，独立于原件账本字段与持久 `activation`。
- **硬卸载**：过滤 Journal 中 `derivedBy === "cp-tiny-biexp-trace"` 的派生更新与快照提案并重放，派生状态哈希与从未安装 100% 一致。

### 8. 正交性与组合规则
- 与 `SUPERSEDES` / `NEEDS_REVAL` 协作：一旦主干标记 `SUPERSEDES`，本模型只接收 `driftVec8` 中的只读计数作为干扰输入，不推翻主干失效状态；对 `USER_VERIFIED` 与红线条目设置下界保护 `traceScore >= 0.85`。
- 输出字段 `derived.traceScore` 仅作为独立派生特征供主干读取，不与 S3 delta 直接混写。

### 9. 成对 A/B 评测方案
- **对照组**：主对照 `Baseline-Heuristic`（现有 7 参数静态 logistic 生存模型 + 固定半衰期 72h）；辅助对照为全关（无时间衰减）。
- **剧本与泛化**：`S6`（高频诱饵）、`S7`（百轮双轨考古）、`S8`（W1/W2）+ 微剧本 `M-004`（含 3 次 `FAST_FORWARD` 跨周跳跃与集中刷屏诱饵混合）。跨 `[50000, 59999]` 评估；背诵检测打乱全部 `eventId` 与内容字符串，验证 `traceScore` 最大绝对误差 `== 0`。
- **成对指标**：正向核心指标为跨周快进后关键事实 Recall@10 提升、S6 高频诱饵衰减比提升；反向约束指标为近期（< 1h）正当高频热记忆的误衰减率（须 `<= 1%`）。

### 10. 针对性调参面板
| 超参名 | 默认值 | 合理搜索范围 | 调大收益 | 调大副作用 | 调小收益 | 调小副作用 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `minScaleGapLog` | 1.5 | 0.8 ~ 3.0 | 快慢双态分离清晰，抗短时刷屏强 | 中等时间尺度记忆出现断层 | 覆盖更连续的时间跨度 | 退化为单指数衰减，失去双态优势 |
| `sleepTransferCap` | 0.5 | 0.1 ~ 0.9 | 睡眠期固化效率高，长程记忆稳固 | 未充分验证的噪声也易被固化 | 长期槽位更干净 | 合法经验需多次巩固才能保留 |
| `interfL2` | 0.02 | 0.001 ~ 0.2 | 抑制单次邻域漂移引发的雪崩遗忘 | 对真实地基抽离（S1）反应偏慢 | 地基抽离后快速清退脏记忆 | 偶发分支修改误伤无关稳定记忆 |
| `weibullShapeMax` | 2.0 | 1.0 ~ 3.0 | 老化加速特性更贴合过时代码/配置 | 超长尾合法规范衰减过快 | 保留更长尾的幂律遗忘特性 | 陈旧过时信息长期滞留 |

### 11. 遥测字段与模块级 Kill Criterion
- **遥测字段**：`biexp.fast_slow_ratio_mean`（快慢痕迹比均值，监控是否退化为单态）、`biexp.spacing_gate_mean`（间隔门控激活分布）、`biexp.fast_forward_recall_drop`（快进前后关键锚点保真度落差）、`biexp.decoy_suppression_rate`（短时密集条目 24h 后落入低分区比例）。
- **Kill Criterion**：在盲测池 `S7` + `M-004` 上，若长程 Recall@10 相比 7 参数静态基线提升 `< 3%`，或 S6 诱饵误保留率未下降 `>= 8%`，则退回 7 参数静态模型。

---

## 模型五：低秩双线性情境调制器

### 1. 基本信息
- **名称与标识**：低秩双线性情境调制器 / `BilinearContextModulator` / `cp-tiny-bilinear-ctx`
- **挂接插槽**：`S3_recall_rerank`
- **成本级别**：`costClass: "ZERO_LLM"`
- **参数预算块**：
  ```json
  "tinyModel": {
    "paramCount": 3893,
    "maxParamCount": 5000,
    "inferenceBudgetMs": 0.45,
    "trainingCostClass": "OFFLINE_CPU_MINUTES"
  }
  ```
- **创新标签**：`[跨域启发假设]`
- **建议接入版本**：`0.2`
- **插件类别**：替换人工常数（高一代替换现有 25 参数线性加性逻辑回归重排器，用低秩双线性交互 + FiLM 乘性调制捕捉「语境 × 候选特征」二阶交互）

### 2. 认知原型与启发映射边界
- **认知理论对应**：海马-内侧前额叶（HPC-mPFC）的情境依赖性乘性增益调制（Contextual Gain Modulation）。同一段记忆在不同语境下不是固定加分，而是被当前任务语境乘性放大或门控抑制。
- **严格数学对应**：低秩双线性型 `u^T * (P * S * Q^T) * v` 叠加由时序/血缘特征驱动的 FiLM（Feature-wise Linear Modulation）仿射调制 `gamma(z) * h + beta(z)`。
- **工程隐喻边界**：真实神经增益调制作用于脉冲发放率动态；此处将语境与候选分别通过确定性特征哈希折叠到 32 维结构签名向量 `u, v`，仅建模二阶结构交互，不涉及深度语言理解。

### 3. 独立解决的失效模式与可证伪假设
- **失效模式**：线性加性 25 参数重排器无法表达 XOR 类交互（例如：「带 `FailureEpisode` 标签的历史记录」在当前存在报错时应强烈加分，在正常绿灯开发时应轻微降分；线性模型只能给它单一正或负权重）。
- **可证伪假设**：相比「25 参数线性逻辑回归重排器」与「人工线性公式」基线，本模型在 S2（AB-AC）、S4（混合流）与 S7（双轨考古）的 NDCG@8 提升 >= 5%，且在条件反转子集上准确率提升 >= 12%。

### 4. 模型输入特征与参数定义
- **输入特征（全部为可泛化结构特征 + 固定盐值哈希折叠，严禁裸 eventId）**：
  - 结构词元哈希折叠表（64 桶）：仅对**规范结构类型标签**（如 `kind:constraint`、`edge:derived_from`、`tier:tool_structured`、`scope:same_branch`、`status:dirty` 等有限受控词表二元组）做 FNV-1a 32-bit 哈希取模 `64`，绝不对人名、随机串、eventId 做哈希！
  - 上下文结构向量 `u`（32 维）：当前回合受控结构标签的均值池化嵌入。
  - 候选结构向量 `v`（32 维）：候选记忆受控结构标签的均值池化嵌入。
  - 时序与血缘调制向量 `z`（16 维）：`baseScore`、归一化逻辑年龄、血缘深度、`source_drift_count`、`NEEDS_REVAL` 标记、分支匹配度、`FailureEpisode` 邻近度、锚点类型 one-hot 等。
- **参数张量与精确计数**：
  - `E_struct`（64 个受控结构标签桶 × 32 维嵌入）：形状 `[64, 32]` -> 2,048
  - `P`（上下文低秩投影）：形状 `[32, 16]` -> 512
  - `Q`（候选低秩投影）：形状 `[32, 16]` -> 512
  - `S`（16×16 核心交互矩阵）：形状 `[16, 16]` -> 256
  - `filmW`（16 维 `z` -> 16 维 `gamma` + 16 维 `beta`）：形状 `[32, 16]` -> 512
  - `filmB`：形状 `[32]` -> 32
  - `outHead`（16 维交互特征 + 4 维残差直连标量 + 1 偏置）：形状 `[21]` -> 21
  - **参数总数**：`2048 + 512 + 512 + 256 + 512 + 32 + 21 = 3,893`

### 5. 在线纯函数前向推理伪代码（JavaScript）
```javascript
// 固定常量盐值 FNV-1a 哈希，仅接受受控结构词表（白名单前缀校验，防背诵）
const ALLOWED_PREFIXES = ["kind:", "edge:", "tier:", "scope:", "status:", "phase:"];
function hashStructTag(tag) {
  let ok = false;
  for (let i = 0; i < ALLOWED_PREFIXES.length; i++) {
    if (tag.startsWith(ALLOWED_PREFIXES[i])) { ok = true; break; }
  }
  if (!ok) return -1; // 静默丢弃任何非受控字符串/ID
  let h = 2166136261 >>> 0;
  for (let i = 0; i < tag.length; i++) {
    h ^= tag.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h & 63; // 固定 64 桶
}

function poolStructVec(tags, E_struct) {
  const vec = new Float64Array(32);
  let cnt = 0;
  for (let i = 0; i < tags.length; i++) {
    const b = hashStructTag(tags[i]);
    if (b < 0) continue;
    const off = b * 32;
    for (let d = 0; d < 32; d++) vec[d] += E_struct[off + d];
    cnt++;
  }
  if (cnt > 0) for (let d = 0; d < 32; d++) vec[d] /= cnt;
  return vec;
}

export function scoreBilinearRerank_S3(ctxTags, candTags, z16, candMeta, params) {
  const u = poolStructVec(ctxTags, params.E_struct);
  const v = poolStructVec(candTags, params.E_struct);

  // 低秩投影 pu = P^T * u (16), qv = Q^T * v (16)
  const pu = new Float64Array(16), qv = new Float64Array(16);
  for (let r = 0; r < 16; r++) {
    let su = 0, sv = 0;
    for (let d = 0; d < 32; d++) {
      su += params.P[d * 16 + r] * u[d];
      sv += params.Q[d * 16 + r] * v[d];
    }
    pu[r] = su; qv[r] = sv;
  }

  // FiLM 调制参数 gamma (16), beta (16)
  const inter = new Float64Array(16);
  for (let r = 0; r < 16; r++) {
    let sProj = 0;
    for (let c = 0; c < 16; c++) sProj += params.S[r * 16 + c] * qv[c];
    let g = params.filmB[r], b = params.filmB[16 + r];
    for (let j = 0; j < 16; j++) {
      g += params.filmW[r * 16 + j] * (z16[j] || 0);
      b += params.filmW[(16 + r) * 16 + j] * (z16[j] || 0);
    }
    const gamma = 0.5 + 1.0 / (1 + Math.exp(-g));
    inter[r] = Math.tanh(gamma * (pu[r] * sProj) + b);
  }

  let raw = params.outHead[20];
  for (let r = 0; r < 16; r++) raw += params.outHead[r] * inter[r];
  for (let k = 0; k < 4; k++) raw += params.outHead[16 + k] * (z16[k] || 0);

  let delta = Math.max(-0.25, Math.min(0.25, 0.25 * Math.tanh(raw)));
  if ((candMeta.trustTier === "USER_VERIFIED" || candMeta.isRedline) && delta < 0) delta = 0;
  return delta;
}
```
- **复杂度与耗时**：`pu` 在单次检索中只算一次；每候选约 `32*16 + 16*16 + 32*16 = 1,280` 次乘加，64 个候选总耗时约 `0.32ms`。

### 6. 离线参数学习与 `propose_param_snapshot` 提案契约
- **训练数据与客观标签**：在 `[10000, 19999]` 训练 seed 池中构造 Pairwise Ranking（LambdaRank / BPR 损失）样本对 `(pos, neg)`：`pos` 必须是被后续 `test_runner` 通过步骤显式 `derived_from` 引用或匹配 `USER_VERIFIED` 答案的候选；`neg` 为同池中最终被 `SUPERSEDES` 或引入失败分支的干扰候选。
- **防过拟合与正则化**：对 `S` 施加核范数/Frobenius 范数正则，对 `E_struct` 施加单位球 L2 归一化约束，且采用确定性 AdamW（固定批序与初始种子）在 5 折 seed 上早停。
- **提案契约**：离线导出 JSON 参数快照与 `paramsSha256`，经 `propose_param_snapshot` 提交 Arbiter 记入 Journal。

### 7. 私有状态、参数命名空间与硬卸载
- **命名空间**：`mod_bilinear_ctx` 为纯无状态前向推理器，仅保存 `activeSnapshotHash` 与静态受控词表版本 `vocabVersion`。
- **硬卸载**：过滤 Journal 中 `derivedBy === "cp-tiny-bilinear-ctx"` 的 `rerank_score_delta` 与参数快照记录后重放，派生状态 100% 还原。

### 8. 正交性与组合规则
- 仅对已入候选池的条目输出 `rerank_score_delta`，绝不绕过 `scope/branch_id/perspective_id` 白名单。
- 与模型一、模型三同属 S3 重排器：Arbiter 按固定加权求和后做总 `[-0.25, +0.25]` 截断，且对 `USER_VERIFIED`/红线禁负 delta。

### 9. 成对 A/B 评测方案
- **对照组**：主对照 `Baseline-Heuristic`（现有 25 参数线性逻辑回归重排器 + 人工规则加权）；辅助对照为全关（仅按 `baseScore` 排序）。
- **剧本与泛化**：`S2`（AB-AC）、`S4`（混合流）、`S6`（高频诱饵）、`S7`（双轨考古）+ 微剧本 `M-005`（XOR 语境反转：报错态需召回旧失败记录，绿灯态需抑制旧失败记录）。跨 `[50000, 59999]` 验证；背诵检测向输入混入 20 条随机伪造非白名单标签与打乱 `eventId`，输出 delta 差异严格为 `0.0`。
- **成对指标**：正向核心指标为 NDCG@8 提升与 `M-005` 语境反转准确率提升；反向约束指标为单轮 64 候选 P99 耗时（须 `<= 0.6ms`）与冷门结构标签组合的方差上限。

### 10. 针对性调参面板
| 超参名 | 默认值 | 合理搜索范围 | 调大收益 | 调大副作用 | 调小收益 | 调小副作用 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `lowRank (r)` | 16 | 8 ~ 24 | 表达更丰富的语境×候选交互 | 参数量与耗时上升，易过拟合 | 推理极快、抗噪强 | 复杂语境反转欠拟合 |
| `structBuckets` | 64 | 32 ~ 128 | 减少受控结构二元组哈希碰撞 | 嵌入矩阵增大，低频桶欠训练 | 参数紧凑、统计充分 | 不同结构标签发生冲突 |
| `frobRegS` | 0.01 | 0.001 ~ 0.1 | 交互矩阵平滑，泛化稳健 | 削弱高阶乘性调制幅度 | 强捕捉尖锐交互模式 | 跨 seed 排序抖动 |
| `pairwiseMargin` | 0.2 | 0.05 ~ 0.5 | 正负样本拉开更明显 | 极端难样本梯度主导训练 | 训练收敛平稳 | Top-K 边界区分度弱 |

### 11. 遥测字段与模块级 Kill Criterion
- **遥测字段**：`bilinear.dropped_tag_ratio`（被白名单前缀过滤的非法标签占比，防上游污染）、`bilinear.delta_std`（单次查询内 delta 标准差，监控坍缩为常数）、`bilinear.film_gamma_mean`（调制增益漂移监控）、`bilinear.ndcg8_proxy_anchor`（强锚点子集上的在线代理排序分）。
- **Kill Criterion**：在盲测池上，若 NDCG@8 相比 25 参数线性重排器提升 `< 2.0%`，或在 `M-005` 上未能领先 `>= 6%`，说明二阶交互不值得多花 3,800 参数，退回 25 参数线性重排器。

---

## 模型六：非线性卡尔曼预测编码微世界模型

### 1. 基本信息
- **名称与标识**：非线性卡尔曼预测编码微世界模型 / `KalmanPredictiveMicroWorld` / `cp-tiny-kalman-pe`
- **挂接插槽**：`S1_pre_ingest`、`S2_post_ingest_derive`
- **成本级别**：`costClass: "ZERO_LLM"`
- **参数预算块**：
  ```json
  "tinyModel": {
    "paramCount": 10644,
    "maxParamCount": 20000,
    "inferenceBudgetMs": 0.9,
    "trainingCostClass": "OFFLINE_CPU_MINUTES"
  }
  ```
- **创新标签**：`[高投机探索]`
- **建议接入版本**：`0.3`
- **插件类别**：替换人工常数（高一代替换 272 参数 16 维线性余弦预测器；引入对角协方差不确定性估计与非线性残差转移，计算精度加权马氏惊讶度以区分「认知不确定」与「结构异常突变」）

### 2. 认知原型与启发映射边界
- **认知理论对应**：自由能原理与预测编码（Predictive Coding, Rao & Ballard / Friston）。皮层不仅预测下一刻的感觉输入，还估计预测的精度（Precision = 协方差的逆），只有高精度的预测误差（Precision-Weighted Prediction Error）才会触发显著性标记与工作记忆重评。
- **严格数学对应**：带残差 MLP 转移的扩展/对角协方差卡尔曼滤波（Diagonal-Covariance EKF），计算创新量 `innov = y_t - H * x_hat` 与精度加权马氏惊讶度 `PE_mahal = sum_i(innov[i]^2 / S_diag[i])`。
- **工程隐喻边界**：真实世界模型包含多尺度空间/语义表征；本微模型仅在 32 维结构事件流空间中预测下一事件的统计摘要向量，属于「事件流动力学微世界模型」，绝非语言世界模型。

### 3. 独立解决的失效模式与可证伪假设
- **失效模式**：现有 16 维线性余弦预测器把所有方向的残差一视同仁，导致两种误判：①在刚切换新分支（高不确定期）把正常探索当成剧烈异常而狂打高显著性标记；②在高度稳定轨道上发生隐蔽的「地基抽离」（S1）或「延迟引爆」（S3）时，余弦距离变化微弱而被漏报。
- **可证伪假设**：相比「16 维线性余弦预测器」与「固定规则异动检测」基线，本模型在 S1（地基抽离）与 S3（延迟引爆）上，异常检出 AUC 提升 >= 0.08，同时在正常分支切换时的误报率下降 >= 25%。

### 4. 模型输入特征与参数定义
- **输入特征（全部为受控结构哈希与动作向量，无裸 eventId）**：
  - 观测结构哈希稀疏向量（128 桶受控事件结构特征，经 `W_obs` 投影为 32 维观测 `y_t`）。
  - 动作控制向量 `u_t`（16 维）：当前操作类型 one-hot（ingest、test_run、branch_switch、supersede、rollout_start、sleep_wake 等）+ 时间间隔标量 + 退出码状态。
- **参数张量与精确计数**：
  - `F`（线性基础状态转移矩阵）：形状 `[32, 32]` -> 1,024
  - `B`（动作控制矩阵）：形状 `[32, 16]` -> 512
  - `resW1`（非线性残差转移隐层，48 -> 48）：形状 `[48, 48]` -> 2,304
  - `resB1`：形状 `[48]` -> 48
  - `resW2`（48 -> 32）：形状 `[32, 48]` -> 1,536
  - `resB2`：形状 `[32]` -> 32
  - `H`（观测映射矩阵）：形状 `[32, 32]` -> 1,024
  - `logQ`（对角过程噪声对数方差）：形状 `[32]` -> 32
  - `logR`（对角观测噪声对数方差）：形状 `[32]` -> 32
  - `W_obs`（128 受控结构桶 -> 32 维观测投影）：形状 `[128, 32]` -> 4,096
  - `salienceHead`（马氏 PE、后验方差迹、新颖度比、偏置）：形状 `[4]` -> 4
  - **参数总数**：`1024 + 512 + 2304 + 48 + 1536 + 32 + 1024 + 32 + 32 + 4096 + 4 = 10,644`

### 5. 在线纯函数前向推理伪代码（JavaScript）
```javascript
export function stepKalmanPE_S1S2(state, obsBuckets, u16, params) {
  const D = 32, U = 16, H_DIM = 48;
  // 1. 构造 32 维确定性观测向量 y（仅消费受控结构桶索引 [0, 127]）
  const y = new Float64Array(D);
  let cnt = 0;
  for (let i = 0; i < obsBuckets.length; i++) {
    const b = obsBuckets[i] & 127;
    const off = b * D;
    for (let d = 0; d < D; d++) y[d] += params.W_obs[off + d];
    cnt++;
  }
  if (cnt > 0) for (let d = 0; d < D; d++) y[d] /= cnt;

  // 2. 预测步：x_pred = F*x + B*u + resMLP(x, u)
  const xPrev = state ? state.x : new Float64Array(D);
  const pPrev = state ? state.P : new Float64Array(D).fill(1.0);
  const inp = new Float64Array(D + U);
  inp.set(xPrev, 0); inp.set(u16, D);

  const hid = new Float64Array(H_DIM);
  for (let h = 0; h < H_DIM; h++) {
    let s = params.resB1[h];
    const row = h * (D + U);
    for (let k = 0; k < D + U; k++) s += params.resW1[row + k] * inp[k];
    hid[h] = Math.tanh(s);
  }

  const xPred = new Float64Array(D);
  const pPred = new Float64Array(D);
  for (let i = 0; i < D; i++) {
    let lin = 0;
    for (let j = 0; j < D; j++) lin += params.F[i * D + j] * xPrev[j];
    for (let j = 0; j < U; j++) lin += params.B[i * U + j] * u16[j];
    let res = params.resB2[i];
    for (let h = 0; h < H_DIM; h++) res += params.resW2[i * H_DIM + h] * hid[h];
    xPred[i] = lin + 0.25 * res;
    // 对角协方差预测（取 F 行平方和近似缩放 + Q）
    let fRowSq = 0;
    for (let j = 0; j < D; j++) {
      const fij = params.F[i * D + j];
      fRowSq += fij * fij * pPrev[j];
    }
    pPred[i] = Math.min(10.0, fRowSq + Math.exp(params.logQ[i]));
  }

  // 3. 创新量与精度加权马氏惊讶度
  let mahalPE = 0, traceP = 0;
  const xNext = new Float64Array(D);
  const pNext = new Float64Array(D);
  for (let i = 0; i < D; i++) {
    let yHat = 0, hRowSq = 0;
    for (let j = 0; j < D; j++) {
      const hij = params.H[i * D + j];
      yHat += hij * xPred[j];
      hRowSq += hij * hij * pPred[j];
    }
    const S_i = Math.max(1e-4, hRowSq + Math.exp(params.logR[i]));
    const innov = y[i] - yHat;
    mahalPE += (innov * innov) / S_i;
    const K_i = (pPred[i] * params.H[i * D + i]) / S_i; // 对角卡尔曼增益近似
    xNext[i] = xPred[i] + Math.max(-2, Math.min(2, K_i)) * innov;
    pNext[i] = Math.max(1e-3, (1 - Math.max(0, Math.min(0.95, K_i * params.H[i * D + i]))) * pPred[i]);
    traceP += pNext[i];
  }

  const normPE = Math.log1p(mahalPE / D);
  const normUnc = Math.log1p(traceP / D);
  const [wPe, wUnc, wRatio, bias] = params.salienceHead;
  const salience = 1 / (1 + Math.exp(-(wPe * normPE + wUnc * normUnc + wRatio * (normPE / (normUnc + 0.1)) + bias)));
  return { nextState: { x: xNext, P: pNext }, mahalPE, normPE, normUnc, salience };
}
```
- **复杂度与耗时**：核心计算为 3 次 32×32/48×48 矩阵向量乘，约 6,500 次乘加，纯 JS `Float64Array` 单次前向约 `0.18ms`（远低于 0.9ms 预算）。

### 6. 离线参数学习与 `propose_param_snapshot` 提案契约
- **训练数据与客观标签**：在 `[10000, 19999]` 训练 seed 池的事件序列上，先用一步前向预测的负高斯对数似然 `0.5 * sum(log(S_i) + innov_i^2 / S_i)` 联合训练状态空间与残差 MLP；再用客观结构突变事件（`SUPERSEDES` 爆发、`FailureEpisode` 首发、地基抽离触发 `NEEDS_REVAL` 级联）训练 4 参数 `salienceHead`。
- **防过拟合与正则化**：`F` 谱半径裁剪至 `<= 0.95` 保证李雅普诺夫稳定不发散；`logQ/logR` 截断在 `[-4.0, 2.0]`；残差项乘以 `0.25` 阻尼系数防非线性失控。
- **提案契约**：离线快照经 `propose_param_snapshot` 入 Journal；在线仅做只读滤波并发射 `propose_salience_tag`（S1）与 `propose_reval_probe`（S2，仅建议核查范围，绝不直接伪造 `SUPERSEDES`）。

### 7. 私有状态、参数命名空间与硬卸载
- **命名空间**：`mod_kalman_pe` 按 `(branch_id, perspective_id)` 隔离存储 `{ x: Float64Array(32), P: Float64Array(32), activeSnapshotHash }`；`rollout:*` 想象分支派生时深拷贝父分支 `(x, P)`，结束后直接丢弃，零反向污染。
- **硬卸载**：过滤 Journal 中 `derivedBy === "cp-tiny-kalman-pe"` 的显著性提案、核查提案与快照后重放，派生状态 100% 还原。

### 8. 正交性与组合规则
- S1 `propose_salience_tag` 仅附加派生标量 `derived.peSalience`（区间 `[0, 1]`），不修改原件字段与 `trustTier`；S2 核查探针提案受每回合最多触发 3 条的 Arbiter 速率限制。
- 与主干 `NEEDS_REVAL` 脏传播正交：主干基于确定性图谱边做硬传播，本模型仅在无显式边但马氏 PE 飙升时提出软核查建议。

### 9. 成对 A/B 评测方案
- **对照组**：主对照 `Baseline-Heuristic`（现有 272 参数 16 维线性余弦预测器）；辅助对照为全关。
- **剧本与泛化**：`S1`（地基抽离）、`S3`（延迟引爆）、`S4`（混合流）+ 微剧本 `M-006`（正常新建分支探索 vs 稳定分支暗改核心依赖的对照检测）。跨 `[50000, 59999]` 验证；背诵检测将全部自由文本与 ID 替换后，观测桶序列不变，马氏 PE 偏差为 `0.0`。
- **成对指标**：正向核心指标为 S1/S3 异常检出 AUC、高显著性标记对真正冲突事件的 Precision@5；反向约束指标为正常分支切换期的误报率（须低于线性预测器 >= 20%）与单步耗时（须 `<= 0.9ms`）。

### 10. 针对性调参面板
| 超参名 | 默认值 | 合理搜索范围 | 调大收益 | 调大副作用 | 调小收益 | 调小副作用 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `stateDim (D)` | 32 | 16 ~ 48 | 表达更精细的并行轨道状态 | 参数与矩阵乘法呈平方增长 | 极快、不易过拟合 | 双轨并发任务状态混叠 |
| `spectralCapF` | 0.95 | 0.80 ~ 0.99 | 长程轨道记忆保持更久 | 突变后状态恢复缓慢 | 快速遗忘旧轨道、极稳定 | 长程基线漂移感知变弱 |
| `resScale` | 0.25 | 0.05 ~ 0.5 | 捕捉更强非线性状态跃迁 | 易在未见序列上外推发散 | 接近线性卡尔曼，稳健性极高 | 退化为近似线性模型 |
| `logRMin` | -4.0 | -5.0 ~ -2.0 | 抑制观测噪声放大马氏 PE | 轻微真实异常可能被平滑掉 | 对微小结构变动极其敏感 | 正常噪声引发 PE 尖峰误报 |

### 11. 遥测字段与模块级 Kill Criterion
- **遥测字段**：`kalman_pe.mahal_p50_p95`（马氏 PE 中位数与 95 分位，监控分布漂移）、`kalman_pe.cov_trace_mean`（协方差迹均值，监控不确定性坍缩或爆炸）、`kalman_pe.reval_probe_hit_rate`（建议核查最终命中真实冲突/失败的比例）、`kalman_pe.state_norm_max`（隐状态范数上限监控稳定性）。
- **Kill Criterion**：在盲测池 `S1/S3/M-006` 上，若异常检出 AUC 相比 272 参数线性预测器提升 `< 0.03`，或正常分支切换误报率反高于基线，则砍除并退回 272 参数线性预测器。

---

## 模型七：子模边际增益槽位编译器

### 1. 基本信息
- **名称与标识**：子模边际增益槽位编译器 / `SubmodularSlotAllocator` / `cp-tiny-submod-slot`
- **挂接插槽**：`S4_workspace_slot`
- **成本级别**：`costClass: "ZERO_LLM"`
- **参数预算块**：
  ```json
  "tinyModel": {
    "paramCount": 13474,
    "maxParamCount": 25000,
    "inferenceBudgetMs": 1.2,
    "trainingCostClass": "OFFLINE_CPU_MINUTES"
  }
  ```
- **创新标签**：`[工程已知组合]`
- **建议接入版本**：`0.2`
- **插件类别**：替换人工常数（替换 S4 固定 Top-K 贪心装填与人工类目配额常数，在默认 `B = 4096` token 预算下做参数化子模边际增益背包选择）

### 2. 认知原型与启发映射边界
- **认知理论对应**：前额叶工作记忆的有限容量分配与侧抑制（Lateral Inhibition）竞争机制。高度冗余的相似记忆互相抑制，使有限的工作记忆槽位自动保持多视角信息覆盖。
- **严格数学对应**：参数化单调子模函数（Facility-Location 覆盖增益 + 类别凹饱和函数 `w_c * (1 - exp(-rho_c * count_c))`）在背包约束 `sum(tokens_i) <= B` 下的经典 `(1 - 1/e)` 近似贪心算法（按 `marginalGain / pow(tokens, alpha)` 排序）。
- **工程隐喻边界**：真实工作记忆采用动态槽位绑定与注意力刷新；此处是在离散候选集（通常 `N <= 64`）上用低秩核 `L * L^T` 近似语义/结构相似度并执行确定性贪心装填。

### 3. 独立解决的失效模式与可证伪假设
- **失效模式**：现有 S4 按重排分数 Top-K 装填，极易出现「5 条高度重复的报错日志或同源补丁占掉 3200 tokens，把唯一一条 120 tokens 的关键架构约束挤出 4096 窗口」（在 S6 高频诱饵与 S7 百轮双轨考古中频繁发生）。
- **可证伪假设**：相比「固定 Top-K + 人工每类最多 3 条硬截断」的启发式基线，本模型在 `B = 4096` 预算下，在 S6/S7/S4 剧本上的工作记忆关键证据覆盖率提升 >= 12%，冗余 token 占比下降 >= 25%。

### 4. 模型输入特征与参数定义
- **输入特征（无裸 eventId）**：
  - 候选受控结构二元组哈希桶（256 桶，规则同模型五的白名单前缀校验，仅覆盖记忆类型、依赖边型、文件模块哈希类、错误码族、分支深度等结构标签）-> 经 `H_slot` 池化为 48 维结构描述子 `d_i`。
  - 每候选标量：重排后得分 `finalScore_i`（`[0, 1]`）、`tokenCost_i`、`canonicalKindIdx`（`0..9`）、是否可信锚点 `isAnchor_i`、血缘根簇桶号（由结构拓扑计算，非裸 ID）。
- **参数张量与精确计数**：
  - `H_slot`（256 受控结构二元组桶 × 48 维）：形状 `[256, 48]` -> 12,288
  - `L_kernel`（48 -> 24 低秩相似度核因子）：形状 `[48, 24]` -> 1,152
  - `catConcave`（10 记忆类别 × 3：`baseWeight`, `saturationRho`, `minQuotaBonus`）：形状 `[10, 3]` -> 30
  - `scalars`（`alphaCost`, `redundancyTemp`, `anchorBoost`, `lineageDivWeight`）：形状 `[4]` -> 4
  - **参数总数**：`12288 + 1152 + 30 + 4 = 13,474`

### 5. 在线纯函数前向推理伪代码（JavaScript）
```javascript
export function compileSubmodularSlots_S4(candidates, budgetTokens, params) {
  const N = candidates.length; // 典型 N <= 64
  const R = 24;
  // 1. 预计算归一化低秩核嵌入 z_i = normalize(L^T * d_i)
  const Z = new Array(N);
  for (let i = 0; i < N; i++) {
    const d48 = poolStruct48(candidates[i].structTags, params.H_slot);
    const z = new Float64Array(R);
    let normSq = 0;
    for (let r = 0; r < R; r++) {
      let s = 0;
      for (let k = 0; k < 48; k++) s += params.L_kernel[k * R + r] * d48[k];
      z[r] = s; normSq += s * s;
    }
    const inv = 1 / Math.sqrt(normSq + 1e-8);
    for (let r = 0; r < R; r++) z[r] *= inv;
    Z[i] = z;
  }

  const [alphaCost, redTemp, anchorBoost, linDivW] = params.scalars;
  const effAlpha = Math.max(0.2, Math.min(1.0, alphaCost));
  const selected = [];
  const used = new Uint8Array(N);
  const maxSimToSelected = new Float64Array(N); // Facility-Location 覆盖状态
  const catCount = new Int32Array(10);
  let remBudget = budgetTokens;

  // 红线与强制保留项先锁定（不违反既有铁律）
  for (let i = 0; i < N; i++) {
    if (candidates[i].isRedline && candidates[i].tokenCost <= remBudget) {
      used[i] = 1; selected.push(candidates[i].slotHandle);
      remBudget -= candidates[i].tokenCost;
      catCount[candidates[i].canonicalKindIdx % 10]++;
      for (let j = 0; j < N; j++) {
        let dot = 0;
        for (let r = 0; r < R; r++) dot += Z[i][r] * Z[j][r];
        if (dot > maxSimToSelected[j]) maxSimToSelected[j] = dot;
      }
    }
  }

  // 2. 确定性子模贪心装填
  while (remBudget > 0) {
    let bestIdx = -1, bestRatio = 0;
    for (let i = 0; i < N; i++) {
      if (used[i] || candidates[i].tokenCost > remBudget) continue;
      const c = candidates[i].canonicalKindIdx % 10;
      const wC = Math.max(0.1, params.catConcave[c * 3]);
      const rhoC = Math.max(0.1, params.catConcave[c * 3 + 1]);
      const bonusC = catCount[c] === 0 ? Math.max(0, params.catConcave[c * 3 + 2]) : 0;

      // 类别凹边际增益 + 冗余抑制（侧抑制）
      const catMarginal = wC * (Math.exp(-rhoC * catCount[c]) - Math.exp(-rhoC * (catCount[c] + 1)));
      const novelty = Math.max(0, 1 - Math.max(0, maxSimToSelected[i]) * Math.max(0.5, redTemp));
      const anchorTerm = candidates[i].isGroundedAnchor ? Math.max(0, anchorBoost) : 0;
      const gain = (candidates[i].finalScore + anchorTerm) * (0.3 + 0.7 * novelty) + catMarginal + bonusC + linDivW * candidates[i].lineageNovelty;

      const ratio = gain / Math.pow(Math.max(16, candidates[i].tokenCost), effAlpha);
      // 严格确定性平局打破：按输入池顺序先来优先
      if (ratio > bestRatio + 1e-12) { bestRatio = ratio; bestIdx = i; }
    }
    if (bestIdx < 0) break;
    used[bestIdx] = 1;
    selected.push(candidates[bestIdx].slotHandle);
    remBudget -= candidates[bestIdx].tokenCost;
    catCount[candidates[bestIdx].canonicalKindIdx % 10]++;
    for (let j = 0; j < N; j++) {
      if (used[j]) continue;
      let dot = 0;
      for (let r = 0; r < R; r++) dot += Z[bestIdx][r] * Z[j][r];
      if (dot > maxSimToSelected[j]) maxSimToSelected[j] = dot;
    }
  }
  return selected;
}
```
- **复杂度与耗时**：设 `N = 64`，选出 `K <= 20` 条，总浮点运算约 `64*48*24 + 20*64*24 ≈ 104,000` 次，纯 JS 耗时约 `0.45ms`（远低于 `1.2ms` 预算）。

### 6. 离线参数学习与 `propose_param_snapshot` 提案契约
- **训练数据与客观标签**：在 `[10000, 19999]` 训练 seed 池中，用全知离线轨迹标记出每个查询回合的「最小完备证据集 `E*`」（包含使 `test_runner` 通过或满足 `USER_VERIFIED` 约束所需的最少关键记忆集合）。使用结构化大间隔损失（Max-Margin Submodular Learning），使 `F(E*) >= F(S_greedy) + margin * HammingLoss(E*, S_greedy)`。
- **防过拟合与正则化**：`L_kernel` 施加列正交正则 `||L^T L - I||_F^2`；`H_slot` 施加 L2 正则 `1e-3`；限制最大预算利用率不超 `B`。
- **提案契约**：离线快照经 `propose_param_snapshot` 入 Journal，在线只读输出 `propose_workspace_selection` 提案交由 Arbiter 组装。

### 7. 私有状态、参数命名空间与硬卸载
- **命名空间**：`mod_submod_slot` 纯无状态，仅记录 `activeSnapshotHash` 与受控词表哈希。
- **硬卸载**：过滤 Journal 中 `derivedBy === "cp-tiny-submod-slot"` 的选槽提案与快照后重放，退回默认 Top-K 编译器，派生状态哈希 100% 一致。

### 8. 正交性与组合规则
- 消费 S3 最终截断后的 `finalScore`，不反向修改任何检索分数。
- 红线项与当前分支硬约束由主干强制优先锁定，本模型只在剩余预算 `remBudget` 内优化选槽；若模型二提出 `reserveRatio`，总预算按 `floor(B * (1 - reserveRatio))` 传入。

### 9. 成对 A/B 评测方案
- **对照组**：主对照 `Baseline-Heuristic`（Top-K 分数排序 + 硬编码「每记忆类别最多 3 条、单条上限 800 tokens」）；辅助对照为纯 Top-K 装填。
- **剧本与泛化**：`S4`（混合流）、`S6`（高频诱饵）、`S7`（双轨考古）+ 微剧本 `M-007`（10 条长篇重复报错日志 + 2 条短小关键规范在 `B = 2048` 紧预算下的抢槽测试）。跨 `[50000, 59999]` 评估；背诵检测打乱全部 `eventId` 与表面文本，选槽序列 100% 一致。
- **成对指标**：正向核心指标为完备证据集覆盖率（Evidence Coverage@B）、有效信息密度（单位 kToken 命中锚点数）；反向约束指标为紧预算下长篇核心文档（如完整规格段）被过度惩罚漏选的比例（须 `<= 2%`）。

### 10. 针对性调参面板
| 超参名 | 默认值 | 合理搜索范围 | 调大收益 | 调大副作用 | 调小收益 | 调小副作用 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `alphaCost` | 0.65 | 0.2 ~ 1.0 | 偏向高性价比短条目，塞入更多视角 | 过度惩罚长篇完整规格/代码段 | 容忍必要长条目入槽 | 单条冗长日志吃光半个窗口 |
| `redundancyTemp` | 1.0 | 0.4 ~ 1.8 | 强力去重，多样性极高 | 误把互补的同类细节当重复抑制 | 保留多个相关佐证 | 重复报错扎堆挤占预算 |
| `orthoRegL` | 0.01 | 0.001 ~ 0.1 | 核空间各维度正交、相似度稳健 | 限制了相似度的自由度 | 拟合精细结构相关性 | 相似度核坍缩至低维 |
| `anchorBoost` | 0.2 | 0.05 ~ 0.4 | 强锚点条目稳定进入工作记忆 | 挤占探索性线索空间 | 留出更多空间给待验证候选 | 关键验证结论被偶发挤出 |

### 11. 遥测字段与模块级 Kill Criterion
- **遥测字段**：`submod.avg_pairwise_sim`（入槽集合平均两两核相似度，监控去重效果）、`submod.budget_utilization`（`usedTokens / B` 分布）、`submod.category_entropy`（入槽类别分布熵）、`submod.long_doc_drop_rate`（高分长文档因 `alphaCost` 落选比例）。
- **Kill Criterion**：在盲测池 `S6/S7/M-007` 上，若完备证据覆盖率相比「Top-K + 每类上限 3 条」启发式提升 `< 4%`，或长篇核心文档误丢率 `> 3%`，则砍除并退回启发式装填。

---

## 模型八：睡眠期原型重放与图谱蒸馏核

### 1. 基本信息
- **名称与标识**：睡眠期原型重放与图谱蒸馏核 / `SleepPrototypeSOMDistiller` / `cp-tiny-sleep-som`
- **挂接插槽**：`S6_sleep_batch`、`S3_recall_rerank`
- **成本级别**：`costClass: "ZERO_LLM"`
- **参数预算块**：
  ```json
  "tinyModel": {
    "paramCount": 17801,
    "maxParamCount": 30000,
    "inferenceBudgetMs": 1.1,
    "trainingCostClass": "OFFLINE_CPU_MINUTES"
  }
  ```
- **创新标签**：`[高投机探索]`
- **建议接入版本**：`0.3`
- **插件类别**：新增旁路（高一代超越平坦 ART 原型聚类与 256×256 稀疏 Hebbian 矩阵；在睡眠期构建 2D 拓扑自组织原型网格 + 低秩定向转移与反赫布去相关核，用于 S3 残缺线索下的跨步 `propose_candidate_injection` 补召）

### 2. 认知原型与启发映射边界
- **认知理论对应**：互补学习系统（Complementary Learning Systems, McClelland et al.）与慢波睡眠期海马尖波涟漪重放（Sharp-Wave Ripple Replay）+ 皮层拓扑图自组织（Kohonen SOM）+ 反赫布侧抑制（Anti-Hebbian Decorrelation）。睡眠期将零散情景压缩到拓扑连续的原型流形上，并抑制高频无信息量的背景噪声。
- **严格数学对应**：10×10 网格的 32 维 SOM 原型码本（离线批处理 Kohonen 更新）+ 低秩定向共现/反赫布转移矩阵 `T = U_trans * V_trans^T`（可同时包含正转移联想与负反赫布去相关权重）。
- **工程隐喻边界**：真实睡眠巩固会重构突触权重并生成抽象语义图式；本模型在 S3 在线期严格只读，仅通过当前线索映射到最佳匹配神经元（BMU）及其 1 跳转移高激活原型，向 Arbiter 提交候选补召提案 `propose_candidate_injection`（仍须通过 `scope/branch_id/perspective_id` 白名单检验）。

### 3. 独立解决的失效模式与可证伪假设
- **失效模式**：在 S5（残缺线索）和 S7（跨百轮考古）中，用户给出的提示词缺少直接关键词，主干初筛池漏掉了真正的因果上游记忆；而简单 Hebbian 共现矩阵会被 S6（高频诱饵）污染，把频繁出现但无因果价值的噪声一起补召进来。平坦 ART 聚类则丢失了原型间的邻域拓扑与定向因果顺序。
- **可证伪假设**：相比「平坦 ART 质心补召 + 稀疏 Hebbian 共现」基线，本模型在 S5 残缺线索与 S7 考古上的补召命中率（Injection Hit@5）提升 >= 12%，同时 S6 高频诱饵误补召率下降 >= 30%。

### 4. 模型输入特征与参数定义
- **输入特征（严禁裸 eventId）**：
  - 256 桶受控结构标签（记忆类型、工具错误族、模块拓扑层级、依赖边模式、验证锚点型、分支特征）经 `E_som` 池化为 32 维结构查询/记忆签名 `q`。
  - 8 维补召门控特征：BMU 距离、转移激活强度、原型历史锚点纯度、反赫布诱饵度、原型内成员新鲜度、当前候选池空缺度、线索残缺度估计、截距。
- **参数张量与精确计数**：
  - `W_som`（100 个 2D 网格原型质心 × 32 维）：形状 `[100, 32]` -> 3,200
  - `logSigma`（100 个原型各向异性对数半径）：形状 `[100, 32]` -> 3,200
  - `U_trans`（定向转移 + 反赫布左低秩因子）：形状 `[100, 16]` -> 1,600
  - `V_trans`（定向转移 + 反赫布右低秩因子）：形状 `[100, 16]` -> 1,600
  - `E_som`（256 受控结构桶 × 32 维）：形状 `[256, 32]` -> 8,192
  - `injectHead`（8 特征 + 1 偏置 -> 补召置信分）：形状 `[9]` -> 9
  - **参数总数**：`3200 + 3200 + 1600 + 1600 + 8192 + 9 = 17,801`

### 5. 在线纯函数前向推理伪代码（JavaScript）
```javascript
export function proposeSleepSOMInjection_S3(queryTags, protoIndex, poolIdsSet, metaStats, params) {
  const N_PROTO = 100, D = 32, R = 16;
  const q = poolStruct32(queryTags, params.E_som); // 仅消费白名单受控结构标签

  // 1. 计算查询向量到 100 个 SOM 原型的马氏距离，找 Top-3 激活原型
  const act = new Float64Array(N_PROTO);
  let bestP = 0, bestDist = Infinity;
  for (let p = 0; p < N_PROTO; p++) {
    let dist = 0;
    const off = p * D;
    for (let d = 0; d < D; d++) {
      const diff = q[d] - params.W_som[off + d];
      dist += (diff * diff) * Math.exp(-params.logSigma[off + d]);
    }
    act[p] = Math.exp(-0.5 * dist / D);
    if (dist < bestDist) { bestDist = dist; bestP = p; }
  }

  // 2. 低秩定向转移 + 反赫布去相关传播：nextAct = V_trans * (U_trans^T * act)
  const mid = new Float64Array(R);
  for (let r = 0; r < R; r++) {
    let s = 0;
    for (let p = 0; p < N_PROTO; p++) s += params.U_trans[p * R + r] * act[p];
    mid[r] = s;
  }
  const targetScore = new Float64Array(N_PROTO);
  for (let p = 0; p < N_PROTO; p++) {
    let s = 0;
    for (let r = 0; r < R; r++) s += params.V_trans[p * R + r] * mid[r];
    // 叠加 2D 网格邻域平滑（4 邻域固定拓扑，零额外参数）
    const row = (p / 10) | 0, col = p % 10;
    let nbr = act[p];
    if (row > 0) nbr += 0.25 * act[p - 10];
    if (row < 9) nbr += 0.25 * act[p + 10];
    if (col > 0) nbr += 0.25 * act[p - 1];
    if (col < 9) nbr += 0.25 * act[p + 1];
    targetScore[p] = s + 0.2 * nbr;
  }

  // 3. 选出 Top-2 目标原型，从只读倒排索引提取未入池候选，输出补召提案
  const proposals = [];
  const topProtos = pickTop2Deterministic(targetScore);
  for (let idx = 0; idx < topProtos.length; idx++) {
    const p = topProtos[idx];
    const members = protoIndex[p] || []; // 由 S6 睡眠批处理构建的只读原型成员索引
    for (let m = 0; m < members.length && proposals.length < 4; m++) {
      const cand = members[m];
      if (poolIdsSet.has(cand.handle)) continue;
      const gFeats = [
        Math.exp(-bestDist / D), targetScore[p], cand.anchorPurity,
        cand.decoyScore, cand.freshness, metaStats.poolSparsity,
        metaStats.cueIncompleteness, 1.0
      ];
      let logit = params.injectHead[8];
      for (let k = 0; k < 8; k++) logit += params.injectHead[k] * gFeats[k];
      const conf = 1 / (1 + Math.exp(-logit));
      if (conf >= 0.55) {
        proposals.push({
          type: "propose_candidate_injection",
          candidateHandle: cand.handle,
          injectionScore: Math.min(0.25, 0.25 * conf), // 同样受控，且交由 Arbiter 做白名单与域隔离校验
          sourceProto: p
        });
      }
    }
  }
  return proposals;
}
```
- **复杂度与耗时**：100×32 距离计算（3,200 乘加）+ 2 次 100×16 矩阵乘（3,200 乘加），总计约 6,500 次乘加，纯 JS 单次 `< 0.25ms`（远低于 `1.1ms` 预算）。

### 6. 离线参数学习与 `propose_param_snapshot` 提案契约
- **训练数据与客观标签**：在 `[10000, 19999]` 训练 seed 池的历史轨迹上，按固定确定性批处理顺序执行 SOM 原型学习（高斯邻域半径按固定退火表收缩）。定向转移因子 `(U_trans, V_trans)` 用客观因果共现矩阵拟合：仅当原型 `p1` 出现后，原型 `p2` 内的记忆在后续 `test_runner` 通过步骤中被显式 `derived_from` 引用时记正边；若 `p2` 仅高频共现但从未进入有效依赖链（如 S6 诱饵），施加反赫布负惩罚项，迫使 `U_trans * V_trans^T` 对诱饵产生负抑制。
- **防过拟合与正则化**：`logSigma` 截断在 `[-2.0, 3.0]`；`U_trans/V_trans` 施加 L2 正则 `0.02`；S6 睡眠批处理只使用已接受参数快照将新记忆映射挂载到只读 `protoIndex`，绝不在 S6 在线改写 `W_som`。
- **提案契约**：离线快照经 `propose_param_snapshot` 写入 Journal；S6 睡眠批处理输出 `propose_som_index_refresh` 派生索引提案。

### 7. 私有状态、参数命名空间与硬卸载
- **命名空间**：`mod_sleep_som` 存储按 `(branch_id, perspective_id)` 硬隔离的只读原型成员倒排表 `protoIndex[100]` 与 `activeSnapshotHash`（成员列表仅存逻辑句柄与统计标量，绝不跨分支混合成员）。
- **硬卸载**：过滤 Journal 中 `derivedBy === "cp-tiny-sleep-som"` 的索引刷新提案、补召提案与参数快照后重放，派生状态哈希 100% 还原。

### 8. 正交性与组合规则
- `propose_candidate_injection` 提案进入 Arbiter 后，**必须**先通过主干的 `scope / branch_id / perspective_id` 白名单校验与 `SUPERSEDES` 失效过滤，单次查询最多注入 4 条补召候选，且注入候选不再参与本模型的二次递归补召。
- 补召候选入池后，可由模型一/三/五统一进行 S3 重排（总 delta 仍受 `[-0.25, +0.25]` 截断）。

### 9. 成对 A/B 评测方案
- **对照组**：主对照 `Baseline-Heuristic`（平坦 ART 质心聚类 + 256×256 稀疏 Hebbian 共现矩阵补召）；辅助对照为全关（无补召）。
- **剧本与泛化**：`S5`（残缺线索）、`S6`（高频诱饵）、`S7`（百轮双轨考古）+ 微剧本 `M-008`（两跳因果链：线索只提现象 A，真正解法在两跳外的配置 C，同时伴随高频无关日志 D）。跨 `[50000, 59999]` 验证；背诵检测打乱所有 `eventId` 与表面文本词元，验证 `topProtos` 与 `targetScore` 误差为 `0.0`。
- **成对指标**：正向核心指标为 S5/`M-008` 残缺线索补召命中率（Injection Hit@5）；反向约束指标为 S6 高频诱饵误补召率（须低于 Hebbian 基线 >= 30%）与补召导致 S4 有效证据被挤出的比例（须 `<= 1%`）。

### 10. 针对性调参面板
| 超参名 | 默认值 | 合理搜索范围 | 调大收益 | 调大副作用 | 调小收益 | 调小副作用 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `somGridSize` | 10×10 | 6×6 ~ 12×12 | 原型划分更细，跨领域隔离更好 | 出现大量空死神经元，参数变大 | 原型统计密实、泛化强 | 异质记忆挤入同一原型导致误补召 |
| `antiHebbianWeight` | 0.35 | 0.1 ~ 0.8 | 强力压制 S6 高频诱饵 | 误伤偶发但高频的合法公共工具类记忆 | 补召召回率更高 | 诱饵噪声穿透补召门槛 |
| `injectConfThresh` | 0.55 | 0.4 ~ 0.8 | 补召极精准、不污染候选池 | 残缺线索下过于保守，漏补关键项 | 激进补召，提升残缺线索覆盖 | 低质量候选挤入 S3/S4 增加噪声 |
| `transRank (R)` | 16 | 8 ~ 24 | 捕捉更复杂的多步因果转移通路 | 转移矩阵过拟合训练剧本模式 | 泛化稳健、计算更快 | 复杂双轨因果链混淆 |

### 11. 遥测字段与模块级 Kill Criterion
- **遥测字段**：`sleep_som.dead_neuron_ratio`（成员数为 0 的原型占比，监控 SOM 坍缩）、`sleep_som.injection_accept_rate`（通过 Arbiter 白名单并最终进入 S4 槽位的补召比例）、`sleep_som.decoy_injection_rate`（补召中落入已知诱饵/被取代项的比例）、`sleep_som.bmu_dist_p95`（线上查询到 BMU 的分布漂移监控）。
- **Kill Criterion**：在盲测池 `S5/S6/M-008` 上，若补召命中率相比 ART+Hebbian 基线提升 `< 5%`，或 S6 诱饵误补召率未下降 `>= 15%`，或死神经元占比 `> 40%`，则退回轻量 ART 原型补召。

---

## 汇总一：正交性冲突矩阵与统一执行顺序

### 1. 共享字段冲突与合并算子
| 共享目标 / 冲突面 | 涉及模型 | 合并算子与优先级规则 |
| :--- | :--- | :--- |
| S3 `rerank_score_delta` | 模型一（PhaseHMM）、模型三（HierBeta）、模型五（BilinearCtx） | Arbiter 按只读加权求和 `sum_m(w_m * delta_m)` 后统一截断至 `[-0.25, +0.25]`；对 `USER_VERIFIED` 与红线条目强制 `max(0, totalDelta)`；不得修改 `baseScore` 原件。 |
| S3 `propose_candidate_injection` 与重排顺序 | 模型八（SleepSOM） vs 模型一/三/五 | 阶段隔离：先执行模型八补召并通过 `scope/branch_id/perspective_id` 白名单与 `SUPERSEDES` 过滤（单次最多 +4 条），随后再由模型一/三/五统一对合并后的候选池打 delta。 |
| S4 工作记忆预算 `B` 与选槽 | 模型二（DDMStopper） vs 模型七（SubmodSlot） | 单向参数传递：先由模型七在当前预算下完成试装填或按上一轮特征由模型二先定 `reserveRatio`（受 `[0.05, 0.40]` 截断），模型七仅在 `floor(B * (1 - reserveRatio))` 内选槽；红线项由主干最先锁定，两模型均无权剔除。 |
| S2 派生显著性/轨迹更新 | 模型一（PhaseHMM）、模型四（BiExpTrace）、模型六（KalmanPE） | 各自写入严格隔离的私有命名空间 `mod_<name>`，零共享写字段；S2 仅向账本派生视图暴露只读标量（`phaseEntropy`、`traceScore`、`peSalience`），互不 import。 |

### 2. 切断「训练标签循环自我强化」的四条铁律
若模型 A 的在线输出间接变成模型 B 的离线训练标签（例如模型五重排把某记忆顶进工作记忆 -> 引发任务行为 -> 被模型三或模型八当成正样本学习），会引发灾难性正反馈回声室。必须执行以下硬隔离规则：
1. **单源强锚点标签铁律**：所有 8 个模型的离线训练标签，只能源自不可变账本中的「外生客观锚点」（`USER_VERIFIED`、`tool_exit_code`、`test_runner` 结构化结论、`SUPERSEDES` 显式演进边、反事实 Leave-One-Out 消融结果），严禁使用任何其他小模型的派生分数（`salience`、`traceScore`、`postMean`、`belief`）作为监督目标 `y`。
2. **基线冻结采样（Clean-Room Training Rollout）**：在 `[10000, 19999]` 训练 seed 池采集离线训练数据时，各模型默认在「其余所有小模型关闭（纯启发式主干）」的干净轨迹上独立训练第一代快照；若做联合微调，必须采用时间错峰/分折样本（折 1 轨迹训上游 S1/S2 模型，折 2 轨迹训下游 S3/S4 模型），严禁同折自喂。
3. **跨层只读特征白名单**：下游模型（如模型二读取 `phaseEntropy`、模型四读取 `peSalience`）离线训练时，必须对其上游派生特征施加 20% 概率的「中性常数替代（Feature Dropout -> 0.5）」，确保上游关闭或回滚时下游不崩塌。
4. **快照版本图无环校验**：`propose_param_snapshot` 必须声明 `trainedAgainstSnapshotDeps: []`，Arbiter 在接受提案前静态检测依赖图是否严格为有向无环图（DAG），发现环依赖直接拒绝入账。

### 3. ProposalArbiter 固定阶段执行顺序表
| 阶段序号 | 挂接插槽 | 确定性执行顺序（同阶段按包名字典序并行只读推理，合并按固定序） | Arbiter 强制校验 |
| :--- | :--- | :--- | :--- |
| 1 | `S1_pre_ingest` | 模型六 `cp-tiny-kalman-pe`（观测预测与马氏 PE 显著性标记） | 禁改原件字段、禁写 `trustTier` |
| 2 | `S2_post_ingest_derive` | 模型一 `cp-tiny-phase-hmm` -> 模型四 `cp-tiny-biexp-trace` -> 模型六 `cp-tiny-kalman-pe`（状态更新与软核查探针） | 严格按 `(branch_id, perspective_id)` 隔离；核查探针限速 <= 3/回合 |
| 3a | `S3_recall_rerank`（补召子阶段） | 模型八 `cp-tiny-sleep-som`（`propose_candidate_injection`） | 必须过白名单与 `SUPERSEDES` 过滤；上限 4 条 |
| 3b | `S3_recall_rerank`（重排子阶段） | 模型一 `cp-tiny-phase-hmm` + 模型三 `cp-tiny-hier-beta` + 模型五 `cp-tiny-bilinear-ctx` | 求和截断 `[-0.25, +0.25]`；`USER_VERIFIED`/红线禁负 delta |
| 4 | `S4_workspace_slot` | 主干锁定红线 -> 模型二 `cp-tiny-ddm-stopper`（收手/预留比例） -> 模型七 `cp-tiny-submod-slot`（子模背包选槽） | `reserveRatio` 截断 `[0.05, 0.40]`；总 token <= `B` |
| 5 | `S5_post_action_feedback` | 模型三 `cp-tiny-hier-beta`（仅发观测计数提案） + 模型二 `cp-tiny-ddm-stopper`（回合瞬态清理） | 严禁在线修改任何模型权重 |
| 6 | `S6_sleep_batch`（离线/睡眠） | 模型四 `cp-tiny-biexp-trace`（睡眠耦合迁移） -> 模型八 `cp-tiny-sleep-som`（刷新只读倒排索引） -> 离线训练脚本提交 `propose_param_snapshot` | 验证 `paramsSha256`、参数量上限与依赖 DAG 无环 |

---

## 汇总二：最小参数预算与性能总账

### 1. 参数量与体积总账
| 模型包名 | 参数量 (`paramCount`) | 是否 `<= 5,000` | 人类可读 JSON 估算体积（6 位有效数字） | 单次在线前向预计耗时（普通 8 核轻薄本单线程 JS） |
| :--- | :---: | :---: | :---: | :---: |
| `cp-tiny-biexp-trace` | 125 | 是 | ~2.5 KB | 0.015 ms |
| `cp-tiny-ddm-stopper` | 146 | 是 | ~2.8 KB | 0.020 ms |
| `cp-tiny-phase-hmm` | 202 | 是 | ~3.8 KB | 0.060 ms（S2+S3） |
| `cp-tiny-hier-beta` | 360 | 是 | ~9.5 KB（含只读统计表） | 0.020 ms |
| `cp-tiny-bilinear-ctx` | 3,893 | 是 | ~48 KB | 0.320 ms（64 候选） |
| `cp-tiny-kalman-pe` | 10,644 | 否（`<= 100k`） | ~130 KB | 0.180 ms |
| `cp-tiny-submod-slot` | 13,474 | 否（`<= 100k`） | ~165 KB | 0.450 ms（64 候选） |
| `cp-tiny-sleep-som` | 17,801 | 否（`<= 100k`） | ~220 KB | 0.250 ms |
| **8 模型全开合计** | **46,645** | **5 个 `<= 5,000`** | **~581.6 KB** | **单轮叠加 ~1.315 ms** |

### 2. 性能与内存上限论证
- **单轮在线叠加耗时**：在普通 8 核 CPU 轻薄本（Node.js 20+ V8 JIT 预热后），8 个模型全开走完 S1 -> S2 -> S3（64 候选）-> S4 -> S5 完整链路，纯 JS `Float64Array` 算术叠加总耗时约 **1.32 ms**（即便叠加最坏情况 GC 与特征组装开销，P99 仍 `< 3.0 ms`），远低于单插槽 `2 ms` 与整轮记忆引擎 `15~30 ms` 的在线预算，且零外部进程通信、零磁盘 I/O（参数快照启动时解析进内存常驻只读视图）。
- **内存占用**：46,645 个 `Float64` 仅占 `~373 KB` 原始堆内存，人类可读 JSON 总快照文件 `< 600 KB`，完全可随代码库或审计账本版本化归档。

---

## 汇总三：首批推荐与最小消融矩阵

### 1. 首批最先上线的 2 个模型
1. **模型 A：`cp-tiny-biexp-trace`（双指数记忆痕迹动力学核，125 参数）**
   - **理由**：参数量全场最小（125p），标签最客观（直接对齐 `SUPERSEDES` 生存状态与 `FAST_FORWARD` 跨时间复用事实），且替换的是引擎最痛的「固定遗忘半衰期」常数，与 7 参数静态基线的差异在 `S6/S7/M-004` 上最容易测得干干净净。
2. **模型 B：`cp-tiny-hier-beta`（分层共轭证据后验核，360 参数）**
   - **理由**：参数量仅 360p，标签完全绑定 `USER_VERIFIED` 与 `test_runner/tool_exit_code` 强锚点（零弱标签噪声），只挂 S3/S5，与挂在 S2/S6 的模型 A 在插槽与写字段上 100% 物理正交，天然无任何标签循环风险。

### 2. 最小消融矩阵（评测于未见过 seed 池 `[50000, 59999]` + 盲测池）
| 组别 | 配置说明 | 主对比基准 | 核心观测剧本 | 预期正向增量 | 反向守门指标 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **G0** | 纯启发式主干（7 参数静态遗忘 + 拉普拉斯静态胜率重排） | 基准线（辅助另设全关基线 G0-off） | S1, S2, S6, S7, S8, M-003, M-004 | 基线值 `1.0x` | 端到端 P99 延迟基线 |
| **G1** | 仅开启 A（`cp-tiny-biexp-trace` 替换 7 参数静态遗忘） | vs G0 | S6, S7, S8, M-004 | 跨周快进 Recall@10 `>= +10%`；S6 诱饵误保留率 `<= -20%` | 近期（<1h）热记忆误衰减 `<= 1%` |
| **G2** | 仅开启 B（`cp-tiny-hier-beta` 替换拉普拉斯启发式） | vs G0 | S1, S2, S6, M-003 | Brier Score `<= -0.03`；S6 诱饵 Top-3 误排 `<= -18%` | 冷启动桶 Recall@5 波动 `<= 1%` |
| **G3** | 双开 A + B（同时运行，验证正交叠加效应） | vs G1 & G2 & G0 | 全量 S1~S8 + M-003, M-004 | S6/S7 综合任务通过率 >= max(G1, G2) + 2%，且无相互抵消 | 叠加增量耗时 `<= 0.05ms`；两模型遥测漂移均在绿区 |

### 3. 参数快照回滚与卸载一致性测试方案
1. **双版本快照回滚测试（Snapshot Rollback Determinism）**：
   - 在同一固定评测 seed（如 `50042`）上，先以快照 `v1` 跑 50 步 -> 在第 50 步通过 `propose_param_snapshot` 切入快照 `v2` 跑至第 100 步，记录完整 Proposal Journal 与第 100 步状态树哈希 `H_full`。
   - **重放一致性校验**：清空所有内存与派生状态，从头只读重放该 Proposal Journal（不调用任何离线训练函数），验证第 50 步与第 100 步派生状态哈希严格等于 `H_50` 与 `H_full`。
   - **回滚一致性校验**：构造「回滚 Journal」（过滤掉第 50 步的 `v2` 快照与第 51~100 步所有由 `v2` 产生的派生提案，并补跑 `v1` 推理）与「全程只装 `v1` 跑 100 步」的对照组比较，要求两者第 100 步派生状态哈希 100% 比特一致。
2. **硬卸载归零测试（Hard Uninstall Equivalence）**：
   - 从 G3（双开 A+B）的完整 Journal 中，过滤全部 `derivedBy === "cp-tiny-biexp-trace"` 与其 `propose_param_snapshot` 记录后重放，断言最终派生状态哈希与「从零开始单独运行 G2」的哈希 100% 相等；同理过滤 B 后须与 G1 100% 相等，双过滤后须与 G0-off 100% 相等。
3. **跨 seed 背诵与扰动红线测试**：
   - 对评测剧本执行「ID 与表面字符串同构置换」（随机重映射所有 `eventId`、替换自由文本中的变量名/人名，保持结构标签与逻辑时间戳不变），断言 G1/G2/G3 的全部模型前向输出（`traceScore`、`postMean`、`delta`）与原始剧本的最大浮点绝对误差 `<= 1e-12`（即绝对零背诵）。