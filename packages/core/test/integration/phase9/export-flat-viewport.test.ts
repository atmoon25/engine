import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../../src/engine/create.js'
import { MockRenderer } from '../../helpers/mock-renderer.js'
import { documentId } from '../../../src/types/ids.js'
import type {
  FlatExportOptions, FlatExportResult, ExportRegion,
} from '../../../src/types/export.js'

class CapturingRenderer extends MockRenderer {
  lastRegion: ExportRegion | null = null
  override async exportFlat(options: FlatExportOptions): Promise<FlatExportResult> {
    this.lastRegion = options.region
    return super.exportFlat(options)
  }
}

describe('Phase 9 — exportFlat viewport mode', () => {
  it('rewrites viewport region into a document-space crop before delegating to renderer', async () => {
    const renderer = new CapturingRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 200, height: 200 }, background: 'transparent',
    })
    engine.setViewportSize({ width: 100, height: 100 }, 1)
    engine.applyCameraIntent({ kind: 'zoom_to_fit' })

    const r = await engine.exportFlat({
      format: 'png',
      background: { kind: 'transparent' },
      region: { kind: 'viewport' },
    })
    expect(r.ok).toBe(true)
    expect(renderer.lastRegion?.kind).toBe('crop')
    if (renderer.lastRegion?.kind === 'crop') {
      expect(renderer.lastRegion.width).toBeGreaterThan(0)
      expect(renderer.lastRegion.height).toBeGreaterThan(0)
    }
  })

  it('document-mode export passes through unchanged', async () => {
    const renderer = new CapturingRenderer()
    const engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 64, height: 64 }, background: 'transparent',
    })
    const r = await engine.exportFlat({
      format: 'png', background: { kind: 'transparent' }, region: { kind: 'document' },
    })
    expect(r.ok).toBe(true)
    expect(renderer.lastRegion?.kind).toBe('document')
  })
})
