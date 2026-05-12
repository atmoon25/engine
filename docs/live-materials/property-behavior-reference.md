# Live Material Property Behavior Reference

## Purpose

This document defines the expected user experience for each important brush/material property in oil and acrylic Live Materials.

Use this as the property-level companion to [`oil-acrylic-ux-matrix.md`](./oil-acrylic-ux-matrix.md). The matrix defines scenario combinations; this document defines what each property means visually at low/default/high values and how it should interact with height, lighting, texture, layering, and surface state.

The goal is to remove ambiguity for AI builders and visual QA.

## Core rule

Every property must answer:

```text
What does low look like?
What does default/medium look like?
What does high look like?
How does it differ between oil and acrylic?
How should screenshots prove it?
Which debug overlays explain it?
```

## Quick reference

| Property | User mental model | Primary visible effect |
| --- | --- | --- |
| Size | How big is the brush? | Stroke width / footprint size. |
| Paint Load | How much paint is on the brush? | Stroke length before drying/running out; dry tail vs sustained paint. |
| Flow / Deposit Rate | How fast does paint leave the brush? | Immediate intensity/coverage/body. |
| Opacity | How see-through is the paint? | Visual transparency/glazing. |
| Body / Thickness | How thick/stiff is the paint? | Ridges, grooves, impasto, shape-holding. |
| Height / Buildup | How much paint relief accumulates? | Highlights, shadows, ridge tops, valleys. |
| Wetness / Workability | How moveable is the paint? | Blend, pickup, smear, softening. |
| Drying / Set Speed | How quickly does paint become stable? | Acrylic wet → tacky → dry; oil remains workable by default. |
| Blend / Mix | How much do colors combine locally? | Smooth transitions vs distinct colors. |
| Pickup | How much old paint enters the brush? | Color carry, contamination, ribbons. |
| Smear / Push | How much existing paint physically moves? | Displaced ridges/color trails. |
| Texture Strength | How much contact breakup is visible? | Dry brush, grain, skips, tooth. |
| Bristle / Tip Structure | How much the brush creates lanes/grooves? | Streaks, bristle tracks, ribbons. |
| Spacing | How often paint is deposited along the path? | Continuous ribbon vs dab rhythm. |
| Hardness / Edge Softness | How soft is the contact edge? | Crisp edges vs feathered edges. |
| Pressure Dynamics | How stylus pressure changes behavior? | Width, deposit, height, texture suppression, pickup. |
| Speed Dynamics | How stroke speed changes behavior? | Fast streaks vs slow buildup/blend. |
| Tilt / Rotation | How brush angle affects contact? | Flat brush orientation, bristle direction, ridge direction. |
| Jitter / Scatter | How irregular is the mark? | Organic roughness, broken edge, noisy stamp placement. |
| Smoothing | How stabilized is the path? | Clean path vs raw hand motion. |

---

# 1. Size

## User mental model

> How large is the brush footprint?

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low | Thin/narrow stroke. Texture may dominate; height is harder to see unless body is high. |
| Medium | Normal readable brush stroke. Good default for most scenarios. |
| High | Broad stroke. More obvious body, ridges, blending area, and surface interaction. |

## Oil

- Large oil brushes should feel like they move more paint.
- Broad oil strokes should show creamy internal streaks and larger smears over wet paint.

## Acrylic

- Large acrylic brushes should block in opaque shapes quickly.
- Broad dry acrylic should still show controlled, graphic coverage rather than becoming watery.

## Test notes

Debug overlays:

```text
coverage
height
normal
```

A size sweep should prove width changes without changing the meaning of flow/load/body.

---

# 2. Paint Load

## User mental model

> How much paint is on the brush before it runs out?

This is different from Flow. Load controls how long the brush can keep depositing. Flow controls how fast it deposits right now.

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low | Strongest at stroke start, then fades/runs dry. Broken texture appears sooner. |
| Medium | Normal stroke length with some variation over distance. |
| High | Long sustained stroke with consistent paint availability. |

## Oil

Low load oil:

- dry scumble
- old wet paint can contaminate the brush quickly
- color may shift toward picked-up paint over distance

High load oil:

- chosen color stays dominant longer
- rich creamy trail
- more body available for ridges

## Acrylic

Low load acrylic:

