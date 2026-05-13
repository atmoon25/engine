# Material State Model

This document defines the proposed production material state model for oil,
acrylic, and future material families. It is a planning document only. No
production material behavior is implemented by this document.

## Current Facts

The current document model already recognizes material layers:

- `LayerKind` includes `material_raster` in
  `packages/core/src/types/layer.ts:3`.
- `MaterialFamily` includes `watercolor`, `acrylic`, `oil`, and `smudge` in
  `packages/core/src/types/layer.ts:22`.
- `MaterialRasterLayer` stores `materialFamily` and optional `materialParams` in
  `packages/core/src/types/layer.ts:24`.
- `createLayer` defaults material raster layers to watercolor in
  `packages/core/src/document/layer-factory.ts:39`.
- Rich document nodes include `materialStateRef` in
  `packages/core/src/document/rich-package.ts:51`.

The current engine does not yet have a production oil/acrylic material state:

- Watercolor state is mostly renderer-owned GPU wet simulation state plus module
  metadata.
- `packages/core/src/modules/materials-module.ts` is a placeholder and should
  not be treated as the oil/acrylic engine.
- `material_raster_state_delta` is present in the history type union but is not
  applied by undo/redo today.

## Design Goals

The material state model must:

- Keep PaintSource as the canonical incoming visible content model.
- Keep brush texture/custom tip as coverage/contact/deposit modulation only.
- Store durable state on `material_raster` layers.
- Support preview/final parity.
- Support undo/redo and rich document save/load.
- Support small, scenario-driven implementation phases.
- Avoid committing to a GPU-only design before correctness is proven.
- Allow watercolor alignment later without forcing watercolor internals to
  change now.

## Layer State Shape

Recommended conceptual shape:

```ts
type MaterialLayerState = {
  readonly layerId: LayerId
  readonly family: MaterialFamily
  readonly version: number
  readonly params: MaterialLayerParams
  readonly clock: MaterialClock
  readonly tiles: MaterialTileStore
}
```

The visible layer RGBA texture remains the renderer's composited display output.
The material state stores the durable channels needed to reproduce, continue,
debug, and undo material behavior.

## Tile Model

Use sparse tiles for MVP. The existing history tile size is 128 in
`packages/core/src/history/payloads/paint-raster-tile-delta.ts:8`, and the
material tile model should start there unless measurements show a clear reason
to diverge.

```text
MaterialLayerState
  -> sparse MaterialTileStore
       key: tileX,tileY
       value: channel arrays allocated only when touched
```

Recommended tile semantics:

- Tiles use document/layer pixel coordinates.
- Tiles are allocated lazily when a material stroke touches them.
- Each channel tracks dirty state separately.
- Untouched tiles imply all-default material values.
- Before/after snapshots are captured per touched tile/channel for history.

## Channel Definitions

### Visible RGBA

Purpose:

- Display/export result of material state.
- Existing renderer layer texture and `paint_raster_tile_delta` history path.

Persisted:

- Yes, as visible raster layer data.

Storage:

- Existing renderer layer RGBA texture and existing tile delta path.

Notes:

- Visible RGBA is not enough for future material interaction. It is display
  output, not the full material state.

### Material color

Purpose:

- Stores deposited paint color/content after PaintSource sampling.
- Allows future pickup/smear and wet/dry interactions to move real deposited
  material, not re-sample PaintSource.

Persisted:

- MVP: yes, if pickup/smear or future editing needs old color.
- For the absolute first acrylic blank-deposit phase, color can be equivalent to
  visible RGBA, but the state model should reserve the channel immediately.

Suggested storage:

- MVP CPU: RGBA8 or premultiplied RGBA8 per tile.
- Long-term GPU: RGBA8 or RGBA16F depending on blending/mixing requirements.

Debug:

- Material color/mass view.

### Coverage or mass

Purpose:

- Separates amount of material deposited from visible color.
- Supports body, pickup, smearing, and dry/tacky state.

Persisted:

- Required for MVP once material state exists.

Suggested storage:

- MVP CPU: R8 or R16F.
- Long-term GPU: R8/R16F depending on precision needs.

Notes:

- Brush texture/custom tip modulates this channel through contact/deposit mass.
- PaintSource does not own this channel.

### Height

Purpose:

- Impasto/body thickness.
- Basis for normals, lighting, ridges, and palette-knife-like buildup.

Persisted:

- Required for the body/height phase.
- Can be absent/default zero in blank-deposit-only phase if the phase explicitly
  stops before height.

Suggested storage:

- MVP CPU: R16F-equivalent quantized array or Uint16 normalized height.
- Long-term GPU: R16F height texture.

