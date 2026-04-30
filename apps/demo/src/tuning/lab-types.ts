/**
 * Engine Tuning Wizard — lab spec types.
 *
 * A "lab" is the live tuning surface for a step: an isolated engine
 * + canvas with N parallel strips. Each strip applies its own brush
 * mutations and renders a real engine stroke. The user adjusts each
 * strip's controls and sees the stroke re-render. For watercolor
 * strips the lab also runs wet-sim ticks before baking.
 *
 * Strips and controls are declarative data so a step's lab spec
 * sits next to the rest of its config in the registry.
 */

import type {
  BrushDefinition, PaintSource, PaintSourceStrokeSamplingSpace,
} from '@drawtopia/engine-core'

export type LabStrokePattern =
  | 'straight'
  | 'scurve'
  | 'pressure-ramp'
  | 'jagged'
  | 'single-stamp'

export type LabLayerKind = 'paint_raster' | 'watercolor'

/**
 * A single editable control bound to a lab strip. The `apply`
 * function mutates the brush definition (or a side-band override
 * object the lab will splice into the brush) using the current
 * value. Controls are typed by `kind` so the lab renders the right
 * widget.
 */
export type LabControl =
  | {
      readonly kind: 'slider'
      readonly id: string
      readonly label: string
      readonly min: number
      readonly max: number
      readonly step: number
      readonly defaultValue: number
      readonly unit?: string
      readonly apply: (def: BrushDefinition, value: number) => BrushDefinition
    }
  | {
      readonly kind: 'select'
      readonly id: string
      readonly label: string
      readonly options: readonly { value: string; label: string }[]
      readonly defaultValue: string
      readonly apply: (def: BrushDefinition, value: string) => BrushDefinition
    }
  | {
      readonly kind: 'toggle'
      readonly id: string
      readonly label: string
      readonly defaultValue: boolean
      readonly apply: (def: BrushDefinition, value: boolean) => BrushDefinition
    }
  | {
      readonly kind: 'color'
      readonly id: string
      readonly label: string
      readonly defaultValue: string
      readonly apply: (def: BrushDefinition, value: string) => BrushDefinition
    }

export type LabStrip = {
  readonly id: string
  readonly label: string
  readonly description?: string
  readonly stroke?: LabStrokePattern
  readonly tickCount?: number
  readonly strokeColor?: { r: number; g: number; b: number; a: number }
  /**
   * Initial mutation applied before any control overrides. Used to
   * set the strip's seed value (e.g. "minimum spacing").
   */
  readonly initialMutate?: (def: BrushDefinition) => BrushDefinition
  /**
   * Optional PaintSource for this strip. Lets a strip render with a
   * gradient / rainbow / pattern instead of the default solid
   * color. The factory receives the strip rect plus the current
   * `paintSourceControls` values so the user can tune gradient
   * stops, pattern size, repeat mode, etc.
   */
  readonly paintSource?: LabPaintSourceFactory
  /**
   * Per-strip controls that mutate the PaintSource (gradient stops,
   * pattern size, etc.). The lab renders these inline next to the
   * brush controls so the user can tune the actual nuts and bolts of
   * the PaintSource being demonstrated, not just brush size and
   * opacity.
   */
  readonly paintSourceControls?: readonly LabPaintSourceControl[]
  /**
   * `paintSamplingSpace` for the strip's stroke. Defaults to
   * `'document'` to match engine semantics. Useful for the
   * sampling-space step.
   */
  readonly samplingSpace?: PaintSourceStrokeSamplingSpace
  /**
   * Per-strip controls. The order is preserved in the UI.
   */
  readonly controls: readonly LabControl[]
  /**
   * An optional underlay stroke drawn BEFORE the main stroke. Used
   * by composite / eraser strips so the blend mode (or
   * destination-out erase) has something to composite against. The
   * underlay uses the same brush family but with its own optional
   * mutation + paint source.
   */
  readonly underlay?: LabUnderlay
}

export type LabUnderlay = {
  /**
   * Either a fully-formed PaintSource (e.g. solid color) or a
   * factory that takes the strip rect and returns one. The lab
   * passes the strip's pixel band so the underlay can be sized to
   * the strip.
   */
  readonly paint: PaintSource | ((rect: LabStripRect) => PaintSource)
  readonly brushMutate?: (def: BrushDefinition) => BrushDefinition
  readonly samplingSpace?: PaintSourceStrokeSamplingSpace
  readonly strokeShape?: LabStrokePattern
}

/**
 * Strip-local rect the PaintSource factory receives. The lab calls
 * the factory once per stroke, passing the strip's pixel band so
 * gradients / patterns can be authored in document coordinates
 * pinned to the strip.
 */
export type LabStripRect = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * A single editable control bound to a strip's PaintSource. Mirrors
 * `LabControl` but the value flows into the PaintSource factory's
 * params bag rather than a brush mutation.
 */
export type LabPaintSourceControl =
  | {
      readonly kind: 'slider'
      readonly id: string
      readonly label: string
      readonly min: number
      readonly max: number
      readonly step: number
      readonly defaultValue: number
      readonly unit?: string
    }
  | {
      readonly kind: 'select'
      readonly id: string
      readonly label: string
      readonly options: readonly { value: string; label: string }[]
      readonly defaultValue: string
    }
  | {
      readonly kind: 'toggle'
      readonly id: string
      readonly label: string
      readonly defaultValue: boolean
    }
  | {
      readonly kind: 'color'
      readonly id: string
      readonly label: string
      readonly defaultValue: string
    }

export type LabPaintSourceParams = Readonly<Record<string, number | string | boolean>>

export type LabPaintSourceFactory = ((
  rect: LabStripRect,
  params: LabPaintSourceParams,
) => PaintSource) & {
  /**
   * Optional default control set for this factory. The lab uses
   * these when a strip declares `paintSource` without an explicit
   * `paintSourceControls` so adding a new strip doesn't require
   * specifying both. Strip-level `paintSourceControls` always wins
   * if provided.
   */
  readonly defaultControls?: readonly LabPaintSourceControl[]
}

export type TuningLabSpec = {
  readonly basePresetId: string
  readonly layer: LabLayerKind
  readonly strokePattern: LabStrokePattern
  readonly tickCount?: number
  /**
   * Override the per-strip canvas height in pixels. Defaults to ~110;
   * size-driven labs (where a "max" stroke is large) bump this to
   * ~200 so the maximum-size brush actually fits in its preview.
   */
  readonly stripHeight?: number
  /**
   * Strips render top-to-bottom. The lab chooses canvas height from
   * the number of strips × the per-strip height.
   */
  readonly strips: readonly LabStrip[]
  /**
   * Free-form description rendered above the canvas. Optional but
   * highly recommended — it tells the user what to look for in this
   * particular lab. Keep it short.
   */
  readonly headline?: string
  /**
   * When true and the lab targets the watercolor layer, replay
   * advances the wet-sim a few ticks per animation frame so the
   * user can watch diffusion / drying play out instead of seeing
   * the final baked result snap into place. Defaults to false
   * (synchronous bake).
   */
  readonly animateDrying?: boolean
}

