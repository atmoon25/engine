// Brush evaluation CLI runner.
//
// Workflow:
//   Terminal A:  pnpm --filter @drawtopia/engine-demo dev
//   Terminal B:  pnpm eval:brushes           (or: pnpm eval:brushes:fast)
//
// Output: eval-artifacts/<ISO-timestamp>/
//   - report.md
//   - metrics.json         (the full ReportPayload)
//   - screenshots/<intentId>/row.png
//   - screenshots/<intentId>/tile-00.png .. tile-04.png
//   - ai-review-prompt.md  (copy-paste prompt for an AI reviewer)
//   latest -> <ISO-timestamp>  (symlink for stable path consumers)
//
// Env vars:
//   EVAL_FAST=1               same as `pnpm eval:brushes:fast`
//   EVAL_FAMILIES=a,b,c       comma-separated list (e.g. watercolor)
//   EVAL_SCENARIO=id1,id2     specific intent ids
//   PORT=5174                 demo dev server port
//   CHROMIUM_PATH=/path       override the preinstalled chromium
//   EVAL_SCREENSHOTS=0        skip screenshot artefacts (metrics+report only)
//
// The CLI does NOT fail the run purely because a screenshot artifact
// path is flaky: missing screenshots are logged but don't change the
// exit code as long as metrics + verdicts came back. The process exits
// non-zero only when at least one verdict is FAIL.

import { chromium } from 'playwright'
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { existsSync } from 'node:fs'

type Verdict = 'PASS' | 'PARTIAL' | 'FAIL' | 'UNCLEAR'

type ScenarioResult = {
  intentId: string
  verdict: Verdict
  renderOk: boolean
  metrics: unknown[]
  checks: unknown[]
  notes?: string
  renderError?: string
  durationMs: number
}

type EvalIntent = {
  id: string
  section: string
  setting: string
  family: string
}

type ReportPayload = {
  generatedAt: string
  fast: boolean
  results: ScenarioResult[]
  intents: EvalIntent[]
}

const PORT = Number(process.env.PORT ?? 5174)
const ORIGIN = `http://localhost:${PORT}`
const FAST = process.env.EVAL_FAST === '1' || process.env.EVAL_FAST === 'true'
const SCREENSHOTS = process.env.EVAL_SCREENSHOTS !== '0' && process.env.EVAL_SCREENSHOTS !== 'false'
const FAMILIES = (process.env.EVAL_FAMILIES ?? '').split(',').map(s => s.trim()).filter(Boolean)
const SCENARIO_IDS = (process.env.EVAL_SCENARIO ?? '').split(',').map(s => s.trim()).filter(Boolean)

const OUTROOT = 'eval-artifacts'
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const OUTDIR = join(OUTROOT, stamp)

const resolveChromium = (): string | undefined => {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH
  const candidates = [
    '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
    '/opt/pw-browsers/chromium/chrome-linux/chrome',
  ]
  return candidates.find(p => existsSync(p))
}

const logScenarioLine = (r: ScenarioResult, intents: Map<string, EvalIntent>): void => {
  const meta = intents.get(r.intentId)
  const head = `[${r.verdict.padEnd(7)}] ${r.intentId}`
  const sub = meta ? `${meta.section} / ${meta.setting}` : ''
  const note = r.notes ? ` — ${r.notes}` : ''
  console.log(`  ${head}  ${sub}${note}`)
}

