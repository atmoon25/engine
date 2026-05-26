# 05 — Unified Material State & History Contract

**Status:** Opinionated Architecture Plan  
**Date:** 2026-05-25  
**Context:** The engine has two radically different material state models (watercolor GPU textures, acrylic/oil CPU sparse tiles) that need undo/redo, save/load, and restore through a single contract.

---

## 1. The Problem

There are two completely different material state ownership patterns:

### Watercolor (GPU-accelerated)
- **State location:** GPU textures (wetMap.rgba, pigmentA.rg, velocity.rgba) owned by the renderer
- **CPU metadata:** `WetLayerState` (resolvedParams, wetnessMax, lastDepositTimeMs) — tiny, ~200 bytes per layer
- **History:** Currently produces `paint_raster_tile_delta` tiles that are *always empty* (Phase 1 no-op)
- **Document save:** The wet-simulation module's `serializeLayerState` writes `{ resolvedParams, wetnessMax }`
- **Undo/redo:** No real undo — the wet sim has no way to roll back GPU texture state
- **Tile size:** The renderer's wet sim operates at half-res relative to document tiles

### Acrylic / Oil (CPU sparse tiles)
- **State location:** `MaterialLayerState` — a `Map<string, MutableMaterialTile>` in the materials module, each tile holding 13× `Float32Array` channels
- **CPU metadata:** pigmentLoad, clockMs, family, params — serialized with the full tile data
- **History:** Produces `material_raster_state_delta` with full tile snapshot arrays (undo + redo)
- **Document save:** `MaterialLayerState.serialize()` writes family, params, pigmentLoad, clockMs, and every tile's channel arrays as `number[]`
- **Undo/redo:** Works, but is wasteful — it captures full tile snapshots instead of sparse tile-level diffs
- **Tile size:** 128×128 pixels, 13 × 16384 float32 = 852 KB per non-empty tile

### The gap
- No `materialFamily` discriminant on history payloads — the store routes by `kind` (`material_raster_state_delta`) but has no way to dispatch to the right family's restore function
- Watercolor has no way to generate real undo payloads (GPU texture snapshots)
- The acrylic/oil `MaterialRasterTilePayload` bundles materialTiles AND visibleTiles, which are two different concerns (simulation state vs rendered output)
- The `HistoryPayload` type is a closed union — adding a new family means modifying the union
- Document serialization dispatches `serializeLayerState` through the module registry, but each module checks `layer.materialFamily` internally — no standard discriminator

---

## 2. Core Types: Discriminated Material Family Contract

### 2.1 MaterialDelta — the unified history payload shape

Each family produces its own delta. The `materialFamily` field is the discriminator.

```typescript
// packages/core/src/types/material-state-delta.ts

import type { LayerId } from './ids.js'
import type { MaterialFamily } from './layer.js'
import type { Rect } from './primitives.js'

/**
 * Watercolor: GPU texture snapshot delta.
 * The renderer owns the textures; this delta tells it what to save/restore.
 * RLE-encoded float16 data is compact and GPU-friendly.
 */
export type WatercolorMaterialDelta = {
  readonly kind: 'watercolor'
  readonly layerId: LayerId
  readonly rect: Rect
  readonly tiles: readonly {
    readonly tx: number
    readonly ty: number
    readonly wetMapRle: Uint8Array   // RLE float16: RG channels (wetness, water)
    readonly pigmentARle: Uint8Array  // RLE float16: R channel (pigment mass)
    readonly velocityRle: Uint8Array  // RLE float16: RG channels (flow velocity)
  }[]
  readonly wetnessMax: number
  readonly resolvedParams: Record<string, unknown>  // snapshot of ResolvedWatercolorParams
}

/**
 * Acrylic/Oil: sparse CPU tile delta.
 * Carries only changed tiles as MaterialTileSnapshot arrays.
 */
export type AcrylicOilMaterialDelta = {
  readonly kind: 'acrylic' | 'oil' | 'smudge'
  readonly layerId: LayerId
  readonly pigmentLoad: number
  readonly clockMs: number
  readonly tiles: readonly MaterialTileSnapshot[]
}

/**
 * Discriminated union: the history store routes by `family`.
 */
export type MaterialStateDelta =
  | { readonly family: 'watercolor'; readonly payload: WatercolorMaterialDelta }
  | { readonly family: 'acrylic' | 'oil' | 'smudge'; readonly payload: AcrylicOilMaterialDelta }

// --- Helper types for the delta ---

export type MaterialTileSnapshot = {
  readonly tileX: number
  readonly tileY: number
  readonly tileSize: number
  readonly empty?: boolean
  readonly channels?: Partial<Record<MaterialChannelName, readonly number[]>>
}

export type MaterialChannelName =
  | 'colorR' | 'colorG' | 'colorB'
  | 'mass' | 'coverage' | 'height'
  | 'wetness' | 'workability' | 'tackiness' | 'dryness'
  | 'pickup' | 'smear' | 'surface'
```

