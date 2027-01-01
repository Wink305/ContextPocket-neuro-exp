// Public exports for M0.1.1 through M0.1.4 (kernel MemoryRuntime, deterministic
// derived replay, retro promoter, minimal S2/S3/S4 arbiter, consumer adapters,
// schema-only transition IR / consolidation IR, content-addressed blob store).
// Harness and scenario generators live under harness/ and scenarios/ respectively.

export {
  ContractValidationError,
  LedgerIntegrityError,
  NonFiniteStateError,
  DependencyCycleError,
  BudgetViolationError
} from './errors.js';

export { createClock } from './clock.js';

export {
  assertFiniteNumbers,
  stableStringify,
  sha256Hex,
  deepCloneFrozen
} from './schema/canonical.js';

export {
  EVENT_SCHEMA,
  TRUST_TIERS,
  SIGNAL_SOURCES,
  COGNITIVE_MODES,
  EVENT_KINDS,
  ACTOR_ROLES,
  EVENT_VISIBILITIES,
  CONSENT_DOMAINS,
  EVENT_EXTENSION_FIELDS,
  normalizeEventDraft,
  assertMemoryEvent,
  computeEventId
} from './schema/event.js';

export { OP_TYPES, createMemoryEventOp, assertMemoryEventOp } from './schema/ops.js';
export { PROPOSAL_KINDS, assertProposalJournalRecord } from './schema/journal.js';

export { PrivacyGate, createPrivacyGate } from './security/privacy-gate.js';
export {
  canSupersede,
  canTriggerFailureEpisode,
  escapeXml,
  wrapContentByTrust
} from './security/trust-tier.js';

export { EventLog, createEventLog, recoverTruncatedTail } from './store/event-log.js';
export { ProposalJournal, createProposalJournal } from './store/proposal-journal.js';
export { SparseIndex, createSparseIndex } from './store/sparse-index.js';
export { tokenize, rankBm25 } from './store/bm25.js';
export {
  DerivedStore,
  createDerivedStore,
  rebuildDerived,
  LATENT_GAIN_THRESHOLD,
  DEFAULT_REINFORCE_DELTA,
  normalizeBackboneDerivedConfig,
  applyBackboneDerivedEvent,
  runS2ModulesForEvent,
  planReplayModules
} from './store/derived-store.js';

export { detectSupersede } from './graph/supersession.js';
export { propagateInvalidation } from './graph/dirty-bit.js';

// M0.1.3: goal tracking, effort router, hybrid recall funnel, metamemory, compiler.
export { GoalTracker, createGoalTracker, GOAL_SPARSE_KEY } from './router/goal-tracker.js';
export {
  EffortRouter,
  createEffortRouter,
  createBudgetProfile,
  DEFAULT_BUDGET_PROFILE,
  ROUTER_MODES
} from './router/effort-router.js';
export {
  recall,
  createRecall,
  makeScopePredicate,
  normalizeScope,
  extractSparseKeysFromText,
  arbitrateS3Proposals,
  RECALL_DEFAULT_LIMIT,
  DEFAULT_SPARSE_ONLY_FLOOR,
  DEFAULT_VECTOR_WEIGHT
} from './retrieve/recall.js';
export {
  DEFAULT_DECLARED_SLOTS,
  computeMetamemory,
  computeMetamemoryDetails,
  renderMetamemoryXml,
  renderConflictDisclosureXml
} from './workspace/metamemory.js';
export {
  compile,
  estimateTokens,
  arbitrateS4Proposals,
  computeS4BudgetCap,
  S4_CUSTOM_SLOT_BUDGET_RATIO,
  S4_PROTECTED_SLOTS,
  DEFAULT_POINTER_SUMMARY_MAX_CHARS
} from './workspace/compiler.js';

// docs/09 3.4 reserved empty hook constants: no scheduling queues for S1/S5/S6 in 0.1.
export const S1_PRE_INGEST_HOOK = Object.freeze({ slot: 'S1_pre_ingest', enabled: false, queue: null });
export const S5_POST_ACTION_FEEDBACK_HOOK = Object.freeze({ slot: 'S5_post_action_feedback', enabled: false, queue: null });
export const S6_SLEEP_BATCH_HOOK = Object.freeze({ slot: 'S6_sleep_batch', enabled: false, queue: null });

