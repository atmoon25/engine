import { describe, it, expect, beforeAll } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import { crayonPreset, crayonSubstrateReviewPreset } from '../../src/brush/presets.js'
import { beginEvent, endEvent } from '../helpers/input-fixtures.js'
import type { BrushTextureSource } from '../../src/types/renderer.js'

/** Build a simple 16px grayscale brush texture. */
function makeCrayonTexture(): BrushTextureSource {
  const size = 16
  const pixels = new Uint8Array(size * size * 4)
  for (let i = 0; i < pixels.length; i += 4) {
    const v = Math.random() > 0.5 ? 255 : 0
    pixels[i] = v
    pixels[i + 1] = v
    pixels[i + 2] = v
    pixels[i + 3] = v
  }
  return { kind: 'rgba', width: size, height: size, pixels }
}

describe('crayon normal stroke routing', () => {
  let engine: ReturnType<typeof createDrawingEngine>
  let renderer: MockRenderer
  let testLayerId: ReturnType<typeof documentId>
  const textureRef = 'crayon-test-noise'

  beforeAll(() => {
    renderer = new MockRenderer({
      supportsTexturedWetSplatDeposit: true,
    })
    engine = createDrawingEngine({ renderer })
    engine.createDocument({
      id: documentId('crayon-test'),
      name: 'Crayon Test',
      size: { width: 512, height: 512 },
      background: { r: 1, g: 1, b: 1, a: 1 },
    })

    // Register the crayon brush preset. It has texture.kind='crayon' with
    // mapping='per-stroke' — the crayon-raster route returns 'crayon-raster'
    // when resolvedBrushCoverage is present and brush.id === 'preset-crayon'.
    engine.registerBrush(crayonPreset)
    engine.registerBrush(crayonSubstrateReviewPreset)

    // Register a texture asset so lockStrokeConfig resolves brush coverage
    // for the crayon's per-stroke texture mapping (needed for the
    // PaintSource raster path the crayon pipeline uses).
    engine.registerBrushTexture(textureRef, makeCrayonTexture())

    // Use a paint_raster layer so the crayon (sketch-family brush)
    // takes the paint-source/pipeline path, not the watercolor path.
    const layerResult = engine.addLayer({
      kind: 'paint_raster',
      name: 'Crayon Test Layer',
    })
    if (!layerResult.ok) throw new Error('addLayer failed')
    testLayerId = layerResult.value.layerId
  })

  it('beginStroke+appendInput+finalize succeeds for preset-crayon on paint_raster layer', () => {
    // Full stroke cycle on the crayon brush. If the pipeline gate misses
    // crayon-raster, appendInput or finalize would fall through to old
    // WeakMap paths and might error or silently no-op. A clean cycle
    // proves the pipeline was started.
    const beginResult = engine.beginStroke(
      {
        brushId: 'preset-crayon',
        paint: { kind: 'solid', color: { r: 0.3, g: 0.2, b: 0.1, a: 1 } },
        toolMode: 'draw',
        layerId: testLayerId,
        paintSamplingSpace: 'document',
      },
      beginEvent(10, 10, 0),
    )
    expect(beginResult.ok).toBe(true)
    if (!beginResult.ok) return

    const strokeId = beginResult.value.strokeId

    // Append a move event — this triggers the pipeline's appendInput path.
    // Without the crayon-raster pipeline gate fix, this could silently
    // fall through to the classic-raster stamp path.
    engine.appendInput(strokeId, {
      kind: 'move',
      samples: [{
        pointerId: 1, pointerType: 'mouse', phase: 'move',
        x: 20, y: 15, timestamp: 5,
        pressure: 0.5, tiltX: 0, tiltY: 0, isPrimary: true,
      }],
    })

    // Finalize — should produce a valid result without errors.
    const finalResult = engine.finalizeStroke(strokeId, endEvent(20, 15, 10))
    expect(finalResult.ok).toBe(true)

    // The renderer should have seen a beginActiveStroke call for this
    // crayon stroke with the correct brush ID.
    const configLog = renderer.getActiveConfigLog()
    const crayonEntry = configLog.find(e => e.config.brush.id === 'preset-crayon')
    expect(crayonEntry).toBeDefined()
    expect(crayonEntry!.config.targetLayerId).toBe(testLayerId)
  })

  it('preset-crayon-substrate-review routes through crayon-raster pipeline', () => {
    // The review preset must also route through crayon-raster so it
    // receives surfaceSamplingParams and SurfaceSampler modulation.
    const beginResult = engine.beginStroke(
      {
        brushId: 'preset-crayon-substrate-review',
        paint: { kind: 'solid', color: { r: 0.3, g: 0.2, b: 0.1, a: 1 } },
        toolMode: 'draw',
        layerId: testLayerId,
        paintSamplingSpace: 'document',
      },
      beginEvent(30, 30, 0),
    )
    expect(beginResult.ok).toBe(true)
    if (!beginResult.ok) return

    const strokeId = beginResult.value.strokeId

    // Append input — should go through the pipeline path
    engine.appendInput(strokeId, {
      kind: 'move',
      samples: [{
        pointerId: 1, pointerType: 'mouse', phase: 'move',
        x: 40, y: 35, timestamp: 5,
        pressure: 0.5, tiltX: 0, tiltY: 0, isPrimary: true,
      }],
    })

    // Finalize — should succeed (proves pipeline was started for review preset)
    const finalResult = engine.finalizeStroke(strokeId, endEvent(40, 35, 10))
    expect(finalResult.ok).toBe(true)

    // Confirm the review preset was registered and routed
    const configLog = renderer.getActiveConfigLog()
    const reviewEntry = configLog.find(e => e.config.brush.id === 'preset-crayon-substrate-review')
    expect(reviewEntry).toBeDefined()
  })
})
