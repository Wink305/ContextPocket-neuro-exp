import { ContractValidationError } from '../errors.js';
import { sortStringsUtf8, utf8Compare } from '../schema/canonical.js';

/**
 * Deterministic tokenizer:
 * - CJK runs (U+3400..U+4DBF, U+4E00..U+9FFF): single char kept as-is;
 *   length >= 2 emits all adjacent character bigrams.
 * - Non-CJK alphanumeric [A-Za-z0-9]+ lowercased: keeps original lowercase token,
 *   plus one stem token according to fixed suffix order:
 *     length >= 5 and ends 'ing' with remainder length >= 3 -> strip 'ing';
 *     else length >= 4 and ends 'es' or 'ed' with remainder length >= 3 -> strip last 2;
 *     else length >= 4 and ends 's' (not 'ss') with remainder length >= 3 -> strip 's'.
 * Duplicate tokens are preserved so callers can count term frequency (tf).
 */
export function tokenize(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const tokens = [];
  const segmentRe = /[\u3400-\u4DBF\u4E00-\u9FFF]+|[A-Za-z0-9]+/g;
  for (const match of text.matchAll(segmentRe)) {
    const seg = match[0];
    if (/^[\u3400-\u4DBF\u4E00-\u9FFF]+$/.test(seg)) {
      if (seg.length === 1) {
        tokens.push(seg);
      } else {
        for (let i = 0; i < seg.length - 1; i += 1) {
          tokens.push(seg.slice(i, i + 2));
        }
      }
    } else {
      const word = seg.toLowerCase();
      tokens.push(word);
      if (word.length >= 5 && word.endsWith('ing') && word.length - 3 >= 3) {
        tokens.push(word.slice(0, -3));
      } else if (word.length >= 4 && (word.endsWith('es') || word.endsWith('ed')) && word.length - 2 >= 3) {
        tokens.push(word.slice(0, -2));
      } else if (word.length >= 4 && word.endsWith('s') && !word.endsWith('ss') && word.length - 1 >= 3) {
        tokens.push(word.slice(0, -1));
      }
    }
  }
  return tokens;
}

/**
 * Okapi BM25 computed strictly inside the caller-supplied scope-filtered candidate
 * pool (`docs`). N, df and avgdl are never computed over documents outside `docs`.
 */
export function rankBm25({ query, docs, k1 = 1.5, b = 0.75 }) {
  if (!Array.isArray(docs)) {
    throw new ContractValidationError('rankBm25 requires docs to be an array');
  }
  if (typeof query !== 'string') {
    throw new ContractValidationError('rankBm25 requires query to be a string');
  }
  if (typeof k1 !== 'number' || !Number.isFinite(k1) || k1 < 0 || typeof b !== 'number' || !Number.isFinite(b) || b < 0) {
    throw new ContractValidationError('k1 and b must be non-negative finite numbers');
  }
  if (docs.length === 0) return [];

  const docTokens = docs.map((doc, idx) => {
    if (!doc || typeof doc !== 'object' || typeof doc.id !== 'string') {
      throw new ContractValidationError(`docs[${idx}] must contain string id`);
    }
    return tokenize(doc.text || '');
  });

  const N = docs.length;
  const totalLen = docTokens.reduce((sum, arr) => sum + arr.length, 0);
  const avgdl = totalLen / N;
  if (avgdl === 0) return [];

  const queryTerms = sortStringsUtf8(tokenize(query));
  if (queryTerms.length === 0) return [];

  const df = new Map();
  for (const tokens of docTokens) {
    const seen = new Set(tokens);
    for (const t of seen) {
      df.set(t, (df.get(t) || 0) + 1);
    }
  }

  const results = [];
  for (let i = 0; i < docs.length; i += 1) {
    const tokens = docTokens[i];
    const dl = tokens.length;
    if (dl === 0) continue;
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);

    let score = 0;
    const matched = [];
    for (const term of queryTerms) {
      const termTf = tf.get(term);
      if (!termTf) continue;
      const termDf = df.get(term) || 0;
      const idf = Math.log(1 + (N - termDf + 0.5) / (termDf + 0.5));
      const weight = (idf * termTf * (k1 + 1)) / (termTf + k1 * (1 - b + (b * dl) / avgdl));
      score += weight;
      matched.push(term);
    }
    if (score > 0) {
      results.push({
        id: docs[i].id,
        score,
        matchedTokens: matched,
        _seq: typeof docs[i].seq === 'number' ? docs[i].seq : Number.MAX_SAFE_INTEGER
      });
    }
  }

  results.sort((x, y) => (y.score - x.score) || (x._seq - y._seq) || utf8Compare(x.id, y.id));
  return results.map(({ id, score, matchedTokens }) => ({ id, score, matchedTokens }));
}
