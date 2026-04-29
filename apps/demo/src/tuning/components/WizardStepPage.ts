/**
 * Step page renderer.
 *
 * Renders the standard step template: header, explanation, controls,
 * scenarios, QA checklist, debug overlays, notes, and step-decision
 * buttons. Each field is wired through the shared `TuningState`.
 */

import { getTuningScenario } from '../tuning-scenarios.js'
import {
  PIPELINE_STAGE_LABELS, TUNING_STATUS_LABELS,
  type QaCheckResult, type TuningSessionState, type TuningStatus,
  type TuningStep,
} from '../tuning-types.js'
import type { TuningState } from '../tuning-state.js'
import { el, clearChildren, button } from './dom-helpers.js'

export type WizardStepPageDeps = {
  readonly container: HTMLElement
  readonly state: TuningState
  readonly onRunScenario?: (scenarioId: string) => Promise<void> | void
}

export type WizardStepPage = {
  render(step: TuningStep, sessionState: TuningSessionState): void
}

const QA_OPTIONS: readonly { value: QaCheckResult; label: string; cls: string }[] = [
  { value: 'unchecked', label: '–', cls: 'tw-qa-none' },
  { value: 'pass', label: 'Pass', cls: 'tw-qa-pass' },
  { value: 'warning', label: 'Warn', cls: 'tw-qa-warn' },
  { value: 'fail', label: 'Fail', cls: 'tw-qa-fail' },
]

const STATUS_OPTIONS: readonly { value: TuningStatus; label: string; cls: string }[] = [
  { value: 'passed', label: 'Mark passed', cls: 'tw-decision-pass' },
  { value: 'warning', label: 'Mark warning', cls: 'tw-decision-warn' },
  { value: 'failed', label: 'Mark failed', cls: 'tw-decision-fail' },
  { value: 'needs_revisit', label: 'Needs revisit', cls: 'tw-decision-revisit' },
]

const renderHeader = (step: TuningStep): HTMLElement => {
  const header = el('section', { className: 'tw-step-header' })
  const title = el('h2', { className: 'tw-step-h2' }, [step.title])
  const stageBadge = el('span', { className: 'tw-stage-badge' }, [PIPELINE_STAGE_LABELS[step.stage]])
  const summary = el('p', { className: 'tw-step-summary' }, [step.summary])
  header.append(stageBadge, title, summary)
  return header
}

const renderBulletList = (cls: string, title: string, items: readonly string[]): HTMLElement | null => {
  if (items.length === 0) return null
  const wrap = el('div', { className: cls })
  wrap.append(el('h4', { className: 'tw-card-h4' }, [title]))
  const ul = el('ul', { className: 'tw-bullet-list' })
  for (const item of items) ul.append(el('li', undefined, [item]))
  wrap.append(ul)
  return wrap
}

const renderExplanation = (step: TuningStep): HTMLElement => {
  const wrap = el('section', { className: 'tw-explanation' })
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Explanation']))
  wrap.append(el('p', { className: 'tw-text-muted' }, [step.whyItMatters]))
  const cols = el('div', { className: 'tw-explanation-cols' })
  const lookFor = renderBulletList('tw-card', 'What to look for', step.whatToLookFor)
  const ideal = renderBulletList('tw-card', 'Ideal result', step.idealResult)
  const problems = renderBulletList('tw-card', 'Common failure signs', step.commonProblems)
  if (lookFor) cols.append(lookFor)
  if (ideal) cols.append(ideal)
  if (problems) cols.append(problems)
  wrap.append(cols)
  return wrap
}

