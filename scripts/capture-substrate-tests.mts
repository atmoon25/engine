// Capture screenshots of the Substrate QA diagnostic cards.
//
// Workflow:
//   Terminal A:  pnpm --filter @drawtopia/engine-demo dev
//   Terminal B:  pnpm capture:substrate-tests
//
// Output: screenshots/substrate/report.json
//         screenshots/substrate/overview.png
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

type ReportEntry = {
  readonly scenarioId: string
  readonly title: string
  readonly surface: string
  readonly debugChannel: string
  readonly status: string
  readonly screenshotPath: string
  readonly expected: readonly string[]
  readonly failureSigns: readonly string[]
  readonly thresholds: Record<string, number | undefined>
  readonly metrics: unknown | null
  readonly humanReviewNotes: string
  readonly llmReviewPrompt: string
  readonly humanReviewStatus: string
  readonly llmReviewStatus: string
  readonly reviewerVerdict: string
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
    const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } })
    const page = await context.newPage()
    page.on('pageerror', err => console.error(`[page error] ${err.message}`))
    page.on('console', msg => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        console.log(`[page ${msg.type()}] ${msg.text()}`)
      }
    })

    // Navigate and switch to substrate QA tab
    await page.goto(`${ORIGIN}?deterministic=1`, { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => {
      const btn = document.getElementById('tab-substrate-qa') as HTMLButtonElement | null
      if (!btn) throw new Error('tab-substrate-qa not found')
      btn.click()
    })
    await page.waitForFunction(() => !!(window as any).__SUBSTRATE_QA__?.listScenarios)

    const scenarios = await page.evaluate<ScenarioMeta[]>(() =>
      (window as any).__SUBSTRATE_QA__.listScenarios(),
    )

    // Run all scenarios via the global API
    const runResult = await page.evaluate(() =>
      (window as any).__SUBSTRATE_QA__.runAll(),
    )

    const reportEntries: ReportEntry[] = runResult.report ?? []

    // Take individual scenario card screenshots
    for (let i = 0; i < scenarios.length; i++) {
      const scenario = scenarios[i]!
      const entry = reportEntries[i]

      // Click the scenario row to select it
      await page.evaluate((id) => {
        const row = document.querySelector(`[data-scenario-id="${CSS.escape(id)}"]`) as HTMLElement | null
        if (!row) throw new Error(`Substrate QA row not found: ${id}`)
        row.click()
      }, scenario.id)

      await page.waitForTimeout(200)

      // Find the card element and screenshot it
      const card = page.locator('.sq-qa-card')
      if (await card.count() > 0) {
        await page.addStyleTag({
          content: `
            html, body { height: auto !important; overflow: visible !important; }
            body { display: block !important; }
            body > nav.tab-bar, body > header.toolbar, body > footer.statusbar,
            body > main, body > section#visual-tests, body > section#eval,
            body > section#coloring-page, body > section#paint-source-qa,
            body > section#live-material-qa, body > section#tuning-wizard {
              display: none !important;
            }
            body.view-substrate-qa > section#substrate-qa {
              display: block !important; overflow: visible !important;
            }
            .sq-qa-sidebar, .sq-qa-toolbar { display: none !important; }
            .sq-qa-main, #substrate-qa-detail { overflow: visible !important; }
            #substrate-qa-detail { width: 1048px !important; padding: 16px !important; }
          `,
        })
        await card.waitFor({ state: 'visible' })
        await card.scrollIntoViewIfNeeded()
      }

      const screenshotPath = `${scenario.id}.png`
      await page.screenshot({ path: join(OUTDIR, screenshotPath), fullPage: true })
      console.log(`${scenario.id}: captured -> ${screenshotPath}`)
    }

    // Take overview screenshot of the whole board
    await page.evaluate(() => {
      const btn = document.getElementById('tab-substrate-qa') as HTMLButtonElement | null
      if (btn) btn.click()
    })
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(OUTDIR, 'overview.png'), fullPage: true })
    console.log('overview captured -> overview.png')

    // Build report with screenshot paths filled in
    const finalReport = reportEntries.map((entry, i) => ({
      ...entry,
      screenshotPath: `${scenarios[i]?.id ?? entry.scenarioId}.png`,
    }))

    const report = {
      generatedAt: new Date().toISOString(),
      status: 'not_implemented',
      total: scenarios.length,
      scenarios: finalReport,
    }
    await writeFile(join(OUTDIR, 'report.json'), JSON.stringify(report, null, 2))
    console.log(`\nSubstrate QA capture complete: ${scenarios.length} scenarios written to ${OUTDIR}/`)
  } finally {
    await browser.close()
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
