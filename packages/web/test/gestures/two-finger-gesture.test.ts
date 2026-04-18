import { describe, it, expect } from 'vitest'
import { TwoFingerGesture } from '../../src/gestures/two-finger-gesture.js'
import type { CameraIntent } from '@drawtopia/engine-core'

describe('TwoFingerGesture', () => {
  it('emits zoom_by when fingers spread', () => {
    const intents: CameraIntent[] = []
    const g = new TwoFingerGesture(i => intents.push(i))
    g.pointerDown(1, 0, 0)
    g.pointerDown(2, 10, 0)
    g.pointerMove(2, 20, 0)
    const zoom = intents.find(i => i.kind === 'zoom_by')
    expect(zoom).toBeDefined()
    if (zoom?.kind === 'zoom_by') {
      expect(zoom.factor).toBeCloseTo(2, 3)
    }
  })

  it('emits pan_by accumulating to the midpoint shift', () => {
    const intents: CameraIntent[] = []
    const g = new TwoFingerGesture(i => intents.push(i))
    g.pointerDown(1, 0, 0)
    g.pointerDown(2, 10, 0)
    g.pointerMove(1, 5, 5)
    g.pointerMove(2, 15, 5)
    let dy = 0
    for (const i of intents) if (i.kind === 'pan_by') dy += i.dy
    expect(dy).toBeCloseTo(5, 3)
  })

  it('clears state when a finger lifts', () => {
    const g = new TwoFingerGesture(() => {})
    g.pointerDown(1, 0, 0)
    g.pointerDown(2, 10, 0)
    g.pointerUp(1)
    expect(g.activeCount()).toBe(1)
    g.pointerUp(2)
    expect(g.activeCount()).toBe(0)
  })
})