const main = async (): Promise<void> => {
  await mkdir(OUTDIR, { recursive: true })

  const executablePath = resolveChromium()
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: ['--use-gl=swiftshader', '--no-sandbox'],
  })
  let hadFail = false
  try {
    const context = await browser.newContext({ viewport: { width: 1200, height: 900 } })
    const page = await context.newPage()

    page.on('pageerror', err => console.error(`[page error] ${err.message}`))
    page.on('console', msg => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        console.log(`[page ${msg.type()}] ${msg.text()}`)
      }
    })

    console.log(`Loading ${ORIGIN} …`)
    await page.goto(ORIGIN, { waitUntil: 'domcontentloaded' })

    // Open the Brush Eval tab. The panel wires window.__BRUSH_EVAL__ on
    // load, but we click the tab so the canvas is visible for screenshots.
    await page.evaluate(() => {
      const btn = document.getElementById('tab-eval') as HTMLButtonElement | null
      if (!btn) throw new Error('#tab-eval not found — is the build up to date?')
      btn.click()
    })
    // Wait for the runtime to attach.
    await page.waitForFunction(
      () => Boolean((window as unknown as { __BRUSH_EVAL__?: unknown }).__BRUSH_EVAL__),
      { timeout: 30_000 },
    )

    const mode = FAST ? 'fast' : 'full'
    const filters: string[] = []
    if (FAMILIES.length) filters.push(`families=${FAMILIES.join(',')}`)
    if (SCENARIO_IDS.length) filters.push(`scenarios=${SCENARIO_IDS.length}`)
    console.log(`Running brush eval (mode=${mode}${filters.length ? ' · ' + filters.join(' · ') : ''}) …`)

    // Kick off the run. Using serialised args keeps the Playwright eval
    // signature predictable across versions.
    const runPayload = {
      fast: FAST,
      families: FAMILIES.length ? FAMILIES : undefined,
      scenarioIds: SCENARIO_IDS.length ? SCENARIO_IDS : undefined,
    }
    await page.evaluate(async (opts) => {
      const handle = (window as unknown as { __BRUSH_EVAL__: { runAll: (o: unknown) => Promise<unknown> } }).__BRUSH_EVAL__
      await handle.runAll(opts)
    }, runPayload)

    const report = await page.evaluate(() => {
      const handle = (window as unknown as { __BRUSH_EVAL__: { getReport: () => unknown } }).__BRUSH_EVAL__
      return handle.getReport() as unknown
    }) as ReportPayload

    console.log(`\nResults:`)
    const intentMap = new Map<string, EvalIntent>(report.intents.map(i => [i.id, i]))
    for (const r of report.results) {
      if (r.verdict === 'FAIL') hadFail = true
      logScenarioLine(r, intentMap)
    }

    // Write structured artifacts.
    const metricsPath = join(OUTDIR, 'metrics.json')
    const reportMdPath = join(OUTDIR, 'report.md')
    await writeFile(metricsPath, JSON.stringify(report, null, 2))

    // Render the markdown through the in-page renderer so the CLI doesn't
    // duplicate its logic.
    const markdown = await page.evaluate((payload) => {
      const handle = (window as unknown as {
        __BRUSH_EVAL__: { getReport: () => unknown } & { renderMarkdown?: (p: unknown) => string }
      }).__BRUSH_EVAL__
      if (handle.renderMarkdown) return handle.renderMarkdown(payload)
      // Fallback: embed the payload as a single code fence. Should not
      // normally happen — the runtime exposes renderMarkdown.
      return '# Brush evaluation report\n\n```json\n' + JSON.stringify(payload, null, 2) + '\n```\n'
    }, report as unknown as Record<string, unknown>)
    await writeFile(reportMdPath, markdown)

    // AI review prompt template as a standalone file so the CLI user
    // can hand it to an agent without hunting through the markdown.
    await writeFile(
      join(OUTDIR, 'ai-review-prompt.md'),
      [
        '# AI review prompt',
        '',
        'Read `report.md` and `metrics.json` in this directory. For each scenario:',
        '',
        '1. Read the documented intention and the per-tile metrics.',
        '2. Open the matching screenshot under `screenshots/<intentId>/` (full row + per-tile crops).',
        '3. Decide whether the render matches the intent.',
        '4. Flag disagreements between the metric-based verdict and what the image shows.',
        '5. For any `FAIL`/`PARTIAL`/`UNCLEAR` scenario, state (a) whether you agree with the verdict and (b) the suggested next tuning step.',
        '',
        'Save your response as `ai-review.md` in this same directory.',
        '',
      ].join('\n'),
    )

    if (SCREENSHOTS) {
      await mkdir(join(OUTDIR, 'screenshots'), { recursive: true })
      for (const r of report.results) {
        try {
          await page.evaluate(async ({ id, fast }) => {
            const handle = (window as unknown as {
              __BRUSH_EVAL__: { run: (id: string, options?: { fast?: boolean }) => Promise<unknown> }
            }).__BRUSH_EVAL__
            // Re-render with the SAME run mode the report was generated
            // under. Otherwise a fast-mode run would capture full-mode
            // screenshots and the artefacts would disagree with the
            // metrics + verdicts the reviewer is reading.
            await handle.run(id, { fast })
          }, { id: r.intentId, fast: FAST })
          // Wait one rAF for the renderer to present.
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
          const scenarioDir = join(OUTDIR, 'screenshots', r.intentId)
          await mkdir(scenarioDir, { recursive: true })
          const canvas = page.locator('#eval-canvas')
          await canvas.screenshot({ path: join(scenarioDir, 'row.png') })
          // Per-tile crops via page.screenshot({ clip }).
          const box = await canvas.boundingBox()
          if (box) {
            const tileW = (box.width - 16) / 5
            for (let t = 0; t < 5; t++) {
              await page.screenshot({
                path: join(scenarioDir, `tile-${String(t).padStart(2, '0')}.png`),
                clip: {
                  x: box.x + 8 + t * tileW,
                  y: box.y + 8,
                  width: Math.max(1, tileW - 2),
                  height: Math.max(1, box.height - 16),
                },
              })
            }
          }
        } catch (err) {
          console.warn(`  (screenshot failed for ${r.intentId}: ${err instanceof Error ? err.message : String(err)})`)
        }
      }
    } else {
      console.log('(screenshots disabled — EVAL_SCREENSHOTS=0)')
    }

    // Stable symlink: eval-artifacts/latest
    const latest = join(OUTROOT, 'latest')
    await rm(latest, { force: true, recursive: false }).catch(() => {})
    try {
      await symlink(stamp, latest, 'dir')
    } catch (err) {
      console.warn(`  (symlink latest → ${stamp} failed: ${err instanceof Error ? err.message : String(err)})`)
    }

    const counts = report.results.reduce((acc, r) => {
      acc[r.verdict] = (acc[r.verdict] ?? 0) + 1
      return acc
    }, {} as Record<string, number>)
    console.log(`\nDone. Output: ${OUTDIR}/`)
    console.log(`  ${JSON.stringify(counts)}`)
  } finally {
    await browser.close()
  }

  if (hadFail) {
    console.error('\nOne or more scenarios FAILED. See report.md for details.')
    process.exit(1)
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
