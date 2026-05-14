# Oil Low Load Runs Dry

## Reference ID

`oil_low_load_runs_dry`

## Metadata

- **Family**: oil
- **Category**: load
- **Status**: planned
- **Canonical format**: png-1024x256

## Purpose

Establish the canonical visual target for oil paint that runs out over distance. This proves load and flow are distinct controls.

## Expected Visual Behavior

Strong paint presence and body at stroke start (left side) that visibly depletes to dry scumble at the tail (right side). The transition is gradual and natural. Canvas tooth becomes increasingly prominent as paint runs out. The tail shows broken, skipping texture characteristic of oil running dry.

## What To Look For

1. Strong start with full paint body
2. Gradual depletion over distance
3. Dry scumble at stroke tail
4. Increasing canvas visibility toward tail

## Failure Signs

1. Stroke is uniform throughout
2. Paint never appears to deplete
3. Tail looks identical to start
4. Load reduction only changes opacity without texture change

## Related QA / Production Scenarios

- `oil-low-load-runs-dry`

## Review Checklist

- [ ] Strong paint at stroke start
- [ ] Gradual depletion over distance
- [ ] Dry scumble texture at tail
- [ ] Canvas tooth increases toward tail

## Approval Criteria

- [ ] Left-to-right depletion is clearly visible
- [ ] Tail is distinctly dry and broken
- [ ] Transition is gradual and natural
- [ ] Not just an opacity gradient
- [ ] No text, logos, or artifacts

## Notes

- Prompt file: `prompts/oil_low_load_runs_dry.md`
- Generate 2–4 candidates per reference.
- Review using `review-checklist.md`.
- Do not approve automatically. Every image must pass explicit human review.
- Approved images go to `generated/approved/oil_low_load_runs_dry/`.
- Rejected images go to `generated/rejected/oil_low_load_runs_dry/` with notes.
