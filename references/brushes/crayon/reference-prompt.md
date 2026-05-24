# Crayon — Reference Image Prompt

## Purpose

Generate a canonical AI reference image of a real crayon stroke. This image
establishes the visual target for the engine's crayon brush preset.

## Settings

- **Model:** Any model capable of photorealistic crayon strokes (SDXL, Flux,
  DALL-E 3, Midjourney, etc.)
- **Aspect ratio:** 3:1 landscape (e.g., 1536×512 px)
- **Background:** Pure white (#FFFFFF), no texture, no gradient
- **Output format:** PNG

## Composition Rules

1. **Single stroke only** — one horizontal stroke, centered in the frame,
   drawn left-to-right. Do NOT include text, labels, UI elements, hands,
   crayon stick, paper edges, or decorative elements.

2. **Stroke appearance:**
   - Medium pressure — not the lightest touch nor the heaviest pressing
   - Slightly irregular edges — the stroke should not be a perfect rectangle
   - Visible paper tooth — the white of the paper peeks through in a fine
     uneven pattern
   - Directional wax-streak striation — the stroke has thin parallel
     lighter/darker bands running along the direction of motion (left-to-right)
   - Slightly denser color at the start and end of the stroke where the
     crayon paused (pressure buildup)
   - Faint scattered wax crumbs / loose pigment near the stroke edges

3. **Color:** Crayola-style saturated blue (approximately #2255CC) or any
   primary colour that reads clearly as crayon. Avoid pastels, avoid black.

4. **Lighting / surface:**
   - Flat diffuse lighting — no dramatic shadows
   - The crayon deposit should look matte (waxy but not glossy)
   - Paper should read as standard white drawing paper with visible tooth
     (not smooth printer paper, not canvas)

## Anti-features (what to avoid)

- Do NOT show a crayon stick, hand, or any object — stroke only
- Do NOT add text, letters, numbers, or labels
- Do NOT use a coloured background
- Do NOT make the stroke look like a marker, airbrush, pencil, or chalk
- Do NOT make the edges perfectly clean / aliased
- Do NOT add watercolour bloom, bleeding, or wet-paint effects
- Do NOT make the surface glossy or reflective

## Output Expectations

The image will be stored as:

```
references/brushes/crayon/reference.png
```

It will be compared side-by-side with engine-generated QA screenshots during
visual review.