- dry brush effect
- scratchy/broken marks
- strong canvas/ridge tooth
- short paint trail

High load acrylic:

- sustained opaque coverage
- less canvas showing through
- stronger layer building

## Test notes

Required scenarios:

```text
acrylic-low-load-runs-dry
acrylic-high-load-long-stroke
oil-low-load-runs-dry
oil-high-load-long-stroke
```

Debug overlays:

```text
coverage
paint-load
height
```

Failure signs:

- low load only lowers opacity uniformly
- high load does not sustain the stroke
- load is indistinguishable from flow

---

# 3. Flow / Deposit Rate

## User mental model

> How quickly does paint come off the brush right now?

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low | Light deposit, visible texture, gradual buildup, less immediate coverage. |
| Medium | Balanced normal paint transfer. |
| High | Immediate strong deposit, high coverage, stronger body/height if body is enabled. |

## Oil

Low flow oil:

- thin, soft, glaze-like deposit
- canvas texture visible
- existing wet paint may influence the stroke because little fresh paint is added

High flow oil:

- juicy creamy stroke
- strong bristle lanes
- visible ridges when body is high
- more fresh color entering wet paint

## Acrylic

Low flow acrylic:

- dry/broken texture
- canvas tooth visible
- controlled, sketchy application

High flow acrylic:

- fast opaque coverage
- confident block-in
- texture less broken
- stronger layer formation

## Test notes

Required scenarios:

```text
acrylic-blank-low-flow
acrylic-blank-high-flow
oil-blank-low-flow
oil-blank-high-flow
```

Debug overlays:

```text
coverage
height
wetness/workability
```

Failure signs:

- low and high flow look the same
- flow only changes alpha and not material feel
- high flow does not increase coverage/deposit

---

# 4. Opacity

## User mental model

> How see-through is the paint?

Opacity is visual transparency. It should not replace flow, load, or body.

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low | Glaze/tint; underlayers remain visible. |
| Medium | Semi-opaque; underpaint influences final color. |
| High | Opaque coverage; incoming paint dominates visually. |

## Oil

- Low opacity oil should feel like a glaze, still able to mix if wetness/pickup are active.
- High opacity oil should still interact with wet paint; it should not become a flat sticker.

## Acrylic

- Low opacity acrylic should feel like acrylic glaze over a stable layer.
- High opacity acrylic should cover quickly and cleanly, especially over dry acrylic.

## Test notes

Debug overlays:

```text
color
coverage
preview-final-diff
```

Failure signs:

- opacity is used as a substitute for load/flow/body
- low opacity physically smears dry acrylic when it should only glaze

---

# 5. Body / Thickness

## User mental model

> How thick or stiff is the paint?

Body controls paint mass and shape-holding feel. It should affect height/relief, not only color or alpha.

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low | Flat paint, little relief, surface texture may show through. |
| Medium | Subtle bristle ridges and stroke relief. |
| High | Raised ridges, grooves, impasto-like buildup, visible highlights/shadows. |

## Oil

High body oil:

- buttery ridges
- wet thick paint remains movable
- brush can sculpt/smear height
- color ribbons follow bristle lanes

## Acrylic

High body acrylic:

- heavy-body stroke
- ridges hold shape faster
- dries/sets into stable raised marks
- later dry brush catches ridge tops

## Test notes

Required scenarios:

```text
acrylic-high-body-height
oil-high-body-height
height-low-body-flat
height-medium-body-subtle-ridges
height-high-body-strong-ridges
```

Debug overlays:

```text
height
normal
lit-composite
```

Failure signs:

- body only changes opacity/darkness
- no visible ridges
- height debug does not match lit result
- oil/acrylic high body look identical

---

# 6. Height / Buildup

## User mental model

> How much physical paint relief has accumulated on the surface?

Height is the accumulated result of body, flow, pressure, repeated strokes, and surface interaction.

## Visual representation

Height should be visible through:

- ridge highlights
- trough shadows
- bristle grooves
- raised stroke edges
- dry brush catching high points
- thicker buildup where strokes overlap
- directional relief following brush movement

## Low / medium / high

| Height | Expected visible result |
| --- | --- |
| Low | Mostly flat color; lighting has little effect. |
| Medium | Subtle ridge highlights and shallow shadows. |
| High | Obvious relief, impasto, strong highlights/shadows. |

