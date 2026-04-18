import { describe, it, expect } from 'vitest'
import { bridgeManifestToCurrent } from '../../src/document/format-bridge.js'

describe('Phase 13 — format-bridge', () => {
  it('injects defaults for missing manifest fields', () => {
    const result = bridgeManifestToCurrent({
      document: { id: 'd', size: { width: 16, height: 16 }, root: [] },
    })
    expect(result.applied).toContain('inject_version')
    expect(result.applied).toContain('inject_capabilities')
    expect(result.applied).toContain('inject_empty_assets')
    expect(result.applied).toContain('inject_metadata')
    expect(result.manifest.document.metadata).toEqual({})
  })

  it('defaults legacy material_raster nodes to watercolor + state ref', () => {
    const result = bridgeManifestToCurrent({
      version: '1.0.0',
      capabilities: [],
      assets: [], payloads: [],
      document: {
        id: 'd', version: '1.0.0', capabilities: [],
        metadata: {}, size: { width: 8, height: 8 },
        root: [
          { id: 'm', kind: 'material_raster', name: 'M', visible: true, locked: false, opacity: 1, blendMode: 'normal' },
        ],
      },
    })
    const node = result.manifest.document.root[0]!
    expect(node.kind).toBe('material_raster')
    if (node.kind === 'material_raster') {
      expect(node.materialFamily).toBe('watercolor')
      expect(node.materialStateRef).toContain('state')
    }
    expect(result.warnings.some(w => /materialFamily/.test(w))).toBe(true)
  })

  it('infers effectType for legacy live_fx nodes from policy.kind', () => {
    const result = bridgeManifestToCurrent({
      version: '1.0.0',
      capabilities: [],
      assets: [], payloads: [],
      document: {
        id: 'd', version: '1.0.0', capabilities: [],
        metadata: {}, size: { width: 8, height: 8 },
        root: [
          {
            id: 'fx', kind: 'live_fx', name: 'X', visible: true, locked: false, opacity: 1, blendMode: 'normal',
            policy: { kind: 'sparkle' },
          },
        ],
      },
    })
    const node = result.manifest.document.root[0]!
    expect(node.kind).toBe('live_fx')
    if (node.kind === 'live_fx') {
      expect(node.effectType).toBe('sparkle')
      expect(node.effectStateRef).toContain('fx-state')
    }
  })

  it('rejects manifests that are not objects or lack a document', () => {
    expect(() => bridgeManifestToCurrent('foo')).toThrow()
    expect(() => bridgeManifestToCurrent({ version: '1.0.0' })).toThrow()
  })
})
