// Capture screenshots of the Live Material QA diagnostic cards.
//
// Workflow:
//   Terminal A:  pnpm --filter @drawtopia/engine-demo dev
//   Terminal B:  pnpm capture:live-material-tests
//
// Output: screenshots/live-material/index.json
//         screenshots/live-material/<material>/<scenarioId>-page.png
//         screenshots/live-material/<material>/<scenarioId>-evidence.png
//         screenshots/live-material/<material>/<scenarioId>-final.png
//         screenshots/live-material/<material>/<scenarioId>-debug-grid.png
//
// Phase 1 intentionally captures not_implemented diagnostic cards so the
// screenshot loop exists before final oil/acrylic simulation work begins.

import { chromium, type Page } from 'playwright'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { existsSync } from 'node:fs'

const PORT = Number(process.env.PORT ?? 5174)
const ORIGIN = `http://localhost:${PORT}`
const OUTDIR = 'screenshots/live-material'

const resolveChromium = (): string | undefined => {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH
  const candidates = [
    '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
    '/opt/pw-browsers/chromium/chrome-linux/chrome',
  ]
  return candidates.find(p => existsSync(p))
}

type ScenarioMeta = {
  readonly id: string
  readonly title: string
  readonly material: string
  readonly stage: string
  readonly surfaceState: string
}

type ScenarioResult = {
  readonly scenarioId: string
  readonly status: string
  readonly summary?: string
  readonly metrics?: Readonly<Record<string, number | boolean | string>>
}

const materialDir = (material: string): string => (material === 'comparison' ? 'comparison' : material)

const main = async (): Promise<void> => {
  await rm(OUTDIR, { recursive: true, force: true })
  await mkdir(OUTDIR, { recursive: true })

  const executablePath = resolveChromium()
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ['--use-gl=swiftshader', '--no-sandbox'],
  })

  try {
    const context = await browser.newContext({ viewport: { width: 1400, height: 1600 } })
    const page = await context.newPage()
    page.on('pageerror', err => console.error(`[page error] ${err.message}`))
    page.on('console', msg => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        console.log(`[page ${msg.type()}] ${msg.text()}`)
      }
    })

    // Load the existing QA tab to get scenario list
    await page.goto(`${ORIGIN}?deterministic=1`, { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => {
      const btn = document.getElementById('tab-live-material-qa') as HTMLButtonElement | null
      if (!btn) throw new Error('tab-live-material-qa not found')
      btn.click()
    })
    await page.waitForFunction(() => !!(window as any).__LIVE_MATERIAL_QA__?.listScenarios)

    const scenarios = await page.evaluate<ScenarioMeta[]>(() => (window as any).__LIVE_MATERIAL_QA__.listScenarios())

    const index: Array<ScenarioMeta & {
      status: string
      pageScreenshot: string
      evidenceScreenshot: string
      finalScreenshot: string
      debugGridScreenshot: string
      summary?: string
      metrics?: Readonly<Record<string, number | boolean | string>>
    }> = []

    for (const scenario of scenarios) {
      const result = await captureScenario(page, scenario)
      const dir = materialDir(scenario.material)
      await mkdir(join(OUTDIR, dir), { recursive: true })

      // 1. Full card screenshot (existing behavior)
      const pagePath = `${dir}/${scenario.id}-page.png`
      await captureCardScreenshot(page, join(OUTDIR, pagePath))

      // 2. Evidence mode screenshots
      const evidencePage = await context.newPage()
      evidencePage.on('pageerror', err => console.error(`[evidence page error] ${err.message}`))
      try {
        const evidencePaths = await captureEvidenceScreenshots(evidencePage, scenario, dir)
        console.log(`${scenario.id}: ${result.status} -> ${pagePath} + evidence (${evidencePaths.evidence}, ${evidencePaths.final}, ${evidencePaths.debugGrid})`)
        index.push({
          ...scenario,
          status: result.status,
          pageScreenshot: pagePath,
          evidenceScreenshot: evidencePaths.evidence,
          finalScreenshot: evidencePaths.final,
          debugGridScreenshot: evidencePaths.debugGrid,
          ...(result.summary ? { summary: result.summary } : {}),
          ...(result.metrics ? { metrics: result.metrics } : {}),
        })
      } catch (err) {
        console.error(`${scenario.id}: evidence capture failed — ${String(err)}`)
        index.push({
          ...scenario,
          status: result.status,
          pageScreenshot: pagePath,
          evidenceScreenshot: pagePath, // fallback to card screenshot
          finalScreenshot: pagePath,
          debugGridScreenshot: pagePath,
          ...(result.summary ? { summary: result.summary } : {}),
          ...(result.metrics ? { metrics: result.metrics } : {}),
        })
      } finally {
        await evidencePage.close()
      }
    }

    const statusCounts = index.reduce<Record<string, number>>((counts, scenario) => {
      counts[scenario.status] = (counts[scenario.status] ?? 0) + 1
      return counts
    }, {})
    const productionBackedCount = index.filter(scenario =>
      scenario.metrics?.evidenceSource === 'production-engine'
      && scenario.metrics?.finalMaterialSimulationImplemented === true,
    ).length

    await writeFile(join(OUTDIR, 'index.json'), JSON.stringify({
      generatedAt: new Date().toISOString(),
      source: ORIGIN,
      evidenceSource: productionBackedCount === index.length ? 'production-engine' : 'mixed',
      phase: '7-production-live-materials-all-scenarios',
      total: index.length,
      statusCounts,
      productionBackedCount,
      referenceOnlyCount: index.length - productionBackedCount,
      scenarios: index,
    }, null, 2))
  } finally {
    await browser.close()
  }

  console.log(`\nDone. Output: ${OUTDIR}/`)
}

