# Reference Image Review Checklist

## Purpose

This checklist ensures every reference image in the Live Materials Reference
Stroke Library is reviewed consistently before approval.

No image should be moved from `pending` to `approved` without passing every
applicable item on this checklist.

## Before reviewing

- [ ] Read the spec file for this reference (`specs/{id}.md`).
- [ ] Read the prompt file for this reference (`prompts/{id}.md`).
- [ ] Confirm the prompt was used as-is (no undocumented prompt changes).
- [ ] Confirm all candidates are saved under `generated/pending/{id}/`.
- [ ] Confirm at least 2 candidates were generated.

## Image content checks

- [ ] **One behavior per image** — the image shows exactly one reference
  behavior, not a combined scene.
- [ ] **No text** — no labels, captions, annotations, or UI text visible.
- [ ] **No logos or watermarks** — no branding, signatures, or generator
  watermarks.
- [ ] **No decorative layout** — no frames, borders, drop shadows, or
  composition effects unrelated to the stroke.
- [ ] **Correct background** — matches the `recommendedBackground` in
  `manifest.json` (pure white or standardized neutral).
- [ ] **Correct format** — matches the `canonicalFormat` in `manifest.json`
  for resolution and aspect ratio.
- [ ] **Stroke type matches** — `single-stroke` references are a single
  continuous mark; `interaction-scene` references show the correct
  interaction setup.

## Visual behavior checks

Compare the candidate against the spec's `expectedVisualBehavior` section:

- [ ] **Primary visual target met** — the most important behavior in
  `visualTargets` is clearly and unambiguously visible.
- [ ] **Secondary visual targets met** — all listed `visualTargets` are
  present.
- [ ] **Material family is distinguishable** — oil looks like oil, acrylic
  looks like acrylic, watercolor looks like watercolor. A viewer unfamiliar
  with the reference ID should be able to identify the material family.
- [ ] **Color behavior correct** — colors match `recommendedColors` guidance;
  no unexpected hue shifts or saturation artifacts.
- [ ] **Stroke direction is correct** — long horizontal stroke for canonical
  stroke references, left-to-right or right-to-left as specified.
- [ ] **Surface interaction correct** — for interaction scenes, the
  stroke-to-surface relationship matches the spec.

## Failure sign checks

Review each `failureSign` from the manifest/spec:

- [ ] **No failure signs present** — none of the listed failure signs are
  visible in the candidate.

## Comparison checks (if `needsSideBySide: true`)

- [ ] **Aspect ratio matches the paired reference**.
- [ ] **Palette matches the paired reference**.
- [ ] **Stroke path/length matches the paired reference**.
- [ ] **Material difference is the only meaningful variable**.

## Technical checks

- [ ] **Resolution is adequate** — no visible pixelation, compression
  artifacts, or blur at expected viewing size.
- [ ] **No AI artifact problems** — no extra fingers, impossible geometry,
  melting, or hallucinated details that would confuse a QA comparison.
- [ ] **Consistent with family** — does not look like a different material
  family's reference with slight modifications.

## Decision

### Approve

All boxes checked. Mark as `approved`:

1. Move the best candidate to `generated/approved/{id}/`.
2. Update `manifest.json`: set `status` to `approved`, set `approvedPath` to
   the new file.
3. Document the approval date and reviewer in manifest notes.

### Reject with notes

One or more boxes not checked:

1. Move all candidates to `generated/rejected/{id}/`.
2. Add a `rejection-notes.md` file under `generated/rejected/{id}/` listing
   what failed and why.
3. Update `manifest.json`: set `status` to `rejected`.
4. If the prompt needs improvement, update the prompt file with lessons
   learned before regenerating.

### Request regeneration

Candidates are close but not quite right:

1. Update the prompt file with refined guidance.
2. Add review notes to the pending folder.
3. Regenerate 2–4 new candidates.
4. Re-run this checklist.

## Post-approval

After an image is approved:

- [ ] `manifest.json` status is `approved`.
- [ ] `approvedPath` points to the correct file.
- [ ] No rejected candidates remain in the `pending` folder.
- [ ] `rejected/` folder has notes for rejected candidates.
- [ ] QA scenarios referencing this reference still pass or have been updated.

## Batch review considerations

When reviewing multiple references in a batch:

- Review all references in the same family together to catch palette/background
  inconsistencies.
- Review comparison pairs together to confirm the only variable is material
  family.
- Flag any reference that looks like it could belong to a different entry
  (misgeneration).