const renderControls = (
  step: TuningStep,
  state: TuningState,
): HTMLElement | null => {
  if (step.controlGroups.length === 0) return null
  const wrap = el('section', { className: 'tw-controls' })
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Live tuning controls']))
  for (const group of step.controlGroups) {
    const groupEl = el('div', { className: 'tw-control-group' })
    groupEl.append(el('h4', { className: 'tw-card-h4' }, [group.title]))
    if (group.description) {
      groupEl.append(el('p', { className: 'tw-text-muted' }, [group.description]))
    }
    for (const ctrl of group.controls) {
      const row = el('label', { className: 'tw-control-row' })
      const labelText = ctrl.wired === false
        ? `${ctrl.label}  (placeholder — coming soon)`
        : ctrl.label
      row.append(el('span', { className: 'tw-control-label' }, [labelText]))
      const tunedKey = `${step.id}.${ctrl.id}`
      const stored = state.get().tunedConfig[tunedKey]
      switch (ctrl.kind) {
        case 'slider': {
          const initial = typeof stored === 'number' ? stored : ctrl.defaultValue
          const input = el('input', {
            type: 'range',
            min: String(ctrl.min),
            max: String(ctrl.max),
            step: String(ctrl.step),
            value: String(initial),
          })
          const valueDisplay = el('span', { className: 'tw-control-value' }, [
            `${initial}${ctrl.unit ? ' ' + ctrl.unit : ''}`,
          ])
          input.addEventListener('input', () => {
            const v = Number(input.value)
            state.setTunedConfigValue(tunedKey, v)
            valueDisplay.textContent = `${v}${ctrl.unit ? ' ' + ctrl.unit : ''}`
          })
          row.append(input, valueDisplay)
          break
        }
        case 'select': {
          const initial = typeof stored === 'string' ? stored : ctrl.defaultValue
          const select = el('select')
          for (const opt of ctrl.options) {
            const option = el('option', { value: opt.value }, [opt.label])
            if (opt.value === initial) option.setAttribute('selected', 'selected')
            select.append(option)
          }
          select.addEventListener('change', () => {
            state.setTunedConfigValue(tunedKey, select.value)
          })
          row.append(select)
          break
        }
        case 'toggle': {
          const initial = typeof stored === 'boolean' ? stored : ctrl.defaultValue
          const input = el('input', { type: 'checkbox' })
          if (initial) input.setAttribute('checked', 'checked')
          input.addEventListener('change', () => {
            state.setTunedConfigValue(tunedKey, input.checked)
          })
          row.append(input)
          break
        }
        case 'color': {
          const initial = typeof stored === 'string' ? stored : ctrl.defaultValue
          const input = el('input', { type: 'color', value: initial })
          input.addEventListener('change', () => {
            state.setTunedConfigValue(tunedKey, input.value)
          })
          row.append(input)
          break
        }
      }
      if (ctrl.helper) {
        row.append(el('span', { className: 'tw-control-helper' }, [ctrl.helper]))
      }
      groupEl.append(row)
    }
    wrap.append(groupEl)
  }
  return wrap
}

const renderScenarios = (
  step: TuningStep,
  sessionState: TuningSessionState,
  state: TuningState,
  onRunScenario?: (scenarioId: string) => Promise<void> | void,
): HTMLElement | null => {
  if (step.scenarios.length === 0) return null
  const wrap = el('section', { className: 'tw-scenarios' })
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Scenarios']))
  for (const scenarioId of step.scenarios) {
    const scenario = getTuningScenario(scenarioId)
    if (!scenario) {
      wrap.append(el('p', { className: 'tw-text-warning' }, [`Missing scenario: ${scenarioId}`]))
      continue
    }
    const card = el('div', { className: 'tw-scenario-card' })
    card.append(el('h4', { className: 'tw-card-h4' }, [scenario.title]))
    card.append(el('p', { className: 'tw-text-muted' }, [scenario.description]))
    const expected = renderBulletList('tw-mini-card', 'Expected', scenario.expectedBehavior)
    const failures = renderBulletList('tw-mini-card', 'Common failure signs', scenario.failureSigns)
    if (expected) card.append(expected)
    if (failures) card.append(failures)
    if (scenario.recommendedOverlays.length > 0) {
      card.append(el('p', { className: 'tw-text-muted' }, [
        `Recommended overlays: ${scenario.recommendedOverlays.join(', ')}`,
      ]))
    }
    const actions = el('div', { className: 'tw-scenario-actions' })
    const delegate = scenario.delegate
    const isWired = delegate && delegate.kind !== 'manual'
    actions.append(button(
      isWired ? 'Run scenario' : 'Run scenario (manual)',
      () => {
        if (isWired) onRunScenario?.(scenario.id)
      },
      { title: isWired ? 'Runs the wired harness' : 'Manual scenario — replay in the canvas tab', disabled: !isWired },
    ))
    const scenarioResult = sessionState.scenarioResults[scenario.id]
    const status = scenarioResult?.status ?? 'unchecked'
    const select = el('select')
    for (const opt of [
      { v: 'unchecked', l: 'Unchecked' },
      { v: 'pass', l: 'Pass' },
      { v: 'warning', l: 'Warning' },
      { v: 'fail', l: 'Fail' },
    ]) {
      const option = el('option', { value: opt.v }, [opt.l])
      if (opt.v === status) option.setAttribute('selected', 'selected')
      select.append(option)
    }
    select.addEventListener('change', () => {
      const v = select.value as 'unchecked' | 'pass' | 'warning' | 'fail'
      const existing = state.get().scenarioResults[scenario.id]
      const notes = existing?.notes
      state.setScenarioResult(scenario.id, {
        status: v,
        ...(notes !== undefined ? { notes } : {}),
        recordedAt: new Date().toISOString(),
      })
    })
    actions.append(select)
    const notesInput = el('input', {
      type: 'text',
      placeholder: 'Scenario notes',
      value: scenarioResult?.notes ?? '',
      className: 'tw-scenario-notes',
    })
    notesInput.addEventListener('change', () => {
      const existing = state.get().scenarioResults[scenario.id]
      state.setScenarioResult(scenario.id, {
        status: existing?.status ?? 'unchecked',
        notes: notesInput.value,
        recordedAt: new Date().toISOString(),
      })
    })
    actions.append(notesInput)
    card.append(actions)
    wrap.append(card)
  }
  return wrap
}

