// Capture screenshots of the Substrate QA diagnostic cards.
//
// Workflow:
//   Terminal A:  pnpm --filter @drawtopia/engine-demo dev
//   Terminal B:  pnpm capture:substrate-tests
//
// Output: screenshots/substrate/report.json
//         screenshots/substrate/<scenarioId>.png
//
// Phase 3 intentionally captures not_implemented diagnostic cards so the
// screenshot loop exists before final substrate rendering work begins.

import { chromium, type Page } from 'playwright'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { existsSync } from 'node:fs'

const PORT = Number(process.env.PORT ?? 5174)
const ORIGIN = `http://localhost:${PORT}`
const OUTDIR = 'screenshots/substrate'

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
  readonly surface: string
  readonly debugChannel: string
}

type ScenarioResult = {
  readonly scenarioId: string
  readonly status: string
  readonly metrics?: Record<string, unknown> | null
}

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
    const context = await browser.newContext({ viewport: { width: 1400, height: 1200 } })
    const page = await context.newPage()
    page.on('pageerror', err => console.error(`[page error] ${err.message}`))
    page.on('console', msg => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        console.log(`[page ${msg.type()}] ${msg.text()}`)
      }
    })

    await page.goto(`${ORIGIN}?deterministic=1`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => !!(window as any).__SUBSTRATE_QA__?.listScenarios)

    const scenarios = await page.evaluate<ScenarioMeta[]>(() =>
      (window as any).__SUBSTRATE_QA__.listScenarios(),
    )

    const index: Array<ScenarioMeta & {
      status: string
      screenshot: string
    }> = []

    for (const scenario of scenarios) {
      const result = await captureScenario(page, scenario)
      const screenshotPath = `${scenario.id}.png`
      await page.screenshot({ path: join(OUTDIR, screenshotPath), fullPage: true })
      console.log(`${scenario.id}: ${result.status} -> ${screenshotPath}`)
      index.push({
        ...scenario,
        status: result.status,
        screenshot: screenshotPath,
      })
    }

    const report = {
      generatedAt: new Date().toISOString(),
      status: 'not_implemented',
      total: scenarios.length,
      scenarios: index,
    }
    await writeFile(join(OUTDIR, 'report.json'), JSON.stringify(report, null, 2))
    console.log(`\nSubstrate QA capture complete: ${scenarios.length} scenarios written to ${OUTDIR}/`)
  } finally {
    await browser.close()
  }
}

const captureScenario = async (page: Page, scenario: ScenarioMeta): Promise<ScenarioResult> => {
  // Run the scenario through the global API
  const result = await page.evaluate<ScenarioResult>((id) => {
    const api = (window as any).__SUBSTRATE_QA__
    if (!api) throw new Error('__SUBSTRATE_QA__ not found')
    return api.runScenario(id)
  }, scenario.id)

  return result
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
