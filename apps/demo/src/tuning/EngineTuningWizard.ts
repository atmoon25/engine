/**
 * Engine Tuning Wizard — top-level shell.
 *
 * Wires the side nav, step page, and export panel against the shared
 * `TuningState`. The shell is mounted into a single root element by
 * `main.ts` when the user opens the wizard tab.
 */

import { createWizardSideNav, type WizardSideNav } from './components/WizardSideNav.js'
import { createWizardStepPage, type WizardStepPage } from './components/WizardStepPage.js'
import { createExportPanel, type ExportPanel } from './components/ExportPanel.js'
import { runScenario as runPaintSourceQAScenario } from '../qa/paint-source-scenarios.js'
import { TUNING_STEPS, FIRST_STEP_ID, getTuningStep } from './tuning-steps.js'
import { getTuningScenario } from './tuning-scenarios.js'
import { createTuningState, type TuningState } from './tuning-state.js'
import { loadSession, saveSession } from './tuning-storage.js'
import type { TuningSessionState, TuningStep } from './tuning-types.js'
import { el, clearChildren, button } from './components/dom-helpers.js'

export type EngineTuningWizardDeps = {
  readonly root: HTMLElement
}

export type EngineTuningWizard = {
  refresh(): void
  dispose(): void
  /** Test/automation hook: read the live state. */
  getState(): TuningSessionState
}

const findAdjacentStep = (
  steps: readonly TuningStep[],
  activeId: string,
  direction: 1 | -1,
): TuningStep | undefined => {
  const idx = steps.findIndex(s => s.id === activeId)
  if (idx === -1) return undefined
  return steps[idx + direction]
}

export const createEngineTuningWizard = (
  deps: EngineTuningWizardDeps,
): EngineTuningWizard => {
  const initialSession = loadSession(FIRST_STEP_ID)
  const state: TuningState = createTuningState(initialSession, {
    onPersist: saveSession,
  })

  // ---- Layout -----------------------------------------------------------
  clearChildren(deps.root)
  const layout = el('div', { className: 'tw-layout' })
  const sideEl = el('aside', { className: 'tw-side', 'aria-label': 'Wizard navigation' })
  const mainEl = el('main', { className: 'tw-main' })
  const statusEl = el('div', { className: 'tw-status', role: 'status', 'aria-live': 'polite' })

  const headerBar = el('div', { className: 'tw-headerbar' })
  headerBar.append(el('h1', { className: 'tw-app-title' }, ['Engine Tuning Wizard']))
  headerBar.append(el('p', { className: 'tw-text-muted tw-app-subtitle' }, [
    'Learn → tune → validate → debug → run combined confidence tests → export a Codex handoff.',
  ]))

  const navButtons = el('div', { className: 'tw-nav-buttons' })
  const prevBtn = button('← Previous', () => {
    const cur = state.get().activeStepId
    const next = findAdjacentStep(TUNING_STEPS, cur, -1)
    if (next) state.setActiveStep(next.id)
  })
  const nextBtn = button('Next →', () => {
    const cur = state.get().activeStepId
    const next = findAdjacentStep(TUNING_STEPS, cur, 1)
    if (next) state.setActiveStep(next.id)
  })
  navButtons.append(prevBtn, nextBtn)
  headerBar.append(navButtons)

  mainEl.append(headerBar)
  mainEl.append(statusEl)
  const stepContainer = el('div', { className: 'tw-step-container' })
  mainEl.append(stepContainer)

  layout.append(sideEl, mainEl)
  deps.root.append(layout)

  const sideNav: WizardSideNav = createWizardSideNav({
    container: sideEl,
    steps: TUNING_STEPS,
    onSelect: stepId => state.setActiveStep(stepId),
  })

  const onRunScenario = async (scenarioId: string): Promise<void> => {
    const scenario = getTuningScenario(scenarioId)
    if (!scenario) {
      statusEl.textContent = `Scenario not found: ${scenarioId}`
      return
    }
    if (!scenario.delegate || scenario.delegate.kind === 'manual') {
      statusEl.textContent = 'Manual scenario — replay it in the canvas tab and mark pass / fail.'
      return
    }
    if (scenario.delegate.kind === 'paint-source-qa') {
      statusEl.textContent = `Running ${scenario.title}…`
      try {
        const result = runPaintSourceQAScenario(scenario.delegate.scenarioId)
        const status: 'pass' | 'fail' = result.passed ? 'pass' : 'fail'
        const failedAssertions = result.assertions
          .filter(a => !a.passed)
          .map(a => a.message ?? a.name)
          .join('; ')
        const notes = result.passed
          ? `Passed in ${result.durationMs.toFixed(1)} ms`
          : `Failed: ${failedAssertions || result.errorMessage || 'see assertions'}`
        state.setScenarioResult(scenario.id, {
          status, notes,
          recordedAt: new Date().toISOString(),
        })
        statusEl.textContent = `${scenario.title}: ${status} (${notes}).`
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        state.setScenarioResult(scenario.id, {
          status: 'fail',
          notes: `Threw: ${message}`,
          recordedAt: new Date().toISOString(),
        })
        statusEl.textContent = `${scenario.title}: scenario threw — ${message}`
      }
      return
    }
    if (scenario.delegate.kind === 'visual-test') {
      statusEl.textContent = 'Visual-test delegate — open the Visual tests tab to replay.'
      return
    }
  }

  const advanceStep = (delta: 1 | -1): void => {
    const idx = TUNING_STEPS.findIndex(s => s.id === state.get().activeStepId)
    if (idx === -1) return
    const next = TUNING_STEPS[idx + delta]
    if (next) state.setActiveStep(next.id)
  }

  const stepPage: WizardStepPage = createWizardStepPage({
    container: stepContainer,
    state,
    onRunScenario,
    onAdvance: () => advanceStep(1),
    onBack: () => advanceStep(-1),
  })
  const exportPanel: ExportPanel = createExportPanel({
    container: stepContainer,
    state,
    onResetAll: () => {
      // After a reset, the active step may have changed; re-render the
      // entire UI from current state. saveSession also fires via the
      // state controller's onPersist.
      render()
    },
  })

  const render = (): void => {
    const session = state.get()
    sideNav.render(session)
    const activeStep = getTuningStep(session.activeStepId)
    clearChildren(stepContainer)
    if (!activeStep) {
      stepContainer.append(el('p', { className: 'tw-text-warning' }, [
        `Active step "${session.activeStepId}" not found in registry.`,
      ]))
      return
    }
    if (activeStep.phase === 'export') {
      exportPanel.render(session)
    } else {
      stepPage.render(activeStep, session)
    }
    const idx = TUNING_STEPS.findIndex(s => s.id === activeStep.id)
    prevBtn.disabled = idx <= 0
    nextBtn.disabled = idx === -1 || idx >= TUNING_STEPS.length - 1
  }

  const unsubscribe = state.subscribe(() => render())
  render()

  return {
    refresh: render,
    dispose: () => {
      unsubscribe()
      clearChildren(deps.root)
    },
    getState: () => state.get(),
  }
}
