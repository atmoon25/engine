/**
 * Inline PaintSource QA panel — surfaces a step-scoped subset of
 * the existing PSQA harness inside the wizard step page. Instead of
 * sending the user to the dedicated PaintSource QA tab to validate
 * a step, the wizard runs the same scenarios in-process and
 * renders pass / fail badges, assertion lists, metrics, and
 * thumbnails next to the step's other content.
 */

import {
  listScenarios, runScenario,
} from '../../qa/paint-source-scenarios.js'
import type {
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from '../../qa/paint-source-qa-types.js'
import { el, button } from './dom-helpers.js'

export type PsqaPanelDeps = {
  readonly container: HTMLElement
  readonly scenarioIds: readonly string[]
  readonly stepId: string
  readonly onScenarioComplete?: (result: PaintSourceQAScenarioResult) => void
}

export type PsqaPanel = {
  refresh(scenarioIds: readonly string[]): void
  /** Run every wired scenario, in order, and render results. */
  runAll(): Promise<void>
  dispose(): void
}

const drawThumbnail = (canvas: HTMLCanvasElement, result: PaintSourceQAScenarioResult): void => {
  const tn = result.thumbnail
  if (!tn) {
    canvas.width = 0
    canvas.height = 0
    return
  }
  canvas.width = tn.width
  canvas.height = tn.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const img = ctx.createImageData(tn.width, tn.height)
  img.data.set(tn.rgba)
  ctx.putImageData(img, 0, 0)
}

const renderAssertions = (result: PaintSourceQAScenarioResult): HTMLElement => {
  const ul = el('ul', { className: 'tw-psqa-assertions' })
  for (const a of result.assertions) {
    const li = el('li', { className: a.passed ? 'tw-psqa-pass' : 'tw-psqa-fail' })
    li.append(el('span', { className: 'tw-psqa-marker' }, [a.passed ? '✓' : '✗']))
    li.append(el('span', { className: 'tw-psqa-name' }, [a.name]))
    if (a.message) li.append(el('span', { className: 'tw-psqa-msg' }, [a.message]))
    ul.append(li)
  }
  return ul
}

const renderMetrics = (result: PaintSourceQAScenarioResult): HTMLElement | null => {
  const m = result.metrics
  if (!m) return null
  const items: string[] = []
  if (m.changedPixelCount !== undefined) items.push(`changed: ${m.changedPixelCount}`)
  if (m.maxFringeScore !== undefined) items.push(`fringe: ${m.maxFringeScore.toFixed(3)}`)
  if (m.previewFinalMismatchPixels !== undefined) items.push(`mismatch: ${m.previewFinalMismatchPixels}`)
  if (m.outsideMaskPaintedPixels !== undefined) items.push(`leak: ${m.outsideMaskPaintedPixels}`)
  if (m.sampledByteDelta !== undefined) items.push(`Δbytes: ${m.sampledByteDelta}`)
  if (items.length === 0) return null
  return el('div', { className: 'tw-psqa-metrics' }, [items.join(' · ')])
}

export const createPsqaPanel = (deps: PsqaPanelDeps): PsqaPanel => {
  let scenarioIds = deps.scenarioIds
  const cards = new Map<string, HTMLElement>()
  let summary: HTMLElement | null = null

  const allMeta = listScenarios()
  const metaById = new Map<string, PaintSourceQAScenarioMeta>(
    allMeta.map(m => [m.id, m] as const),
  )

  const renderEmpty = (): void => {
    while (deps.container.firstChild) deps.container.removeChild(deps.container.firstChild)
    cards.clear()
    summary = null
  }

  const buildLayout = (): void => {
    renderEmpty()
    if (scenarioIds.length === 0) return
    const root = el('section', { className: 'tw-psqa-panel' })
    const head = el('div', { className: 'tw-psqa-head' })
    head.append(el('h3', { className: 'tw-card-h3' }, ['PaintSource QA scenarios']))
    head.append(el('p', { className: 'tw-text-muted' }, [
      'Deterministic scenarios from the PaintSource QA harness, scoped to this step. '
      + 'Click a card to run that one, or "Run all" to validate the step in one click.',
    ]))
    const actions = el('div', { className: 'tw-psqa-actions' })
    actions.append(button('Run all', () => { void runAll() }, { className: 'tw-btn' }))
    summary = el('span', { className: 'tw-psqa-summary' })
    actions.append(summary)
    head.append(actions)
    root.append(head)

    const list = el('div', { className: 'tw-psqa-list' })
    for (const id of scenarioIds) {
      const meta = metaById.get(id)
      const card = el('div', { className: 'tw-psqa-card' })
      const titleRow = el('div', { className: 'tw-psqa-title-row' })
      const badge = el('span', { className: 'tw-psqa-badge tw-psqa-pending' }, ['—'])
      titleRow.append(badge)
      titleRow.append(el('strong', { className: 'tw-psqa-title' }, [meta?.name ?? id]))
      card.append(titleRow)
      if (meta?.description) {
        card.append(el('p', { className: 'tw-text-muted' }, [meta.description]))
      }
      const runBtn = button('Run', () => { void runOne(id) }, { className: 'tw-btn' })
      card.append(runBtn)
      const thumb = document.createElement('canvas')
      thumb.className = 'tw-psqa-thumb'
      card.append(thumb)
      const detail = el('div', { className: 'tw-psqa-detail' })
      card.append(detail)
      cards.set(id, card)
      list.append(card)
    }
    root.append(list)
    deps.container.append(root)
  }

  const writeResult = (id: string, result: PaintSourceQAScenarioResult): void => {
    const card = cards.get(id)
    if (!card) return
    const badge = card.querySelector('.tw-psqa-badge') as HTMLElement | null
    if (badge) {
      badge.classList.remove('tw-psqa-pending')
      badge.classList.toggle('tw-psqa-pass', result.passed)
      badge.classList.toggle('tw-psqa-fail', !result.passed)
      badge.textContent = result.passed ? 'PASS' : 'FAIL'
    }
    const thumb = card.querySelector('.tw-psqa-thumb') as HTMLCanvasElement | null
    if (thumb) drawThumbnail(thumb, result)
    const detail = card.querySelector('.tw-psqa-detail') as HTMLElement | null
    if (detail) {
      while (detail.firstChild) detail.removeChild(detail.firstChild)
      detail.append(renderAssertions(result))
      const metrics = renderMetrics(result)
      if (metrics) detail.append(metrics)
      if (result.errorMessage) {
        detail.append(el('p', { className: 'tw-text-warning' }, [`Threw: ${result.errorMessage}`]))
      }
      detail.append(el('p', { className: 'tw-text-muted' }, [
        `${result.durationMs.toFixed(1)} ms`,
      ]))
    }
    deps.onScenarioComplete?.(result)
  }

  const runOne = async (id: string): Promise<void> => {
    if (summary) summary.textContent = `Running ${id}…`
    try {
      const result = runScenario(id)
      writeResult(id, result)
      if (summary) summary.textContent = result.passed ? `${id}: pass` : `${id}: fail`
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (summary) summary.textContent = `${id} threw: ${msg}`
    }
  }

  const runAll = async (): Promise<void> => {
    if (scenarioIds.length === 0) return
    if (summary) summary.textContent = `Running ${scenarioIds.length} scenarios…`
    let pass = 0
    let fail = 0
    for (const id of scenarioIds) {
      try {
        const result = runScenario(id)
        writeResult(id, result)
        if (result.passed) pass++
        else fail++
      } catch {
        fail++
      }
      // Yield once per scenario so the UI can paint between runs.
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    if (summary) {
      summary.textContent = fail === 0
        ? `All ${pass} scenarios passed.`
        : `${pass} pass · ${fail} fail`
    }
  }

  buildLayout()

  return {
    refresh: nextIds => {
      scenarioIds = nextIds
      buildLayout()
    },
    runAll,
    dispose: () => {
      renderEmpty()
    },
  }
}
