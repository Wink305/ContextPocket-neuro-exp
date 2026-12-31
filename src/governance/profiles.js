// Declarative arm profile manifests (profiles/*.json) for the Chronicle-Matrix
// governance model. A profile declares the arm's runtime switches, module list
// and derived config; D fingerprint is computed from the profile, not hardcoded.
// Trunk (Neuro-Exp) keeps every experimental switch off.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContractValidationError } from '../errors.js';
import { DEFAULT_KERNEL_REQUIREMENT, evaluateCapabilityNegotiation } from './versioning.js';

export const ARM_PROFILE_SCHEMA = 'arm-profile/v1';
export const PROFILES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../profiles');

const PROFILE_KEYS = new Set([
  'schema', 'id', 'armId', 'kind', 'expId', 'description', 'requiresKernel',
  'runtime', 'modules', 'derivedConfig'
]);
const RUNTIME_KEYS = new Set([
  'gateEnabled', 'fokEnabled', 'retroPromoterEnabled', 'openEffectPromoterEnabled',
  'cueAnchorEnabled', 'reconsolidateEnabled', 'dirtyBitEnabled',
  'structuralBridgeEnabled', 'encodingSpecificityEnabled', 'onlineWriteSideEnabled'
]);
const MODULE_KEYS = new Set(['name', 'version', 'params']);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function checkKeys(obj, allowed, label) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) throw new ContractValidationError(`${label}: unknown field '${key}'`);
  }
}

export function validateArmProfile(profile) {
  if (!isPlainObject(profile)) throw new ContractValidationError('arm profile must be a plain object');
  checkKeys(profile, PROFILE_KEYS, 'profile');
  if (profile.schema !== ARM_PROFILE_SCHEMA) {
    throw new ContractValidationError(`profile.schema must be '${ARM_PROFILE_SCHEMA}'`);
  }
  if (typeof profile.id !== 'string' || profile.id.length === 0) throw new ContractValidationError('profile.id must be a non-empty string');
  if (typeof profile.armId !== 'string' || profile.armId.length === 0) throw new ContractValidationError('profile.armId must be a non-empty string');
  if (!['trunk', 'experiment'].includes(profile.kind)) throw new ContractValidationError(`profile.kind must be trunk or experiment`);
  if (profile.expId !== null && (typeof profile.expId !== 'string' || !/^EXP-\d{2}$/.test(profile.expId))) {
    throw new ContractValidationError('profile.expId must be null or EXP-xx');
  }
  if (profile.kind === 'trunk' && profile.expId !== null) {
    throw new ContractValidationError('trunk profile must not reference an EXP id');
  }
  if (profile.kind === 'experiment' && profile.expId === null) {
    throw new ContractValidationError('experiment profile must reference an EXP id');
  }
  if (typeof profile.description !== 'string' || profile.description.length === 0) {
    throw new ContractValidationError('profile.description must be a non-empty string');
  }
  const requiresKernel = profile.requiresKernel === undefined ? DEFAULT_KERNEL_REQUIREMENT : profile.requiresKernel;
  const negotiation = evaluateCapabilityNegotiation({ requiresKernel });
  if (!negotiation.ok) throw new ContractValidationError(negotiation.reason);

  if (!isPlainObject(profile.runtime)) throw new ContractValidationError('profile.runtime must be a plain object');
  checkKeys(profile.runtime, RUNTIME_KEYS, 'profile.runtime');
  for (const [key, value] of Object.entries(profile.runtime)) {
    if (typeof value !== 'boolean') throw new ContractValidationError(`profile.runtime.${key} must be a boolean`);
  }
  if (profile.kind === 'trunk') {
    for (const key of ['gateEnabled', 'fokEnabled', 'openEffectPromoterEnabled', 'cueAnchorEnabled', 'reconsolidateEnabled', 'structuralBridgeEnabled', 'encodingSpecificityEnabled', 'onlineWriteSideEnabled']) {
      if (profile.runtime[key] === true) throw new ContractValidationError(`trunk profile must keep ${key}=false`);
    }
  }

  if (!Array.isArray(profile.modules)) throw new ContractValidationError('profile.modules must be an array');
  for (let i = 0; i < profile.modules.length; i += 1) {
    const m = profile.modules[i];
    if (!isPlainObject(m)) throw new ContractValidationError(`profile.modules[${i}] must be a plain object`);
    checkKeys(m, MODULE_KEYS, `profile.modules[${i}]`);
    if (typeof m.name !== 'string' || m.name.length === 0) throw new ContractValidationError(`profile.modules[${i}].name must be non-empty`);
    if (typeof m.version !== 'string' || m.version.length === 0) throw new ContractValidationError(`profile.modules[${i}].version must be non-empty`);
    if (m.params !== undefined && !isPlainObject(m.params)) throw new ContractValidationError(`profile.modules[${i}].params must be a plain object`);
  }

  if (!isPlainObject(profile.derivedConfig)) throw new ContractValidationError('profile.derivedConfig must be a plain object');
  return true;
}