Debug:

- Height grayscale.
- Derived normal.
- Lit composite.

Notes:

- Normals should be derived from height by default, not persisted, to avoid
  stale normal data and duplicate memory.

### Wetness

Purpose:

- How much liquid/workable medium is present now.
- Inputs to flow, blending, pickup, drying, tack, and smear.

Persisted:

- Required if behavior continues after stroke finalization.
- For MVP blank deposit, can be stored but may not yet tick/decay.

Suggested storage:

- MVP CPU: R8 for simple phases, R16F if test evidence shows banding or unstable
  lifecycle thresholds.
- Long-term GPU: packed material state texture.

### Workability

Purpose:

- Whether existing material can still be picked up, blended, or smeared.
- Oil and acrylic differ strongly here.

Persisted:

- Required before pickup/smear or lifecycle phases.

Suggested storage:

- MVP CPU: R8 or R16F.
- Long-term GPU: packed with wetness/tackiness/dryness.

Notes:

- Oil workability decays slowly.
- Acrylic workability decays quickly and should transition into tack/dry states.

### Tackiness

Purpose:

- Intermediate sticky state, especially important for acrylic lifecycle.
- Affects drag, broken edges, pickup resistance, and overpaint behavior.

Persisted:

- Required for acrylic lifecycle phase.
- Postpone for blank deposit and early height phases.

Suggested storage:

- Derived from wetness/workability/time for MVP lifecycle if stable enough.
- Persist explicitly if derived values are not deterministic across save/load or
  undo/redo.

### Dryness

Purpose:

- Indicates paint that should resist reactivation, pickup, or smear.
- Important for acrylic, useful for oil long-term.

Persisted:

- Required when dry state changes behavior after save/load.

Suggested storage:

- Can be derived from workability/tackiness/material clock early.
- Persist as R8 when dry edges or future edits require exact state.

### Pickup and smear scratch

Purpose:

- Temporary stroke-local state for material lifted from existing layer and
  redeposited along a stroke.

Persisted:

- No, as stroke scratch.
- The resulting changes to color/mass/height/workability are persisted.

Suggested storage:

- MVP CPU: stroke-local sparse tiles or per-stamp reservoirs.
- Long-term GPU: scratch textures.

Notes:

- Scratch state must be included in preview/final calculation, but not saved as
  durable layer state.

### Old/new paint distinction

Purpose:

- Distinguish existing paint from newly deposited paint during one stroke.
- Useful for pickup, blend, edge behavior, and avoiding self-repickup artifacts.

Persisted:

- Usually no. This should be stroke-local unless a family needs durable age
  cohorts.

Suggested storage:

- Stroke-local mask, generation id, or "new material this stroke" tile flag.

Postpone:

- Not required for blank deposit. Consider for oil pickup/smear.

### Surface state codes

Purpose:

- Compact discrete state for blank, wet, workable, tacky, dry, crusted, or other
  family-specific states.

Persisted:

- Required once state transitions affect future strokes.

Suggested storage:

- MVP CPU: Uint8.
- Long-term GPU: R8 texture or packed channel.

Recommended codes:

```text
0 blank/default
1 fresh-wet
2 workable
3 tacky
4 dry
5 sealed/crusted/reserved
```

The exact code list should be versioned and documented before serialization is
locked.

### Deterministic material time

Purpose:

- Drying, tack, and workability lifecycle must be deterministic in tests and
  undo/redo.

Persisted:

- Layer-level material clock should be persisted.
- Per-tile last-touched tick should be persisted only when needed for exact
  lifecycle behavior.

Suggested model:

```ts
type MaterialClock = {
  readonly tick: number
  readonly deterministic: boolean
}
```

Notes:

- The engine already supports deterministic module ticks via
  `options.deterministicTick` in `packages/core/src/engine/create.ts:159`.
- Oil/acrylic should use deterministic simulation time in QA and tests.

## MVP Required Channels

For the first real production oil/acrylic behavior, use the smallest state that
does not paint the architecture into a corner:

| Channel | Required for MVP? | Reason |
| --- | --- | --- |
| Visible RGBA | Yes | Existing display/export/history path. |
| Material color | Yes | Needed for future pickup/smear and to avoid re-sampling PaintSource as state. |
| Coverage/mass | Yes | Required to separate contact/deposit from color. |
| Height | Phase E | Can start at zero for blank deposit, but add before body/lighting. |
| Wetness/workability | Yes as a packed/simple channel | Needed to distinguish oil/acrylic material state even before full lifecycle. |
| Surface state | Yes as Uint8/default | Enables future tack/dry transitions and debug. |
| Tackiness/dryness | Postpone or derive | Required for acrylic lifecycle, not blank deposit. |
| Pickup/smear scratch | Postpone | Required for oil surface interaction, not initial deposit. |
| Normal | Derived only | Avoid duplicate persisted state. |
| Last touched time | Postpone unless lifecycle needs exact replay | Add when drying/tack behavior starts. |

