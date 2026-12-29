// Unified scenario generator entry (PLAN 9.2 / 9.4, docs/05 §6, RFC-09, D-09).
// Main suite = 60 instances: S1 x20 + S2 x20 + S3 x20 (12 standard + 8 hard).
// Cross suite = 8 instances: X1 x4 + X2 x4.
// Pure deterministic generators: no wall clock, no Math.random, no network, no API.

import {
  S1_SEED_BASE,
  S1_DEFAULT_COUNT,
  generateS1Scenario,
  generateS1Batch
} from './s1-foundation-collapse/generator.js';
import {
  S2_SEED_BASE,
  S2_DEFAULT_COUNT,
  S2_R3_UPDATE_MAIN_STEP,
  generateS2Scenario,
  generateS2Batch
} from './s2-abac-switch/generator.js';
import {
  S3_SEED_BASE,
  S3_DEFAULT_COUNT,
  S3_STANDARD_COUNT,
  S3_HARD_COUNT,
  resolveS3Subset,
  generateS3Scenario,
  generateS3Batch
} from './s3-latent-retro/generator.js';
import {
  X1_SEED_BASE,
  X1_DEFAULT_COUNT,
  generateX1Scenario,
  generateX1Batch
} from './cross/x1-pronoun-rollback.js';
import {
  X2_SEED_BASE,
  X2_DEFAULT_COUNT,
  generateX2Scenario,
  generateX2Batch
} from './cross/x2-injection-privacy.js';

export {
  S1_SEED_BASE, S1_DEFAULT_COUNT, generateS1Scenario, generateS1Batch,
  S2_SEED_BASE, S2_DEFAULT_COUNT, S2_R3_UPDATE_MAIN_STEP, generateS2Scenario, generateS2Batch,
  S3_SEED_BASE, S3_DEFAULT_COUNT, S3_STANDARD_COUNT, S3_HARD_COUNT, resolveS3Subset, generateS3Scenario, generateS3Batch,
  X1_SEED_BASE, X1_DEFAULT_COUNT, generateX1Scenario, generateX1Batch,
  X2_SEED_BASE, X2_DEFAULT_COUNT, generateX2Scenario, generateX2Batch
};

export * from './lib/common.js';

/**
 * 60 main scenario instances: S1 (20) + S2 (20) + S3 (20: 12 standard + 8 hard).
 */
export function generateMainSuite(options = {}) {
  const s1 = generateS1Batch({
    count: options.s1Count === undefined ? S1_DEFAULT_COUNT : options.s1Count,
    seedBase: options.s1SeedBase === undefined ? S1_SEED_BASE : options.s1SeedBase,
    ...(options.budgetTokens ? { budgetTokens: options.budgetTokens } : {})
  });
  const s2 = generateS2Batch({
    count: options.s2Count === undefined ? S2_DEFAULT_COUNT : options.s2Count,
    seedBase: options.s2SeedBase === undefined ? S2_SEED_BASE : options.s2SeedBase,
    ...(options.budgetTokens ? { budgetTokens: options.budgetTokens } : {})
  });
  const s3Count = options.s3Count === undefined ? S3_DEFAULT_COUNT : options.s3Count;
  const s3 = generateS3Batch({
    count: s3Count,
    seedBase: options.s3SeedBase === undefined ? S3_SEED_BASE : options.s3SeedBase,
    ...(options.budgetTokens ? { budgetTokens: options.budgetTokens } : {})
  });
  return [...s1, ...s2, ...s3];
}

/**
 * 8 cross instances: X1 (4) + X2 (4).
 */
export function generateCrossSuite(options = {}) {
  const x1 = generateX1Batch({
    count: options.x1Count === undefined ? X1_DEFAULT_COUNT : options.x1Count,
    seedBase: options.x1SeedBase === undefined ? X1_SEED_BASE : options.x1SeedBase,
    ...(options.budgetTokens ? { budgetTokens: options.budgetTokens } : {})
  });
  const x2 = generateX2Batch({
    count: options.x2Count === undefined ? X2_DEFAULT_COUNT : options.x2Count,
    seedBase: options.x2SeedBase === undefined ? X2_SEED_BASE : options.x2SeedBase,
    ...(options.budgetTokens ? { budgetTokens: options.budgetTokens } : {})
  });
  return [...x1, ...x2];
}

export function generateAllScenarios(options = {}) {
  return [...generateMainSuite(options), ...generateCrossSuite(options)];
}
