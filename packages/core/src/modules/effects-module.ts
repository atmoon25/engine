import type { Layer, LiveFxLayer } from '../types/layer.js'
import type { LayerId, StrokeId } from '../types/ids.js'
import type {
  ModuleContext, ModuleDegradationMode, ModuleResult, OfficialEngineModule,
  ProcessedStrokePoint,
} from '../types/module.js'
import { moduleDegraded, moduleOk, moduleWarning } from '../types/module.js'
import type { StrokeSession } from '../types/stroke.js'
import type { DocumentSnapshot } from '../types/document.js'
import { STANDARD_CAPABILITIES } from '../types/document-package.js'

/**
 * Plan section 3 + 11 — official effects module. Owns persistent effect state
 * for `live_fx` layers and emits per-stroke effect samples for stroke-bound
 * effects (sparkle, glow, lightning, etc.). The renderer consumes the emitted
 * samples; the module itself is GPU-agnostic.
 */

export type EffectInstance = {
  readonly layerId: LayerId
  readonly effectType: string
  params: Record<string, unknown>
  /** Persistent simulation accumulator (animation phase, particle seeds, etc.). */
  state: { phase: number; particleCount: number }
}

export type EffectSample = {
  readonly strokeId: StrokeId
  readonly effectType: string
  readonly x: number
  readonly y: number
  readonly intensity: number
  readonly timestamp: number
}

export type EffectsModuleOptions = {
  /** Built-in stroke-bound effect types. Default includes the standard set. */
  readonly supportedTypes?: readonly string[]
  /** Maximum number of buffered effect samples per stroke (memory cap). */
  readonly perStrokeSampleCap?: number
}

const DEFAULT_TYPES: readonly string[] = ['sparkle', 'glow', 'lightning', 'lava', 'water', 'noop']

export type EffectsModule = OfficialEngineModule & {
  readonly id: 'official.effects'
  readonly kind: 'effect'
  /** Inspect persistent effect state for a layer (test/debug surface). */
  getEffectInstance(id: LayerId): EffectInstance | null
  /** Drain stroke-bound effect samples emitted during a stroke. */
  drainStrokeSamples(id: StrokeId): readonly EffectSample[]
}

