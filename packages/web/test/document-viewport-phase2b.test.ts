import { describe, it, expect } from 'vitest'
import {
  screenToDocumentPoint,
  documentToScreenPoint,
  zoomAtScreenPoint,
  panByScreenDelta,
  actualSizeView,
  restorePreviousView,
  clampCamera,
  fitDocumentToViewport,
  fromEngineViewport,
  createViewportState,
  isScreenPointInsideDocument,
} from '@drawtopia/engine-web'

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const doc100 = { width: 100, height: 100 }
const vp200 = { height: 200, width: 200 }

const engineViewport = (overrides: {
  translation?: { x: number; y: number }
  scale?: number
  rotation?: number
  viewportSize?: { width: number; height: number }
  documentSize?: { width: number; height: number }
  mirrorX?: boolean
} = {}) => {
  const base: Record<string, unknown> = {
    translation: { x: 0, y: 0 },
    scale: 1,
    rotation: 0,
    viewportSize: { width: 200, height: 200 },
    documentSize: { width: 100, height: 100 },
  }
  if ('mirrorX' in overrides) base.mirrorX = overrides.mirrorX
  return { ...base, ...overrides } as {
    translation: { x: number; y: number }
    scale: number
    rotation: number
    viewportSize: { width: number; height: number }
    documentSize: { width: number; height: number }
    mirrorX?: boolean
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Phase 2B: rotation in screenToDocumentPoint
// ─────────────────────────────────────────────────────────────────────────────

describe('screenToDocumentPoint with rotation', () => {

  it('maps correctly with rotation=0', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: 0, scale: 1, translation: { x: 0, y: 0 } }))
    const doc = screenToDocumentPoint({ x: 50, y: 50 }, ev)
    expect(doc.x).toBeCloseTo(50, 6)
    expect(doc.y).toBeCloseTo(50, 6)
  })

  it('maps correctly with rotation=π/2', () => {
    // Rotation 90° around origin: screen (0,100) → doc (100,0)
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 2, scale: 1, translation: { x: 0, y: 0 } }))
    const doc = screenToDocumentPoint({ x: 0, y: 100 }, ev)
    expect(doc.x).toBeCloseTo(100, 6)
    expect(doc.y).toBeCloseTo(0, 6)
  })

  it('maps correctly with rotation + translation + scale', () => {
    const ev = fromEngineViewport(engineViewport({
      rotation: Math.PI / 4,
      scale: 2,
      translation: { x: 20, y: 30 },
    }))
    const original = { x: 37.5, y: 62.5 }
    const screen = documentToScreenPoint(original, ev)
    const back = screenToDocumentPoint(screen, ev)
    expect(back.x).toBeCloseTo(original.x, 5)
    expect(back.y).toBeCloseTo(original.y, 5)
  })

  it('maps correctly with rotation + mirrorX', () => {
    const ev = fromEngineViewport(engineViewport({
      rotation: Math.PI / 4,
      scale: 1,
      mirrorX: true,
      translation: { x: 0, y: 0 },
    }))
    // With mirrorX, doc (0,0) maps to screen (100,0) at scale=1, rotation=0
    // With rotation too it gets more complex
    const original = { x: 50, y: 50 }
    const screen = documentToScreenPoint(original, ev)
    const back = screenToDocumentPoint(screen, ev)
    expect(back.x).toBeCloseTo(original.x, 5)
    expect(back.y).toBeCloseTo(original.y, 5)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Phase 2B: rotation in documentToScreenPoint
// ─────────────────────────────────────────────────────────────────────────────

describe('documentToScreenPoint with rotation', () => {

  it('maps correctly with rotation=0', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: 0, scale: 1, translation: { x: 0, y: 0 } }))
    const screen = documentToScreenPoint({ x: 25, y: 75 }, ev)
    expect(screen.x).toBeCloseTo(25, 6)
    expect(screen.y).toBeCloseTo(75, 6)
  })

  it('maps correctly with 90° rotation', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 2, scale: 1, translation: { x: 0, y: 0 } }))
    // Doc (100, 0) → screen (0, 100) under 90° rotation
    const screen = documentToScreenPoint({ x: 100, y: 0 }, ev)
    expect(screen.x).toBeCloseTo(0, 6)
    expect(screen.y).toBeCloseTo(100, 6)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Phase 2B: rotation in zoomAtScreenPoint
