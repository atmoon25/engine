import type { NormalizedInputEvent, NormalizedInputSample } from '../types/input.js'
import type { EngineResult } from '../types/result.js'
import { err, ok } from '../util/result.js'

const validatePhase = (sample: NormalizedInputSample): boolean =>
  sample.phase === 'begin' || sample.phase === 'move' || sample.phase === 'end' || sample.phase === 'cancel'

const validateSample = (s: NormalizedInputSample): string | null => {
  if (!Number.isFinite(s.x) || !Number.isFinite(s.y)) return 'sample.x/y must be finite'
  if (!Number.isFinite(s.timestamp)) return 'sample.timestamp must be finite'
  if (!Number.isFinite(s.pressure)) return 'sample.pressure must be finite'
  if (!validatePhase(s)) return `unknown phase: ${s.phase}`
  return null
}

export const validateInputEvent = (
  prev: NormalizedInputEvent | null,
  next: NormalizedInputEvent,
): EngineResult<NormalizedInputEvent> => {
  switch (next.kind) {
    case 'begin': {
      const reason = validateSample(next.sample)
      if (reason) return err('invalid_argument', reason)
      if (next.sample.phase !== 'begin') return err('invalid_argument', 'begin event sample must have phase=begin')
      return ok(next)
    }
    case 'move': {
      if (!Array.isArray(next.samples) || next.samples.length === 0) {
        return err('invalid_argument', 'move event must include at least one sample')
      }
      let prevTimestamp = -Infinity
      if (prev?.kind === 'begin') prevTimestamp = prev.sample.timestamp
      else if (prev?.kind === 'move') prevTimestamp = prev.samples[prev.samples.length - 1]?.timestamp ?? -Infinity
      for (const sample of next.samples) {
        const reason = validateSample(sample)
        if (reason) return err('invalid_argument', reason)
        if (sample.phase !== 'move') return err('invalid_argument', 'move samples must have phase=move')
        if (sample.timestamp < prevTimestamp) {
          return err('invalid_argument', 'move samples must be monotonic in time')
        }
        prevTimestamp = sample.timestamp
      }
      return ok(next)
    }
    case 'end': {
      const reason = validateSample(next.sample)
      if (reason) return err('invalid_argument', reason)
      if (next.sample.phase !== 'end') return err('invalid_argument', 'end event sample must have phase=end')
      return ok(next)
    }
    case 'cancel': {
      if (!Number.isFinite(next.timestamp)) return err('invalid_argument', 'cancel timestamp must be finite')
      return ok(next)
    }
  }
}
