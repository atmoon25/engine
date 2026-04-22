/**
 * "Brush Eval" demo tab. Visible, inspectable UI wrapper around the
 * headless `EvalRuntime`. See `docs/brush-evaluation.md` for user docs.
 *
 * Layout:
 *   left pane  — scenarios grouped by family; click to select
 *   main pane  — documented intention, sweep values, render canvas,
 *                metrics table, verdict chip, check results,
 *                visual-review questions.
 *   toolbar    — base preset select · family filter · fast toggle ·
 *                Run scenario · Run all · download report · copy JSON.
 */

import type { BrushWorkbench } from '../brushes/workbench.js'
import { createEvalRuntime, type EvalRuntime } from '../eval/runtime.js'
import { INTENT_REGISTRY, listFamilies } from '../eval/intent-registry.js'
import { renderReportJson, renderReportMarkdown } from '../eval/report.js'
import type {
  EvalFamily,
  EvalIntent,
  ScenarioResult,
  Verdict,
} from '../eval/types.js'

export type EvalPanel = {
  refresh(): void
  dispose(): void
}

export type EvalPanelDeps = {
  readonly workbench: BrushWorkbench
  readonly canvas: HTMLCanvasElement
  readonly basePresetSelect: HTMLSelectElement
  readonly familySelect: HTMLSelectElement
  readonly fastToggle: HTMLInputElement
  readonly scenarioList: HTMLElement
  readonly intentEl: HTMLElement
  readonly sweepEl: HTMLElement
  readonly verdictEl: HTMLElement
  readonly metricsEl: HTMLElement
  readonly checksEl: HTMLElement
  readonly visualReviewEl: HTMLElement
  readonly runButton: HTMLButtonElement
  readonly runAllButton: HTMLButtonElement
  readonly downloadButton: HTMLButtonElement
  readonly copyJsonButton: HTMLButtonElement
  readonly statusEl: HTMLElement
}