// M0.1.4: retro promoter, runtime facade, proposal arbiter, consumer adapters, IRs, blobs, CLI.
export {
  DEFAULT_RETRO_WINDOW_TURNS,
  DEFAULT_RETRO_WINDOW_MS,
  DEFAULT_RETRO_PROMOTED_ACTIVATION,
  DEFAULT_RETRO_MIN_ASSOCIATION_SCORE,
  DEFAULT_RETRO_MAX_PROMOTIONS,
  RETRO_WINDOW_MODES,
  RETRO_KEY_WEIGHTS,
  normalizeRetroConfig,
  isRetroTriggerEvent,
  scoreRetroAssociation,
  findRetroCandidates,
  applyRetroPromotion,
  createRetroPromoter
} from './retrieve/retro-promoter.js';

export {
  MemoryRuntime,
  createRuntime,
  resolveRuntimeTrustTier,
  DEFAULT_FALLBACK_START_ISO
} from './runtime.js';

export {
  SLOT_IDS,
  SCHEDULED_SLOTS_01,
  EMPTY_HOOK_SLOTS_01,
  ALL_SLOTS_01,
  COST_CLASSES,
  ONLINE_MODULE_COST_CLASSES,
  buildIdempotencyKey,
  ProposalArbiter,
  createProposalArbiter
} from './proposal-arbiter.js';

export {
  CONSOLIDATION_IR_SCHEMA,
  CONSOLIDATION_KINDS,
  CONSOLIDATION_STATUSES,
  DEFAULT_RULE_CHECKPOINT_HASH,
  createConsolidationCandidate,
  normalizeConsolidationCandidate,
  assertConsolidationCandidate,
  checkConsolidationEvidenceReadiness,
  CONSOLIDATION_CANDIDATE_JSON_SCHEMA
} from './schema/ir.js';

export {
  TRANSITION_EVENT_SCHEMA,
  ROLLOUT_BRANCH_PREFIX,
  makeRolloutBranchId,
  isRolloutBranch,
  canAutoMergeBranchToMain,
  assertTransitionEvent,
  TRANSITION_EVENT_JSON_SCHEMA
} from './schema/transition-event.js';

export { BLOB_HASH_PREFIX, BlobStore, createBlobStore } from './store/blob-store.js';

export {
  MemoryConsumerAdapter,
  TextLlmAdapter,
  LLMTextAdapter,
  createTextLlmAdapter
} from './adapters/consumer-adapter.js';

export { CLI_USAGE, runCli } from './cli.js';

// M0.1.5-5: Chronicle-Matrix governance (L/D/K/E), RFC/CON/EXP naming and arm profiles.
export {
  RUN_MANIFEST_SCHEMA,
  GOVERNANCE_MODEL,
  LEDGER_VERSION,
  LEDGER_SCHEMA_IDS,
  KERNEL_CONTRACT_ID,
  KERNEL_CONTRACT_VERSION,
  EVAL_BENCH_VERSION,
  EVAL_SCORER_VERSION,
  EVAL_VERSION_ID,
  DEFAULT_KERNEL_REQUIREMENT,
  computeDerivationFingerprint,
  satisfiesKernelRange,
  evaluateCapabilityNegotiation,
  buildRunManifest,
  validateRunManifest,
  formatManifestShort
} from './governance/versioning.js';
export {
  LEGACY_ID_MAP,
  ID_KINDS,
  isLegacyId,
  canonicalizeId,
  parseId,
  assertCanonicalId
} from './governance/ids.js';
export {
  EXPERIMENT_REGISTRY_SCHEMA,
  EXPERIMENT_REGISTRY,
  getExperiment,
  listExperiments
} from './governance/experiments.js';
export {
  ARM_PROFILE_SCHEMA,
  PROFILES_DIR,
  validateArmProfile,
  loadArmProfiles,
  getArmProfile,
  profileToRuntimeOptions,
  profileToRuntimeFlags,
  profileToArmSpec
} from './governance/profiles.js';
export {
  SEED_POOL_SCHEMA,
  GATE01_SEED_POOL,
  ROUTER_DIAGNOSTIC_SEED_POOL,
  STRUCTURE_ABLATION_SEED_POOL,
  SEMANTIC_BRIDGE_SEED_POOL,
  DUAL_VIEW_SEED_POOL,
  SOURCE_IMMUNE_SEED_POOL,
  SPACING_COMPACTION_SEED_POOL,
  PROCEDURAL_HABIT_SEED_POOL,
  assertSeedPoolsDisjoint
} from './governance/seeds.js';