export const createEffectsModule = (
  options: EffectsModuleOptions = {},
): EffectsModule => {
  const supported = new Set<string>(options.supportedTypes ?? DEFAULT_TYPES)
  const cap = options.perStrokeSampleCap ?? 1024
  const instances = new Map<LayerId, EffectInstance>()
  const strokeSamples = new Map<StrokeId, EffectSample[]>()
  const strokeEffects = new Map<StrokeId, { layerId: LayerId; effectType: string }>()

  const ensureInstance = (layer: LiveFxLayer): EffectInstance => {
    let inst = instances.get(layer.id)
    if (!inst) {
      const effectType = layer.effectType ?? layer.policy.kind
      inst = {
        layerId: layer.id,
        effectType,
        params: { ...(layer.effectParams ?? layer.policy.params ?? {}) },
        state: { phase: 0, particleCount: 0 },
      }
      instances.set(layer.id, inst)
    }
    return inst
  }

  const intensityForType = (type: string, pressure: number): number => {
    switch (type) {
      case 'sparkle': return Math.min(1, pressure * 1.5)
      case 'lightning': return pressure
      case 'glow': return pressure * 0.6
      case 'lava': return pressure
      case 'water': return Math.max(0.1, pressure * 0.4)
      default: return pressure
    }
  }

  const module: EffectsModule = {
    id: 'official.effects',
    kind: 'effect',

    getCapabilities: () => [
      STANDARD_CAPABILITIES.MODULE_EFFECTS,
      STANDARD_CAPABILITIES.LAYER_LIVE_FX,
    ],

    isSupported: (_ctx: ModuleContext) => true,

    getDegradationMode: (ctx: ModuleContext): ModuleDegradationMode => {
      // Low-tier devices keep effects functional but degraded — particle caps
      // collapse to reduce work. Renderer integrations can read this.
      return ctx.performanceTier === 'low' ? 'degraded' : 'full'
    },

    onDocumentOpen(document: DocumentSnapshot): ModuleResult {
      const unsupported: string[] = []
      for (const layer of document.layers) {
        if (layer.kind !== 'live_fx') continue
        const type = layer.effectType ?? layer.policy.kind
        if (!supported.has(type)) {
          unsupported.push(`${layer.id}:${type}`)
          continue
        }
        ensureInstance(layer)
      }
      if (unsupported.length > 0) {
        return moduleDegraded('unsupported effect types present', { unsupported })
      }
      return moduleOk()
    },

    onDocumentClose(): ModuleResult {
      instances.clear()
      strokeSamples.clear()
      strokeEffects.clear()
      return moduleOk()
    },

    onLayerCreate(layer: Layer): ModuleResult {
      if (layer.kind !== 'live_fx') return moduleOk()
      const type = layer.effectType ?? layer.policy.kind
      if (!supported.has(type)) {
        return moduleWarning(`unsupported effect type '${type}'`)
      }
      ensureInstance(layer)
      return moduleOk()
    },

    onLayerDestroy(layer: Layer): ModuleResult {
      if (layer.kind !== 'live_fx') return moduleOk()
      instances.delete(layer.id)
      return moduleOk()
    },

    onStrokeBegin(session: StrokeSession): ModuleResult {
      const target = session.config.targetLayerId
      const inst = instances.get(target)
      // Stroke-bound effects only fire when the brush invocation declares an
      // effect-driving target. For `live_fx` layers this is automatic; for
      // paint/material layers the brush opts in via metadata (reserved for
      // later — the module is permissive and still tracks the stroke).
      if (inst) {
        strokeEffects.set(session.id, { layerId: target, effectType: inst.effectType })
      }
      return moduleOk()
    },

    onStrokeInput(session: StrokeSession, processedPoints: readonly ProcessedStrokePoint[]): ModuleResult {
      const link = strokeEffects.get(session.id)
      if (!link) return moduleOk()
      const inst = instances.get(link.layerId)
      if (!inst) return moduleOk()
      let bucket = strokeSamples.get(session.id)
      if (!bucket) { bucket = []; strokeSamples.set(session.id, bucket) }
      let dropped = 0
      for (const p of processedPoints) {
        if (bucket.length >= cap) { dropped++; continue }
        bucket.push({
          strokeId: session.id,
          effectType: link.effectType,
          x: p.x, y: p.y,
          intensity: intensityForType(link.effectType, p.pressure),
          timestamp: p.timestamp,
        })
        inst.state.phase = (inst.state.phase + 0.05) % (Math.PI * 2)
        inst.state.particleCount = Math.min(inst.state.particleCount + 1, 100000)
      }
      if (dropped > 0) {
        return moduleDegraded(`dropped ${dropped} effect samples (per-stroke cap)`, { dropped })
      }
      return moduleOk()
    },

    onStrokeFinalize(session: StrokeSession): ModuleResult {
      // Samples remain available for renderer drain; clear linkage only.
      strokeEffects.delete(session.id)
      return moduleOk()
    },

    onStrokeCancel(session: StrokeSession): ModuleResult {
      strokeEffects.delete(session.id)
      strokeSamples.delete(session.id)
      return moduleOk()
    },

    buildHistoryUndoPayload(operation): unknown {
      const out: Record<string, { previousState: { phase: number; particleCount: number } }> = {}
      for (const lid of operation.affectedLayerIds ?? []) {
        const inst = instances.get(lid as LayerId)
        if (inst) out[lid] = { previousState: { ...inst.state } }
      }
      return Object.keys(out).length === 0 ? undefined : out
    },

    buildHistoryRedoPayload(operation): unknown {
      const out: Record<string, { nextState: { phase: number; particleCount: number } }> = {}
      for (const lid of operation.affectedLayerIds ?? []) {
        const inst = instances.get(lid as LayerId)
        if (inst) out[lid] = { nextState: { ...inst.state } }
      }
      return Object.keys(out).length === 0 ? undefined : out
    },

    serializeLayerState(layer: Layer): unknown {
      if (layer.kind !== 'live_fx') return undefined
      const inst = instances.get(layer.id)
      if (!inst) return undefined
      return {
        effectType: inst.effectType,
        params: { ...inst.params },
        state: { ...inst.state },
      }
    },

    deserializeLayerState(layer: Layer, payload: unknown): ModuleResult {
      if (layer.kind !== 'live_fx') return moduleOk()
      if (!payload || typeof payload !== 'object') return moduleWarning('effect payload missing or invalid')
      const p = payload as {
        effectType?: string
        params?: Record<string, unknown>
        state?: { phase?: number; particleCount?: number }
      }
      const type = p.effectType ?? layer.effectType ?? layer.policy.kind
      if (!supported.has(type)) {
        return moduleDegraded(`unsupported effect type '${type}' on import`)
      }
      instances.set(layer.id, {
        layerId: layer.id,
        effectType: type,
        params: { ...(p.params ?? {}) },
        state: {
          phase: typeof p.state?.phase === 'number' ? p.state.phase : 0,
          particleCount: typeof p.state?.particleCount === 'number' ? p.state.particleCount : 0,
        },
      })
      return moduleOk()
    },

    serializeDocumentState(document: DocumentSnapshot): unknown {
      const fxLayers = document.layers.filter(l => l.kind === 'live_fx').map(l => l.id)
      if (fxLayers.length === 0) return undefined
      return { layers: fxLayers, supportedTypes: Array.from(supported) }
    },

    deserializeDocumentState(): ModuleResult {
      return moduleOk()
    },

    getEffectInstance(id: LayerId): EffectInstance | null {
      return instances.get(id) ?? null
    },

    drainStrokeSamples(id: StrokeId): readonly EffectSample[] {
      const bucket = strokeSamples.get(id) ?? []
      strokeSamples.delete(id)
      return bucket
    },
  }

  return module
}
