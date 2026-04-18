import type { NormalizedInputEvent, NormalizedInputSample, PointerType } from '@drawtopia/engine-core'
import type { CoordinateMapper } from './coordinates.js'
import { extractCoalescedSamples } from './coalesced.js'
import { computeContactRadius } from './contact-radius.js'

const pointerType = (raw: string): PointerType => {
  switch (raw) {
    case 'mouse': return 'mouse'
    case 'pen': return 'pen'
    case 'touch': return 'touch'
    default: return 'unknown'
  }
}

const pressureFor = (event: PointerEvent): number => {
  if (event.pointerType === 'mouse') {
    if (event.buttons === 0 && event.type !== 'pointerup' && event.type !== 'pointerdown') return 0
    return 1
  }
  if (event.pressure > 0 && Number.isFinite(event.pressure)) return event.pressure
  return 0.5
}

const sampleFromEvent = (
  event: PointerEvent,
  mapper: CoordinateMapper,
  phase: 'begin' | 'move' | 'end',
): NormalizedInputSample => {
  const doc = mapper.toDocument({ clientX: event.clientX, clientY: event.clientY })
  const radius = computeContactRadius(event)
  const sample: NormalizedInputSample = {
    pointerId: event.pointerId,
    pointerType: pointerType(event.pointerType ?? 'unknown'),
    phase,
    x: doc.x, y: doc.y,
    timestamp: event.timeStamp,
    pressure: pressureFor(event),
    tiltX: event.tiltX ?? 0,
    tiltY: event.tiltY ?? 0,
    isPrimary: event.isPrimary,
    ...(radius !== undefined ? { contactRadius: radius } : {}),
  }
  return sample
}

export const normalizeBeginEvent = (event: PointerEvent, mapper: CoordinateMapper): NormalizedInputEvent => ({
  kind: 'begin', sample: sampleFromEvent(event, mapper, 'begin'),
})

export const normalizeMoveEvent = (event: PointerEvent, mapper: CoordinateMapper): NormalizedInputEvent => {
  const events = extractCoalescedSamples(event)
  const samples = events.map(e => sampleFromEvent(e, mapper, 'move'))
  return { kind: 'move', samples }
}

export const normalizeEndEvent = (event: PointerEvent, mapper: CoordinateMapper): NormalizedInputEvent => ({
  kind: 'end', sample: sampleFromEvent(event, mapper, 'end'),
})

export const normalizeCancelEvent = (event: PointerEvent): NormalizedInputEvent => ({
  kind: 'cancel', pointerId: event.pointerId, timestamp: event.timeStamp,
})
