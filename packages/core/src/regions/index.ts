export { RegionMapRegistry } from './region-map-registry.js'
export type { RegisterRegionMapInput } from './region-map-registry.js'
export { resolveRegionMapSource } from './region-map-source.js'
export type { ResolvedRegionMapSource } from './region-map-source.js'
export {
  buildRegionBinaryMask, getRegionIdAtPointInMap, regionContainsId,
} from './region-map-evaluator.js'
export { analyzeRegionMap } from './region-map-analysis.js'
export type { RegionStats, RegionMapStats } from './region-map-analysis.js'
export {
  COLORING_PAGE_REGION_CLEANUP_DEFAULTS,
  cleanupRegionMap,
  closeTinyLineGaps,
  mergeTinyRegions,
  removeIsolatedLineNoise,
  renumberRegions,
} from './region-map-cleanup.js'
export type {
  RegionCleanupOptions, RegionCleanupResult,
} from './region-map-cleanup.js'
