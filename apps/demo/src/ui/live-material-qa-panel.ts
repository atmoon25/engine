import { getLiveMaterialDebugView } from '../qa/live-material/live-material-debug-views.js'
import { runAll, runScenario } from '../qa/live-material/live-material-harness.js'
import { getLiveMaterialScenario, listLiveMaterialScenarios } from '../qa/live-material/live-material-scenarios.js'
import type {
  LiveMaterialDebugViewId, LiveMaterialFamily, LiveMaterialQAReport, LiveMaterialQAThumbnail,
  LiveMaterialScenarioId, LiveMaterialScenarioMeta, LiveMaterialScenarioResult, LiveMaterialStage,
} from '../qa/live-material/live-material-types.js'

export type LiveMaterialQAPanelDeps = {
  readonly scenarioList: HTMLElement
  readonly detailEl: HTMLElement
  readonly statusEl: HTMLElement
  readonly materialFilter: HTMLSelectElement
  readonly stageFilter: HTMLSelectElement
  readonly runOneButton: HTMLButtonElement
  readonly runAllButton: HTMLButtonElement
  readonly copyJsonButton: HTMLButtonElement
}

export type LiveMaterialQAPanel = {
  refresh(): void
}

const scenarios = listLiveMaterialScenarios()
const materialLabels: Record<LiveMaterialFamily, string> = {
  watercolor: 'Watercolor',
  oil: 'Oil',
  acrylic: 'Acrylic',
  comparison: 'Comparison',
  smudge: 'Smudge',
}
const stageLabels: Record<LiveMaterialStage, string> = {
  'blank-deposit': 'Blank deposit',
  'height-lighting': 'Height + lighting',
  'surface-interaction': 'Surface interaction',
  'drying-lifecycle': 'Drying lifecycle',
  comparison: 'Comparison',
  combined: 'Combined',
}

const unique = <T extends string>(items: readonly T[]): readonly T[] => Array.from(new Set(items))

const addOptions = (select: HTMLSelectElement, values: readonly string[], labelMap: Readonly<Record<string, string>>): void => {
  select.innerHTML = ''
  const all = document.createElement('option')
  all.value = 'all'
  all.textContent = 'All'
  select.appendChild(all)
  for (const value of values) {
    const opt = document.createElement('option')
    opt.value = value
    opt.textContent = labelMap[value] ?? value
    select.appendChild(opt)
  }
}

const renderList = (ul: HTMLElement, items: readonly string[]): void => {
  ul.innerHTML = ''
  for (const item of items) {
    const li = document.createElement('li')
    li.textContent = item
    ul.appendChild(li)
  }
}

const jsonForClipboard = (lastResult: LiveMaterialScenarioResult | null, lastReport: LiveMaterialQAReport | null): string =>
  JSON.stringify(lastReport ?? lastResult ?? { status: 'no_result' }, null, 2)

const drawThumbnail = (canvas: HTMLCanvasElement, thumbnail: LiveMaterialQAThumbnail): void => {
  canvas.width = thumbnail.width
  canvas.height = thumbnail.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const img = ctx.createImageData(thumbnail.width, thumbnail.height)
  img.data.set(thumbnail.rgba)
  ctx.putImageData(img, 0, 0)
}

const renderThumbnailPanel = (
  panel: HTMLElement,
  title: string,
  thumbnail: LiveMaterialQAThumbnail,
  description: string,
): void => {
  panel.textContent = ''
  const h3 = document.createElement('h3')
  h3.textContent = title
  const canvas = document.createElement('canvas')
  canvas.dataset.liveMaterialPreview = title.toLowerCase().replaceAll(' ', '-')
  drawThumbnail(canvas, thumbnail)
  const small = document.createElement('small')
  small.textContent = description
  panel.append(h3, canvas, small)
}

const summarizeThumbnail = (thumbnail: LiveMaterialQAThumbnail | undefined): unknown => {
  if (!thumbnail) return undefined
  return {
    width: thumbnail.width,
    height: thumbnail.height,
    rgbaBytes: thumbnail.rgba.length,
  }
}