// M0.1.5-6 (slice 1): RFC-04/RFC-13 vector-provider/v1 contract and the
// deterministic offline reference provider (interface/replay verification only,
// semanticClaim=false; default vectorProvider stays null).
// M0.1.6-1: RFC-14 LSM four-layer read-only materialization, RFC-15 layered
// Merkle derivation, S6 minimal sleep loop / snapshot manager, SourceTag primitive.
export {
  SOURCE_TAG_SCHEMA,
  SOURCE_TAGS,
  SOURCE_TAG_RANK,
  isSourceTag,
  assertSourceTag,
  sourceTagRank,
  canDowngradeSourceTag,
  assertSourceTagDowngrade,
  downgradeSourceTag,
  capSourceTag,
  combineSourceTags,
  deriveSourceTag,
  ledgerEventSourceTag,
  assertNoSourceUpgrade
} from './experimental/source-tag.js';
export {
  LAYERED_MERKLE_SCHEMA,
  MODULE_REF_SCHEMA,
  LAYER_FINGERPRINT_SCHEMA,
  LAYER_CHAIN,
  parseModuleRef,
  formatModuleRef,
  classifyModuleVersionBump,
  affectedLayersForBump,
  computeLayerFingerprint,
  computeLayeredMerkleRoot,
  buildLayeredDerivation
} from './governance/layered-merkle.js';
export {
  L0_MEMTABLE_SCHEMA,
  L1_SCHEMA,
  L2_SCHEMA,
  L3_SCHEMA,
  DEFAULT_LSM_CONFIG,
  materializeL1,
  computeL1Hash,
  listL1Events,
  buildNremFolds,
  buildRemBridges,
  buildEligibilityAttributions,
  buildL2,
  computeL2Hash,
  buildL3,
  computeL3Hash,
  buildL0MemTable,
  clearL0MemTable
} from './store/lsm-layers.js';
export {
  SLEEP_SNAPSHOT_HEAD_SCHEMA,
  SLEEP_SNAPSHOT_SCHEMA,
  SLEEP_CYCLE_SCHEMA,
  SLEEP_BUDGETS_SCHEMA,
  DEFAULT_SLEEP_BUDGETS,
  normalizeSleepBudgets,
  scheduleSpacingPriority,
  runMinimalSleepCycle,
  LsmSnapshotManager,
  rebuildLsmSnapshot
} from './experimental/sleep-batch.js';

// M0.1.6-2: write-side encoding baseline (EXP-08 / EXP-13, opt-in offline).
export {
  WRITE_SIDE_CONFIG_SCHEMA,
  EVENT_BOUNDARY_SCHEMA,
  GATE_DECISION_SCHEMA,
  PATTERN_SEPARATOR_SCHEMA,
  SPACETIME_GRID_SCHEMA,
  HABITUATION_SCHEMA,
  WRITE_SIDE_PIPELINE_SCHEMA,
  DEFAULT_WRITE_SIDE_CONFIG,
  normalizeWriteSideConfig,
  extractWriteSideContext,
  EventBoundarySegmenter,
  segmentEventBlocks,
  PatternSeparator,
  injectPatternContext,
  SpacetimeGridEncoder,
  PredictionErrorGate,
  HabituationSensitizationFilter,
  computeWriteSidePipelineSummary,
  runWriteSidePipeline
} from './experimental/write-side.js';

// M0.1.6-3: structural bridge prototypes (EXP-09 / EXP-15, opt-in S3) and
// online write-side query projection (EXP-13 wiring, opt-in).
export {
  STRUCTURAL_BRIDGE_SCHEMA,
  CONTROLLED_STRUCTURAL_PREFIXES,
  extractControlledStructuralSlots,
  createPatternCompleter,
  createEncodingSpecificityMatcher
} from './experimental/structural-bridge.js';

export {
  ONLINE_WRITE_SIDE_SCHEMA,
  applyOnlineWriteSideToRecall
} from './experimental/online-write-side.js';

export {
  FOK_CALIBRATION_SCHEMA,
  FOK_CALIBRATION_REPORT_SCHEMA,
  FOK_ABSTENTION_POLICY,
  computeFokCalibration,
  resolveFokAbstentionThreshold,
  computeFokAbstention,
  evaluateFokCalibration
} from './workspace/fok.js';
export {
  LATERAL_INHIBITION_SCHEMA,
  LATERAL_INHIBITION_DEFAULTS,
  isConstraintProtected,
  computeLateralSimilarity,
  arbitrateLateralInhibition
} from './experimental/lateral-inhibition.js';

export {
  VECTOR_PROVIDER_SCHEMA,
  REFERENCE_PROVIDER_NAME,
  REFERENCE_PROVIDER_VERSION,
  REFERENCE_PROVIDER_KIND,
  DEFAULT_VECTOR_DIMS,
  MIN_VECTOR_DIMS,
  MAX_VECTOR_DIMS,
  describeVectorProvider,
  toDerivationProviderSpec,
  assertOfflineVectorProvider,
  tokenizeForVector,
  createHashedLexicalVectorProvider
} from './retrieve/vector-provider.js';
