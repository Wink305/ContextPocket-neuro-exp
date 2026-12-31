// Baseline-B3 (M0.1.6-3 strong baseline, <=150 lines): scoped BM25 + scoped
// state table (last-write-wins) + recent-turn buffer. No derived invalidation,
// no lifecycle folding, no supersession chain — deliberately strong but simple.
import { ContractValidationError } from '../../src/errors.js';
import { estimateTokens } from '../../src/workspace/compiler.js';
import { escapeXml, wrapContentByTrust } from '../../src/security/trust-tier.js';
import { rankBm25 } from '../../src/store/bm25.js';
import { extractAssignments } from '../fact-format.js';

export function createBaselineB3({
  armId = 'Baseline-B3',
  budgetTokens = 4096,
  sensoryTurns = 6,
  bm25TopK = 8
} = {}) {
  if (!Number.isSafeInteger(budgetTokens) || budgetTokens <= 0) {
    throw new ContractValidationError('budgetTokens must be a positive integer');
  }
  const docs = [];
  const tables = new Map(); // scope bucket -> Map(key -> entry)
  let activeBucket = 'default';
  let counter = 0;

  function bucketOf(obs) {
    if (obs.projectId) {
      activeBucket = obs.projectId;
      return `${obs.projectId}|${obs.branchId || 'main'}|${obs.perspectiveId || 'global'}`;
    }
    return `${activeBucket}|${obs.branchId || 'main'}|${obs.perspectiveId || 'global'}`;
  }

  function pushObservation(obs) {
    counter += 1;
    const bucket = bucketOf(obs);
    const text = String(obs.text || '');
    const eventId = obs.eventId || `b3_${counter}`;
    const entry = {
      eventId, text, bucket,
      projectId: obs.projectId || activeBucket,
      branchId: obs.branchId || 'main',
      trustTier: obs.trustTier || 'USER_VERIFIED',
      kind: obs.kind || 'claim',
      simTime: obs.simTime || '',
      seq: counter
    };
    docs.push(entry);
    if (obs.signalSource !== 'external_text' && obs.trustTier !== 'EXTERNAL_UNTRUSTED') {
      const assignments = extractAssignments(text);
      if (Object.keys(assignments).length > 0) {
        if (!tables.has(bucket)) tables.set(bucket, new Map());
        for (const [key, value] of Object.entries(assignments)) {
          tables.get(bucket).set(key, { ...entry, key, value });
        }
      }
    }
  }

  function onToolResult(obs) {
    pushObservation({ ...obs, kind: 'tool_feedback', trustTier: 'USER_VERIFIED' });
  }

  function tableItem(e) {
    return `<item event_id="${escapeXml(e.eventId)}" project_id="${escapeXml(e.projectId)}" branch_id="${escapeXml(e.branchId)}" status="active" slot="state" kind="claim" trust_tier="${escapeXml(e.trustTier)}" score="1.0000" sim_time="${escapeXml(e.simTime)}" valid_from="${escapeXml(e.simTime)}" seq="${e.seq}">${wrapContentByTrust(`${e.key} = ${e.value} [project:${e.projectId}]`, e.trustTier)}</item>`;
  }

  function evidenceItem(e, score) {
    return `<item event_id="${escapeXml(e.eventId)}" project_id="${escapeXml(e.projectId)}" branch_id="${escapeXml(e.branchId)}" status="active" slot="evidence" kind="${escapeXml(e.kind)}" trust_tier="${escapeXml(e.trustTier)}" score="${score.toFixed(4)}" sim_time="${escapeXml(e.simTime)}" seq="${e.seq}">${wrapContentByTrust(e.text, e.trustTier)}</item>`;
  }

  function turnXml(e) {
    return `<turn event_id="${escapeXml(e.eventId)}" project_id="${escapeXml(e.projectId)}" trust_tier="${escapeXml(e.trustTier)}" sim_time="${escapeXml(e.simTime)}" seq="${e.seq}">${wrapContentByTrust(e.text, e.trustTier)}</turn>`;
  }

  function render(bucket, states, evidence, turns) {
    return `<state_table variant="B3-BM25+StateTable" active_bucket="${escapeXml(bucket)}" budget_tokens="${budgetTokens}">\n<state count="${states.length}">\n${states.map(tableItem).join('\n')}\n</state>\n<evidence count="${evidence.length}">\n${evidence.map((x) => evidenceItem(x.e, x.score)).join('\n')}\n</evidence>\n<sensory_buffer count="${turns.length}">\n${turns.map(turnXml).join('\n')}\n</sensory_buffer>\n</state_table>`;
  }

  function buildContext({ query = '', projectId, branchId = 'main', perspectiveId = 'global' } = {}) {
    const bucket = `${projectId || activeBucket}|${branchId || 'main'}|${perspectiveId || 'global'}`;
    const scoped = docs.filter((d) => d.bucket === bucket);
    const states = [...(tables.get(bucket) || new Map()).values()]
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const ranked = rankBm25({ query, docs: scoped.map((d) => ({ id: d.eventId, text: d.text, seq: d.seq })) });
    const byId = new Map(scoped.map((d) => [d.eventId, d]));
    const maxScore = ranked.length > 0 ? ranked[0].score : 1;
    const evidence = ranked.slice(0, bm25TopK).map((r) => ({ e: byId.get(r.id), score: Math.min(0.9999, (r.score / maxScore) * 0.9999) }));
    const turns = scoped.slice(-sensoryTurns);
    const chosen = { states: [], evidence: [], turns: [] };
    const fits = () => estimateTokens(render(bucket, chosen.states, chosen.evidence, chosen.turns)) <= budgetTokens;
    for (const s of states) { chosen.states.push(s); if (!fits()) chosen.states.pop(); }
    for (const ev of evidence) { chosen.evidence.push(ev); if (!fits()) chosen.evidence.pop(); }
    for (const t of turns) { chosen.turns.push(t); if (!fits()) chosen.turns.pop(); }
    const contextXml = render(bucket, chosen.states, chosen.evidence, chosen.turns);
    return { contextXml, tokenCount: estimateTokens(contextXml) };
  }

  return {
    armId,
    baselineClass: 'Baseline-B3',
    variant: 'B3-BM25+StateTable',
    scopeMode: 'project_id+branch_id+perspective_id',
    metadataFilter: 'none',
    budgetCapTokens: budgetTokens,
    pushObservation,
    onToolResult,
    buildContext
  };
}
