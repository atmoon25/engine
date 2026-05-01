import type { Layer, MaterialRasterLayer } from '../types/layer.js'
import type { LayerId, StrokeId } from '../types/ids.js'
import type {
  ModuleContext, ModuleDegradationMode, ModuleResult, OfficialEngineModule,
} from '../types/module.js'
import { moduleOk } from '../types/module.js'
import type { StrokeSession } from '../types/stroke.js'
import type { ResolvedWatercolorParams } from '../types/wet-sim.js'
import { resolveWatercolorParams } from '../materials/watercolor-params.js'
import { getPigmentPreset, resolveCustomRgb } from '../materials/pigment-presets.js'
import { srgbToLinearTriplet } from '../materials/kubelka-munk.js'
import { representativeColorFromResolvedPaint } from '../engine/operations/paint-source.js'

const WET_DEFAULT_COLOR = { r: 0, g: 0, b: 0, a: 1 } as const
import { STANDARD_CAPABILITIES } from '../types/document-package.js'
import type { DocumentSnapshot } from '../types/document.js'
import type { DrawingRenderer } from '../types/renderer.js'

/**
 * Quiescence threshold. The module estimates each layer's max wetness
 * (no GPU readback required) and pumps the render loop while it remains
 * above this floor. Below it, the simulation is considered dry and the
 * onTick early-returns until the next stroke.
 */
const QUIESCENT_WETNESS = 0.01

/**
 * Wet-paint simulation module. Engine-side state partner to the renderer's
 * wet-sim surfaces. Owns:
 *
 *   - Per-layer wet-state metadata (is the layer wet, resolved params, when did
 *     it last receive a stamp). The GPU textures live in the renderer.
 *   - Per-stroke resolved-param snapshot so every hook in the stroke lifecycle
 *     sees the same final values.
 *   - Per-stroke pigment K/S, derived from the brush preset at stroke begin and
 *     passed to the renderer via the stamp pipeline.
 *
 * In Phase 1 the module exists so the engine knows *which* layers need wet
 * treatment and what K/S to paint with. Diffusion, drying, and undo keyframes
 * land in Phase 3.
 */

export type WetLayerState = {
  readonly layerId: LayerId
  /**
   * Raw layer-scope params as authored on the layer (paperId, paperScale,
   * absorbency, initialWetness, plus any brush-field layer defaults).
   * Never mutated across strokes — this is the immutable layer-side input
   * handed to `resolveWatercolorParams` at each `onStrokeBegin` so
   * per-brush overrides from the previous stroke don't leak into the next
   * one when the new brush omits those fields.
   */
  layerParams: Readonly<Record<string, unknown>> | undefined
  /**
   * Resolved params from the most recent stroke on this layer (brush ∘
   * layer ∘ defaults). `onTick` reads these to drive diffusion /
   * evaporation with the correct physical knobs — whoever painted last
   * owns the tick-time behaviour.
   */
  resolvedParams: ResolvedWatercolorParams
  /** Last monotonic timestamp a stamp deposited here (ms). */
  lastDepositTimeMs: number
  /** 0 = dry, >0 = actively wet (Phase 3 will drive this from the sim). */
  wetnessMax: number
}

export type WetStrokeState = {
  readonly strokeId: StrokeId
  readonly layerId: LayerId
  readonly resolvedParams: ResolvedWatercolorParams
  /** Per-stroke pigment K,S (linear-light), computed once at stroke begin. */
  readonly ks: { readonly K: { r: number; g: number; b: number }; readonly S: { r: number; g: number; b: number } }
  /** Staining & granulation snapshot for quick lookup during input batches. */
  readonly staining: number
  readonly granulation: number
}

export type WetSimulationModule = OfficialEngineModule & {
  readonly id: 'official.wet-simulation'
  readonly kind: 'material'
  /** Inspect per-layer wet state (test/debug). */
  getLayerState(id: LayerId): WetLayerState | null
  /** Inspect per-stroke resolved state (test/debug). */
  getStrokeState(id: StrokeId): WetStrokeState | null
  /**
   * Reset the CPU-side wetnessMax for a layer. Called by the host after
   * `renderer.bakeDryWetLayer` (which clears the GPU textures) so the
   * module's tick pump stops scheduling rAF frames for a layer that no
   * longer has any wet state to evolve. Without this, the visual-tests
   * panel's bake-per-tile path leaves wetnessMax at its stroke-begin
   * value and the loop spins for ~80 ticks of zero-work simulation
   * after every tile finishes baking, taking the capture from minutes
   * to hours.
   */
  notifyLayerBaked(id: LayerId): void
}

const isMaterialRaster = (l: Layer): l is MaterialRasterLayer => l.kind === 'material_raster'

const nowMs = (): number => {
  const g = globalThis as unknown as { performance?: { now(): number } }
  return g.performance?.now?.() ?? Date.now()
}