// ─────────────────────────────────────────────────────────────────────────────

describe('zoomAtScreenPoint preserves rotation', () => {

  it('zoomAtScreenPoint preserves rotation', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 4, scale: 1 }))
    const result = zoomAtScreenPoint(ev, { x: 100, y: 100 }, 2)
    expect(result).not.toBeNull()
    expect(result!.camera.rotation).toBeCloseTo(Math.PI / 4, 9)
  })

  it('zoomAtScreenPoint preserves mirrorX', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 4, scale: 1, mirrorX: true }))
    const result = zoomAtScreenPoint(ev, { x: 100, y: 100 }, 2)
    expect(result).not.toBeNull()
    expect(result!.camera.mirrorX).toBe(true)
  })
})

describe('panByScreenDelta preserves rotation', () => {

  it('panByScreenDelta preserves rotation', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 4, scale: 1 }))
    const result = panByScreenDelta(ev, { dx: 10, dy: 20 })
    expect(result).not.toBeNull()
    expect(result!.camera.rotation).toBeCloseTo(Math.PI / 4, 9)
  })

  it('panByScreenDelta preserves mirrorX', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 4, scale: 1, mirrorX: true }))
    const result = panByScreenDelta(ev, { dx: 10, dy: 20 })
    expect(result).not.toBeNull()
    expect(result!.camera.mirrorX).toBe(true)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Phase 2B: rotation in actualSizeView
// ─────────────────────────────────────────────────────────────────────────────

describe('actualSizeView preserves rotation and mirrorX', () => {

  it('preserves rotation', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 6 }))
    const result = actualSizeView(ev)
    expect(result.camera.rotation).toBeCloseTo(Math.PI / 6, 9)
  })

  it('preserves mirrorX', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 6, mirrorX: true }))
    const result = actualSizeView(ev)
    expect(result.camera.mirrorX).toBe(true)
  })

  it('sets scale to 1 (or clamped)', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 6, scale: 3 }))
    const result = actualSizeView(ev)
    expect(result.camera.zoom).toBeLessThanOrEqual(1.01)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Phase 2B: rotation in restorePreviousView
// ─────────────────────────────────────────────────────────────────────────────

describe('restorePreviousView restores rotation', () => {

  it('restores rotation from previous view', () => {
    const current = fromEngineViewport(engineViewport({ rotation: Math.PI / 2 }))
    const previous = fromEngineViewport(engineViewport({ rotation: Math.PI / 4 }))
    const result = restorePreviousView(current, previous)
    expect(result).not.toBeNull()
    expect(result!.camera.rotation).toBeCloseTo(Math.PI / 4, 9)
  })

  it('preserves current mirrorX when previous omits it (rotation)', () => {
    const current = fromEngineViewport(engineViewport({ rotation: Math.PI / 2, mirrorX: true }))
    // Simulate previous that has rotation but no explicit mirrorX
    const previous = fromEngineViewport(engineViewport({ rotation: Math.PI / 4 }))
    const result = restorePreviousView(current, previous)
    expect(result).not.toBeNull()
    expect(result!.camera.rotation).toBeCloseTo(Math.PI / 4, 9)
    expect(result!.camera.mirrorX).toBe(true)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Phase 2B: rotation in fitDocumentToViewport
// ─────────────────────────────────────────────────────────────────────────────

describe('fitDocumentToViewport resets rotation', () => {

  it('resets rotation to 0', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 2 }))
    const result = fitDocumentToViewport(ev)
    expect(result.camera.rotation).toBeCloseTo(0, 9)
  })

  it('resets mirrorX to false', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 4, mirrorX: true }))
    const result = fitDocumentToViewport(ev)
    expect(result.camera.mirrorX).toBe(false)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Phase 2B: fromEngineViewport preserves rotation
// ─────────────────────────────────────────────────────────────────────────────

