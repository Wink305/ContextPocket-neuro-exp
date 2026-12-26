import fs from 'node:fs';
import path from 'node:path';
import { ContractValidationError } from '../errors.js';
import { sha256Hex, stableStringify } from '../schema/canonical.js';

const HIGH_ENTROPY_MIN_BITS = 4.2;

function shannonEntropyBits(text) {
  if (text.length === 0) return 0;
  const freq = new Map();
  for (const ch of text) {
    freq.set(ch, (freq.get(ch) || 0) + 1);
  }
  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / text.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function overlapsAny(span, accepted) {
  return accepted.some((other) => span.start < other.end && span.end > other.start);
}

/**
 * PrivacyGate redacts secrets and PII deterministically.
 * Overlap policy (fixed): scan rules in strict priority order 1..6, and within each
 * rule left-to-right in the original text; a candidate span is accepted only if it
 * does not overlap an already accepted span from an equal or higher priority rule.
 * Secret assignments preserve key name, separator and surrounding quotes, replacing
 * only group 4 (the secret value).
 */
export class PrivacyGate {
  constructor({ vaultPath } = {}) {
    if (vaultPath !== undefined) {
      if (typeof vaultPath !== 'string' || vaultPath.length === 0) {
        throw new ContractValidationError('vaultPath must be a non-empty string when provided');
      }
      this.vaultFilePath = vaultPath.toLowerCase().endsWith('.json')
        ? vaultPath
        : path.join(vaultPath, 'privacy-vault.json');
      this.vaultEntries = new Map();
    } else {
      this.vaultFilePath = null;
      this.vaultEntries = null;
    }
  }

  _persistVault() {
    if (!this.vaultFilePath) return;
    fs.mkdirSync(path.dirname(this.vaultFilePath), { recursive: true });
    const entries = {};
    const keys = [...this.vaultEntries.keys()].sort();
    for (const k of keys) {
      entries[k] = this.vaultEntries.get(k);
    }
    const tmpPath = `${this.vaultFilePath}.tmp`;
    fs.writeFileSync(tmpPath, `${stableStringify({ entries })}\n`, { encoding: 'utf8' });
    try {
      fs.chmodSync(tmpPath, 0o600);
    } catch {
      // Windows NTFS may not support POSIX permission bits; ignore safely.
    }
    fs.renameSync(tmpPath, this.vaultFilePath);
  }

  redact(text) {
    if (typeof text !== 'string') {
      throw new ContractValidationError('redact(text) requires a string');
    }
    const accepted = [];

    const tryAdd = (start, end, kind) => {
      if (start >= end) return;
      const span = { start, end, kind };
      if (!overlapsAny(span, accepted)) accepted.push(span);
    };

    // 1. API key formats sk-... and sk_...
    for (const m of text.matchAll(/sk-[A-Za-z0-9_-]{16,}|sk_[A-Za-z0-9_-]{16,}/g)) {
      tryAdd(m.index, m.index + m[0].length, 'api_key');
    }

    // 2. Bearer tokens
    for (const m of text.matchAll(/Bearer\s+[A-Za-z0-9._~+/=-]{16,}/g)) {
      tryAdd(m.index, m.index + m[0].length, 'bearer_token');
    }

    // 3. PEM private key blocks (complete block, or contiguous base64 tail)
    for (const m of text.matchAll(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g)) {
      const start = m.index;
      const headerEnd = start + m[0].length;
      const endRe = /-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
      endRe.lastIndex = headerEnd;
      const endMatch = endRe.exec(text);
      let end = headerEnd;
      if (endMatch) {
        end = endMatch.index + endMatch[0].length;
      } else {
        const tailMatch = /^[\s]*(?:[A-Za-z0-9+/=]+[\s]*)*/.exec(text.slice(headerEnd));
        if (tailMatch) end = headerEnd + tailMatch[0].length;
      }
      tryAdd(start, end, 'private_key');
    }

    // 4. Key-value secret assignments: replace group 4 only
    for (const m of text.matchAll(/(api[_-]?key|auth[_-]?token|access[_-]?token|password|passwd|secret|token)(\s*[:=]\s*)(["']?)([^\s"']{8,})\3/gi)) {
      const valueOffset = m.index + m[1].length + m[2].length + m[3].length;
      tryAdd(valueOffset, valueOffset + m[4].length, 'secret_assignment');
    }

    // 5. Email, mainland China mobile, 18-char ID card
    for (const m of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
      tryAdd(m.index, m.index + m[0].length, 'email');
    }
    for (const m of text.matchAll(/(?<!\d)1[3-9]\d{9}(?!\d)/g)) {
      tryAdd(m.index, m.index + m[0].length, 'phone_cn');
    }
    for (const m of text.matchAll(/(?<!\d)\d{17}[\dXx](?!\d)/g)) {
      tryAdd(m.index, m.index + m[0].length, 'id_card_cn');
    }

    // 6. High-entropy fallback (exempt 40- or 64-char pure hex commit/content hashes)
    for (const m of text.matchAll(/[A-Za-z0-9+/=_-]{24,}/g)) {
      const token = m[0];
      const isHashHex = (token.length === 40 || token.length === 64) && /^[0-9a-fA-F]+$/.test(token);
      if (isHashHex) continue;
      if (shannonEntropyBits(token) >= HIGH_ENTROPY_MIN_BITS) {
        tryAdd(m.index, m.index + token.length, 'high_entropy');
      }
    }

    accepted.sort((a, b) => a.start - b.start);

    let cursor = 0;
    let cleanText = '';
    const replacements = [];
    accepted.forEach((span, idx) => {
      const placeholder = `<secret ref="sec_${idx + 1}">`;
      cleanText += text.slice(cursor, span.start) + placeholder;
      replacements.push({
        placeholder,
        original: text.slice(span.start, span.end),
        kind: span.kind
      });
      cursor = span.end;
      if (this.vaultEntries) {
        const key = sha256Hex(`${placeholder}\n${span.kind}\n${text.slice(span.start, span.end)}`);
        this.vaultEntries.set(key, {
          placeholder,
          kind: span.kind,
          original: text.slice(span.start, span.end)
        });
      }
    });
    cleanText += text.slice(cursor);

    if (this.vaultEntries && replacements.length > 0) {
      this._persistVault();
    }

    return { cleanText, replacements };
  }

  rehydrate(text, replacements) {
    if (typeof text !== 'string' || !Array.isArray(replacements)) {
      throw new ContractValidationError('rehydrate requires text string and replacements array');
    }
    let result = text;
    for (const item of replacements) {
      if (!item || typeof item.placeholder !== 'string' || typeof item.original !== 'string') {
        throw new ContractValidationError('each replacement requires string placeholder and original');
      }
      result = result.split(item.placeholder).join(item.original);
    }
    return result;
  }
}

export function createPrivacyGate({ vaultPath } = {}) {
  return new PrivacyGate({ vaultPath });
}
