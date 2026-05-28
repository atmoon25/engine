import { describe, expect, it } from 'vitest'
import {
  generateSmoothPaperSurface,
  generateColdPressSurface,
  generateFineCanvasSurface,
  createBuiltInSurfaceSource,
  getSurfaceProfileMeta,
} from '../../src/surfaces/surface-generators.js'

const SIZE = 256
const SEED = 42

describe('surface generators', () => {
  it('smooth paper output has correct dimensions', () => {
    const data = generateSmoothPaperSurface(SIZE, SIZE, SEED)
    expect(data.length).toBe(SIZE * SIZE * 4)
  })

  it('cold press output has correct dimensions', () => {
    const data = generateColdPressSurface(SIZE, SIZE, SEED)
    expect(data.length).toBe(SIZE * SIZE * 4)
  })

  it('fine canvas output has correct dimensions', () => {
    const data = generateFineCanvasSurface(SIZE, SIZE, SEED)
    expect(data.length).toBe(SIZE * SIZE * 4)
  })

  it('all generator outputs are within [0, 1]', () => {
    for (const gen of [generateSmoothPaperSurface, generateColdPressSurface, generateFineCanvasSurface]) {
      const data = gen(SIZE, SIZE, SEED)
      for (let i = 0; i < data.length; i++) {
        expect(data[i]!).toBeGreaterThanOrEqual(0)
        expect(data[i]!).toBeLessThanOrEqual(1)
      }
    }
  })

  it('same seed produces byte-identical output', () => {
    const a = generateSmoothPaperSurface(SIZE, SIZE, SEED)
    const b = generateSmoothPaperSurface(SIZE, SIZE, SEED)
    expect(a).toEqual(b)
  })

  it('different seeds produce different output', () => {
    const a = generateSmoothPaperSurface(SIZE, SIZE, SEED)
    const b = generateSmoothPaperSurface(SIZE, SIZE, 99)
    let anyDiff = false
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) { anyDiff = true; break }
    }
    expect(anyDiff).toBe(true)
  })

  it('smooth paper tooth mean < cold press tooth mean', () => {
    const smooth = generateSmoothPaperSurface(SIZE, SIZE, SEED)
    const cold = generateColdPressSurface(SIZE, SIZE, SEED)
    let smoothSum = 0, coldSum = 0
    const count = smooth.length / 4
    for (let i = 0; i < smooth.length; i += 4) {
      smoothSum += smooth[i + 2]!
      coldSum += cold[i + 2]!
    }
    expect(smoothSum / count).toBeLessThan(coldSum / count)
  })

  it('fine canvas weave stddev > smooth paper weave stddev', () => {
    const smooth = generateSmoothPaperSurface(SIZE, SIZE, SEED)
    const canvas = generateFineCanvasSurface(SIZE, SIZE, SEED)
    const smoothVals: number[] = []
    const canvasVals: number[] = []
    for (let i = 0; i < smooth.length; i += 4) {
      smoothVals.push(smooth[i + 3]!)
      canvasVals.push(canvas[i + 3]!)
    }
    const smoothMean = smoothVals.reduce((a, b) => a + b, 0) / smoothVals.length
    const canvasMean = canvasVals.reduce((a, b) => a + b, 0) / canvasVals.length
    const smoothVar = smoothVals.reduce((s, v) => s + (v - smoothMean) ** 2, 0) / smoothVals.length
    const canvasVar = canvasVals.reduce((s, v) => s + (v - canvasMean) ** 2, 0) / canvasVals.length
    expect(Math.sqrt(canvasVar)).toBeGreaterThan(Math.sqrt(smoothVar))
  })

  it('createBuiltInSurfaceSource returns procedural source for each profile', () => {
    for (const id of ['smooth-paper', 'cold-press-paper', 'fine-canvas'] as const) {
      const source = createBuiltInSurfaceSource(id, 64, 64)
      expect(source.kind).toBe('procedural')
      expect(source.width).toBe(64)
      expect(source.height).toBe(64)
    }
  })

  it('getSurfaceProfileMeta returns metadata for each profile', () => {
    for (const id of ['smooth-paper', 'cold-press-paper', 'fine-canvas'] as const) {
      const meta = getSurfaceProfileMeta(id)
      expect(meta).toBeDefined()
      expect(meta!.id).toBe(id)
      expect(meta!.name).toBeTruthy()
      expect(meta!.expectedHeightRange.min).toBeGreaterThanOrEqual(0)
    }
  })
})
