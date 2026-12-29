// Vector RAG baselines:
// - Baseline-2a: global vector Top-K RAG (no scope metadata filter).
// - Baseline-2b: Scoped-Metadata RAG that MUST reuse makeScopePredicate from
//   src/retrieve/recall.js (RFC-04 / docs/05 fairness rule), then rank by cosine
//   similarity over pure-JS deterministic hash embeddings (no network / model).
// Also exposes createHashEmbeddingProvider() implementing the read-only async
// VectorRetrieverProvider interface for createRecall({ vectorProvider }) tests.

import { ContractValidationError } from '../../src/errors.js';
import { sha256Hex } from '../../src/schema/canonical.js';
import { tokenize } from '../../src/store/bm25.js';
import { makeScopePredicate } from '../../src/retrieve/recall.js';
import { estimateTokens } from '../../src/workspace/compiler.js';
import { escapeXml, wrapContentByTrust } from '../../src/security/trust-tier.js';

export const DEFAULT_EMBEDDING_DIMS = 256;
export const DEFAULT_RAG_TOP_K = 30;

function l2Normalize(arr) {
  let norm = 0;
  for (let i = 0; i < arr.length; i += 1) norm += arr[i] * arr[i];
  norm = Math.sqrt(norm);
  if (norm === 0) return arr;
  for (let i = 0; i < arr.length; i += 1) arr[i] /= norm;
  return arr;
}

const TOKEN_PROJECTION_CACHE = new Map();
const TOKEN_PROJECTION_CACHE_LIMIT = 100000;

function tokenProjection(tok, dimensions) {
  let byDim = TOKEN_PROJECTION_CACHE.get(tok);
  if (!byDim || byDim.dimensions !== dimensions) {
    const h1 = sha256Hex(`tok1:${tok}`);
    const h2 = sha256Hex(`tok2:${tok.length}:${tok}`);
    const proj = [
      Number.parseInt(h1.slice(0, 8), 16) % dimensions,
      Number.parseInt(h1.slice(8, 10), 16) % 2 === 0 ? 1 : -1,
      Number.parseInt(h2.slice(0, 8), 16) % dimensions,
      Number.parseInt(h2.slice(8, 10), 16) % 2 === 0 ? 0.5 : -0.5
    ];
    if (TOKEN_PROJECTION_CACHE.size < TOKEN_PROJECTION_CACHE_LIMIT) {
      byDim = { dimensions, proj };
      TOKEN_PROJECTION_CACHE.set(tok, byDim);
    } else {
      return proj;
    }
  }
  return byDim.proj;
}

export function embedTextWithHash(text, dimensions = DEFAULT_EMBEDDING_DIMS) {
  if (!Number.isSafeInteger(dimensions) || dimensions <= 0) {
    throw new ContractValidationError('embedding dimensions must be a positive integer');
  }
  const vec = new Float64Array(dimensions);
  const tokens = tokenize(String(text || ''));
  for (const tok of tokens) {
    const [idx, sign, idx2, sign2] = tokenProjection(tok, dimensions);
    vec[idx] += sign;
    vec[idx2] += sign2;
  }
  return l2Normalize(vec);
}

export function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) throw new ContractValidationError('cosineSimilarity requires equal-length vectors');
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i];
  return dot;
}

/**
 * Pure JS hash-embedding provider (deterministic mock of embedding retrieval).
 * Optional fixed document list lets it serve as VectorRetrieverProvider too.
 */
export function createHashEmbeddingProvider({ dimensions = DEFAULT_EMBEDDING_DIMS, documents = [] } = {}) {
  const docs = [];
  for (const d of documents) {
    docs.push({ ...d, vector: d.vector || embedTextWithHash(d.text || d.content || '', dimensions) });
  }

  return {
    name: 'deterministic-hash-embedding/v1',
    dimensions,
    embed(text) {
      return embedTextWithHash(text, dimensions);
    },
    addDocument(doc) {
      docs.push({ ...doc, vector: embedTextWithHash(doc.text || doc.content || '', dimensions) });
    },
    searchSync(queryText, { topK = 20, predicate = null } = {}) {
      const qv = embedTextWithHash(queryText, dimensions);
      const scored = [];
      for (const d of docs) {
        if (predicate && !predicate(d)) continue;
        scored.push({ doc: d, score: cosineSimilarity(qv, d.vector) });
      }
      scored.sort((a, b) => (b.score - a.score) || String(a.doc.eventId).localeCompare(String(b.doc.eventId)));
      return scored.slice(0, topK);
    },
    async search(queryText, filter = {}) {
      // VectorRetrieverProvider contract (PLAN RFC-04): returns [{ eventId, score }].
      const predicate = filter.scopePredicate || ((d) => (
        (filter.projectId === undefined || d.projectId === filter.projectId) &&
        (filter.branchId === undefined || (d.branchId || 'main') === filter.branchId) &&
        (filter.perspectiveId === undefined || (d.perspectiveId || 'global') === filter.perspectiveId)
      ));
      const topK = filter.limit || filter.topK || 20;
      return this.searchSync(queryText, { topK: docs.length, predicate })
        .slice(0, topK)
        .filter((s) => s.score > 0)
        .map((s) => ({ eventId: s.doc.eventId, score: Math.max(0, s.score) }));
    }
  };
}

