export type BrushSmoothingMode = 'none' | 'ema' | 'catmull' | 'bezier' | 'hybrid'

export type BrushShapeKind =
  | 'circle' | 'soft-circle' | 'ring' | 'rectangle' | 'custom'

export type BrushTextureKind = 'none' | 'grain' | 'weave' | 'dots' | 'custom'

/**
 * Brush texture coverage mapping. Decides which coordinate space the
 * brush texture's alpha is sampled in:
 *
 *   - `document` — texture alpha is anchored to canvas/document
 *     pixels, so separate strokes line up to the same underlying
 *     texture field ("scratch-off paper" feel).
 *   - `per-stroke` — UV runs along the stroke axis with phase reset
 *     per stroke (cumulative path distance for U, perpendicular V).
 *   - `per-stamp` — UV is stamp-local, so the texture re-anchors
 *     on every dab.
 *   - `rolling` — texture rolls along the stroke distance like a
 *     stamp roller. PaintSource strokes do not support this in v1;
 *     it is iceboxed pending a CPU rolling sampler that matches the
 *     renderer-side semantics.
 */
export type BrushTextureMapping =
  | 'document' | 'rolling' | 'per-stroke' | 'per-stamp'

export type BrushDynamicsSource =
  | 'speed' | 'pressure' | 'tilt-x' | 'tilt-y' | 'direction'

export type BrushDynamicsTarget =
  | 'size' | 'opacity' | 'rotation' | 'scatter'

export type BrushDynamicsCurvePoint = {
  readonly input: number
  readonly output: number
}

/**
 * A single input→output curve evaluated per-stamp. Points are linear segments
 * sampled in ascending `input` order; values outside the domain clamp to the
 * first/last control point. The `combine` rule decides how the curve's output
 * interacts with any base factor already computed for the same target.
 */
export type BrushDynamicsCurve = {
  readonly source: BrushDynamicsSource
  readonly target: BrushDynamicsTarget
  readonly points: readonly BrushDynamicsCurvePoint[]
  readonly combine?: 'multiply' | 'add'
}

export type BrushDynamicsSpeed = {
  readonly slowThreshold?: number
  readonly fastThreshold?: number
  readonly minSizeFactor?: number
  readonly maxSizeFactor?: number
  readonly minOpacityFactor?: number
  readonly maxOpacityFactor?: number
}

export type BrushDynamicsAxis = {
  readonly sizeInfluence?: number
  readonly opacityInfluence?: number
}

export type BrushDynamicsJitter = {
  readonly size?: number
  readonly opacity?: number
  readonly position?: number
  readonly rotation?: number
  readonly spacing?: number
}

export type BrushPathSpacing = {
  readonly base: number
  readonly minDistance: number
  readonly dynamic?: { readonly enabled: boolean; readonly minFactor?: number }
}

export type BrushPathSmoothing = {
  readonly mode: BrushSmoothingMode
  readonly amount?: number
  readonly lookahead?: number
  readonly tension?: number
  readonly effectResponseSmoothing?: number
}

export type BrushDefinition = {
  readonly id: string
  readonly name: string
  readonly family?: string
  readonly description?: string

  readonly stamp: { readonly size: number; readonly opacity: number }

  readonly path: {
    readonly spacing: BrushPathSpacing
    readonly smoothing: BrushPathSmoothing
  }

  readonly shape: {
    readonly kind: BrushShapeKind
    readonly hardness?: number
    readonly aspectRatio?: number
    readonly rotation?: number
    readonly randomRotation?: boolean
    readonly assetRef?: string
  }

  readonly texture?: {
    readonly kind: BrushTextureKind
    readonly mapping: BrushTextureMapping
    readonly scale?: number
    readonly rotation?: number
    readonly randomRotation?: boolean
    readonly assetRef?: string
  }

  readonly dynamics?: {
    readonly speed?: BrushDynamicsSpeed
    readonly pressure?: BrushDynamicsAxis
    readonly tilt?: BrushDynamicsAxis
    readonly jitter?: BrushDynamicsJitter
    readonly curves?: readonly BrushDynamicsCurve[]
  }

  readonly composite?: {
    readonly strokeOpacity?: number
    readonly blendMode?: string
    readonly stampBlendMode?: string
  }

  readonly material?: {
    readonly family: 'none' | 'watercolor' | 'acrylic' | 'oil' | 'smudge'
    /**
     * Per-family params. Structurally typed at author time — presets may pass a
     * `WatercolorParams` (or future `AcrylicParams`, etc.) and the wet-simulation
     * module narrows at runtime. Generic callers may use a raw record.
     */
    readonly params?: import('./wet-sim.js').WatercolorParams | Readonly<Record<string, unknown>>
  }

  readonly effects?: {
    readonly policies: ReadonlyArray<{
      readonly kind: string
      readonly params?: Readonly<Record<string, unknown>>
    }>
  }
}