**Why this shape:**
- `family` as the top-level discriminant means the history store can dispatch WITHOUT pattern-matching on every family
- Watercolor gets real payloads (RLE float16) instead of empty stubs — the renderer provides the encoder/decoder
- Acrylic/oil drops `visibleTiles` from the delta — visible tile management is a *renderer concern*, not a *state concern*. The materials module should not carry visible pixels; those are derived at render time
- Acrylic/oil delta only carries *changed* tiles, not all tiles — stroke finalize already computes per-tile diffs

### 2.2 HistoryPaylod discriminant — family routing

```typescript
// packages/core/src/types/history.ts (extended)

export type HistoryPayloadKind =
  | 'paint_raster_tile_delta'
  | 'material_state_delta'        // ◄── replaces material_raster_state_delta
  | 'live_fx_state_delta'
  | 'structural_delta'

export type HistoryPayload =
  | { readonly kind: 'paint_raster_tile_delta'; readonly data: PaintRasterTileDelta }
  | { readonly kind: 'material_state_delta'; readonly data: MaterialStateDelta }  // ◄──
  | { readonly kind: 'live_fx_state_delta'; readonly data: unknown }
  | { readonly kind: 'structural_delta'; readonly data: StructuralDelta }
```

The old `material_raster_state_delta` kind is removed. The new `material_state_delta` carries a `MaterialStateDelta` which is already discriminated by `family`.

---

## 3. Module Registry Dispatch: the MaterialDeltaRouter

### 3.1 How the router works

The module registry already dispatches hooks like `serializeLayerState` and `deserializeLayerState`. We add a dedicated `applyMaterialDelta` method to the `OfficialEngineModule` interface.

```typescript
// packages/core/src/types/module.ts (extended)

export interface OfficialEngineModule {
  // ...existing hooks...

  /**
   * Apply a material state delta for undo/redo.
   * The engine calls this on the module whose `id` matches the delta's family.
   * Returns a ModuleResult; the history store swallows failures gracefully.
   */
  applyMaterialDelta?(delta: MaterialStateDelta, ctx: ModuleContext): ModuleResult
}
```

### 3.2 ModuleRegistry dispatch

```typescript
// packages/core/src/registry/module-registry.ts (extended)

import type { MaterialStateDelta } from '../types/material-state-delta.js'

export class ModuleRegistry {
  // ...existing code...

  /**
   * Dispatch a material state delta to the right module by family.
   * Watercolor → wet-simulation module (id: 'official.wet-simulation')
   * Acrylic/Oil/Smudge → materials module (id: 'official.materials')
   * Returns the module's result, or an error if no module handles this family.
   */
  dispatchMaterialDelta(
    delta: MaterialStateDelta,
    ctx: ModuleContext,
  ): ModuleResult {
    const targetId = delta.family === 'watercolor'
      ? 'official.wet-simulation'
      : 'official.materials'
    const mod = this.get(targetId)
    if (!mod || !mod.applyMaterialDelta) {
      return moduleDegraded(
        `no module handles material family '${delta.family}'`,
        { family: delta.family, targetId },
      )
    }
    const result = safeInvoke(mod.id, mod.applyMaterialDelta, [delta, ctx])
    return result ?? moduleOk()
  }

  /**
   * Route serialization for a layer: find the module whose
   * serializeLayerState returns non-undefined for this layer.
   * The existing dispatch already does this per-module — but it's
   * loose because each module checks layer.materialFamily internally.
   * We tighten it with a family → module mapping.
   */
  serializeLayerState(layer: Layer, ctx: ModuleContext): unknown {
    // Try wet-sim first (watercolor), then materials (everything else)
    const modules = this.listByKind('material')
    for (const mod of modules) {
      if (!mod.serializeLayerState) continue
      const result = safeInvoke(mod.id, mod.serializeLayerState, [layer, ctx])
      if (result !== null && result !== undefined) return result
    }
    return undefined
  }

  /**
   * Deserialize layer state: same ordering as serialization.
   */
  deserializeLayerState(layer: Layer, payload: unknown, ctx: ModuleContext): ModuleResult {
    // Try wet-sim first, then materials
    const modules = this.listByKind('material')
    for (const mod of modules) {
      if (!mod.deserializeLayerState) continue
      const result = safeInvoke(mod.id, mod.deserializeLayerState, [layer, payload, ctx])
      if (result && result.status !== 'degraded') return result
    }
    return moduleOk()
  }
}
```

**Why this works:**
- The wet-simulation module owns `family === 'watercolor'` exclusively
- The materials module owns `family === 'acrylic' | 'oil' | 'smudge'` exclusively
- No overlapping dispatch — the router is a simple if/else
- Adding a new family (e.g. `'gouache'`) means adding a new `id` mapping here, not changing the union

