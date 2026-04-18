import { describe, it, expect } from 'vitest'
import {
  buildDocumentPackageManifest, planRichImport, flattenDocumentForRuntime,
} from '../../src/document/rich-package.js'
import type { DocumentSnapshot } from '../../src/types/document.js'
import { documentId, layerId } from '../../src/types/ids.js'
import { STANDARD_CAPABILITIES, DRAWING_DOCUMENT_VERSION } from '../../src/types/document-package.js'
import type { DocumentPackageManifest } from '../../src/types/document-package.js'

const snapshot = (): DocumentSnapshot => ({
  id: documentId('doc1'),
  name: 'Test',
  size: { width: 100, height: 60 },
  background: 'transparent',
  layers: [
    { kind: 'paint_raster', id: layerId('p1'), name: 'P', visible: true, locked: false, opacity: 1, blendMode: 'normal' },
    {
      kind: 'material_raster', id: layerId('m1'), name: 'W', visible: true, locked: false, opacity: 1, blendMode: 'normal',
      materialFamily: 'watercolor', materialParams: { absorbency: 0.5 },
    },
    {
      kind: 'live_fx', id: layerId('fx1'), name: 'Sparkle', visible: true, locked: false, opacity: 1, blendMode: 'normal',
      policy: { kind: 'sparkle', params: { density: 0.7 } },
      effectType: 'sparkle', effectParams: { density: 0.7 },
    },
    {
      kind: 'group', id: layerId('g1'), name: 'G', visible: true, locked: false, opacity: 1, blendMode: 'normal',
      children: [layerId('p1')],
    },
  ],
  layerOrder: [layerId('p1'), layerId('m1'), layerId('fx1'), layerId('g1')],
  activeLayerId: layerId('p1'),
})

describe('rich-package — buildDocumentPackageManifest', () => {
  it('produces a manifest with version, capabilities, document, assets and payloads', () => {
    const manifest = buildDocumentPackageManifest(snapshot())
    expect(manifest.version).toBe(DRAWING_DOCUMENT_VERSION)
    expect(manifest.capabilities).toContain(STANDARD_CAPABILITIES.LAYER_PAINT_RASTER)
    expect(manifest.capabilities).toContain(STANDARD_CAPABILITIES.LAYER_MATERIAL_RASTER)
    expect(manifest.capabilities).toContain(STANDARD_CAPABILITIES.LAYER_LIVE_FX)
    expect(manifest.capabilities).toContain(STANDARD_CAPABILITIES.LAYER_GROUP)
    expect(manifest.assets).toEqual([])
    expect(manifest.payloads).toEqual([])
  })

  it('preserves layer-kind-specific fields per plan section 5', () => {
    const manifest = buildDocumentPackageManifest(snapshot())
    const m = manifest.document.root.find(n => n.id === 'm1')
    expect(m?.kind).toBe('material_raster')
    if (m?.kind === 'material_raster') {
      expect(m.materialFamily).toBe('watercolor')
      expect(m.materialStateRef).toBeTruthy()
      expect(m.materialParams).toEqual({ absorbency: 0.5 })
    }
    const fx = manifest.document.root.find(n => n.id === 'fx1')
    expect(fx?.kind).toBe('live_fx')
    if (fx?.kind === 'live_fx') {
      expect(fx.effectType).toBe('sparkle')
      expect(fx.effectStateRef).toBeTruthy()
      expect(fx.effectParams).toEqual({ density: 0.7 })
    }
    const grp = manifest.document.root.find(n => n.id === 'g1')
    expect(grp?.kind).toBe('group')
  })

  it('embeds optional viewport state when supplied', () => {
    const manifest = buildDocumentPackageManifest(snapshot(), {
      viewportState: {
        translation: { x: 1, y: 2 }, scale: 1.5, rotation: 0,
        viewportSize: { width: 100, height: 60 }, devicePixelRatio: 1,
        documentSize: { width: 100, height: 60 },
      },
    })
    expect(manifest.document.viewportState?.scale).toBe(1.5)
  })
})

describe('rich-package — planRichImport', () => {
  const fullSupport = [
    'layer:paint_raster', 'layer:material_raster', 'layer:live_fx',
    'layer:group', 'feature:group_layers',
  ]
  it('returns success when capabilities are fully supported', () => {
    const m = buildDocumentPackageManifest(snapshot())
    const plan = planRichImport(m, { supportedCapabilities: fullSupport })
    expect(plan.status).toBe('success')
    expect(plan.missingCapabilities).toEqual([])
  })

  it('returns degraded with warnings when capabilities are missing', () => {
    const m = buildDocumentPackageManifest(snapshot())
    const plan = planRichImport(m, { supportedCapabilities: ['layer:paint_raster'] })
    expect(plan.status).toBe('degraded')
    expect(plan.missingCapabilities.length).toBeGreaterThan(0)
    expect(plan.warnings[0]).toMatch(/unsupported capabilities/)
  })

  it('rejects malformed manifests with failed status', () => {
    const malformed = { version: 'not-a-version' } as unknown as DocumentPackageManifest
    const plan = planRichImport(malformed, { supportedCapabilities: fullSupport })
    expect(plan.status).toBe('failed')
  })
})

describe('rich-package — flattenDocumentForRuntime', () => {
  it('round-trips snapshot → manifest → flattened layers', () => {
    const snap = snapshot()
    const m = buildDocumentPackageManifest(snap)
    const flat = flattenDocumentForRuntime(m.document)
    // Manifest's group includes p1 nested — flattened layers list contains the
    // group + every reachable child once.
    expect(flat.layers.find(l => l.id === 'p1')).toBeTruthy()
    expect(flat.layers.find(l => l.id === 'm1')?.kind).toBe('material_raster')
    expect(flat.layers.find(l => l.id === 'fx1')?.kind).toBe('live_fx')
    expect(flat.layers.find(l => l.id === 'g1')?.kind).toBe('group')
    expect(flat.order).toEqual(['p1', 'm1', 'fx1', 'g1'])
  })
})
