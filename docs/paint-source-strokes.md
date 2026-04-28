# PaintSource strokes

PaintSource strokes are the engine's stroke counterpart to PaintSource
fills. They share one model:

```
area mask × PaintSource → pixels
```

Fills already use this model: a region of selected pixels (the *area
mask*) is filled with samples from a PaintSource (solid, gradient,
pattern, image). Strokes that ship with `paint` set follow the same
rule, with the area mask supplied by the brush rather than a fill
algorithm:

```
BrushCoverageMask × PaintSource × Composite
```

* **BrushCoverageMask** — *where* and *how strongly* the brush touched
  the canvas. Coverage carries no color.
* **PaintSource** — *what* color, gradient, pattern, or image appears
  through that coverage.
* **Composite** — how the masked source is previewed and committed.

The same colored tile data is shown in preview and committed at
finalize, so what the user sees mid-stroke is byte-for-byte what
lands in the layer at pen-up.

## When does this path activate?

Set `StrokeInvocation.paint`. Strokes with no `paint` continue to use
the existing optimized stamp renderer path:

```ts
// Existing solid-color stroke — unchanged.
engine.beginStroke({
  brushId, color: { r: 1, g: 0, b: 0, a: 1 }, toolMode: 'draw', layerId,
}, beginEvent)

// PaintSource stroke — new path.
engine.beginStroke({
  brushId,
  // `color` MUST be the conventional default (transparent) when `paint` is set.
  color: { r: 0, g: 0, b: 0, a: 0 },
  toolMode: 'draw',
  layerId,
  paint: { kind: 'image-pattern', imageId: '...' },
  paintSamplingSpace: 'document',
}, beginEvent)
```

## Solid color is just the simplest PaintSource

Conceptually a normal solid-color stroke is the special case
`paint: { kind: 'solid', color }`. The engine accepts that explicitly:

```ts
paint: { kind: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }
```

But the existing stamp renderer remains the default path for plain
`color` strokes — it has tier-aware brush textures, custom shape
masks, watercolor wet-sim, and shader-only effects the new
masked-source path does not support.

## Sampling spaces

`paintSamplingSpace` decides where each pixel reads from. Default is
`'document'`.

* `'document'` — sample the resolved PaintSource at the document-space
  pixel position. Two strokes that overlap on the canvas see the same
  underlying field. Same mental model as a fill that the brush
  coverage mask reveals.
* `'stroke'`   — sample at stroke-local U,V. U is the cumulative
  path distance up to the nearest-stamp's tangent projection; V is
  the perpendicular projection. Tangents are segment-approximate in
  v1. Pattern phase is reset at the start of every stroke.
* `'stamp'`    — sample at stamp-local x,y. Pattern repeats centered
  on every dab.

Invalid values are rejected with `invalid_argument`.

## Sparse tile storage

Coverage and colored preview are sparse. Allocation tracks the brush
footprint, not the document size — a tiny stamp on a 4096×4096
document allocates one 128×128 tile, never a full-document buffer.

* `addStamps()` rasterizes new stamps and reports touched tiles.
* `drainDirty()` returns the list of tiles changed since the last
  drain so the engine can recolor + push only those tiles to the
  renderer's preview API.
* `clear()` drops every tile when the stroke is cancelled.

## Tile-local finalize

`finalizeStroke` commits using the same colored tiles the user
previewed:

1. For each touched tile, read BEFORE pixels from the layer.
2. Source-over the colored preview pixels onto BEFORE.
3. Write AFTER tiles back to the layer.
4. Compare AFTER vs BEFORE byte-for-byte; record one history entry
   only if any tile changed.

No full-document layer read. No second compute pass that could
diverge from preview.

## Preview and final share the colored tiles

