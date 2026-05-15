# Acrylic Stroke Roadmap

This document resets the Live Materials acrylic work around a simpler, staged plan.

PR 104 explored photoreal acrylic high-body rendering, but it started with a complex heavy-body target before the basic acrylic stroke model was trustworthy. That made the implementation grow around too many simultaneous behaviors: height, bristle grooves, globs, edge overflow, start compression, tail fray, contact shadow, folds, clumps, and material sheen.

The new strategy is to build acrylic brush behavior from simple to complex. Each subsystem should be proven visually and technically before the next subsystem is layered on top.

## Strategy change

We are no longer treating the messy high-body/impasto-style acrylic target as the first milestone.

The first milestone is now a clean canonical acrylic stroke:

- opaque acrylic paint
- smooth dragged interior
- subtle bristle ridges
- controlled natural edges
- clean white background
- no globby overflow
- no dramatic impasto
- no procedural lumpiness

Working scenario name:

```text
acrylic_clean_direct_stroke
```

This simpler target should prove the foundation before we build height-heavy or messy paint behavior.

## Lessons learned from PR 104

### 1. The high-body target was too complex as a first target

The high-body reference combined too many behaviors at once:

- broad paint height
- edge overflow
- globs and clumps
- start compression
- tail fray
- bristle grooves
- valley shadows
- contact shadows
- material sheen
- macro folds

Because the target included everything at once, it was hard to tell which system was failing. The implementation kept adding procedural effects to compensate.

### 2. More procedural detail is not the same as realism

PR 104 showed that adding more masks, noise, clumps, folds, and shadows can make a stroke look more complex but not necessarily more believable.

The base stroke must look good before we add heavy-body effects.

### 3. The brush core should usually be calmer than the edges

For a normal loaded acrylic stroke, the area directly under the brush should often be relatively smooth and compressed, with subtle bristle combing. Messier behavior belongs mostly at the edges, start, tail, or in later heavy-body overflow scenarios.

### 4. Height should enhance a good stroke, not replace it

High body should mean the paint holds brush-shaped ridges and thickness. It should not mean random lumps everywhere.

### 5. Straight and curved strokes must both be tested early

A stroke can look acceptable when straight but break on curves if texture direction, stamp blending, or stroke-space coordinates are wrong.

Curved-stroke fidelity is a required foundation, not a later polish item.

## What to preserve from PR 104

The following ideas are still valuable:

- reference-vs-production comparison screenshots
- focused final screenshot evidence
- debug/evidence captures
- scoped screenshot tracking for curated evidence
- the idea that paint behavior should be built in layers
- the mental model of smooth core plus later edge/start/tail complexity

The following PR 104 ideas should be deferred until later:

- heavy-body overflow
- globby squeezed edges
- complex start mound behavior
- tail fray/rake systems
- deep contact shadow systems
- broad fold/clump systems
- overfit acrylic-high-body scenario tuning

These are useful concepts, but they should not be the first acrylic milestone.

## Architectural principles

Keep these concepts separate:

### Coverage

Where paint exists and how strongly it covers the surface.

### Color

The incoming PaintSource pigment/content. Brush texture must not recolor paint.

### Height

How raised the paint is above the surface.

### Texture

Bristle or surface modulation. Texture should affect contact, coverage, height, or lighting relief, but it should not become a hidden color source.

### Lighting

How height and material appearance are perceived visually.

### Material state

Flow, load, body, wetness, tackiness, dryness, pickup, smear, and related material state.

Do not let one system do everything. This prevents bugs like:

- texture recoloring paint
- height creating holes
- bristle grooves becoming cracks
- edge noise creating lumpy centers
- lighting hiding bad geometry

## Stroke anatomy for the base acrylic stroke

A clean acrylic stroke should be understood in parts.

### 1. Core brush footprint

The main area directly under the brush.

Expected behavior:

- smooth
- opaque
- continuous
- mostly even height
- subtle directional bristle texture
- not noisy
- not lumpy

The core should feel like paint compressed and dragged by a brush.

### 2. Bristle combing

Fine directional marks caused by bristle contact.

Expected behavior:

- aligned with stroke direction
- subtle
- mostly continuous
- slightly varied
- not dark cracks
- not deep grooves
- not topographic lines

Bristle texture is surface detail, not the whole stroke.

### 3. Edge boundary

The natural outline of the stroke.

Expected behavior for the base stroke:

- slightly irregular
- mildly frayed
- tiny paint hairs acceptable
- not globby
- not chaotic
- not random static

### 4. Start deposit

Where the brush first touches the surface.

Expected behavior for the base stroke:

- slightly rounded or loaded
- smoothly connected to the body
- not cracked
- not stamped
- not a dramatic blob

### 5. Tail/end behavior

Where the brush lifts, runs out, or exits.

Expected behavior for the base stroke:

- slight taper
- subtle bristle trails
- mild fine edge breakup
- not dry-brush chaos
- not a hard rectangle

## Phased roadmap

### Phase 0 — Reset and documentation

Goal:

