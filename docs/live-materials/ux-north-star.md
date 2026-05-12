# Live Materials UX North Star

## Purpose

This document defines what Live Material brushes should feel like to users and how they should fit into the existing Drawing-Engine architecture.

It is intentionally user-experience first. Implementation should serve these visible outcomes.

## Definition

A **Live Material brush** is a brush that reads and writes material state over time, not just color pixels.

```text
Normal digital brush = Coverage × PaintSource → visible pixels
Live Material brush = Coverage × PaintSource × Surface State × Material Behavior → visible material result
```

A live brush may affect:

- visible color
- pigment / paint mass
- wetness / workability
- height / buildup
- drying or set state
- pickup / contamination
- surface response
- derived lighting / highlights / shadows

## Taxonomy

| Brush family | Live Material? | User-facing identity |
| --- | ---: | --- |
| Pencil / marker / basic digital | No | Places pixels/coverage directly. |
| Watercolor | Yes | Pigment/water spreads, bleeds, dries, responds to paper. |
| Oil | Yes | Wet, creamy, mixable paint that remains workable and can be pushed around. |
| Acrylic | Yes | Opaque, buildable paint that blends briefly, becomes tacky, then dries into stable layers. |
| Smudge / blender | Yes, if material-aware | Moves existing material state, not just blurring pixels. |

## Existing architecture to preserve

The existing paint pipeline is the right foundation:

```text
Paint Operation = Coverage × PaintSource × Constraint × Composite × History
```

Live materials should extend that model, not replace it:

```text
Live Material Operation =
Coverage
× PaintSource
× Surface State
× Material Behavior
× Constraint
× Composite
× History
```

## Separation of concerns

### PaintSource

`PaintSource` answers:

> What visible color/content is entering the brush?

Examples:

- solid color
- gradient
- rainbow trail
- image pattern
- procedural pattern
- dynamic brush-local/stroke-local color

Oil/acrylic/watercolor are **not** PaintSource kinds. They are material behaviors that consume PaintSource.

### Brush coverage / brush texture

Brush coverage answers:

> Where did the brush touch, and how strongly?

Brush texture/custom tip alpha should affect contact/deposit only. It must not supply RGB or recolor the stroke.

### Surface texture

Surface texture answers:

> What surface is receiving the paint?

For watercolor this is paper. For oil/acrylic this may be canvas, board, dried paint ridges, or an accumulated height surface.

Surface texture is layer/document scoped. It should not secretly move with the brush unless explicitly defined as a brush texture.

Surface texture should be a central system, not a one-off hidden setting inside each material scenario. Oil and acrylic should share configurable receiving-surface presets such as canvas, board, paper-like tooth, and later dried-paint relief. Those presets should be sampled in document/layer coordinates so changing flow or load does not also change the underlying surface.

Brush texture and surface texture are separate controls:

- Brush texture controls where the tool touches and how deposit breaks up inside the brush footprint.
- Surface texture controls what the paint lands on and should remain stable across comparable low/high flow or low/high load tests.

During early QA phases, a brush texture may temporarily stand in for canvas tooth if no central surface system exists yet. That is only a QA proxy; the target architecture still needs a reusable canvas/surface texture layer so material behavior can be tuned without swapping texture families.

### Material behavior

Material behavior answers:

> What happens when the incoming paint touches the current surface?

Different families answer differently:

```text
Watercolor = pigment/water diffusion through paper
Oil        = persistent wet mixing, pickup, smear, height movement
Acrylic    = opaque deposit, limited wet blend, tacky drag, dry layering
```

## Watercolor as the proof pattern

Watercolor is the first true Live Material family in the engine.

Reusable concepts:

- material raster layers
- brush `material.family`
- material params
- PaintSource feeding material deposit
- brush texture/custom tip modulating deposit mass
- surface/paper texture as layer-scoped material input
- wetness/drying lifecycle
- debug channels
- visual test rows
- QA scenario harnesses
- undo/redo needs material state, not only visible pixels

Do **not** copy watercolor behavior directly into oil/acrylic.

Watercolor-specific behavior that should stay watercolor-specific:

- capillary diffusion
- bloom / backruns / cauliflowers
- pigment migration through water
- edge pooling as a watercolor rim behavior
- paper granulation as watercolor pigment settling

Oil/acrylic movement should be primarily brush-driven, not autonomous watercolor-like spreading.

## Oil North Star

Oil should feel:

- creamy
- wet
- rich
- mixable
- forgiving
- reworkable
- tactile
- dimensional

User expectation:

> I can keep working this paint.

Oil rules:

1. Oil stays workable by default.
2. Oil strongly supports pickup and color carry.
3. Oil mixing is creamy and directional, not watery diffusion.
4. Oil over thick wet paint creates ribbons, grooves, ridges, and smears.
5. Thick oil has height and can be moved.
6. Oil can get muddy if overworked.
7. Oil blender/no-paint strokes should move existing paint without adding much new color.

Oil should not feel like:

- blurred acrylic
- watercolor bloom
- simple alpha stacking
- a flat texture brush

## Acrylic North Star

Acrylic should feel:

- opaque
- direct
- layer-friendly
- fast-building
- grippy
- controllable
- textural
- briefly workable

User expectation:

> I can place paint, blend briefly, then paint over it.

Acrylic rules:

1. Acrylic covers quickly.
2. Wet acrylic blends and smears somewhat, but less than oil.
3. Acrylic transitions wet → tacky → dry.
4. Tacky acrylic drags, resists, and breaks into rough streaks.
5. Dry acrylic does not physically smear or pick up under normal paint strokes.
6. Dry thick acrylic catches new dry-brush paint on ridge tops.
7. Heavy-body acrylic builds height and holds shape faster than oil.

Acrylic should not feel like:

- oil with less blend
- watercolor with no bloom
- marker opacity stacking
- a basic textured digital brush

## Height / buildup North Star

Height is a first-class part of oil/acrylic UX.

Height should visually read through:

- bristle ridges
- grooves
- raised stroke edges
- highlights on light-facing ridges
- shadows in troughs/valleys
- thicker buildup after repeated strokes
- dry-brush paint catching high points

Height should not merely mean higher opacity.

A useful mental model:

| Body / height | User sees |
| --- | --- |
| Low | Flat paint, little relief, surface texture may show through. |
| Medium | Subtle bristle ridges and soft highlights/shadows. |
| High | Raised ridges, grooves, impasto-like highlights and shadows. |

Oil height should feel movable. Acrylic height should hold shape as it sets.

## Live material layer recommendation

Start with material-specific layers:

- watercolor layer
- oil layer
- acrylic layer

Avoid mixed-material-per-pixel layers until the simpler material-specific model is proven.

Rules:

- A watercolor brush works best on a watercolor material layer.
- An oil brush works best on an oil material layer.
- An acrylic brush works best on an acrylic material layer.
- Wrong brush/layer combinations should reject clearly, convert explicitly, or degrade visibly with a warning. They should not silently pretend to be live materials.

## Product promise

A good Live Material system should let us say:

```text
Digital brushes place pixels.
Watercolor flows through paper.
Oil stays wet and can be pushed around.
Acrylic builds up, sets, and layers.
```

Everything else is implementation detail.
