import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../../src/engine/create.js'
import { MockRenderer } from '../../helpers/mock-renderer.js'
import { documentId } from '../../../src/types/ids.js'
import { STANDARD_CAPABILITIES } from '../../../src/types/document-package.js'

const setup = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.createDocument({
    id: documentId('d1'), name: 'Doc', size: { width: 64, height: 64 }, background: 'transparent',
  })
  return { engine, renderer }
}

describe('Phase 9 — exportRich baseline', () => {
  it('returns a manifest including the open document and capability set', () => {
    const { engine } = setup()
    engine.addLayer({ kind: 'paint_raster', name: 'P' })
    engine.addLayer({ kind: 'material_raster', name: 'W', materialFamily: 'watercolor' })

    const r = engine.exportRich()
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.document.size).toEqual({ width: 64, height: 64 })
    expect(r.value.capabilities).toContain(STANDARD_CAPABILITIES.LAYER_PAINT_RASTER)
    expect(r.value.capabilities).toContain(STANDARD_CAPABILITIES.LAYER_MATERIAL_RASTER)
  })

  it('rejects export when no document is open', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    const r = engine.exportRich()
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_state')
  })

  it('embeds viewport state when supplied', () => {
    const { engine } = setup()
    const vp = engine.getViewport()
    const r = engine.exportRich({ viewportState: { ...vp, scale: 2 } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.document.viewportState?.scale).toBe(2)
  })
})

describe('Phase 9 — planImportRich + importRich', () => {
  it('plans a successful import for a manifest exported by the same engine', () => {
    const { engine } = setup()
    engine.addLayer({ kind: 'paint_raster', name: 'P' })
    const exported = engine.exportRich()
    if (!exported.ok) throw new Error('export failed')
    engine.closeDocument()

    const planned = engine.planImportRich(exported.value)
    expect(planned.ok).toBe(true)
    if (!planned.ok) return
    expect(planned.value.status).toBe('success')
  })

  it('importRich opens a document round-tripped from a manifest', () => {
    const { engine } = setup()
    engine.addLayer({ kind: 'paint_raster', name: 'P' })
    engine.addLayer({ kind: 'material_raster', name: 'W', materialFamily: 'oil' })
    const exported = engine.exportRich()
    if (!exported.ok) throw new Error('export failed')

    engine.closeDocument()
    const imported = engine.importRich(exported.value)
    expect(imported.ok).toBe(true)
    if (!imported.ok) return
    const snap = engine.getSnapshot()
    expect(snap?.layers.length).toBe(2)
    expect(snap?.layers.find(l => l.kind === 'material_raster')).toBeTruthy()
  })

  it('importRich blocks unsupported documents unless allowDegradedImport is set', () => {
    const { engine } = setup()
    const exported = engine.exportRich()
    if (!exported.ok) throw new Error('export failed')
    engine.closeDocument()
    // Forge a manifest declaring an unknown capability.
    const tainted = {
      ...exported.value,
      capabilities: [...exported.value.capabilities, 'feature:future_paint'],
      document: {
        ...exported.value.document,
        capabilities: [...exported.value.document.capabilities, 'feature:future_paint'],
      },
    }
    const blocked = engine.importRich(tainted)
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) expect(blocked.error.code).toBe('unsupported_feature')
    const allowed = engine.importRich(tainted, { allowDegradedImport: true })
    expect(allowed.ok).toBe(true)
    if (!allowed.ok) return
    expect(allowed.value.plan.status).toBe('degraded')
  })
})
