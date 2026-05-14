# Live Materials Reference Stroke Library

## What this is

A curated, version-controlled reference image library for Live Material brush
behaviors: oil, acrylic, watercolor, and material comparisons.

These references serve as visual targets for:

- Live Material QA scenarios
- Production engine development
- AI visual QA comparisons
- Phase gate acceptance

## How to use

### As a reviewer

1. Open `manifest.json` to see all reference entries and their status.
2. Read the spec in `specs/{id}.md` for expected behavior and acceptance criteria.
3. Review pending candidates in `generated/pending/{id}/`.
4. Use `review-checklist.md` to evaluate each candidate.
5. Approve or reject with notes.

### As a generator

1. Read `generation-workflow.md` for the full process.
2. Copy the prompt from `prompts/{id}.md`.
3. Paste into an image generator (DALL·E, Midjourney, Stable Diffusion, etc.).
4. Save outputs under `generated/pending/{id}/`.
5. Do not move to `approved/` without explicit reviewer approval.

### As a developer

1. Reference approved images as visual targets for QA scenarios.
2. Compare QA scenario screenshots against approved reference images.
3. Use `manifest.json` to find `relatedQA` scenarios for each reference.
4. Do not copy reference images into engine code; reference by path/id only.

## Structure

```text
references/live-materials/
  README.md
  manifest.json
  review-checklist.md
  generation-workflow.md
  prompts/           ← paste-ready image-generation prompts
  specs/             ← per-reference specs and acceptance criteria
  generated/
    pending/         ← awaiting review
    approved/        ← canonical references
    rejected/        ← rejected with notes
```

## Manifest schema

Each entry in `manifest.json` includes:

| Field | Description |
| --- | --- |
| `id` | Unique reference identifier (snake_case). |
| `family` | Material family: `oil`, `acrylic`, `watercolor`, or `comparison`. |
| `category` | Behavior category (e.g., `blank-deposit`, `load`, `body-height`, `surface-interaction`). |
| `status` | `planned`, `pending`, `approved`, or `rejected`. |
| `canonicalFormat` | Expected output format (e.g., `png-1024x256`). |
| `promptPath` | Path to the generation prompt markdown file. |
| `specPath` | Path to the spec markdown file. |
| `approvedPath` | Path to approved image (set after approval). |
| `relatedQA` | List of QA scenario IDs this reference maps to. |
| `visualTargets` | List of key visual behaviors this reference must show. |
| `failureSigns` | Signs that a candidate image fails the spec. |
| `recommendedBackground` | Background color/description for generation. |
| `recommendedColors` | Palette guidance for generation. |
| `needsSurfaceTexture` | Whether a surface texture variant is needed. |
| `strokeType` | `single-stroke` or `interaction-scene`. |
| `needsSideBySide` | Whether this reference should be compared side-by-side with another. |

## Current status

All Tier 1 entries are in `planned` status. No images have been generated or
approved yet. Generation and approval will happen in a follow-up PR.

## Rules

- One behavior per image.
- No text, labels, UI, logos, or decorative layout in images.
- Pure white or standardized neutral background.
- Long horizontal stroke for canonical stroke references.
- Same aspect ratio for comparable references.
- Fixed palette where possible.
- Metadata lives outside the image (in manifest and spec files).
- Every reference maps to QA scenarios or production tests.
- Generated images start as pending; never auto-approved.
