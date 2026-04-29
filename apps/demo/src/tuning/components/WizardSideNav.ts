/**
 * Side navigation for the Engine Tuning Wizard.
 *
 * Renders every step grouped by phase, with a status pill per row.
 * Click → activates the step. The shell handles routing — this
 * component is read-only state plus a click callback.
 */

import {
  TUNING_PHASE_LABELS, TUNING_STATUS_LABELS,
  type TuningPhase, type TuningSessionState, type TuningStatus,
  type TuningStep,
} from '../tuning-types.js'
import { el, clearChildren } from './dom-helpers.js'

const STATUS_CLASS: Readonly<Record<TuningStatus, string>> = {
  not_started: 'tw-status-none',
  in_progress: 'tw-status-progress',
  passed: 'tw-status-pass',
  warning: 'tw-status-warning',
  failed: 'tw-status-fail',
  needs_revisit: 'tw-status-revisit',
  complete: 'tw-status-pass',
}

export type WizardSideNavDeps = {
  readonly container: HTMLElement
  readonly steps: readonly TuningStep[]
  readonly onSelect: (stepId: string) => void
}

export type WizardSideNav = {
  render(state: TuningSessionState): void
}

const PHASES: readonly TuningPhase[] = ['individual', 'interaction', 'combined', 'export']

export const createWizardSideNav = (deps: WizardSideNavDeps): WizardSideNav => {
  const groupSteps = (phase: TuningPhase): readonly TuningStep[] =>
    deps.steps.filter(s => s.phase === phase)

  const render = (state: TuningSessionState): void => {
    clearChildren(deps.container)
    const root = el('div', { className: 'tw-sidenav' })
    for (const phase of PHASES) {
      const group = groupSteps(phase)
      if (group.length === 0) continue
      const heading = el('div', { className: 'tw-phase-heading' }, [TUNING_PHASE_LABELS[phase]])
      root.append(heading)
      const list = el('div', { className: 'tw-step-list' })
      for (const step of group) {
        const status = state.stepStatuses[step.id] ?? 'not_started'
        const isActive = state.activeStepId === step.id
        const row = el('button', {
          className: `tw-step-row ${isActive ? 'tw-step-active' : ''}`,
          type: 'button',
        })
        const title = el('span', { className: 'tw-step-title' }, [step.title])
        const pill = el(
          'span',
          { className: `tw-status-pill ${STATUS_CLASS[status]}` },
          [TUNING_STATUS_LABELS[status]],
        )
        row.append(title, pill)
        row.addEventListener('click', () => deps.onSelect(step.id))
        list.append(row)
      }
      root.append(list)
    }
    deps.container.append(root)
  }

  return { render }
}