---

## 4. Renderer Participation: GPU Texture Save/Restore

### 4.1 The renderer owns the GPU texture state

For watercolor, the engine cannot read GPU textures directly. The renderer must expose:

```typescript
// packages/core/src/types/renderer.ts (extended)

export interface DrawingRenderer {
  // ...existing methods...

  /**
   * Capture wet-sim texture state for a layer over a dirty rect.
   * Returns RLE-encoded float16 data per half-res tile.
   * Called during stroke finalize to build the undo delta.
   */
  captureWetLayerState?(
    layerId: LayerId,
    rect: Rect,
  ): {
    readonly tiles: readonly {
      readonly tx: number
      readonly ty: number
      readonly wetMapRle: Uint8Array
      readonly pigmentARle: Uint8Array
      readonly velocityRle: Uint8Array
    }[]
    readonly currentWetnessMax: number
  } | null

  /**
   * Restore wet-sim texture state for a layer.
   * Called during undo/redo to roll back GPU textures.
   */
  restoreWetLayerState?(
    layerId: LayerId,
    tiles: readonly {
      readonly tx: number
      readonly ty: number
      readonly wetMapRle: Uint8Array
      readonly pigmentARle: Uint8Array
      readonly velocityRle: Uint8Array
    }[],
    resolvedParams: Record<string, unknown>,
  ): void

  /**
   * Bake a single wet-layer tile to its sRGB layer tile.
   * The engine calls this during document save to flush any remaining
   * wet state into the permanent layer, so saved documents never
   * carry GPU-only state.
   */
  bakeDryWetLayerTile?(
    layerId: LayerId,
    tileX: number,
    tileY: number,
    tileSize: number,
  ): Uint8Array | null
}
```

### 4.2 RLE float16 encoding scheme

GPU textures store `float16` values. Reading them raw produces ~68 MB/screen of data at 4K (for wetMap.rg + pigmentA.r + velocity.rg = 4 half-float channels). RLE encoding compresses this substantially because wet regions are typically sparse.

```typescript
// packages/renderer-webgl/src/wet-sim-rle.ts

/**
 * Encode a Float32Array (from GPU readPixels, already converted to float32)
 * as RLE float16. Each run:
 *   - header byte: 1 bit sign, 7 bit run-length (1-127)
 *   - data: 2 bytes per value (float16)
 *
 * For regions where all values are ~0 (dry paper), RLE collapses huge runs
 * to ~3 bytes per 127 pixels (~98% compression for empty tiles).
 */
export function rleEncodeFloat16(
  values: Float32Array,
  threshold: number = 0.005,
): Uint8Array {
  const chunks: Uint8Array[] = []
  let i = 0
  while (i < values.length) {
    const isZero = Math.abs(values[i]!) < threshold
    let runStart = i
    while (i < values.length && (Math.abs(values[i]!) < threshold) === isZero && (i - runStart) < 127) {
      i++
    }
    const runLength = i - runStart
    const header = isZero ? runLength : (runLength | 0x80)  // bit 7 = non-zero run
    chunks.push(new Uint8Array([header]))
    if (!isZero) {
      const f16 = new Uint16Array(runLength)
      for (let j = 0; j < runLength; j++) {
        f16[j] = float32ToFloat16(values[runStart + j]!)
      }
      chunks.push(new Uint8Array(new Uint16Array(f16).buffer))
    }
  }
  // Concat all chunks
  const total = chunks.reduce((a, c) => a + c.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) { out.set(c, offset); offset += c.length }
  return out
}

export function rleDecodeFloat16(rle: Uint8Array, count: number): Float32Array {
  const out = new Float32Array(count)
  let ri = 0, oi = 0
  while (ri < rle.length && oi < count) {
    const header = rle[ri]!
    const isZero = (header & 0x80) === 0
    const runLength = isZero ? header : (header & 0x7F)
    ri++
    if (isZero) {
      oi += runLength  // leave zeros
    } else {
      const f16 = new Uint16Array(rle.buffer, rle.byteOffset + ri, runLength)
      for (let j = 0; j < runLength; j++) {
        out[oi++] = float16ToFloat32(f16[j]!)
      }
      ri += runLength * 2
    }
  }
  return out
}
```

**Estimated compression for a 128×64 half-res tile (8192 pixels):**
- Dry (all zeros): 1 header byte → ~0.01% of original (64 KB raw → ~3 bytes)
- Partially wet (10% coverage): ~250 bytes
- Fully wet: ~16 KB (2 bytes per value + 1 header byte per 127 values)

The renderer's `captureWetLayerState` reads back the GPU textures, RLE-encodes per-channel per-tile, and returns the result. No float32→float16 conversion needed if the GPU already stores float16 — we can read `Uint16Array` directly.

