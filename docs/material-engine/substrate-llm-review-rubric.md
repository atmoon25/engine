# Substrate LLM / Vision Review Rubric

## Purpose

This rubric is used by GPT-5.5 or another vision-capable reviewer to inspect substrate QA screenshots and judge output quality. This is a manual review process (not automated vision scoring).

## Automated Vision Scoring

Automated vision-model scoring is NOT implemented in Phase 3. Phase 3 produces artifacts and rubrics that can be manually reviewed by GPT-5.5/vision reviewers through the normal Hermes → Codex loop during Phase 4 approval.

## Review Prompt

When reviewing a substrate QA screenshot, apply this prompt:

"Inspect the screenshot for scenario '{scenarioTitle}'. The scenario target is '{surface}' surface, '{debugChannel}' debug channel.

Expected qualities:
{expected}

Failure signs:
{failureSigns}

Review the following dimensions:
1. VISIBLE TILING: Are there repeating patterns or grid artifacts? (automatically checked by grid autocorrelation metric)
2. SEAM ENERGY: Are edges between tile boundaries visible? (automatically checked by seam energy metric)
3. PAPER/CANVAS REALISM: Does the surface look like real paper/canvas?
4. PIXELATION: Is there pixelation or blur at 100% zoom?
5. NOISE QUALITY: Does the texture look like natural variation or computer noise?
6. BEAUTY MODE TASTEFULNESS: (beauty channel only) Is the visual appearance tasteful and natural?
7. DEBUG CHANNEL INFORMATIVENESS: (debug channels only) Does the channel reveal meaningful surface data?

Metrics (if available):
{metrics}

Rate each dimension as pass/warning/fail. Then give an overall verdict of pass/warning/fail."

## Verdict Recording

Record the LLM verdict in:
- Scenario report's llmReviewStatus field
- Overall reviewerVerdict field
