import { describe, it, expect } from 'vitest'
import { ViewportController } from '../../src/viewport/controller.js'

describe('ViewportController.getVisibleDocumentRect', () => {
  it('matches document bounds after zoom_to_fit', () => {
    const v = new ViewportController({ width: 100, height: 50 }, { width: 400, height: 400 })
    v.apply({ kind: 'zoom_to_fit' })
    const r = v.getVisibleDocumentRect()
    // Document fits entirely — visible rect should cover at least the doc.
    expect(r.x).toBeLessThanOrEqual(0)
    expect(r.y).toBeLessThanOrEqual(0)
    expect(r.x + r.width).toBeGreaterThanOrEqual(100)
    expect(r.y + r.height).toBeGreaterThanOrEqual(50)
  })

  it('tightens under zoom-in', () => {
    const v = new ViewportController({ width: 1000, height: 1000 }, { width: 400, height: 400 })
    v.apply({ kind: 'zoom_to', scale: 2 })
    const r = v.getVisibleDocumentRect()
    // Viewport 400x400 at scale 2 sees 200x200 of document.
    expect(r.width).toBeCloseTo(200, 4)
    expect(r.height).toBeCloseTo(200, 4)
  })
})
