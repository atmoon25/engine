/**
 * Engine-native region maps. A binary mask answers "is this pixel
 * allowed?"; a region map answers "what region does this pixel belong
 * to?". Region IDs are positive integers; 0 means "no region / blocked /
 * line art / transparent".
 *
 * Region maps are document-size-bound and engine-owned after registration
 * (host-supplied data is copied at register time). v1 is runtime-only —
 * region maps do not survive a document close, import, or re-create. See
 * `docs/region-maps.md` for the runtime → persistent roadmap.
 */

/** Stable id for a registered region map entry. */
export type RegionMapId = string

/**
 * Region identifier. Always a finite non-negative integer. 0 is the
 * sentinel "no region" value; positive numbers are caller-defined region
 * ids the host paints through {@link RegionMapSource.data}.
 */
export type RegionId = number

/** Sentinel "no region / blocked / line art / transparent". */
export const REGION_NONE: RegionId = 0

/** Highest representable region id under the `uint8` storage format. */
export const MAX_REGION_ID_U8 = 255

/** Highest representable region id under the `uint16` storage format. */
export const MAX_REGION_ID_U16 = 65535

/**
 * Storage format. `uint8` is enough for typical coloring pages (≤ 255
 * distinct regions); `uint16` covers complex artwork without forcing a
 * future API rewrite. Hosts pick the format implicitly via the
 * {@link RegionMapSource} kind they register.
 */
export type RegionMapFormat = 'uint8' | 'uint16'

/**
 * Uint8 region map. One byte per pixel, row-major, length
 * `width * height`. Pixel value 0 means "no region"; positive values are
 * region ids.
 */
export type Uint8RegionMapSource = {
  readonly kind: 'uint8-region-map'
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

/**
 * Uint16 region map. One 16-bit word per pixel, row-major, length
 * `width * height`. Pixel value 0 means "no region"; positive values are
 * region ids up to {@link MAX_REGION_ID_U16}.
 */
export type Uint16RegionMapSource = {
  readonly kind: 'uint16-region-map'
  readonly width: number
  readonly height: number
  readonly data: Uint16Array
}

export type RegionMapSource =
  | Uint8RegionMapSource
  | Uint16RegionMapSource

/**
 * Read-only view of a registered region map. The `data` buffer is a
 * snapshot the registry owns; callers must treat it as read-only. Public
 * engine accessors return a defensive copy of `data` so callers can
 * never mutate registry-owned memory.
 *
 * `regionIds` lists the positive ids actually present in the map (0 is
 * never included). Order is ascending.
 */
export type RegionMapAsset = {
  readonly id: RegionMapId
  readonly width: number
  readonly height: number
  readonly format: RegionMapFormat
  readonly data: Uint8Array | Uint16Array
  readonly name?: string
  readonly createdAt: number
  readonly regionIds: readonly RegionId[]
}

/** Lighter-weight metadata view. Same shape minus the pixel buffer. */
export type RegionMapInfo = {
  readonly id: RegionMapId
  readonly width: number
  readonly height: number
  readonly format: RegionMapFormat
  readonly name?: string
  readonly createdAt: number
  readonly regionIds: readonly RegionId[]
}
