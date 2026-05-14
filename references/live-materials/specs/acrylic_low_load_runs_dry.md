# Acrylic Low Load Runs Dry

## Reference ID

`acrylic_low_load_runs_dry`

## Metadata

- **Family**: acrylic
- **Category**: load
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for acrylic paint that runs out over distance.

## Expected Visual Behavior

Scratchy, broken stroke that visibly runs out of paint. Strong canvas tooth is revealed as the paint depletes. Dry brush effect at the stroke tail with skipping/broken contact. Paint starts with solid coverage then fragments into dry texture. More scratchy and less creamy than oil running dry.

## What To Look For

1. Scratchy broken texture
2. Canvas tooth increasingly visible
3. Dry brush skipping at tail
4. Solid-to-fragmented transition

## Failure Signs

1. Stroke is uniform throughout
2. Runs out instantly at start
3. Tail texture is identical to oil dry tail
4. Load reduction only reduces opacity

## Related QA / Production Scenarios

- `acrylic-low-load-runs-dry`

## Review Checklist

- [ ] Scratchy broken stroke
- [ ] Canvas tooth prominent at tail
- [ ] Dry brush effect at tail
- [ ] Distinct from oil dry tail

## Approval Criteria

- [ ] Depletion is clearly visible
- [ ] Tail is scratchy and broken
- [ ] Canvas tooth exposed at tail
- [ ] Different character from oil dry scumble
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/acrylic_low_load_runs_dry.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/acrylic_low_load_runs_dry/`.
- Rejected images go to `generated/rejected/acrylic_low_load_runs_dry/` with notes.