### 4.3 Renderer implementation sketch (WebGL)

```typescript
// packages/renderer-webgl/src/renderer.ts (extended)

import { rleEncodeFloat16 } from './wet-sim-rle.js'

// In the WebGL renderer class:

captureWetLayerState(
  layerId: LayerId,
  rect: Rect,
): ReturnType<DrawingRenderer['captureWetLayerState']> | null {
  const surfaces = this.wetSurfaces.get(layerId)
  if (!surfaces) return null

  const halfTileSize = 64  // half-res relative to document 128px tiles
  const tiles: Array<{ tx: number; ty: number; wetMapRle: Uint8Array; pigmentARle: Uint8Array; velocityRle: Uint8Array }> = []

  const startTX = Math.floor(rect.x / halfTileSize)
  const startTY = Math.floor(rect.y / halfTileSize)
  const endTX = Math.ceil((rect.x + rect.width) / halfTileSize)
  const endTY = Math.ceil((rect.y + rect.height) / halfTileSize)

  const pixelCount = halfTileSize * halfTileSize
  const wetMapBuffer = new Float32Array(pixelCount * 2)  // RG
  const pigmentABuffer = new Float32Array(pixelCount)     // R
  const velocityBuffer = new Float32Array(pixelCount * 2) // RG

  for (let ty = startTY; ty < endTY; ty++) {
    for (let tx = startTX; tx < endTX; tx++) {
      this.gl.readPixels(
        tx * halfTileSize, ty * halfTileSize, halfTileSize, halfTileSize,
        this.gl.RG, this.gl.FLOAT, wetMapBuffer,
      )
      this.gl.readPixels(
        tx * halfTileSize, ty * halfTileSize, halfTileSize, halfTileSize,
        this.gl.RED, this.gl.FLOAT, pigmentABuffer,
      )
      this.gl.readPixels(
        tx * halfTileSize, ty * halfTileSize, halfTileSize, halfTileSize,
        this.gl.RG, this.gl.FLOAT, velocityBuffer,
      )
      tiles.push({
        tx, ty,
        wetMapRle: rleEncodeFloat16(wetMapBuffer),
        pigmentARle: rleEncodeFloat16(pigmentABuffer),
        velocityRle: rleEncodeFloat16(velocityBuffer),
      })
    }
  }

  return {
    tiles,
    currentWetnessMax: this.estimateLayerWetness(layerId),
  }
}

restoreWetLayerState(
  layerId: LayerId,
  tiles: [...],
  resolvedParams: Record<string, unknown>,
): void {
  // Re-upload RLE-decoded float16 data to the wet-sim textures
  // Clear existing wet surface, write each tile's data
  // Re-initialize the renderer's wet sim with the restored params
}
```

---

## 5. Stroke Finalize: Delta Production Per Route

### 5.1 Watercolor finalize

```typescript
// Current (stroke-ops.ts, line 833-873):
// Watercolor finalize produces empty tile deltas — the no-op stub.

// Proposed:
// Watercolor finalize captures GPU texture state via renderer.captureWetLayerState().

// In stroke-ops.ts finalizeStrokeOp, the wet branch:

if (isWet) {
  const wetModule = getWetSimModule(ctx)
  const layerState = wetModule?.getLayerState(layerId)
  const dirtyRect = calculateWetDirtyRect(managed)  // from the stroke's dirty tracker

  const beforeCapture = dirtyRect ? ctx.renderer.captureWetLayerState?.(layerId, dirtyRect) : null
  ctx.renderer.endWetLayer?.(layerId)

  // After endWetLayer, the GPU textures may have been baked/cleared.
  // For redo, we capture the POST state (baked, mostly dry).
  // But for watercolor, redo is tricky — the wet sim continues evolving.
  // The redo delta is the "current" state after the stroke.
  // For now, redo captures the same state (no change).
  const afterCapture = dirtyRect ? ctx.renderer.captureWetLayerState?.(layerId, dirtyRect) : null

  if (beforeCapture) {
    const delta: MaterialStateDelta = {
      family: 'watercolor',
      payload: {
        kind: 'watercolor',
        layerId,
        rect: dirtyRect,
        tiles: beforeCapture.tiles,
        wetnessMax: beforeCapture.currentWetnessMax,
        resolvedParams: layerState?.resolvedParams ?? {},
      },
    }
    undoPayload = { kind: 'material_state_delta', data: delta }
    redoPayload = { kind: 'material_state_delta', data: { ...delta } }  // placeholder
    approxBytes = estimateWetDeltaBytes(delta)
  } else {
    undoPayload = { kind: 'material_state_delta', data: {
      family: 'watercolor',
      payload: { kind: 'watercolor', layerId, rect: { x:0, y:0, width:0, height:0 }, tiles: [], wetnessMax: 0, resolvedParams: {} },
    }}
    redoPayload = undoPayload
    approxBytes = 0
  }

  wetStrokes.delete(managed)
  wetPaintSourceState.delete(managed)
  wetStampPathState.delete(managed)
}
```

