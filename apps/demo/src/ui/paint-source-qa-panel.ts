/**
 * UI panel for the PaintSource QA harness.
 *
 * Layout (sidebar + main):
 *   sidebar — list of every registered scenario, grouped by category,
 *             clickable to focus that scenario in the detail pane.
 *   main    — toolbar (Run all + Run scenario + Copy JSON + status),
 *             then the focused scenario's pass/fail summary, list of
 *             assertions, optional metrics, and a small thumbnail
 *             rendered into a 2D canvas.
 *
 * The panel re-uses the same registry / runScenario / runAll
 * functions exposed via `window.__PAINT_SOURCE_QA__`. There's no
 * separate engine here — every scenario builds its own isolated
 * mock-renderer engine inside the registry, so the panel itself just
 * orchestrates calls and renders results.
 */

import {
  listScenarios, runAll, runScenario,
} from '../qa/paint-source-scenarios.js'
import type {
  PaintSourceQAReport, PaintSourceQAScenarioId,
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from '../qa/paint-source-qa-types.js'

export type PaintSourceQAPanelDeps = {
  readonly scenarioList: HTMLElement
  readonly detailEl: HTMLElement
  readonly summaryEl: HTMLElement
  readonly statusEl: HTMLElement
  readonly runAllButton: HTMLButtonElement
  readonly runOneButton: HTMLButtonElement
  readonly copyJsonButton: HTMLButtonElement
}

export type PaintSourceQAPanel = {
  refresh(): void
  dispose(): void
}

const labelCategory: Record<string, string> = {
  'stroke-basics': 'Stroke basics',
  'sampling-space': 'Sampling space',
  'image-texture': 'Image texture',
  'selected-region': 'Selected region',
  'bucket-fill': 'Bucket / fill',
  'cancel': 'Cancel',
}

/**
 * Group scenarios by category in the same order the registry
 * defines them — keeps the sidebar sections stable across runs.
 */
const groupByCategory = (
  scenarios: readonly PaintSourceQAScenarioMeta[],
): readonly { category: string; items: PaintSourceQAScenarioMeta[] }[] => {
  const seen: string[] = []
  const groups = new Map<string, PaintSourceQAScenarioMeta[]>()
  for (const s of scenarios) {
    if (!groups.has(s.category)) {
      groups.set(s.category, [])
      seen.push(s.category)
    }
    groups.get(s.category)!.push(s)
  }
  return seen.map(c => ({ category: c, items: groups.get(c)! }))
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
  // The scenario thumbnails are row-major top-down RGBA8, which is
  // exactly the buffer ImageData expects.
  const img = ctx.createImageData(tn.width, tn.height)
  img.data.set(tn.rgba)
  ctx.putImageData(img, 0, 0)
}

const renderAssertionList = (assertions: readonly PaintSourceQAScenarioResult['assertions'][number][]): HTMLElement => {
  const ul = document.createElement('ul')
  ul.className = 'ps-qa-assertions'
  for (const a of assertions) {
    const li = document.createElement('li')
    li.className = a.passed ? 'ps-qa-assertion pass' : 'ps-qa-assertion fail'
    const icon = document.createElement('span')
    icon.className = 'ps-qa-icon'
    icon.textContent = a.passed ? '✓' : '✗'
    li.appendChild(icon)
    const name = document.createElement('span')
    name.textContent = a.name
    li.appendChild(name)
    if (a.message) {
      const msg = document.createElement('div')
      msg.className = 'ps-qa-message'
      msg.textContent = a.message
      li.appendChild(msg)
    }
    ul.appendChild(li)
  }
  return ul
}

const renderMetrics = (metrics: PaintSourceQAScenarioResult['metrics']): HTMLElement => {
  const wrap = document.createElement('div')
  wrap.className = 'ps-qa-metrics'
  if (!metrics) return wrap
  const entries: [string, unknown][] = [
    ['changedPixelCount', metrics.changedPixelCount],
    ['maxFringeScore', metrics.maxFringeScore],
    ['previewFinalMismatchPixels', metrics.previewFinalMismatchPixels],
    ['outsideMaskPaintedPixels', metrics.outsideMaskPaintedPixels],
    ['sampledByteDelta', metrics.sampledByteDelta],
  ]
  for (const [k, v] of entries) {
    if (v === undefined) continue
    const row = document.createElement('div')
    row.className = 'ps-qa-metric-row'
    const key = document.createElement('span')
    key.className = 'ps-qa-metric-key'
    key.textContent = k
    const val = document.createElement('span')
    val.className = 'ps-qa-metric-val'
    val.textContent = String(v)
    row.append(key, val)
    wrap.appendChild(row)
  }
  return wrap
}

export const wirePaintSourceQAPanel = (deps: PaintSourceQAPanelDeps): PaintSourceQAPanel => {
  const scenarios = listScenarios()
  const resultsById = new Map<PaintSourceQAScenarioId, PaintSourceQAScenarioResult>()
  let selectedId: PaintSourceQAScenarioId | null = scenarios[0]?.id ?? null
  let lastReport: PaintSourceQAReport | null = null

  const renderSidebar = (): void => {
    deps.scenarioList.innerHTML = ''
    const groups = groupByCategory(scenarios)
    for (const g of groups) {
      const section = document.createElement('div')
      section.className = 'ps-qa-group'
      const heading = document.createElement('div')
      heading.className = 'ps-qa-group-heading'
      heading.textContent = labelCategory[g.category] ?? g.category
      section.appendChild(heading)
      for (const item of g.items) {
        const row = document.createElement('button')
        row.type = 'button'
        row.className = 'ps-qa-row'
        if (item.id === selectedId) row.classList.add('selected')
        const result = resultsById.get(item.id)
        const badge = document.createElement('span')
        badge.className = 'ps-qa-badge'
        if (!result) {
          badge.classList.add('pending')
          badge.textContent = '·'
        } else if (result.passed) {
          badge.classList.add('pass')
          badge.textContent = '✓'
        } else {
          badge.classList.add('fail')
          badge.textContent = '✗'
        }
        row.appendChild(badge)
        const label = document.createElement('span')
        label.textContent = item.name
        label.className = 'ps-qa-row-label'
        row.appendChild(label)
        row.addEventListener('click', () => {
          selectedId = item.id
          renderSidebar()
          renderDetail()
        })
        section.appendChild(row)
      }
      deps.scenarioList.appendChild(section)
    }
  }

  const renderDetail = (): void => {
    deps.detailEl.innerHTML = ''
    if (!selectedId) {
      deps.detailEl.textContent = 'No scenarios registered.'
      return
    }
    const meta = scenarios.find(s => s.id === selectedId)
    if (!meta) return

    const titleRow = document.createElement('div')
    titleRow.className = 'ps-qa-detail-title-row'
    const title = document.createElement('h3')
    title.textContent = meta.name
    titleRow.appendChild(title)
    const result = resultsById.get(meta.id)
    if (result) {
      const verdict = document.createElement('span')
      verdict.className = result.passed ? 'ps-qa-verdict pass' : 'ps-qa-verdict fail'
      verdict.textContent = result.passed ? 'PASS' : 'FAIL'
      titleRow.appendChild(verdict)
      const dur = document.createElement('span')
      dur.className = 'ps-qa-duration'
      dur.textContent = `${result.durationMs.toFixed(1)} ms`
      titleRow.appendChild(dur)
    }
    deps.detailEl.appendChild(titleRow)

    const desc = document.createElement('p')
    desc.className = 'ps-qa-description'
    desc.textContent = meta.description
    deps.detailEl.appendChild(desc)

    if (!result) {
      const hint = document.createElement('div')
      hint.className = 'ps-qa-hint'
      hint.textContent = 'Press “Run scenario” or “Run all” to evaluate.'
      deps.detailEl.appendChild(hint)
      return
    }

    if (result.thumbnail) {
      const canvas = document.createElement('canvas')
      canvas.className = 'ps-qa-thumb'
      drawThumbnail(canvas, result)
      deps.detailEl.appendChild(canvas)
    }
    deps.detailEl.appendChild(renderAssertionList(result.assertions))
    deps.detailEl.appendChild(renderMetrics(result.metrics))
    if (result.errorMessage) {
      const err = document.createElement('pre')
      err.className = 'ps-qa-error'
      err.textContent = result.errorMessage
      deps.detailEl.appendChild(err)
    }
  }

  const renderSummary = (): void => {
    if (!lastReport) {
      deps.summaryEl.textContent = ''
      return
    }
    const r = lastReport
    deps.summaryEl.textContent =
      `${r.passedCount}/${r.total} passed · ${r.failedCount} failed · ${r.durationMs.toFixed(0)} ms`
  }

  const setStatus = (msg: string): void => {
    deps.statusEl.textContent = msg
  }

  const handleRunOne = (): void => {
    if (!selectedId) return
    setStatus(`running ${selectedId}…`)
    // Defer to next frame so the status text actually paints before
    // the (synchronous) scenario blocks the main thread.
    requestAnimationFrame(() => {
      const r = runScenario(selectedId!)
      resultsById.set(selectedId!, r)
      setStatus(r.passed ? 'pass' : 'fail')
      renderSidebar()
      renderDetail()
    })
  }

  const handleRunAll = (): void => {
    setStatus('running all…')
    requestAnimationFrame(() => {
      const report = runAll()
      lastReport = report
      for (const r of report.scenarios) resultsById.set(r.id, r)
      setStatus(report.passed ? 'all passed' : `${report.failedCount} failed`)
      renderSidebar()
      renderDetail()
      renderSummary()
    })
  }

  const handleCopyJson = (): void => {
    const payload = lastReport
      ?? { scenarios: Array.from(resultsById.values()) }
    const text = JSON.stringify(payload, null, 2)
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text)
      setStatus('JSON copied')
    } else {
      setStatus('clipboard unavailable')
    }
  }

  deps.runAllButton.addEventListener('click', handleRunAll)
  deps.runOneButton.addEventListener('click', handleRunOne)
  deps.copyJsonButton.addEventListener('click', handleCopyJson)

  renderSidebar()
  renderDetail()
  renderSummary()

  return {
    refresh: (): void => {
      renderSidebar()
      renderDetail()
      renderSummary()
    },
    dispose: (): void => {
      deps.runAllButton.removeEventListener('click', handleRunAll)
      deps.runOneButton.removeEventListener('click', handleRunOne)
      deps.copyJsonButton.removeEventListener('click', handleCopyJson)
    },
  }
}
