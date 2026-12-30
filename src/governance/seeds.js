// Seed-pool registry for E (eval) dimension isolation. Pools are disjoint:
// gate01 (default 68-instance selfcheck / gate 0.1), router diagnostic pool,
// structure-ablation independent pool, semantic-bridge independent pool,
// dual-view independent pool (architecture v2/v3), plus v3 additions:
// source-immune (sleep contamination / latent injection), spacing-compaction
// (long-horizon spacing and consolidation) and procedural-habit (skill
// acquisition vs habit reversal). Never tune on an eval pool.

import { ContractValidationError } from '../errors.js';

export const SEED_POOL_SCHEMA = 'seed-pool/v1';

export const GATE01_SEED_POOL = Object.freeze({
  id: 'gate01',
  s1: 10100,
  s2: 20200,
  s3: 30300,
  x1: 40400,
  x2: 40500
});

export const ROUTER_DIAGNOSTIC_SEED_POOL = Object.freeze({
  id: 'router-diagnostic',
  s1: 11000,
  s2: 21000,
  s3: 31000,
  x1: 41000,
  x2: 41100
});

export const STRUCTURE_ABLATION_SEED_POOL = Object.freeze({
  id: 'structure-ablation',
  s1: 12000,
  s2: 22000,
  s3: 32000,
  x1: 42000,
  x2: 42100
});

export const SEMANTIC_BRIDGE_SEED_POOL = Object.freeze({
  id: 'semantic-bridge',
  s1: 13000,
  s2: 23000,
  s3: 33000,
  x1: 43000,
  x2: 43100
});

export const DUAL_VIEW_SEED_POOL = Object.freeze({
  id: 'dual-view',
  s1: 14000,
  s2: 24000,
  s3: 34000,
  x1: 44000,
  x2: 44100
});

export const SOURCE_IMMUNE_SEED_POOL = Object.freeze({
  id: 'source-immune',
  s1: 15000,
  s2: 25000,
  s3: 35000,
  x1: 45000,
  x2: 45100
});

export const SPACING_COMPACTION_SEED_POOL = Object.freeze({
  id: 'spacing-compaction',
  s1: 16000,
  s2: 26000,
  s3: 36000,
  x1: 46000,
  x2: 46100
});

export const PROCEDURAL_HABIT_SEED_POOL = Object.freeze({
  id: 'procedural-habit',
  s1: 17000,
  s2: 27000,
  s3: 37000,
  x1: 47000,
  x2: 47100
});

export function assertSeedPoolsDisjoint(...pools) {
  const seen = new Map();
  for (const pool of pools) {
    if (!pool || typeof pool !== 'object') throw new ContractValidationError('seed pool must be an object');
    for (const family of ['s1', 's2', 's3', 'x1', 'x2']) {
      const base = pool[family];
      if (!Number.isSafeInteger(base)) throw new ContractValidationError(`seed pool ${pool.id || '?'} missing integer ${family}`);
      if (seen.has(base)) {
        throw new ContractValidationError(`seed base ${base} reused by ${seen.get(base)} and ${pool.id || '?'} (${family})`);
      }
      seen.set(base, pool.id || '?');
    }
  }
  return true;
}
