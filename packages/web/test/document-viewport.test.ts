/**
 * Phase 2A — Canvas View: document-viewport web helper tests
 */
import { describe, it, expect } from 'vitest'
import {
  screenToDocumentPoint,
  documentToScreenPoint,
  fromEngineViewport,
  actualSizeView,
  restorePreviousView,
  clampCamera,
  createViewportState,
  withMirrorX,
  fitDocumentToViewport,
  zoomAtScreenPoint,
  panByScreenDelta,
} from '@drawtopia/engine-web'

// Helper to build a minimal engine-viewport-like object
const makeEngineVp = (overrides: Record<string, unknown> = {}) => ({
  translation: { x: 10, y: 20 },
  scale: 2,
  rotation: 0,
  viewportSize: { width: 800, height: 600 },
  devicePixelRatio: 1,
  documentSize: { width: 1024, height: 768 },
  ...overrides,
})

describe('screenToDocumentPoint — unmirrored', () => {
  it('maps screen point to document coordinates', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 10, y: 20, zoom: 2 },
    )
    const doc = screenToDocumentPoint({ x: 10, y: 20 }, state)
    expect(doc).not.toBeNull()
    expect(doc!.x).toBeCloseTo(0, 6)
    expect(doc!.y).toBeCloseTo(0, 6)
  })

  it('returns null for point outside document', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 10, y: 20, zoom: 2 },
    )
    const doc = screenToDocumentPoint({ x: 10000, y: 10000 }, state)
    expect(doc).toBeNull()
  })
})

describe('screenToDocumentPoint — mirrored', () => {
  it('screen left maps to document RIGHT while mirrored', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 10, y: 20, zoom: 2, mirrorX: true },
    )
    const doc = screenToDocumentPoint({ x: 10, y: 20 }, state)
    expect(doc).not.toBeNull()
    expect(doc!.x).toBeCloseTo(1024, 6)
  })

  it('screen right maps to document LEFT while mirrored', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 10, y: 20, zoom: 2, mirrorX: true },
    )
    const doc = screenToDocumentPoint({ x: 10 + 2048, y: 20 }, state)
    expect(doc!.x).toBeCloseTo(0, 6)
  })

  it('returns null for outside-document even when mirrored', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 10, y: 20, zoom: 2, mirrorX: true },
    )
    const doc = screenToDocumentPoint({ x: -1000, y: -1000 }, state)
    expect(doc).toBeNull()
  })
})

describe('documentToScreenPoint — mirrored', () => {
  it('document right maps to screen LEFT when mirrored', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 10, y: 20, zoom: 2, mirrorX: true },
    )
    const screen = documentToScreenPoint({ x: 1024, y: 0 }, state)
    expect(screen.x).toBeCloseTo(10, 6)
  })

  it('document left maps to screen RIGHT when mirrored', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 10, y: 20, zoom: 2, mirrorX: true },
    )
    const screen = documentToScreenPoint({ x: 0, y: 0 }, state)
    expect(screen.x).toBeCloseTo(10 + 2048, 6)
  })
})

describe('fromEngineViewport', () => {
  it('preserves mirrorX from engine viewport', () => {
    const engineVp = makeEngineVp({ mirrorX: true })
    const state = fromEngineViewport(engineVp)
    expect(state.camera.mirrorX).toBe(true)
  })

  it('omits mirrorX when not set (for restorePreviousView preservation)', () => {
    const engineVp = makeEngineVp()
    const state = fromEngineViewport(engineVp)
    // mirrorX is optional — undefined means "not explicitly set"
    // so restorePreviousView can preserve the current value
    expect('mirrorX' in state.camera).toBe(false)
  })

  it('maps engine translation/scale correctly', () => {
    const engineVp = makeEngineVp({ translation: { x: 100, y: 50 }, scale: 3 })
    const state = fromEngineViewport(engineVp)
    expect(state.camera.x).toBe(100)
    expect(state.camera.y).toBe(50)
    expect(state.camera.zoom).toBe(3)
  })
})

describe('actualSizeView', () => {
  it('sets zoom to 1 and centers document', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: -500, y: -200, zoom: 5 },
    )
    const next = actualSizeView(state)
    expect(next.camera.zoom).toBe(1)
    expect(next.camera.x).toBeCloseTo((800 - 1024) / 2, 6)
    expect(next.camera.y).toBeCloseTo((600 - 768) / 2, 6)
  })

  it('preserves mirrorX', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 100, y: 50, zoom: 2, mirrorX: true },
    )
    const next = actualSizeView(state)
    expect(next.camera.mirrorX).toBe(true)
  })
})

