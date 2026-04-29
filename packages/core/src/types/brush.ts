export type BrushSmoothingMode = 'none' | 'ema' | 'catmull' | 'bezier' | 'hybrid'

export type BrushShapeKind =
  | 'circle' | 'soft-circle' | 'ring' | 'rectangle' | 'custom'

/**
 * Built-in brush texture procedural kinds, plus the `'custom'` slot for
 * externally supplied RGBA alpha bitmaps. Brush textures are coverage-
 * only — they multiply the per-pixel alpha and never supply color. The
 * authoring contract is:
 *
 *   PaintSource = what color/gradient/pattern/image appears
 *   Brush texture = coverage / alpha breakup only
 *
 * Procedural kinds are evaluated by a deterministic closed-form sampler
 * (see `sampleProceduralTextureAlpha`). The `'custom'` kind reads the
 * registered `assetRef`'s alpha channel.
 *
 * Library kinds (v1 + texture-library pass):
 *
 *   - `none`         — texture disabled (alpha multiplier is 1)
 *   - `grain`        — fine organic lattice noise; bristly speckle
 *   - `paper-grain`  — subtler, denser fractal noise; cold-press paper
 *   - `chalk`        — broken chunky dropouts with powdery edges
 *   - `crayon`       — directional wax-streak striation
 *   - `weave`        — woven horizontal/vertical thread structure
 *   - `canvas`       — finer regular cross-fiber tooth
 *   - `dots`         — repeated soft disc lattice
 *   - `speckle`      — sparse hash-driven pinprick dropouts
 *   - `sponge`       — large irregular organic cells
 *   - `hatch`        — parallel line breakup
 *   - `crosshatch`   — two crossed hatch layers
 *   - `custom`       — RGBA alpha bitmap from `assetRef`
 */
export type BrushTextureKind =
  | 'none'
  | 'grain'
  | 'paper-grain'
  | 'chalk'
  | 'crayon'
  | 'weave'
  | 'canvas'
  | 'dots'
  | 'speckle'
  | 'sponge'
  | 'hatch'
  | 'crosshatch'
  | 'custom'

/**
 * Brush texture coverage mapping. Decides which coordinate space the
 * brush texture's alpha is sampled in:
 *
 *   - `document` — **canvas-fixed** alpha field. UV is in raw doc
 *     pixels, so the same `(docX, docY)` always reads the same
 *     texture cell. Separate strokes line up to one shared canvas
 *     grid ("scratch-off paper" / canvas tooth feel). Stamp pose
 *     and stroke direction do not move the pattern.
 *   - `per-stroke` — **stroke-local** alpha field. The texture
 *     follows the stroke path: U is `cumulativeStrokeDistance +
 *     (pixel - stamp.position) · tangent`, V is the pixel's
 *     perpendicular distance from the stamp center along that
 *     tangent. Phase resets per stroke (cumulative distance starts
 *     at 0 each `beginStroke`); the U axis rotates with the stamp
 *     tangent, so reversing stroke direction reverses the pattern.
 *     Separate strokes do **not** line up to a shared canvas-fixed
 *     pattern — each stroke carries its own continuous
 *     stroke-axis pattern. Best for crayon streaks, hatch along
 *     stroke, continuous brush feels.
 *   - `per-stamp` — **dab-local** alpha field. Stamp-local UV with
 *     one full texture revolution per stamp footprint, so the
 *     texture re-anchors on every dab. Best for sponge / stampy
 *     dab effects.
 *   - `rolling` — true roller / brush-wheel behavior. PaintSource
 *     strokes do not support this in v1; iceboxed pending a CPU
 *     rolling sampler that matches the renderer-side semantics.
 *     Use `document`, `per-stroke`, or `per-stamp` instead.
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
