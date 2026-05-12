# Live Materials Phase Gates + Review Checklist

## Purpose

This document exists to prevent AI-builder drift.

The Live Materials work should move through narrow, reviewable phases. Each phase must produce visible evidence before the next phase begins.

The builder should not treat the Live Materials docs as permission to implement a full oil/acrylic renderer in one pass.

## Core rule

```text
One phase. One visible behavior family. Screenshots before expansion.
```

If a phase does not have a passing screenshot/debug result, later phases should not start.

## Required phase sequence

### Phase 1 — QA infrastructure only

Goal: make the Live Material QA system real.

Allowed:

- scenario registry
- scenario types
- browser global
- demo Live Material QA tab
- placeholder debug panels
- screenshot capture script
- structured result packets
- `not_implemented` scenario states

Not allowed:

- final oil simulation
- final acrylic simulation
- new broad material renderer architecture
- changes to PaintSource semantics
- changes to watercolor behavior unless needed to avoid compile breakage

Acceptance:

```text
[ ] Live Material QA tab exists.
[ ] Scenario registry includes initial oil/acrylic/comparison scenario ids.
[ ] Each scenario has expected UX, failure signs, setup, required debug views.
[ ] window.__LIVE_MATERIAL_QA__.listScenarios() works.
[ ] window.__LIVE_MATERIAL_QA__.runScenario(id) returns a structured result.
[ ] runAll works and does not throw.
[ ] Not-yet-implemented scenarios render/status clearly as not_implemented.
[ ] Capture script creates screenshot/diagnostic artifacts.
[ ] Existing tests/QA paths still pass.
```

Review question:

> Did this PR create the runway, or did it sneak in material behavior before the runway exists?

---

### Phase 2 — Blank canvas deposit

Goal: prove basic low/high flow and low/high load behavior on blank canvas.

Allowed:

- simple oil/acrylic deposit params
- blank canvas scenarios
- flow/load screenshots
- coverage/height debug placeholders or first real debug channels

Not allowed:

- pickup
- smear
- wet/tacky/dry lifecycle
- dry brush over ridges
- combined PaintSource boss fights

Acceptance:

```text
[ ] Acrylic low flow shows dry/broken/textured deposit.
[ ] Acrylic high flow shows fast opaque coverage.
[ ] Oil low flow shows thin soft deposit.
[ ] Oil high flow shows richer creamy deposit.
[ ] Low load runs dry over distance.
[ ] High load sustains longer.
[ ] Flow and load are visually distinct.
[ ] Flow/load comparisons keep brush texture and canvas/surface texture fixed unless texture is the scenario variable.
```

Review question:

> Can a screenshot prove that flow and load mean different things?

---

### Phase 3 — Body, height, and lighting

Goal: make paint visibly dimensional.

Allowed:

- height/buildup buffers or equivalent material state
- normal/lighting derivation
- low/medium/high body scenarios
- height/normal/lit-composite debug views

Not allowed:

- complex pickup/smear interactions
- wet/tacky/dry lifecycle
- combined scenarios

Acceptance:

```text
[ ] Low body is mostly flat.
[ ] Medium body shows subtle bristle relief.
[ ] High body shows ridges/grooves.
[ ] Highlights/shadows correspond to height/normal.
[ ] Stroke direction influences ridge direction.
[ ] Body is not just opacity/darkness.
```

Review question:

> If we hide color and only look at height/normal, does the relief explain the final image?

---

### Phase 4 — Oil surface interaction

Goal: make oil feel wet, creamy, and reworkable.

Allowed:

- oil pickup
- oil smear/push
- oil blender/no-paint mode
- wet thin/thick oil surface scenarios
- pickup/height/wetness debug views

Not allowed:

- acrylic lifecycle work
- combined oil/acrylic boss fights
- broad rewrite of watercolor

Acceptance:

```text
[ ] Oil over wet thin paint mixes locally.
[ ] Oil over wet thick paint smears height and color directionally.
[ ] High pickup carries old color forward.
[ ] Oil blender moves existing paint with little/no new color.
[ ] Oil remains workable by default.
[ ] Oil does not bloom like watercolor.
```

