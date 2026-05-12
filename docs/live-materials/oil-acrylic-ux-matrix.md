# Oil + Acrylic UX Matrix

## Purpose

This document defines the visible behavior contract for oil and acrylic Live Material brushes.

It should be used to create deterministic visual scenarios, screenshot captures, debug overlays, and acceptance criteria before implementing the full material system.

The goal is not perfect real-world physics. The goal is predictable, beautiful, material-specific behavior that users can understand.

## Shared vocabulary

| Property | UX meaning |
| --- | --- |
| Paint Load | How much paint the brush carries before it runs dry. |
| Flow / Deposit Rate | How quickly paint transfers to the canvas right now. |
| Blend / Mix | How much new paint visually mixes with existing paint at the contact area. |
| Pickup | How much existing paint enters the brush and travels forward. |
| Smear / Push | How much existing material physically moves under the brush. |
| Wetness / Workability | How moveable the paint is. |
| Body / Thickness | How physically thick/stiff the paint feels. |
| Height / Buildup | Accumulated paint relief on the surface. |
| Texture | Contact breakup from brush texture, canvas tooth, or dried ridges. |
| Dryness / Set State | Whether paint is wet, tacky, or dry/stable. |

## Material identity summary

| Trait | Oil | Acrylic |
| --- | --- | --- |
| First impression | Creamy, rich, movable | Direct, opaque, controllable |
| Default workability | Long / persistent | Short wet window |
| Blending | Deep and continuous | Controlled and time-limited |
| Pickup | Strong | Low unless wet/blender |
| Smear | Strong when wet/thick | Moderate when wet, rough when tacky, none when dry |
| Layering | Previous strokes remain workable | Dry strokes become stable layers |
| Height | Buttery and movable | Builds and holds shape |
| Dry brush | Drags/pulls wet paint | Skims/catches dry ridges beautifully |
| Emotional feel | Luxurious, forgiving, painterly | Snappy, graphic, buildable |

## Flow × Paint Load

| Paint Load | Flow | User sees |
| --- | --- | --- |
| Low | Low | Faint dry marks, lots of texture, canvas visible. |
| Low | High | Strong start, quickly runs out, scratchy tail. |
| High | Low | Long controlled stroke, gradual buildup. |
| High | High | Rich opaque stroke, heavy deposit, strong coverage. |

Oil interpretation:

- Low load + low flow = dry oil scumble.
- Low load + high flow = short juicy mark that runs out.
- High load + low flow = long creamy controlled stroke.
- High load + high flow = loaded buttery stroke with ridges.

Acrylic interpretation:

- Low load + low flow = dry acrylic texture.
- Low load + high flow = quick chalky drag.
- High load + low flow = smooth controlled acrylic layer.
- High load + high flow = bold opaque acrylic block-in.

## Blend × Pickup

| Blend | Pickup | User sees |
| --- | --- | --- |
| Low blend | Low pickup | Clean color placed on top. |
| High blend | Low pickup | Color mixes locally, but brush does not carry much forward. |
| Low blend | High pickup | Old color gets dragged as streaks without fully merging. |
| High blend | High pickup | Rich wet mixing; old and new colors smear together over distance. |

Oil should excel in the high-blend/high-pickup quadrant.

Acrylic should enter that quadrant only when wet or when using an acrylic blender. Once acrylic sets, it should move toward low-blend/low-pickup clean layering.

## Wetness × Body

| Wetness | Body | User sees |
| --- | --- | --- |
| Low wetness | Low body | Dry thin scumble. |
| Low wetness | High body | Stiff chunky paint, broken ridges. |
| High wetness | Low body | Slick glaze-like movement. |
| High wetness | High body | Creamy thick smear, strong visible paint movement. |

Oil high wetness + high body should feel buttery.

Acrylic high wetness + high body should feel like fresh heavy-body acrylic, but it should migrate toward lower workability as it sets.

## Texture × Paint Load

| Texture / surface tooth | Paint Load | User sees |
| --- | --- | --- |
| Low texture | Low load | Smooth faint mark. |
| High texture | Low load | Broken dry-brush mark, surface visible. |
| Low texture | High load | Smooth opaque deposit. |
| High texture | High load | Mostly covered paint with subtle texture/ridges. |