const resultForJson = (result: LiveMaterialScenarioResult | undefined, scenarioId: LiveMaterialScenarioId): unknown => {
  if (!result) {
    const scenario = getLiveMaterialScenario(scenarioId)
    return {
      scenarioId,
      status: 'not_implemented',
      expected: scenario?.userExpectation ?? [],
      failureSigns: scenario?.failureSigns ?? [],
      requiredDebugViews: scenario?.requiredDebugViews ?? [],
      note: 'Click Run scenario or Run all to create a structured result packet.',
    }
  }
  if (!result.thumbnails) return result
  return {
    ...result,
    thumbnails: {
      normal: summarizeThumbnail(result.thumbnails.normal),
      debugViews: Object.fromEntries(
        Object.entries(result.thumbnails.debugViews)
          .map(([id, thumbnail]) => [id, summarizeThumbnail(thumbnail)]),
      ),
    },
  }
}

export const wireLiveMaterialQAPanel = (deps: LiveMaterialQAPanelDeps): LiveMaterialQAPanel => {
  const resultsById = new Map<LiveMaterialScenarioId, LiveMaterialScenarioResult>()
  let selectedId: LiveMaterialScenarioId | null = scenarios[0]?.id ?? null
  let lastResult: LiveMaterialScenarioResult | null = null
  let lastReport: LiveMaterialQAReport | null = null

  addOptions(deps.materialFilter, unique(scenarios.map(s => s.material)), materialLabels)
  addOptions(deps.stageFilter, unique(scenarios.map(s => s.stage)), stageLabels)

  const filteredScenarios = (): readonly LiveMaterialScenarioMeta[] => {
    const material = deps.materialFilter.value
    const stage = deps.stageFilter.value
    return scenarios.filter(s =>
      (material === 'all' || s.material === material)
      && (stage === 'all' || s.stage === stage),
    )
  }

  const ensureSelectedVisible = (): void => {
    const visible = filteredScenarios()
    if (!selectedId || !visible.some(s => s.id === selectedId)) selectedId = visible[0]?.id ?? null
  }

  const renderSidebar = (): void => {
    ensureSelectedVisible()
    deps.scenarioList.innerHTML = ''
    for (const scenario of filteredScenarios()) {
      const row = document.createElement('button')
      row.type = 'button'
      row.className = 'lm-qa-row'
      row.dataset.scenarioId = scenario.id
      if (scenario.id === selectedId) row.classList.add('selected')

      const badge = document.createElement('span')
      badge.className = 'lm-qa-badge'
      const result = resultsById.get(scenario.id)
      const currentScenario = getLiveMaterialScenario(scenario.id)
      const status = result?.status ?? currentScenario?.status ?? 'not_implemented'
      const statusShort: Record<string, string> = { pass: '✓', warning: '⚠', fail: '✗', not_implemented: 'NI' }
      badge.textContent = statusShort[status] ?? '·'
      if (result) badge.classList.add(result.status)
      row.appendChild(badge)

      const text = document.createElement('span')
      text.className = 'lm-qa-row-text'
      text.textContent = scenario.title
      row.appendChild(text)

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
      deps.detailEl.textContent = 'No Live Material scenarios match the current filters.'
      return
    }
    const scenario = getLiveMaterialScenario(selectedId)
    if (!scenario) return
    const result = resultsById.get(scenario.id)

    const card = document.createElement('article')
    card.className = 'lm-qa-card'
    card.id = 'live-material-qa-card'
    card.dataset.scenarioId = scenario.id
    card.dataset.material = scenario.material

    const header = document.createElement('header')
    header.className = 'lm-qa-card-header'
    const heading = document.createElement('div')
    const h2 = document.createElement('h2')
    h2.textContent = scenario.title
    const id = document.createElement('code')
    id.textContent = scenario.id
    heading.append(h2, id)
    const status = document.createElement('span')
    const statusText = result?.status ?? scenario.status
    status.className = `lm-qa-status-pill ${statusText}`
    status.textContent = statusText
    header.append(heading, status)
    card.appendChild(header)

    const meta = document.createElement('div')
    meta.className = 'lm-qa-meta-grid'
    const metaRows: readonly [string, string][] = [
      ['Material', materialLabels[scenario.material]],
      ['Stage', stageLabels[scenario.stage]],
      ['Surface', scenario.surfaceState],
      ['Brush', scenario.setup.brush],
      ['PaintSource', scenario.setup.paintSourceDescription],
      ['Stroke', scenario.setup.strokePatternDescription],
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

    const columns = document.createElement('div')
    columns.className = 'lm-qa-columns'
    const expected = document.createElement('section')
    expected.innerHTML = '<h3>Expected user behavior</h3><ul></ul>'
    renderList(expected.querySelector('ul')!, scenario.userExpectation)
    const failures = document.createElement('section')
    failures.innerHTML = '<h3>Failure signs</h3><ul></ul>'
    renderList(failures.querySelector('ul')!, scenario.failureSigns)
    columns.append(expected, failures)
    card.appendChild(columns)

    const preview = document.createElement('section')
    preview.className = 'lm-qa-preview-grid'
    const normal = document.createElement('div')
    normal.className = 'lm-qa-preview normal'
    if (result?.thumbnails?.normal) {
      renderThumbnailPanel(normal, 'Normal preview', result.thumbnails.normal, 'Rendered scenario output.')
    } else {
      normal.innerHTML = '<h3>Normal preview</h3><p>Phase 2 Batch 1 acrylic blank-deposit scenarios have renderer-backed results; later scenarios remain placeholders.</p>'
    }
    preview.appendChild(normal)
    for (const debugId of scenario.requiredDebugViews) {
      const debug = getLiveMaterialDebugView(debugId)
      const panel = document.createElement('div')
      panel.className = 'lm-qa-preview debug'
      panel.dataset.debugView = debug.id
      const thumbnail = result?.thumbnails?.debugViews[debug.id as LiveMaterialDebugViewId]
      if (thumbnail) {
        renderThumbnailPanel(panel, debug.label, thumbnail, debug.description)
      } else {
        panel.innerHTML = `<h3>${debug.label}</h3><p>${debug.phase1Placeholder}</p><small>${debug.description}</small>`
      }
      preview.appendChild(panel)
    }
    card.appendChild(preview)

    const resultPanel = document.createElement('section')
    resultPanel.className = 'lm-qa-result-panel'
    const pre = document.createElement('pre')
    pre.id = 'live-material-qa-result-json'
    pre.textContent = JSON.stringify(resultForJson(result, scenario.id), null, 2)
    resultPanel.appendChild(pre)
    card.appendChild(resultPanel)

    deps.detailEl.appendChild(card)
  }

  const refresh = (): void => {
    renderSidebar()
    renderDetail()
    deps.statusEl.textContent = `${scenarios.length} Live Material QA scenarios registered.`
  }

  deps.materialFilter.addEventListener('change', refresh)
  deps.stageFilter.addEventListener('change', refresh)
  deps.runOneButton.addEventListener('click', async () => {
    if (!selectedId) return
    deps.statusEl.textContent = `Running ${selectedId}…`
    const result = await runScenario(selectedId)
    resultsById.set(selectedId, result)
    lastResult = result
    lastReport = null
    deps.statusEl.textContent = `${selectedId}: ${result.status}`
    renderSidebar()
    renderDetail()
  })
  deps.runAllButton.addEventListener('click', async () => {
    deps.statusEl.textContent = 'Running all Live Material QA scenarios…'
    const report = await runAll()
    for (const result of report.scenarios) resultsById.set(result.scenarioId, result)
    lastReport = report
    lastResult = null
    deps.statusEl.textContent = `Run all complete: ${report.total} scenarios, status ${report.status}.`
    renderSidebar()
    renderDetail()
  })
  deps.copyJsonButton.addEventListener('click', async () => {
    const text = jsonForClipboard(lastResult, lastReport)
    await navigator.clipboard?.writeText(text)
    deps.statusEl.textContent = 'Copied Live Material QA JSON.'
  })

  refresh()
  return { refresh }
}
