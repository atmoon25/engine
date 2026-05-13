# Acrylic Dry Brush Over Dry Thick

## Reference ID

`acrylic_dry_brush_over_dry_thick`

## Metadata

- **Family**: acrylic
- **Category**: surface-interaction
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for the hero acrylic behavior — dry brush catching only ridge tops on dry thick paint.

## Expected Visual Behavior

A very dry white brush dragged across dry thick blue acrylic with impasto ridges. White paint catches ONLY on ridge tops and high points. Valleys remain untouched blue. Old blue paint does not move or reactivate. Broken white highlights on ridge crests. Beautiful contrast between white peaks and blue troughs.

## What To Look For

1. White on ridge tops only
2. Blue valleys untouched
3. No paint movement
4. Broken highlight texture on crests

## Failure Signs

1. Old dry paint moves under dry brush
2. Paint fills valleys uniformly
3. No ridge awareness
4. Dry brush only lowers opacity without topography response

## Related QA / Production Scenarios

- `acrylic-dry-brush-over-dry-thick`

## Review Checklist

- [ ] Ridge tops only catching
- [ ] Valleys untouched
- [ ] No paint disturbance
- [ ] Hero acrylic behavior achieved

## Approval Criteria

- [ ] White is visible only on ridge tops
- [ ] Blue valleys are pristine and untouched
- [ ] No smear or reactivation of dry paint
- [ ] This is the definitive acrylic hero behavior
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/acrylic_dry_brush_over_dry_thick.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/acrylic_dry_brush_over_dry_thick/`.
- Rejected images go to `generated/rejected/acrylic_dry_brush_over_dry_thick/` with notes.
