/**
 * Step page renderer.
 *
 * Layout (top → bottom):
 *  - Header (title, summary, stage badge)
 *  - Live tuning lab (per-step `TuningLabSpec` — canvas with N
 *    strips, replay button, per-strip controls). Falls back to a
 *    short "lab not yet wired" notice when the step has no lab.
 *  - Quick step actions (Mark passed / warning / fail / Next)
 *  - Reference (collapsed by default — explanation, ideal result,
 *    common failure signs, recommended scenarios, debug overlays,
 *    notes)
 *
 * The goal is "see the strokes, tune the values, move on" — so the
 * lab dominates the page and the metadata sits in an expandable
 * Reference section instead of competing for attention.
 */

import { getTuningScenario } from '../tuning-scenarios.js'
import { getTuningLab } from '../tuning-labs.js'
import { getPsqaScenariosForStep } from '../tuning-step-psqa-map.js'
import { getEvalIntentsForStep } from '../tuning-step-eval-map.js'
import { getVtestRowsForStep } from '../tuning-step-vtest-map.js'
import {
  PIPELINE_STAGE_LABELS, TUNING_STATUS_LABELS,
  type QaCheckResult, type TuningSessionState, type TuningStatus,
  type TuningStep,
} from '../tuning-types.js'
import type { TuningState } from '../tuning-state.js'
import { createTuningLab, type TuningLabHandle } from './TuningLab.js'
import { createPsqaPanel, type PsqaPanel } from './PsqaPanel.js'
import { createEvalIntentPanel, type EvalIntentPanel } from './EvalIntentPanel.js'
import { createVtestRowPanel, type VtestRowPanel } from './VtestRowPanel.js'
import { el, clearChildren, button } from './dom-helpers.js'

export type WizardStepPageDeps = {
  readonly container: HTMLElement
  readonly state: TuningState
  readonly onRunScenario?: (scenarioId: string) => Promise<void> | void
  readonly onAdvance?: () => void
  readonly onBack?: () => void
}

export type WizardStepPage = {
  render(step: TuningStep, sessionState: TuningSessionState): void
  dispose(): void
}

const QA_OPTIONS: readonly { value: QaCheckResult; label: string; cls: string }[] = [
  { value: 'unchecked', label: '–', cls: 'tw-qa-none' },
  { value: 'pass', label: 'Pass', cls: 'tw-qa-pass' },
  { value: 'warning', label: 'Warn', cls: 'tw-qa-warn' },
  { value: 'fail', label: 'Fail', cls: 'tw-qa-fail' },
]

const renderHeader = (step: TuningStep): HTMLElement => {
  const header = el('section', { className: 'tw-step-header' })
  const stageBadge = el('span', { className: 'tw-stage-badge' }, [PIPELINE_STAGE_LABELS[step.stage]])
  const title = el('h2', { className: 'tw-step-h2' }, [step.title])
  const summary = el('p', { className: 'tw-step-summary' }, [step.summary])
  header.append(stageBadge, title, summary)
  return header
}

