#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRuntime, DEFAULT_FALLBACK_START_ISO } from './runtime.js';
import { createClock } from './clock.js';
import { ContractValidationError } from './errors.js';

export const CLI_USAGE = `ContextPocket-neuro-exp local CLI (M0.1.4, local-only, zero network / zero API key)

Usage: node src/cli.js <command> [options]

Commands:
  status          --root <dir> [--project <id>]
  verify-replay   --root <dir> [--project <id>]
  rebuild         --root <dir> [--exclude <prefix>]... [--project <id>]
  ledger-hash     --root <dir> [--project <id>]
  ingest          --root <dir> --text <text> [--kind claim] [--project <id>] [--source user_instruction] [--key <sparseKey>]...
  tool-result     --root <dir> [--project <id>] [--command <cmd>] [--exit-code <n>] [--stdout <text>] [--error-key <key>]...
  recall          --root <dir> --query <q> [--project <id>] [--limit <n>]
  compile         --root <dir> [--query <q>] [--project <id>] [--budget <tokens>] [--consumer]

Notes:
  - All operations are local file I/O on --root. No network calls, no LLM calls, no API keys.
  - Logical clock defaults to ${DEFAULT_FALLBACK_START_ISO} when a fresh clock is needed; ledger events carry recorded_sim_time.
`;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const eq = token.indexOf('=');
    if (eq > 0) {
      const k = token.slice(2, eq);
      const v = token.slice(eq + 1);
      if (args[k] === undefined) args[k] = v;
      else if (Array.isArray(args[k])) args[k].push(v);
      else args[k] = [args[k], v];
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      if (args[key] === undefined) args[key] = next;
      else if (Array.isArray(args[key])) args[key].push(next);
      else args[key] = [args[key], next];
      i += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

function asArray(v) {
  if (v === undefined || v === true) return [];
  return Array.isArray(v) ? v : [v];
}

function requireRoot(args) {
  if (typeof args.root !== 'string' || args.root.trim().length === 0) {
    throw new ContractValidationError('--root <dir> is required');
  }
  return path.resolve(args.root);
}

/**
 * Execute CLI programmatically (testable without spawning a process).
 * Returns { exitCode, output } where output is a JSON-serializable object or string.
 */
export function runCli(argv = []) {
  const args = parseArgs(argv);
  const command = args._[0];
  if (!command || command === 'help' || args.help === true) {
    return { exitCode: 0, output: CLI_USAGE };
  }

  const rootDir = requireRoot(args);
  const projectId = typeof args.project === 'string' ? args.project : undefined;
  const clock = createClock(DEFAULT_FALLBACK_START_ISO);
  const budgetTokens = args.budget !== undefined ? Number(args.budget) : undefined;
  if (budgetTokens !== undefined && (!Number.isSafeInteger(budgetTokens) || budgetTokens <= 0)) {
    throw new ContractValidationError('--budget must be a positive integer');
  }

  const rt = createRuntime({
    rootDir,
    clock,
    ...(projectId !== undefined ? { defaultProjectId: projectId } : {}),
    ...(budgetTokens !== undefined ? { budgetProfile: { budgetTokens } } : {})
  });
  try {
    // Advance logical clock deterministically past the latest recorded_sim_time in
    // the ledger (not seq count: one tool-result writes two events sharing one
    // simulated timestamp) so each new CLI invocation starts strictly later without wall clock.
    let maxPriorMs = Number.NEGATIVE_INFINITY;
    for (const e of rt.eventLog.readAll()) {
      const ms = Date.parse(e.recorded_sim_time);
      if (ms > maxPriorMs) maxPriorMs = ms;
    }
    if (maxPriorMs !== Number.NEGATIVE_INFINITY && maxPriorMs >= clock.nowMs()) {
      clock.advance(maxPriorMs + 60000 - clock.nowMs());
    }
    switch (command) {
      case 'status':
        return { exitCode: 0, output: rt.getStateSummary() };
      case 'verify-replay': {
        const res = rt.verifyReplayConsistency();
        return { exitCode: res.consistent ? 0 : 1, output: res };
      }
      case 'rebuild': {
        const excludeDerivedBy = asArray(args.exclude);
        const out = rt.rebuildDerived({ excludeDerivedBy, apply: true });
        return {
          exitCode: 0,
          output: {
            hash: out.hash,
            goalHash: out.goalHash,
            eventsProcessed: out.eventsProcessed,
            journalAppliedCount: out.journalAppliedCount,
            excludedPrefixes: out.excludedPrefixes
          }
        };
      }
      case 'ledger-hash':
        return { exitCode: 0, output: { ledgerSha256: rt.getLedgerFileSha256(), lastSeq: rt.eventLog.getLastSeq() } };
      case 'ingest': {
        if (typeof args.text !== 'string' || args.text.trim().length === 0) {
          throw new ContractValidationError('ingest requires --text <text>');
        }
        const out = rt.pushTurn({
          text: args.text,
          ...(typeof args.kind === 'string' ? { kind: args.kind } : {}),
          ...(projectId !== undefined ? { projectId } : {}),
          ...(typeof args.source === 'string' ? { signal_source: args.source } : {}),
          ...(asArray(args.key).length > 0 ? { sparseKeys: asArray(args.key) } : {})
        });
        return {
          exitCode: 0,
          output: {
            eventId: out.event.id,
            seq: out.event.seq,
            kind: out.event.kind,
            trustTier: out.event.trustTier,
            cognitive_mode: out.event.cognitive_mode,
            encoding_gain: out.event.encoding_gain,
            status: out.state ? out.state.status : null,
            redactionCount: out.redactionCount
          }
        };
      }
      case 'tool-result': {
        const out = rt.onToolResult({
          ...(projectId !== undefined ? { projectId } : {}),
          ...(typeof args.command === 'string' ? { command: args.command } : {}),
          ...(args['exit-code'] !== undefined ? { exitCode: Number(args['exit-code']) } : {}),
          ...(typeof args.stdout === 'string' ? { stdout: args.stdout } : {}),
          ...(asArray(args['error-key']).length > 0 ? { errorSparseKeys: asArray(args['error-key']) } : {})
        });
        return {
          exitCode: 0,
          output: {
            isFailure: out.isFailure,
            outcomeEventId: out.outcomeEvent.id,
            stdoutEventId: out.stdoutEvent ? out.stdoutEvent.id : null,
            promotedIds: out.retroSummary ? out.retroSummary.promotedIds : [],
            reinforcedIds: out.reinforcedIds
          }
        };
      }
      case 'recall': {
        const query = typeof args.query === 'string' ? args.query : '';
        const limit = args.limit !== undefined ? Number(args.limit) : 20;
        const res = rt.recall({ query, limit, ...(projectId !== undefined ? { projectId } : {}) });
        return {
          exitCode: 0,
          output: {
            scope: res.scope,
            candidates: res.candidates.map((c) => ({
              eventId: c.eventId,
              seq: c.seq,
              status: c.status,
              trustTier: c.trustTier,
              score: c.score,
              content: c.content
            })),
            stats: {
              scopedPoolSize: res.stats.scopedPoolSize,
              prePruneCandidateCount: res.stats.prePruneCandidateCount,
              unresolvedConflictCount: res.stats.unresolvedConflictCount
            }
          }
        };
      }
      case 'compile': {
        const opts = {
          ...(typeof args.query === 'string' ? { query: args.query } : {}),
          ...(projectId !== undefined ? { projectId } : {}),
          ...(budgetTokens !== undefined ? { budgetProfile: { budgetTokens } } : {})
        };
        if (args.consumer === true) {
          const { frame, contextText } = rt.compileFrameForConsumer(opts);
          return { exitCode: 0, output: { tokenCount: frame.tokenCount, budgetTokens: budgetTokens || null, contextText } };
        }
        const frame = rt.compileFrame(opts);
        return { exitCode: 0, output: { tokenCount: frame.tokenCount, budgetTokens: frame.audit.budgetTokens, frameXml: frame.frameXml } };
      }
      default:
        return { exitCode: 2, output: `Unknown command '${command}'.\n\n${CLI_USAGE}` };
    }
  } finally {
    rt.close();
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  try {
    const { exitCode, output } = runCli(process.argv.slice(2));
    if (typeof output === 'string') {
      process.stdout.write(output.endsWith('\n') ? output : `${output}\n`);
    } else {
      process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    }
    process.exitCode = exitCode;
  } catch (err) {
    process.stderr.write(`[cli] error: ${err && err.message ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
}