## Debug-Only vs Persisted

Persisted:

- Material color.
- Coverage/mass.
- Height once height affects behavior.
- Wetness/workability once lifecycle or pickup depends on it.
- Surface state once future strokes branch on it.
- Material clock/timestamps when lifecycle needs exact save/load.

Debug-only or derived:

- Normal map.
- Lit composite.
- Contact mask.
- Constraint overlay.
- Deposit preview heatmap.
- Pickup/smear influence view.
- Per-stroke new-paint mask.

The rule: persist only channels required to continue material behavior after
undo/redo or save/load. Derive visual diagnostics on demand.

## CPU vs GPU Placement

### CPU-first MVP

Recommended first production implementation:

```text
Core CPU sparse material tiles
  -> update on append
  -> derive preview RGBA/debug tiles
  -> upload preview tiles to renderer
  -> commit sparse tiles on finalize
  -> build material tile deltas from before/after snapshots
```

Advantages:

- Deterministic and testable.
- Straightforward undo/redo.
- No readback-heavy GPU history problem.
- Reuses PaintSource CPU cache lessons.
- Smaller blast radius for acrylic/oil blank deposit.

Costs:

- CPU work per touched tile.
- Need careful tile sparsity and dirty bounds.
- Early lighting may be approximate until GPU height rendering arrives.

### GPU-first long-term

Long-term direction:

```text
Persistent material textures per layer
Scratch material textures per active stroke
GPU material deposit/update programs
GPU debug view programs
CPU summaries/deltas via tile readback or parallel CPU journal
```

Advantages:

- Better for large canvases, height lighting, and complex smear.
- Closer to real-time interactive material rendering.

Risks:

- Undo/redo and save/load become harder.
- GPU readback can stall.
- WebGL texture format support varies.
- Hidden fallback risk increases.

Recommendation:

- Do CPU-first for correctness and history.
- Add GPU acceleration after the data model, tests, and acceptance scenarios are
  stable.

## Memory Strategy

Avoid huge memory usage by combining:

- Sparse tile allocation.
- Channel allocation by phase/family.
- Quantized formats for early channels.
- Packed channels where appropriate.
- Dirty-channel tracking instead of whole-layer snapshots.
- No persisted normal map unless profiling proves it is necessary.
- Stroke-local scratch state freed on finalize/cancel.
- Debug views generated on demand.
- Compression for material history payloads.

Example rough MVP tile budget for a touched 128 x 128 tile:

```text
material color RGBA8        64 KB
coverage/mass R8            16 KB
wet/workability R8          16 KB
surface state R8            16 KB
height Uint16/R16           32 KB
--------------------------------
phase E touched tile total ~144 KB before history snapshots
```

History doubles this for before/after snapshots on changed channels. This makes
sparse dirty tracking mandatory.

## Brush Params vs Layer Params

Brush params should describe how the current stroke behaves:

- Flow: rate of material delivery.
- Load: amount of material carried.
- Opacity: visible contribution when color is deposited.
- Body/impasto/height: thickness contribution.
- Wetness: fresh medium delivered by the stroke.
- Workability: how long the deposited material stays movable.
- Pickup: how much existing workable material can be lifted.
- Smear: how far lifted material is transported.
- Blend: how strongly deposited and existing material mix.
- Drying rate modifier: per-stroke medium behavior.
- Texture/contact: brush coverage modulation.
- Pressure/speed/spacing/smoothing/jitter/tilt: stroke generator and contact
  dynamics.

Layer params should describe the receiving surface:

- Surface texture/canvas tooth.
- Base roughness.
- Absorbency or adhesion where relevant.
- Surface scale and orientation.
- Family defaults for drying/workability.
- Material clock settings.
- Debug/display options.

Do not store surface/canvas texture in brush texture fields.

## Brush Settings And UX Mapping

This table maps the UX-facing controls from the Live Materials docs into engine
state. Existing brush properties should be reused where they already express
stroke generation, coverage, opacity, or PaintSource deposit. New material
params should be added only for material behavior that cannot be represented by
existing stroke controls.

