# Brush Quality Bar

This document defines the acceptance criteria for each starter brush. A brush is not "done" until it meets these criteria.

## Universal Quality Bar

All starter brushes must meet these baseline requirements:

1. **Readability**: The brush stroke must clearly read as the intended medium. A casual viewer should correctly identify "this is a crayon stroke" without being told.
2. **Deterministic**: QA screenshots must be byte-identical across runs when using `?deterministic=1`.
3. **No crash**: The brush must never cause a runtime error in the demo, eval system, or screenshot capture scripts.
4. **Registered**: The brush preset must be registered in the engine and available in the demo brush toolbar.
5. **Documented**: The brush must have a reference prompt and acceptance criteria file in `references/brushes/<brush-id>/`.
6. **QA-capable**: The brush must have a deterministic QA board scenario in `apps/demo/src/qa/starter-brushes/<brush-id>.ts`.
7. **Backward compatible**: Adding the brush must not change the behavior of existing brushes.

## Per-Medium Quality Criteria

### Dry Media

#### Crayon
- Waxy, broken deposit with visible paper tooth.
- Rounded irregular edges.
- Pressure increases density and tooth fill.
- Repeated passes build color.
- Saturated and playful but still realistic.
- **Should NOT look like**: marker, airbrush, or colored pencil.

#### Colored Pencil
- Finer and sharper than crayon.
- Visible directional grain.
- Visible paper tooth.
- Lighter opacity than crayon.
- Pressure increases saturation and tooth fill.
- Repeated passes gradually build richness.
- **Should NOT look like**: waxy, wet, or marker-like.

#### Graphite Pencil
- Grayscale value range.
- Pressure-sensitive darkness.
- Controlled sketch line.
- Visible paper grain.
- Slightly soft edge but not blurry.
- **Should NOT look like**: ink, marker, or airbrush.

#### Chalk / Pastel
- Powdery texture.
- Soft broken edge.
- Dusty buildup.
- Strong tooth interaction.
- Broad expressive texture.
- **Should NOT look like**: wet, glossy, or smooth.

### Watercolor

#### Watercolor Round
- Transparent pigment.
- Soft edge.
- Subtle pooling or darker rim.
- Paper granulation.
- Organic flow variation.
- **Should NOT look like**: airbrush or flat digital opacity.

#### Watercolor Wash
- Broad translucent coverage.
- Smooth but organic wash.
- Subtle paper texture.
- Gentle blooms or pigment variation.
- **Should NOT look like**: a simple transparent rectangle.

### Ink & Marker

#### Ink Pen
- Saturated color.
- Clean stable edge.
- Strong line quality.
- Minimal paper tooth.
- **Should NOT look like**: fuzzy or dry.

#### Marker
- Smooth translucent color.
- Overlapping strokes darken.
- Slightly darker edges.
- Less tooth than watercolor or crayon.
- **Should NOT look like**: powdery or grain-heavy.

### Digital Basics

#### Clean Round
- Predictable default digital brush.
- Clean edge.
- Pressure-sensitive size/opacity.
- No accidental texture.

#### Soft Airbrush
- Smooth falloff.
- Good for shading.
- No hard stamp artifacts.
- No unwanted grain.

#### Flat Brush
- Broad clean shape.
- Useful for blocking color.
- Consistent opacity.
- Controlled edges.

## Quality Scoring

Each brush is scored on three axes during visual review:

| Metric | Range | Meaning |
|--------|-------|---------|
| Medium readability | 1–10 | How clearly does the stroke read as the intended medium? |
| Reference match | 1–10 | How closely does the engine output match the reference image? |
| Usability | 1–10 | Would a user find this brush pleasant and useful? |

### Verdicts

| Verdict | Criteria |
|---------|----------|
| Accepted | All three scores ≥ 7. No must-fix issues. |
| Close | Scores 5–7. Clear what's wrong; one more iteration likely sufficient. |
| Not accepted | Any score < 5. Multiple must-fix issues. Needs significant rework. |

## Acceptance

The initiative is successful when:

1. All 11 hero brushes are represented in production brush presets.
2. Each brush has a reference prompt.
3. Each brush has acceptance criteria.
4. Each hero brush has a deterministic QA scenario or clearly documented reason why it does not yet.
5. Screenshot capture can produce brush QA boards.
6. At least the dry media brushes are visibly distinct:
   - Crayon reads as crayon.
   - Colored Pencil reads as colored pencil.
   - Graphite reads as graphite.
   - Chalk/Pastel reads as chalk or pastel.
7. The implementation does not regress existing watercolor or digital brush behavior.
8. The implementation avoids acrylic/oil complexity.
9. Visual review reports are saved in the repo.
10. The final report clearly states which brushes are fully tuned, which are partially tuned, and which are only scaffolded.
