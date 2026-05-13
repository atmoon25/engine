import type { Layer, MaterialFamily, MaterialRasterLayer } from '../types/layer.js'
import type { LayerId, StrokeId } from '../types/ids.js'
import type {
  ModuleContext, ModuleDegradationMode, ModuleResult, OfficialEngineModule,
  ProcessedStrokePoint,
} from '../types/module.js'
import { moduleDegraded, moduleOk, moduleWarning } from '../types/module.js'
import type { StrokeSession } from '../types/stroke.js'
import { STANDARD_CAPABILITIES } from '../types/document-package.js'
import type { DocumentSnapshot } from '../types/document.js'
import type { DrawingRenderer, StampCommand } from '../types/renderer.js'
import type { Size } from '../types/primitives.js'
import type { EngineResult } from '../types/result.js'
import { ok } from '../util/result.js'
import {
  MaterialLayerState,
  type MaterialRasterTilePayload,
} from '../materials/material-tile-state.js'
import {
  applyAcrylicLifecycle,
  appendLiveMaterialStamps,
  commitLiveMaterialStroke,
  createLiveMaterialStrokeRuntime,
  type LiveMaterialCommitResult,
  type LiveMaterialStrokeRuntime,
} from '../materials/live-material-stroke.js'

/**
 * Official materials module.
 *
 * Watercolor's GPU wet simulation remains owned by the wet-simulation module.
 * This module owns reusable, sparse material state for material_raster layers,
 * including the production oil/acrylic CPU material path used by the engine
 * stroke router.
 */

export type MaterialState = MaterialLayerState

export type MaterialsModuleOptions = {
  readonly supportedFamilies?: readonly MaterialFamily[]
}

const DEFAULT_FAMILIES: readonly MaterialFamily[] = ['watercolor', 'acrylic', 'oil', 'smudge']

export type MaterialsModule = OfficialEngineModule & {
  readonly id: 'official.materials'
  readonly kind: 'material'
  getLayerState(id: LayerId): MaterialState | null
  createLiveMaterialStrokeRuntime(
    session: StrokeSession,
    documentSize: Size,
  ): LiveMaterialStrokeRuntime | null
  appendLiveMaterialStamps(
    runtime: LiveMaterialStrokeRuntime,
    stamps: readonly StampCommand[],
  ): readonly { readonly tileX: number; readonly tileY: number; readonly tileSize: number; readonly pixels: Uint8Array }[]
  commitLiveMaterialStroke(
    runtime: LiveMaterialStrokeRuntime,
    renderer: DrawingRenderer,
  ): LiveMaterialCommitResult
  applyMaterialRasterStateDelta(payload: MaterialRasterTilePayload): EngineResult<void>
  advanceMaterialTime(dtMs: number, layerId?: LayerId): EngineResult<void>
}

const isMaterialRaster = (layer: Layer): layer is MaterialRasterLayer =>
  layer.kind === 'material_raster'