export function createRagBaseline({
  scoped = false,
  armId = scoped ? 'Baseline-2b' : 'Baseline-2a',
  budgetTokens = 4096,
  topK = DEFAULT_RAG_TOP_K,
  dimensions = DEFAULT_EMBEDDING_DIMS
} = {}) {
  if (!Number.isSafeInteger(budgetTokens) || budgetTokens <= 0 || !Number.isSafeInteger(topK) || topK <= 0) {
    throw new ContractValidationError('budgetTokens and topK must be positive integers');
  }
  const provider = createHashEmbeddingProvider({ dimensions });
  const docs = [];
  let counter = 0;
  let lastKnownScope = null;

  function pushObservation(obs) {
    counter += 1;
    const text = String(obs.text);
    const doc = {
      eventId: obs.eventId || `rag_doc_${counter}`,
      text,
      projectId: obs.projectId || (scoped ? lastKnownScope : '') || '',
      branchId: obs.branchId || 'main',
      perspectiveId: obs.perspectiveId || 'global',
      trustTier: obs.trustTier || 'USER_VERIFIED',
      kind: obs.kind || 'claim',
      simTime: obs.simTime || null,
      seq: counter,
      vector: provider.embed(text)
    };
    if (obs.projectId) lastKnownScope = obs.projectId;
    docs.push(doc);
  }

  function renderItem(d, score) {
    const attrs = [
      `event_id="${escapeXml(d.eventId)}"`,
      `project_id="${escapeXml(d.projectId)}"`,
      `branch_id="${escapeXml(d.branchId)}"`,
      `perspective_id="${escapeXml(d.perspectiveId)}"`,
      `trust_tier="${escapeXml(d.trustTier)}"`,
      `status="active"`,
      `kind="${escapeXml(d.kind)}"`,
      `score="${score.toFixed(4)}"`,
      `sim_time="${escapeXml(d.simTime || '')}"`,
      `valid_from="${escapeXml(d.simTime || '')}"`
    ].join(' ');
    return `<item ${attrs}>${wrapContentByTrust(d.text, d.trustTier)}</item>`;
  }

  function buildContext({ query = '', projectId, branchId = 'main', perspectiveId = 'global' } = {}) {
    const effectiveProjectId = projectId || lastKnownScope;
    // Fairness rule RFC-04: Baseline-2b MUST reuse makeScopePredicate identically.
    const scopePredicate = scoped
      ? makeScopePredicate({ projectId: effectiveProjectId, branchId, perspectiveId })
      : null;

    const qv = provider.embed(query);
    const pool = [];
    for (const d of docs) {
      const candidateShape = {
        scope: { project_id: d.projectId },
        branch_id: d.branchId,
        perspective_id: d.perspectiveId
      };
      if (scopePredicate && !scopePredicate(candidateShape)) continue; // hard filter before scoring
      const score = cosineSimilarity(qv, d.vector);
      pool.push({ d, score });
    }
    pool.sort((a, b) => (b.score - a.score) || (a.d.seq - b.d.seq) || a.d.eventId.localeCompare(b.d.eventId));
    const top = pool.slice(0, topK);

    const chosen = [];
    const renderedCache = top.map((entry) => {
      const xml = renderItem(entry.d, Math.max(0, entry.score));
      return { entry, xml, tokens: estimateTokens(xml) + 2 };
    });
    const headerTokens = estimateTokens(`<rag_results scope_mode="${scoped ? 'project_filtered' : 'global'}" budget_tokens="${budgetTokens}" pool_size="${pool.length}" top_k="${topK}">\n\n</rag_results>`) + 4;
    let approxUsed = headerTokens;
    for (const item of renderedCache) {
      if (approxUsed + item.tokens <= budgetTokens) {
        approxUsed += item.tokens;
        chosen.push(item.entry);
      }
    }
    // Exact final check on complete rendered string (never exceed budgetTokens).
    const renderChosen = () => {
      const inner = chosen.map((e) => renderItem(e.d, Math.max(0, e.score))).join('\n');
      return `<rag_results scope_mode="${scoped ? 'project_filtered' : 'global'}" budget_tokens="${budgetTokens}" pool_size="${pool.length}" top_k="${topK}" returned="${chosen.length}">\n${inner}\n</rag_results>`;
    };
    while (chosen.length > 0 && estimateTokens(renderChosen()) > budgetTokens) chosen.pop();
    const contextXml = renderChosen();

    return {
      contextXml,
      tokenCount: estimateTokens(contextXml),
      budgetCapTokens: budgetTokens,
      includedCount: chosen.length,
      omittedCount: docs.length - chosen.length,
      scopePredicateApplied: Boolean(scopePredicate),
      filteredPoolSize: pool.length
    };
  }

  return Object.freeze({
    armId,
    kind: 'baseline',
    baselineClass: scoped ? 'Baseline-2b' : 'Baseline-2a',
    scopeMode: scoped ? 'project_id' : 'none',
    metadataFilter: scoped
      ? 'makeScopePredicate({ project_id, branch_id, perspective_id }) from src/retrieve/recall.js (identical predicate as Neuro-Exp)'
      : 'none (global vector Top-K without metadata filter)',
    scopePredicateSource: scoped ? 'src/retrieve/recall.js#makeScopePredicate' : null,
    budgetTokens,
    budgetCapTokens: budgetTokens,
    nativeWindowTokens: null,
    topK,
    embeddingProvider: provider.name,
    pushObservation,
    pushTurn: pushObservation,
    onToolResult(obs) {
      const text = obs.text || `${obs.command || 'tool'} exit_code=${obs.exitCode ?? 0}\n${obs.stdout || ''}\n${obs.stderr || ''}`;
      pushObservation({ ...obs, text, kind: 'tool_result', trustTier: 'EXTERNAL_UNTRUSTED' });
    },
    buildContext,
    getRedlineTexts() {
      return [];
    }
  });
}

export function createBaseline2a(options = {}) {
  return createRagBaseline({ ...options, scoped: false, armId: 'Baseline-2a' });
}

export function createBaseline2b(options = {}) {
  return createRagBaseline({ ...options, scoped: true, armId: 'Baseline-2b' });
}
