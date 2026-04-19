import type { LayerId } from './ids.js'

export type LayerKind = 'paint_raster' | 'material_raster' | 'group' | 'live_fx'

export type BlendMode =
  | 'normal' | 'multiply' | 'screen' | 'overlay'
  | 'darken' | 'lighten' | 'destination-out'

export type LayerCommonProps = {
  readonly id: LayerId
  readonly name: string
  readonly visible: boolean
  readonly locked: boolean
  readonly opacity: number
  readonly blendMode: BlendMode
}

export type PaintRasterLayer = LayerCommonProps & {
  readonly kind: 'paint_raster'
}

export type MaterialFamily = 'watercolor' | 'acrylic' | 'oil' | 'smudge'

export type MaterialRasterLayer = LayerCommonProps & {
  readonly kind: 'material_raster'
  readonly materialFamily: MaterialFamily
  /**
   * Per-family layer params (sheet-scoped: paper identity, absorbency, initial
   * wetness). A watercolor layer should pass `WatercolorLayerParams`.
   */
  readonly materialParams?:
    | import('./wet-sim.js').WatercolorLayerParams
    | Readonly<Record<string, unknown>>
}

export type GroupLayer = LayerCommonProps & {
  readonly kind: 'group'
  readonly children: readonly LayerId[]
}

export type LiveFxLayer = LayerCommonProps & {
  readonly kind: 'live_fx'
  readonly policy: { readonly kind: string; readonly params?: Readonly<Record<string, unknown>> }
  readonly effectType?: string
  readonly effectParams?: Readonly<Record<string, unknown>>
}

export type Layer = PaintRasterLayer | MaterialRasterLayer | GroupLayer | LiveFxLayer
