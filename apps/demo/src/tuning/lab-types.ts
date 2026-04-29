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

import type { BrushDefinition } from '@drawtopia/engine-core'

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
   * Per-strip controls. The order is preserved in the UI.
   */
  readonly controls: readonly LabControl[]
}

export type TuningLabSpec = {
  readonly basePresetId: string
  readonly layer: LabLayerKind
  readonly strokePattern: LabStrokePattern
  readonly tickCount?: number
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
}
