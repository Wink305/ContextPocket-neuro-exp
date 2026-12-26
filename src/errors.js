// Custom error taxonomy shared by schema, storage, graph and replay modules.

export class ContractValidationError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'ContractValidationError';
    this.code = 'CONTRACT_VALIDATION_ERROR';
  }
}

export class LedgerIntegrityError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'LedgerIntegrityError';
    this.code = 'LEDGER_INTEGRITY_ERROR';
  }
}

export class NonFiniteStateError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'NonFiniteStateError';
    this.code = 'NON_FINITE_STATE_ERROR';
  }
}

export class DependencyCycleError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'DependencyCycleError';
    this.code = 'DEPENDENCY_CYCLE_ERROR';
  }
}

export class BudgetViolationError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'BudgetViolationError';
    this.code = 'BUDGET_VIOLATION_ERROR';
  }
}
