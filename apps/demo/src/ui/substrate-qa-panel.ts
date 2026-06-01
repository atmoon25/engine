import { runAll, runScenario } from '../qa/substrate/substrate-harness.js'
import { getSubstrateScenario, listSubstrateScenarios } from '../qa/substrate/substrate-scenarios.js'
import { renderSubstrateScenario } from '../qa/substrate/substrate-scenario-renderer.js'
import type {
  SubstrateQAReportEntry,
  SubstrateQAScenarioId,
  SubstrateReviewStatus,
} from '../qa/substrate/substrate-qa-types.js'

export type SubstrateQAPanelDeps = {
  readonly scenarioList: HTMLElement
  readonly detailEl: HTMLElement
  readonly statusEl: HTMLElement
  readonly runAllButton: HTMLButtonElement
  readonly runOneButton: HTMLButtonElement
  readonly copyJsonButton: HTMLButtonElement
}

export type SubstrateQAPanel = {
  refresh(): void
}

const scenarios = listSubstrateScenarios()

const reviewLabels: Record<SubstrateReviewStatus, string> = {
  not_reviewed: 'Not reviewed',
  pass: 'Pass',
  warning: 'Warning',
  fail: 'Fail',
}

const renderList = (ul: HTMLElement, items: readonly string[]): void => {
  ul.innerHTML = ''
  for (const item of items) {
    const li = document.createElement('li')
    li.textContent = item
    ul.appendChild(li)
  }
}

const jsonForClipboard = (
  lastReport: SubstrateQAReportEntry[] | null,
  lastResult: Awaited<ReturnType<typeof runScenario>> | null,
): string => {
  if (lastReport && lastReport.length > 0) return JSON.stringify(lastReport, null, 2)
  if (lastResult?.reportEntry) return JSON.stringify(lastResult.reportEntry, null, 2)
  return JSON.stringify({ status: 'no_result' }, null, 2)
}

