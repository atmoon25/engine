import type { NormalizedInputEvent, NormalizedInputSample } from '../types/input.js'

export const flattenMoveSamples = (event: NormalizedInputEvent): readonly NormalizedInputSample[] => {
  switch (event.kind) {
    case 'begin': return [event.sample]
    case 'move': return event.samples
    case 'end': return [event.sample]
    case 'cancel': return []
  }
}