export function loadArmProfiles(profilesDir = PROFILES_DIR) {
  const files = fs.readdirSync(profilesDir).filter((f) => f.endsWith('.json')).sort();
  const byArmId = {};
  const byId = {};
  for (const file of files) {
    const fullPath = path.join(profilesDir, file);
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    } catch (err) {
      throw new ContractValidationError(`invalid JSON in profile ${file}: ${err.message}`);
    }
    validateArmProfile(parsed);
    if (byArmId[parsed.armId]) throw new ContractValidationError(`duplicate profile armId '${parsed.armId}'`);
    if (byId[parsed.id]) throw new ContractValidationError(`duplicate profile id '${parsed.id}'`);
    byArmId[parsed.armId] = parsed;
    byId[parsed.id] = parsed;
  }
  return { byArmId, byId, files };
}

export function getArmProfile(armId, profilesDir = PROFILES_DIR) {
  const { byArmId } = loadArmProfiles(profilesDir);
  return byArmId[armId] || null;
}

export function profileToRuntimeOptions(profile) {
  validateArmProfile(profile);
  const r = profile.runtime;
  return Object.freeze({
    gateEnabled: r.gateEnabled === true,
    fokEnabled: r.fokEnabled === true,
    retroPromoterEnabled: r.retroPromoterEnabled !== false,
    openEffectPromoterEnabled: r.openEffectPromoterEnabled === true,
    cueAnchorEnabled: r.cueAnchorEnabled === true,
    reconsolidateEnabled: r.reconsolidateEnabled === true,
    dirtyBitEnabled: r.dirtyBitEnabled !== false,
    structuralBridgeEnabled: r.structuralBridgeEnabled === true,
    encodingSpecificityEnabled: r.encodingSpecificityEnabled === true,
    onlineWriteSideEnabled: r.onlineWriteSideEnabled === true
  });
}

export function profileToRuntimeFlags(profile) {
  const r = profile.runtime;
  return Object.freeze({
    gateEnabled: r.gateEnabled === true,
    fokEnabled: r.fokEnabled === true,
    retroPromoterEnabled: r.retroPromoterEnabled !== false,
    openEffectPromoterEnabled: r.openEffectPromoterEnabled === true,
    cueAnchorEnabled: r.cueAnchorEnabled === true,
    reconsolidateEnabled: r.reconsolidateEnabled === true,
    ...(r.structuralBridgeEnabled === true ? { structuralBridgeEnabled: true } : {}),
    ...(r.encodingSpecificityEnabled === true ? { encodingSpecificityEnabled: true } : {}),
    ...(r.onlineWriteSideEnabled === true ? { onlineWriteSideEnabled: true } : {})
  });
}

export function profileToArmSpec(profile) {
  validateArmProfile(profile);
  return Object.freeze({
    armId: profile.armId,
    modules: profile.modules,
    derivedConfig: profile.derivedConfig,
    runtimeFlags: profileToRuntimeFlags(profile),
    vectorProvider: null
  });
}