**Key constraint:** GPU readback is expensive (~0.5ms per 128×64 tile). The dirty rect must be tight. The `DirtyTracker` already accumulates stroke bounds — we use that.

### 5.2 Acrylic/Oil finalize

Current code in `commitLiveMaterialStroke` already produces per-tile before/after snapshots. The change is minimal:

```typescript
// Current (live-material-stroke.ts:549-568):
// Produces { kind: 'material_raster_state_delta', data: { ...materialTiles, visibleTiles } }

// Proposed:
// Produces { kind: 'material_state_delta', data: { family: 'acrylic', payload: { ... } } }

const payload: AcrylicOilMaterialDelta = {
  kind: runtime.family,  // 'acrylic' | 'oil' | 'smudge'
  layerId: runtime.layerId,
  pigmentLoad: layerState.pigmentLoad,
  clockMs: layerState.clockMs,
  tiles: changedTiles,  // only tiles that actually changed
}

const undoPayload: HistoryPayload = {
  kind: 'material_state_delta',
  data: { family: runtime.family, payload: undoPayloadData },
}
const redoPayload: HistoryPayload = {
  kind: 'material_state_delta',
  data: { family: runtime.family, payload: redoPayloadData },
}
```

**Visible tiles are dropped** from the material delta. The renderer already has `writeLayerTile` / `readLayerTile`. During undo, the materials module restores the CPU tile state and the engine calls `renderer.writeLayerTile` with re-rendered visible pixels. The materials module should NOT own visible pixel data.

---

## 6. Undo/Redo: Delta Application

### 6.1 The engine's undo/redo handler

```typescript
// packages/core/src/history/apply-delta.ts

import type { HistoryEntry, HistoryPayload } from '../types/history.js'
import type { MaterialStateDelta } from '../types/material-state-delta.js'
import type { ModuleRegistry } from '../registry/module-registry.js'
import type { DrawingRenderer } from '../types/renderer.js'
import type { SnapshotStore } from '../document/snapshot-store.js'
import { applyPaintRasterTileDelta } from './payloads/paint-raster-tile-delta.js'
import { applyStructuralDelta } from './payloads/structural-delta.js'

export type ApplyDeltaContext = {
  readonly store: SnapshotStore
  readonly renderer: DrawingRenderer
  readonly modules: ModuleRegistry
}

export function applyHistoryEntry(
  entry: HistoryEntry,
  direction: 'undo' | 'redo',
  ctx: ApplyDeltaContext,
): boolean {
  const payload = direction === 'undo' ? entry.undoPayload : entry.redoPayload

  switch (payload.kind) {
    case 'paint_raster_tile_delta':
      return applyPaintRasterTileDelta(payload.data, ctx)
    case 'material_state_delta':
      return applyMaterialStateDelta(payload.data, direction, ctx)
    case 'structural_delta':
      return applyStructuralDelta(ctx.store, payload).ok
    case 'live_fx_state_delta':
      // FX modules handle their own delta
      const fxResult = ctx.modules.dispatch('applyHistoryPayload', entry, {} as any)
      return fxResult.every(r => r.result.status === 'success')
    default:
      // Unknown payload kind — skip gracefully
      return false
  }
}

function applyMaterialStateDelta(
  delta: MaterialStateDelta,
  direction: 'undo' | 'redo',
  ctx: ApplyDeltaContext,
): boolean {
  const moduleResult = ctx.modules.dispatchMaterialDelta(delta, {} as any)
  if (moduleResult.status !== 'success') return false

  // After module restores CPU/GPU state, re-render visible pixels
  const layerId = delta.payload.layerId
  if (delta.family === 'watercolor') {
    // GPU textures are restored; the renderer composites on next frame
    ctx.renderer.requestRender?.()
  } else {
    // CPU tiles are restored; re-render visible tiles for the affected tiles
    const tileSize = 128  // MATERIAL_TILE_SIZE
    for (const tile of delta.payload.tiles) {
      const visible = renderMaterialTileVisibleForFamily(
        delta.family,
        tile,  // needs material state, not the delta — but the module restored it
        // ... the module just restored the state into MaterialLayerState
        // We need to re-render visible pixels from the restored state
      )
      if (visible) {
        ctx.renderer.writeLayerTile(layerId, tile.tileX, tile.tileY, tileSize, visible)
      }
    }
  }
  return true
}
```

**Note:** After CPU material state is restored, the engine MUST re-render visible tiles and push them to the renderer. The materials module cannot do this itself — it doesn't have a renderer reference. The engine calls `renderMaterialTileVisible` for each changed tile after `applyMaterialDelta` returns.

### 6.2 Materials module: applyMaterialDelta

