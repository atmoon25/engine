/**
 * Bounded LRU cache for expanded region masks. Keys include the region
 * map version stamp, so a fresh `detectRegionsFromRGBA` run never
 * collides with a stale cached mask from a previous image.
 */

import { COLORING_PAGE_REGION_DEFAULTS } from './coloring-page-region-detection.js'

export type ExpandedMaskCacheKey = {
  readonly version: number
  readonly regionId: number
  readonly dilationRadius: number
  readonly width: number
  readonly height: number
}

export const expandedMaskCacheKey = (k: ExpandedMaskCacheKey): string =>
  `${k.version}:${k.regionId}:${k.dilationRadius}:${k.width}x${k.height}`

/**
 * Insertion-ordered LRU cache. We rely on the fact that
 * `Map.prototype.keys()` enumerates keys in insertion order — moving a
 * key by `delete + set` re-inserts it at the end, and the oldest key
 * is the first one out of `keys().next()`.
 */
export class ExpandedMaskCache {
  private readonly entries = new Map<string, Uint8Array>()
  private readonly maxSize: number

  constructor(maxSize: number = COLORING_PAGE_REGION_DEFAULTS.maxCachedMasks) {
    if (!Number.isFinite(maxSize) || maxSize <= 0 || Math.floor(maxSize) !== maxSize) {
      throw new Error(`ExpandedMaskCache: maxSize must be a positive integer (got ${maxSize})`)
    }
    this.maxSize = maxSize
  }

  get(key: ExpandedMaskCacheKey): Uint8Array | undefined {
    const k = expandedMaskCacheKey(key)
    const v = this.entries.get(k)
    if (v === undefined) return undefined
    // Move to most-recently-used.
    this.entries.delete(k)
    this.entries.set(k, v)
    return v
  }

  set(key: ExpandedMaskCacheKey, value: Uint8Array): void {
    const k = expandedMaskCacheKey(key)
    if (this.entries.has(k)) this.entries.delete(k)
    this.entries.set(k, value)
    while (this.entries.size > this.maxSize) {
      const oldest = this.entries.keys().next()
      if (oldest.done || oldest.value === undefined) break
      this.entries.delete(oldest.value)
    }
  }

  clear(): void {
    this.entries.clear()
  }

  get size(): number {
    return this.entries.size
  }

  get capacity(): number {
    return this.maxSize
  }
}
