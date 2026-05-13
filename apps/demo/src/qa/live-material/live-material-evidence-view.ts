/**
 * Live Material QA evidence view.
 *
 * Query-param-driven focused view that renders one scenario at a time
 * with large paint output for human and LLM visual review.
 *
 * Trigger: ?liveMaterialEvidence=1&scenario=<scenario-id>
 *
 * The view hides all page chrome and shows only the evidence container
 * with large final render, debug grid, metadata, and UX expectations.
 */

import { getLiveMaterialDebugView } from './live-material-debug-views.js'
import { runScenario } from './live-material-harness.js'
import { getLiveMaterialScenario } from './live-material-scenarios.js'
import type {
  LiveMaterialDebugViewId,
  LiveMaterialQAThumbnail,
  LiveMaterialScenarioId,
  LiveMaterialScenarioResult,
} from './live-material-types.js'

const FINAL_MIN_WIDTH = 900
const DEBUG_PANEL_MIN_WIDTH = 400

const parseUrlParams = (): { scenarioId: LiveMaterialScenarioId | null } => {
  const urlParams = new URLSearchParams(window.location.search)
  const evidence = urlParams.get('liveMaterialEvidence')
  if (evidence !== '1' && evidence !== 'true') return { scenarioId: null }
  const scenarioId = urlParams.get('scenario')
  return { scenarioId: scenarioId as LiveMaterialScenarioId | null }
}

const drawThumbnailLarge = (
  canvas: HTMLCanvasElement,
  thumbnail: LiveMaterialQAThumbnail,
  targetWidth: number,
): void => {
  const aspectRatio = thumbnail.height / thumbnail.width
  const targetHeight = Math.round(targetWidth * aspectRatio)
  canvas.width = targetWidth
  canvas.height = targetHeight
  canvas.style.width = `${targetWidth}px`
  canvas.style.height = `${targetHeight}px`
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  // Render thumbnail pixels into an offscreen canvas, then draw scaled up
  const offscreen = document.createElement('canvas')
  offscreen.width = thumbnail.width
  offscreen.height = thumbnail.height
  const offCtx = offscreen.getContext('2d')
  if (!offCtx) return
  const img = offCtx.createImageData(thumbnail.width, thumbnail.height)
  img.data.set(thumbnail.rgba)
  offCtx.putImageData(img, 0, 0)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(offscreen, 0, 0, targetWidth, targetHeight)
}

const formatMetric = (value: unknown): string => {
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return value.toLocaleString()
    const rounded = Math.round(value * 10) / 10
    return String(rounded)
  }
  return String(value)
}

const pickKeyMetrics = (
  metrics: Readonly<Record<string, number | boolean | string>> | undefined,
): [string, string][] => {
  if (!metrics) return []
  const priorityKeys = [
    'phase', 'flow', 'load', 'body', 'coveragePct', 'meanPaintedAlpha',
    'opaqueCoveragePct', 'dryBreakupPct', 'tailToStartAlphaRatio',
    'maxAlpha', 'canvasToothVisiblePct', 'ridgeDirectionScore',
    'ridgeSharpnessPct', 'visibleHeightPct', 'meanPickup',
    'directionalCarryScore', 'oldColorCarryPct', 'heightMovementPct',
    'oilCreaminessScore', 'acrylicHoldScore',
  ]
  const picked: [string, string][] = []
  for (const key of priorityKeys) {
    if (key in metrics) {
      picked.push([key, formatMetric(metrics[key])])
    }
  }
  return picked
}

const materialLabels: Record<string, string> = {
  watercolor: 'Watercolor', oil: 'Oil', acrylic: 'Acrylic',
  comparison: 'Comparison', smudge: 'Smudge',
}

const stageLabels: Record<string, string> = {
  'blank-deposit': 'Blank deposit',
  'height-lighting': 'Height + lighting',
  'surface-interaction': 'Surface interaction',
  'drying-lifecycle': 'Drying lifecycle',
  comparison: 'Comparison',
  combined: 'Combined',
}

const renderList = (ul: HTMLElement, items: readonly string[]): void => {
  ul.innerHTML = ''
  for (const item of items) {
    const li = document.createElement('li')
    li.textContent = item
    ul.appendChild(li)
  }
}

