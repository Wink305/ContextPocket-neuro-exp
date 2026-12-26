import fs from 'node:fs';
import path from 'node:path';
import { ContractValidationError, LedgerIntegrityError } from '../errors.js';
import { deepCloneFrozen, stableStringify } from '../schema/canonical.js';
import {
  assertProposalJournalRecord,
  matchesDerivedPrefix,
  normalizeProposalDraft
} from '../schema/journal.js';

function parseJournalBuffer(buf) {
  if (buf.length === 0) return [];
  if (buf[buf.length - 1] !== 0x0a) {
    throw new LedgerIntegrityError('proposal journal last line is not LF-terminated');
  }
  const rawLines = buf.toString('utf8').split('\n');
  rawLines.pop();
  const records = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    if (rawLines[i].length === 0) {
      throw new LedgerIntegrityError(`empty line in proposal journal at line ${i + 1}`);
    }
    let record;
    try {
      record = JSON.parse(rawLines[i]);
    } catch (err) {
      throw new LedgerIntegrityError(`invalid JSON in proposal journal line ${i + 1}`, { cause: err });
    }
    try {
      assertProposalJournalRecord(record);
    } catch (err) {
      throw new LedgerIntegrityError(`invalid proposal record at line ${i + 1}: ${err.message}`, { cause: err });
    }
    if (record.journalSeq !== i + 1) {
      throw new LedgerIntegrityError(`proposal journalSeq discontinuity at line ${i + 1}`);
    }
    records.push(record);
  }
  return records;
}

/**
 * Read-only journal load. Missing file or 0-byte file returns [].
 */
export function readProposalJournalRecords(filePath) {
  if (filePath === undefined || filePath === null) return [];
  if (typeof filePath !== 'string' || filePath.length === 0) {
    throw new ContractValidationError('journalPath must be a non-empty string when provided');
  }
  if (!fs.existsSync(filePath)) return [];
  return parseJournalBuffer(fs.readFileSync(filePath));
}

export class ProposalJournal {
  constructor({ filePath }) {
    if (typeof filePath !== 'string' || filePath.trim().length === 0) {
      throw new ContractValidationError('createProposalJournal requires a non-empty filePath');
    }
    this.filePath = path.resolve(filePath);
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const existing = readProposalJournalRecords(this.filePath);
    this.lastJournalSeq = existing.length;
    this.fd = fs.openSync(this.filePath, 'a');
    this.closed = false;
  }

  append(input) {
    if (this.closed) throw new Error('ProposalJournal is closed');
    const draft = normalizeProposalDraft(input);
    const record = {
      journalSeq: this.lastJournalSeq + 1,
      derivedBy: draft.derivedBy,
      kind: draft.kind,
      payload: draft.payload,
      appliedAfterLedgerSeq: draft.appliedAfterLedgerSeq
    };
    assertProposalJournalRecord(record);
    const lineBuf = Buffer.from(`${stableStringify(record)}\n`, 'utf8');
    let offset = 0;
    while (offset < lineBuf.length) {
      offset += fs.writeSync(this.fd, lineBuf, offset, lineBuf.length - offset);
    }
    fs.fsyncSync(this.fd);
    this.lastJournalSeq = record.journalSeq;
    return deepCloneFrozen(record);
  }

  readAll() {
    return readProposalJournalRecords(this.filePath).map((r) => deepCloneFrozen(r));
  }

  readFiltered({ excludeDerivedBy = [] } = {}) {
    if (!Array.isArray(excludeDerivedBy)) {
      throw new ContractValidationError('excludeDerivedBy must be an array of prefix strings');
    }
    return this.readAll().filter((record) => !matchesDerivedPrefix(record.derivedBy, excludeDerivedBy));
  }

  close() {
    if (!this.closed) {
      fs.closeSync(this.fd);
      this.fd = null;
      this.closed = true;
    }
  }
}

export function createProposalJournal({ filePath }) {
  return new ProposalJournal({ filePath });
}
