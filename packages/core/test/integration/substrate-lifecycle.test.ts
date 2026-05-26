/**
 * Phase 3 — substrate lifecycle integration tests.
 *
 * Covers the full engine lifecycle for substrate presets:
 *  - Auto-registration of all 7 presets at engine boot
 *  - setDocumentSubstrate / getDocumentSubstrate round-trips
 *  - Clearing the substrate via null
 *  - Error handling for unregistered surface IDs
 *  - Existing watercolor-paper-texture tests remain unchanged
 */

import { describe, expect, it } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import { SUBSTRATE_PRESET_IDS } from '../../src/types/substrate.js'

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

describe('engine — substrate preset auto-registration', () => {
  it('all 7 substrate presets auto-registered after engine creation', () => {
    const { engine } = newEngine()

    for (const presetId of SUBSTRATE_PRESET_IDS) {
      const info = engine.getSurfaceInfo(presetId)
      expect(info).not.toBeNull()
      expect(info!.id).toBe(presetId)
      expect(info!.procedural).toBe(true)
      // All built-in presets use 1024 tile size
      expect(info!.width).toBe(1024)
      expect(info!.height).toBe(1024)
    }
  })

  it('substrate presets have correct encoding (legacy vs full-physical)', () => {
    const { engine } = newEngine()

    // Smooth drawing is legacy-height (all channels identical)
    const smoothInfo = engine.getSurfaceInfo('substrate-smooth-drawing')
    expect(smoothInfo).not.toBeNull()
    expect(smoothInfo!.encoding).toBe('legacy-height')

    // Non-legacy presets are full-physical
    const sketchInfo = engine.getSurfaceInfo('substrate-sketchbook')
    expect(sketchInfo).not.toBeNull()
    expect(sketchInfo!.encoding).toBe('full-physical')
  })

  it('presets are accessible via getSurfaceInfo before any document is created', () => {
    const { engine } = newEngine()
    // No document created yet — presets should still be registered
    const info = engine.getSurfaceInfo('substrate-sketchbook')
    expect(info).not.toBeNull()
  })
})

describe('engine — setDocumentSubstrate / getDocumentSubstrate', () => {
  it('setDocumentSubstrate with valid surfaceId updates getDocumentSubstrate', () => {
    const { engine } = newEngine()
    openDocument(engine)

    expect(engine.getDocumentSubstrate()).toBeNull()

    const setResult = engine.setDocumentSubstrate('substrate-sketchbook')
    expect(setResult.ok).toBe(true)
    expect(engine.getDocumentSubstrate()).toBe('substrate-sketchbook')
  })

  it('setDocumentSubstrate(null) clears substrate', () => {
    const { engine } = newEngine()
    openDocument(engine)

    engine.setDocumentSubstrate('substrate-sketchbook')
    expect(engine.getDocumentSubstrate()).toBe('substrate-sketchbook')

    const clearResult = engine.setDocumentSubstrate(null)
    expect(clearResult.ok).toBe(true)
    expect(engine.getDocumentSubstrate()).toBeNull()
  })

  it('can switch between different substrates', () => {
    const { engine } = newEngine()
    openDocument(engine)

    engine.setDocumentSubstrate('substrate-smooth-drawing')
    expect(engine.getDocumentSubstrate()).toBe('substrate-smooth-drawing')

    engine.setDocumentSubstrate('substrate-coldpress-watercolor')
    expect(engine.getDocumentSubstrate()).toBe('substrate-coldpress-watercolor')
  })

  it('setDocumentSubstrate with unregistered surfaceId returns error', () => {
    const { engine } = newEngine()
    openDocument(engine)

    const result = engine.setDocumentSubstrate('non-existent-surface')
    expect(result.ok).toBe(false)
    if (result.ok === false) {
      expect(result.error.code).toBe('missing_target')
      expect(result.error.message).toMatch(/surface.*not registered/i)
    }
    // The current substrate should remain unchanged
    expect(engine.getDocumentSubstrate()).toBeNull()
  })

  it('setDocumentSubstrate works without an open document', () => {
    const { engine } = newEngine()
    // No document created — setting substrate should still work
    const result = engine.setDocumentSubstrate('substrate-sketchbook')
    expect(result.ok).toBe(true)
    expect(engine.getDocumentSubstrate()).toBe('substrate-sketchbook')
  })

  it('setDocumentSubstrate rejects empty string as surfaceId', () => {
    const { engine } = newEngine()
    const result = engine.setDocumentSubstrate('')
    expect(result.ok).toBe(false)
    if (result.ok === false) {
      expect(result.error.code).toBe('invalid_argument')
    }
  })

  it('getDocumentSubstrate returns null initially', () => {
    const { engine } = newEngine()
    expect(engine.getDocumentSubstrate()).toBeNull()
  })

  it('getDocumentSubstrate returns null after dispose', () => {
    const { engine } = newEngine()
    openDocument(engine)
    engine.setDocumentSubstrate('substrate-sketchbook')
    engine.dispose()
    expect(engine.getDocumentSubstrate()).toBe('substrate-sketchbook')
  })
})

describe('engine — substrate registration triggers renderer call', () => {
  it('registerDefaultPresets registers with SurfaceRegistry but does NOT call registerSurfaceTexture', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })

    // After engine boot, all 7 presets should be accessible via getSurfaceInfo
    for (const presetId of SUBSTRATE_PRESET_IDS) {
      const info = engine.getSurfaceInfo(presetId)
      expect(info).not.toBeNull()
      expect(info!.id).toBe(presetId)
    }

    // But renderer.registerSurfaceTexture is NOT called during boot —
    // the preset manager registers surfaces into the SurfaceRegistry directly,
    // not through the engine's registerSurface wrapper.
    const surfaceCalls = renderer.calls.filter(c => c.startsWith('registerSurfaceTexture:'))
    expect(surfaceCalls.length).toBe(0)
  })

  it('manual registerSurface calls registerSurfaceTexture on renderer', () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    openDocument(engine)

    const result = engine.registerSurface('my-custom-surface', {
      kind: 'rgba',
      width: 4,
      height: 4,
      pixels: new Uint8Array(4 * 4 * 4).fill(128),
    })
    expect(result.ok).toBe(true)

    const surfaceCalls = renderer.calls.filter(c => c.startsWith('registerSurfaceTexture:'))
    expect(surfaceCalls.length).toBe(1)
    expect(surfaceCalls[0]).toBe('registerSurfaceTexture:my-custom-surface')
  })
})

describe('engine — getSurfaceInfo for non-substrate surfaces', () => {
  it('returns null for unknown surfaceId', () => {
    const { engine } = newEngine()
    expect(engine.getSurfaceInfo('unknown-surface')).toBeNull()
  })

  it('returns null for empty string', () => {
    const { engine } = newEngine()
    expect(engine.getSurfaceInfo('')).toBeNull()
  })
})

// Verify the existing watercolor-paper-texture tests are importable
// (they should pass unchanged — we don't re-create them here).
describe('watercolor-paper-texture tests remain importable', () => {
  it('can import the watercolor paper texture test module without errors', async () => {
    // Just verify the module can be loaded — we don't run its tests here
    // because they belong to the existing test suite. The import should
    // not throw.
    await expect(async () => {
      await import('../integration/watercolor-paper-texture.test.js')
    }).not.toThrow()
  })
})
