import type { DocumentId, LayerId } from './ids.js'
import type { Layer } from './layer.js'
import type { Size } from './primitives.js'

export type DocumentBackground =
  | 'transparent'
  | { readonly r: number; readonly g: number; readonly b: number; readonly a: number }

export type DocumentDefinition = {
  readonly id: DocumentId
  readonly name: string
  readonly size: Size
  readonly background: DocumentBackground
  readonly initialLayers?: readonly Layer[]
}

export type DocumentSnapshot = {
  readonly id: DocumentId
  readonly name: string
  readonly size: Size
  readonly background: DocumentBackground
  readonly layers: readonly Layer[]
  readonly layerOrder: readonly LayerId[]
  readonly activeLayerId: LayerId | null
}