## Highlight / shadow rules

- Highlights should appear on light-facing ridge slopes.
- Shadows should appear in troughs and on opposite ridge slopes.
- Bristle grooves should create alternating light/dark lanes.
- Raised stroke edges may cast subtle dark borders.
- Lighting should enhance paint color, not replace it.

## Oil

Oil height should feel alive:

- wet ridges can be pushed or softened
- old height can smear under a brush
- repeated blending can flatten/churn height

## Acrylic

Acrylic height should set:

- wet height can be disturbed somewhat
- tacky height drags and breaks
- dry height remains stable
- dry brush catches high points without moving old paint

## Test notes

Required scenarios:

```text
height-light-direction
height-bristle-grooves
height-pressure-buildup
acrylic-dry-brush-over-dry-thick
oil-over-wet-thick-smear
```

Debug overlays:

```text
height
normal
lit-composite
surface-state
```

Failure signs:

- no highlights/shadows
- lighting appears unrelated to stroke direction
- dry brush ignores ridges
- dry acrylic ridges smear like wet oil

---

# 7. Wetness / Workability

## User mental model

> How moveable is the paint right now?

Wetness/workability gates blend, pickup, smear, and edge softness.

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low | Dry/stiff mark, little movement, more texture. |
| Medium | Normal paint behavior; moderate blend/pickup if surface allows. |
| High | Slick/creamy movement, more blend, more smear, softer transitions. |

## Oil

- Oil should default to high/persistent workability.
- Old oil should remain blendable later unless explicitly dried/locked.

## Acrylic

- Acrylic wetness should decay into tacky/dry states.
- Wet acrylic blends.
- Tacky acrylic drags/breaks.
- Dry acrylic layers without physical mixing.

## Test notes

Required scenarios:

```text
acrylic-wet-tacky-dry-lifecycle
oil-remains-workable
```

Debug overlays:

```text
wetness
workability
dryness
tackiness
```

Failure signs:

- acrylic never changes state
- oil dries like acrylic by default
- wetness causes watercolor-like bloom

---

# 8. Drying / Set Speed

## User mental model

> How quickly does the paint stop being moveable?

## Acrylic

Acrylic must have a visible lifecycle:

```text
wet → tacky → dry
```

| State | Expected visible behavior |
| --- | --- |
| Wet | Blends and smears somewhat; pickup allowed. |
| Tacky | Resists movement, drags, breaks, partial pickup. |
| Dry | Stable layer; no physical mixing under normal brush. |

## Oil

Oil should remain workable by default:

```text
wet/workable → still workable later
```

Optional future oil drying should be explicit, not default.

## Test notes

Required scenarios:

```text
acrylic-set-speed-low-med-high
acrylic-wet-blend-window
acrylic-tacky-drag-window
acrylic-dry-layer-no-smear
oil-late-blend-still-works
```

Debug overlays:

```text
dryness
tackiness
wetness
surface-state
```

Failure signs:

- acrylic states are visually identical
- acrylic dries instantly with no blend window
- oil stops being workable without explicit dry command

---

# 9. Blend / Mix

## User mental model

> How much do colors become each other at the contact area?

Blend is not blur. It is material color mixing at brush contact.

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low | Incoming color remains separate/direct. |
| Medium | Controlled transition with visible influence from existing color. |
| High | Strong local mixing; smoother transitions. |

## Oil

- High blend should be rich and creamy.
- Oil should preserve some streak/ribbon structure, not average everything instantly.

## Acrylic

- Wet acrylic can blend, but less deeply than oil.
- Dry acrylic should not physically blend; only opacity/glazing should show undercolor.

## Test notes

Required scenarios:

```text
oil-over-wet-thin-mix
oil-over-wet-thick-smear
acrylic-over-wet-thin-blend
acrylic-over-dry-thin-layer
```

Debug overlays:

```text
color
pickup
wetness
surface-state
```

Failure signs:

- blend is just Gaussian blur
- blend ignores wet/dry state
- high blend removes all bristle/streak character

---

# 10. Pickup

## User mental model

> How much existing paint enters the brush and travels forward?

Pickup is different from Blend. Blend is local. Pickup carries old color into later parts of the stroke.

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low | Brush stays clean; incoming color dominates. |
| Medium | Some old color contaminates/streaks forward. |
| High | Strong color carry; old paint travels forward as ribbons/streaks. |

