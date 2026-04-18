import type { BrushDefinition } from '../types/brush.js'
import type { EngineResult } from '../types/result.js'
import { err, ok } from '../util/result.js'

const isFiniteNumber = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n)

const inRange = (n: number, lo: number, hi: number): boolean => n >= lo && n <= hi

export const validateBrushDefinition = (def: BrushDefinition): EngineResult<BrushDefinition> => {
  if (!def || typeof def !== 'object') {
    return err('invalid_argument', 'BrushDefinition must be an object')
  }
  if (typeof def.id !== 'string' || def.id.length === 0) {
    return err('invalid_argument', 'BrushDefinition.id must be a non-empty string')
  }
  if (typeof def.name !== 'string' || def.name.length === 0) {
    return err('invalid_argument', 'BrushDefinition.name must be a non-empty string')
  }
  if (!def.stamp || !isFiniteNumber(def.stamp.size) || def.stamp.size <= 0) {
    return err('invalid_argument', 'brush.stamp.size must be a positive number')
  }
  if (!isFiniteNumber(def.stamp.opacity) || !inRange(def.stamp.opacity, 0, 1)) {
    return err('invalid_argument', 'brush.stamp.opacity must be in [0,1]')
  }
  if (!def.path || !def.path.spacing || !def.path.smoothing) {
    return err('invalid_argument', 'brush.path.spacing and brush.path.smoothing required')
  }
  const sp = def.path.spacing
  if (!isFiniteNumber(sp.base) || sp.base <= 0) {
    return err('invalid_argument', 'brush.path.spacing.base must be > 0')
  }
  if (!isFiniteNumber(sp.minDistance) || sp.minDistance < 0) {
    return err('invalid_argument', 'brush.path.spacing.minDistance must be >= 0')
  }
  const sm = def.path.smoothing
  const validModes = ['none', 'ema', 'catmull', 'bezier', 'hybrid']
  if (!validModes.includes(sm.mode)) {
    return err('invalid_argument', `brush.path.smoothing.mode must be one of ${validModes.join(', ')}`)
  }
  if (!def.shape || typeof def.shape.kind !== 'string') {
    return err('invalid_argument', 'brush.shape.kind required')
  }
  return ok(def)
}
