// Public exports for M0.1.1, M0.1.2 and M0.1.3. M0.1.4 modules (MemoryRuntime
// facade, retro-promoter, harness) are intentionally absent.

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
  LATENT_GAIN_THRESHOLD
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
  S4_PROTECTED_SLOTS,
  DEFAULT_POINTER_SUMMARY_MAX_CHARS
} from './workspace/compiler.js';

// docs/09 3.4 reserved empty hook constants: no scheduling queues for S1/S5/S6 in 0.1.
export const S1_PRE_INGEST_HOOK = Object.freeze({ slot: 'S1_pre_ingest', enabled: false, queue: null });
export const S5_POST_ACTION_FEEDBACK_HOOK = Object.freeze({ slot: 'S5_post_action_feedback', enabled: false, queue: null });
export const S6_SLEEP_BATCH_HOOK = Object.freeze({ slot: 'S6_sleep_batch', enabled: false, queue: null });
