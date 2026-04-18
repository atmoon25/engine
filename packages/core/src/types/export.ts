export type ExportFormat = 'png' | 'webp' | 'jpeg'

export type ExportBackground =
  | { readonly kind: 'transparent' }
  | { readonly kind: 'solid'; readonly r: number; readonly g: number; readonly b: number; readonly a: number }

export type ExportRegion =
  | { readonly kind: 'document' }
  | { readonly kind: 'viewport' }
  | { readonly kind: 'crop'; readonly x: number; readonly y: number; readonly width: number; readonly height: number }

export type FlatExportOptions = {
  readonly format: ExportFormat
  readonly quality?: number
  readonly background: ExportBackground
  readonly region: ExportRegion
  readonly scale?: number
}

export type FlatExportResult = {
  readonly format: ExportFormat
  readonly blob: Blob
  readonly width: number
  readonly height: number
}