## Oil

- Oil should have strong pickup potential.
- High pickup oil should visibly carry color through the stroke.

## Acrylic

- Acrylic pickup should be low on dry paint.
- Wet acrylic can pick up somewhat.
- Acrylic blender can use higher pickup while wet.

## Test notes

Required scenarios:

```text
oil-high-pickup-color-carry
oil-blender-existing-paint
acrylic-over-wet-thick-partial-smear
acrylic-over-dry-thin-layer
```

Debug overlays:

```text
pickup
brush-contamination
color
surface-state
```

Failure signs:

- pickup has no visible directionality
- dry acrylic picks up like oil
- old color instantly averages instead of carrying as streaks

---

# 11. Smear / Push

## User mental model

> How much does the brush physically move existing paint?

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low | New paint sits on top; existing height/color mostly unchanged. |
| Medium | Existing paint shifts slightly; transitions are directional. |
| High | Existing color/height moves strongly along the stroke path. |

## Oil

- Wet oil should smear/push strongly.
- Wet thick oil should form ribbons and displaced ridges.

## Acrylic

- Wet acrylic smears somewhat.
- Tacky acrylic resists and breaks.
- Dry acrylic should not smear under normal paint strokes.

## Test notes

Required scenarios:

```text
oil-over-wet-thick-smear
oil-dry-brush-through-wet-thick
acrylic-over-tacky-drag
acrylic-dry-brush-over-dry-thick
```

Debug overlays:

```text
height
normal
surface-state
pickup
```

Failure signs:

- smear is just blur
- height does not move when wet oil smears
- dry acrylic smears

---

# 12. Texture Strength

## User mental model

> How much do brush texture, canvas tooth, and surface ridges break up the mark?

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low | Smooth, even contact. |
| Medium | Natural grain and slight breakup. |
| High | Strong dry-brush/scumble, visible skips and tooth. |

## Oil

- Texture should create bristle streaks and scumbling.
- Wet oil can partially fill texture gaps when flow/load are high.

## Acrylic

- Texture is central to dry acrylic behavior.
- Low flow/load + high texture should produce broken, toothy marks.
- High flow/load should cover more texture.

## Brush texture vs surface texture

These are separate inputs.

Brush texture:

- belongs to the brush/tip/contact model
- modulates coverage and deposit inside the brush footprint
- must not supply RGB or recolor paint
- may rotate, stretch, or move with the brush only when explicitly defined that way

Surface/canvas texture:

- belongs to the document, layer, or receiving surface
- represents canvas tooth, board, paper tooth, dried-paint ridges, or later height-derived relief
- should be sampled in document/layer coordinates
- should be configurable independently, for example by `surfaceTextureId`, scale, strength, and seed or an equivalent structured surface descriptor
- should remain fixed when comparing flow/load behavior unless the scenario explicitly varies texture

Phase 2 oil/acrylic blank-deposit QA may use a brush-texture proxy for canvas tooth while the central surface system is not implemented. That proxy must stay coverage-only and fixed across paired scenarios so it does not become a hidden color source or a hidden flow/load variable.

## Test notes

Debug overlays:

```text
coverage
brush-texture-alpha
surface-texture
height
```

Failure signs:

- texture recolors paint
- texture ignores flow/load
- document-fixed surface texture moves with the brush

---

# 13. Bristle / Tip Structure

## User mental model

> How much does the brush create internal lanes, grooves, and separated paint tracks?

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low | Smooth stroke, few internal lanes. |
| Medium | Natural bristle streaks. |
| High | Strong separated lanes, grooves, ribbons. |

## Oil

- High bristle + high pickup should create color ribbons.
- High body + bristle should create physical grooves in height.

## Acrylic

- High bristle should create dry-brush streaks and ridges.
- Dry acrylic bristle marks should stay stable after set.

## Test notes

Debug overlays:

```text
coverage
height
normal
pickup
```

Failure signs:

- bristle only affects alpha, not height where body is high
- bristle lanes disappear under high blend
- oil/acrylic bristle behavior is identical

---

# 14. Spacing

## User mental model

> How often does the brush deposit along the stroke path?

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low/tight | Continuous ribbon, smoother height and blend. |
| Medium | Natural stroke continuity. |
| High/loose | Visible dabs, broken rhythm, more stamp character. |