```typescript
// packages/core/src/modules/materials-module.ts (extended)

applyMaterialDelta(delta: MaterialStateDelta, _ctx: ModuleContext): ModuleResult {
  if (delta.family === 'watercolor') {
    return moduleDegraded('materials module does not handle watercolor')
  }
  const payload = delta.payload as AcrylicOilMaterialDelta
  const state = this.layerStates.get(payload.layerId)
  if (!state) return moduleDegraded(`no state for layer ${payload.layerId}`)

  // Restore CPU tile state
  for (const snapshot of payload.tiles) {
    state.setTileFromSnapshot(snapshot)
  }
  state.pigmentLoad = payload.pigmentLoad
  state.clockMs = payload.clockMs
  return moduleOk()
}
```

### 6.3 Wet-simulation module: applyMaterialDelta

```typescript
// packages/core/src/modules/wet-simulation-module.ts (extended)

applyMaterialDelta(delta: MaterialStateDelta, _ctx: ModuleContext): ModuleResult {
  if (delta.family !== 'watercolor') {
    return moduleDegraded('wet-sim module only handles watercolor')
  }
  const payload = delta.payload as WatercolorMaterialDelta
  const state = this.layerStates.get(payload.layerId as LayerId)
  if (!state) return moduleDegraded(`no wet state for layer ${payload.layerId}`)

  // Restore CPU-side metadata
  state.wetnessMax = payload.wetnessMax
  state.resolvedParams = payload.resolvedParams as ResolvedWatercolorParams

  // GPU texture restoration is done by the renderer, triggered by the engine
  // after this hook returns. The module just records what needs restoring.
  this.pendingRestore.set(payload.layerId as LayerId, payload.tiles)

  return moduleOk()
}
```

The engine calls `renderer.restoreWetLayerState(layerId, tiles, params)` after `applyMaterialDelta` returns, reading `pendingRestore` from the module.

---

## 7. Document Save/Load: Unified Serialization

### 7.1 Serialization flow

The document serializer already calls `module.serializeLayerState` for each module. The problem is that both modules independently check `layer.materialFamily` and one of them returns data while the other returns undefined. This works but is fragile.

**Proposed contract:**

```typescript
// packages/core/src/document/document-serializer.ts

function serializeLayerMaterialState(
  layer: Layer,
  modules: ModuleRegistry,
  ctx: ModuleContext,
): { family: MaterialFamily; state: unknown } | undefined {
  if (layer.kind !== 'material_raster') return undefined

  const family = layer.materialFamily

  // Route by family to the owning module
  if (family === 'watercolor') {
    const wetSim = modules.get('official.wet-simulation')
    const state = wetSim?.serializeLayerState?.(layer, ctx)
    if (state !== undefined) return { family, state }
  } else if (family === 'acrylic' || family === 'oil' || family === 'smudge') {
    const materials = modules.get('official.materials')
    const state = materials?.serializeLayerState?.(layer, ctx)
    if (state !== undefined) return { family, state }
  }
  return undefined
}
```

### 7.2 Watercolor serialization

Currently `serializeLayerState` in the wet-sim module returns `{ resolvedParams, wetnessMax }`. This is fine for CPU metadata, but it does NOT include the GPU texture state.

**For document save, the GPU textures must be baked first** (flushed to the sRGB layer tiles). The document serializer should:

1. For each watercolor layer, call `renderer.bakeDryWetLayer(layerId)` to flush GPU wet state
2. Then serialize only the CPU metadata (resolvedParams, wetnessMax)
3. On load, the materials module deserializes the CPU metadata; the renderer re-allocates fresh wet textures

This is the correct trade-off: saved documents are clean (no active wet sim), and reopening starts with dry paper.

```typescript
// packages/core/src/document/document-serializer.ts

function preSerializeWatercolorState(
  store: SnapshotStore,
  renderer: DrawingRenderer,
): void {
  for (const layer of store.getSnapshot().layers) {
    if (layer.kind === 'material_raster' && layer.materialFamily === 'watercolor') {
      renderer.bakeDryWetLayer?.(layer.id)
      // Also notify the wet-sim module so it stops ticking
      const wetSim = modules.get('official.wet-simulation')
      wetSim?.notifyLayerBaked?.(layer.id)
    }
  }
}
```

### 7.3 Acrylic/Oil serialization

`MaterialLayerState.serialize()` already returns the full state (tiles, params, pigmentLoad, clockMs). This is fine but expensive for large documents with many tiles. **Optimization (future):** Only serialize non-empty tiles.

```typescript
// Improved serialize (material-tile-state.ts)

serialize(): unknown {
  return {
    family: this.family,
    params: { ...this.params },
    pigmentLoad: this.pigmentLoad,
    clockMs: this.clockMs,
    tiles: this.tileCoords()
      .map(c => this.snapshotTile(c.tileX, c.tileY))
      .filter(t => !t.empty),  // skip empty tiles
  }
}
```

