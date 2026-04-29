/**
 * Engine Tuning Wizard — export builders.
 *
 * Pure functions that turn a `TuningSessionState` plus the static
 * step / scenario registries into report strings (JSON, Codex prompt,
 * bug report). Pure → unit-testable, no DOM.
 */

import {
  PIPELINE_STAGE_LABELS, TUNING_PHASE_LABELS, TUNING_STATUS_LABELS,
  type QaCheckResult, type TuningScenario, type TuningSessionState,
  type TuningStatus, type TuningStep,
} from './tuning-types.js'

export type TuningExportContext = {
  readonly steps: readonly TuningStep[]
  readonly scenarios: readonly TuningScenario[]
  readonly state: TuningSessionState
  readonly buildInfo?: TuningBuildInfo
}

export type TuningBuildInfo = {
  readonly route?: string
  readonly userAgent?: string
  readonly timestamp?: string
}

const stepStatus = (state: TuningSessionState, stepId: string): TuningStatus =>
  state.stepStatuses[stepId] ?? 'not_started'

const isFailureStatus = (status: TuningStatus): boolean =>
  status === 'failed' || status === 'warning' || status === 'needs_revisit'

const isFailureQa = (result: QaCheckResult): boolean =>
  result === 'fail' || result === 'warning'

/**
 * Full structured JSON report. The shape is intentionally flat so a
 * downstream Codex prompt can `JSON.parse` it without needing to know
 * the wizard's internal type names.
 */
export const buildJsonReport = (ctx: TuningExportContext): unknown => {
  const { state, steps, scenarios, buildInfo } = ctx
  const stepEntries = steps.map(step => {
    const status = stepStatus(state, step.id)
    const qaResultsForStep = state.qaResults[step.id] ?? {}
    return {
      id: step.id,
      phase: step.phase,
      title: step.title,
      stage: step.stage,
      status,
      statusLabel: TUNING_STATUS_LABELS[status],
      note: state.notes[step.id] ?? '',
      qaChecks: step.qaChecks.map(check => ({
        id: check.id,
        label: check.label,
        result: qaResultsForStep[check.id] ?? 'unchecked',
      })),
      scenarios: step.scenarios,
      debugOverlays: step.debugOverlays.map(o => ({
        id: o.id,
        label: o.label,
        wired: o.wired ?? false,
        enabled: state.enabledOverlays[o.id] === true,
      })),
    }
  })
  const scenarioEntries = scenarios.map(scenario => {
    const result = state.scenarioResults[scenario.id]
    return {
      id: scenario.id,
      title: scenario.title,
      category: scenario.category,
      systemsCovered: scenario.systemsCovered,
      status: result?.status ?? 'unchecked',
      ...(result?.notes ? { notes: result.notes } : {}),
      ...(result?.recordedAt ? { recordedAt: result.recordedAt } : {}),
    }
  })
  return {
    sessionVersion: state.version,
    generatedAt: buildInfo?.timestamp ?? new Date().toISOString(),
    activeStepId: state.activeStepId,
    tunedConfig: state.tunedConfig,
    steps: stepEntries,
    scenarios: scenarioEntries,
    savedVariants: state.savedVariants,
    environment: {
      userAgent: buildInfo?.userAgent ?? null,
      route: buildInfo?.route ?? null,
    },
  }
}

export const buildJsonReportString = (ctx: TuningExportContext): string =>
  JSON.stringify(buildJsonReport(ctx), null, 2)

/**
 * Codex-ready prompt. Designer copies this from the wizard, pastes
 * into Codex Web. Includes tuned config, step statuses, combined-test
 * statuses, and notes — plus the standard command suite.
 */
export const buildCodexPrompt = (ctx: TuningExportContext): string => {
  const { state, steps, scenarios } = ctx
  const lines: string[] = []
  lines.push('I tuned the engine in the Vercel Engine Tuning Wizard.')
  lines.push('Please apply the following changes / investigate the following issues.')
  lines.push('')

  const failedSteps = steps.filter(s => isFailureStatus(stepStatus(state, s.id)))
  const passedSteps = steps.filter(s => stepStatus(state, s.id) === 'passed' || stepStatus(state, s.id) === 'complete')

  lines.push('## Summary')
  lines.push(`- Steps passed: ${passedSteps.length} / ${steps.length}`)
  lines.push(`- Steps needing attention: ${failedSteps.length}`)
  if (failedSteps.length > 0) {
    for (const s of failedSteps) {
      lines.push(`  - [${TUNING_STATUS_LABELS[stepStatus(state, s.id)]}] ${s.title} (${PIPELINE_STAGE_LABELS[s.stage]})`)
    }
  }
  lines.push('')

  lines.push('## Tuned config')
  lines.push('```json')
  lines.push(JSON.stringify(state.tunedConfig, null, 2))
  lines.push('```')
  lines.push('')

  lines.push('## Step statuses')
  for (const phase of ['individual', 'interaction', 'combined', 'export'] as const) {
    const phaseSteps = steps.filter(s => s.phase === phase)
    if (phaseSteps.length === 0) continue
    lines.push(`### ${TUNING_PHASE_LABELS[phase]}`)
    for (const step of phaseSteps) {
      const status = stepStatus(state, step.id)
      lines.push(`- ${step.title} — **${TUNING_STATUS_LABELS[status]}**`)
      const note = state.notes[step.id]
      if (note && note.trim().length > 0) {
        lines.push(`    - notes: ${note.trim().replace(/\n/g, ' ')}`)
      }
      const qaResultsForStep = state.qaResults[step.id] ?? {}
      const failedChecks = step.qaChecks.filter(c =>
        isFailureQa(qaResultsForStep[c.id] ?? 'unchecked'),
      )
      for (const c of failedChecks) {
        lines.push(`    - QA fail: ${c.label} (${qaResultsForStep[c.id]})`)
      }
    }
    lines.push('')
  }

  lines.push('## Combined QA')
  for (const scenario of scenarios) {
    const result = state.scenarioResults[scenario.id]
    const status = result?.status ?? 'unchecked'
    if (status === 'unchecked') continue
    lines.push(`- [${status}] ${scenario.title}`)
    if (result?.notes && result.notes.trim().length > 0) {
      lines.push(`    - ${result.notes.trim().replace(/\n/g, ' ')}`)
    }
  }
  lines.push('')

  lines.push('## Notes')
  for (const step of steps) {
    const note = state.notes[step.id]
    if (note && note.trim().length > 0) {
      lines.push(`- ${step.title}: ${note.trim().replace(/\n/g, ' ')}`)
    }
  }
  lines.push('')

  lines.push('Please update the relevant demo presets/docs/tests and run the standard suite:')
  lines.push('```sh')
  lines.push('pnpm install')
  lines.push('pnpm run build')
  lines.push('pnpm run test')
  lines.push('pnpm run typecheck')
  lines.push('pnpm --filter @drawtopia/engine-demo run build')
  lines.push('```')

  return lines.join('\n')
}

