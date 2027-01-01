import fs from 'node:fs';
import path from 'node:path';
import { ContractValidationError, LedgerIntegrityError } from '../errors.js';
import { deepCloneFrozen, sha256Hex, stableStringify } from '../schema/canonical.js';
import { assertMemoryEvent, computeEventId, normalizeEventDraft } from '../schema/event.js';

const INITIAL_HASH = '0'.repeat(64);

function parseAndVerifyBuffer(buf, { allowTruncated = false } = {}) {
  if (buf.length === 0) return { events: [], truncatedBytes: 0 };
  if (buf[buf.length - 1] !== 0x0a) {
    if (!allowTruncated) {
      throw new LedgerIntegrityError('event log last line is not terminated by LF (possible torn write)');
    }
    const lastLf = buf.lastIndexOf(0x0a);
    const keepBytes = lastLf >= 0 ? lastLf + 1 : 0;
    return {
      ...parseAndVerifyBuffer(buf.subarray(0, keepBytes), { allowTruncated: false }),
      truncatedBytes: buf.length - keepBytes
    };
  }
  const text = buf.toString('utf8');
  const rawLines = text.split('\n');
  rawLines.pop(); // trailing newline leaves an empty last element
  const events = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNo = i + 1;
    if (rawLines[i].length === 0) {
      throw new LedgerIntegrityError(`event log contains an empty line at line ${lineNo}`);
    }
    let parsed;
    try {
      parsed = JSON.parse(rawLines[i]);
    } catch (err) {
      throw new LedgerIntegrityError(`event log JSON parse failed at line ${lineNo}`, { cause: err });
    }
    try {
      assertMemoryEvent(parsed);
    } catch (err) {
      throw new LedgerIntegrityError(`event log schema validation failed at line ${lineNo}: ${err.message}`, { cause: err });
    }
    if (parsed.seq !== lineNo) {
      throw new LedgerIntegrityError(`event log seq discontinuity at line ${lineNo}: found seq=${parsed.seq}`);
    }
    const expectedId = computeEventId({
      seq: parsed.seq,
      branch_id: parsed.branch_id,
      perspective_id: parsed.perspective_id,
      content: parsed.content,
      recorded_sim_time: parsed.recorded_sim_time
    });
    if (parsed.id !== expectedId) {
      throw new LedgerIntegrityError(`event id mismatch at line ${lineNo}: expected ${expectedId}, got ${parsed.id}`);
    }
    events.push(Object.freeze(parsed));
  }
  return { events, truncatedBytes: 0 };
}

/**
 * Read-only full integrity check for a ledger file. Missing or corrupt files throw
 * LedgerIntegrityError. Never creates or modifies the file.
 */
export function readVerifiedEvents(filePath) {
  if (typeof filePath !== 'string' || filePath.length === 0) {
    throw new ContractValidationError('logPath must be a non-empty string');
  }
  let buf;
  try {
    buf = fs.readFileSync(filePath);
  } catch (err) {
    throw new LedgerIntegrityError(`cannot read event log at ${filePath}`, { cause: err });
  }
  return parseAndVerifyBuffer(buf).events;
}

/**
 * Explicit static file-level tail recovery for logs whose constructor refused to
 * open due to an unterminated last line. Truncates strictly to the last LF byte
 * boundary and verifies the remaining complete lines before returning.
 */
export function recoverTruncatedTail(filePath) {
  if (typeof filePath !== 'string' || filePath.length === 0) {
    throw new ContractValidationError('recoverTruncatedTail requires a non-empty filePath');
  }
  const resolved = path.resolve(filePath);
  const before = fs.readFileSync(resolved);
  if (before.length === 0 || before[before.length - 1] === 0x0a) {
    parseAndVerifyBuffer(before);
    return { discardedBytes: 0 };
  }
  const lastLf = before.lastIndexOf(0x0a);
  const keepBytes = lastLf >= 0 ? lastLf + 1 : 0;
  const remainingBuf = before.subarray(0, keepBytes);
  const parsed = parseAndVerifyBuffer(remainingBuf);
  fs.truncateSync(resolved, keepBytes);
  return { discardedBytes: before.length - keepBytes, lastSeq: parsed.events.length };
}