describe('restorePreviousView', () => {
  it('restores camera x, y, zoom, mirrorX from previous state', () => {
    const prev = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 77, y: 88, zoom: 3, mirrorX: true },
    )
    const current = createViewportState(
      { width: 1200, height: 900 },
      { width: 1024, height: 768 },
      { x: 0, y: 0, zoom: 1, mirrorX: false },
    )
    const restored = restorePreviousView(current, prev)
    expect(restored).not.toBeNull()
    expect(restored!.camera.x).toBe(77)
    expect(restored!.camera.y).toBe(88)
    expect(restored!.camera.zoom).toBe(3)
    expect(restored!.camera.mirrorX).toBe(true)
    expect(restored!.viewportSize).toEqual({ width: 1200, height: 900 })
  })

  it('returns null when previous is null', () => {
    const current = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 0, y: 0, zoom: 1 },
    )
    expect(restorePreviousView(current, null)).toBeNull()
  })

  it('restores previous mirrorX=true', () => {
    const current = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 0, y: 0, zoom: 1, mirrorX: false },
    )
    const prev = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 100, y: 50, zoom: 2, mirrorX: true },
    )
    const restored = restorePreviousView(current, prev)
    expect(restored!.camera.mirrorX).toBe(true)
  })

  it('restores previous mirrorX=false', () => {
    const current = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 0, y: 0, zoom: 1, mirrorX: true },
    )
    const prev = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 100, y: 50, zoom: 2, mirrorX: false },
    )
    const restored = restorePreviousView(current, prev)
    expect(restored!.camera.mirrorX).toBe(false)
  })

  it('preserves current mirrorX=true when previous omits mirrorX', () => {
    // Construct previous WITHOUT a mirrorX field (mirrorX is optional)
    const current = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 0, y: 0, zoom: 1, mirrorX: true },
    )
    const prev = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 100, y: 50, zoom: 2 },
    )
    // prev.camera.mirrorX is undefined
    const restored = restorePreviousView(current, prev)
    expect(restored!.camera.mirrorX).toBe(true)
  })

  it('leaves mirrorX undefined when both current and previous omit it', () => {
    const current = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 0, y: 0, zoom: 1 },
    )
    const prev = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 100, y: 50, zoom: 2 },
    )
    const restored = restorePreviousView(current, prev)
    expect(restored!.camera.mirrorX).toBeUndefined()
  })
})

describe('clampCamera', () => {
  it('preserves mirrorX', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 0, y: 0, zoom: 1, mirrorX: true },
    )
    const clamped = clampCamera(state, 0.05, 32)
    expect(clamped.camera.mirrorX).toBe(true)
  })

  it('clamps zoom to min/max', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 0, y: 0, zoom: 100 },
    )
    const clamped = clampCamera(state, 0.05, 32)
    expect(clamped.camera.zoom).toBe(32)
  })

  it('allows document to drift partially off-screen', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: -1000, y: -500, zoom: 1 },
    )
    const clamped = clampCamera(state, 0.05, 32)
    expect(clamped.camera.x).toBeLessThan(0)
    expect(clamped.camera.y).toBeLessThan(0)
  })
})

describe('fitDocumentToViewport', () => {
  it('centers the document with pasteboard visible', () => {
    const state = fitDocumentToViewport({
      viewportSize: { width: 800, height: 600 },
      documentSize: { width: 1024, height: 768 },
    })
    expect(state.camera.zoom).toBeGreaterThan(0)
    expect(state.camera.x).toBeCloseTo((800 - 1024 * state.camera.zoom) / 2, 4)
  })

  it('respects min/max zoom', () => {
    const state = fitDocumentToViewport({
      viewportSize: { width: 100, height: 100 },
      documentSize: { width: 10000, height: 10000 },
      minZoom: 0.01,
      maxZoom: 0.1,
    })
    expect(state.camera.zoom).toBeLessThanOrEqual(0.1)
  })

  it('does NOT set mirrorX', () => {
    const state = fitDocumentToViewport({
      viewportSize: { width: 800, height: 600 },
      documentSize: { width: 1024, height: 768 },
    })
    expect(state.camera.mirrorX).toBe(false)
  })
})

describe('withMirrorX', () => {
  it('returns new state with mirrorX set', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 10, y: 20, zoom: 2, mirrorX: false },
    )
    const next = withMirrorX(state, true)
    expect(next.camera.mirrorX).toBe(true)
    expect(next.camera.x).toBe(10)
  })
})

describe('zoomAtScreenPoint', () => {
  it('preserves mirrorX', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 100, y: 50, zoom: 2, mirrorX: true },
    )
    const next = zoomAtScreenPoint(state, { x: 400, y: 300 }, 4)
    expect(next.camera.mirrorX).toBe(true)
  })

  it('keeps document point under cursor fixed after zoom', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 100, y: 50, zoom: 2 },
    )
    // Screen point (400, 300) maps to document point (150, 125)
    const next = zoomAtScreenPoint(state, { x: 400, y: 300 }, 4)
    const docPt = screenToDocumentPoint({ x: 400, y: 300 }, next)
    expect(docPt).not.toBeNull()
    expect(docPt!.x).toBeCloseTo(150, 4)
    expect(docPt!.y).toBeCloseTo(125, 4)
  })

  it('clamps zoom to 0.05-32', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 100, y: 50, zoom: 2 },
    )
    const next = zoomAtScreenPoint(state, { x: 400, y: 300 }, 999)
    expect(next.camera.zoom).toBeLessThanOrEqual(32)
  })
})

describe('panByScreenDelta', () => {
  it('preserves mirrorX', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 100, y: 50, zoom: 2, mirrorX: true },
    )
    const next = panByScreenDelta(state, { x: 10, y: 20 })
    expect(next.camera.mirrorX).toBe(true)
  })

  it('moves camera by delta', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 100, y: 50, zoom: 2 },
    )
    const next = panByScreenDelta(state, { x: 10, y: 20 })
    expect(next.camera.x).toBe(110)
    expect(next.camera.y).toBe(70)
  })

  it('preserves zoom', () => {
    const state = createViewportState(
      { width: 800, height: 600 },
      { width: 1024, height: 768 },
      { x: 100, y: 50, zoom: 2, mirrorX: true },
    )
    const next = panByScreenDelta(state, { x: 50, y: -30 })
    expect(next.camera.zoom).toBe(2)
  })
})