Rule: high load can overpower texture; low load should reveal texture strongly.

Texture is a controlled axis. Low/high flow and low/high load pairs should use the same receiving surface/canvas texture unless the scenario is explicitly about texture variation. Low load should reveal the shared tooth; high load should fill more of that same tooth. Switching from a grid-like canvas to grain/noise inside a load pair makes the screenshots ambiguous because the viewer cannot tell whether the difference came from load or from the surface.

## Pressure / speed rules

Pressure should affect more than size.

High pressure should generally:

- widen contact
- increase deposit
- reduce dry gaps
- increase height buildup
- increase pickup/smear when the surface is wet
- flatten/press ridges somewhat if body is low or wetness is high

Light pressure should generally:

- reveal surface texture
- create broken dry-brush marks
- preserve bristle separation
- skim ridge tops
- deposit less paint

Fast strokes should generally:

- deposit less per inch
- streak more
- show more broken texture
- pick up and carry color directionally

Slow strokes should generally:

- accumulate more paint
- blend more
- build height more
- smooth coverage more

## Surface states

Every scenario should name the surface state explicitly.

| Surface state | Meaning |
| --- | --- |
| Blank canvas | No prior paint; only canvas/surface texture. |
| Wet thin paint | Existing paint is wet/workable but has little height. |
| Wet thick paint | Existing paint is wet/workable and has height/ridges. |
| Tacky paint | Acrylic-specific middle state: partially set, sticky, resistant. |
| Dry thin paint | Stable flat layer; no physical mixing unless reactivated. |
| Dry thick paint | Stable raised layer/ridges; new paint can catch high points. |
| Textured/ridged surface | Surface height/tooth affects deposit, even without color mixing. |

## Oil scenarios

### Oil on blank canvas — low flow

Expected visible result:

- thin, soft, partially transparent deposit
- canvas texture visible
- gentle buildup if repeatedly stroked
- little/no mixing because no existing paint
- stroke may fade if paint load is low

Failure signs:

- looks like a flat marker
- no visible difference from high flow
- no texture or body variation

### Oil on blank canvas — high flow

Expected visible result:

- immediate rich color
- creamy stroke body
- visible bristle marks
- more opacity
- possible ridges if body is high

Failure signs:

- looks like simple alpha stacking
- no creamy/bristle feel
- high body has no lighting/relief effect

### Oil high body / impasto on blank canvas

Expected visible result:

- raised ridges and grooves
- highlights on ridge tops
- shadows in troughs
- stroke direction visible in relief
- paint feels thick but still wet/workable

Failure signs:

- body only changes opacity
- highlights do not follow ridge direction
- height debug view does not match visual relief

### Oil over wet thin paint

Expected visible result:

- new paint mixes smoothly with existing wet color
- undercolor influences the stroke
- pickup carries some existing color forward
- transition is creamy, not blurry/watery

Failure signs:

- old color disappears instantly
- result becomes a uniform blur
- pickup has no effect
- paint blooms outward like watercolor

### Oil over wet thick paint

Expected visible result:

- brush pushes ridges
- old color is pulled into ribbons/streaks
- height shifts along stroke direction
- colors can remain partially separated as bristle lanes
- repeated work can muddy the area

Failure signs:

- thick paint behaves like a flat pixel layer
- no height displacement
- color mixing is only a blur filter
- old paint does not carry forward

### Oil dry brush through wet thick paint

Expected visible result:

- brush scrapes across ridge tops
- existing wet paint is dragged into broken streaks
- some valleys remain less disturbed
- color contamination is visible and directional

Failure signs:

- dry brush only lowers opacity
- no ridge awareness
- wet paint is not moved

### Oil blender / no-paint stroke

Expected visible result:

- little/no new color is added
- existing paint moves and mixes
- wet thick paint smears directionally
- color ribbons soften but do not instantly average

Failure signs:

- blender paints with current color
- blender acts like Gaussian blur
- no pickup/smear difference between thin and thick paint

### Oil remains workable

Expected visible result:

