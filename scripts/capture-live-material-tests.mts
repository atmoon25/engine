// Capture screenshots of the Live Material QA diagnostic cards.
//
// Workflow:
//   Terminal A:  pnpm --filter @drawtopia/engine-demo dev
//   Terminal B:  pnpm capture:live-material-tests
//
// Output: screenshots/live-material/index.json
//         screenshots/live-material/<material>/<scenarioId>.png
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

    await page.goto(`${ORIGIN}?deterministic=1`, { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => {
      const btn = document.getElementById('tab-live-material-qa') as HTMLButtonElement | null
      if (!btn) throw new Error('tab-live-material-qa not found')
      btn.click()
    })
    await page.waitForFunction(() => !!(window as any).__LIVE_MATERIAL_QA__?.listScenarios)

    const scenarios = await page.evaluate<ScenarioMeta[]>(() => (window as any).__LIVE_MATERIAL_QA__.listScenarios())
    const index: Array<ScenarioMeta & { status: string; screenshot: string; summary?: string; metrics?: Readonly<Record<string, number | boolean | string>> }> = []

    for (const scenario of scenarios) {
      const result = await captureScenario(page, scenario)
      const dir = materialDir(scenario.material)
      await mkdir(join(OUTDIR, dir), { recursive: true })
      const relativePath = `${dir}/${scenario.id}.png`
      await captureCardScreenshot(page, join(OUTDIR, relativePath))
      index.push({
        ...scenario,
        status: result.status,
        screenshot: relativePath,
        ...(result.summary ? { summary: result.summary } : {}),
        ...(result.metrics ? { metrics: result.metrics } : {}),
      })
      console.log(`${scenario.id}: ${result.status} -> ${relativePath}`)
    }

    await writeFile(join(OUTDIR, 'index.json'), JSON.stringify({
      generatedAt: new Date().toISOString(),
      source: ORIGIN,
      phase: '4-oil-surface-interaction',
      total: index.length,
      scenarios: index,
    }, null, 2))
  } finally {
    await browser.close()
  }

  console.log(`\nDone. Output: ${OUTDIR}/`)
}

const captureCardScreenshot = async (page: Page, path: string): Promise<void> => {
  const card = page.locator('#live-material-qa-card')
  await card.waitFor({ state: 'visible' })
  const box = await card.boundingBox()
  if (!box) throw new Error('live-material-qa-card bounds not found')
  await page.screenshot({
    path,
    clip: {
      x: Math.max(0, Math.floor(box.x)),
      y: Math.max(0, Math.floor(box.y)),
      width: Math.ceil(box.width),
      height: Math.ceil(box.height),
    },
  })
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
