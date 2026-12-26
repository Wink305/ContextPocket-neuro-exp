// Public exports for M0.1.1 and M0.1.2 only. Unimplemented M0.1.3/M0.1.4 modules
// (runtime facade, routers, recall funnel, workspace compiler) are intentionally absent.

export {
  ContractValidationError,
  LedgerIntegrityError,
  NonFiniteStateError,
  DependencyCycleError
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