export const wireSubstrateQAPanel = (deps: SubstrateQAPanelDeps): SubstrateQAPanel => {
  const reportByScenarioId = new Map<SubstrateQAScenarioId, SubstrateQAReportEntry>()
  let selectedId: SubstrateQAScenarioId | null = scenarios[0]?.id ?? null
  let lastReport: SubstrateQAReportEntry[] | null = null
  let lastResult: Awaited<ReturnType<typeof runScenario>> | null = null

  const renderSidebar = (): void => {
    deps.scenarioList.innerHTML = ''
    for (const scenario of scenarios) {
      const row = document.createElement('div')
      row.className = 'sq-qa-row'
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', scenario.id === selectedId ? 'true' : 'false')
      row.dataset.scenarioId = scenario.id

      if (scenario.id === selectedId) {
        row.classList.add('selected')
      }

      const reportEntry = reportByScenarioId.get(scenario.id)
      const status = reportEntry?.status ?? scenario.status

      const title = document.createElement('span')
      title.className = 'sq-qa-row-title'
      title.textContent = scenario.title

      const badge = document.createElement('span')
      badge.className = `sq-qa-badge ${status}`
      badge.textContent = status

      row.append(title, badge)
      row.addEventListener('click', () => {
        selectedId = scenario.id
        renderSidebar()
        renderDetail()
      })

      deps.scenarioList.appendChild(row)
    }
  }

  const renderDetail = (): void => {
    deps.detailEl.innerHTML = ''
    if (!selectedId) {
      deps.detailEl.textContent = 'Select a scenario to view details.'
      return
    }

    const scenario = getSubstrateScenario(selectedId)
    if (!scenario) {
      deps.detailEl.textContent = `Scenario not found: ${selectedId}`
      return
    }

    const reportEntry = reportByScenarioId.get(selectedId)
    const reviewStatus = reportEntry?.reviewerVerdict ?? 'not_reviewed'

    const card = document.createElement('div')
    card.className = 'sq-qa-card'
    card.dataset.scenarioId = scenario.id

    // Header
    const header = document.createElement('header')
    header.className = 'sq-qa-card-header'
    const heading = document.createElement('div')
    const h2 = document.createElement('h2')
    h2.textContent = scenario.title
    const id = document.createElement('code')
    id.textContent = scenario.id
    heading.append(h2, id)
    const status = document.createElement('span')
    const statusText = reportEntry?.status ?? scenario.status
    status.className = `sq-qa-status-pill ${statusText}`
    status.textContent = statusText
    header.append(heading, status)
    card.appendChild(header)

    // Meta grid
    const meta = document.createElement('div')
    meta.className = 'sq-qa-meta-grid'
    const metaRows: readonly [string, string][] = [
      ['Surface', scenario.surface],
      ['Debug channel', scenario.debugChannel],
      ['Reviewer verdict', reviewLabels[reviewStatus]],
      ...(scenario.brushId ? [['Brush', scenario.brushId] as [string, string]] : []),
      ...(scenario.pressure !== undefined ? [['Pressure', String(scenario.pressure)] as [string, string]] : []),
      ...(scenario.passCount !== undefined ? [['Passes', String(scenario.passCount)] as [string, string]] : []),
      ...(scenario.reviewStrength !== undefined ? [['Review strength', `×${String(scenario.reviewStrength)}`] as [string, string]] : []),
    ]
    for (const [key, value] of metaRows) {
      const item = document.createElement('div')
      const k = document.createElement('span')
      k.textContent = key
      const v = document.createElement('strong')
      v.textContent = value
      item.append(k, v)
      meta.appendChild(item)
    }
    card.appendChild(meta)

    // Columns: expected + failure signs
    const columns = document.createElement('div')
    columns.className = 'sq-qa-columns'
    const expected = document.createElement('section')
    expected.innerHTML = '<h3>Expected qualities</h3><ul></ul>'
    renderList(expected.querySelector('ul')!, scenario.expected)
    const failures = document.createElement('section')
    failures.innerHTML = '<h3>Failure signs</h3><ul></ul>'
    renderList(failures.querySelector('ul')!, scenario.failureSigns)
    columns.append(expected, failures)
    card.appendChild(columns)

    // Live preview canvas
    const previewSection = document.createElement('section')
    previewSection.className = 'sq-qa-section'
    const previewHeader = document.createElement('div')
    previewHeader.style.display = 'flex'
    previewHeader.style.alignItems = 'center'
    previewHeader.style.gap = '8px'
    const h3 = document.createElement('h3')
    h3.textContent = 'Live preview'
    const renderBtn = document.createElement('button')
    renderBtn.textContent = 'Render'
    const loadingSpan = document.createElement('span')
    loadingSpan.textContent = ''
    loadingSpan.className = 'sq-qa-muted'
    previewHeader.append(h3, renderBtn, loadingSpan)
    previewSection.appendChild(previewHeader)

    const previewCanvas = document.createElement('canvas')
    previewCanvas.width = 256
    previewCanvas.height = 192
    previewCanvas.style.cssText = 'border:1px solid #444;border-radius:4px;max-width:100%;image-rendering:pixelated;margin-top:4px'
    previewCanvas.dataset.scenarioId = scenario.id
    previewSection.appendChild(previewCanvas)

    let rendering = false
    renderBtn.addEventListener('click', async () => {
      if (rendering) return
      rendering = true
      loadingSpan.textContent = 'rendering…'
      renderBtn.disabled = true
      const result = await renderSubstrateScenario(previewCanvas, scenario)
      const diag = result.diagnostics

      // Build debug info
      const debugLines: string[] = []
      debugLines.push(`Stage: ${diag.strokeStage}`)
      debugLines.push(`Canvas: ${result.width}x${result.height}`)
      debugLines.push(`Non-white pixels: ${diag.nonWhitePixels}`)
      debugLines.push(`Non-transparent pixels: ${diag.nonTransparentPixels}`)
      if (result.error) debugLines.push(`Error: ${result.error}`)

      // Pixel validation
      const hasContent = diag.nonWhitePixels > 50
      let statusText: string
      if (!result.ok && result.error) {
        statusText = `Error: ${result.error}`
        loadingSpan.style.color = 'red'
      } else if (hasContent) {
        statusText = `Rendered ✓ (${diag.nonWhitePixels} non-white px)`
        loadingSpan.style.color = 'green'
      } else {
        statusText = `Rendered but BLANK (no non-white pixels)`
        loadingSpan.style.color = 'red'
      }
      loadingSpan.textContent = statusText
      loadingSpan.style.fontSize = '0.8em'
      renderBtn.disabled = false
      rendering = false

      // Draw pixel data onto the PREVIEW canvas via 2D context
      if (result.pixels.length > 0) {
        const ctx = previewCanvas.getContext('2d')
        if (ctx) {
          const imageData = ctx.createImageData(result.width, result.height)
          imageData.data.set(result.pixels)
          ctx.putImageData(imageData, 0, 0)
        }
      }

      // Show debug info below canvas
      const existingDebug = previewCanvas.parentElement?.querySelector('.sq-qa-debug')
      if (existingDebug) existingDebug.remove()
      const debugPre = document.createElement('pre')
      debugPre.className = 'sq-qa-debug'
      debugPre.style.cssText = 'font-size:0.7em;color:#888;margin-top:4px;max-height:100px;overflow:auto'
      debugPre.textContent = debugLines.join('\n')
      previewCanvas.insertAdjacentElement('afterend', debugPre)
    })
    card.appendChild(previewSection)

    // Thresholds
    const thresholdEntries = Object.entries(scenario.thresholds)
    if (thresholdEntries.length > 0) {
      const thr = document.createElement('section')
      thr.className = 'sq-qa-section'
      thr.innerHTML = '<h3>Thresholds</h3>'
      const ul = document.createElement('ul')
      for (const [key, value] of thresholdEntries) {
        const li = document.createElement('li')
        li.textContent = `${key}: ${value}`
        ul.appendChild(li)
      }
      thr.appendChild(ul)
      card.appendChild(thr)
    }

    // Metrics placeholder
    const metricsSection = document.createElement('section')
    metricsSection.className = 'sq-qa-section'
    metricsSection.innerHTML = '<h3>Metrics</h3>'
    const metricsPre = document.createElement('pre')
    metricsPre.textContent = reportEntry?.metrics
      ? JSON.stringify(reportEntry.metrics, null, 2)
      : '(not populated — Phase 4)'
    metricsSection.appendChild(metricsPre)
    card.appendChild(metricsSection)

    // Screenshot placeholder
    const screenshotSection = document.createElement('section')
    screenshotSection.className = 'sq-qa-section'
    screenshotSection.innerHTML = '<h3>Screenshot</h3>'
    if (reportEntry?.screenshotPath) {
      const img = document.createElement('img')
      img.src = reportEntry.screenshotPath
      img.alt = `Screenshot for ${scenario.id}`
      img.style.maxWidth = '100%'
      screenshotSection.appendChild(img)
    } else {
      const p = document.createElement('p')
      p.className = 'sq-qa-muted'
      p.textContent = '(no screenshot — Phase 4)'
      screenshotSection.appendChild(p)
    }
    card.appendChild(screenshotSection)

    // LLM review prompt
    const promptSection = document.createElement('section')
    promptSection.className = 'sq-qa-section'
    promptSection.innerHTML = '<h3>LLM review prompt</h3>'
    const promptPre = document.createElement('pre')
    promptPre.textContent = reportEntry?.llmReviewPrompt ?? '(not generated)'
    promptSection.appendChild(promptPre)
    card.appendChild(promptSection)

    // Human review notes
    const notesSection = document.createElement('section')
    notesSection.className = 'sq-qa-section'
    notesSection.innerHTML = '<h3>Human review notes</h3>'
    const notesArea = document.createElement('textarea')
    notesArea.className = 'sq-qa-notes'
    notesArea.rows = 4
    notesArea.placeholder = 'Enter review notes…'
    notesArea.value = reportEntry?.humanReviewNotes ?? ''
    notesArea.addEventListener('input', () => {
      if (!selectedId) return
      const entry = reportByScenarioId.get(selectedId)
      if (entry) {
        reportByScenarioId.set(selectedId, { ...entry, humanReviewNotes: notesArea.value })
      }
    })
    notesSection.appendChild(notesArea)
    card.appendChild(notesSection)

    // Review status controls
    const reviewSection = document.createElement('section')
    reviewSection.className = 'sq-qa-section'
    reviewSection.innerHTML = '<h3>Review status</h3>'
    const reviewRow = document.createElement('div')
    reviewRow.className = 'sq-qa-review-row'

    const statusFields: { key: keyof SubstrateQAReportEntry; label: string }[] = [
      { key: 'humanReviewStatus', label: 'Human' },
      { key: 'llmReviewStatus', label: 'LLM' },
    ]

    for (const { key, label } of statusFields) {
      const group = document.createElement('div')
      group.className = 'sq-qa-review-group'
      const labelEl = document.createElement('span')
      labelEl.className = 'sq-qa-review-label'
      labelEl.textContent = label
      const select = document.createElement('select')
      select.className = 'sq-qa-review-select'
      const currentValue = reportEntry?.[key as 'humanReviewStatus' | 'llmReviewStatus'] ?? 'not_reviewed'
      for (const statusVal of ['not_reviewed', 'pass', 'warning', 'fail'] as const) {
        const opt = document.createElement('option')
        opt.value = statusVal
        opt.textContent = reviewLabels[statusVal]
        opt.selected = statusVal === currentValue
        select.appendChild(opt)
      }
      select.addEventListener('change', () => {
        if (!selectedId) return
        const entry = reportByScenarioId.get(selectedId)
        if (entry) {
          const updated = { ...entry, [key]: select.value as SubstrateReviewStatus }
          // Update reviewerVerdict to the worst of the two
          const human = key === 'humanReviewStatus' ? select.value : updated.humanReviewStatus
          const llm = key === 'llmReviewStatus' ? select.value : updated.llmReviewStatus
          updated.reviewerVerdict = worstStatus(human as SubstrateReviewStatus, llm as SubstrateReviewStatus)
          reportByScenarioId.set(selectedId, updated)
          renderDetail()
        }
      })
      group.append(labelEl, select)
      reviewRow.appendChild(group)
    }
    reviewSection.appendChild(reviewRow)
    card.appendChild(reviewSection)

    // Report JSON panel
    const resultPanel = document.createElement('section')
    resultPanel.className = 'sq-qa-result-panel'
    const pre = document.createElement('pre')
    pre.id = 'substrate-qa-result-json'
    pre.textContent = JSON.stringify(reportEntry ?? {
      scenarioId: scenario.id,
      status: scenario.status,
      expected: scenario.expected,
      failureSigns: scenario.failureSigns,
      note: 'Click Run Scenario or Run All to create a structured result packet.',
    }, null, 2)
    resultPanel.appendChild(pre)
    card.appendChild(resultPanel)

    deps.detailEl.appendChild(card)
  }

  const refresh = (): void => {
    renderSidebar()
    renderDetail()
    deps.statusEl.textContent = `${scenarios.length} Substrate QA scenarios registered.`
  }

  deps.runOneButton.addEventListener('click', async () => {
    if (!selectedId) return
    deps.statusEl.textContent = `Running ${selectedId}…`
    const result = await runScenario(selectedId)
    if (result.reportEntry) {
      reportByScenarioId.set(selectedId, result.reportEntry)
    }
    lastResult = result
    lastReport = null
    deps.statusEl.textContent = `${selectedId}: ${result.scenario.status}`
    renderSidebar()
    renderDetail()
  })

  deps.runAllButton.addEventListener('click', async () => {
    deps.statusEl.textContent = 'Running all Substrate QA scenarios…'
    const result = await runAll()
    for (const entry of result.report) {
      reportByScenarioId.set(entry.scenarioId, entry)
    }
    lastReport = result.report
    lastResult = null
    deps.statusEl.textContent = `Run all complete: ${result.scenarios.length} scenarios.`
    renderSidebar()
    renderDetail()
  })

  deps.copyJsonButton.addEventListener('click', async () => {
    const text = jsonForClipboard(lastReport, lastResult)
    await navigator.clipboard?.writeText(text)
    deps.statusEl.textContent = 'Copied Substrate QA JSON.'
  })

  refresh()
  return { refresh }
}

const statusRank: Record<SubstrateReviewStatus, number> = {
  not_reviewed: 0,
  pass: 1,
  warning: 2,
  fail: 3,
}

function worstStatus(a: SubstrateReviewStatus, b: SubstrateReviewStatus): SubstrateReviewStatus {
  return statusRank[a] >= statusRank[b] ? a : b
}
