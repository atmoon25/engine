import { describe, it, expect } from 'vitest'
import { CoordinateMapper } from '../../src/normalize/coordinates.js'
import {
  normalizeBeginEvent, normalizeMoveEvent, normalizeCancelEvent, normalizeEndEvent,
} from '../../src/normalize/pointer-event.js'

const fakeCanvas = (): HTMLCanvasElement => ({
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
} as unknown as HTMLCanvasElement)

const fakeEvent = (overrides: Partial<PointerEvent> = {}): PointerEvent => ({
  pointerId: 1,
  pointerType: 'mouse',
  clientX: 10, clientY: 20,
  pressure: 0,
  timeStamp: 100,
  isPrimary: true,
  tiltX: 0, tiltY: 0,
  buttons: 1,
  type: 'pointerdown',
  width: 0, height: 0,
  ...overrides,
} as unknown as PointerEvent)

describe('normalize pointer events', () => {
  it('begin maps client coordinates through the canvas rect', () => {
    const mapper = new CoordinateMapper(fakeCanvas())
    const ev = normalizeBeginEvent(fakeEvent({ clientX: 25, clientY: 50 }), mapper)
    expect(ev.kind).toBe('begin')
    if (ev.kind === 'begin') {
      expect(ev.sample.x).toBe(25)
      expect(ev.sample.y).toBe(50)
      expect(ev.sample.phase).toBe('begin')
    }
  })

  it('mouse pressure default with buttons=1 is 1', () => {
    const mapper = new CoordinateMapper(fakeCanvas())
    const ev = normalizeBeginEvent(fakeEvent({ buttons: 1 }), mapper)
    if (ev.kind === 'begin') expect(ev.sample.pressure).toBe(1)
  })

  it('move expands a single coalesced event into one sample', () => {
    const mapper = new CoordinateMapper(fakeCanvas())
    const ev = normalizeMoveEvent(fakeEvent({ clientX: 30, clientY: 40, type: 'pointermove' }), mapper)
    if (ev.kind === 'move') {
      expect(ev.samples.length).toBe(1)
      expect(ev.samples[0]?.phase).toBe('move')
    }
  })

  it('end carries the end phase', () => {
    const mapper = new CoordinateMapper(fakeCanvas())
    const ev = normalizeEndEvent(fakeEvent({ type: 'pointerup' }), mapper)
    if (ev.kind === 'end') expect(ev.sample.phase).toBe('end')
  })

  it('cancel encodes pointer id and timestamp', () => {
    const ev = normalizeCancelEvent(fakeEvent({ pointerId: 7, timeStamp: 9 }))
    if (ev.kind === 'cancel') {
      expect(ev.pointerId).toBe(7)
      expect(ev.timestamp).toBe(9)
    }
  })

  it('propagates contactRadius onto normalized samples when browser reports size', () => {
    const mapper = new CoordinateMapper(fakeCanvas())
    const ev = normalizeBeginEvent(fakeEvent({ width: 40, height: 20, pointerType: 'touch' }), mapper)
    if (ev.kind === 'begin') {
      expect(ev.sample.contactRadius).toBe(20)
    }
  })

  it('omits contactRadius when browser reports no size', () => {
    const mapper = new CoordinateMapper(fakeCanvas())
    const ev = normalizeBeginEvent(fakeEvent({ width: 0, height: 0 }), mapper)
    if (ev.kind === 'begin') {
      expect(ev.sample.contactRadius).toBeUndefined()
    }
  })
})
