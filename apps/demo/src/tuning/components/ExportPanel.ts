/**
 * Export panel — final review + copy buttons for JSON / Codex prompt
 * / bug report / TS preset snippet. Also surfaces saved variants and
 * a guarded reset.
 */

import {
  buildBugReport, buildCodexPrompt, buildJsonReportString, buildPresetSnippet,
  type TuningExportContext,
} from '../tuning-export.js'
import { TUNING_SCENARIOS } from '../tuning-scenarios.js'
import { TUNING_STEPS } from '../tuning-steps.js'
import {
  TUNING_PHASE_LABELS, TUNING_STATUS_LABELS,
  type TuningSessionState, type TuningStatus,
} from '../tuning-types.js'
import type { TuningState } from '../tuning-state.js'
import { clearSession } from '../tuning-storage.js'
import { el, clearChildren, button } from './dom-helpers.js'

export type ExportPanelDeps = {
  readonly container: HTMLElement
  readonly state: TuningState
  readonly onResetAll: () => void
}

export type ExportPanel = {
  render(sessionState: TuningSessionState): void
}

const copyToClipboard = async (text: string, statusEl: HTMLElement, label: string): Promise<void> => {
  try {
    await navigator.clipboard.writeText(text)
    statusEl.textContent = `Copied ${label} (${text.length} chars).`
  } catch {
    statusEl.textContent = 'Clipboard unavailable — manually select the text below.'
    const ta = el('textarea', { className: 'tw-export-fallback', readonly: 'readonly' })
    ta.value = text
    statusEl.append(ta)
  }
}

const buildContext = (sessionState: TuningSessionState): TuningExportContext => {
  const buildInfo: { timestamp: string; userAgent?: string; route?: string } = {
    timestamp: new Date().toISOString(),
  }
  if (typeof navigator !== 'undefined') buildInfo.userAgent = navigator.userAgent
  if (typeof location !== 'undefined') buildInfo.route = location.href
  return {
    steps: TUNING_STEPS,
    scenarios: TUNING_SCENARIOS,
    state: sessionState,
    buildInfo,
  }
}

const countByStatus = (sessionState: TuningSessionState): Record<TuningStatus, number> => {
  const counts: Record<TuningStatus, number> = {
    not_started: 0, in_progress: 0, passed: 0, warning: 0, failed: 0,
    needs_revisit: 0, complete: 0,
  }
  for (const step of TUNING_STEPS) {
    const status = sessionState.stepStatuses[step.id] ?? 'not_started'
    counts[status]++
  }
  return counts
}

const renderSummary = (sessionState: TuningSessionState): HTMLElement => {
  const counts = countByStatus(sessionState)
  const wrap = el('section', { className: 'tw-export-summary' })
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Session summary']))
  const grid = el('div', { className: 'tw-export-grid' })
  for (const status of Object.keys(counts) as TuningStatus[]) {
    if (counts[status] === 0) continue
    grid.append(el('div', { className: `tw-export-stat tw-status-${status}` }, [
      `${TUNING_STATUS_LABELS[status]}: ${counts[status]}`,
    ]))
  }
  wrap.append(grid)
  return wrap
}

const renderStatusList = (sessionState: TuningSessionState): HTMLElement => {
  const wrap = el('section', { className: 'tw-export-statuses' })
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Step statuses']))
  for (const phase of ['individual', 'interaction', 'combined', 'export'] as const) {
    const phaseSteps = TUNING_STEPS.filter(s => s.phase === phase)
    if (phaseSteps.length === 0) continue
    wrap.append(el('h4', { className: 'tw-card-h4' }, [TUNING_PHASE_LABELS[phase]]))
    const ul = el('ul', { className: 'tw-bullet-list' })
    for (const step of phaseSteps) {
      const status = sessionState.stepStatuses[step.id] ?? 'not_started'
      const li = el('li', undefined, [
        `${step.title} — ${TUNING_STATUS_LABELS[status]}`,
      ])
      ul.append(li)
    }
    wrap.append(ul)
  }
  return wrap
}

