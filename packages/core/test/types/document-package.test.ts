import { describe, it, expect } from 'vitest'
import {
  STANDARD_CAPABILITIES, DRAWING_DOCUMENT_VERSION,
} from '../../src/types/document-package.js'
import type {
  DrawingDocument, DocumentPackageManifest,
  PaintRasterLayerNode, MaterialRasterLayerNode, LiveFxLayerNode, GroupLayerNode, LayerNode,
} from '../../src/types/document-package.js'

describe('DrawingDocument schema (plan section 5)', () => {
  it('accepts a minimal well-formed document', () => {
    const doc: DrawingDocument = {
      id: 'doc-1',
      version: DRAWING_DOCUMENT_VERSION,
      capabilities: [STANDARD_CAPABILITIES.LAYER_PAINT_RASTER],
      metadata: { name: 'Untitled' },
      size: { width: 100, height: 100 },
      root: [],
    }
    expect(doc.version).toBe('1.0.0')
    expect(doc.capabilities).toContain('layer:paint_raster')
  })

  it('paint_raster layers must carry a rasterRef', () => {
    const layer: PaintRasterLayerNode = {
      id: 'L1', name: 'Paint', kind: 'paint_raster',
      visible: true, locked: false, opacity: 1, blendMode: 'normal',
      rasterRef: 'asset:raster:L1',
    }
    expect(layer.rasterRef).toBe('asset:raster:L1')
  })

  it('material_raster layers carry family + refs + params', () => {
    const layer: MaterialRasterLayerNode = {
      id: 'M1', name: 'Watercolor', kind: 'material_raster',
      visible: true, locked: false, opacity: 1, blendMode: 'normal',
      materialFamily: 'watercolor',
      materialStateRef: 'state:M1',
      visibleRasterRef: 'asset:raster:M1',
      materialParams: { wetness: 0.5 },
    }
    expect(layer.materialFamily).toBe('watercolor')
    expect(layer.materialStateRef).toBe('state:M1')
  })

  it('live_fx layers carry effectType + refs + params', () => {
    const layer: LiveFxLayerNode = {
      id: 'F1', name: 'Bubbles', kind: 'live_fx',
      visible: true, locked: false, opacity: 1, blendMode: 'normal',
      effectType: 'bubbles',
      effectStateRef: 'state:F1',
      effectParams: { count: 32 },
    }
    expect(layer.effectType).toBe('bubbles')
  })

  it('group layers have children as LayerNode[] (NOT LayerId[]) — hierarchical', () => {
    const child: PaintRasterLayerNode = {
      id: 'L1', name: 'p', kind: 'paint_raster',
      visible: true, locked: false, opacity: 1, blendMode: 'normal',
      rasterRef: 'asset:raster:L1',
    }
    const group: GroupLayerNode = {
      id: 'G1', name: 'folder', kind: 'group',
      visible: true, locked: false, opacity: 1, blendMode: 'normal',
      children: [child],
    }
    expect(group.children).toHaveLength(1)
    expect(group.children[0]?.id).toBe('L1')
  })

  it('LayerNode discriminated union includes all 4 kinds', () => {
    const kinds: LayerNode['kind'][] = ['paint_raster', 'material_raster', 'live_fx', 'group']
    expect(kinds.sort()).toEqual(['group', 'live_fx', 'material_raster', 'paint_raster'])
  })
})

describe('DocumentPackageManifest schema', () => {
  it('round-trips all manifest fields', () => {
    const doc: DrawingDocument = {
      id: 'd', version: DRAWING_DOCUMENT_VERSION, capabilities: [],
      metadata: {}, size: { width: 1, height: 1 }, root: [],
    }
    const pkg: DocumentPackageManifest = {
      version: DRAWING_DOCUMENT_VERSION,
      capabilities: [STANDARD_CAPABILITIES.MODULE_MATERIALS],
      document: doc,
      assets: [{ id: 'a', kind: 'texture', source: 'embedded' }],
      payloads: [{ id: 'p', kind: 'material_raster_state', ownerModuleId: 'materials' }],
    }
    expect(pkg.document).toBe(doc)
    expect(pkg.assets).toHaveLength(1)
    expect(pkg.payloads[0]?.ownerModuleId).toBe('materials')
  })
})

describe('STANDARD_CAPABILITIES keys', () => {
  it('exposes the recommended capability keys from the plan', () => {
    expect(STANDARD_CAPABILITIES.LAYER_PAINT_RASTER).toBe('layer:paint_raster')
    expect(STANDARD_CAPABILITIES.LAYER_MATERIAL_RASTER).toBe('layer:material_raster')
    expect(STANDARD_CAPABILITIES.LAYER_LIVE_FX).toBe('layer:live_fx')
    expect(STANDARD_CAPABILITIES.MODULE_MATERIALS).toBe('module:materials')
    expect(STANDARD_CAPABILITIES.MODULE_EFFECTS).toBe('module:effects')
    expect(STANDARD_CAPABILITIES.FEATURE_GROUP_LAYERS).toBe('feature:group_layers')
  })
})
