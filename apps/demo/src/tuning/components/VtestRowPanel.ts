/**
 * Inline Visual Tests row panel — lists each visual-tests row
 * referenced by the active wizard step. Each card shows the row
 * key, a one-liner description (from `ROW_DESCRIPTIONS` in
 * visual-tests-panel.ts), and an "Open in Visual Tests" button
 * that switches tabs and scrolls to that row.
 */

import { ROW_DESCRIPTIONS } from '../../ui/visual-tests-panel.js'
import { el, button } from './dom-helpers.js'

export type VtestRowPanelDeps = {
  readonly container: HTMLElement
  readonly rowKeys: readonly string[]
}

export type VtestRowPanel = {
  refresh(rowKeys: readonly string[]): void
  dispose(): void
}

export const TUNING_OPEN_VTEST_ROW_EVENT = 'tuning-wizard:open-vtest-row'

const renderRowCard = (rowKey: string): HTMLElement => {
  const card = el('div', { className: 'tw-vtest-card' })
  card.append(el('strong', { className: 'tw-vtest-key' }, [rowKey]))
  const description = ROW_DESCRIPTIONS.get(rowKey)
  if (description) {
    card.append(el('p', { className: 'tw-text-soft' }, [description]))
  } else {
    card.append(el('p', { className: 'tw-text-muted' }, [
      'No description registered for this row.',
    ]))
  }
  card.append(button('Open in Visual Tests', () => {
    window.dispatchEvent(new CustomEvent(TUNING_OPEN_VTEST_ROW_EVENT, {
      detail: { rowKey },
    }))
  }, { className: 'tw-btn' }))
  return card
}

export const createVtestRowPanel = (deps: VtestRowPanelDeps): VtestRowPanel => {
  let rowKeys = deps.rowKeys

  const buildLayout = (): void => {
    while (deps.container.firstChild) deps.container.removeChild(deps.container.firstChild)
    if (rowKeys.length === 0) return
    const root = el('section', { className: 'tw-vtest-panel' })
    root.append(el('h3', { className: 'tw-card-h3' }, ['Visual tests rows']))
    root.append(el('p', { className: 'tw-text-muted' }, [
      '5-tile parameter sweeps from the Visual Tests grid that visualise this knob. '
      + 'Click "Open in Visual Tests" to see the live sweep.',
    ]))
    const list = el('div', { className: 'tw-vtest-list' })
    for (const key of rowKeys) list.append(renderRowCard(key))
    root.append(list)
    deps.container.append(root)
  }

  buildLayout()

  return {
    refresh: nextKeys => {
      rowKeys = nextKeys
      buildLayout()
    },
    dispose: () => {
      while (deps.container.firstChild) deps.container.removeChild(deps.container.firstChild)
    },
  }
}
