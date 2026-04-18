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

/**
 * Plan section 3 + 10 — official materials module. Owns persistent state for
 * `material_raster` layers; never mutates document structure directly. The
 * runtime simulation surface lives outside this file (renderer module) — this
 * module exposes the engine-side state and persistence contract.
 */

export type MaterialState = {
  readonly layerId: LayerId
  readonly family: MaterialFamily
  /** Free-form per-family params snapshot. */
  params: Record<string, unknown>
  /**
   * Stroke-accumulated buildup. The materials renderer uses this to drive
   * pickup/deposit; persisted between sessions.
   */
  pigmentLoad: number
  /** Track per-stroke deltas so undo can roll back simulation state. */
  pendingDelta: { readonly strokeId: StrokeId; readonly deltaPigmentLoad: number } | null
}

export type MaterialsModuleOptions = {
  /**
   * Override which families this module supports. Default: all v1 families.
   * Useful for hosts that ship a subset of material renderers.
   */
  readonly supportedFamilies?: readonly MaterialFamily[]
}

const DEFAULT_FAMILIES: readonly MaterialFamily[] = ['watercolor', 'acrylic', 'oil', 'smudge']

export type MaterialsModule = OfficialEngineModule & {
  readonly id: 'official.materials'
  readonly kind: 'material'
  /** Inspect simulation state for a layer (test/debug surface). */
  getLayerState(id: LayerId): MaterialState | null
}

export const createMaterialsModule = (
  options: MaterialsModuleOptions = {},
): MaterialsModule => {
  const supported = new Set<MaterialFamily>(options.supportedFamilies ?? DEFAULT_FAMILIES)
  const layerStates = new Map<LayerId, MaterialState>()
  const pendingByStroke = new Map<StrokeId, LayerId>()

  const ensureState = (layer: MaterialRasterLayer): MaterialState => {
    let s = layerStates.get(layer.id)
    if (!s) {
      s = {
        layerId: layer.id,
        family: layer.materialFamily,
        params: { ...(layer.materialParams ?? {}) },
        pigmentLoad: 0,
        pendingDelta: null,
      }
      layerStates.set(layer.id, s)
    } else if (s.family !== layer.materialFamily) {
      // Family changed (e.g., via deserialize) — rebuild params bag.
      s.params = { ...(layer.materialParams ?? {}) }
    }
    return s
  }

  const onLayer = (layer: Layer): void => {
    if (layer.kind !== 'material_raster') return
    if (!supported.has(layer.materialFamily)) return
    ensureState(layer)
  }

  const module: MaterialsModule = {
    id: 'official.materials',
    kind: 'material',

    getCapabilities: () => [
      STANDARD_CAPABILITIES.MODULE_MATERIALS,
      STANDARD_CAPABILITIES.LAYER_MATERIAL_RASTER,
    ],

    isSupported: (_ctx: ModuleContext) => true,

    getDegradationMode: (ctx: ModuleContext): ModuleDegradationMode => {
      // Low-tier devices keep material state but skip simulation work; the
      // engine still loads/saves the layer faithfully.
      return ctx.performanceTier === 'low' ? 'degraded' : 'full'
    },

    onDocumentOpen(document: DocumentSnapshot): ModuleResult {
      const unsupported: string[] = []
      for (const layer of document.layers) {
        if (layer.kind !== 'material_raster') continue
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
      if (layer.kind !== 'material_raster') return moduleOk()
      if (!supported.has(layer.materialFamily)) {
        return moduleWarning(`unsupported family '${layer.materialFamily}'`)
      }
      ensureState(layer)
      return moduleOk()
    },

    onLayerDestroy(layer: Layer): ModuleResult {
      if (layer.kind !== 'material_raster') return moduleOk()
      layerStates.delete(layer.id)
      return moduleOk()
    },

    onStrokeBegin(session: StrokeSession): ModuleResult {
      const targetId = session.config.targetLayerId
      const state = layerStates.get(targetId)
      if (!state) return moduleOk()
      // Begin tracking simulation contribution for undo.
      state.pendingDelta = { strokeId: session.id, deltaPigmentLoad: 0 }
      pendingByStroke.set(session.id, targetId)
      return moduleOk()
    },

    onStrokeInput(session: StrokeSession, processedPoints: readonly ProcessedStrokePoint[]): ModuleResult {
      const target = pendingByStroke.get(session.id)
      if (!target) return moduleOk()
      const state = layerStates.get(target)
      if (!state || !state.pendingDelta) return moduleOk()
      // Pigment buildup approximated as integrated pressure across the input batch.
      let added = 0
      for (const p of processedPoints) added += p.pressure * 0.01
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
      // Acrylic clamps load between 0 and 1; watercolor/oil allow heavier load.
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
      if (!state) return moduleOk()
      state.pendingDelta = null
      return moduleOk()
    },

    buildHistoryUndoPayload(operation): unknown {
      // Capture pigment load deltas so undo restores material state.
      const out: Record<string, { previousLoad: number }> = {}
      for (const lid of operation.affectedLayerIds ?? []) {
        const state = layerStates.get(lid as LayerId)
        if (state) out[lid] = { previousLoad: state.pigmentLoad }
      }
      return Object.keys(out).length === 0 ? undefined : out
    },

    buildHistoryRedoPayload(operation): unknown {
      const out: Record<string, { nextLoad: number }> = {}
      for (const lid of operation.affectedLayerIds ?? []) {
        const state = layerStates.get(lid as LayerId)
        if (state) out[lid] = { nextLoad: state.pigmentLoad }
      }
      return Object.keys(out).length === 0 ? undefined : out
    },

    serializeLayerState(layer: Layer): unknown {
      if (layer.kind !== 'material_raster') return undefined
      const state = layerStates.get(layer.id)
      if (!state) return undefined
      return {
        family: state.family,
        params: { ...state.params },
        pigmentLoad: state.pigmentLoad,
      }
    },

    deserializeLayerState(layer: Layer, payload: unknown): ModuleResult {
      if (layer.kind !== 'material_raster') return moduleOk()
      if (!payload || typeof payload !== 'object') return moduleWarning('material payload missing or invalid')
      const p = payload as { family?: MaterialFamily; params?: Record<string, unknown>; pigmentLoad?: number }
      const family = p.family ?? layer.materialFamily
      if (!supported.has(family)) {
        return moduleDegraded(`unsupported family '${family}' on import`)
      }
      layerStates.set(layer.id, {
        layerId: layer.id,
        family,
        params: { ...(p.params ?? {}) },
        pigmentLoad: typeof p.pigmentLoad === 'number' ? p.pigmentLoad : 0,
        pendingDelta: null,
      })
      return moduleOk()
    },

    serializeDocumentState(document: DocumentSnapshot): unknown {
      const layers = document.layers
        .filter((l): l is MaterialRasterLayer => l.kind === 'material_raster')
        .map(l => l.id)
      if (layers.length === 0) return undefined
      return { layers, supportedFamilies: Array.from(supported) }
    },

    deserializeDocumentState(): ModuleResult {
      // Document-level material module state currently holds only an inventory
      // for diagnostics; no runtime restore needed.
      return moduleOk()
    },

    getLayerState(id: LayerId): MaterialState | null {
      return layerStates.get(id) ?? null
    },
  }

  // Apply onLayerCreate behavior whenever the engine drains the registry,
  // even though `onLayer` isn't part of the official surface — kept here for
  // tests/host introspection.
  void onLayer
  return module
}