### 7.4 Document load flow

```typescript
// In engine.create or document open:

function loadMaterialState(
  document: DocumentSnapshot,
  modules: ModuleRegistry,
  renderer: DrawingRenderer,
): void {
  for (const layer of document.layers) {
    if (layer.kind !== 'material_raster') continue

    // Route deserialization by family
    if (layer.materialFamily === 'watercolor') {
      const wetSim = modules.get('official.wet-simulation')
      if (wetSim?.deserializeLayerState) {
        // The serialized watercolor state is stored in the document
        // alongside the layer. The wet-sim module restores resolvedParams.
        wetSim.deserializeLayerState(layer, /* state from doc */, ctx)
      }
      // Renderer allocates fresh wet textures (no GPU state to restore)
      renderer.beginWetLayer?.(layer.id, /* default params */)
    } else {
      const materials = modules.get('official.materials')
      materials?.deserializeLayerState?.(layer, /* state from doc */, ctx)

      // Re-render all tiles to visible pixels and push to renderer
      const state = materials?.getLayerState(layer.id)
      if (state) {
        for (const coord of state.tileCoords()) {
          const tile = state.getTile(coord.tileX, coord.tileY)
          if (tile) {
            const visible = renderMaterialTileVisible(tile, state, document.size, state.family)
            renderer.writeLayerTile(layer.id, coord.tileX, coord.tileY, 128, visible)
          }
        }
      }
    }
  }
}
```

---

## 8. Migration Strategy

### Phase 1: Add the types (no behavioral change)

1. Create `packages/core/src/types/material-state-delta.ts` with `MaterialStateDelta` and subtypes
2. Add `material_state_delta` to `HistoryPayloadKind` (keep `material_raster_state_delta` for backward compat)
3. Add `applyMaterialDelta` to `OfficialEngineModule` interface
4. Add `dispatchMaterialDelta` to `ModuleRegistry`

### Phase 2: Watercolor GPU snapshots (opt-in)

1. Implement `rleEncodeFloat16` / `rleDecodeFloat16` in the WebGL renderer
2. Implement `captureWetLayerState` and `restoreWetLayerState` on the renderer
3. In `stroke-ops.ts`, replace the wet finalize no-op stub with real delta production (behind a feature flag)
4. Add `bakeDryWetLayer` to the renderer interface (document save)

### Phase 3: Acrylic/Oil refactor

1. Remove `visibleTiles` from `MaterialRasterTilePayload` — the delta only carries material state
2. Change `commitLiveMaterialStroke` to produce `material_state_delta` instead of `material_raster_state_delta`
3. Remove the old `material_raster_state_delta` from `HistoryPayloadKind`
4. In `applyHistoryEntry`, add `material_state_delta` routing

### Phase 4: Document save/load integration

1. Add `preSerializeWatercolorState` (bake before save)
2. Add `loadMaterialState` (restore after open)
3. Ensure the document format carries `family` discriminator alongside serialized state

### Phase 5 (future): Sparse diffs for acrylic/oil

Instead of full tile snapshots for every changed tile, produce sparse per-pixel diffs using RLE or delta encoding. This would shrink undo payloads from ~852 KB per tile to ~10-50 KB for typical stroke edits.

---

## 9. Opinionated Design Decisions

### Decision 1: Family is the root discriminator, not kind

**Chosen:** `MaterialStateDelta` has `family` at the top level. The history payload kind is `material_state_delta` for ALL families.

**Rejected:** A separate history payload kind per family (`watercolor_state_delta`, `acrylic_state_delta`). This would make `HistoryPayloadKind` an ever-growing union that every switch statement must exhaust.

**Rationale:** The `family` field already exists on `MaterialRasterLayer` — it's the canonical identifier. Using it as the discriminator means the routing logic is a simple `family === 'watercolor' ? wet-sim : materials` lookup. Adding a new family doesn't require changing types in 5 files.

### Decision 2: Visible tiles are NOT stored in material deltas

**Chosen:** `AcrylicOilMaterialDelta` carries only material channels (color, mass, wetness, etc.), not rendered visible pixels.

**Rejected:** The current code bundles visible pixels in `MaterialRasterTilePayload.visibleTiles`.

**Rationale:** Visible pixels are a renderer concern. They're computed from material state + lighting + surface + time. Storing them in the history entangles two concerns. After restoring CPU material state, the engine re-renders visible pixels from the restored state — this is a single function call. The benefit: undo/redo always renders visible pixels from current material state, so lighting changes or renderer improvements retroactively apply to old strokes. The cost: a render call per undo, which is negligible (<1ms per tile).

### Decision 3: GPU state snapshots use RLE float16

**Chosen:** The WebGL renderer reads back float16 textures, RLE-encodes them as Uint8Array blobs.

