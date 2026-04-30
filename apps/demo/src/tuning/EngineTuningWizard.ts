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
  // Backdrop sits behind the side drawer on mobile. Tapping it
  // closes the drawer. Hidden by default; CSS toggles its
  // pointer-events when the drawer is open.
  const backdrop = el('div', { className: 'tw-side-backdrop', 'aria-hidden': 'true' })
  const mainEl = el('main', { className: 'tw-main' })
  const statusEl = el('div', { className: 'tw-status', role: 'status', 'aria-live': 'polite' })

  // Drawer state. The CSS class on `layout` is the source of truth;
  // mobile media queries hide the side nav unless the class is set.
  // Desktop (≥769px) ignores it and always shows the side nav.
  const isMobile = (): boolean =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(max-width: 768px)').matches
      : false
  const setSideOpen = (open: boolean): void => {
    layout.classList.toggle('tw-side-open', open)
    hamburgerBtn.setAttribute('aria-expanded', open ? 'true' : 'false')
  }

  const headerBar = el('div', { className: 'tw-headerbar' })
  const hamburgerBtn = el('button', {
    type: 'button',
    className: 'tw-hamburger',
    'aria-label': 'Toggle wizard navigation',
    'aria-expanded': 'false',
  }, ['☰'])
  hamburgerBtn.addEventListener('click', () => {
    setSideOpen(!layout.classList.contains('tw-side-open'))
  })
  headerBar.append(hamburgerBtn)
  headerBar.append(el('h1', { className: 'tw-app-title' }, ['Engine Tuning Wizard']))
  headerBar.append(el('p', { className: 'tw-text-muted tw-app-subtitle' }, [
    'Learn → tune → validate → debug → run combined confidence tests → export a Codex handoff.',
  ]))

  const navButtons = el('div', { className: 'tw-nav-buttons' })
  const prevBtn = button('←', () => {
    const cur = state.get().activeStepId
    const next = findAdjacentStep(TUNING_STEPS, cur, -1)
    if (next) state.setActiveStep(next.id)
  })
  prevBtn.title = 'Previous step'
  const nextBtn = button('→', () => {
    const cur = state.get().activeStepId
    const next = findAdjacentStep(TUNING_STEPS, cur, 1)
    if (next) state.setActiveStep(next.id)
  })
  nextBtn.title = 'Next step'
  navButtons.append(prevBtn, nextBtn)
  headerBar.append(navButtons)

  mainEl.append(headerBar)
  mainEl.append(statusEl)
  const stepContainer = el('div', { className: 'tw-step-container' })
  mainEl.append(stepContainer)

  layout.append(sideEl, backdrop, mainEl)
  deps.root.append(layout)

  // Tapping the backdrop closes the drawer. ESC closes it too — a
  // tiny convenience for keyboard users who happened to size the
  // window down.
  backdrop.addEventListener('click', () => setSideOpen(false))
  const onKeydown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && layout.classList.contains('tw-side-open')) {
      setSideOpen(false)
    }
  }
  document.addEventListener('keydown', onKeydown)

  const sideNav: WizardSideNav = createWizardSideNav({
    container: sideEl,
    steps: TUNING_STEPS,
    onSelect: stepId => {
      state.setActiveStep(stepId)
      // On mobile, the drawer floats over content — close it after
      // a step is picked so the user can immediately see the lab.
      if (isMobile()) setSideOpen(false)
    },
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
    if (!activeStep) {
      clearChildren(stepContainer)
      stepContainer.append(el('p', { className: 'tw-text-warning' }, [
        `Active step "${session.activeStepId}" not found in registry.`,
      ]))
      return
    }
    if (activeStep.phase === 'export') {
      stepPage.dispose()
      clearChildren(stepContainer)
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
      document.removeEventListener('keydown', onKeydown)
      stepPage.dispose()
      clearChildren(deps.root)
    },
    getState: () => state.get(),
  }
}
