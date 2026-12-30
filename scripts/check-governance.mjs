#!/usr/bin/env node
// Governance self-check: validate profiles, seed-pool isolation, experiment
// registry and L/D/K/E run manifest construction. Deterministic; no network.

import {
  loadArmProfiles,
  profileToArmSpec
} from '../src/governance/profiles.js';
import {
  buildRunManifest,
  validateRunManifest,
  formatManifestShort
} from '../src/governance/versioning.js';
import {
  GATE01_SEED_POOL,
  ROUTER_DIAGNOSTIC_SEED_POOL,
  STRUCTURE_ABLATION_SEED_POOL,
  SEMANTIC_BRIDGE_SEED_POOL,
  DUAL_VIEW_SEED_POOL,
  SOURCE_IMMUNE_SEED_POOL,
  SPACING_COMPACTION_SEED_POOL,
  PROCEDURAL_HABIT_SEED_POOL,
  assertSeedPoolsDisjoint
} from '../src/governance/seeds.js';
import { listExperiments } from '../src/governance/experiments.js';

const profiles = loadArmProfiles();
const armIds = Object.keys(profiles.byArmId).sort();
const manifest = buildRunManifest({
  milestone: 'M0.1.6-0',
  arms: armIds.map((id) => profileToArmSpec(profiles.byArmId[id])),
  evalSpec: { routerMode: 'auto', routerRuleSet: 'v2', budgetTokens: 4096, nativeWindowTokens: 32768 },
  seedPool: GATE01_SEED_POOL,
  modelClient: { name: 'governance-check', kind: 'mock', version: '0.1.6-0' }
});
validateRunManifest(manifest);
assertSeedPoolsDisjoint(
  GATE01_SEED_POOL,
  ROUTER_DIAGNOSTIC_SEED_POOL,
  STRUCTURE_ABLATION_SEED_POOL,
  SEMANTIC_BRIDGE_SEED_POOL,
  DUAL_VIEW_SEED_POOL,
  SOURCE_IMMUNE_SEED_POOL,
  SPACING_COMPACTION_SEED_POOL,
  PROCEDURAL_HABIT_SEED_POOL
);

console.log(`[governance] profiles=${profiles.files.length} (${armIds.join(', ')})`);
console.log(`[governance] experiments=${listExperiments().length}`);
console.log('[governance] seed pools disjoint: gate01 / router-diagnostic / structure-ablation / semantic-bridge / dual-view / source-immune / spacing-compaction / procedural-habit');
console.log(`[governance] manifest: ${formatManifestShort(manifest)}`);
