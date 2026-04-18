import type { LayerId } from '../types/ids.js'
import { layerId } from '../types/ids.js'
import type {
  BlendMode, GroupLayer, Layer, LayerKind, LiveFxLayer, MaterialFamily,
  MaterialRasterLayer, PaintRasterLayer,
} from '../types/layer.js'
import { nextId } from '../util/id.js'

export type CreateLayerOptions = {
  readonly kind: LayerKind
  readonly name: string
  readonly id?: LayerId
  readonly visible?: boolean
  readonly locked?: boolean
  readonly opacity?: number
  readonly blendMode?: BlendMode
  readonly children?: readonly LayerId[]
  readonly liveFxPolicy?: { readonly kind: string; readonly params?: Readonly<Record<string, unknown>> }
  readonly materialFamily?: MaterialFamily
  readonly materialParams?: Readonly<Record<string, unknown>>
  readonly effectType?: string
  readonly effectParams?: Readonly<Record<string, unknown>>
}

export const createLayer = (options: CreateLayerOptions): Layer => {
  const id = options.id ?? layerId(nextId('layer'))
  const visible = options.visible ?? true
  const locked = options.locked ?? false
  const opacity = options.opacity ?? 1
  const blendMode: BlendMode = options.blendMode ?? 'normal'
  switch (options.kind) {
    case 'paint_raster': {
      const layer: PaintRasterLayer = {
        kind: 'paint_raster',
        id, name: options.name, visible, locked, opacity, blendMode,
      }
      return layer
    }
    case 'material_raster': {
      const family: MaterialFamily = options.materialFamily ?? 'watercolor'
      const layer: MaterialRasterLayer = {
        kind: 'material_raster',
        id, name: options.name, visible, locked, opacity, blendMode,
        materialFamily: family,
        ...(options.materialParams !== undefined ? { materialParams: { ...options.materialParams } } : {}),
      }
      return layer
    }
    case 'group': {
      const layer: GroupLayer = {
        kind: 'group',
        id, name: options.name, visible, locked, opacity, blendMode,
        children: options.children ?? [],
      }
      return layer
    }
    case 'live_fx': {
      const policy = options.liveFxPolicy ?? { kind: 'noop' }
      const layer: LiveFxLayer = {
        kind: 'live_fx',
        id, name: options.name, visible, locked, opacity, blendMode,
        policy,
        ...(options.effectType !== undefined ? { effectType: options.effectType } : { effectType: policy.kind }),
        ...(options.effectParams !== undefined
          ? { effectParams: { ...options.effectParams } }
          : (policy.params ? { effectParams: { ...policy.params } } : {})),
      }
      return layer
    }
  }
}