- stop treating PR 104 high-body work as the main path
- preserve lessons learned
- define the simple-to-complex roadmap
- prepare a clean implementation path from `main`

Acceptance:

- this roadmap exists in the repo
- future implementation sessions start here
- PR 104 can remain as a reference/parking lot, but not the main foundation

### Phase 1 — Canonical clean acrylic stroke

Target:

```text
acrylic_clean_direct_stroke
```

Build:

- clean opaque deposit
- smooth core
- subtle bristle combing
- natural edge
- simple start and tail
- reference-vs-production screenshot evidence

Acceptance:

- a straight stroke looks clean and controlled
- interior is smooth, not lumpy
- bristle ridges are subtle and directional
- edges are natural but restrained
- no high-body overflow behavior is required

Do not move on until the straight clean stroke is visually good.

### Phase 2 — Curved stroke texture fidelity

Build:

- robust stroke-space coordinates
- tangent-aligned bristle texture
- curve-safe stamping and interpolation

Scenarios:

- straight stroke
- gentle arc
- S-curve
- tighter curve

Acceptance:

- the same brush behavior works across all paths
- bristle texture follows the curve direction
- width remains stable
- no stamp seams
- no texture snapping
- no directional artifacts

### Phase 3 — Flow and load variation

Key distinction:

```text
flow = how much paint comes out per contact
load = how long the brush keeps supplying paint
```

Build:

- low flow
- high flow
- low load runs dry
- high load long stroke

Acceptance:

- low flow is thinner/lighter with more texture visibility
- high flow is fuller, smoother, and more opaque
- low load visibly depletes across distance
- high load stays full longer
- all variants preserve the same clean brush identity

### Phase 4 — Basic height/body

Build:

- shallow paint thickness
- core height
- bristle height
- ridge persistence
- simple edge lip
- lighting/normal response

Acceptance:

- paint feels slightly dimensional
- higher body increases thickness and ridge persistence
- the stroke does not become randomly lumpy
- height enhances the stroke instead of becoming the main texture

Rule:

```text
Height should make a good stroke better. It should not create the stroke.
```

### Phase 5 — Surface/tooth interaction

Build:

- smooth white surface
- fine canvas
- rough canvas
- paper tooth

Acceptance:

- surface changes deposit subtly
- rougher surfaces can catch/break paint more
- high flow fills tooth more than low flow
- surface texture does not overpower the brush
- the brush identity remains consistent

### Phase 6 — Acrylic lifecycle

Build acrylic state behavior:

- wet
- tacky
- dry

Acceptance:

- over dry = clean overlay with little/no pickup
- over tacky = resisted drag and interrupted transfer
- over wet = mild blend/smear behavior
- state transitions are visually understandable

### Phase 7 — Heavy-body overflow

Only after Phases 1–6 are solid.

Build:

- squeezed side buildup
- edge lips
- start compression mound
- chunky folds
- tail fray
- stronger shadows

Acceptance:

- messy high-body references become possible
- complexity builds on a trustworthy base stroke
- overflow behavior does not replace basic stroke fidelity

## First reference target

Use the clean blue acrylic stroke as the first practical north star.

Recommended reference entry:

```text
acrylic_clean_direct_stroke
```

If the manifest needs to map to existing IDs first, this can also be treated as a candidate for:

```text
acrylic_flat_opaque_block
```

But the preferred name is `acrylic_clean_direct_stroke`, because this target includes subtle bristle combing and natural brush edges rather than a pure rectangular flat block.

## Evidence requirements by phase

Each phase should include:

- reference image path
- focused production final screenshot
- reference-vs-production comparison screenshot
- debug view only when it helps explain behavior
- short iteration notes
- clear pass/fail visual criteria

Avoid committing broad generated screenshot directories. Track only curated evidence images required for PR review.

## Rules to avoid lumpy procedural brushes

- Do not add random noise before the clean deposit model works.
- Do not use height to fake basic coverage.
- Do not make bristle grooves dark cracks.
- Do not let texture dominate the whole stroke.
- Do not put edge/glob behavior in the center of a normal brush stroke.
- Do not tune every parameter upward to force realism.
- Do not move to high body until straight and curved clean strokes are solid.
- Do not treat a single hard reference as the entire engine target.

## Do not build yet

Defer these until the base stroke and curved stroke fidelity are working:

- heavy-body overflow
- globby squeezed edges
- complicated start mound behavior
- oil-style impasto
- deep contact shadow systems
- complex wet/tacky interactions
- aggressive fold/clump models
- overfit one-scenario photoreal tuning

## Recommended next implementation PR

Create a clean branch from `main` and build:

```text
acrylic_clean_direct_stroke
```

Scope:

- register the clean blue reference target
- add or reuse a focused reference comparison view
- implement/tune the base clean acrylic stroke
- add straight and curved evidence scenarios
- do not include heavy-body overflow
- do not bring PR 104 high-body complexity forward unless a small piece is clearly reusable

Success for the next PR is a boringly good brush stroke:

- clean blue acrylic paint
- smooth interior
- subtle bristle ridges
- natural edges
- works straight
- works curved
- no lumpy artifacts
- no stamp seams
