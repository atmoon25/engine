import { describe, it, expect } from 'vitest'
import { ModuleRegistry } from '../../src/registry/module-registry.js'
import {
  moduleOk, moduleDegraded, moduleBlocked, moduleFailed, moduleWarning,
} from '../../src/types/module.js'
import type { ModuleContext, OfficialEngineModule } from '../../src/types/module.js'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'

const ctx: ModuleContext = {
  engineState: 'ready',
  documentSnapshot: null,
  performanceTier: 'high',
}

const mkModule = (id: string, kind: 'material' | 'effect' = 'effect', caps: string[] = []): OfficialEngineModule => ({
  id,
  kind,
  getCapabilities: () => caps,
})

describe('ModuleRegistry — registration', () => {
  it('registers a well-formed module', () => {
    const r = new ModuleRegistry()
    const res = r.register(mkModule('a', 'material', ['cap:paint']))
    expect(res.ok).toBe(true)
    expect(r.count()).toBe(1)
    expect(r.get('a')?.id).toBe('a')
  })

  it('rejects duplicate module ids with invalid_state', () => {
    const r = new ModuleRegistry()
    r.register(mkModule('a'))
    const res = r.register(mkModule('a'))
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.code).toBe('invalid_state')
  })

  it('rejects module without id', () => {
    const r = new ModuleRegistry()
    const bad = { ...mkModule('x'), id: '' }
    const res = r.register(bad as OfficialEngineModule)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.code).toBe('invalid_argument')
  })

  it('rejects module with invalid kind', () => {
    const r = new ModuleRegistry()
    const bad = { ...mkModule('x'), kind: 'weird' as 'material' }
    const res = r.register(bad)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.code).toBe('invalid_argument')
  })

  it('rejects module missing getCapabilities', () => {
    const r = new ModuleRegistry()
    const bad = { id: 'x', kind: 'effect' } as unknown as OfficialEngineModule
    const res = r.register(bad)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.code).toBe('invalid_argument')
  })

  it('unregister removes a module; repeated unregister returns missing_target', () => {
    const r = new ModuleRegistry()
    r.register(mkModule('a'))
    expect(r.unregister('a').ok).toBe(true)
    expect(r.count()).toBe(0)
    const again = r.unregister('a')
    expect(again.ok).toBe(false)
    if (!again.ok) expect(again.error.code).toBe('missing_target')
  })
})

describe('ModuleRegistry — capabilities', () => {
  it('aggregates capabilities across modules', () => {
    const r = new ModuleRegistry()
    r.register(mkModule('a', 'material', ['watercolor', 'paint']))
    r.register(mkModule('b', 'effect', ['bubble']))
    const caps = r.capabilities()
    expect(caps).toContain('watercolor')
    expect(caps).toContain('paint')
    expect(caps).toContain('bubble')
  })

  it('deduplicates capabilities', () => {
    const r = new ModuleRegistry()
    r.register(mkModule('a', 'material', ['paint']))
    r.register(mkModule('b', 'effect', ['paint']))
    expect(r.capabilities().filter(c => c === 'paint')).toHaveLength(1)
  })

  it('listByKind filters correctly', () => {
    const r = new ModuleRegistry()
    r.register(mkModule('a', 'material'))
    r.register(mkModule('b', 'effect'))
    r.register(mkModule('c', 'effect'))
    expect(r.listByKind('effect').map(m => m.id)).toEqual(['b', 'c'])
    expect(r.listByKind('material').map(m => m.id)).toEqual(['a'])
  })
})

