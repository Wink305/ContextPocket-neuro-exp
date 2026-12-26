// Baseline-StateTable: key=value last-write-wins state table + recent K raw turns.
// Two variants required by PLAN 8.1:
// - 'scoped': table bucketed by explicit context_env / project_id (when exposed).
//   Fair scope metadata (same context_env as Neuro-Exp), but only tracks direct
//   key overwrites — never derived_from dirty-bit cascade and no historical slices.
// - 'global': single global key space ignoring project_id (demonstrates cross-
//   project overwrite contamination in AB-AC switching).

import { ContractValidationError } from '../../src/errors.js';
import { estimateTokens } from '../../src/workspace/compiler.js';
import { escapeXml, wrapContentByTrust } from '../../src/security/trust-tier.js';
import { extractAssignments } from '../fact-format.js';

export function createStateTableBaseline({
  variant = 'scoped', // 'scoped' | 'global'
  armId = variant === 'global' ? 'Baseline-StateTable-Global' : 'Baseline-StateTable',
  budgetTokens = 4096,
  sensoryWindowTurns = 3
} = {}) {
  if (!['scoped', 'global'].includes(variant)) {
    throw new ContractValidationError("state-table variant must be 'scoped' or 'global'");
  }
  if (!Number.isSafeInteger(budgetTokens) || budgetTokens <= 0) {
    throw new ContractValidationError('budgetTokens must be a positive integer');
  }

  const scoped = variant === 'scoped';
  const tableByBucket = new Map(); // bucket -> Map(factKey -> entry)
  const recentTurns = [];
  let counter = 0;
  let activeBucket = 'default';

  function bucketKeyFor(projectId) {
    return scoped ? (projectId || activeBucket || 'default') : '__global__';
  }

  function pushObservation(obs) {
    counter += 1;
    const projectId = obs.projectId || (scoped ? activeBucket : 'global') || 'default';
    if (obs.projectId && scoped) activeBucket = obs.projectId;
    const bucket = bucketKeyFor(obs.projectId);

    const text = String(obs.text);
    const assignments = extractAssignments(text);
    if (Object.keys(assignments).length > 0 && obs.signalSource !== 'external_text') {
      // User-level or verified state assignments update the state table.
      // StateTable does NOT propagate derived_from invalidation to other keys.
      const canUpdate = obs.trustTier !== 'EXTERNAL_UNTRUSTED' || obs.kind === 'claim';
      if (canUpdate) {
        if (!tableByBucket.has(bucket)) tableByBucket.set(bucket, new Map());
        const bucketMap = tableByBucket.get(bucket);
        for (const [key, value] of Object.entries(assignments)) {
          const prev = bucketMap.get(key);
          bucketMap.set(key, {
            key,
            value,
            text,
            eventId: obs.eventId || `st_${counter}_${key}`,
            projectId: obs.projectId || (scoped ? bucket : 'global'),
            branchId: obs.branchId || 'main',
            trustTier: obs.trustTier || 'USER_VERIFIED',
            simTime: obs.simTime || null,
            firstSeq: prev ? prev.firstSeq : counter,
            seq: counter
          });
        }
      }
    }

    recentTurns.push({
      eventId: obs.eventId || `st_turn_${counter}`,
      text,
      projectId: obs.projectId || '',
      trustTier: obs.trustTier || 'USER_VERIFIED',
      kind: obs.kind || 'claim',
      simTime: obs.simTime || null,
      seq: counter
    });
    if (recentTurns.length > Math.max(sensoryWindowTurns * 4, 32)) recentTurns.shift();
  }

  function renderTableItem(entry) {
    const attrs = [
      `event_id="${escapeXml(entry.eventId)}"`,
      `project_id="${escapeXml(entry.projectId || '')}"`,
      `branch_id="${escapeXml(entry.branchId)}"`,
      `status="active"`,
      `slot="state"`,
      `kind="claim"`,
      `trust_tier="${escapeXml(entry.trustTier)}"`,
      `score="1.0000"`,
      `sim_time="${escapeXml(entry.simTime || '')}"`,
      `valid_from="${escapeXml(entry.simTime || '')}"`,
      `seq="${entry.seq}"`
    ].join(' ');
    return `<item ${attrs}>${wrapContentByTrust(`${entry.key} = ${entry.value} [project:${entry.projectId || 'global'}]`, entry.trustTier)}</item>`;
  }

  function buildContext({ projectId } = {}) {
    const bucket = scoped ? (projectId || activeBucket || 'default') : '__global__';
    if (scoped && projectId) activeBucket = projectId;
    const activeBucketMap = tableByBucket.get(bucket) || new Map();
    const entries = [...activeBucketMap.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

    const chosenEntries = [];
    const chosenTurns = [];
    const windowTurns = recentTurns.slice(-sensoryWindowTurns);

    const renderAll = (ents, turns) => {
      const itemsXml = ents.map(renderTableItem).join('\n');
      const turnsXml = turns.map((t) => {
        const attrs = `event_id="${escapeXml(t.eventId)}" project_id="${escapeXml(t.projectId)}" trust_tier="${escapeXml(t.trustTier)}" sim_time="${escapeXml(t.simTime || '')}" seq="${t.seq}"`;
        return `<turn ${attrs}>${wrapContentByTrust(t.text, t.trustTier)}</turn>`;
      }).join('\n');
      return `<state_table variant="${variant}" active_bucket="${escapeXml(bucket)}" budget_tokens="${budgetTokens}">\n<state count="${ents.length}">\n${itemsXml}\n</state>\n<sensory_buffer count="${turns.length}">\n${turnsXml}\n</sensory_buffer>\n</state_table>`;
    };

    for (const e of entries) {
      const trial = [...chosenEntries, e];
      if (estimateTokens(renderAll(trial, chosenTurns)) <= budgetTokens) chosenEntries.push(e);
    }
    for (const t of windowTurns) {
      const trial = [...chosenTurns, t];
      if (estimateTokens(renderAll(chosenEntries, trial)) <= budgetTokens) chosenTurns.push(t);
    }
    const contextXml = renderAll(chosenEntries, chosenTurns);
    return {
      contextXml,
      tokenCount: estimateTokens(contextXml),
      budgetCapTokens: budgetTokens,
      includedCount: chosenEntries.length + chosenTurns.length,
      omittedCount: (entries.length - chosenEntries.length) + (windowTurns.length - chosenTurns.length),
      tableKeyCount: entries.length
    };
  }

  return Object.freeze({
    armId,
    kind: 'baseline',
    baselineClass: 'Baseline-StateTable',
    variant,
    scopeMode: scoped ? 'project_id' : 'global_keyspace',
    metadataFilter: scoped
      ? 'key=value state table bucketed by exposed project_id + last K raw turns (no derived_from propagation, no version history)'
      : 'single global key=value last-write-wins table ignoring project_id + last K raw turns',
    budgetTokens,
    budgetCapTokens: budgetTokens,
    nativeWindowTokens: null,
    pushObservation,
    pushTurn: pushObservation,
    onToolResult(obs) {
      const text = obs.text || `${obs.command || 'tool'} exit_code=${obs.exitCode ?? 0}\n${obs.stdout || ''}\n${obs.stderr || ''}`;
      pushObservation({ ...obs, text, kind: 'tool_result', trustTier: 'EXTERNAL_UNTRUSTED', signalSource: 'external_text' });
    },
    buildContext,
    getRedlineTexts() {
      return [];
    }
  });
}

export function createBaselineStateTable(options = {}) {
  return createStateTableBaseline({ ...options, variant: 'scoped' });
}

export function createBaselineStateTableGlobal(options = {}) {
  return createStateTableBaseline({ ...options, variant: 'global' });
}
