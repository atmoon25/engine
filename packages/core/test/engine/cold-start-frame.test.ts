import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createDrawingEngine } from '../../src/engine/create.js'
import { createPerformanceManager } from '../../src/performance/manager.js'
import { MockRenderer } from '../helpers/mock-renderer.js'
import { documentId } from '../../src/types/ids.js'

// The engine's RenderScheduler falls back to synchronous execution when no
// `requestAnimationFrame` is on globalThis. These tests exploit that path to
// drive requestRender() directly, with `performance.now` stubbed so we can
// simulate the gap between scheduler callbacks.

describe('engine scheduler — cold-start frame skip', () => {
  let nowValue = 0
  const advance = (ms: number): void => { nowValue += ms }
  let originalRAF: typeof globalThis.requestAnimationFrame | undefined
  let originalCAF: typeof globalThis.cancelAnimationFrame | undefined

  beforeEach(() => {
    // Start well above zero so the engine's `if (lastFrameTime > 0)` guard
    // treats the first callback as a real frame rather than "uninitialised".
    nowValue = 10_000
    vi.spyOn(globalThis.performance, 'now').mockImplementation(() => nowValue)
    // Force sync scheduler path — the scheduler only uses rAF when both hooks
    // are present.
    const g = globalThis as unknown as {
      requestAnimationFrame?: typeof globalThis.requestAnimationFrame
      cancelAnimationFrame?: typeof globalThis.cancelAnimationFrame
    }
    originalRAF = g.requestAnimationFrame
    originalCAF = g.cancelAnimationFrame
    delete g.requestAnimationFrame
    delete g.cancelAnimationFrame
  })

  afterEach(() => {
    vi.restoreAllMocks()
    const g = globalThis as unknown as {
      requestAnimationFrame?: typeof globalThis.requestAnimationFrame
      cancelAnimationFrame?: typeof globalThis.cancelAnimationFrame
    }
    if (originalRAF) g.requestAnimationFrame = originalRAF
    if (originalCAF) g.cancelAnimationFrame = originalCAF
  })

  const setup = () => {
    const renderer = new MockRenderer()
    const perf = createPerformanceManager({ forcedTier: 'high' })
    const engine = createDrawingEngine({ renderer, performance: perf })
    engine.createDocument({
      id: documentId('d'), name: 'D', size: { width: 32, height: 32 }, background: 'transparent',
    })
    return { engine, perf }
  }

  it('back-to-back render callbacks feed their delta to the perf manager', () => {
    const { engine, perf } = setup()
    const spy = vi.spyOn(perf, 'recordFrameTime')
    // First frame: establishes lastFrameTime; no delta recorded.
    engine.requestRender()
    expect(spy).not.toHaveBeenCalled()
    // Second frame fires immediately after the first returned (continuous
    // rendering — the scheduler was re-requested without idle).
    advance(16)
    engine.requestRender()
    expect(spy).toHaveBeenCalledWith(16)
  })

  it('a long wall-clock gap between callbacks is treated as a cold start and skipped', () => {
    const { engine, perf } = setup()
    const spy = vi.spyOn(perf, 'recordFrameTime')
    engine.requestRender()
    // Simulate the user idling for 3 seconds (between two preset changes in
    // visual tests, or between two stroke starts in the main app).
    advance(3000)
    engine.requestRender()
    // The 3-second delta must NOT hit the perf manager — it'd trip the
    // degradation heuristic and strip brush.texture from every subsequent
    // stroke even though rendering was fine.
    expect(spy).not.toHaveBeenCalled()
    // But the scheduler is primed from here — the next continuous frame is
    // a normal delta and gets recorded.
    advance(16)
    engine.requestRender()
    expect(spy).toHaveBeenCalledWith(16)
  })

  it('a genuinely slow but continuous render still flows through — degradation works on weak hardware', () => {
    const { engine, perf } = setup()
    const spy = vi.spyOn(perf, 'recordFrameTime')
    engine.requestRender() // priming
    // Continuous rendering on a slow device — each callback returns quickly
    // after the previous (no idle), but the frame pacing is heavy because
    // the actual work is expensive. Mock: advance < COLD_START_GAP_MS of
    // "gap" between callbacks, with a larger total delta between starts.
    // The scheduler callback in create.ts captures `t` at start and
    // `lastFrameEndTime` at end, so advancing time within "end → start"
    // stays below the cold-start threshold while the start-to-start delta
    // (tracked via lastFrameTime) still reflects the heavy per-frame cost.
    // Synchronous scheduler: `now()` is called at start, presentScene runs
    // (no-op in MockRenderer), then `now()` again for lastFrameEndTime.
    // Since both calls see the same nowValue, end-to-end gap between
    // callbacks equals "time advanced between requestRender() calls",
    // which is what we control with `advance(...)` below.
    advance(90) // 90ms frame-to-frame, gap 90ms (≤100ms cold-start threshold)
    engine.requestRender()
    expect(spy).toHaveBeenCalledWith(90)
    expect(perf.isDegraded()).toBe(true) // 90ms > 33ms → degraded
  })
})
