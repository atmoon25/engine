# Watercolor Wet Into Wet

## Reference ID

`watercolor_wet_into_wet`

## Metadata

- **Family**: watercolor
- **Category**: surface-interaction
- **Status**: planned
- **Canonical format**: png-1024x256 (or 1024x512 for square-ish references)

## Purpose

Establish the canonical visual target for watercolor wet-into-wet technique.

## Expected Visual Behavior

Two colors (blue and pink) applied wet-into-wet on watercolor paper. Soft bleeding edges where colors meet. Pigment diffusion through wet paper. Colors gently intermingle with no hard boundary. Violet tones where colors mix. Edges are soft and organic.

## What To Look For

1. Soft bleeding color boundary
2. Pigment diffusion visible
3. Color intermingling
4. Violet mixing tones

## Failure Signs

1. Edges are hard and defined
2. Colors do not bleed into each other
3. Looks like two separate strokes overlapped
4. No diffusion gradient visible

## Related QA / Production Scenarios

- `watercolor-wet-into-wet`

## Review Checklist

- [ ] Soft bleeding edges
- [ ] Colors intermingle
- [ ] Diffusion gradient
- [ ] No hard boundary

## Approval Criteria

- [ ] Colors bleed into each other softly
- [ ] Visible pigment diffusion at boundary
- [ ] Violet mixing tones present
- [ ] No hard line between colors
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/watercolor_wet_into_wet.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/watercolor_wet_into_wet/`.
- Rejected images go to `generated/rejected/watercolor_wet_into_wet/` with notes.