export type WetSimulationModuleOptions = {
  /**
   * Renderer used for the GPU simulation passes (diffuse, evaporate). Pass
   * the same instance handed to `createDrawingEngine`. When omitted the
   * module still tracks per-layer wet state and resolves params, but
   * cannot pump simulation ticks — useful for headless engine tests that
   * exercise stroke lifecycle without GPU.
   */
  readonly renderer?: DrawingRenderer
}

export const createWetSimulationModule = (
  options: WetSimulationModuleOptions = {},
): WetSimulationModule => {
  const renderer = options.renderer ?? null
  const layerStates = new Map<LayerId, WetLayerState>()
  const strokeStates = new Map<StrokeId, WetStrokeState>()

  const ensureLayerState = (layer: MaterialRasterLayer): WetLayerState => {
    let s = layerStates.get(layer.id)
    if (!s) {
      s = {
        layerId: layer.id,
        layerParams: layer.materialParams,
        resolvedParams: resolveWatercolorParams(undefined, layer.materialParams),
        lastDepositTimeMs: 0,
        wetnessMax: 0,
      }
      layerStates.set(layer.id, s)
    } else {
      s.layerParams = layer.materialParams
      if (s.wetnessMax < QUIESCENT_WETNESS) {
        s.resolvedParams = resolveWatercolorParams(undefined, layer.materialParams)
      }
    }
    return s
  }

  const module: WetSimulationModule = {
    id: 'official.wet-simulation',
    kind: 'material',

    getCapabilities: () => [
      STANDARD_CAPABILITIES.LAYER_MATERIAL_RASTER,
      'module:wet-simulation',
    ],

    isSupported: (_ctx: ModuleContext) => true,

    getDegradationMode: (ctx: ModuleContext): ModuleDegradationMode => {
      // Low-tier devices fall back to classic stamps — still supported but no
      // simulation surfaces are allocated by the renderer.
      return ctx.performanceTier === 'low' ? 'degraded' : 'full'
    },

    onDocumentOpen(document: DocumentSnapshot): ModuleResult {
      for (const layer of document.layers) {
        if (isMaterialRaster(layer) && layer.materialFamily === 'watercolor') {
          ensureLayerState(layer)
        }
      }
      return moduleOk()
    },

    onDocumentClose(): ModuleResult {
      layerStates.clear()
      strokeStates.clear()
      return moduleOk()
    },

    onLayerCreate(layer: Layer): ModuleResult {
      if (isMaterialRaster(layer) && layer.materialFamily === 'watercolor') {
        ensureLayerState(layer)
      }
      return moduleOk()
    },

    onLayerDestroy(layer: Layer): ModuleResult {
      layerStates.delete(layer.id)
      return moduleOk()
    },

    onStrokeBegin(session: StrokeSession): ModuleResult {
      const cfg = session.config
      const brush = cfg.brush
      const material = brush.material
      if (!material || material.family !== 'watercolor') return moduleOk()
      const layerId = cfg.targetLayerId
      const layerState = layerStates.get(layerId)
      if (!layerState) return moduleOk()

      const brushParams = material.params
      // Resolve against the IMMUTABLE raw layer params, not the previously
      // resolved (brush-contaminated) bag. Prior bug: using
      // layerState.resolvedParams as the layer input meant a stroke with
      // pigmentLoad=0.9 would leak into the NEXT stroke's resolution even
      // when that next brush's params omitted pigmentLoad, silently
      // overriding the defaults the schema meant to provide.
      const resolved = resolveWatercolorParams(brushParams, layerState.layerParams)
      layerState.resolvedParams = resolved

      // Resolve pigment K,S once per stroke. PaintSource is the
      // canonical color model; for custom-rgb pigment we pull a
      // representative color from the resolved paint to seed the
      // per-stroke K/S (used as a fallback when the wet-deposit
      // pipeline doesn't sample per stamp). When the PaintSource is
      // non-solid, the watercolor-deposit pipeline overrides this
      // per-stamp by sampling the resolved paint at each stamp's
      // position — so the per-stroke `ks` only governs solid
      // PaintSource strokes (plus calibrated presets, which keep
      // their authored K/S regardless of paint).
      let preset = getPigmentPreset(resolved.pigmentKS)
      if (preset.id === 'custom-rgb' || resolved.pigmentKS === 'custom-rgb') {
        const strokeColor = cfg.resolvedPaint
          ? representativeColorFromResolvedPaint(cfg.resolvedPaint)
          : WET_DEFAULT_COLOR
        preset = resolveCustomRgb(strokeColor)
      }
      const ks = {
        K: { r: preset.ks.K.r, g: preset.ks.K.g, b: preset.ks.K.b },
        S: { r: preset.ks.S.r, g: preset.ks.S.g, b: preset.ks.S.b },
      }
      strokeStates.set(session.id, {
        strokeId: session.id,
        layerId,
        resolvedParams: resolved,
        ks,
        staining: preset.staining,
        granulation: preset.granulation,
      })
      layerState.lastDepositTimeMs = nowMs()
      layerState.wetnessMax = Math.max(layerState.wetnessMax, resolved.wetness)
      // Linear-light conversion of the resolved stroke color is used by the
      // caller when it needs a reference reflectance (cursor preview etc.).
      void srgbToLinearTriplet
      return moduleOk()
    },

    onStrokeInput(session: StrokeSession): ModuleResult {
      const state = strokeStates.get(session.id)
      if (!state) return moduleOk()
      const layerState = layerStates.get(state.layerId)
      if (layerState) {
        layerState.lastDepositTimeMs = nowMs()
      }
      return moduleOk()
    },

    onStrokeFinalize(session: StrokeSession): ModuleResult {
      const state = strokeStates.get(session.id)
      strokeStates.delete(session.id)
      if (state) {
        // The stroke just landed pigment + seeded wetness on the layer.
        // Initialize the layer's wetnessMax to the stroke's resolved
        // wetness so onTick keeps pumping frames until the layer dries.
        const layerState = layerStates.get(state.layerId)
        if (layerState) {
          layerState.wetnessMax = Math.max(
            layerState.wetnessMax,
            state.resolvedParams.wetness,
          )
        }
      }
      return moduleOk()
    },

    onStrokeCancel(session: StrokeSession): ModuleResult {
      strokeStates.delete(session.id)
      return moduleOk()
    },

    /**
     * Per-frame tick. Drives diffusion + evaporation for every layer that's
     * still wet, and asks the engine to schedule another render frame so
     * the loop continues until the layer dries below QUIESCENT_WETNESS.
     * No GPU readback — wetnessMax is tracked CPU-side using the same
     * decay constants the evaporate shader applies.
     */
    onTick(dtMs: number, ctx: ModuleContext): ModuleResult {
      if (!renderer || !renderer.tickWetSimulation) return moduleOk()
      let anyStillWet = false
      for (const [layerId, layerState] of layerStates) {
        if (layerState.wetnessMax < QUIESCENT_WETNESS) continue
        const params = layerState.resolvedParams
        renderer.tickWetSimulation(layerId, dtMs, params)
        // Mirror the evaporate shader's wetness decay on the G channel
        // (paper moisture, the slower-draining one). Constants match
        // wet-evaporate-frag.glsl exactly so CPU-side quiescence
        // detection stays in sync with what the GPU is actually doing.
        // Phase 4: dilution halves the decay rate as it approaches 1.0
        // (a wetter wash takes longer to settle); replicate the same
        // mix(1.0, 0.5, dilution) bias the shader uses so the pump
        // doesn't cut off ticking while the GPU still has work.
        const dilutionScale = 1 - 0.5 * Math.max(0, Math.min(1, params.dilution))
        const decay = Math.min(
          params.dryingRate * dtMs * 0.0015 * 0.5 * dilutionScale,
          layerState.wetnessMax,
        )
        layerState.wetnessMax = Math.max(0, layerState.wetnessMax - decay)
        if (layerState.wetnessMax >= QUIESCENT_WETNESS) anyStillWet = true
      }
      // Pump another frame iff any layer is still wet. Otherwise the
      // scheduler idles until the next stroke wakes us.
      if (anyStillWet && ctx.scheduleRender) ctx.scheduleRender()
      return moduleOk()
    },

    serializeLayerState(layer: Layer): unknown {
      if (!isMaterialRaster(layer) || layer.materialFamily !== 'watercolor') return undefined
      const s = layerStates.get(layer.id)
      if (!s) return undefined
      return { resolvedParams: s.resolvedParams, wetnessMax: s.wetnessMax }
    },

    deserializeLayerState(layer: Layer, payload: unknown): ModuleResult {
      if (!isMaterialRaster(layer) || layer.materialFamily !== 'watercolor') return moduleOk()
      if (!payload || typeof payload !== 'object') return moduleOk()
      const p = payload as { resolvedParams?: ResolvedWatercolorParams; wetnessMax?: number }
      const resolved = p.resolvedParams
        ?? resolveWatercolorParams(undefined, layer.materialParams)
      layerStates.set(layer.id, {
        layerId: layer.id,
        // Always seed layerParams from the restored layer itself — the
        // serialized payload may carry a brush-contaminated resolved bag
        // but the layer's authored material params are the source of
        // truth for future stroke resolutions.
        layerParams: layer.materialParams,
        resolvedParams: resolved,
        lastDepositTimeMs: 0,
        wetnessMax: typeof p.wetnessMax === 'number' ? p.wetnessMax : 0,
      })
      return moduleOk()
    },

    getLayerState(id: LayerId): WetLayerState | null {
      return layerStates.get(id) ?? null
    },
    getStrokeState(id: StrokeId): WetStrokeState | null {
      return strokeStates.get(id) ?? null
    },
    notifyLayerBaked(id: LayerId): void {
      const s = layerStates.get(id)
      if (s) s.wetnessMax = 0
    },
  }

  return module
}
