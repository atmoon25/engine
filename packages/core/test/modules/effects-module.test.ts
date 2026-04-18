import { describe, it, expect } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { createEffectsModule } from '../../src/modules/effects-module.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'
import { STANDARD_CAPABILITIES } from '../../src/types/document-package.js'
import { beginEvent, endEvent, moveEvent } from '../helpers/input-fixtures.js'
import type { BrushDefinition } from '../../src/types/brush.js'

const brush: BrushDefinition = {
  id: 'b1', name: 'b',
  stamp: { size: 6, opacity: 1 },
  path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
  shape: { kind: 'circle' },
}

describe('Phase 11 — effects module contract', () => {
  it('declares official capabilities and effect kind', () => {
    const m = createEffectsModule()
    expect(m.id).toBe('official.effects')
    expect(m.kind).toBe('effect')
    const caps = m.getCapabilities()
    expect(caps).toContain(STANDARD_CAPABILITIES.MODULE_EFFECTS)
    expect(caps).toContain(STANDARD_CAPABILITIES.LAYER_LIVE_FX)
  })

  it('initializes effect state for live_fx layers and tears down on close', () => {
    const renderer = new MockRenderer()
    const fx = createEffectsModule()
    const engine = createDrawingEngine({ renderer, modules: [fx] })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 32, height: 32 }, background: 'transparent',
    })
    const lr = engine.addLayer({
      kind: 'live_fx', name: 'Sparkle',
      effectType: 'sparkle', effectParams: { density: 0.8 },
    })
    if (!lr.ok) throw new Error('add')
    const inst = fx.getEffectInstance(lr.value.layerId)
    expect(inst?.effectType).toBe('sparkle')
    engine.closeDocument()
    expect(fx.getEffectInstance(lr.value.layerId)).toBeNull()
  })

  it('emits stroke samples when the active stroke targets a live_fx layer', () => {
    const renderer = new MockRenderer()
    const fx = createEffectsModule()
    const engine = createDrawingEngine({ renderer, modules: [fx] })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 64, height: 64 }, background: 'transparent',
    })
    engine.registerBrush(brush)
    // Create a paint layer for the actual draw target so the engine accepts
    // strokes; effects on a live_fx target alone aren't wired into beginStroke
    // (live_fx isn't a paint surface). For sample emission, have the brush
    // target a live_fx layer indirectly via the effects module — done by
    // making the live_fx layer the *target* via materials path. v1 effects
    // module only emits when the stroke's target layer is itself a live_fx
    // layer registered with the module — so we bypass beginStroke and call
    // module hooks directly to verify the emission path.
    const lr = engine.addLayer({ kind: 'live_fx', name: 'S', effectType: 'sparkle' })
    if (!lr.ok) throw new Error('add')
    // Simulate a session begin/input
    const session = {
      id: 'stroke-1' as never,
      pointerId: 1,
      config: {
        targetLayerId: lr.value.layerId,
      } as never,
      startedAt: 0, phase: 'active' as const,
    }
    fx.onStrokeBegin?.(session, { engineState: 'live_stroke', documentSnapshot: null, performanceTier: 'high' })
    fx.onStrokeInput?.(session, [
      { x: 1, y: 1, pressure: 0.7, timestamp: 1 },
      { x: 2, y: 2, pressure: 0.8, timestamp: 2 },
    ], { engineState: 'live_stroke', documentSnapshot: null, performanceTier: 'high' })
    const samples = fx.drainStrokeSamples('stroke-1' as never)
    expect(samples.length).toBe(2)
    expect(samples[0]?.effectType).toBe('sparkle')
  })

  it('serializeLayerState round-trips state via deserialize', () => {
    const fx = createEffectsModule()
    const layer = {
      kind: 'live_fx' as const, id: 'L1' as never, name: 'X', visible: true, locked: false,
      opacity: 1, blendMode: 'normal' as const,
      policy: { kind: 'sparkle' }, effectType: 'sparkle',
    }
    const ctx = { engineState: 'ready', documentSnapshot: null, performanceTier: 'high' as const }
    fx.onLayerCreate?.(layer, ctx)
    const payload = fx.serializeLayerState?.(layer, ctx)
    expect(payload).toMatchObject({ effectType: 'sparkle' })
    const fx2 = createEffectsModule()
    fx2.onLayerCreate?.(layer, ctx)
    fx2.deserializeLayerState?.(layer, payload, ctx)
    expect(fx2.getEffectInstance(layer.id)?.effectType).toBe('sparkle')
  })

  it('drops samples beyond per-stroke cap and reports degraded result', () => {
    const fx = createEffectsModule({ perStrokeSampleCap: 2 })
    const session = {
      id: 'stroke-cap' as never, pointerId: 1,
      config: { targetLayerId: 'lf1' as never } as never,
      startedAt: 0, phase: 'active' as const,
    }
    const layer = {
      kind: 'live_fx' as const, id: 'lf1' as never, name: 'X', visible: true, locked: false,
      opacity: 1, blendMode: 'normal' as const,
      policy: { kind: 'sparkle' }, effectType: 'sparkle',
    }
    const ctx = { engineState: 'live_stroke', documentSnapshot: null, performanceTier: 'high' as const }
    fx.onLayerCreate?.(layer, ctx)
    fx.onStrokeBegin?.(session, ctx)
    const result = fx.onStrokeInput?.(session, [
      { x: 0, y: 0, pressure: 0.5, timestamp: 0 },
      { x: 1, y: 0, pressure: 0.5, timestamp: 1 },
      { x: 2, y: 0, pressure: 0.5, timestamp: 2 },
      { x: 3, y: 0, pressure: 0.5, timestamp: 3 },
    ], ctx)
    expect(result?.status).toBe('degraded')
  })
})
