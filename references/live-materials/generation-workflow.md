# Reference Image Generation Workflow

## Purpose

This document defines the end-to-end process for generating, reviewing, and
approving reference images for the Live Materials Reference Stroke Library.

## Prerequisites

- Read `references/live-materials/README.md`.
- Confirm the reference entry exists in `manifest.json` with status `planned`.
- Read the spec file (`specs/{id}.md`) for expected behavior.
- Read the prompt file (`prompts/{id}.md`) for generation instructions.

## Step 1: Generate candidates

For each planned reference:

1. Open `prompts/{id}.md`.
2. Copy the full prompt text exactly as written.
3. Paste into your image generator (DALL·E, Midjourney, Stable Diffusion, etc.).
4. Generate **2–4 candidates** per reference. Fewer than 2 is insufficient for
   comparison; more than 4 creates unnecessary review burden.
5. Download each candidate in lossless or high-quality format (PNG preferred).

## Step 2: Save pending candidates

1. Create the pending directory if it does not exist:

   ```bash
   mkdir -p references/live-materials/generated/pending/{id}
   ```

2. Save each candidate with a numbered filename:

   ```text
   references/live-materials/generated/pending/{id}/
     {id}-candidate-01.png
     {id}-candidate-02.png
     {id}-candidate-03.png
     {id}-candidate-04.png
   ```

3. Record generation metadata in a `generation-notes.md` file in the same
   directory:

   ```markdown
   # Generation notes for {id}

   - **Date**: YYYY-MM-DD
   - **Generator**: (DALL·E 3 / Midjourney v6 / SDXL / etc.)
   - **Prompt version**: (from prompts/{id}.md, noted if modified)
   - **Candidates generated**: 4
   - **Generator settings**: (any non-default settings)
   - **Notes**: (any observations during generation)
   ```

4. Update `manifest.json`: set `status` to `pending`.

## Step 3: Review against the spec

Use `review-checklist.md` to evaluate each candidate.

Key steps:

1. Read the spec file (`specs/{id}.md`).
2. Open each candidate image.
3. Go through the checklist item by item.
4. Compare candidates against each other.
5. Identify the best candidate (or determine none are acceptable).

## Step 4: Approve the best candidate

If a candidate passes review:

1. Copy the approved candidate to the approved directory:

   ```bash
   mkdir -p references/live-materials/generated/approved/{id}
   cp references/live-materials/generated/pending/{id}/{id}-candidate-NN.png \
      references/live-materials/generated/approved/{id}/{id}.png
   ```

   The approved file should have the canonical name `{id}.png` (not the
   candidate number).

2. Update `manifest.json`:
   - Set `status` to `approved`.
   - Set `approvedPath` to `generated/approved/{id}/{id}.png`.
   - Add `approvedDate` and `reviewer` fields.

3. Move all pending candidates (approved and rejected) out of the pending
   folder.

## Step 5: Move rejected candidates

For every candidate that was not approved:

1. Create the rejected directory:

   ```bash
   mkdir -p references/live-materials/generated/rejected/{id}
   ```

2. Move rejected candidates:

   ```bash
   mv references/live-materials/generated/pending/{id}/{id}-candidate-NN.png \
      references/live-materials/generated/rejected/{id}/
   ```

3. Create `rejection-notes.md` for each rejected candidate explaining why it
   was rejected:

   ```markdown
   # Rejection notes for {id}-candidate-NN

   - **Date**: YYYY-MM-DD
   - **Reviewer**: Name
   - **Reason**: (which checklist items failed)
   - **Details**: (specific visual issues)
   - **Recommendation**: (prompt changes or retry with different generator)
   ```

4. Clean up: remove the now-empty `pending/{id}/` directory.

## Step 6: If no candidate passes

If none of the 2–4 candidates pass review:

1. Document the failure in all rejection notes.
2. Review the prompt in `prompts/{id}.md` — was it too vague, inconsistent,
   or missing key constraints?
3. Update the prompt file with lessons learned.
4. Update `manifest.json`: keep `status` as `planned` or set to `needs-prompt-revision`.
5. Generate a new batch of 2–4 candidates with the revised prompt.
6. Repeat the review process.

## Generator guidance

### Recommended generators

| Generator | Best for |
| --- | --- |
| DALL·E 3 | Photorealistic paint strokes, strong material understanding, consistent backgrounds. |
| Midjourney v6+ | Artistic paint quality, rich texture, painterly feel. |
| SDXL / Stable Diffusion | Open-source, reproducible, controllable via ControlNet. |

### Generator-specific tips

**DALL·E 3**:
- Be explicit about "no text" and "pure white background."
- Use "photorealistic" or "hyperrealistic" for oil/acrylic references.
- Avoid asking for labels or comparisons in the same image.

**Midjourney**:
- Add `--no text, letters, watermark, signature, logo, frame, border, UI`
  parameters.
- Use `--style raw` for less artistic interpretation.
- Use `--ar` for specific aspect ratios.

**Stable Diffusion**:
- Use negative prompts aggressively: "text, watermark, logo, signature,
  frame, border, UI, label, caption."
- Prefer deterministic seeds for reproducible generation.
- Use ControlNet for consistent stroke positioning if needed.

## Workflow diagram

```text
┌──────────────────────┐
│ manifest: planned    │
└────────┬─────────────┘
         ▼
┌──────────────────────┐
│ generate 2–4         │
│ candidates           │
└────────┬─────────────┘
         ▼
┌──────────────────────┐
│ save to pending/{id} │
│ manifest: pending    │
└────────┬─────────────┘
         ▼
┌──────────────────────┐
│ review against spec  │
└────────┬─────────────┘
         ▼
    ┌────┴────┐
    │  pass?  │
    └────┬────┘
     yes │     no
         │      │
         ▼      ▼
┌────────────┐  ┌───────────────────┐
│ approve    │  │ all fail?         │
│ move to    │  │ revise prompt     │
│ approved/  │  │ regenerate        │
│ manifest:  │  └───────────────────┘
│ approved   │
└────────────┘
         │
         ▼
┌────────────────────────┐
│ move rejected to       │
│ rejected/{id}/         │
│ clean up pending/      │
└────────────────────────┘
```

## What NOT to do

- Do not skip spec review before approving.
- Do not approve images without going through the checklist.
- Do not leave candidates in `pending/` after a decision is made.
- Do not modify the prompt without updating the prompt markdown file.
- Do not use different prompts for different candidates in the same batch.
- Do not combine multiple reference behaviors into one generation.
- Do not approve images that show failure signs listed in the spec.
- Do not commit generated images without explicit approval.
