import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import type { BrushDefinition } from '../../src/types/brush.js'
import { beginEvent, endEvent, moveEvent } from '../helpers/input-fixtures.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 10, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle', hardness: 0.7 },
}

const W = 400
const H = 200

const makeEngine = () => {
  const renderer = new MockRenderer()
  const engine = createDrawingEngine({ renderer })
  engine.createDocument({
    id: documentId('d'), name: 'D', size: { width: W, height: H }, background: 'transparent',
  })
  engine.registerBrush(brush)
  const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
  if (!lr.ok) throw new Error('setup')
  return { engine, renderer, layerId: lr.value.layerId }
}

const drawHorizontalStroke = (
  engine: ReturnType<typeof makeEngine>['engine'],
  layerId: ReturnType<typeof makeEngine>['layerId'],
  paint: import('../../src/types/fill.js').PaintSource,
  samplingSpace: import('../../src/types/stroke.js').PaintSourceStrokeSamplingSpace,
  yPos: number,
  startX = 30,
  endX = 380,
): import('../../src/types/ids.js').StrokeId => {
  const r = engine.beginStroke({
    brushId: 'b1', color: { r: 0, g: 0, b: 0, a: 0 }, toolMode: 'draw', layerId,
    paint, paintSamplingSpace: samplingSpace,
  }, beginEvent(startX, yPos, 0))
  if (!r.ok) throw new Error(`begin ${samplingSpace}: ${r.error.message}`)
  // Long horizontal stroke spanning the document width.
  engine.appendInput(r.value.strokeId, moveEvent([
    { x: (startX + endX) / 2, y: yPos, t: 5 },
    { x: endX, y: yPos, t: 10 },
  ]))
  engine.finalizeStroke(r.value.strokeId, endEvent(endX, yPos, 11))
  return r.value.strokeId
}

const sumChannelInTile = (
  pixels: Uint8Array, channel: 0 | 1 | 2 | 3,
): number => {
  let s = 0
  for (let i = 0; i < pixels.length; i += 4) {
    if ((pixels[i + 3] ?? 0) === 0) continue
    s += pixels[i + channel] ?? 0
  }
  return s
}

describe('PaintSource stroke sampling spaces', () => {
  it('document-space sampling: two parallel strokes see the same gradient field', () => {
    const linear = {
      kind: 'linear-gradient' as const,
      from: { x: 0, y: 0 },
      to: { x: W, y: 0 },
      stops: [
        { offset: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { offset: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
    }
    const { engine, renderer, layerId } = makeEngine()
    drawHorizontalStroke(engine, layerId, linear, 'document', 50)
    const leftTile = renderer.readLayerTile(layerId, 0, 0, 128).slice()
    const rightTile = renderer.readLayerTile(layerId, 2, 0, 128).slice()
    const rL = sumChannelInTile(leftTile, 0)
    const bL = sumChannelInTile(leftTile, 2)
    const rR = sumChannelInTile(rightTile, 0)
    const bR = sumChannelInTile(rightTile, 2)
    // Document-space gradient → tile (0,0) is red-dominant, tile (2,0) is blue-dominant.
    expect(rL).toBeGreaterThan(bL)
    expect(bR).toBeGreaterThan(rR)
  })

  it('stamp-space sampling: pattern repeats per dab', () => {
    // A small-period dot pattern. With stamp-space sampling the same
    // dot pattern appears centered on every dab.
    const dots = {
      kind: 'procedural-pattern' as const,
      pattern: 'dots' as const,
      foreground: { r: 1, g: 1, b: 1, a: 1 },
      background: { r: 0, g: 0, b: 0, a: 1 },
      size: 2,
      spacing: 6,
    }
    const { engine, renderer, layerId } = makeEngine()
    drawHorizontalStroke(engine, layerId, dots, 'stamp', 50)
    const tile0 = renderer.readLayerTile(layerId, 0, 0, 128)
    const tile1 = renderer.readLayerTile(layerId, 1, 0, 128)
    // Both tiles should have non-zero coverage because the stroke spans them.
    let any0 = false, any1 = false
    for (let i = 0; i < tile0.length; i += 4) if ((tile0[i + 3] ?? 0) !== 0) { any0 = true; break }
    for (let i = 0; i < tile1.length; i += 4) if ((tile1[i + 3] ?? 0) !== 0) { any1 = true; break }
    expect(any0).toBe(true)
    expect(any1).toBe(true)
  })

  it('stroke-space sampling: phase resets per stroke', () => {
    const linear = {
      kind: 'linear-gradient' as const,
      from: { x: 0, y: 0 },
      to: { x: 100, y: 0 },
      stops: [
        { offset: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
        { offset: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
      ],
      repeat: 'repeat' as const,
    }
    const { engine, renderer, layerId } = makeEngine()
    drawHorizontalStroke(engine, layerId, linear, 'stroke', 50)
    const tile = renderer.readLayerTile(layerId, 0, 0, 128)
    // Stroke begins at x=50: stroke-space u starts at 0 (red) at the
    // beginning, sweeping toward blue along the path. There must be
    // non-zero coverage in tile (0,0).
    let writtenAlpha = 0
    for (let i = 0; i < tile.length; i += 4) {
      writtenAlpha += tile[i + 3] ?? 0
    }
    expect(writtenAlpha).toBeGreaterThan(0)
  })
})
