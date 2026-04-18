import type { BrushDefinition } from '@drawtopia/engine-core'

export const defaultBrush: BrushDefinition = {
  id: 'demo-soft',
  name: 'Soft Round',
  stamp: { size: 18, opacity: 0.9 },
  path: {
    spacing: { base: 0.18, minDistance: 0.5 },
    smoothing: { mode: 'ema', amount: 0.4 },
  },
  shape: { kind: 'soft-circle', hardness: 0.5 },
  dynamics: {
    pressure: { sizeInfluence: 0.4, opacityInfluence: 0.3 },
  },
}

/**
 * Pressure-sensitive brush driven by a dynamics curve. Drives size+opacity
 * from pressure with a non-linear ramp so light contact produces thin ghost
 * strokes and hard contact paints at full weight.
 */
export const pressureBrush: BrushDefinition = {
  id: 'demo-pressure',
  name: 'Pressure Ink',
  family: 'ink',
  stamp: { size: 22, opacity: 0.95 },
  path: {
    spacing: { base: 0.14, minDistance: 0.5 },
    smoothing: { mode: 'ema', amount: 0.35 },
  },
  shape: { kind: 'soft-circle', hardness: 0.7 },
  dynamics: {
    curves: [
      {
        source: 'pressure',
        target: 'size',
        points: [
          { input: 0, output: 0.15 },
          { input: 0.2, output: 0.35 },
          { input: 0.7, output: 0.95 },
          { input: 1, output: 1.2 },
        ],
      },
      {
        source: 'pressure',
        target: 'opacity',
        points: [
          { input: 0, output: 0.25 },
          { input: 0.4, output: 0.7 },
          { input: 1, output: 1 },
        ],
      },
      // Fallback: if no pressure is reported, use speed so mice/trackpads
      // still get dynamic response (slower = heavier).
      {
        source: 'speed',
        target: 'size',
        points: [
          { input: 0, output: 1.3 },
          { input: 0.3, output: 1 },
          { input: 1.5, output: 0.7 },
        ],
      },
    ],
  },
  composite: {
    strokeOpacity: 1,
  },
}

/**
 * Textured brush — noise pattern modulates stamp alpha so the stroke reveals
 * a bristle-like grain. Texture is registered against `demo-noise` asset key.
 */
export const texturedBrush: BrushDefinition = {
  id: 'demo-textured',
  name: 'Noise Paint',
  family: 'paint',
  stamp: { size: 36, opacity: 0.85 },
  path: {
    spacing: { base: 0.22, minDistance: 1 },
    smoothing: { mode: 'ema', amount: 0.3 },
  },
  shape: { kind: 'soft-circle', hardness: 0.35 },
  texture: {
    kind: 'custom',
    mapping: 'per-stamp',
    scale: 2.5,
    assetRef: 'demo-noise',
  },
}

export const demoBrushes: readonly BrushDefinition[] = [
  defaultBrush, pressureBrush, texturedBrush,
]