export class EventLog {
  constructor({ filePath }) {
    if (typeof filePath !== 'string' || filePath.trim().length === 0) {
      throw new ContractValidationError('createEventLog requires a non-empty filePath');
    }
    this.filePath = path.resolve(filePath);
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const existing = fs.existsSync(this.filePath) ? fs.readFileSync(this.filePath) : Buffer.alloc(0);
    const { events } = parseAndVerifyBuffer(existing);
    this.lastSeq = events.length;
    this.lastEventId = events.length > 0 ? events[events.length - 1].id : null;
    this.fd = fs.openSync(this.filePath, 'a');
    this.closed = false;
  }

  _assertOpen() {
    if (this.closed || this.fd === null) {
      throw new Error('EventLog is closed');
    }
  }

  append(draft) {
    this._assertOpen();
    const normalized = normalizeEventDraft(draft, { previousEventId: this.lastEventId });
    const seq = this.lastSeq + 1;
    const id = computeEventId({
      seq,
      branch_id: normalized.branch_id,
      perspective_id: normalized.perspective_id,
      content: normalized.content,
      recorded_sim_time: normalized.recorded_sim_time
    });
    const fullEvent = { ...normalized, id, seq };
    assertMemoryEvent(fullEvent);
    const lineBuf = Buffer.from(`${stableStringify(fullEvent)}\n`, 'utf8');
    let offset = 0;
    while (offset < lineBuf.length) {
      offset += fs.writeSync(this.fd, lineBuf, offset, lineBuf.length - offset);
    }
    fs.fsyncSync(this.fd);
    this.lastSeq = seq;
    this.lastEventId = id;
    return deepCloneFrozen(fullEvent);
  }

  readAll({ branchId, perspectiveId, projectId, maxSeq } = {}) {
    if (branchId !== undefined && (typeof branchId !== 'string' || branchId.length === 0)) {
      throw new ContractValidationError('branchId filter must be a non-empty string');
    }
    if (perspectiveId !== undefined && (typeof perspectiveId !== 'string' || perspectiveId.length === 0)) {
      throw new ContractValidationError('perspectiveId filter must be a non-empty string');
    }
    if (projectId !== undefined && (typeof projectId !== 'string' || projectId.length === 0)) {
      throw new ContractValidationError('projectId filter must be a non-empty string');
    }
    if (maxSeq !== undefined && (!Number.isSafeInteger(maxSeq) || maxSeq < 0)) {
      throw new ContractValidationError('maxSeq filter must be a non-negative integer');
    }
    const events = readVerifiedEvents(this.filePath);
    const filtered = events.filter((e) => {
      if (branchId !== undefined && e.branch_id !== branchId) return false;
      if (perspectiveId !== undefined && e.perspective_id !== perspectiveId) return false;
      if (projectId !== undefined && e.scope.project_id !== projectId) return false;
      if (maxSeq !== undefined && e.seq > maxSeq) return false;
      return true;
    });
    return filtered.map((e) => deepCloneFrozen(e));
  }

  getLastSeq() {
    return this.lastSeq;
  }

  computePrefixHash(maxSeq) {
    this.verifyIntegrity();
    const lastSeq = this.getLastSeq();
    if (!Number.isSafeInteger(maxSeq) || maxSeq < 0 || maxSeq > lastSeq) {
      throw new ContractValidationError(`computePrefixHash(maxSeq) requires an integer in [0, ${lastSeq}]`);
    }
    const events = readVerifiedEvents(this.filePath);
    let h = INITIAL_HASH;
    for (let i = 0; i < maxSeq; i += 1) {
      const lineHash = sha256Hex(stableStringify(events[i]));
      h = sha256Hex(`${h}:${lineHash}`);
    }
    return h;
  }

  verifyIntegrity() {
    this._assertOpen();
    const events = readVerifiedEvents(this.filePath);
    this.lastSeq = events.length;
    this.lastEventId = events.length > 0 ? events[events.length - 1].id : null;
    return true;
  }

  static recoverTruncatedTail({ filePath }) {
    return recoverTruncatedTail(filePath);
  }

  recoverTruncatedTail() {
    this._assertOpen();
    const result = recoverTruncatedTail(this.filePath);
    this.verifyIntegrity();
    return { discardedBytes: result.discardedBytes };
  }

  close() {
    if (!this.closed) {
      fs.closeSync(this.fd);
      this.fd = null;
      this.closed = true;
    }
  }
}

export function createEventLog({ filePath }) {
  return new EventLog({ filePath });
}

export { INITIAL_HASH as ZERO_PREFIX_HASH };