**Rejected:** Reading back as full float32 arrays (~64 KB per half-res tile), or storing nothing (no watercolor undo).

**Rationale:** RLE float16 is the sweet spot: compact enough for undo stacks (typical wet region = 10-30% of a tile → 2-6 KB per tile), yet lossless and fast to decode (pure arithmetic, no allocation). Full float32 snapshots would be 64 KB/tile × 4 channels = 256 KB/tile, which blows the 64 MB history budget in ~250 tiles (roughly 3 4K layers). No watercolor undo is unacceptable.

### Decision 4: Document save does NOT serialize GPU state

**Chosen:** Before saving, bake all watercolor layers (flush GPU textures to sRGB layer tiles). Serialize only CPU metadata. On load, allocate fresh GPU textures.

**Rejected:** Serializing GPU state as RLE blobs in the document format.

**Rationale:** Saved documents should be stable and renderer-independent. GPU textures represent transient simulation state — they evolve over time (evaporation, diffusion). Freezing that into the document format would mean reopened documents always resume with the exact wetness distribution from save-time, which is surprising and hard to version across renderer versions. Baking before save produces a clean, deterministic document. Reopening starts dry — the user paints as if on fresh paper, which matches natural expectation.

### Decision 5: The engine orchestrates undo, not modules

**Chosen:** The engine's `applyHistoryEntry` function calls `modules.dispatchMaterialDelta`, then calls `renderer.writeLayerTile` or `renderer.restoreWetLayerState` as needed.

**Rejected:** Modules calling into the renderer directly.

**Rationale:** The module registry deliberately isolates modules from the renderer. A module should not hold a renderer reference. The engine is the coordinator — it knows which modules own which families and which renderer methods to call after state restoration. This keeps modules testable (pass a null renderer) and prevents circular dependencies.

---

## 10. Code Migration Checklist

| File | Change |
|------|--------|
| `packages/core/src/types/material-state-delta.ts` | **NEW** — `MaterialStateDelta`, `WatercolorMaterialDelta`, `AcrylicOilMaterialDelta` |
| `packages/core/src/types/history.ts` | Add `material_state_delta` kind, remove `material_raster_state_delta` after migration |
| `packages/core/src/types/module.ts` | Add `applyMaterialDelta?` to `OfficialEngineModule` |
| `packages/core/src/types/renderer.ts` | Add `captureWetLayerState?`, `restoreWetLayerState?`, `bakeDryWetLayerTile?` |
| `packages/core/src/registry/module-registry.ts` | Add `dispatchMaterialDelta()`, tighten `serializeLayerState` routing |
| `packages/core/src/modules/materials-module.ts` | Add `applyMaterialDelta()`, change finalize to produce `material_state_delta` |
| `packages/core/src/modules/wet-simulation-module.ts` | Add `applyMaterialDelta()` |
| `packages/core/src/materials/live-material-stroke.ts` | Remove `visibleTiles` from delta, use `material_state_delta` shape |
| `packages/core/src/materials/material-tile-state.ts` | Filter empty tiles in `serialize()` |
| `packages/core/src/history/apply-delta.ts` | **NEW** — `applyHistoryEntry`, `applyMaterialStateDelta` |
| `packages/core/src/history/store.ts` | No change (already payload-agnostic) |
| `packages/core/src/engine/operations/stroke-ops.ts` | Watercolor finalize: use `captureWetLayerState`, produce real delta |
| `packages/core/src/document/document-serializer.ts` | Add `preSerializeWatercolorState`, `loadMaterialState` |
| `packages/renderer-webgl/src/renderer.ts` | Implement `captureWetLayerState`, `restoreWetLayerState`, `bakeDryWetLayerTile` |
| `packages/renderer-webgl/src/wet-sim-rle.ts` | **NEW** — `rleEncodeFloat16`, `rleDecodeFloat16` |

---

## 11. Testing Strategy

### Unit tests
- `RleFloat16` encode/decode roundtrip: random float32 arrays, verify max error < 0.001
- `MaterialStateDelta` discriminant: verify `family` routes to correct module
- `applyMaterialDelta` for acrylic: restore tiles, verify `MaterialLayerState` matches
- `applyHistoryEntry` with each payload kind: validate error handling

### Integration tests
- Watercolor stroke → undo → verify GPU textures restored (rendered pixel match)
- Acrylic stroke → undo → verify CPU tiles restored (readPixel matches pre-stroke)
- Document save → load → verify all material families preserve state
- Undo budget: verify RLE watercolor deltas stay under 16 KB per typical stroke

### Visual regression tests
- Watercolor stroke + undo + re-render: pixel-exact match to pre-stroke capture
- Acrylic stroke + undo: layer state equals pre-stroke snapshot
- Mixed-family document: undo watercolor on one layer doesn't affect acrylic tiles on another
