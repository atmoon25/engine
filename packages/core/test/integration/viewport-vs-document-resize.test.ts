import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'

describe('viewport vs document resize', () => {
  it('changing viewport size does not mutate document size', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({ id: documentId('d'), name: 'D', size: { width: 100, height: 200 }, background: 'transparent' })
    engine.setViewportSize({ width: 800, height: 600 }, 2)
    const snap = engine.getSnapshot()!
    expect(snap.size).toEqual({ width: 100, height: 200 })
    expect(engine.getViewport().devicePixelRatio).toBe(2)
  })
})