describe('fromEngineViewport preserves rotation', () => {

  it('preserves rotation', () => {
    const result = fromEngineViewport(engineViewport({ rotation: Math.PI / 3 }))
    expect(result.camera.rotation).toBeCloseTo(Math.PI / 3, 9)
  })

  it('preserves mirrorX', () => {
    const result = fromEngineViewport(engineViewport({ rotation: Math.PI / 3, mirrorX: true }))
    expect(result.camera.mirrorX).toBe(true)
  })

  it('preserves both rotation and mirrorX together', () => {
    const result = fromEngineViewport(engineViewport({
      rotation: Math.PI / 3,
      scale: 2,
      mirrorX: true,
      translation: { x: 42, y: 17 },
    }))
    expect(result.camera.rotation).toBeCloseTo(Math.PI / 3, 9)
    expect(result.camera.mirrorX).toBe(true)
    expect(result.camera.x).toBeCloseTo(42, 6)
    expect(result.camera.y).toBeCloseTo(17, 6)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Phase 2B: gesture_transform combined intent (type-level check)
// The gesture_transform intent will be added by Phase 2B implementation.
// This describe block is a placeholder — actual tests go in when the intent
// is wired into the gesture router.
// ─────────────────────────────────────────────────────────────────────────────

// NOTE: Phase 2B will implement:
// - gesture_transform: { kind: 'gesture_transform', origin, pan, scaleFactor, rotationDelta }
// This will be tested once the combined gesture handler is wired in the demo.

// ─────────────────────────────────────────────────────────────────────────────
// Fix 3 tests: rotation-safe helpers
// ─────────────────────────────────────────────────────────────────────────────

describe('isScreenPointInsideDocument with rotation', () => {
  it('returns true for a point inside the rotated document', () => {
    const ev = fromEngineViewport(engineViewport({
      rotation: Math.PI / 4,
      scale: 1,
      translation: { x: 0, y: 0 },
    }))
    // Center of the document should be inside
    const inside = { x: 50, y: 50 }
    expect(isScreenPointInsideDocument(inside, ev)).toBe(true)
  })

  it('returns false for a point outside the rotated document', () => {
    const ev = fromEngineViewport(engineViewport({
      rotation: Math.PI / 4,
      scale: 1,
      translation: { x: 0, y: 0 },
    }))
    // Far outside should be false
    expect(isScreenPointInsideDocument({ x: 200, y: 200 }, ev)).toBe(false)
  })
})

describe('zoomAtScreenPoint with rotation', () => {
  it('keeps the document point under the cursor fixed when zooming while rotated', () => {
    const ev = fromEngineViewport(engineViewport({
      rotation: Math.PI / 4,
      scale: 1,
      translation: { x: 0, y: 0 },
    }))
    // Pick a screen point inside the document
    const screenPt = { x: 50, y: 50 }
    const docBefore = screenToDocumentPoint(screenPt, ev)!
    const zoomed = zoomAtScreenPoint(ev, screenPt, 2)
    const docAfter = screenToDocumentPoint(screenPt, zoomed)
    expect(docAfter).not.toBeNull()
    expect(docAfter!.x).toBeCloseTo(docBefore.x, 5)
    expect(docAfter!.y).toBeCloseTo(docBefore.y, 5)
  })

  it('works while rotated + mirrored', () => {
    const ev = fromEngineViewport(engineViewport({
      rotation: Math.PI / 4,
      scale: 1,
      mirrorX: true,
      translation: { x: 0, y: 0 },
    }))
    // Find a screen point that maps back to a valid doc point by computing
    // where doc(0,0) and doc(100,0) map to, then picking a point between them
    const p1 = documentToScreenPoint({ x: 0, y: 0 }, ev)
    const p2 = documentToScreenPoint({ x: 100, y: 100 }, ev)
    const screenPt = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }
    const docBefore = screenToDocumentPoint(screenPt, ev)
    expect(docBefore).not.toBeNull()
    const zoomed = zoomAtScreenPoint(ev, screenPt, 2)
    const docAfter = screenToDocumentPoint(screenPt, zoomed)
    expect(docAfter).not.toBeNull()
    expect(docAfter!.x).toBeCloseTo(docBefore!.x, 5)
    expect(docAfter!.y).toBeCloseTo(docBefore!.y, 5)
  })
})

describe('clampCamera preserves rotation', () => {
  it('preserves rotation when clamping zoom to min', () => {
    const ev = fromEngineViewport(engineViewport({
      rotation: Math.PI / 3,
      scale: 0.01,
      mirrorX: true,
    }))
    const clamped = clampCamera(ev, 0.05, 32)
    expect(clamped.camera.rotation).toBeCloseTo(Math.PI / 3, 9)
    expect(clamped.camera.mirrorX).toBe(true)
  })

  it('preserves rotation when clamping zoom to max', () => {
    const ev = fromEngineViewport(engineViewport({
      rotation: -Math.PI / 6,
      scale: 100,
      mirrorX: false,
    }))
    const clamped = clampCamera(ev, 0.05, 32)
    expect(clamped.camera.rotation).toBeCloseTo(-Math.PI / 6, 9)
    expect(clamped.camera.mirrorX).toBe(false)
  })
})

describe('panByScreenDelta with rotation', () => {
  it('applies screen-space delta directly while unrotated', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: 0, scale: 1, translation: { x: 0, y: 0 } }))
    const panned = panByScreenDelta(ev, { x: 5, y: 7 })
    expect(panned.camera.x).toBe(5)
    expect(panned.camera.y).toBe(7)
    expect(panned.camera.zoom).toBe(1)
    expect(panned.camera.rotation).toBe(0)
    expect(panned.camera.mirrorX).toBeUndefined()
  })

  it('applies screen-space delta directly while rotated', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 2, scale: 1, translation: { x: 0, y: 0 } }))
    // Pan right on screen → camera moves right
    const panned = panByScreenDelta(ev, { x: 10, y: 0 })
    expect(panned.camera.x).toBe(10)
    expect(panned.camera.y).toBe(0)
    expect(panned.camera.rotation).toBeCloseTo(Math.PI / 2, 9)
  })

  it('preserves rotation', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 4, scale: 1, translation: { x: 0, y: 0 } }))
    const result = panByScreenDelta(ev, { dx: 10, dy: 20 })
    expect(result).not.toBeNull()
    expect(result.camera.rotation).toBeCloseTo(Math.PI / 4, 9)
  })

  it('preserves mirrorX', () => {
    const ev = fromEngineViewport(engineViewport({ rotation: Math.PI / 4, scale: 1, mirrorX: true, translation: { x: 0, y: 0 } }))
    const result = panByScreenDelta(ev, { dx: 10, dy: 20 })
    expect(result).not.toBeNull()
    expect(result.camera.mirrorX).toBe(true)
  })
})

