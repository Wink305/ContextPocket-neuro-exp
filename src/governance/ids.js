// ID naming migration for Chronicle-Matrix governance.
// Active naming (2026-12-29):
//   RFC-xx  architecture / contract proposals   (legacy P-01..P-13 -> RFC-01..RFC-13)
//   CON-xx  contract constraints and review findings (legacy C-01..C-18 -> CON-01..CON-18)
//   EXP-xx  cognitive / algorithm experiments (see experiments.js)
//   D-xx    hard decisions (kept as-is; the D: prefix denotes derivation fingerprint)
//   Qx      decision questions (kept as-is)
//
// Legacy P-xx / C-xx identifiers are deprecated. Active docs/code use the new
// names; references/ archives retain historical identifiers as raw records.

import { ContractValidationError } from '../errors.js';

export const LEGACY_ID_MAP = Object.freeze({
  'P-01': 'RFC-01',
  'P-02': 'RFC-02',
  'P-03': 'RFC-03',
  'P-04': 'RFC-04',
  'P-05': 'RFC-05',
  'P-06': 'RFC-06',
  'P-07': 'RFC-07',
  'P-08': 'RFC-08',
  'P-09': 'RFC-09',
  'P-10': 'RFC-10',
  'P-11': 'RFC-11',
  'P-12': 'RFC-12',
  'P-13': 'RFC-13',
  'C-01': 'CON-01',
  'C-02': 'CON-02',
  'C-03': 'CON-03',
  'C-04': 'CON-04',
  'C-05': 'CON-05',
  'C-06': 'CON-06',
  'C-07': 'CON-07',
  'C-08': 'CON-08',
  'C-09': 'CON-09',
  'C-10': 'CON-10',
  'C-11': 'CON-11',
  'C-12': 'CON-12',
  'C-13': 'CON-13',
  'C-14': 'CON-14',
  'C-15': 'CON-15',
  'C-16': 'CON-16',
  'C-17': 'CON-17',
  'C-18': 'CON-18'
});

export const ID_KINDS = Object.freeze({
  RFC: 'architecture_or_contract_proposal',
  CON: 'contract_constraint',
  EXP: 'cognitive_or_algorithm_experiment',
  'D': 'hard_decision',
  Q: 'decision_question'
});

const ID_RE = /^(RFC|CON|EXP|D|Q)-?(\d{2})$/;

export function isLegacyId(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_ID_MAP, id);
}

export function canonicalizeId(id) {
  if (typeof id !== 'string') throw new ContractValidationError('id must be a string');
  return isLegacyId(id) ? LEGACY_ID_MAP[id] : id;
}

export function parseId(id) {
  const canonical = canonicalizeId(id);
  const m = ID_RE.exec(canonical);
  if (!m) throw new ContractValidationError(`invalid governance id '${id}'`);
  const prefix = m[1] === 'D' && canonical.startsWith('D-') ? 'D' : m[1];
  return Object.freeze({
    input: id,
    canonical,
    prefix,
    number: Number(m[2]),
    kind: ID_KINDS[prefix] || 'unknown',
    legacy: isLegacyId(id)
  });
}

export function assertCanonicalId(id) {
  if (isLegacyId(id)) {
    throw new ContractValidationError(`legacy id '${id}' is deprecated; use '${LEGACY_ID_MAP[id]}'`);
  }
  return parseId(id).canonical;
}
