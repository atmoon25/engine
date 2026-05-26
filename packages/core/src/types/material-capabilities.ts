import type { MaterialFamily } from './layer.js'

export type MaterialCapabilityKey = `${MaterialFamily}:${string}`

export const WATERCOLOR_CAPABILITIES = {
  CONSTRAINED_STROKES: 'watercolor:constrained-strokes' as MaterialCapabilityKey,
  TEXTURED_SPLAT_DEPOSIT: 'watercolor:textured-splat-deposit' as MaterialCapabilityKey,
  PER_PIXEL_PAINT_SOURCE: 'watercolor:per-pixel-paint-source' as MaterialCapabilityKey,
  PAPER_TEXTURE: 'watercolor:paper-texture' as MaterialCapabilityKey,
} as const

export const ACRYLIC_CAPABILITIES = {
  LIVE_MATERIAL_PREVIEW: 'acrylic:live-material-preview' as MaterialCapabilityKey,
  HEIGHT_LIGHTING: 'acrylic:height-lighting' as MaterialCapabilityKey,
  MATERIAL_DEBUG_VIEW: 'acrylic:material-debug-view' as MaterialCapabilityKey,
} as const
