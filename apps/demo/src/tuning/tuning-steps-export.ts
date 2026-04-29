/**
 * Phase 4 — Final review / export. Single step that summarizes the
 * session and provides export buttons. The step page renders a
 * dedicated `ExportPanel` instead of the standard control / QA
 * template.
 */

import type { TuningStep } from './tuning-types.js'

export const STEPS_PHASE_EXPORT: readonly TuningStep[] = [
  {
    id: 'final-review-export',
    phase: 'export',
    title: 'Final review / export',
    stage: 'combined',
    summary:
      'Review every step status, every QA result, every saved variant, and export a Codex-ready handoff.',
    whyItMatters:
      'The handoff is the whole point of the wizard. Without a precise export, the tuning work is lost on session reset.',
    whatToLookFor: [
      'All step statuses match your intent',
      'No stale notes from earlier work',
      'Combined-test results are clearly captured',
    ],
    idealResult: [
      'JSON / Codex / bug-report exports copy successfully',
      'Saved variant survives reload',
    ],
    commonProblems: [
      'Forgot to mark combined steps pass / fail',
      'Notes still reference stale session',
    ],
    controlGroups: [],
    scenarios: [],
    qaChecks: [],
    debugOverlays: [],
  },
]