The renderer's optional `previewPaintSourceStrokeTiles(strokeId,
tiles)` receives RGBA8 tiles tile-grid-aligned to the engine's
history tile size (128×128). The renderer overlays them above the
document. They are cleared by `discardActiveStroke` (called at
finalize and cancel).

The engine sends the *same* colored bytes to:
* the renderer for preview (live overlay), and
* `writeLayerTile` for finalize (committed result).

There is no "approximate per-stamp color preview" for PaintSource
strokes. There is no separate shader. There is no second compute path.

## Supported brush settings

* position, size, opacity, rotation, aspect ratio
* hardness (falloff curve)
* per-stamp dynamics that bake into stamp.size / stamp.opacity /
  position via the existing stamp generator
* spacing
* smoothing
* stroke opacity (via `brush.composite.strokeOpacity`)
* pressure-driven size/opacity (via existing dynamics curves)
* jitter / scatter (already baked into stamp positions)
* raster constraints (`mask-inline`, `mask-ref`, `region-ref`,
  `inside`/`outside` mode)

## Unsupported brush settings (explicit rejection)

The CPU coverage rasterizer in v1 cannot honor every brush feature
the existing stamp renderer supports. The engine rejects PaintSource
strokes that combine `paint` with any of these — silently
approximating them as a soft circle would defeat the whole point of
"preview = final":

* `material.family !== 'none'` — watercolor / wet brushes (`unsupported_feature`)
* `shape.kind === 'custom'` — custom shape masks (`unsupported_feature`)
* `texture.kind !== 'none'` — brush texture (`unsupported_feature`)
* `composite.stampBlendMode` other than `'normal'` (`unsupported_feature`)

These constraints apply *only* to PaintSource strokes. Solid-color
strokes (no `paint`) continue to use the renderer-side stamp path
with full feature support.

## Image-pattern lifecycle

PaintSource strokes that reference an `image-pattern` source resolve
the asset against the engine's `PaintImageRegistry` once at
`beginStroke`. The resolved record holds a zero-copy reference to the
registry asset, so a host releasing the image while the stroke is
live never affects the in-flight stroke. A new stroke begun *after*
release returns `missing_target`.

`registerPaintImage` defensive-copies its input on the way in *and*
its output on the way out. Hosts can mutate either buffer freely
without affecting the registry.

## Validation rules

| Combination                              | Result                |
| ---------------------------------------- | --------------------- |
| `color` + `paint`                        | `invalid_argument`    |
| `paint` + `toolMode: 'erase'`            | `invalid_argument`    |
| `paint` + watercolor / wet brush         | `unsupported_feature` |
| `paint` + custom shape brush             | `unsupported_feature` |
| `paint` + textured brush                 | `unsupported_feature` |
| `paint` + non-`normal` stampBlendMode    | `unsupported_feature` |
| invalid `paintSamplingSpace`             | `invalid_argument`    |
| `paintSamplingSpace` without `paint`     | `invalid_argument`    |
| `image-pattern` with unknown imageId     | `missing_target`      |
| `image-pattern` after `releasePaintImage`| `missing_target` (begin only) |

Existing solid-color callers (no `paint` field) keep working unchanged.

## Limitations

Acceptable in v1:
* No wet/watercolor PaintSource strokes.
* No new blend modes.
* No pressure / speed / tilt-driven PaintSource transform animation
  (the resolved paint locks at `beginStroke`).
* `'stroke'` sampling tangent is segment-approximate.
* No full GPU PaintSource shader acceleration; coverage and coloring
  run on the CPU.
* Image-pattern sampling is nearest-neighbor.

Never acceptable, by design:
* Preview that differs from final.
* Texture/pattern/image strokes that pop on pen-up.
* Silently approximating unsupported brush settings.
* Full-document PaintSource stroke buffers.
* Full-document layer reads on finalize.

## Reference

* Public types: `StrokeInvocation.paint`,
  `StrokeInvocation.paintSamplingSpace`, and `PaintSourceStrokeSamplingSpace`
  in `packages/core/src/types/stroke.ts`.
* Coverage rasterizer: `packages/core/src/engine/operations/stroke-coverage.ts`.
* PaintSource sampling through coverage and tile-local finalize:
  `packages/core/src/engine/operations/paint-source-stroke.ts`.
* Renderer preview API: `DrawingRenderer.previewPaintSourceStrokeTiles`
  in `packages/core/src/types/renderer.ts`.
* See also: `docs/fill-operations.md` for PaintSource fills, which
  share the same `area mask × PaintSource → pixels` model.
