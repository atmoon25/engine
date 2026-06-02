import type { BrushDefinition } from '../types/brush.js'

/**
 * Kid-friendly brush preset library. Each preset is a fully-formed
 * `BrushDefinition` whose smoothing/spacing/dynamics are tuned so the brush
 * feels distinct under the same input. All presets are validated at engine
 * registration time.
 */

/**
 * Pencil — thin tip, pressure-sensitive, slight position jitter so light
 * scribbles feel grainy without becoming noisy. Tight spacing keeps the line
 * smooth at speed.
 */
export const pencilPreset: BrushDefinition = {
  id: 'preset-pencil',
  name: 'Pencil',
  family: 'sketch',
  description: 'Thin sketching tip with pressure-sensitive size and a soft graphite feel.',
  stamp: { size: 6, opacity: 0.85 },
  path: {
    spacing: { base: 0.08, minDistance: 0.5 },
    smoothing: { mode: 'ema', amount: 0.45 },
  },
  shape: { kind: 'soft-circle', hardness: 0.75 },
  dynamics: {
    pressure: { sizeInfluence: 0.55, opacityInfluence: 0.4 },
    jitter: { position: 0.25, opacity: 0.08 },
  },
}

/**
 * Marker — flat width at full opacity with modest smoothing. Reads
 * like a permanent marker: confident lines that don't wobble or fade.
 */
export const markerPreset: BrushDefinition = {
  id: 'preset-marker',
  name: 'Marker',
  family: 'ink',
  description: 'Flat-width marker with full opacity and crisp edges.',
  stamp: { size: 14, opacity: 1 },
  path: {
    spacing: { base: 0.14, minDistance: 0.5 },
    smoothing: { mode: 'ema', amount: 0.3 },
  },
  shape: { kind: 'soft-circle', hardness: 0.95 },
  composite: {
    strokeOpacity: 1,
  },
}

/**
 * Crayon — textured stamp via grain mapping, scattered position jitter,
 * lower per-stamp opacity so overlapping stamps build up a waxy fill.
 */
export const crayonPreset: BrushDefinition = {
  id: 'preset-crayon',
  name: 'Crayon',
  family: 'sketch',
  description: 'Waxy crayon with grain texture and a scattered, broken stroke edge.',
  stamp: { size: 30, opacity: 0.90 },
  path: {
    spacing: { base: 0.12, minDistance: 0.5 },
    smoothing: { mode: 'ema', amount: 0.28 },
  },
  shape: { kind: 'soft-circle', hardness: 0.40 },
  texture: {
    kind: 'crayon',
    mapping: 'per-stroke',
    scale: 1.0,
  },
  dynamics: {
    pressure: { sizeInfluence: 0.30, opacityInfluence: 0.5 },
    jitter: { position: 2.5, size: 0.25, opacity: 0.2 },
  },
  composite: {
    strokeOpacity: 0.95,
  },
}

/**
 * Crayon substrate review preset — stripped of internal noise/jitter so
 * SurfaceSampler tooth/height modulation is clearly visible.
 * Same crayon-raster pipeline, same substrate bridge, same SurfaceSampler.
 * Only differences:
 *   - shape.hardness: higher (0.90 vs 0.40) for a clean stamp
 *   - texture: none (no internal noise to mask substrate effects)
 *   - jitter: zero (no position/size/opacity scatter)
 *   - stamp.opacity: 1.0 (dense fill, substrate modulation on alpha is legible)
 *   - spacing: tighter for solid coverage
 *
 * Use this preset paired with the "Substrate Review" toggle to compare
 * crayon behavior across smooth-paper, cold-press-paper, and fine-canvas.
 */
export const crayonSubstrateReviewPreset: BrushDefinition = {
  id: 'preset-crayon-substrate-review',
  name: 'Crayon (Substrate Review)',
  family: 'sketch',
  description: 'Clean brush for substrate QA — no internal noise, full opacity, tight spacing.',
  stamp: { size: 40, opacity: 1.0 },
  path: {
    spacing: { base: 0.08, minDistance: 0.3 },
    smoothing: { mode: 'ema', amount: 0.35 },
  },
  shape: { kind: 'soft-circle', hardness: 0.90 },
  // Minimal crayon texture to route through crayon-raster pipeline.
  // Very fine grain (scale=100) makes the internal noise nearly invisible
  // so substrate modulation from SurfaceSampler is what drives the visible difference.
  texture: {
    kind: 'crayon',
    mapping: 'per-stroke',
    scale: 100,
  },
  dynamics: {
    pressure: { sizeInfluence: 0.10, opacityInfluence: 0.0 },
  },
  composite: {
    strokeOpacity: 1.0,
  },
}

/**
 * Watercolor — soft, low-hardness round, wide spacing with stroke-level
 * opacity to simulate pigment pooling. Speed makes the stroke ride lighter,
 * mimicking a fast wet brush losing pigment. The simplified bleed comes from
 * the overlap of soft stamps + low strokeOpacity rather than a real fluid sim.
 */
export const watercolorPreset: BrushDefinition = {
  id: 'preset-watercolor',
  name: 'Watercolor',
  family: 'wet',
  description: 'Soft pigment wash with wide spacing and pooled stroke opacity.',
  stamp: { size: 36, opacity: 0.5 },
  path: {
    spacing: { base: 0.32, minDistance: 1 },
    smoothing: { mode: 'ema', amount: 0.6 },
  },
  shape: { kind: 'soft-circle', hardness: 0.18 },
  dynamics: {
    pressure: { sizeInfluence: 0.35, opacityInfluence: 0.5 },
    speed: {
      slowThreshold: 0.05,
      fastThreshold: 1.2,
      minSizeFactor: 1,
      maxSizeFactor: 0.7,
      minOpacityFactor: 1,
      maxOpacityFactor: 0.55,
    },
  },
  composite: {
    strokeOpacity: 0.45,
  },
  material: {
    family: 'watercolor',
  },
}

/**
 * Eraser — same pipeline as paint with an explicit `composite.blendMode`
 * declaring the destructive blend. The engine also forces destination-out for
 * any stroke whose `toolMode === 'erase'`, but declaring it on the brush keeps
 * the intent visible to authors and tools.
 */
export const eraserPreset: BrushDefinition = {
  id: 'preset-eraser',
  name: 'Eraser',
  family: 'eraser',
  description: 'Soft eraser that shares the paint pipeline with a destination-out blend.',
  stamp: { size: 24, opacity: 1 },
  path: {
    spacing: { base: 0.1, minDistance: 0.5 },
    smoothing: { mode: 'ema', amount: 0.4 },
  },
  shape: { kind: 'soft-circle', hardness: 0.7 },
  dynamics: {
    pressure: { sizeInfluence: 0.3, opacityInfluence: 0.4 },
  },
  composite: {
    blendMode: 'destination-out',
    strokeOpacity: 1,
  },
}

export const builtInBrushPresets: readonly BrushDefinition[] = [
  pencilPreset,
  markerPreset,
  crayonPreset,
  watercolorPreset,
  eraserPreset,
]
