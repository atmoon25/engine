/**
 * Substrate definition validation utilities.
 *
 * Range-checks all numeric fields in a SubstrateDefinition and ensures
 * the ID matches the expected pattern. Returns EngineResult-compatible
 * shapes so the validation integrates cleanly with engine operations.
 */

import type { SubstrateDefinition } from '../types/substrate.js'
import { SUBSTRATE_PRESET_IDS } from '../types/substrate.js'

// =============================================================================
// Result types (inline to avoid circular deps with engine result types)
// =============================================================================

interface ValidationResult {
  readonly ok: boolean
  readonly error?: string
}

const valid = (): ValidationResult => ({ ok: true })

const invalid = (msg: string): ValidationResult => ({ ok: false, error: msg })

// =============================================================================
// Range helpers
// =============================================================================

const checkRange = (
  value: number,
  min: number,
  max: number,
  field: string,
): string | null => {
  if (!Number.isFinite(value)) {
    return `${field}: must be a finite number (got ${value})`
  }
  if (value < min || value > max) {
    return `${field}: must be between ${min} and ${max} (got ${value})`
  }
  return null
}

const checkInt = (
  value: number,
  min: number,
  max: number,
  field: string,
): string | null => {
  const r = checkRange(value, min, max, field)
  if (r) return r
  if (Math.floor(value) !== value) {
    return `${field}: must be an integer (got ${value})`
  }
  return null
}

// =============================================================================
// Validators
// =============================================================================

/**
 * Validate a SubstrateChannelConfig.
 * Returns null on success, or an error message string on failure.
 */
export const validateChannelConfig = (
  config: unknown,
  channelName: string,
): string | null => {
  if (!config || typeof config !== 'object') {
    return `channel.${channelName}: must be an object`
  }
  const c = config as Record<string, unknown>

  const octErr = checkInt(c.octaves as number, 1, 8, `channel.${channelName}.octaves`)
  if (octErr) return octErr

  const fbErr = checkRange(c.frequencyBase as number, 0.5, 16, `channel.${channelName}.frequencyBase`)
  if (fbErr) return fbErr

  const peErr = checkRange(c.persistence as number, 0.1, 1, `channel.${channelName}.persistence`)
  if (peErr) return peErr

  const laErr = checkRange(c.lacunarity as number, 1.5, 3, `channel.${channelName}.lacunarity`)
  if (laErr) return laErr

  const drErr = checkRange(c.domainRotation as number, 0, Math.PI * 2, `channel.${channelName}.domainRotation`)
  if (drErr) return drErr

  const coErr = checkRange(c.contrast as number, 0, 1, `channel.${channelName}.contrast`)
  if (coErr) return coErr

  const ofErr = checkRange(c.offset as number, -0.5, 0.5, `channel.${channelName}.offset`)
  if (ofErr) return ofErr

  return null
}

/**
 * Validate a SubstrateVisualParams.
 * Returns null on success, or an error message string on failure.
 */
export const validateVisualParams = (
  visual: unknown,
): string | null => {
  if (!visual || typeof visual !== 'object') {
    return 'visual: must be an object'
  }
  const v = visual as Record<string, unknown>

  // baseColor: RGB tuple
  const bc = v.baseColor
  if (!Array.isArray(bc) || bc.length !== 3) {
    return 'visual.baseColor: must be an array of 3 numbers'
  }
  for (let i = 0; i < 3; i++) {
    const cErr = checkRange(bc[i] as number, 0, 1, `visual.baseColor[${i}]`)
    if (cErr) return cErr
  }

  const hsErr = checkRange(v.heightStrength as number, 0, 1, 'visual.heightStrength')
  if (hsErr) return hsErr

  const fsErr = checkRange(v.fiberScale as number, 0.1, 20, 'visual.fiberScale')
  if (fsErr) return fsErr

  const fstrErr = checkRange(v.fiberStrength as number, 0, 1, 'visual.fiberStrength')
  if (fstrErr) return fstrErr

  const waErr = checkRange(v.warmth as number, 0, 1, 'visual.warmth')
  if (waErr) return waErr

  return null
}

/**
 * Validate a complete SubstrateDefinition.
 * Returns { ok: true } on success, or { ok: false, error: string } on failure.
 */
export const validateSubstrateDefinition = (
  def: unknown,
): ValidationResult => {
  if (!def || typeof def !== 'object') {
    return invalid('definition: must be a SubstrateDefinition object')
  }
  const d = def as Record<string, unknown>

  // id validation
  if (typeof d.id !== 'string' || d.id.length === 0) {
    return invalid('id: must be a non-empty string')
  }
  if (!/^[a-z][a-z0-9-]*$/.test(d.id)) {
    return invalid(`id: must match pattern [a-z][a-z0-9-]* (got '${String(d.id)}')`)
  }

  // name validation
  if (typeof d.name !== 'string' || d.name.length === 0) {
    return invalid('name: must be a non-empty string')
  }

  // tileSize validation
  const tsErr = checkInt(d.tileSize as number, 256, 4096, 'tileSize')
  if (tsErr) return invalid(tsErr)

  // legacy validation
  if (typeof d.legacy !== 'boolean') {
    return invalid('legacy: must be a boolean')
  }

  // Visual params
  const visErr = validateVisualParams(d.visual)
  if (visErr) return invalid(visErr)

  // Channel configs
  const channels = d.channel as Record<string, unknown> | undefined
  if (!channels || typeof channels !== 'object') {
    return invalid('channel: must be an object with height/absorbency/tooth/weave')
  }

  for (const chName of ['height', 'absorbency', 'tooth', 'weave']) {
    const chErr = validateChannelConfig(channels[chName], chName)
    if (chErr) return invalid(chErr)
  }

  // Ensure at least one channel has octaves > 0
  const hasActiveChannel = ['height', 'absorbency', 'tooth', 'weave'].some(ch => {
    const cfg = channels[ch] as Record<string, unknown> | undefined
    return cfg && (cfg.octaves as number) > 0
  })
  if (!hasActiveChannel) {
    return invalid('at least one channel must have octaves > 0')
  }

  return valid()
}