## Oil

- Tight spacing helps creamy continuous blending.
- Loose spacing can create dabbed impasto or broken bristle strokes.

## Acrylic

- Tight spacing helps opaque blocking.
- Loose spacing can support dry brush, sponge, chunky acrylic effects.

## Test notes

Debug overlays:

```text
stamp-centers
coverage
height
```

Failure signs:

- high spacing still looks continuous with no dab rhythm
- low spacing creates opacity blowup instead of stable stroke opacity
- spacing changes color behavior unexpectedly

---

# 15. Hardness / Edge Softness

## User mental model

> How soft or crisp is the brush contact edge?

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Soft | Feathered edges; less crisp shape. |
| Medium | Natural brush edge. |
| Hard | Crisp edge; sharper contact boundary. |

## Oil

- Soft oil edges should feather/blend into wet surfaces.
- Hard oil edges should still feel like paint, not vector shapes.

## Acrylic

- Acrylic can support cleaner edges than oil.
- Hard acrylic edges should help graphic/block-in painting.
- Dry brush may create rough edge even when hardness is high if texture/load demand it.

## Test notes

Debug overlays:

```text
coverage
edge-alpha
height
```

Failure signs:

- hardness ignores material state
- soft edge becomes blur instead of contact falloff
- hard edge creates jagged artifacts

---

# 16. Pressure Dynamics

## User mental model

> What changes when I press harder?

Pressure should drive more than width.

## Low / medium / high pressure

| Pressure | Expected visible result |
| --- | --- |
| Light | Narrower, lighter deposit, more texture/skips, less height. |
| Medium | Normal stroke. |
| Heavy | Wider, more deposit, more height, fewer texture gaps, more pickup/smear on wet surfaces. |

## Oil

Heavy pressure over wet oil:

- pushes paint more
- increases smear/pickup
- may flatten/reshape ridges

## Acrylic

Heavy pressure:

- increases opaque deposit
- can suppress dry gaps
- over tacky paint, may create rough drag
- over dry ridges, can catch/cover more high points

## Test notes

Required scenarios:

```text
height-pressure-buildup
pressure-pickup-wet-oil
pressure-dry-brush-acrylic-ridges
```

Debug overlays:

```text
coverage
height
pickup
surface-state
```

Failure signs:

- pressure only scales size
- heavy pressure does not affect deposit/height
- light pressure cannot produce dry texture

---

# 17. Speed Dynamics

## User mental model

> What changes when I move faster or slower?

## Slow / medium / fast

| Speed | Expected visible result |
| --- | --- |
| Slow | More paint per inch, more blend, more height, smoother coverage. |
| Medium | Normal behavior. |
| Fast | Less deposit per inch, more streaking, more broken texture, directional drag. |

## Oil

- Fast oil strokes should create energetic streaks and color carry.
- Slow oil strokes should blend and build more.

## Acrylic

- Fast acrylic dry brush should skip and scratch.
- Slow high-flow acrylic should cover and build cleanly.

## Test notes

Debug overlays:

```text
speed
coverage
height
pickup
```

Failure signs:

- speed has no effect
- fast strokes deposit more than slow strokes without an intentional setting
- speed creates random noise instead of directional stroke character

---

# 18. Tilt / Rotation / Aspect

## User mental model

> What angle is the brush touching the surface?

## Expected behavior

- Flat brushes should rotate visibly with tilt/rotation.
- Bristle direction should follow the brush/stroke orientation.
- Height ridges should align with bristle direction.
- Edge shape should change for flat/filbert-style brushes.

## Oil

- Tilted oil flat brush should pull broad creamy ribbons.
- Directional pickup should follow the brush/stroke direction.

## Acrylic

- Tilted acrylic flat brush should block in broad shapes.
- Dry tilted brush should skim surface texture directionally.

## Test notes

Debug overlays:

```text
coverage
height
normal
brush-direction
```

Failure signs:

- visual stroke rotates but height ridges do not
- pickup direction ignores brush/stroke direction
- flat brush behaves like a round brush

---

# 19. Jitter / Scatter

## User mental model

> How irregular or organic is the mark?

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low | Clean controlled stroke. |
| Medium | Natural organic variation. |
| High | Rough, scattered, textured/stampy effect. |

## Oil

