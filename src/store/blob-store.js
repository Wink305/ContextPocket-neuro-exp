import fs from 'node:fs';
import path from 'node:path';
import { ContractValidationError } from '../errors.js';
import { sha256Hex } from '../schema/canonical.js';

// PLAN 11.3.4 step 1: minimal content-addressed blob store (node:fs + sha256 only).
// Large payloads (future transition snapshots, large blobs) live here by content
// hash; the JSONL ledger only stores compact references or sha256 strings.
export const BLOB_HASH_PREFIX = 'sha256:';

function normalizeHash(hash) {
  if (typeof hash !== 'string' || hash.trim().length === 0) {
    throw new ContractValidationError('blob hash must be a non-empty sha256 string');
  }
  const hex = hash.startsWith(BLOB_HASH_PREFIX) ? hash.slice(BLOB_HASH_PREFIX.length) : hash;
  if (!/^[0-9a-f]{64}$/.test(hex)) {
    throw new ContractValidationError('blob hash must be 64 lowercase hex characters (optionally sha256:-prefixed)');
  }
  return hex;
}

export class BlobStore {
  constructor({ rootDir }) {
    if (typeof rootDir !== 'string' || rootDir.trim().length === 0) {
      throw new ContractValidationError('BlobStore requires a non-empty rootDir');
    }
    this.rootDir = path.resolve(rootDir);
    fs.mkdirSync(this.rootDir, { recursive: true });
  }

  _pathForHex(hex) {
    return path.join(this.rootDir, hex.slice(0, 2), hex);
  }

  put(data) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const hex = sha256Hex(buf);
    const filePath = this._pathForHex(hex);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    if (!fs.existsSync(filePath)) {
      const tmpPath = `${filePath}.tmp`;
      fs.writeFileSync(tmpPath, buf);
      fs.renameSync(tmpPath, filePath);
    }
    return `${BLOB_HASH_PREFIX}${hex}`;
  }

  has(hash) {
    const hex = normalizeHash(hash);
    return fs.existsSync(this._pathForHex(hex));
  }

  get(hash) {
    const hex = normalizeHash(hash);
    const filePath = this._pathForHex(hex);
    if (!fs.existsSync(filePath)) return null;
    const buf = fs.readFileSync(filePath);
    if (sha256Hex(buf) !== hex) {
      throw new ContractValidationError(`blob content hash mismatch for ${hash}`);
    }
    return buf;
  }

  getUtf8(hash) {
    const buf = this.get(hash);
    return buf === null ? null : buf.toString('utf8');
  }
}

export function createBlobStore(options) {
  return new BlobStore(options);
}