const renderQaChecklist = (
  step: TuningStep,
  sessionState: TuningSessionState,
  state: TuningState,
): HTMLElement | null => {
  if (step.qaChecks.length === 0) return null
  const wrap = el('section', { className: 'tw-qa' })
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Focused QA checklist']))
  const stepResults = sessionState.qaResults[step.id] ?? {}
  for (const check of step.qaChecks) {
    const row = el('div', { className: 'tw-qa-row' })
    row.append(el('span', { className: 'tw-qa-label' }, [check.label]))
    const buttons = el('div', { className: 'tw-qa-buttons' })
    const current = stepResults[check.id] ?? 'unchecked'
    for (const opt of QA_OPTIONS) {
      const isOn = current === opt.value
      const btn = el('button', {
        type: 'button',
        className: `tw-qa-btn ${opt.cls} ${isOn ? 'tw-qa-on' : ''}`,
      }, [opt.label])
      btn.addEventListener('click', () => state.setQaResult(step.id, check.id, opt.value))
      buttons.append(btn)
    }
    row.append(buttons)
    if (check.description) {
      row.append(el('span', { className: 'tw-qa-desc' }, [check.description]))
    }
    wrap.append(row)
  }
  return wrap
}

const renderDebugOverlays = (
  step: TuningStep,
  sessionState: TuningSessionState,
  state: TuningState,
): HTMLElement | null => {
  if (step.debugOverlays.length === 0) return null
  const wrap = el('section', { className: 'tw-debug' })
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Debug tools']))
  for (const overlay of step.debugOverlays) {
    const row = el('label', { className: 'tw-debug-row' })
    const cb = el('input', { type: 'checkbox' })
    if (sessionState.enabledOverlays[overlay.id]) cb.setAttribute('checked', 'checked')
    cb.addEventListener('change', () => state.setOverlayEnabled(overlay.id, cb.checked))
    row.append(cb)
    const isWired = overlay.wired === true
    const labelText = isWired ? overlay.label : `${overlay.label} (not wired yet)`
    row.append(el('span', { className: 'tw-debug-label' }, [labelText]))
    if (overlay.description) {
      row.append(el('span', { className: 'tw-debug-desc' }, [overlay.description]))
    }
    wrap.append(row)
  }
  return wrap
}

const renderNotes = (
  step: TuningStep,
  sessionState: TuningSessionState,
  state: TuningState,
): HTMLElement => {
  const wrap = el('section', { className: 'tw-notes' })
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Notes']))
  const ta = el('textarea', { placeholder: 'Notes for this step…', className: 'tw-notes-textarea' })
  ta.value = sessionState.notes[step.id] ?? ''
  ta.addEventListener('input', () => state.setNote(step.id, ta.value))
  wrap.append(ta)
  return wrap
}

const renderDecision = (
  step: TuningStep,
  sessionState: TuningSessionState,
  state: TuningState,
): HTMLElement => {
  const wrap = el('section', { className: 'tw-decision' })
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Step decision']))
  const current = sessionState.stepStatuses[step.id] ?? 'not_started'
  const currentLabel = el('p', { className: 'tw-text-muted' }, [
    `Current status: ${TUNING_STATUS_LABELS[current]}`,
  ])
  wrap.append(currentLabel)
  const buttons = el('div', { className: 'tw-decision-buttons' })
  for (const opt of STATUS_OPTIONS) {
    const isOn = current === opt.value
    const btn = button(opt.label, () => state.setStepStatus(step.id, opt.value), {
      className: `tw-btn ${opt.cls} ${isOn ? 'tw-decision-active' : ''}`,
    })
    buttons.append(btn)
  }
  buttons.append(button('Reset step', () => state.resetStep(step.id), {
    className: 'tw-btn tw-btn-ghost',
  }))
  wrap.append(buttons)
  return wrap
}

export const createWizardStepPage = (deps: WizardStepPageDeps): WizardStepPage => {
  const render = (step: TuningStep, sessionState: TuningSessionState): void => {
    clearChildren(deps.container)
    const root = el('article', { className: 'tw-step-page' })
    root.append(renderHeader(step))
    root.append(renderExplanation(step))
    const controls = renderControls(step, deps.state)
    if (controls) root.append(controls)
    const scenarios = renderScenarios(step, sessionState, deps.state, deps.onRunScenario)
    if (scenarios) root.append(scenarios)
    const qa = renderQaChecklist(step, sessionState, deps.state)
    if (qa) root.append(qa)
    const debug = renderDebugOverlays(step, sessionState, deps.state)
    if (debug) root.append(debug)
    root.append(renderNotes(step, sessionState, deps.state))
    root.append(renderDecision(step, sessionState, deps.state))
    deps.container.append(root)
  }
  return { render }
}