export const createMaterialsModule = (
  options: MaterialsModuleOptions = {},
): MaterialsModule => {
  const supported = new Set<MaterialFamily>(options.supportedFamilies ?? DEFAULT_FAMILIES)
  const layerStates = new Map<LayerId, MaterialLayerState>()
  const pendingByStroke = new Map<StrokeId, LayerId>()

  const ensureState = (layer: MaterialRasterLayer): MaterialLayerState => {
    let state = layerStates.get(layer.id)
    if (!state) {
      state = new MaterialLayerState({
        layerId: layer.id,
        family: layer.materialFamily,
        ...(layer.materialParams ? { params: layer.materialParams as Readonly<Record<string, unknown>> } : {}),
      })
      layerStates.set(layer.id, state)
    } else {
      state.family = layer.materialFamily
      state.params = { ...(layer.materialParams ?? {}) }
    }
    return state
  }

  const module: MaterialsModule = {
    id: 'official.materials',
    kind: 'material',

    getCapabilities: () => [
      STANDARD_CAPABILITIES.MODULE_MATERIALS,
      STANDARD_CAPABILITIES.LAYER_MATERIAL_RASTER,
    ],

    isSupported: (_ctx: ModuleContext) => true,

    getDegradationMode: (ctx: ModuleContext): ModuleDegradationMode =>
      ctx.performanceTier === 'low' ? 'degraded' : 'full',

    onDocumentOpen(document: DocumentSnapshot): ModuleResult {
      const unsupported: string[] = []
      for (const layer of document.layers) {
        if (!isMaterialRaster(layer)) continue
        if (!supported.has(layer.materialFamily)) {
          unsupported.push(`${layer.id}:${layer.materialFamily}`)
          continue
        }
        ensureState(layer)
      }
      if (unsupported.length > 0) {
        return moduleDegraded('unsupported material families present', { unsupported })
      }
      return moduleOk()
    },

    onDocumentClose(): ModuleResult {
      layerStates.clear()
      pendingByStroke.clear()
      return moduleOk()
    },

    onLayerCreate(layer: Layer): ModuleResult {
      if (!isMaterialRaster(layer)) return moduleOk()
      if (!supported.has(layer.materialFamily)) {
        return moduleWarning(`unsupported family '${layer.materialFamily}'`)
      }
      ensureState(layer)
      return moduleOk()
    },

    onLayerDestroy(layer: Layer): ModuleResult {
      if (isMaterialRaster(layer)) layerStates.delete(layer.id)
      return moduleOk()
    },

    onStrokeBegin(session: StrokeSession): ModuleResult {
      const state = layerStates.get(session.config.targetLayerId)
      if (!state) return moduleOk()
      state.pendingDelta = { strokeId: session.id, deltaPigmentLoad: 0 }
      pendingByStroke.set(session.id, session.config.targetLayerId)
      return moduleOk()
    },

    onStrokeInput(session: StrokeSession, processedPoints: readonly ProcessedStrokePoint[]): ModuleResult {
      const target = pendingByStroke.get(session.id)
      if (!target) return moduleOk()
      const state = layerStates.get(target)
      if (!state || !state.pendingDelta) return moduleOk()
      let added = 0
      for (const point of processedPoints) added += point.pressure * 0.01
      state.pendingDelta = {
        strokeId: state.pendingDelta.strokeId,
        deltaPigmentLoad: state.pendingDelta.deltaPigmentLoad + added,
      }
      return moduleOk()
    },

    onStrokeFinalize(session: StrokeSession): ModuleResult {
      const target = pendingByStroke.get(session.id)
      pendingByStroke.delete(session.id)
      if (!target) return moduleOk()
      const state = layerStates.get(target)
      if (!state || !state.pendingDelta) return moduleOk()
      const cap = state.family === 'acrylic' ? 1 : 4
      state.pigmentLoad = Math.min(cap, Math.max(0, state.pigmentLoad + state.pendingDelta.deltaPigmentLoad))
      state.pendingDelta = null
      return moduleOk()
    },

    onStrokeCancel(session: StrokeSession): ModuleResult {
      const target = pendingByStroke.get(session.id)
      pendingByStroke.delete(session.id)
      if (!target) return moduleOk()
      const state = layerStates.get(target)
      if (state) state.pendingDelta = null
      return moduleOk()
    },

    serializeLayerState(layer: Layer): unknown {
      if (!isMaterialRaster(layer)) return undefined
      return layerStates.get(layer.id)?.serialize()
    },

    deserializeLayerState(layer: Layer, payload: unknown): ModuleResult {
      if (!isMaterialRaster(layer)) return moduleOk()
      if (!supported.has(layer.materialFamily)) {
        return moduleDegraded(`unsupported family '${layer.materialFamily}' on import`)
      }
      const state = ensureState(layer)
      state.restore(payload)
      return moduleOk()
    },

    serializeDocumentState(document: DocumentSnapshot): unknown {
      const layers = document.layers
        .filter((layer): layer is MaterialRasterLayer => isMaterialRaster(layer))
        .map(layer => layer.id)
      if (layers.length === 0) return undefined
      return { layers, supportedFamilies: Array.from(supported) }
    },

    deserializeDocumentState(): ModuleResult {
      return moduleOk()
    },

    getLayerState(id: LayerId): MaterialState | null {
      return layerStates.get(id) ?? null
    },

    createLiveMaterialStrokeRuntime(session: StrokeSession, documentSize: Size): LiveMaterialStrokeRuntime | null {
      const state = layerStates.get(session.config.targetLayerId)
      if (!state) return null
      return createLiveMaterialStrokeRuntime(session, state, documentSize)
    },

    appendLiveMaterialStamps(runtime: LiveMaterialStrokeRuntime, stamps: readonly StampCommand[]) {
      const state = layerStates.get(runtime.layerId)
      if (!state) return []
      return appendLiveMaterialStamps(runtime, state, stamps)
    },

    commitLiveMaterialStroke(runtime: LiveMaterialStrokeRuntime, renderer: DrawingRenderer): LiveMaterialCommitResult {
      const state = layerStates.get(runtime.layerId)
      if (!state) {
        return {
          undoPayload: {
            kind: 'material_raster_state_delta',
            data: { layerId: runtime.layerId, materialTiles: [], visibleTiles: [] },
          },
          redoPayload: {
            kind: 'material_raster_state_delta',
            data: { layerId: runtime.layerId, materialTiles: [], visibleTiles: [] },
          },
          approxBytes: 0,
          noOp: true,
        }
      }
      return commitLiveMaterialStroke(runtime, state, renderer)
    },

    applyMaterialRasterStateDelta(payload: MaterialRasterTilePayload): EngineResult<void> {
      const state = layerStates.get(payload.layerId)
      if (!state) return ok(undefined)
      for (const snapshot of payload.materialTiles) state.setTileFromSnapshot(snapshot)
      if (payload.pigmentLoad !== undefined) state.pigmentLoad = payload.pigmentLoad
      if (payload.clockMs !== undefined) state.clockMs = payload.clockMs
      return ok(undefined)
    },

    advanceMaterialTime(dtMs: number, layerId?: LayerId): EngineResult<void> {
      if (!Number.isFinite(dtMs) || dtMs < 0) return ok(undefined)
      const states = layerId ? [layerStates.get(layerId)].filter(Boolean) as MaterialLayerState[] : Array.from(layerStates.values())
      for (const state of states) applyAcrylicLifecycle(state, dtMs)
      return ok(undefined)
    },
  }

  return module
}