export const wireEvalPanel = (deps: EvalPanelDeps): EvalPanel => {
  const {
    workbench, canvas, basePresetSelect, familySelect, fastToggle,
    scenarioList, intentEl, sweepEl, verdictEl, metricsEl, checksEl,
    visualReviewEl, runButton, runAllButton, downloadButton, copyJsonButton,
    statusEl,
  } = deps

  let selectedId: string | null = null
  const resultsById = new Map<string, ScenarioResult>()

  const runtime: EvalRuntime = createEvalRuntime({
    workbench,
    canvas,
    onProgress: (p) => {
      const counts = p.verdictCounts
      const bits: string[] = []
      bits.push(`${p.completed}/${p.total}`)
      for (const v of ['PASS', 'PARTIAL', 'FAIL', 'UNCLEAR'] as const) {
        if (counts[v] > 0) bits.push(`${v}=${counts[v]}`)
      }
      if (p.currentIntentId) bits.push(`· ${p.currentIntentId}`)
      statusEl.textContent = bits.join(' ')
    },
    onScenarioDone: (r) => {
      resultsById.set(r.intentId, r)
      renderResultsIntoList()
      if (r.intentId === selectedId) renderDetail()
    },
  })

  // --- Preset + family selectors ------------------------------------------

  const populatePresets = (): void => {
    basePresetSelect.innerHTML = ''
    for (const b of workbench.list()) {
      const opt = document.createElement('option')
      opt.value = b.id
      opt.textContent = b.name ?? b.id
      basePresetSelect.appendChild(opt)
    }
    basePresetSelect.value = runtime.getBasePresetId()
  }

  const populateFamilies = (): void => {
    familySelect.innerHTML = ''
    const all = document.createElement('option')
    all.value = '__all__'
    all.textContent = 'All families'
    familySelect.appendChild(all)
    for (const fam of listFamilies()) {
      const opt = document.createElement('option')
      opt.value = fam
      opt.textContent = fam
      familySelect.appendChild(opt)
    }
    familySelect.value = 'watercolor'
  }

  const currentFamily = (): EvalFamily | null => {
    const v = familySelect.value
    return v === '__all__' ? null : (v as EvalFamily)
  }

  // --- Scenario list ------------------------------------------------------

  const filteredIntents = (): readonly EvalIntent[] => {
    const fam = currentFamily()
    return fam ? INTENT_REGISTRY.filter(i => i.family === fam) : INTENT_REGISTRY
  }

  const verdictClass = (v: Verdict): string => `eval-verdict eval-verdict-${v.toLowerCase()}`

  const renderResultsIntoList = (): void => {
    scenarioList.innerHTML = ''
    const intents = filteredIntents()
    const bySection = new Map<string, EvalIntent[]>()
    for (const i of intents) {
      const bucket = bySection.get(i.section) ?? []
      bucket.push(i)
      bySection.set(i.section, bucket)
    }
    for (const [section, items] of bySection) {
      const heading = document.createElement('div')
      heading.className = 'eval-section-heading'
      heading.textContent = section
      scenarioList.appendChild(heading)
      for (const intent of items) {
        const row = document.createElement('button')
        row.type = 'button'
        row.className = 'eval-scenario'
        row.dataset.intentId = intent.id
        if (intent.id === selectedId) row.classList.add('is-selected')
        const name = document.createElement('span')
        name.className = 'eval-scenario-name'
        name.textContent = intent.setting
        row.appendChild(name)
        const result = resultsById.get(intent.id)
        const chip = document.createElement('span')
        chip.className = verdictClass(result?.verdict ?? 'UNCLEAR')
        chip.textContent = result ? result.verdict : '—'
        row.appendChild(chip)
        row.addEventListener('click', () => {
          selectedId = intent.id
          renderResultsIntoList()
          renderDetail()
        })
        scenarioList.appendChild(row)
      }
    }
  }

  // --- Scenario detail pane -----------------------------------------------

  const renderDetail = (): void => {
    const intent = INTENT_REGISTRY.find(i => i.id === selectedId)
    if (!intent) {
      intentEl.textContent = 'Select a scenario on the left to see its documented intention and run it.'
      sweepEl.textContent = ''
      verdictEl.textContent = ''
      verdictEl.className = ''
      metricsEl.innerHTML = ''
      checksEl.innerHTML = ''
      visualReviewEl.innerHTML = ''
      return
    }
    intentEl.innerHTML = ''
    const heading = document.createElement('div')
    heading.className = 'eval-detail-heading'
    heading.textContent = `${intent.section} · ${intent.setting}`
    intentEl.appendChild(heading)
    const paragraph = document.createElement('p')
    paragraph.textContent = intent.intention
    intentEl.appendChild(paragraph)
    const meta = document.createElement('div')
    meta.className = 'eval-detail-meta'
    meta.innerHTML = `
      <div><strong>Family</strong>: ${intent.family}</div>
      <div><strong>Varies</strong>: ${intent.varies.join(', ') || '—'}</div>
      <div><strong>Fixed</strong>: ${intent.fixed.join(', ') || '—'}</div>`
    intentEl.appendChild(meta)
    sweepEl.textContent = `Sweep: ${intent.sweepValues.map(v => String(v)).join(' · ')}`

    const result = resultsById.get(intent.id)
    if (!result) {
      verdictEl.textContent = 'Not yet run'
      verdictEl.className = 'eval-verdict eval-verdict-unclear'
      metricsEl.innerHTML = ''
      checksEl.innerHTML = ''
    } else {
      verdictEl.textContent = result.verdict
      verdictEl.className = verdictClass(result.verdict)
      renderMetricsTable(result)
      renderChecksList(result)
    }

    visualReviewEl.innerHTML = ''
    if (intent.visualReview.length > 0) {
      const title = document.createElement('div')
      title.className = 'eval-subheading'
      title.textContent = 'Visual review'
      visualReviewEl.appendChild(title)
      const ul = document.createElement('ul')
      for (const q of intent.visualReview) {
        const li = document.createElement('li')
        li.textContent = q
        ul.appendChild(li)
      }
      visualReviewEl.appendChild(ul)
    }
    if (intent.knownLimitations?.length) {
      const title = document.createElement('div')
      title.className = 'eval-subheading'
      title.textContent = 'Known limitations'
      visualReviewEl.appendChild(title)
      const ul = document.createElement('ul')
      for (const q of intent.knownLimitations) {
        const li = document.createElement('li')
        li.textContent = q
        ul.appendChild(li)
      }
      visualReviewEl.appendChild(ul)
    }
  }

  const renderMetricsTable = (result: ScenarioResult): void => {
    metricsEl.innerHTML = ''
    if (result.metrics.length === 0) {
      metricsEl.textContent = 'No metrics (render failed).'
      return
    }
    const table = document.createElement('table')
    table.className = 'eval-metrics-table'
    const header = document.createElement('tr')
    for (const h of ['#', 'label', 'meanLum', 'coverage', 'stdDev', 'hue°', 'sat']) {
      const th = document.createElement('th')
      th.textContent = h
      header.appendChild(th)
    }
    table.appendChild(header)
    for (const m of result.metrics) {
      const tr = document.createElement('tr')
      for (const value of [
        String(m.tileIndex),
        m.label,
        m.meanLuminance.toFixed(3),
        m.coverage.toFixed(3),
        m.luminanceStdDev.toFixed(3),
        m.hueDeg.toFixed(1),
        m.saturation.toFixed(3),
      ]) {
        const td = document.createElement('td')
        td.textContent = value
        tr.appendChild(td)
      }
      table.appendChild(tr)
    }
    metricsEl.appendChild(table)
  }

  const renderChecksList = (result: ScenarioResult): void => {
    checksEl.innerHTML = ''
    if (result.checks.length === 0) {
      checksEl.textContent = result.notes ?? ''
      return
    }
    const ul = document.createElement('ul')
    ul.className = 'eval-checks'
    for (const c of result.checks) {
      const li = document.createElement('li')
      li.className = c.pass ? 'eval-check-ok' : 'eval-check-miss'
      li.textContent = `${c.pass ? '✓' : '✗'} ${c.signal.kind} — ${c.details}`
      ul.appendChild(li)
    }
    checksEl.appendChild(ul)
    if (result.notes) {
      const note = document.createElement('p')
      note.className = 'eval-notes'
      note.textContent = result.notes
      checksEl.appendChild(note)
    }
  }

  // --- Actions ------------------------------------------------------------

  const withDisabledButtons = async (fn: () => Promise<void>): Promise<void> => {
    const all = [runButton, runAllButton, basePresetSelect, familySelect, fastToggle]
    for (const el of all) (el as HTMLButtonElement).disabled = true
    try { await fn() }
    finally { for (const el of all) (el as HTMLButtonElement).disabled = false }
  }

  runButton.addEventListener('click', () => {
    if (!selectedId) return
    const id = selectedId
    void withDisabledButtons(async () => {
      await runtime.global.run(id, { fast: fastToggle.checked })
    })
  })

  runAllButton.addEventListener('click', () => {
    void withDisabledButtons(async () => {
      const fam = currentFamily()
      const opts = fam ? { fast: fastToggle.checked, families: [fam] } : { fast: fastToggle.checked }
      await runtime.global.runAll(opts)
    })
  })

  downloadButton.addEventListener('click', () => {
    const payload = runtime.global.getReport()
    const md = renderReportMarkdown(payload)
    const blob = new Blob([md], { type: 'text/markdown' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `brush-eval-${payload.generatedAt.replace(/[:.]/g, '-')}.md`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  })

  copyJsonButton.addEventListener('click', () => {
    const payload = runtime.global.getReport()
    const json = renderReportJson(payload)
    void navigator.clipboard?.writeText(json).then(
      () => { statusEl.textContent = `JSON copied (${json.length} bytes)` },
      () => { statusEl.textContent = 'Clipboard copy failed' },
    )
  })

  basePresetSelect.addEventListener('change', () => {
    runtime.setBasePreset(basePresetSelect.value)
    resultsById.clear()
    renderResultsIntoList()
    renderDetail()
  })

  familySelect.addEventListener('change', () => {
    renderResultsIntoList()
  })

  // --- Init ---------------------------------------------------------------

  populatePresets()
  populateFamilies()
  renderResultsIntoList()
  renderDetail()

  // Expose global handle so the CLI can drive the panel.
  ;(window as unknown as { __BRUSH_EVAL__?: unknown }).__BRUSH_EVAL__ = runtime.global

  return {
    refresh: () => {
      populatePresets()
      renderResultsIntoList()
      renderDetail()
    },
    dispose: () => {
      runtime.dispose()
    },
  }
}
