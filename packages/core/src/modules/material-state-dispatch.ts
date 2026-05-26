import type { MaterialStateDelta } from '../types/material-state-delta.js'
import type { ModuleResult } from '../types/module.js'
import { moduleDegraded, moduleOk } from '../types/module.js'
import type { EngineResult } from '../types/result.js'
import { err, ok } from '../util/result.js'
import type { ModuleRegistry } from '../registry/module-registry.js'
import type { MaterialsModule } from './materials-module.js'

/**
 * Apply a material state delta for undo/redo.
 *
 * Routes to the correct module based on the delta's `family` discriminator:
 *   - `watercolor` → wet-simulation module (id: 'official.wet-simulation')
 *   - `acrylic | oil | smudge` → materials module (id: 'official.materials')
 *
 * Returns an EngineResult; the history store swallows failures gracefully.
 */
export const applyMaterialStateDelta = (
  delta: MaterialStateDelta,
  modules: ModuleRegistry,
): EngineResult<void> => {
  switch (delta.family) {
    case 'watercolor': {
      // Watercolor: dispatch to wet-simulation module.
      // In Phase 1 this is a no-op — the wet-sim module doesn't yet have
      // an applyMaterialDelta hook. The renderer handles GPU texture
      // save/restore in Phase 3 (see Plan §4).
      const wetSim = modules.get('official.wet-simulation')
      if (!wetSim || typeof (wetSim as unknown as Record<string, unknown>).applyMaterialDelta !== 'function') {
        return ok(undefined)  // Graceful no-op — undo of watercolor state not yet wired
      }
      const fn = (wetSim as unknown as { applyMaterialDelta(d: MaterialStateDelta): ModuleResult }).applyMaterialDelta
      const result = fn.call(wetSim, delta)
      return result.status === 'success' ? ok(undefined) : ok(undefined)
    }

    case 'acrylic':
    case 'oil':
    case 'smudge': {
      // Acrylic/Oil/Smudge: dispatch to materials module.
      if (delta.payload.kind !== delta.family) {
        return err('invalid_argument',
          `material family/delta kind mismatch: family='${delta.family}' kind='${delta.payload.kind}'`)
      }
      const materials = modules.get('official.materials') as MaterialsModule | null
      if (!materials) {
        return err('unsupported_feature',
          `no materials module registered for family '${delta.family}'`)
      }

      const payload = delta.payload
      const tilePayload = {
        layerId: payload.layerId,
        pigmentLoad: payload.pigmentLoad,
        clockMs: payload.clockMs,
        materialTiles: payload.tiles,
        visibleTiles: [] as readonly { readonly tileX: number; readonly tileY: number; readonly tileSize: number; readonly pixels: Uint8Array }[],
      }

      const applied = materials.applyMaterialRasterStateDelta(tilePayload)
      if (!applied.ok) return applied
      return ok(undefined)
    }
  }
}

/**
 * Build a MaterialStateDelta-backed history payload for undo/redo.
 * Returns the payload kind string ('material_state_delta') and the payload data.
 *
 * This is a factory function for use in stroke-finalize or any op that
 * produces material state deltas.
 */
export const buildMaterialStateDeltaPayload = (
  delta: MaterialStateDelta,
): { readonly kind: 'material_state_delta'; readonly data: MaterialStateDelta } => ({
  kind: 'material_state_delta',
  data: delta,
})

/**
 * Estimate byte cost of a material state delta for history budget tracking.
 */
export const materialStateDeltaBytes = (delta: MaterialStateDelta): number => {
  switch (delta.family) {
    case 'watercolor': {
      let bytes = 0
      bytes += 8 + 8 + 8 + 8 // rect: x, y, width, height as numbers
      bytes += delta.payload.wetnessMax ? 8 : 0
      bytes += 64 // rough estimate for resolvedParams JSON
      for (const tile of delta.payload.tiles) {
        bytes += 4 + 4  // tx, ty
        bytes += tile.wetMapRle.byteLength ?? 0
        bytes += tile.pigmentARle.byteLength ?? 0
        bytes += tile.velocityRle.byteLength ?? 0
      }
      return bytes
    }
    case 'acrylic':
    case 'oil':
    case 'smudge': {
      let bytes = 0
      bytes += 8 + 8 // pigmentLoad, clockMs
      for (const tile of delta.payload.tiles) {
        bytes += 4 + 4 + 4 // tileX, tileY, tileSize
        if (tile.empty) { bytes += 1; continue }
        if (tile.channels) {
          for (const chan of Object.values(tile.channels)) {
            bytes += (chan?.length ?? 0) * 4
          }
        }
      }
      return bytes
    }
  }
}