| Property | User meaning | Engine effect | Acrylic behavior | Oil behavior | Existing reuse | New material param | QA proof |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Flow | How continuously paint leaves the brush. | Scales deposit mass per stamp and may affect wetness delivered. | Can feel even but may break as it dries/tacks. | Can stay smooth and sustained with higher workability. | Existing brush opacity/flow-like stroke controls where present; stroke opacity remains visible alpha input. | `depositFlow` if existing flow is not distinct enough. | Blank deposit low/high flow scenario. |
| Load | How much paint the brush carries before thinning out. | Stroke-local reservoir affecting mass and possibly height over distance. | Load may run down faster and dry into edges. | Load can stay workable and smear. | Existing brush params if load exists; otherwise material params. | `load`, `loadDecay`. | Long stroke deposit taper scenario. |
| Opacity | How visually transparent deposited color is. | Affects incoming color alpha/coverage before material deposit. | Can layer flatter and become more opaque with repeated dry layers. | Can mix optically through smear/workability. | Existing `StrokeInvocation.opacity`/locked stroke opacity semantics. | Avoid new param unless material-specific opacity is required. | PaintSource parity and repeated layering scenarios. |
| Body/impasto | How thick the paint feels. | Scales material mass to height response. | High body can form ridges but dries/tacks faster. | High body remains workable longer and smears. | Existing brush size/pressure/coverage for contact area. | `body`, `impasto`, `heightGain`. | Body/height/lighting scenario. |
| Height | Visible raised thickness. | Persisted height channel; normals/lighting derived. | Height may flatten less after drying unless modeled later. | Height can drag, pile, and smear. | None beyond coverage and pressure. | `heightScale`, `heightSmoothing`. | Height debug and lit composite scenario. |
| Wetness | Fresh liquid/medium delivered. | Wetness channel and lifecycle seed. | Decays quickly into tack/dry. | Decays slowly, often remains workable. | Watercolor has wetness params but oil/acrylic should not copy wet-sim internals. | `wetness`, `mediumAmount`. | Wet vs dry deposit scenario. |
| Workability | How movable existing/new paint remains. | Workability channel; pickup/blend/smear gate. | Short window; drops after tack/dry. | Long window; supports later blending. | None, except watercolor module precedent for per-layer/stroke params. | `workability`, `workabilityDecay`. | Oil workable smear and acrylic lifecycle scenarios. |
| Pickup | How much existing paint the brush lifts. | Stroke scratch reservoir sampled from material color/mass/height/workability. | Low once tacky/dry. | Strong while workable. | Existing coverage/contact can define where pickup happens. | `pickupStrength`, `pickupThreshold`. | Oil pickup/smear scenario. |
| Smear | How far lifted paint is transported. | Stroke-local transport of picked material into later deposits. | Limited after tack/dry; can drag sticky edges. | Smooth continuous drag. | Stroke direction, spacing, speed from stroke generator. | `smearDistance`, `smearFalloff`. | Long directional smear scenario. |
| Blend | How incoming color mixes with existing material. | Mix function between PaintSource deposit and sampled material state. | Fresh blends; dry resists. | Workable paint blends and smears more. | PaintSource color sampling; existing compositing is not enough for material mixing. | `blendStrength`, family mix curve. | Overpaint color interaction scenario. |
| Drying rate | How quickly material changes state over time. | Material clock advances wetness/workability/tack/dry channels. | Fast and central to lifecycle. | Slow, maybe optional in early phases. | Engine deterministic tick precedent. | `dryingRate`, `tackRate`, `cureRate`. | Acrylic wet/tacky/dry lifecycle scenario. |
| Tackiness | Sticky intermediate state. | Tackiness or surface state channel; affects drag and pickup resistance. | Core behavior. | Optional later behavior. | None. | `tackiness`, `tackThreshold`. | Acrylic tacky drag scenario. |
| Texture/contact | Broken contact from bristles/tip/texture. | Modulates coverage, deposit mass, pickup contact, smear contact. | Can produce dry-brush breakup on rough/tacky surfaces. | Can leave bristle streaks in wet/body paint. | Brush texture/custom tip alpha path. | No color param; optional `contactResponse`. | Brush texture does-not-recolor and dry-brush scenarios. |
| Pressure | Stylus force. | Existing dynamics can scale size/opacity; material dynamics can scale mass/height/pickup. | More pressure deposits more body and may flatten edges. | More pressure can push/smear workable paint. | Existing pressure dynamics targets in brush types. | Material dynamics targets for mass/height/pickup. | Pressure ramp scenario. |
| Speed | Stroke velocity. | Existing generator and future material equations can alter deposit spacing, drying perception, and smear length. | Fast strokes may skip/break more. | Fast strokes may smear farther or deposit thinner. | Existing processed point speed and stroke generator inputs. | `speedToDeposit`, `speedToSmear`. | Slow vs fast stroke scenario. |
| Spacing | Distance between stamps/dabs. | Stamp generation density and material accumulation frequency. | Sparse spacing can show acrylic dab pattern. | Sparse spacing can show daubs but should not recolor. | Existing brush spacing/generator. | No new param unless material-specific accumulation is needed. | Spacing stress scenario. |
| Smoothing | Stroke path stabilization. | Affects generated stamp path and tangent continuity. | Same route; material behavior should respect final stamp stream. | Important for smooth smear direction. | Existing stroke generator smoothing. | None. | Curved stroke parity scenario. |
| Jitter | Randomized contact variation. | Existing stamp jitter changes coverage/contact positions. | Can create broken acrylic edge. | Can create uneven impasto/smear. | Existing brush/stroke jitter where present. | Optional material jitter scale if needed. | Jittered dry-brush scenario. |
| Tilt | Stylus angle/orientation. | Future contact footprint, anisotropic height, smear direction. | Could create chisel/dry-brush contact. | Could push ridges directionally. | Use existing/future pointer tilt data if present. | `tiltToFootprint`, `tiltToRidge`. | Future tilt contact scenario. |
| Surface/canvas texture | Tooth of receiving layer. | Layer-fixed surface response; modulates deposit, height catch, pickup resistance. | Tooth can catch dry/tacky acrylic. | Tooth can break deposit and hold body. | Watercolor paper texture precedent, not brush texture. | `surfaceTextureId`, `surfaceScale`, `toothStrength`. | Surface texture varies independently from brush texture. |

