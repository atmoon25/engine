# Material Route Pipeline: Generalizing Stroke Dispatch

**Status:** Draft  
**Owner:** Engine Core  
**Author:** Architecture Plan 01  
**Date:** 2026-05-25

---

## Table of Contents

1. [Problem Statement](#1-problem-statement)
2. [Design Goals](#2-design-goals)
3. [The Pipeline Interface](#3-the-pipeline-interface)
4. [Factory Function & Registration](#4-factory-function--registration)
5. [The Dispatcher: How stroke-ops.ts Shrinks](#5-the-dispatcher-how-stroke-opsts-shrinks)
6. [Example: paint-source-raster Pipeline](#6-example-paint-source-raster-pipeline)
7. [How Pipelines Own State](#7-how-pipelines-own-state)
8. [How Pipelines Produce History Payloads](#8-how-pipelines-produce-history-payloads)
9. [How Pipelines Interact with the Renderer](#9-how-pipelines-interact-with-the-renderer)
10. [Extraction Steps (Migration Plan)](#10-extraction-steps-migration-plan)
11. [Mixing Routes on Different Layers](#11-mixing-routes-on-different-layers)
12. [Open Questions & Risks](#12-open-questions--risks)

---

## 1. Problem Statement

`stroke-ops.ts` (965 lines) currently contains 4+ parallel route codepaths interleaved
through the same `beginStrokeOp`, `appendInputOp`, `finalizeStrokeOp`, and
`cancelStrokeOp` functions:

| Route | WeakMap markers | begin | append | finalize | cancel |
|---|---|---|---|---|---|
| **classic-raster** | `dirtyByStroke` | `ctx.renderer.drawStamps` | same | `compositeActiveStrokeIntoLayer` + tile delta | `discardActiveStroke` |
| **paint-source-raster** | `paintSourceStrokes` + `StrokeCoverageCache` | `colorCoverageWithPaintSource` → `previewPaintSourceStrokeTiles` | same | `commitPaintSourceStrokeTiles` | delete cache |
| **watercolor-wet** | `wetStrokes` + `wetPaintSourceState` + `wetStampPathState` | `stampsToWetSplats` → `depositWetSplat` | same | empty tile delta + `endWetLayer` | `discardWetLayer` + `endWetLayer` |
| **live-material** (acrylic/oil) | `liveMaterialStrokes` + `LiveMaterialStrokeRuntime` | `materials.appendLiveMaterialStamps` → `previewPaintSourceStrokeTiles` | same | `materials.commitLiveMaterialStroke` | delete runtime |

Each route adds:
- New `WeakMap<ManagedSession, …>` declarations at module scope
- New branches in `drawStampsOrSplats` (the central dispatch bottleneck, lines 198–245)
- New `if/else if` chains in `beginStrokeOp` (lines 577–656) for init
- New `if/else if` chains in `finalizeStrokeOp` (lines 833–898) for commit
- New `if` chains in `cancelStrokeOp` (lines 939–953) for teardown

This is unsustainable. Adding a 5th route (e.g. `smudge`, `watercolor-gouache`,
`vector-ink`) would touch 5 separate switch sites and risk breaking existing routes.

**The root cause:** stroke lifecycle logic is scattered by *operation* (begin, append,
finalize, cancel) rather than by *route*. We need to re-slice the code so each route
is a cohesive unit.

---

## 2. Design Goals

1. **Behavior-preserving.** Every existing route produces identical stamps, splats,
   tiles, history payloads, and renderer calls. No regression.

2. **Single contract.** `stroke-ops.ts` imports `MaterialPipeline` and delegates.
   No new route ever adds a `.has()` check or `WeakMap` declaration to
   `stroke-ops.ts`.

3. **Route owns its lifecycle.** Each pipeline implements
   `begin`/`appendInput`/`finalize`/`cancel`/`cleanup`. It allocates its own
   per-stroke state, owns its own WeakMaps, and tears itself down.

4. **Route selection is lock-time.** The route is decided *before* `begin` is
   called, based on `LockedStrokeConfig`, `Layer`, renderer capabilities, and
   performance tier. The dispatcher uses `decideMaterialStrokeRoute` (already
   extracted) and maps the result to a pipeline instance.

5. **Mixed routes on different layers.** Each stroke session carries a route tag.
   Layer A can have watercolor strokes while Layer B has classic strokes on the
   same frame. Pipelines are stateless at the pipeline level; per-stroke state
   lives per session.

6. **History payloads are opaque to the dispatcher.** The pipeline produces
   `{ undoPayload, redoPayload, approxBytes }` and the dispatcher just records
   them. Different routes produce different payload kinds (`paint_raster_tile_delta`,
   `material_raster_state_delta`, or future kinds) without the dispatcher knowing.

---

## 3. The Pipeline Interface

The `MaterialPipeline` interface defines the lifecycle contract. Every route
implementation must conform to it.

```typescript
// File: packages/core/src/engine/operations/material-pipeline.ts

import type { StrokeId } from '../../types/ids.js'
import type { NormalizedInputEvent } from '../../types/input.js'
import type { StrokeInvocation, LockedStrokeConfig } from '../../types/stroke.js'
import type { EngineResult } from '../../types/result.js'
import type { HistoryPayload } from '../../types/history.js'
import type { DrawingRenderer, StampCommand } from '../../types/renderer.js'
import type { ManagedSession } from '../../stroke/session.js'
import type { MaterialStrokeRoute } from './live-material-router.js'

/**
 * Opaque per-stroke state handle. The pipeline allocates this in `begin`
 * and hands it back. The dispatcher preserves it across the stroke lifecycle
 * and passes it to each subsequent call. The pipeline owns the concrete type;
 * the dispatcher treats it as an opaque token.
 */
export interface PipelineStrokeState {
  /** Every state handle carries the route kind for debugging and dispatch. */
  readonly routeKind: MaterialStrokeRoute['kind']
}

/**
 * History produced by finalize. Unified shape so the dispatcher never needs
 * to inspect payload kinds — it just records what the pipeline returns.
 */
export type PipelineHistoryResult = {
  readonly undoPayload: HistoryPayload
  readonly redoPayload: HistoryPayload
  readonly approxBytes: number
  /**
   * When true the dispatcher skips `history.record()` entirely.
   * Used by constrained strokes whose post-clip tiles equal their
   * pre-composite tiles, and by no-op material state deltas.
   */
  readonly noOp: boolean
}

/**
 * Renderer interaction context passed to every pipeline method.
 * Pipelines read from this but never call back into the dispatcher.
 */
export type PipelineRendererContext = {
  readonly renderer: DrawingRenderer
  readonly getCapabilities: () => RendererCapabilities
}

/**
 * Full stroke lifecycle for one material route.
 *
 * Pipelines are **per-route singletons** — one instance per registered route
 * kind. They hold no per-stroke state themselves; per-stroke state is allocated
 * by `begin()` and returned as a `PipelineStrokeState` handle.
 */
export interface MaterialPipeline {
  /** Human-readable label for debugging and metrics. */
  readonly label: string

  /** The route kind(s) this pipeline handles. */
  readonly routeKinds: readonly MaterialStrokeRoute['kind'][]

  /**
   * Lock-time validation. Called after `decideMaterialStrokeRoute` selects
   * this pipeline but before any resources are allocated. Returns an error
   * to reject the stroke (e.g. missing module, unsupported renderer capability).
   *
   * Default: returns `ok(undefined)`.
   */
  validate?(
    ctx: PipelineValidationContext,
  ): EngineResult<void>

  /**
   * Begin a stroke. Allocates per-stroke state, sets up renderer resources,
   * processes the first input event, and returns the state handle + any
   * stamps to display.
   *
   * @param ctx - Pipeline context (renderer, modules, snapshot, etc.)
   * @param session - The managed session (already created by the dispatcher)
   * @param invocation - Original stroke invocation (for paint refs etc.)
   * @param beginEvent - The validated begin input event
   * @returns state handle + any initial stamps to render
   */
  begin(
    ctx: PipelineContext,
    session: ManagedSession,
    invocation: StrokeInvocation,
    beginEvent: NormalizedInputEvent,
  ): EngineResult<PipelineStrokeState>

  /**
   * Append input samples to an active stroke. The pipeline processes samples
   * through the session's generator, produces stamps, and dispatches them
   * through the appropriate renderer path.
   *
   * @returns stamps emitted this batch (for debug events, dirty tracking, etc.)
   */
  appendInput(
    ctx: PipelineContext,
    state: PipelineStrokeState,
    session: ManagedSession,
    event: NormalizedInputEvent,
  ): EngineResult<{ readonly stamps: readonly StampCommand[] }>

  /**
   * Finalize the stroke. Produces the final stamp batch, commits pixels to
   * the layer, builds undo/redo payloads, and returns history.
   *
   * The pipeline is responsible for calling the appropriate renderer commit
   * path (`compositeActiveStrokeIntoLayer`, `commitPaintSourceStrokeTiles`,
   * `endWetLayer`, `materials.commitLiveMaterialStroke`, etc.).
   */
  finalize(
    ctx: PipelineContext,
    state: PipelineStrokeState,
    session: ManagedSession,
    endEvent: NormalizedInputEvent,
  ): EngineResult<PipelineHistoryResult>

  /**
   * Cancel the stroke. Discard any uncommitted renderer resources, delete
   * per-stroke state. Must not produce history.
   */
  cancel(
    ctx: PipelineContext,
    state: PipelineStrokeState,
    session: ManagedSession,
  ): EngineResult<void>
}

/**
 * Context provided to pipeline lifecycle methods.
 */
export type PipelineContext = {
  readonly store: SnapshotStore
  readonly rendererCtx: PipelineRendererContext
  readonly modules: ModuleRegistry
  readonly buildModuleContext: () => ModuleContext
  readonly performance: PerformanceManager
  readonly diagnostics: DiagnosticsManager
  readonly fx: FxManager
  readonly paperTextures: ReadonlySet<string>
  readonly maskAssets: MaskAssetRegistry
  readonly regionMaps: RegionMapRegistry
  readonly paintImages: PaintImageRegistry
  readonly assets: AssetRegistry
  readonly snapshot: DocumentSnapshot
}

export type PipelineValidationContext = {
  readonly route: MaterialStrokeRoute
  readonly lockedConfig: LockedStrokeConfig
  readonly layer: Layer
  readonly rendererCtx: PipelineRendererContext
  readonly modules: ModuleRegistry
  readonly performance: PerformanceManager
  readonly paperTextures: ReadonlySet<string>
}
```

### Design Decisions

- **`PipelineStrokeState` is opaque** — the dispatcher never casts it. This
  prevents the dispatcher from accumulating route-specific branches.

- **`PipelineHistoryResult` unifies all routes** — `noOp` replaces the
  `tilePayloadsEqual` / `noOpMaterialStateDelta` split. The pipeline itself
  decides whether the stroke produced meaningful change.

- **`validate()` is optional** — most routes don't need pre-begin validation
  beyond what the router already checks. The watercolor-wet pipeline overrides
  this to check renderer capabilities (`supportsConstrainedWetStrokes`,
  `supportsTexturedWetSplatDeposit`, etc.).

- **`appendInput` returns stamps** — the dispatcher still needs stamps for
  debug events (`toDebug`) and FX events (`emitFxEvent`). The pipeline does
  the actual render dispatch; the dispatcher does the cross-cutting concern.

---

## 4. Factory Function & Registration

Pipelines are created via factory functions and registered in a `PipelineRegistry`.

```typescript
// File: packages/core/src/engine/operations/pipeline-registry.ts

import type { MaterialPipeline } from './material-pipeline.js'
import type { MaterialStrokeRoute } from './live-material-router.js'

export type PipelineRegistry = {
  /** Register a pipeline. Throws if a pipeline for the same route already exists. */
  register(pipeline: MaterialPipeline): void
  /** Look up a pipeline by route kind. Returns null if unregistered. */
  get(routeKind: MaterialStrokeRoute['kind']): MaterialPipeline | null
  /** All registered pipelines (for testing / introspection). */
  getAll(): readonly MaterialPipeline[]
}

export const createPipelineRegistry = (): PipelineRegistry => {
  const map = new Map<MaterialStrokeRoute['kind'], MaterialPipeline>()

  return {
    register(pipeline: MaterialPipeline): void {
      for (const kind of pipeline.routeKinds) {
        if (map.has(kind)) {
          throw new Error(
            `Pipeline already registered for route '${kind}' (existing: ${map.get(kind)!.label})`,
          )
        }
        map.set(kind, pipeline)
      }
    },

    get(routeKind: MaterialStrokeRoute['kind']): MaterialPipeline | null {
      return map.get(routeKind) ?? null
    },

    getAll(): readonly MaterialPipeline[] {
      return Array.from(new Set(map.values()))
    },
  }
}
```

Each pipeline has a factory function. The factory takes only the dependencies the
pipeline needs — no god-object context.

```typescript
// Example factory signature pattern (concrete implementations shown in §6)

export const createClassicRasterPipeline = (): MaterialPipeline => { … }
export const createPaintSourceRasterPipeline = (): MaterialPipeline => { … }
export const createWatercolorWetPipeline = (
  options?: { … }
): MaterialPipeline => { … }
export const createLiveMaterialPipeline = (
  modules: ModuleRegistry,
): MaterialPipeline => { … }
```

Registration happens once at engine construction time, alongside module registration:

```typescript
// Inside createDrawingEngine() or a setup function:

const pipelineRegistry = createPipelineRegistry()

pipelineRegistry.register(createClassicRasterPipeline())
pipelineRegistry.register(createPaintSourceRasterPipeline())
pipelineRegistry.register(createWatercolorWetPipeline())
pipelineRegistry.register(createLiveMaterialPipeline(modules))
```

### Why singleton pipelines (not per-stroke instances)?

- **Zero allocation at stroke begin.** Pipeline selection is a map lookup.
- **Easy testing.** Register a mock pipeline for a route kind in tests.
- **No lifecycle management.** Pipelines are pure logic; state is in the handle.
- **Extensible from outside the engine core.** A host could register a custom
  pipeline for an experimental material kind (future consideration).

---

## 5. The Dispatcher: How stroke-ops.ts Shrinks

The dispatcher is the thin delegation layer. It replaces the 5 switch sites
with 5 pipeline method calls.

### Before (current state)

```typescript
// stroke-ops.ts — 965 lines, 5+ switch sites

export const beginStrokeOp = (ctx, invocation, beginEvent) => {
  // … 200 lines of constraint validation, tier gating, capability checks …
  // … lockStrokeConfig …
  const route = decideMaterialStrokeRoute(…)
  // … 80 more lines of route-specific allocation …
  if (isLiveMaterialRoute(route)) { … }
  else if (locked.value.resolvedBrushCoverage && !isWatercolorStroke) { … }
  // … isWetStroke() checks + wet init …
  // … generator.process + drawStampsOrSplats …
}
```

### After (dispatcher pattern)

```typescript
// File: packages/core/src/engine/operations/stroke-ops.ts
// (extracted, ~400 lines — common plumbing + dispatcher)

import { decideMaterialStrokeRoute, isLiveMaterialRoute } from './live-material-router.js'
import { type PipelineRegistry } from './pipeline-registry.js'
import type { MaterialPipeline, PipelineStrokeState } from './material-pipeline.js'

// Cross-cutting concerns still owned by stroke-ops.ts:
//   - state machine transitions
//   - session management (begin/get/finalize/cancel)
//   - FX event emission
//   - debug event emission
//   - dirty tracking (for classic-raster fallback)
//   - history recording (unified)

// Per-stroke pipeline state handle — opaque to the dispatcher.
const pipelineStateByStroke = new WeakMap<ManagedSession, PipelineStrokeState>()
const routeKindByStroke = new WeakMap<ManagedSession, MaterialStrokeRoute['kind']>()

const buildPipelineCtx = (ctx: StrokeOpsContext): PipelineContext => ({
  store: ctx.store!,
  rendererCtx: { renderer: ctx.renderer, getCapabilities: () => ctx.renderer.getCapabilities?.() ?? {} },
  modules: ctx.modules,
  buildModuleContext: ctx.buildModuleContext,
  performance: ctx.performance,
  diagnostics: ctx.diagnostics,
  fx: ctx.fx,
  paperTextures: ctx.paperTextures,
  maskAssets: ctx.maskAssets,
  regionMaps: ctx.regionMaps,
  paintImages: ctx.paintImages,
  assets: ctx.assets,
  snapshot: ctx.store.getSnapshot(),
})

export const beginStrokeOp = (
  ctx: StrokeOpsContext,
  invocation: StrokeInvocation,
  beginEvent: NormalizedInputEvent,
): EngineResult<{ strokeId: StrokeId }> => {
  // ── State machine guard ──
  const allowed = ctx.stateMachine.assertOpAllowed('beginStroke')
  if (!allowed.ok) return allowed
  if (!ctx.store) return err('invalid_state', 'no document open')

  // ── Layer + brush resolution (unchanged) ──
  const snapshot = ctx.store.getSnapshot()
  const layer = findLayer(snapshot, invocation.layerId)
  if (!layer) return err('missing_target', `layer ${invocation.layerId} not found`)
  if (layer.locked) return err('blocked', `layer ${invocation.layerId} is locked`)
  if (layer.kind !== 'paint_raster' && layer.kind !== 'material_raster') { … }
  const brush = ctx.brushes.get(invocation.brushId)
  if (!brush) return err('missing_target', `brush ${invocation.brushId} not registered`)

  // ── Validate begin event ──
  const validatedBegin = validateInputEvent(null, beginEvent)
  if (!validatedBegin.ok) return validatedBegin

  // ── Lock config (resolution + constraint + paint + tier gating) ──
  const resolvedConstraint = resolveRasterConstraint({ … })
  const id = strokeId(nextId('stroke'))
  const locked = lockStrokeConfig({ brush, invocation, strokeId: id, … })
  if (!locked.ok) return locked

  // ── Route decision ──
  const route = decideMaterialStrokeRoute({
    brush: locked.value.brush,
    layer,
    toolMode: locked.value.resolvedToolMode,
    performanceTier: ctx.performance.getTier(),
    lockedConfig: locked.value,
  })
  if (route.kind === 'unsupported-material') {
    return err('unsupported_feature', route.reason)
  }

  // ── Pipeline selection ──
  const pipeline = ctx.pipelineRegistry.get(route.kind)
  if (!pipeline) {
    return err('unsupported_feature',
      `no pipeline registered for route '${route.kind}'`)
  }

  // ── Pre-begin validation (capability gating, module checks) ──
  if (pipeline.validate) {
    const validationCtx: PipelineValidationContext = { … }
    const result = pipeline.validate(validationCtx)
    if (!result.ok) return result
  }

  // ── Session begin (state machine + session manager) ──
  // Block strokes that start outside the constraint (early exit, no session).
  if (resolvedConstraint.value.kind === 'mask') { … }

  const managed = ctx.sessions.begin({
    strokeId: id,
    pointerId: validatedBegin.value.sample.pointerId,
    config: locked.value,
    startedAt: now(),
  })

  // ── Cross-cutting: renderer active stroke ──
  ctx.renderer.beginActiveStroke(id, locked.value)

  // ── Cross-cutting: module onStrokeBegin ──
  ctx.modules.dispatch('onStrokeBegin', managed.session, ctx.buildModuleContext())

  // ── Pipeline begin ──
  const pipelineCtx = buildPipelineCtx(ctx)
  const pipelineResult = pipeline.begin(pipelineCtx, managed, invocation, validatedBegin.value)
  if (!pipelineResult.ok) {
    // Pipeline failed after session was created — cancel the session.
    ctx.sessions.setPhase(id, 'cancelled')
    ctx.sessions.cancel(id)
    return pipelineResult
  }

  pipelineStateByStroke.set(managed, pipelineResult.value)
  routeKindByStroke.set(managed, route.kind)

  // ── Cross-cutting: first-stamp debug + FX ──
  const out = managed.generator.process([validatedBegin.value.sample])
  if (out.stamps.length > 0) {
    accumulateDirty(managed, out.stamps)
    ctx.scheduleRender()
    recordFirstStampLatency(ctx, validatedBegin.value.sample.timestamp)
  }
  if (out.stamps.length > 0 || out.processedPoints.length > 0) {
    ctx.emitDebug(toDebug(id, out.processedPoints, out.stamps))
  }
  emitFxEvent(ctx, 'begin', managed, …)

  // ── State machine transition ──
  if (ctx.stateMachine.getState() === 'ready') {
    ctx.stateMachine.transition('begin_stroke')
  }

  return ok({ strokeId: id })
}
```

### What stays in the dispatcher (cross-cutting concerns)

These are **route-agnostic** and should NOT move into pipelines:

| Concern | Reason |
|---|---|
| State machine transitions | Single transition pattern shared by all routes |
| Session lifecycle (begin/get/setPhase/finalize/cancel) | Session manager is the dispatcher's domain |
| Input validation (`validateInputEvent`) | Same for all routes |
| Generator stamp processing (`managed.generator.process`) | The generator is already session-owned; pipelines consume its output |
| Debug events (`toDebug`, `emitDebug`) | Debug format is route-agnostic |
| FX events (`emitFxEvent`) | FX layer doesn't care about material route |
| Dirty tracking + `scheduleRender` | Cross-cutting concern for all routes |
| History `record()` call | Unified — just records whatever the pipeline returns |
| `emitFinalized` | Cross-cutting lifecycle event |

### What moves into pipelines

| Concern | Current location | New home |
|---|---|---|
| Per-stroke WeakMap declarations (`wetStrokes`, `paintSourceStrokes`, etc.) | Top of `stroke-ops.ts` | Individual pipeline files |
| `drawStampsOrSplats` | `stroke-ops.ts:198-245` | Deleted; each pipeline has its own dispatch |
| `dispatchLiveMaterialStamps` | `stroke-ops.ts:247-259` | `live-material-pipeline.ts` |
| `dispatchPaintSourceStamps` | `stroke-ops.ts:261-300` | `paint-source-raster-pipeline.ts` |
| Wet stroke init (begin: lines 610–656) | `stroke-ops.ts` | `watercolor-wet-pipeline.ts` |
| PaintSource cache allocation | `stroke-ops.ts:586-589` | `paint-source-raster-pipeline.ts:begin()` |
| LiveMaterial runtime creation | `stroke-ops.ts:578-584` | `live-material-pipeline.ts:begin()` |
| Finalize: live material commit | `stroke-ops.ts:833-842` | `live-material-pipeline.ts:finalize()` |
| Finalize: paint source commit | `stroke-ops.ts:843-865` | `paint-source-raster-pipeline.ts:finalize()` |
| Finalize: wet teardown | `stroke-ops.ts:866-872` | `watercolor-wet-pipeline.ts:finalize()` |
| Finalize: classic composite + tile delta | `stroke-ops.ts:873-898` | `classic-raster-pipeline.ts:finalize()` |
| `tilePayloadsEqual` | `stroke-ops.ts:684-705` | Replaced by `PipelineHistoryResult.noOp` |
| Cancel: wet/paint-source/live-material branches | `stroke-ops.ts:939-953` | Individual `cancel()` methods |
| `isWetStroke` helper | `stroke-ops.ts:179-196` | `watercolor-wet-pipeline.ts` (internal) |
| `isPaintSourceStroke` / `isLiveMaterialStroke` helpers | `stroke-ops.ts:155-159` | Deleted (replaced by WeakMap ownership in pipelines) |

---

## 6. Example: paint-source-raster Pipeline

The simplest non-trivial pipeline. It owns the `StrokeCoverageCache` allocation,
the `colorCoverageWithPaintSource` preview flow, and the `commitPaintSourceStrokeTiles`
finalize.

```typescript
// File: packages/core/src/engine/operations/paint-source-raster-pipeline.ts

import type { ManagedSession } from '../../stroke/session.js'
import type {
  MaterialPipeline, PipelineStrokeState, PipelineContext,
  PipelineHistoryResult, PipelineValidationContext,
} from './material-pipeline.js'
import { StrokeCoverageCache, createStrokeCoverageCacheFromConfig } from './stroke-coverage.js'
import { colorCoverageWithPaintSource, commitPaintSourceStrokeTiles } from './paint-source-stroke.js'
import { representativeColorFromResolvedPaint } from './paint-source.js'

// ── Per-stroke state owned by this pipeline ──
type PaintSourceState = PipelineStrokeState & {
  readonly routeKind: 'paint-source-raster'
  readonly cache: StrokeCoverageCache
}

// Private WeakMap — only this module touches it.
const paintSourceStrokes = new WeakMap<ManagedSession, PaintSourceState>()

export const isPaintSourceStroke = (managed: ManagedSession): boolean =>
  paintSourceStrokes.has(managed)

// ── Pipeline singleton ──
export const createPaintSourceRasterPipeline = (): MaterialPipeline => ({
  label: 'paint-source-raster',
  routeKinds: ['paint-source-raster'],

  begin(ctx: PipelineContext, managed: ManagedSession, _invocation, beginEvent): EngineResult<PipelineStrokeState> {
    const cfg = managed.session.config
    const cache = createStrokeCoverageCacheFromConfig(cfg, ctx.snapshot.size)
    const state: PaintSourceState = {
      routeKind: 'paint-source-raster',
      cache,
    }
    paintSourceStrokes.set(managed, state)

    // Process begin samples through the generator and dispatch stamps.
    const out = managed.generator.process([beginEvent.sample])
    if (out.stamps.length > 0) {
      this.appendInput(ctx, state, managed, beginEvent)
    }
    return ok(state)
  },

  appendInput(ctx: PipelineContext, _state: PipelineStrokeState, managed: ManagedSession, event: NormalizedInputEvent): EngineResult<{ readonly stamps: readonly StampCommand[] }> {
    const state = _state as PaintSourceState
    const cfg = managed.session.config
    const paint = cfg.resolvedPaint
    if (!paint) return ok({ stamps: [] })

    const samplingSpace = cfg.resolvedPaintSamplingSpace ?? 'document'
    const documentSize = state.cache.getDocumentSize()

    // Add stamps to the sparse coverage cache.
    state.cache.addStamps(stamps)
    const dirty = state.cache.drainDirty()
    if (dirty.length === 0) return ok({ stamps })

    // Color the dirty tiles through the PaintSource.
    const colored = colorCoverageWithPaintSource({
      cache: state.cache, paint, samplingSpace, documentSize,
      tilesToColor: dirty,
      constraint: cfg.resolvedConstraint,
    })
    if (colored.length > 0) {
      ctx.rendererCtx.renderer.previewPaintSourceStrokeTiles?.(managed.session.id, colored)
    }
    return ok({ stamps })
  },

  finalize(ctx: PipelineContext, _state: PipelineStrokeState, managed: ManagedSession, endEvent: NormalizedInputEvent): EngineResult<PipelineHistoryResult> {
    const state = _state as PaintSourceState
    const cfg = managed.session.config
    const paint = cfg.resolvedPaint!
    const samplingSpace = cfg.resolvedPaintSamplingSpace ?? 'document'

    // Process final samples.
    const out = managed.generator.process([endEvent.sample])
    if (out.stamps.length > 0) {
      this.appendInput(ctx, state, managed, endEvent)
    }
    const tail = managed.generator.finish()
    if (tail.stamps.length > 0) {
      this.appendInput(ctx, state, managed, { …tail… } as NormalizedInputEvent)
    }

    // Commit tiles. Returns undo/redo payloads matching the existing
    // commitPaintSourceStrokeTiles contract.
    const result = commitPaintSourceStrokeTiles({
      renderer: ctx.rendererCtx.renderer,
      layerId: managed.session.config.targetLayerId,
      cache: state.cache,
      paint,
      samplingSpace,
      documentSize: ctx.snapshot.size,
      constraint: cfg.resolvedConstraint,
    })

    paintSourceStrokes.delete(managed)
    return ok({
      undoPayload: result.undoPayload,
      redoPayload: result.redoPayload,
      approxBytes: result.approxBytes,
      noOp: false,  // commitPaintSourceStrokeTiles already handles no-op internally
    })
  },

  cancel(_ctx: PipelineContext, _state: PipelineStrokeState, managed: ManagedSession): EngineResult<void> {
    paintSourceStrokes.delete(managed)
    return ok(undefined)
  },
})
```

### Key observations

- **Owns its WeakMap.** No other module can accidentally create or delete
  `paintSourceStrokes` entries. The dispatcher never touches it.

- **`isPaintSourceStroke` is a public helper** — used only by the finalize path
  to decide which pipeline to dispatch to. In the new architecture, this function
  is not needed by the dispatcher (it uses `routeKindByStroke`); it exists for
  backward compatibility during the migration and for any remaining non-dispatcher
  code that needs to know.

- **The `appendInput` method is reused by `begin` and `finalize`** — no code
  duplication.

- **History payloads are opaque** to the dispatcher. `commitPaintSourceStrokeTiles`
  returns `{ undoPayload, redoPayload, approxBytes }` which maps trivially to
  `PipelineHistoryResult`.

---

## 7. How Pipelines Own State

### Current problem

```typescript
// stroke-ops.ts — 6 module-level WeakMaps, each checked in N places
const dirtyByStroke = new WeakMap<ManagedSession, DirtyTracker>()
const lastEventByStroke = new WeakMap<ManagedSession, NormalizedInputEvent>()
const wetStrokes = new WeakSet<ManagedSession>()
const paintSourceStrokes = new WeakMap<ManagedSession, StrokeCoverageCache>()
const wetPaintSourceState = new WeakMap<ManagedSession, WatercolorPaintSourceState>()
const wetStampPathState = new WeakMap<ManagedSession, WatercolorStampPathState>()
const liveMaterialStrokes = new WeakMap<ManagedSession, LiveMaterialStrokeRuntime>()
```

Every route reads from and writes to these maps in interleaved fashion.
Adding a route adds more maps and more branches.

### Solution

**Each pipeline owns its state maps.** The maps are defined in the pipeline module
file, not in `stroke-ops.ts`.

```typescript
// In paint-source-raster-pipeline.ts:
const stateByStroke = new WeakMap<ManagedSession, PaintSourceState>()

// In watercolor-wet-pipeline.ts:
const wetStrokes = new WeakSet<ManagedSession>()
const wetPaintSourceState = new WeakMap<ManagedSession, WatercolorPaintSourceState>()
const wetStampPathState = new WeakMap<ManagedSession, WatercolorStampPathState>()

// In live-material-pipeline.ts:
const liveMaterialStrokes = new WeakMap<ManagedSession, LiveMaterialStrokeRuntime>()
```

**The dispatcher owns exactly one WeakMap:**

```typescript
// In stroke-ops.ts (dispatcher):
const pipelineStateByStroke = new WeakMap<ManagedSession, PipelineStrokeState>()
```

This maps a session to its opaque state handle. The dispatcher uses it to call the
correct pipeline on subsequent operations. No other per-route state lives here.

**`lastEventByStroke` stays in the dispatcher** because input validation
(`validateInputEvent`) needs it and that's a cross-cutting concern.

**`dirtyByStroke` also stays** because dirty tracking is used for debug bounds
(`accumulateDirty` → debug rects) and for the classic-raster finalize path
(which reads `.bounds()` to build tile deltas). Pipelines don't need to know
about dirty rects — they just render stamps.

### State flow diagram

```
beginStrokeOp
  │
  ├─ decideMaterialStrokeRoute → "paint-source-raster"
  ├─ pipelineRegistry.get("paint-source-raster") → PaintSourceRasterPipeline
  ├─ pipeline.begin()
  │    └─ allocates PaintSourceState { cache, ... }
  │    └─ paintSourceStrokes.set(managed, state)  ← private WeakMap
  │    └─ returns state as PipelineStrokeState
  ├─ pipelineStateByStroke.set(managed, state)    ← dispatcher's WeakMap
  │
appendInputOp
  ├─ routeKindByStroke.get(managed) → "paint-source-raster"
  ├─ pipelineRegistry.get("paint-source-raster")
  ├─ pipeline.appendInput(ctx, state, managed, event)
  │    └─ cast state to PaintSourceState
  │    └─ state.cache.addStamps(stamps), colorCoverageWithPaintSource, etc.
  │
finalizeStrokeOp
  ├─ routeKindByStroke.get(managed) → "paint-source-raster"
  ├─ pipeline.finalize(ctx, state, managed, endEvent)
  │    └─ commitPaintSourceStrokeTiles(...)
  │    └─ paintSourceStrokes.delete(managed)
  │    └─ returns PipelineHistoryResult
  ├─ pipelineStateByStroke.delete(managed)
```

---

## 8. How Pipelines Produce History Payloads

Each pipeline's `finalize()` returns `PipelineHistoryResult`:

```typescript
export type PipelineHistoryResult = {
  readonly undoPayload: HistoryPayload
  readonly redoPayload: HistoryPayload
  readonly approxBytes: number
  readonly noOp: boolean
}
```

The dispatcher does **not** inspect the payload kinds. It just records:

```typescript
// Inside finalizeStrokeOp (dispatcher):

const pipelineResult = pipeline.finalize(pipelineCtx, state, managed, validatedEnd)
if (!pipelineResult.ok) return pipelineResult

if (!pipelineResult.value.noOp) {
  ctx.history.record({
    kind: 'stroke',
    affectedLayerIds: [layerId],
    undoPayload: pipelineResult.value.undoPayload,
    redoPayload: pipelineResult.value.redoPayload,
    approxBytes: pipelineResult.value.approxBytes,
    metadata: { brushId: managed.session.config.brush.id },
  })
}
```

### What each route produces

| Route | undoPayload kind | redoPayload kind | noOp condition |
|---|---|---|---|
| **classic-raster** | `paint_raster_tile_delta` (BEFORE) | `paint_raster_tile_delta` (AFTER) | `tilePayloadsEqual(undo, redo)` |
| **paint-source-raster** | `paint_raster_tile_delta` (BEFORE) | `paint_raster_tile_delta` (AFTER) | Handled inside `commitPaintSourceStrokeTiles` |
| **watercolor-wet** | `paint_raster_tile_delta` (empty) | `paint_raster_tile_delta` (empty) | `false` (Phase 1; Phase 3 uses keyframes) |
| **live-material** | `material_raster_state_delta` | `material_raster_state_delta` | `result.noOp` from `modules.commitLiveMaterialStroke` |

The dispatcher **does not** need `tilePayloadsEqual`. That function moves into
`classic-raster-pipeline.ts` as an internal helper.

### Constraint backstop

The constraint backstop (`applyConstraintToTiles`) is currently called inside
`finalizeStrokeOp` after `compositeActiveStrokeIntoLayer`. In the new architecture,
this moves into the **classic-raster pipeline only**, because only that route
uses `compositeActiveStrokeIntoLayer`. Other routes handle constraints differently:

- **paint-source-raster**: constraints are applied during `colorCoverageWithPaintSource`
  and `commitPaintSourceStrokeTiles` via the `constraint` parameter.
- **watercolor-wet**: constraints require `supportsConstrainedWetStrokes` capability
  (checked in `validate()`). The renderer applies the mask in its wet-deposit shader.
- **live-material**: constraints would need material-aware clipping (future).

If a constraint-aware utility function is needed by multiple routes, it should be
extracted to a shared helper rather than living in any pipeline.

---

## 9. How Pipelines Interact with the Renderer

The renderer interface (`DrawingRenderer`) already has the methods each route
needs. Pipelines call them directly via `ctx.rendererCtx.renderer`.

| Route | Renderer calls during begin | Renderer calls during append | Renderer calls during finalize | Renderer calls during cancel |
|---|---|---|---|---|
| **classic-raster** | `beginActiveStroke` (dispatcher) | `drawStamps` | `compositeActiveStrokeIntoLayer` → `readLayerTile`/`writeLayerTile` | `discardActiveStroke` |
| **paint-source-raster** | `beginActiveStroke` (dispatcher) | `previewPaintSourceStrokeTiles` | `readLayerTile`/`writeLayerTile` (via `commitPaintSourceStrokeTiles`) | `discardActiveStroke` |
| **watercolor-wet** | `beginActiveStroke` (dispatcher) + `beginWetLayer` | `depositWetSplat` | `readLayerTile`/`writeLayerTile` (empty tiles) + `endWetLayer` | `discardActiveStroke` + `discardWetLayer` + `endWetLayer` |
| **live-material** | `beginActiveStroke` (dispatcher) | `previewPaintSourceStrokeTiles` (tiles from `appendLiveMaterialStamps`) | `commitLiveMaterialStroke` (which calls renderer internally) | `discardActiveStroke` |

### Which calls stay in the dispatcher?

**`beginActiveStroke` and `discardActiveStroke`** stay in the dispatcher because:

1. `beginActiveStroke` must happen before any route-specific allocation (the
   renderer uses it to set up the active stroke surface).
2. `discardActiveStroke` must happen after all route-specific teardown.
3. The active stroke surface is a cross-cutting concern — every route uses it.

The dispatcher calls `beginActiveStroke` before `pipeline.begin()` and
`discardActiveStroke` after `pipeline.finalize()`/`pipeline.cancel()`.

### Renderer capabilities

Capability checks move into `pipeline.validate()`. Each pipeline checks only the
capabilities it needs:

```typescript
// In watercolor-wet-pipeline.ts:
validate(ctx: PipelineValidationContext): EngineResult<void> {
  const caps = ctx.rendererCtx.getCapabilities()
  const { brush, layer } = ctx.lockedConfig  // simplified

  // Check constrained wet strokes
  if (resolvedConstraint.kind === 'mask' && !caps.supportsConstrainedWetStrokes) {
    return err('unsupported_feature', '…')
  }

  // Check textured wet splat deposit
  if (brushHasTexture && !caps.supportsTexturedWetSplatDeposit) {
    return err('unsupported_feature', '…')
  }

  // Check per-pixel wet PaintSource deposit
  if (needsPerPixel && !caps.supportsPerPixelWetPaintSourceDeposit) {
    return err('unsupported_feature', '…')
  }

  // Check paper texture support
  if (wantsPaper && !caps.supportsWatercolorPaperTexture) {
    return err('unsupported_feature', '…')
  }

  return ok(undefined)
}
```

---

## 10. Extraction Steps (Migration Plan)

This is a phased migration. Each phase is behavior-preserving and deployable
independently.

### Phase 1: Define interfaces + create empty pipelines (1-2 days)

1. Create `material-pipeline.ts` with `MaterialPipeline`, `PipelineStrokeState`,
   `PipelineContext`, `PipelineHistoryResult`, `PipelineValidationContext`.
2. Create `pipeline-registry.ts` with `PipelineRegistry` and `createPipelineRegistry`.
3. Create 4 pipeline module files (initially empty shells that fall through to
   the current `stroke-ops.ts` logic via a temporary adapter).
4. Add `pipelineRegistry` to `StrokeOpsContext`.
5. Register pipelines in engine construction.

**Test:** Existing behavior unchanged. Pipeline registry exists but is not yet
used by the dispatcher.

### Phase 2: Extract classic-raster (1 day)

1. Implement `createClassicRasterPipeline()`.
2. Move `dirtyByStroke` usage into the pipeline (it's the only route that reads
   `dirty.bounds()` at finalize).
3. Move `tilePayloadsEqual` into the pipeline file.
4. Wire `beginStrokeOp` dispatcher to call `pipeline.begin()` for `classic-raster`
   route.
5. Wire `finalizeStrokeOp` dispatcher to call `pipeline.finalize()`.
6. Wire `cancelStrokeOp` dispatcher to call `pipeline.cancel()`.

**Test:** Classic strokes still work identically. Other routes still go through
old codepaths.

### Phase 3: Extract paint-source-raster (1 day)

1. Implement `createPaintSourceRasterPipeline()` as shown in §6.
2. Move `paintSourceStrokes` WeakMap into pipeline file.
3. Wire dispatcher to route `paint-source-raster` to the pipeline.
4. Remove `dispatchPaintSourceStamps` from `stroke-ops.ts`.

**Test:** PaintSource strokes (masked brushes, non-solid PaintSource) work
identically. Coverage cache lifecycle matches.

### Phase 4: Extract watercolor-wet (1-2 days)

1. Implement `createWatercolorWetPipeline()`.
2. Move `wetStrokes`, `wetPaintSourceState`, `wetStampPathState` into pipeline file.
3. Move `isWetStroke`, `stampsToWetSplats` imports into pipeline file.
4. Move the wet init block (~lines 610-656) into `begin()`.
5. Move the wet finalize block (~lines 866-872) into `finalize()`.
6. Move the wet cancel block (~lines 945-953) into `cancel()`.
7. Move capability-gating logic (Phase 1/2/2B/3 checks, ~lines 369-522) into `validate()`.
8. Remove `drawStampsOrSplats` entirely (or keep as thin switch that now only
   delegates to pipeline methods — but better to delete it).

**Test:** Watercolor strokes work identically on all tiers. Per-stamp PaintSource
sampling, paper textures, constraints all pass through.

### Phase 5: Extract live-material (1 day)

1. Implement `createLiveMaterialPipeline()`.
2. Move `liveMaterialStrokes` WeakMap into pipeline file.
3. Move `dispatchLiveMaterialStamps` into pipeline's `appendInput()`.
4. Move live-material finalize block (~lines 833-842) into `finalize()`.
5. Move live-material begin block (~lines 577-584) into `begin()`.

**Test:** Acrylic/oil strokes work identically. Material state transitions match.

### Phase 6: Cleanup (1 day)

1. Remove dead code from `stroke-ops.ts`:
   - All route-specific WeakMaps
   - `drawStampsOrSplats` (entire function)
   - `dispatchLiveMaterialStamps` (moved to pipeline)
   - `dispatchPaintSourceStamps` (moved to pipeline)
   - `isWetStroke` (moved to pipeline)
   - `isPaintSourceStroke` / `isLiveMaterialStroke` (replaced by `routeKindByStroke`)
   - `tilePayloadsEqual` (moved to classic pipeline)
   - Unused imports
2. Rename `stroke-ops.ts` → `stroke-dispatcher.ts` (optional).
3. Add integration tests that verify each route produces identical output.

---

## 11. Mixing Routes on Different Layers

The architecture naturally supports mixed routes because:

1. **Route selection is per-stroke, not per-layer.** Every `beginStrokeOp` call
   independently decides the route based on the current brush, layer, and config.

2. **Per-stroke state is session-scoped.** The `pipelineStateByStroke` WeakMap
   keys on `ManagedSession`, which is a single stroke. Two strokes on different
   layers have different sessions and thus different state handles.

3. **Pipelines are re-entrant.** Since pipelines are singletons with no instance
   state, multiple strokes can call `appendInput` on the same pipeline
   concurrently (concurrent multi-pointer input). The pipeline just looks up
   its own WeakMap by the session.

4. **Renderer resources are layer-scoped.** `beginActiveStroke`/`discardActiveStroke`
   are per-stroke. `beginWetLayer`/`endWetLayer` are per-layer. The pipeline
   calls the appropriate renderer method at the right time. Two strokes on
   different layers won't conflict because one layer's wet state is independent
   of another's.

Example scenario:

```
Layer A: paint_raster (classic)
  Stroke 1: pencil brush → classic-raster route → ClassicRasterPipeline
  Stroke 2: marker brush → classic-raster route → ClassicRasterPipeline

Layer B: material_raster (watercolor)
  Stroke 3: watercolor brush → watercolor-wet route → WatercolorWetPipeline

Layer C: material_raster (acrylic)
  Stroke 4: acrylic brush → live-material-acrylic route → LiveMaterialPipeline
```

All 4 strokes can be in-flight simultaneously (multi-pointer). Each has its own
entry in `pipelineStateByStroke`. Each pipeline handles its own dispatch without
interference.

---

## 12. Open Questions & Risks

### Q1: Generator processing ownership

Currently `managed.generator.process()` is called by the dispatcher before
pipeline dispatch. The pipeline then processes the stamps. Should the generator
call move into the pipeline?

**Recommendation:** Keep it in the dispatcher. The generator is part of the
session abstraction, not a route-specific concern. The pipeline receives the
already-processed `NormalizedInputEvent` and accesses stamps via
`managed.generator.process()` itself (or the dispatcher passes processed stamps).

Actually, looking at the code flow: the dispatcher currently calls
`managed.generator.process(samples)` and then passes the resulting stamps to
`drawStampsOrSplats`. In the new architecture, **the pipeline should own
generator processing** because the watercolor-wet pipeline needs per-stamp
metadata (`stampsToWetSplats`) that the classic pipeline doesn't.

**Decision:** The dispatcher passes the validated `NormalizedInputEvent` to
`pipeline.appendInput()`. The pipeline calls `managed.generator.process()`
internally, which gives it full control over stamp processing.

However, this means the dispatcher can't produce debug/FX events from stamps
without the pipeline returning them. The `appendInput` return value
(`{ stamps: readonly StampCommand[] }`) solves this — the pipeline returns
the stamps it produced.

### Q2: Cross-cutting constraint backstop

The `applyConstraintToTiles` call after `compositeActiveStrokeIntoLayer` is
currently in the dispatcher. Should it move into the classic-raster pipeline?

**Decision:** Yes. The constraint backstop is a detail of the classic composite
path, not a cross-cutting concern. The `validate()` method already checks that
the renderer supports constrained strokes for the watercolor route. Other routes
handle constraints internally.

### Q3: Module dispatch ordering

Currently `ctx.modules.dispatch('onStrokeBegin', …)` is called BEFORE the
pipeline allocates its per-stroke state. The wet-sim module's `onStrokeBegin`
populates `WetStrokeState` which `isWetStroke` reads. In the new architecture,
the module dispatch stays in the dispatcher (before `pipeline.begin()`). The
pipeline's `begin()` can then read the module state if needed.

**Decision:** Keep module dispatch in the dispatcher. Pipelines should treat
module state as read-only input.

### Q4: PaintSource and watercolor overlap

Currently `paintSourceStrokes` is set even for watercolor strokes when
`resolvedBrushCoverage` is set (for per-stamp PaintSource sampling via
`wetPaintSourceState`). The watercolor pipeline needs to be careful not to
mistakenly take the paint-source path when handling the watercolor route.

**Mitigation:** The watercolor pipeline owns both `wetStrokes` and
`wetPaintSourceState`. It never accesses `paintSourceStrokes` (which belongs
to the paint-source-raster pipeline). The two pipelines are completely
independent — a stroke is assigned exactly one route.

### Risk: Migration complexity

The most complex migration step is Phase 4 (watercolor-wet) because the wet
init block (~lines 610-656) interleaves multiple concerns: module state checks,
PaintSource sampling setup, stamp-path state setup, and renderer begin calls.
Errors here could break watercolor rendering.

**Mitigation:** Write the watercolor pipeline first as a test, running alongside
the old code path, and compare outputs in the visual test suite before cutting
over.

### Risk: Performance regression

Indirection through the pipeline registry adds a function call per operation.
This is negligible (~1µs per dispatch). The per-stroke WeakMap lookups are the
same as before. No measurable impact expected.

---

## Appendix A: File Structure After Extraction

```
packages/core/src/engine/operations/
├── stroke-ops.ts                  ← thin dispatcher (~400 lines)
├── material-pipeline.ts           ← interface + types (NEW)
├── pipeline-registry.ts           ← registry + factory (NEW)
├── classic-raster-pipeline.ts     ← classic route (NEW)
├── paint-source-raster-pipeline.ts ← PaintSource route (NEW)
├── watercolor-wet-pipeline.ts     ← watercolor route (NEW)
├── live-material-pipeline.ts      ← acrylic/oil route (NEW)
├── live-material-router.ts        ← route decision (unchanged)
├── paint-source-stroke.ts         ← PaintSource coloring (unchanged)
├── paint-source.ts                ← PaintSource resolution (unchanged)
├── stroke-coverage.ts             ← coverage cache (unchanged)
├── watercolor-deposit.ts          ← stampsToWetSplats (unchanged)
├── constraint-composite.ts        ← mask backstop (unchanged, used by classic pipeline)
└── ...                            ← other helpers (unchanged)
```

## Appendix B: Full PipelineState Lifecycle Diagram

```
                    ┌─────────────────┐
                    │ beginStrokeOp   │
                    │ (dispatcher)    │
                    └────────┬────────┘
                             │
                    ┌────────▼────────┐
                    │ decide route    │
                    │ validate pre-   │
                    │ conditions      │
                    └────────┬────────┘
                             │
                    ┌────────▼────────┐
                    │ session.begin() │
                    │ renderer.       │
                    │  beginActive    │
                    │  Stroke()       │
                    │ modules.dispatch│
                    │  onStrokeBegin  │
                    └────────┬────────┘
                             │
                    ┌────────▼────────┐
                    │ pipeline.       │
                    │  begin()        │
                    │  → alloc state  │
                    │  → process      │
                    │    first stamps │
                    └────────┬────────┘
                             │
              ┌──────────────┼──────────────┐
              │              │              │
     ┌────────▼───┐ ┌───────▼──────┐ ┌─────▼────────┐
     │appendInput │ │flushStrokeOp│ │appendInput   │
     │× N times   │ │(no-op)      │ │× N times     │
     │pipeline.   │ └──────────────┘ │pipeline.     │
     │appendInput │                  │appendInput   │
     └────────────┘                  └──────┬───────┘
                                            │
                              ┌─────────────▼──────────┐
                              │   finalizeStrokeOp      │
                              │   (dispatcher)          │
                              │   ├─ pipeline.finalize()│
                              │   │   → process tail    │
                              │   │   → commit pixels   │
                              │   │   → build history   │
                              │   ├─ history.record()   │
                              │   ├─ renderer.          │
                              │   │  discardActive()    │
                              │   ├─ modules.dispatch   │
                              │   │  onStrokeFinalize   │
                              │   └─ session.finalize() │
                              └─────────────────────────┘

  OR

                              ┌───────────────────────┐
                              │   cancelStrokeOp       │
                              │   (dispatcher)         │
                              │   ├─ pipeline.cancel() │
                              │   │   → discard wet    │
                              │   │   → delete state   │
                              │   ├─ renderer.         │
                              │   │  discardActive()   │
                              │   ├─ modules.dispatch  │
                              │   │  onStrokeCancel    │
                              │   └─ session.cancel()  │
                              └────────────────────────┘
```

## Appendix C: Migration Compatibility Layer

During migration (Phases 2-5), a temporary adapter bridges the old `stroke-ops.ts`
routes to the new pipeline interface. This lets us test incrementally.

```typescript
// Temporary — deleted after all routes are extracted.

const legacyPipelineStateByStroke = new WeakMap<ManagedSession, PipelineStrokeState>()

export const createLegacyAdapterPipeline = (): MaterialPipeline => ({
  label: 'legacy-adapter',
  routeKinds: ['classic-raster', 'paint-source-raster', 'watercolor-wet', 'live-material-acrylic', 'live-material-oil'],

  begin(ctx, managed, invocation, beginEvent) {
    // Delegate to the existing beginStrokeOp logic, but skip the
    // session creation (already done by dispatcher).
    // This function is the existing beginStrokeOp minus the common
    // preamble (validation, lock, session creation).
    // …
    legacyPipelineStateByStroke.set(managed, { routeKind: 'classic-raster' })
    return ok(legacyPipelineStateByStroke.get(managed)!)
  },

  appendInput(ctx, _state, managed, event) {
    // Delegate to existing appendInputOp logic minus common preamble.
    // …
  },

  finalize(ctx, _state, managed, endEvent) {
    // Delegate to existing finalizeStrokeOp logic minus common preamble.
    // …
  },

  cancel(ctx, _state, managed) {
    // Delegate to existing cancelStrokeOp logic minus common preamble.
    // …
  },
})
```

Each migration phase replaces one route kind in the adapter's `routeKinds` array
with the real pipeline, until the adapter is empty and deleted.