const renderVariants = (
  sessionState: TuningSessionState,
  state: TuningState,
): HTMLElement => {
  const wrap = el('section', { className: 'tw-variants' })
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Saved variants']))
  if (sessionState.savedVariants.length === 0) {
    wrap.append(el('p', { className: 'tw-text-muted' }, ['No variants saved yet.']))
  }
  for (const v of sessionState.savedVariants) {
    const row = el('div', { className: 'tw-variant-row' })
    row.append(el('strong', undefined, [v.name]))
    row.append(el('span', { className: 'tw-text-muted' }, [` — saved ${v.savedAt}`]))
    row.append(button('Delete', () => state.deleteVariant(v.id), {
      className: 'tw-btn tw-btn-ghost',
    }))
    wrap.append(row)
  }
  const saveRow = el('div', { className: 'tw-variant-save-row' })
  const nameInput = el('input', {
    type: 'text',
    placeholder: 'Variant name',
    className: 'tw-variant-name',
  })
  const notesInput = el('input', {
    type: 'text',
    placeholder: 'Notes (optional)',
    className: 'tw-variant-notes',
  })
  saveRow.append(nameInput, notesInput)
  saveRow.append(button('Save current as variant', () => {
    const name = nameInput.value.trim() || `Variant ${sessionState.savedVariants.length + 1}`
    state.saveVariant(name, notesInput.value.trim() || undefined)
    nameInput.value = ''
    notesInput.value = ''
  }))
  wrap.append(saveRow)
  return wrap
}

const renderExportButtons = (
  sessionState: TuningSessionState,
): HTMLElement => {
  const wrap = el('section', { className: 'tw-export-actions' })
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Export']))
  const status = el('div', { className: 'tw-export-status', role: 'status', 'aria-live': 'polite' })
  const buttons = el('div', { className: 'tw-export-buttons' })
  buttons.append(button('Copy JSON report', () => {
    const text = buildJsonReportString(buildContext(sessionState))
    void copyToClipboard(text, status, 'JSON report')
  }))
  buttons.append(button('Copy Codex prompt', () => {
    const text = buildCodexPrompt(buildContext(sessionState))
    void copyToClipboard(text, status, 'Codex prompt')
  }))
  buttons.append(button('Copy bug / debug report', () => {
    const text = buildBugReport(buildContext(sessionState))
    void copyToClipboard(text, status, 'bug report')
  }))
  buttons.append(button('Copy TS preset snippet', () => {
    const text = buildPresetSnippet(buildContext(sessionState))
    void copyToClipboard(text, status, 'TS preset snippet')
  }))
  wrap.append(buttons, status)
  return wrap
}

const renderResetSection = (
  state: TuningState,
  onResetAll: () => void,
  sessionState: TuningSessionState,
): HTMLElement => {
  const wrap = el('section', { className: 'tw-reset' })
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Reset wizard']))
  wrap.append(el('p', { className: 'tw-text-muted' }, [
    'Reset clears all step statuses, QA results, notes, scenario results, and tuned config.',
    ' Saved variants are kept unless you also confirm.',
  ]))
  const buttons = el('div', { className: 'tw-reset-buttons' })
  buttons.append(button('Reset progress (keep variants)', () => {
    if (!window.confirm('Reset all step statuses, notes, and tuned config? Variants are kept.')) return
    state.replace({
      ...sessionState,
      activeStepId: TUNING_STEPS[0]?.id ?? sessionState.activeStepId,
      stepStatuses: {},
      qaResults: {},
      notes: {},
      scenarioResults: {},
      tunedConfig: {},
      enabledOverlays: {},
    })
    onResetAll()
  }, { className: 'tw-btn' }))
  buttons.append(button('Reset everything (incl. variants)', () => {
    if (!window.confirm('Reset everything including saved variants? This cannot be undone.')) return
    clearSession()
    onResetAll()
  }, { className: 'tw-btn tw-btn-danger' }))
  wrap.append(buttons)
  return wrap
}

export const createExportPanel = (deps: ExportPanelDeps): ExportPanel => {
  const render = (sessionState: TuningSessionState): void => {
    clearChildren(deps.container)
    const root = el('div', { className: 'tw-export-page' })
    root.append(el('h2', { className: 'tw-step-h2' }, ['Final review / export']))
    root.append(el('p', { className: 'tw-text-muted' }, [
      'Review every step, copy a Codex-ready handoff, and save your tuned config locally.',
    ]))
    root.append(renderSummary(sessionState))
    root.append(renderExportButtons(sessionState))
    root.append(renderStatusList(sessionState))
    root.append(renderVariants(sessionState, deps.state))
    root.append(renderResetSection(deps.state, deps.onResetAll, sessionState))
    deps.container.append(root)
  }
  return { render }
}