/**
 * Bug / debug report — focused on warning + failed scenarios and
 * steps. Each entry follows a fixed template so Codex can parse the
 * paste into individual investigation tasks.
 */
export const buildBugReport = (ctx: TuningExportContext): string => {
  const { state, steps, scenarios } = ctx
  const lines: string[] = []
  lines.push('# Engine Tuning Wizard — bug / debug report')
  lines.push('')
  lines.push(`Generated: ${new Date().toISOString()}`)
  lines.push('')

  const failedSteps = steps.filter(s => isFailureStatus(stepStatus(state, s.id)))
  const failedScenarios = scenarios.filter(sc => {
    const r = state.scenarioResults[sc.id]
    return r ? (r.status === 'fail' || r.status === 'warning') : false
  })

  if (failedSteps.length === 0 && failedScenarios.length === 0) {
    lines.push('_No failed or warning items recorded._')
    return lines.join('\n')
  }

  if (failedScenarios.length > 0) {
    lines.push('## Failed / warning scenarios')
    for (const scenario of failedScenarios) {
      const r = state.scenarioResults[scenario.id]
      lines.push('')
      lines.push(`### ${scenario.title} (${r?.status ?? 'unchecked'})`)
      lines.push(`- **Scenario id**: \`${scenario.id}\``)
      lines.push(`- **Systems covered**: ${scenario.systemsCovered.join(', ')}`)
      lines.push(`- **Expected**:`)
      for (const e of scenario.expectedBehavior) lines.push(`  - ${e}`)
      lines.push(`- **Common failure signs**:`)
      for (const e of scenario.failureSigns) lines.push(`  - ${e}`)
      lines.push(`- **Recommended overlays**: ${scenario.recommendedOverlays.join(', ') || '_none_'}`)
      lines.push(`- **User notes**: ${(r?.notes ?? '').trim() || '_(none)_'}`)
      lines.push(`- **Exact config**: \`${JSON.stringify(state.tunedConfig)}\``)
      lines.push(`- **Repro steps**: open the Engine Tuning Wizard, run scenario \`${scenario.id}\` and observe.`)
    }
    lines.push('')
  }

  if (failedSteps.length > 0) {
    lines.push('## Steps with warnings / failures')
    for (const step of failedSteps) {
      const status = stepStatus(state, step.id)
      lines.push('')
      lines.push(`### ${step.title} (${TUNING_STATUS_LABELS[status]})`)
      lines.push(`- **Step id**: \`${step.id}\``)
      lines.push(`- **Pipeline stage**: ${PIPELINE_STAGE_LABELS[step.stage]}`)
      const qa = state.qaResults[step.id] ?? {}
      const failed = step.qaChecks.filter(c => isFailureQa(qa[c.id] ?? 'unchecked'))
      if (failed.length > 0) {
        lines.push(`- **Failed QA checks**:`)
        for (const c of failed) lines.push(`  - ${c.label} (${qa[c.id]})`)
      }
      const enabledOverlays = step.debugOverlays
        .filter(o => state.enabledOverlays[o.id])
        .map(o => o.label)
      if (enabledOverlays.length > 0) {
        lines.push(`- **Debug overlays requested**: ${enabledOverlays.join(', ')}`)
      }
      const note = (state.notes[step.id] ?? '').trim()
      lines.push(`- **Notes**: ${note || '_(none)_'}`)
    }
  }

  return lines.join('\n')
}

/**
 * Convenience: build a TypeScript snippet that captures the user's
 * tuned config in a paste-ready preset form. The snippet is
 * intentionally informational — Codex applies it; the wizard does
 * not auto-write engine code.
 */
export const buildPresetSnippet = (ctx: TuningExportContext): string => {
  const lines: string[] = []
  lines.push('// Drawtopia Engine Tuning Wizard — exported preset snippet.')
  lines.push('// Apply manually to the relevant brush / material preset.')
  lines.push('export const tuningWizardConfig = ')
  lines.push(JSON.stringify(ctx.state.tunedConfig, null, 2))
  lines.push(' as const')
  return lines.join('\n')
}