const renderBulletList = (
  cls: string, title: string, items: readonly string[],
): HTMLElement | null => {
  if (items.length === 0) return null
  const wrap = el('div', { className: cls })
  wrap.append(el('h4', { className: 'tw-card-h4' }, [title]))
  const ul = el('ul', { className: 'tw-bullet-list' })
  for (const item of items) ul.append(el('li', undefined, [item]))
  wrap.append(ul)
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
    wrap.append(row)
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
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Recommended scenarios']))
  for (const scenarioId of step.scenarios) {
    const scenario = getTuningScenario(scenarioId)
    if (!scenario) continue
    const card = el('div', { className: 'tw-scenario-card' })
    card.append(el('h4', { className: 'tw-card-h4' }, [scenario.title]))
    card.append(el('p', { className: 'tw-text-muted' }, [scenario.description]))
    const actions = el('div', { className: 'tw-scenario-actions' })
    const delegate = scenario.delegate
    const isWired = delegate && delegate.kind !== 'manual'
    actions.append(button(
      isWired ? 'Run scenario' : 'Manual scenario',
      () => { if (isWired) onRunScenario?.(scenario.id) },
      { disabled: !isWired },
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
    card.append(actions)
    wrap.append(card)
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
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Debug overlays']))
  for (const overlay of step.debugOverlays) {
    const row = el('label', { className: 'tw-debug-row' })
    const cb = el('input', { type: 'checkbox' })
    if (sessionState.enabledOverlays[overlay.id]) cb.setAttribute('checked', 'checked')
    cb.addEventListener('change', () => state.setOverlayEnabled(overlay.id, cb.checked))
    row.append(cb)
    const isWired = overlay.wired === true
    row.append(el('span', { className: 'tw-debug-label' }, [
      isWired ? overlay.label : `${overlay.label} (not wired yet)`,
    ]))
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

const renderStepActions = (
  step: TuningStep,
  sessionState: TuningSessionState,
  state: TuningState,
  onAdvance?: () => void,
  onBack?: () => void,
): HTMLElement => {
  const wrap = el('section', { className: 'tw-step-actions' })
  const current = sessionState.stepStatuses[step.id] ?? 'not_started'
  const decisionButton = (label: string, status: TuningStatus, cls: string): HTMLButtonElement => {
    const isOn = current === status
    return button(label, () => state.setStepStatus(step.id, status), {
      className: `tw-btn ${cls} ${isOn ? 'tw-decision-active' : ''}`,
    })
  }
  if (onBack) {
    wrap.append(button('← Back', onBack, { className: 'tw-btn tw-btn-ghost' }))
  }
  wrap.append(decisionButton('Mark passed', 'passed', 'tw-decision-pass'))
  wrap.append(decisionButton('Mark warning', 'warning', 'tw-decision-warn'))
  wrap.append(decisionButton('Mark failed', 'failed', 'tw-decision-fail'))
  wrap.append(decisionButton('Needs revisit', 'needs_revisit', 'tw-decision-revisit'))
  wrap.append(el('span', { className: 'tw-step-action-spacer' }))
  wrap.append(button('Mark passed + Next →', () => {
    state.setStepStatus(step.id, 'passed')
    onAdvance?.()
  }, { className: 'tw-btn tw-btn-primary' }))
  if (onAdvance) {
    wrap.append(button('Skip — Next →', onAdvance, { className: 'tw-btn' }))
  }
  return wrap
}

const renderLabFallback = (step: TuningStep): HTMLElement => {
  const wrap = el('section', { className: 'tw-lab' })
  wrap.append(el('h3', { className: 'tw-card-h3' }, ['Lab not yet wired for this step']))
  wrap.append(el('p', { className: 'tw-text-muted' }, [
    `${step.title} relies on canvas-tab interactions or combined-test scenarios. `
    + 'Use the Recommended scenarios below to delegate to existing harnesses, or '
    + 'open the Canvas tab to drive the test directly.',
  ]))
  return wrap
}

const renderReference = (step: TuningStep): HTMLElement => {
  const details = el('details', { className: 'tw-reference' })
  const summary = el('summary')
  summary.textContent = 'Reference — what to look for, ideal result, common failure signs'
  details.append(summary)
  const inner = el('div', { className: 'tw-explanation-cols' })
  const why = el('div', { className: 'tw-card' })
  why.append(el('h4', { className: 'tw-card-h4' }, ['Why it matters']))
  why.append(el('p', { className: 'tw-text-muted' }, [step.whyItMatters]))
  inner.append(why)
  const lookFor = renderBulletList('tw-card', 'What to look for', step.whatToLookFor)
  if (lookFor) inner.append(lookFor)
  const ideal = renderBulletList('tw-card', 'Ideal result', step.idealResult)
  if (ideal) inner.append(ideal)
  const problems = renderBulletList('tw-card', 'Common failure signs', step.commonProblems)
  if (problems) inner.append(problems)
  details.append(inner)
  return details
}

export const createWizardStepPage = (deps: WizardStepPageDeps): WizardStepPage => {
  let activeLab: TuningLabHandle | null = null
  let activePsqa: PsqaPanel | null = null
  let activeEvalIntents: EvalIntentPanel | null = null
  let activeVtestRows: VtestRowPanel | null = null
  let lastStepId: string | null = null

  const render = (step: TuningStep, sessionState: TuningSessionState): void => {
    // If the step changed, dispose the previous lab. Within the same
    // step we keep the lab live so re-renders (e.g. after marking a
    // QA check) don't tear down the canvas + reset the user's
    // slider tweaks.
    const hasMountedStepPage = deps.container.querySelector('.tw-step-page') !== null
    const stepChanged = step.id !== lastStepId || !hasMountedStepPage
    if (stepChanged) {
      activeLab?.dispose()
      activeLab = null
      activePsqa?.dispose()
      activePsqa = null
      activeEvalIntents?.dispose()
      activeEvalIntents = null
      activeVtestRows?.dispose()
      activeVtestRows = null
    }
    if (stepChanged) {
      clearChildren(deps.container)
      const root = el('article', { className: 'tw-step-page' })
      root.append(renderHeader(step))
      const labContainer = el('div', { className: 'tw-lab-host' })
      root.append(labContainer)
      const actions = renderStepActions(step, sessionState, deps.state, deps.onAdvance, deps.onBack)
      root.append(actions)
      const reference = renderReference(step)
      root.append(reference)
      const qa = renderQaChecklist(step, sessionState, deps.state)
      if (qa) root.append(qa)
      const scenarios = renderScenarios(step, sessionState, deps.state, deps.onRunScenario)
      if (scenarios) root.append(scenarios)
      // Per-step PaintSource QA scenarios — surfaced inline so the
      // user doesn't have to hop to the PaintSource QA tab to
      // validate their tuning.
      const psqaIds = getPsqaScenariosForStep(step.id)
      const psqaContainer = el('div', { className: 'tw-psqa-host' })
      if (psqaIds.length > 0) {
        root.append(psqaContainer)
      }
      // Per-step Brush Eval intents — documentation + signals,
      // with a deep-link button into the Brush Eval tab so the
      // user can run the full sweep.
      const evalIntentIds = getEvalIntentsForStep(step.id)
      const evalContainer = el('div', { className: 'tw-eval-host' })
      if (evalIntentIds.length > 0) {
        root.append(evalContainer)
      }
      // Per-step Visual Tests row references — list of 5-tile sweep
      // rows that visualise this knob, with a deep-link button into
      // the Visual Tests tab.
      const vtestRowKeys = getVtestRowsForStep(step.id)
      const vtestContainer = el('div', { className: 'tw-vtest-host' })
      if (vtestRowKeys.length > 0) {
        root.append(vtestContainer)
      }
      const debug = renderDebugOverlays(step, sessionState, deps.state)
      if (debug) root.append(debug)
      root.append(renderNotes(step, sessionState, deps.state))
      deps.container.append(root)

      const labSpec = getTuningLab(step.id)
      if (labSpec) {
        activeLab = createTuningLab(labContainer, labSpec, {
          onValuesChange: values => deps.state.setTunedConfigValue(step.id, values),
        })
      } else {
        labContainer.append(renderLabFallback(step))
      }
      if (evalIntentIds.length > 0) {
        activeEvalIntents = createEvalIntentPanel({
          container: evalContainer,
          intentIds: evalIntentIds,
        })
      }
      if (vtestRowKeys.length > 0) {
        activeVtestRows = createVtestRowPanel({
          container: vtestContainer,
          rowKeys: vtestRowKeys,
        })
      }
      if (psqaIds.length > 0) {
        activePsqa = createPsqaPanel({
          container: psqaContainer,
          scenarioIds: psqaIds,
          stepId: step.id,
          onScenarioComplete: result => {
            // Mirror the result into the wizard's scenario-results
            // map so the export carries per-step PSQA outcomes.
            deps.state.setScenarioResult(`psqa:${result.id}`, {
              status: result.passed ? 'pass' : 'fail',
              notes: result.passed
                ? `PSQA ${result.id} passed in ${result.durationMs.toFixed(1)} ms`
                : `PSQA ${result.id} failed: ${
                    result.assertions.filter(a => !a.passed).map(a => a.message ?? a.name).join('; ')
                    || result.errorMessage || 'see assertions'
                  }`,
              recordedAt: new Date().toISOString(),
            })
          },
        })
      }
      lastStepId = step.id
    } else {
      // Same step — re-render the meta-driven sections (status pills,
      // QA buttons, notes) without rebuilding the lab. Easiest impl:
      // find each section by class and replace it.
      replaceSection(deps.container, '.tw-step-actions',
        renderStepActions(step, sessionState, deps.state, deps.onAdvance, deps.onBack))
      replaceSection(deps.container, '.tw-qa',
        renderQaChecklist(step, sessionState, deps.state))
      replaceSection(deps.container, '.tw-scenarios',
        renderScenarios(step, sessionState, deps.state, deps.onRunScenario))
      replaceSection(deps.container, '.tw-debug',
        renderDebugOverlays(step, sessionState, deps.state))
      // Notes textarea is a controlled input — easier to leave it
      // alone than to rebuild and lose focus.
    }
  }

  return {
    render,
    dispose: () => {
      activeLab?.dispose()
      activeLab = null
      activePsqa?.dispose()
      activePsqa = null
      activeEvalIntents?.dispose()
      activeEvalIntents = null
      activeVtestRows?.dispose()
      activeVtestRows = null
    },
  }
}

const replaceSection = (
  root: HTMLElement,
  selector: string,
  next: HTMLElement | null,
): void => {
  const existing = root.querySelector(selector)
  if (!existing) {
    if (next) {
      // No previous section — append at end before notes textarea.
      const notes = root.querySelector('.tw-notes')
      if (notes && notes.parentElement) notes.parentElement.insertBefore(next, notes)
      else root.appendChild(next)
    }
    return
  }
  if (next) existing.replaceWith(next)
  else existing.remove()
}