- Use jitter subtly for natural bristle variation.
- Too much jitter can ruin creamy oil unless the preset is intentionally rough.

## Acrylic

- Jitter can support dry brush, sponge, rough acrylic, and textured edges.
- Should not make normal acrylic uncontrollable by default.

## Test notes

Debug overlays:

```text
stamp-centers
coverage
height
```

Failure signs:

- jitter breaks preview/final parity
- jitter makes material state non-deterministic
- jitter changes color unexpectedly

---

# 20. Smoothing

## User mental model

> How much does the app stabilize my hand path?

## Low / medium / high

| Setting | Expected visible result |
| --- | --- |
| Low | Raw hand motion preserved, expressive wobble. |
| Medium | Natural stabilized painting. |
| High | Smooth elegant path; may feel laggy if too high. |

## Oil and acrylic

Smoothing should affect the path only.

It should not erase:

- bristle texture
- height ridges
- pickup streaks
- dry-brush skips
- surface interaction

## Test notes

Debug overlays:

```text
stroke-path
smoothed-path
stamp-centers
```

Failure signs:

- smoothing makes paint texture disappear
- smoothing changes flow/load/body behavior
- high smoothing creates visual lag without user-facing reason

---

# 21. Layering

## User mental model

> What happens when I paint over previous paint?

Layering is where oil and acrylic should strongly differ.

## Oil layering

Expected:

- previous oil remains workable
- new stroke can mix, pick up, and smear old paint
- thick old paint can be softened/displaced
- repeated working can create mud or rich transitions

Failure signs:

- oil behaves like a dry locked layer
- old color has no influence
- mixing is just alpha stacking

## Acrylic layering

Expected:

- wet acrylic can blend somewhat
- tacky acrylic drags/breaks
- dry acrylic becomes a stable layer
- new acrylic can cover dry old acrylic cleanly
- dry brush catches dry height/ridges without moving them

Failure signs:

- dry acrylic smears like oil
- acrylic never allows any wet blend
- acrylic cannot cover old paint
- dry thick acrylic has no ridge/top catching

## Layering debug overlays

```text
surface-state
wetness
dryness
tackiness
height
pickup
preview-final-diff
```

## Required layering scenarios

```text
oil-over-wet-thin-mix
oil-over-wet-thick-smear
oil-remains-workable
acrylic-over-wet-thin-blend
acrylic-over-tacky-drag
acrylic-over-dry-thin-layer
acrylic-dry-brush-over-dry-thick
```

---

# 22. Lighting / Material Presentation

## User mental model

> The paint has surface relief that catches light.

Lighting is how height becomes visible.

## Expected behavior

- Low height has minimal lighting effect.
- Medium height has subtle ridge highlights and trough shadows.
- High height has obvious impasto-like relief.
- Lighting follows the height map.
- Highlights should not wash out the pigment color.
- Shadows should not look like dirty alpha blending.

## Oil

- Wet oil may have a slightly richer/glossier presentation.
- Thick oil should look soft and buttery.
- Moved oil should show displaced height.

## Acrylic

- Fresh acrylic may show a subtle wet sheen.
- Dry acrylic should look more set/stable.
- Heavy body acrylic should hold crisp ridges after drying.

## Debug overlays

```text
height
normal
light-direction
lit-composite
```

## Failure signs

- relief is invisible
- highlight direction is inconsistent
- lighting changes hue too much
- height exists in debug but not in final view
- final view shows fake shadows unrelated to height

---

# 23. Property interaction priorities

Build/test in this order:

1. Flow + load on blank canvas.
2. Body + height on blank canvas.
3. Height + lighting.
4. Texture + low load dry brush.
5. Wetness + blend on wet paint.
6. Pickup + smear on wet paint.
7. Acrylic wet/tacky/dry lifecycle.
8. Layering over dry paint.
9. Oil vs acrylic comparison scenes.
10. Combined PaintSource/texture/constraint/material boss fights.

Do not build combined scenarios before the individual property behaviors have visual proof.

## Final acceptance rule

A property is not “implemented” until:

```text
[ ] low/default/high values have expected UX text
[ ] at least one screenshoted scenario demonstrates the behavior
[ ] required debug overlays explain the result
[ ] adjacent properties still behave correctly
[ ] oil and acrylic differ where the North Star says they should differ
```
