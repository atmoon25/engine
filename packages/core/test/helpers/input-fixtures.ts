import type { NormalizedInputEvent, NormalizedInputSample } from '../../src/types/input.js'

export const buildSample = (overrides: Partial<NormalizedInputSample> = {}): NormalizedInputSample => ({
  pointerId: 1,
  pointerType: 'mouse',
  phase: 'move',
  x: 0, y: 0,
  timestamp: 0,
  pressure: 0.5,
  tiltX: 0, tiltY: 0,
  isPrimary: true,
  ...overrides,
})

export const beginEvent = (x: number, y: number, t = 0): NormalizedInputEvent => ({
  kind: 'begin',
  sample: buildSample({ phase: 'begin', x, y, timestamp: t }),
})

export const moveEvent = (samples: { x: number; y: number; t: number }[]): NormalizedInputEvent => ({
  kind: 'move',
  samples: samples.map(s => buildSample({ phase: 'move', x: s.x, y: s.y, timestamp: s.t })),
})

export const endEvent = (x: number, y: number, t = 0): NormalizedInputEvent => ({
  kind: 'end',
  sample: buildSample({ phase: 'end', x, y, timestamp: t }),
})