const captureCardScreenshot = async (page: Page, path: string): Promise<void> => {
  await page.addStyleTag({
    content: `
      html,
      body {
        height: auto !important;
        overflow: visible !important;
      }

      body {
        display: block !important;
      }

      body > nav.tab-bar,
      body > header.toolbar,
      body > footer.statusbar,
      body > main,
      body > section#visual-tests,
      body > section#eval,
      body > section#coloring-page,
      body > section#paint-source-qa,
      body > section#tuning-wizard,
      body > section#live-material-evidence {
        display: none !important;
      }

      body.view-live-material-qa > section#live-material-qa {
        display: block !important;
        overflow: visible !important;
      }

      .lm-qa-sidebar,
      .lm-qa-toolbar {
        display: none !important;
      }

      .lm-qa-main,
      #lm-qa-detail {
        overflow: visible !important;
      }

      #lm-qa-detail {
        width: 1048px !important;
        padding: 0 !important;
      }
    `,
  })
  const card = page.locator('#live-material-qa-card')
  await card.waitFor({ state: 'visible' })
  await card.scrollIntoViewIfNeeded()
  await card.screenshot({ path })
}

type EvidencePaths = {
  evidence: string
  final: string
  debugGrid: string
}

const captureEvidenceSectionScreenshot = async (
  page: Page,
  selector: string,
  path: string,
): Promise<void> => {
  const section = page.locator(selector)
  if (await section.count() === 0) {
    await page.screenshot({ path, fullPage: true })
    return
  }

  const target = section.first()
  await target.scrollIntoViewIfNeeded()
  await target.screenshot({ path })
}

const prepareEvidenceCaptureLayout = async (page: Page): Promise<void> => {
  await page.addStyleTag({
    content: `
      html,
      body {
        height: auto !important;
        overflow: visible !important;
      }

      body {
        display: block !important;
      }

      body > nav.tab-bar,
      body > header.toolbar,
      body > footer.statusbar,
      body > main,
      body > section#visual-tests,
      body > section#eval,
      body > section#coloring-page,
      body > section#paint-source-qa,
      body > section#live-material-qa,
      body > section#tuning-wizard {
        display: none !important;
      }

      body.view-live-material-qa section#live-material-evidence.lm-evidence-active {
        display: block !important;
        overflow: visible !important;
        max-width: 1200px !important;
        margin: 0 auto !important;
        padding: 24px 32px 48px !important;
      }

      #lm-evidence-root {
        overflow: visible !important;
      }
    `,
  })
  await page.evaluate(() => {
    window.scrollTo(0, 0)
    document.getElementById('live-material-evidence')?.scrollTo(0, 0)
  })
}

const captureEvidenceScreenshots = async (
  page: Page,
  scenario: ScenarioMeta,
  dir: string,
): Promise<EvidencePaths> => {
  const evidenceUrl = `${ORIGIN}?liveMaterialEvidence=1&scenario=${encodeURIComponent(scenario.id)}&deterministic=1`
  await page.goto(evidenceUrl, { waitUntil: 'domcontentloaded' })

  // Wait for evidence view to render
  await page.waitForFunction(
    (id) => document.querySelector('#lm-evidence-root')?.getAttribute('data-evidence-scenario') === id,
    scenario.id,
    { timeout: 30000 },
  )
  await prepareEvidenceCaptureLayout(page)

  // Full evidence page
  const evidencePath = `${dir}/${scenario.id}-evidence.png`
  const evidenceRoot = page.locator('#lm-evidence-root')
  await evidenceRoot.waitFor({ state: 'visible' })
  await captureEvidenceSectionScreenshot(page, '#lm-evidence-root', join(OUTDIR, evidencePath))

  // Final render section
  const finalPath = `${dir}/${scenario.id}-final.png`
  await captureEvidenceSectionScreenshot(page, '[data-evidence-section="final"]', join(OUTDIR, finalPath))

  // Debug grid section
  const debugGridPath = `${dir}/${scenario.id}-debug-grid.png`
  await captureEvidenceSectionScreenshot(page, '[data-evidence-section="debug-grid"]', join(OUTDIR, debugGridPath))

  return { evidence: evidencePath, final: finalPath, debugGrid: debugGridPath }
}

const captureScenario = async (page: Page, scenario: ScenarioMeta): Promise<ScenarioResult> => {
  await page.evaluate((id) => {
    const row = document.querySelector(`[data-scenario-id="${CSS.escape(id)}"]`) as HTMLButtonElement | null
    if (!row) throw new Error(`Live Material QA row not found: ${id}`)
    row.click()
  }, scenario.id)

  await page.waitForFunction(
    id => document.getElementById('live-material-qa-card')?.getAttribute('data-scenario-id') === id,
    scenario.id,
  )
  await page.evaluate(() => {
    const btn = document.getElementById('lm-qa-run-one') as HTMLButtonElement | null
    if (!btn) throw new Error('lm-qa-run-one not found')
    btn.click()
  })
  await page.waitForFunction(
    id => {
      const status = document.getElementById('lm-qa-status')?.textContent ?? ''
      const text = document.getElementById('live-material-qa-result-json')?.textContent ?? ''
      try {
        const result = JSON.parse(text) as Partial<ScenarioResult>
        return status.startsWith(`${id}:`) && result.scenarioId === id && typeof result.status === 'string'
      } catch {
        return false
      }
    },
    scenario.id,
  )
  await page.waitForTimeout(50)

  return page.evaluate<ScenarioResult>(() => {
    const text = document.getElementById('live-material-qa-result-json')?.textContent ?? '{}'
    return JSON.parse(text)
  })
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