- after a delay or later stroke, previous oil is still blendable/pickup-able
- old thick paint can still be softened or moved
- oil does not transition to dry/stable by default

Failure signs:

- oil behaves like acrylic and locks too quickly
- late blending differs only because of alpha stacking

## Acrylic scenarios

### Acrylic on blank canvas — low flow

Expected visible result:

- dry, broken, textured marks
- canvas grain shows through
- light coverage
- edges are more controlled than oil

Failure signs:

- looks like transparent marker
- no dry texture
- low flow still deposits full opaque paint everywhere

### Acrylic on blank canvas — high flow

Expected visible result:

- fast opaque coverage
- confident direct stroke
- texture visible but less broken than low flow
- cleaner/less slippery than oil

Failure signs:

- no difference from oil
- coverage remains too transparent
- flow only changes opacity without material feel

### Acrylic heavy body on blank canvas

Expected visible result:

- raised ridges/bristle grooves
- strong coverage
- height holds shape quickly
- subtle wet sheen while fresh, less sheen after dry

Failure signs:

- high body only darkens color
- ridges smear like oil indefinitely
- no dry/set distinction

### Acrylic over wet thin paint

Expected visible result:

- controlled blend with existing wet color
- new paint mostly remains placeable/direct
- boundary can soften
- less color carry than oil

Failure signs:

- behaves identically to oil
- old color never influences new stroke
- old color dominates too much

### Acrylic over wet thick paint

Expected visible result:

- some smear and pickup
- less creamy movement than oil
- height can be disturbed while fresh
- new paint still feels like it is being placed

Failure signs:

- no interaction with wet thick paint
- behaves exactly like oil
- height moves too much after set time

### Acrylic over tacky paint

Expected visible result:

- brush encounters resistance
- stroke breaks/drags irregularly
- partial pickup only
- rough streaks and torn-looking texture

Failure signs:

- tacky behaves the same as wet
- tacky behaves the same as dry
- no rough drag/breaking

### Acrylic over dry thin paint

Expected visible result:

- clean new layer
- little/no physical mixing
- underlying color only influences if opacity/glaze is low
- edges remain controllable

Failure signs:

- dry paint smears under normal stroke
- dry layer contaminates brush like oil
- new stroke cannot cover cleanly

### Acrylic dry brush over dry thick paint

Expected visible result:

- new paint catches ridge tops/high points
- old paint does not smear
- valleys remain old color
- broken highlight texture is visible
- this should be a hero acrylic behavior

Failure signs:

- old dry paint moves
- paint fills everything uniformly despite low load/flow
- no ridge awareness
- dry brush only lowers opacity

### Acrylic blender over wet acrylic

Expected visible result:

- with little/no new paint, wet acrylic can be softened and moved
- effect is strongest while wet
- effect weakens when tacky
- effect does not physically move dry acrylic

Failure signs:

- blender always works regardless of dry state
- blender acts like blur instead of paint movement
- blender adds unwanted color

### Acrylic wet → tacky → dry lifecycle

Expected visible result:

- wet: blend/smear/pickup allowed
- tacky: rough drag, partial pickup, resistance
- dry: stable layer, no physical mixing

Failure signs:

- all states look the same
- acrylic never dries
- acrylic dries instantly with no workable window
- dry acrylic still behaves like oil

## Oil vs acrylic comparison scenarios

Use the same brush size, same stroke path, same PaintSource, and same existing surface. Only material family changes.

### Same stroke on blank canvas

Oil should look creamier and more blendable.
Acrylic should look more direct and opaque.

### Same stroke over wet thick paint

Oil should smear/pick up more and create richer ribbons.
Acrylic should interact, but remain more controlled and less endlessly workable.

### Same dry brush over dry thick paint

Oil dry thick paint may remain somewhat reworkable if oil is modeled as persistently wet.
Acrylic dry thick paint should stay fixed, with new paint catching ridge tops.

## Acceptance principle

A scenario does not pass because the code is clever.

A scenario passes when the screenshot and debug overlays match the expected user-visible behavior.

Every implemented behavior should answer:

```text
What did the user expect to see?
What did the screenshot show?
Which debug channel explains why?
What regression scenario protects it?
```
