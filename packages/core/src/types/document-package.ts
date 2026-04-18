import type { BlendMode } from './layer.js'
import type { ViewportState } from './viewport.js'

/**
 * Plan section 5 — canonical rich document schema. `DocumentSnapshot` remains
 * the runtime view; `DrawingDocument` is the serializable, versioned shape
 * used for rich import/export.
 */
export type DrawingDocument = {
  readonly id: string
  readonly version: string
  readonly capabilities: readonly string[]
  readonly metadata: DocumentMetadata
  readonly size: { readonly width: number; readonly height: number }
  readonly root: readonly LayerNode[]
  readonly viewportState?: ViewportState
}

export type DocumentMetadata = {
  readonly name?: string
  readonly createdAt?: number
  readonly updatedAt?: number
  readonly author?: string
  readonly tags?: readonly string[]
  readonly appMetadata?: Readonly<Record<string, unknown>>
}

export type LayerBaseNode = {
  readonly id: string
  readonly name: string
  readonly visible: boolean
  readonly locked: boolean
  readonly opacity: number
  readonly blendMode: BlendMode
  readonly metadata?: Readonly<Record<string, unknown>>
}

export type PaintRasterLayerNode = LayerBaseNode & {
  readonly kind: 'paint_raster'
  readonly rasterRef: string
}

export type MaterialRasterLayerNode = LayerBaseNode & {
  readonly kind: 'material_raster'
  readonly materialFamily: 'watercolor' | 'acrylic' | 'oil' | 'smudge'
  readonly visibleRasterRef?: string
  readonly materialStateRef: string
  readonly materialParams?: Readonly<Record<string, unknown>>
}

export type LiveFxLayerNode = LayerBaseNode & {
  readonly kind: 'live_fx'
  readonly effectType: string
  readonly effectStateRef: string
  readonly effectParams?: Readonly<Record<string, unknown>>
}

export type GroupLayerNode = LayerBaseNode & {
  readonly kind: 'group'
  readonly children: readonly LayerNode[]
}

export type LayerNode =
  | PaintRasterLayerNode
  | MaterialRasterLayerNode
  | LiveFxLayerNode
  | GroupLayerNode

export type AssetManifestEntry = {
  readonly id: string
  readonly kind: 'shape' | 'texture' | 'effect' | 'other'
  readonly source: 'embedded' | 'linked'
  readonly mimeType?: string
  readonly pathOrUrl?: string
  readonly checksum?: string
  readonly sizeBytes?: number
  readonly metadata?: Readonly<Record<string, unknown>>
}

export type PayloadManifestEntry = {
  readonly id: string
  readonly kind: string
  readonly ownerModuleId?: string
  readonly sizeBytes?: number
  readonly metadata?: Readonly<Record<string, unknown>>
}

export type DocumentPackageManifest = {
  readonly version: string
  readonly capabilities: readonly string[]
  readonly document: DrawingDocument
  readonly assets: readonly AssetManifestEntry[]
  readonly payloads: readonly PayloadManifestEntry[]
  readonly metadata?: Readonly<Record<string, unknown>>
}

/** Plan section 5 — recommended capability keys. */
export const STANDARD_CAPABILITIES = {
  LAYER_PAINT_RASTER: 'layer:paint_raster',
  LAYER_MATERIAL_RASTER: 'layer:material_raster',
  LAYER_LIVE_FX: 'layer:live_fx',
  LAYER_GROUP: 'layer:group',
  MODULE_MATERIALS: 'module:materials',
  MODULE_EFFECTS: 'module:effects',
  FEATURE_GROUP_LAYERS: 'feature:group_layers',
} as const

export type StandardCapability = typeof STANDARD_CAPABILITIES[keyof typeof STANDARD_CAPABILITIES]

/** Current Phase 1 schema version — bumped when shape changes. */
export const DRAWING_DOCUMENT_VERSION = '1.0.0'