describe('restorePreviousView preserves rotation', () => {
  it('preserves current rotation when previous omits it', () => {
    const current = fromEngineViewport(engineViewport({
      rotation: Math.PI / 4,
      scale: 1,
    }))
    const previous = createViewportState(
      { width: 200, height: 200 },
      { width: 100, height: 100 },
      { x: 0, y: 0, zoom: 1 },
    )
    const restored = restorePreviousView(current, previous)
    expect(restored).not.toBeNull()
    expect(restored!.camera.rotation).toBeCloseTo(Math.PI / 4, 9)
  })

  it('restores previous rotation when previous specifies it', () => {
    const current = fromEngineViewport(engineViewport({
      rotation: Math.PI / 4,
      scale: 1,
    }))
    const previous = createViewportState(
      { width: 200, height: 200 },
      { width: 100, height: 100 },
      { x: 10, y: 20, zoom: 2, rotation: Math.PI / 6 },
    )
    const restored = restorePreviousView(current, previous)
    expect(restored).not.toBeNull()
    expect(restored!.camera.rotation).toBeCloseTo(Math.PI / 6, 9)
  })
})

describe('fitDocumentToViewport resets rotation and mirrorX', () => {
  it('resets rotation and mirrorX to defaults', () => {
    const ev = fromEngineViewport(engineViewport({
      rotation: Math.PI / 3,
      scale: 5,
      mirrorX: true,
    }))
    const fitted = fitDocumentToViewport(ev, { minZoom: 0.1, maxZoom: 10 })
    expect(fitted.camera.rotation).toBe(0)
    expect(fitted.camera.mirrorX).toBe(false)
  })
})

describe('actualSizeView preserves rotation and mirrorX', () => {
  it('preserves rotation', () => {
    const ev = fromEngineViewport(engineViewport({
      rotation: Math.PI / 5,
      scale: 3,
    }))
    const actual = actualSizeView(ev)
    expect(actual.camera.rotation).toBeCloseTo(Math.PI / 5, 9)
    expect(actual.camera.mirrorX).toBe(false)
  })

  it('preserves mirrorX', () => {
    const ev = fromEngineViewport(engineViewport({
      rotation: 0,
      scale: 2,
      mirrorX: true,
    }))
    const actual = actualSizeView(ev)
    expect(actual.camera.mirrorX).toBe(true)
    expect(actual.camera.rotation).toBe(0)
  })
})