Review question:

> Does oil look like material being pushed around, not pixels being blurred?

---

### Phase 5 — Acrylic surface interaction and lifecycle

Goal: make acrylic meaningfully different from oil.

Allowed:

- acrylic wet/tacky/dry states
- acrylic dry-layer stability
- acrylic dry brush over dry thick paint
- acrylic blender while wet
- tackiness/dryness debug views

Not allowed:

- oil behavior regressions
- combined boss fights before core states pass

Acceptance:

```text
[ ] Wet acrylic blends somewhat.
[ ] Tacky acrylic drags/breaks/resists.
[ ] Dry acrylic does not physically smear.
[ ] Dry thin acrylic accepts clean new layers.
[ ] Dry thick acrylic catches ridge tops with dry brush.
[ ] Acrylic is visibly different from oil under the same scenario.
```

Review question:

> Can screenshots show wet, tacky, and dry acrylic as three different material states?

---

### Phase 6 — Oil vs acrylic comparisons

Goal: prove the two material families have distinct identities.

Allowed:

- side-by-side comparison scenarios
- same PaintSource/stroke/surface with only material changed
- tuning defaults

Acceptance:

```text
[ ] Oil is creamier and more reworkable.
[ ] Acrylic is more direct and layer-friendly.
[ ] Oil over wet thick paint smears/ribbons more.
[ ] Acrylic over dry thick paint catches ridges without moving old paint.
[ ] Same property names do not create identical visual behavior across both families.
```

Review question:

> If labels were removed, could a human tell which side is oil and which side is acrylic?

---

### Phase 7 — Combined boss fights

Goal: prove material behavior composes with existing engine systems.

Allowed:

- PaintSource gradients/patterns through live materials
- constraints/region clipping
- texture + material + height
- undo/redo material-state checks
- preview/final parity checks

Acceptance:

```text
[ ] PaintSource still controls incoming color/content.
[ ] Brush texture still controls contact/deposit only.
[ ] Canvas/surface texture is document/layer scoped and configurable separately from brush texture.
[ ] Material behavior controls interaction.
[ ] Constraint clips output.
[ ] Preview/final parity holds.
[ ] Undo/redo restores visible pixels and material state.
```

Review question:

> Did the material system compose with the pipeline, or did it bypass it?

## PR review checklist

Every Live Material PR should answer these questions in the description.

```text
[ ] Which phase is this PR in?
[ ] Which scenario ids changed or were added?
[ ] Which expected UX text is this PR trying to satisfy?
[ ] What screenshots/debug views were captured?
[ ] Which adjacent regression scenarios were run?
[ ] What behavior is explicitly not implemented yet?
[ ] Did PaintSource semantics remain unchanged?
[ ] Did brush texture remain coverage/deposit-only?
[ ] Did preview/final parity remain intact?
[ ] Did unsupported behavior reject or report clearly?
```

## Required evidence packet

For each scenario the PR claims to improve, include:

```text
Scenario id:
Expected UX:
Before screenshot:
After screenshot:
Debug overlays:
Observed result:
Status: pass | warning | fail | not_implemented
Adjacent regressions run:
Next action:
```

If screenshots are not possible, the PR must explain why and should usually remain infrastructure-only or draft.

## Drift red flags

Request changes if any of these appear:

- AI implements multiple phases at once.
- Oil and acrylic become visually identical.
- Flow/load/body/opacity collapse into the same control.
- Body only changes opacity/darkness.
- Height exists in debug but not final lighting.
- Smear is implemented as simple blur.
- Pickup has no directionality.
- Acrylic dry paint smears like oil.
- Oil dries like acrylic by default.
- Brush texture changes color.
- PaintSource gradients collapse to a representative solid color.
- Unsupported behavior silently falls back.
- Tests assert data structure existence but not visible behavior.
- PR lacks screenshot/debug evidence for visual claims.

## Reviewer stance

Prefer a smaller PR that proves one behavior over a broad PR that claims to implement many.

When in doubt, ask for:

```text
one scenario
one screenshot
one debug overlay
one acceptance claim
```