export const mountEvidenceView = async (container: HTMLElement): Promise<void> => {
  const { scenarioId } = parseUrlParams()
  if (!scenarioId) {
    container.innerHTML = '<div class="lm-evidence-error"><h2>Missing scenario</h2><p>Pass <code>?liveMaterialEvidence=1&amp;scenario=&lt;id&gt;</code> to view evidence.</p></div>'
    return
  }

  const scenario = getLiveMaterialScenario(scenarioId)
  if (!scenario) {
    container.innerHTML = `<div class="lm-evidence-error"><h2>Unknown scenario</h2><p>Scenario <code>${scenarioId}</code> is not registered.</p></div>`
    return
  }

  container.innerHTML = '<div class="lm-evidence-loading">Running scenario&hellip;</div>'

  let result: LiveMaterialScenarioResult
  try {
    result = await runScenario(scenarioId)
  } catch (err) {
    container.innerHTML = `<div class="lm-evidence-error"><h2>Scenario error</h2><p>${String(err)}</p></div>`
    return
  }

  container.innerHTML = ''
  container.setAttribute('data-evidence-scenario', scenarioId)
  container.setAttribute('data-evidence-status', result.status)

  // ── Header ──
  const header = document.createElement('header')
  header.className = 'lm-evidence-header'

  const titleGroup = document.createElement('div')
  titleGroup.className = 'lm-evidence-title-group'
  const h1 = document.createElement('h1')
  h1.textContent = scenario.title
  const idSpan = document.createElement('code')
  idSpan.textContent = scenario.id
  titleGroup.append(h1, idSpan)

  const statusPill = document.createElement('span')
  statusPill.className = `lm-evidence-status ${result.status}`
  statusPill.textContent = result.status

  header.append(titleGroup, statusPill)
  container.appendChild(header)

  // ── Meta row ──
  const meta = document.createElement('div')
  meta.className = 'lm-evidence-meta'
  const metaItems: [string, string][] = [
    ['Material', materialLabels[scenario.material] ?? scenario.material],
    ['Phase', stageLabels[scenario.stage] ?? scenario.stage],
    ['Surface', scenario.surfaceState],
    ['Brush', scenario.setup.brush],
    ['PaintSource', scenario.setup.paintSourceDescription],
    ['Stroke', scenario.setup.strokePatternDescription],
  ]
  for (const [key, value] of metaItems) {
    const item = document.createElement('span')
    item.className = 'lm-evidence-meta-item'
    item.innerHTML = `<strong>${key}:</strong> ${value}`
    meta.appendChild(item)
  }
  container.appendChild(meta)

  // ── Metrics row ──
  const keyMetrics = pickKeyMetrics(result.metrics)
  if (keyMetrics.length > 0) {
    const metricsRow = document.createElement('div')
    metricsRow.className = 'lm-evidence-metrics'
    for (const [key, value] of keyMetrics) {
      const item = document.createElement('span')
      item.className = 'lm-evidence-metric'
      item.innerHTML = `<strong>${key}:</strong> ${value}`
      metricsRow.appendChild(item)
    }
    container.appendChild(metricsRow)
  }

  // ── UX columns ──
  const uxColumns = document.createElement('div')
  uxColumns.className = 'lm-evidence-ux-columns'

  const expectedSection = document.createElement('section')
  expectedSection.className = 'lm-evidence-ux'
  expectedSection.innerHTML = '<h2>Expected user behavior</h2><ul></ul>'
  renderList(expectedSection.querySelector('ul')!, scenario.userExpectation)

  const failureSection = document.createElement('section')
  failureSection.className = 'lm-evidence-failures'
  failureSection.innerHTML = '<h2>Failure signs</h2><ul></ul>'
  renderList(failureSection.querySelector('ul')!, scenario.failureSigns)

  uxColumns.append(expectedSection, failureSection)
  container.appendChild(uxColumns)

  // ── Summary ──
  if (result.summary) {
    const summaryEl = document.createElement('p')
    summaryEl.className = 'lm-evidence-summary'
    summaryEl.textContent = result.summary
    container.appendChild(summaryEl)
  }

  // ── Final render (large) ──
  const finalSection = document.createElement('section')
  finalSection.className = 'lm-evidence-final'
  finalSection.setAttribute('data-evidence-section', 'final')
  const finalH2 = document.createElement('h2')
  finalH2.textContent = 'Final color render'
  finalSection.appendChild(finalH2)

  if (result.thumbnails?.normal) {
    const canvas = document.createElement('canvas')
    canvas.setAttribute('data-evidence-image', 'final')
    drawThumbnailLarge(canvas, result.thumbnails.normal, FINAL_MIN_WIDTH)
    finalSection.appendChild(canvas)
  } else {
    const placeholder = document.createElement('p')
    placeholder.className = 'lm-evidence-placeholder'
    placeholder.textContent = 'No render output available for this scenario.'
    finalSection.appendChild(placeholder)
  }
  container.appendChild(finalSection)

  // ── Debug grid ──
  const debugSection = document.createElement('section')
  debugSection.className = 'lm-evidence-debug-grid'
  debugSection.setAttribute('data-evidence-section', 'debug-grid')
  const debugH2 = document.createElement('h2')
  debugH2.textContent = 'Debug views'
  debugSection.appendChild(debugH2)

  const grid = document.createElement('div')
  grid.className = 'lm-evidence-grid'

  for (const debugId of scenario.requiredDebugViews) {
    const def = getLiveMaterialDebugView(debugId)
    const panel = document.createElement('div')
    panel.className = 'lm-evidence-debug-panel'
    panel.setAttribute('data-evidence-debug', debugId)

    const h3 = document.createElement('h3')
    h3.textContent = def.label
    panel.appendChild(h3)

    const thumbnail = result.thumbnails?.debugViews[debugId as LiveMaterialDebugViewId]
    if (thumbnail) {
      const canvas = document.createElement('canvas')
      canvas.setAttribute('data-evidence-image', `debug-${debugId}`)
      drawThumbnailLarge(canvas, thumbnail, DEBUG_PANEL_MIN_WIDTH)
      panel.appendChild(canvas)
    } else {
      const placeholder = document.createElement('p')
      placeholder.className = 'lm-evidence-placeholder'
      placeholder.textContent = def.phase1Placeholder
      panel.appendChild(placeholder)
    }

    const desc = document.createElement('small')
    desc.textContent = def.description
    panel.appendChild(desc)

    grid.appendChild(panel)
  }

  debugSection.appendChild(grid)
  container.appendChild(debugSection)
}
