import type { PaintImageAssetId } from './fill.js'

/**
 * Host-supplied image source for {@link PaintImagePaintSource}. v1 only
 * accepts pre-decoded RGBA8 pixels — keeps the engine's dependency
 * surface tiny and matches what the existing mask-source path takes.
 *
 * `data.length` MUST equal `width * height * 4`. Pixels are stored
 * row-major top-down (consistent with `ImageData`).
 */
export type PaintImageSource = {
  readonly kind: 'rgba8'
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

/**
 * Read-only view of a registered paint image. The engine owns `data`;
 * callers must treat it as immutable. The {@link PaintImageRegistry}
 * exposes a defensive-copy variant for hosts that need to write.
 */
export type PaintImageAsset = {
  readonly id: PaintImageAssetId
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
  readonly name?: string
  readonly createdAt: number
}

/** Lighter-weight metadata — no pixel buffer. */
export type PaintImageInfo = {
  readonly id: PaintImageAssetId
  readonly width: number
  readonly height: number
  readonly name?: string
  readonly createdAt: number
}