describe('ModuleRegistry — hook dispatch', () => {
  it('invokes hooks in registration order', () => {
    const r = new ModuleRegistry()
    const order: string[] = []
    r.register({
      ...mkModule('first'),
      onDocumentOpen: () => { order.push('first'); return moduleOk() },
    })
    r.register({
      ...mkModule('second'),
      onDocumentOpen: () => { order.push('second'); return moduleOk() },
    })
    r.dispatch('onDocumentOpen', {}, ctx)
    expect(order).toEqual(['first', 'second'])
  })

  it('collects hook results per module', () => {
    const r = new ModuleRegistry()
    r.register({
      ...mkModule('a'),
      onDocumentOpen: () => moduleOk({ x: 1 }),
    })
    r.register({
      ...mkModule('b'),
      onDocumentOpen: () => moduleDegraded('only partial support'),
    })
    const out = r.dispatch('onDocumentOpen', {}, ctx)
    expect(out).toHaveLength(2)
    expect(out[0]?.moduleId).toBe('a')
    expect(out[0]?.result.status).toBe('success')
    expect(out[1]?.result.status).toBe('degraded')
  })

  it('isolates exceptions: throwing module returns failed ModuleResult, others still run', () => {
    const r = new ModuleRegistry()
    let bRan = false
    r.register({
      ...mkModule('a'),
      onDocumentOpen: () => { throw new Error('boom') },
    })
    r.register({
      ...mkModule('b'),
      onDocumentOpen: () => { bRan = true; return moduleOk() },
    })
    const out = r.dispatch('onDocumentOpen', {}, ctx)
    expect(bRan).toBe(true)
    const aResult = out.find(o => o.moduleId === 'a')!
    expect(aResult.result.status).toBe('failed')
    expect(aResult.result.reason).toContain('boom')
  })

  it('respects isSupported gate — unsupported modules are skipped', () => {
    const r = new ModuleRegistry()
    let called = false
    r.register({
      ...mkModule('a'),
      isSupported: () => false,
      onDocumentOpen: () => { called = true; return moduleOk() },
    })
    r.dispatch('onDocumentOpen', {}, ctx)
    expect(called).toBe(false)
  })

  it('dispatchStrokeInput passes session + points to onStrokeInput', () => {
    const r = new ModuleRegistry()
    const captured: unknown[] = []
    r.register({
      ...mkModule('a'),
      onStrokeInput: (s, pts) => { captured.push({ s, pts }); return moduleOk() },
    })
    r.dispatchStrokeInput('session-obj', [{ x: 1, y: 2, pressure: 0.5, timestamp: 0 }], ctx)
    expect(captured).toHaveLength(1)
  })

  it('modules without the target hook are silently skipped', () => {
    const r = new ModuleRegistry()
    r.register(mkModule('a'))
    const out = r.dispatch('onDocumentOpen', {}, ctx)
    expect(out).toHaveLength(0)
  })
})

describe('ModuleResult helpers', () => {
  it('moduleOk → success', () => expect(moduleOk().status).toBe('success'))
  it('moduleDegraded → degraded with reason', () => {
    const r = moduleDegraded('cap not supported')
    expect(r.status).toBe('degraded')
    expect(r.reason).toBe('cap not supported')
  })
  it('moduleBlocked → blocked', () => expect(moduleBlocked('x').status).toBe('blocked'))
  it('moduleFailed → failed', () => expect(moduleFailed('x').status).toBe('failed'))
  it('moduleWarning → warning', () => expect(moduleWarning('slow').status).toBe('warning'))
})

describe('Engine-level module registration', () => {
  const makeEngine = () => {
    const renderer = new MockRenderer()
    const engine = createDrawingEngine({ renderer })
    return { engine, renderer }
  }

  it('engine.registerModule adds module to the registry', () => {
    const { engine } = makeEngine()
    const m = mkModule('e1', 'material', ['cap:test'])
    const r = engine.registerModule(m)
    expect(r.ok).toBe(true)
    expect(engine.getModuleRegistry().get('e1')?.id).toBe('e1')
  })

  it('engine.registerModule emits module_registered event', () => {
    const { engine } = makeEngine()
    const events: unknown[] = []
    engine.on('module_registered', p => events.push(p))
    engine.registerModule(mkModule('e2'))
    expect(events).toHaveLength(1)
    expect((events[0] as { moduleId: string }).moduleId).toBe('e2')
  })

  it('engine blocks registerModule during a live stroke', () => {
    const { engine } = makeEngine()
    engine.registerBrush({
      id: 'b', name: 'b', stamp: { size: 10, opacity: 1 },
      path: { spacing: { base: 0.5, minDistance: 0 }, smoothing: { mode: 'none' } },
      shape: { kind: 'circle' },
    })
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: 100, height: 100 }, background: 'transparent',
    })
    const lr = engine.addLayer({ kind: 'paint_raster', name: 'L' })
    if (!lr.ok) throw new Error('layer')
    const begin = engine.beginStroke(
      { brushId: 'b', paint: { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }, toolMode: 'draw', layerId: lr.value.layerId },
      { kind: 'begin', sample: {
        pointerId: 1, pointerType: 'mouse', phase: 'begin', x: 0, y: 0,
        timestamp: 0, pressure: 0.5, tiltX: 0, tiltY: 0, isPrimary: true,
      } },
    )
    if (!begin.ok) throw new Error('begin')
    const r = engine.registerModule(mkModule('mid-stroke'))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_state')
  })

  it('onDocumentOpen is called when a module is registered while a document is already open', () => {
    const { engine } = makeEngine()
    engine.createDocument({
      id: documentId('d'), name: 'D',
      size: { width: 10, height: 10 }, background: 'transparent',
    })
    let observed = false
    engine.registerModule({
      ...mkModule('late'),
      onDocumentOpen: () => { observed = true; return moduleOk() },
    })
    expect(observed).toBe(true)
  })
})
