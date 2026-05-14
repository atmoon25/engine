# Acrylic Wet Tacky Dry Lifecycle

## Reference ID

`acrylic_wet_tacky_dry_lifecycle`

## Metadata

- **Family**: acrylic
- **Category**: drying-lifecycle
- **Status**: planned
- **Canonical format**: png-1024x256 (or 1024x512 for square-ish references)

## Purpose

Establish the canonical visual target for the three acrylic lifecycle states — wet, tacky, and dry — shown side by side.

## Expected Visual Behavior

Three adjacent patches of the same cad red acrylic paint. Wet (left): fresh sheen, slight gloss, blendable look. Tacky (center): matte surface, no gloss, grippy appearance, rougher texture. Dry (right): fully matte, set and stable, slightly duller color. All three states are clearly distinguishable.

## What To Look For

1. Wet: gloss and sheen
2. Tacky: matte and grippy
3. Dry: fully set and stable
4. Three visually distinct states

## Failure Signs

1. All three states look identical
2. Wet and tacky are indistinguishable
3. Tacky and dry are indistinguishable
4. No dry state visible

## Related QA / Production Scenarios

- `acrylic-wet-tacky-dry-lifecycle`

## Review Checklist

- [ ] Wet state has sheen
- [ ] Tacky state is matte with grip feel
- [ ] Dry state is fully set
- [ ] All three clearly distinguishable

## Approval Criteria

- [ ] Three distinct visual states are present
- [ ] Wet has visible gloss/sheen
- [ ] Tacky is clearly matte and grippy-looking
- [ ] Dry is clearly set and stable
- [ ] Same color across all three for valid comparison
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/acrylic_wet_tacky_dry_lifecycle.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/acrylic_wet_tacky_dry_lifecycle/`.
- Rejected images go to `generated/rejected/acrylic_wet_tacky_dry_lifecycle/` with notes.
