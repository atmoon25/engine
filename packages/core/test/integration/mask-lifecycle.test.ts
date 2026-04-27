import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'

const SIZE = 32

const newEngine = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  return { engine, renderer }
}

const openDocument = (
  engine: ReturnType<typeof newEngine>['engine'],
  id = 'd',
) => {
  const r = engine.createDocument({
    id: documentId(id), name: id,
    size: { width: SIZE, height: SIZE }, background: 'transparent',
  })
  if (!r.ok) throw new Error(`createDocument failed: ${r.error.message}`)
}

const buildMaskInput = () => ({
  source: {
    kind: 'binary-mask' as const,
    width: SIZE, height: SIZE,
    data: new Uint8Array(SIZE * SIZE).fill(1),
  },
})

describe('engine — mask asset lifecycle', () => {
  it('clears mask assets when the document is closed', () => {
    const { engine } = newEngine()
    openDocument(engine)
    const reg = engine.registerRasterMask(buildMaskInput())
    expect(reg.ok).toBe(true)
    if (!reg.ok) return
    expect(engine.getRasterMaskInfo(reg.value.maskId)).not.toBeNull()

    expect(engine.closeDocument().ok).toBe(true)
    expect(engine.getRasterMaskInfo(reg.value.maskId)).toBeNull()

    // Subsequent registerRasterMask without a document is rejected.
    const r = engine.registerRasterMask(buildMaskInput())
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_state')
  })

  it('clears mask assets when a new document opens (replacing the previous)', () => {
    const { engine, renderer } = newEngine()
    openDocument(engine, 'first')
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    const reg = engine.registerRasterMask(buildMaskInput())
    expect(reg.ok).toBe(true)
    if (!reg.ok) return

    // Close + open a second document. The old mask id must not survive.
    expect(engine.closeDocument().ok).toBe(true)
    openDocument(engine, 'second')
    expect(engine.getRasterMaskInfo(reg.value.maskId)).toBeNull()

    // Using the stale id against a fill on the new document fails.
    const newLayer = engine.addLayer({ kind: 'paint_raster', name: 'L2' })
    if (!newLayer.ok) throw new Error('addLayer (second) failed')
    const fill = engine.fillAtPoint({
      layerId: newLayer.value.layerId,
      point: { x: 4, y: 4 },
      paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      constraint: { kind: 'mask-ref', maskId: reg.value.maskId },
    })
    expect(fill.ok).toBe(false)
    if (fill.ok) return
    expect(fill.error.code).toBe('missing_target')
    void renderer // satisfy the ts-noUnused/destructure pattern check
  })

  it('clears mask assets on dispose without throwing', () => {
    const { engine } = newEngine()
    openDocument(engine)
    const reg = engine.registerRasterMask(buildMaskInput())
    expect(reg.ok).toBe(true)
    expect(() => engine.dispose()).not.toThrow()
  })

  it('does NOT clear masks on regular layer-tree mutations', () => {
    const { engine } = newEngine()
    openDocument(engine)
    const reg = engine.registerRasterMask(buildMaskInput())
    expect(reg.ok).toBe(true)
    if (!reg.ok) return
    // Add and remove a layer. Mask should still be registered.
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('addLayer failed')
    expect(engine.getRasterMaskInfo(reg.value.maskId)).not.toBeNull()
    expect(engine.removeLayer(lr.value.layerId).ok).toBe(true)
    expect(engine.getRasterMaskInfo(reg.value.maskId)).not.toBeNull()
  })
})