## Family-Specific State Needs

### Oil

Minimum durable state:

- Material color.
- Mass/coverage.
- Height.
- Workability.
- Wetness or medium amount.
- Surface state.

Later:

- Pickup/smear scratch and resulting material deltas.
- Tack or viscosity if needed for overpaint behavior.
- Stroke-age/new-paint mask for self-interaction control.

Oil should emphasize slow workability decay, smooth blend/smear, and body.

### Acrylic

Minimum durable state:

- Material color.
- Mass/coverage.
- Height.
- Wetness/workability.
- Surface state.

Later:

- Tackiness.
- Dryness.
- Last-touched tick or deterministic material time.

Acrylic should emphasize faster wet-to-tacky-to-dry transitions and less
reactivation of dry paint.

### Watercolor

Current durable/active state:

- Layer params and module metadata.
- Renderer wet sim textures while active.
- K-M pigment/wetness state in renderer.

Future alignment target:

- Shared route metadata.
- Shared debug/memory naming.
- Material history and persistence wrappers if safe.

Watercolor should not be forced into oil/acrylic channels until a migration plan
proves no behavior regression.

### Smudge and future material families

Expected reusable state:

- Contact/mass.
- Material color.
- Workability or mobility.
- Scratch pickup/smear buffers.
- Surface state.

Family-specific extensions should attach versioned optional channels instead of
changing the meaning of common channels.

## Serialization

Recommended material state package:

```ts
type SerializedMaterialLayerState = {
  readonly version: number
  readonly family: MaterialFamily
  readonly tileSize: number
  readonly channelFormats: Record<string, string>
  readonly params: unknown
  readonly clock: MaterialClock
  readonly tiles: readonly SerializedMaterialTile[]
}
```

Serialization requirements:

- Version every payload.
- Persist only allocated/touched tiles.
- Persist channel formats and defaults.
- Persist layer params separately from brush params.
- Support unknown future channels through explicit capability negotiation.
- Keep rich package `materialStateRef` as the layer's state anchor.

## History Payload

Recommended material history shape:

```ts
type MaterialRasterTileDelta = {
  readonly layerId: LayerId
  readonly tileSize: number
  readonly family: MaterialFamily
  readonly before: readonly MaterialTileSnapshot[]
  readonly after: readonly MaterialTileSnapshot[]
}
```

Rules:

- Snapshot only touched tiles and changed channels.
- Suppress no-ops when before/after channel bytes are equal.
- Apply undo/redo atomically with visible RGBA deltas.
- Include material clock changes when lifecycle ticks are part of the operation.
- Keep byte accounting compatible with `HistoryStore`.

## Open Decisions

Human review needed:

- Exact numeric formats for MVP channels.
- Whether material color should be premultiplied by mass or stored separately.
- Whether wetness and workability are separate MVP channels or packed/derived.
- How to encode family-specific optional channels without type sprawl.
- Whether the first visible preview should be fully CPU-derived or renderer
  shaded from material channels.
- When material lifecycle ticks become history-producing operations.
- How much watercolor state should eventually be serialized through the same
  material state package.
