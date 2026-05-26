/**
 * SubstratePresetManager — wraps SurfaceRegistry to manage
 * built-in substrate presets and provide preset-specific lookup.
 *
 * The manager handles:
 * - Registration of all 7 built-in presets as procedural surfaces
 * - Lookup of preset definitions by ID
 * - Listing available presets
 * - Checking whether a surface ID matches a known preset
 *
 * Registration delegates to SurfaceRegistry, which handles the
 * procedural generation and metadata storage. The manager is the
 * "preset-aware" layer above the generic registry.
 */

import type { SubstrateDefinition, SubstratePresetId } from '../types/substrate.js'
import { SUBSTRATE_PRESET_IDS } from '../types/substrate.js'
import type { SurfaceRegistry } from './surface-registry.js'
import { BUILTIN_SUBSTRATE_PRESETS } from './substrate-presets.js'
import { generateSubstrateRgba } from './substrate-generator.js'

// =============================================================================
// Preset Definition Lookup
// =============================================================================

/** Map from preset ID to SubstrateDefinition for O(1) lookup. */
const buildPresetMap = (): ReadonlyMap<string, SubstrateDefinition> => {
  const map = new Map<string, SubstrateDefinition>()
  for (const preset of BUILTIN_SUBSTRATE_PRESETS) {
    map.set(preset.id, preset)
  }
  return map
}

const presetMap = buildPresetMap()

// =============================================================================
// Manager
// =============================================================================

export class SubstratePresetManager {
  /**
   * @param registry - The SurfaceRegistry to register surfaces into.
   *   Shared with the engine so that substrate surfaces are available
   *   to both the renderer (for blank-document rendering) and the
   *   material layer system (for brush interaction data).
   */
  constructor(private readonly registry: SurfaceRegistry) {}

  /**
   * Register all 7 built-in substrate presets as procedural surfaces.
   *
   * Each preset generates a Float32Array RGBA texture using its
   * SubstrateDefinition. The SurfaceRegistry handles the procedural
   * generation via the surface-registry's existing procedural source
   * pipeline.
   *
   * Call this during engine boot to make presets available before
   * the first document is created. Idempotent: re-registering the
   * same preset ID overwrites (upsert semantics).
   */
  registerDefaultPresets(): void {
    for (const preset of BUILTIN_SUBSTRATE_PRESETS) {
      this.registerPreset(preset)
    }
  }

  /**
   * Register a single substrate preset as a procedural surface.
   * The generator is a closure that calls generateSubstrateRgba
   * with the preset's definition at registration time.
   */
  registerPreset(preset: SubstrateDefinition): void {
    const { id, tileSize } = preset
    this.registry.register(id, {
      kind: 'procedural',
      generator: (width, height, seed) =>
        generateSubstrateRgba(preset, width, height, seed),
      width: tileSize,
      height: tileSize,
    })
  }

  /**
   * Look up a preset definition by its ID.
   * Returns null for unknown IDs or custom (non-built-in) substrates.
   */
  getPresetDefinition(id: string): SubstrateDefinition | null {
    return presetMap.get(id) ?? null
  }

  /**
   * Return the list of all built-in preset IDs.
   */
  getPresetList(): readonly SubstratePresetId[] {
    return SUBSTRATE_PRESET_IDS
  }

  /**
   * Check whether the given ID is a known built-in substrate preset.
   */
  isRegisteredPreset(id: string): boolean {
    return presetMap.has(id)
  }
}

/**
 * Default tile size used by the preset manager for procedural
 * substrate generation. Matches the preset definitions' tileSize.
 * Exported for test assertions.
 */
export const SUBSTRATE_DEFAULT_TILE_SIZE = 1024
