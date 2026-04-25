// Capture screenshots of the Visual Tests tab for every base preset.
//
// Workflow:
//   Terminal A:  pnpm --filter @drawtopia/engine-demo dev   (keep running)
//   Terminal B:  pnpm capture:visual-tests                  (this script)
//
// Output: screenshots/visual-tests/<presetId>.png           (full grid)
//         screenshots/visual-tests/<presetId>/<rowIdx>-<section>-<name>.png
//
// The sandbox has no outbound access to Playwright's CDN, so we use the
// chromium binary preinstalled at /opt/pw-browsers. A locally-installed
// chromium can be picked up via CHROMIUM_PATH.

import { chromium } from 'playwright'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { existsSync } from 'node:fs'

const PORT = Number(process.env.PORT ?? 5174)
const ORIGIN = `http://localhost:${PORT}`
const OUTDIR = 'screenshots/visual-tests'

const resolveChromium = (): string | undefined => {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH
  const candidates = [
    '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
    '/opt/pw-browsers/chromium/chrome-linux/chrome',
  ]
  return candidates.find(p => existsSync(p))
}

type RowInfo = { index: number; section: string; name: string; top: number }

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
    // The grid grows with new rows; size the viewport generously so all rows
    // are in-viewport and page.screenshot clips don't fall off the bottom.
    const context = await browser.newContext({ viewport: { width: 1100, height: 6500 } })
    const page = await context.newPage()

    // Surface browser console errors so renderer issues don't hide silently.
    page.on('pageerror', err => console.error(`[page error] ${err.message}`))
    page.on('console', msg => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        console.log(`[page ${msg.type()}] ${msg.text()}`)
      }
    })

    await page.goto(ORIGIN, { waitUntil: 'domcontentloaded' })
    // Phase 3's wet-sim tick loop schedules an rAF whenever any layer is
    // still wet, which keeps the page subtly "in motion" and makes
    // Playwright's actionability checks time out. Drive the tab switch
    // directly via DOM since the click handler doesn't need a real
    // pointer event to fire — visual-tests-panel listens for view
    // changes via tab buttons calling click().
    await page.evaluate(() => {
      const btn = document.getElementById('tab-tests') as HTMLButtonElement | null
      if (!btn) throw new Error('tab-tests not found')
      btn.click()
    })

    // Wait for the first render: the status strip switches from empty to
    // "ok=<N>" once renderGrid finishes the first pass.
    await page.waitForFunction(
      () => /ok=\d+/.test(document.getElementById('vt-status')?.textContent ?? ''),
      undefined,
      { timeout: 600_000 },
    )

    const allPresetIds = await page.$$eval(
      '#vt-base-preset option',
      opts => opts.map(o => (o as HTMLOptionElement).value),
    )
    // Default to capturing ONLY the first preset. The visual-test rows apply
    // their own row-level overrides (asWatercolor, paper params, etc.) so the
    // base preset rarely affects what gets tested — every watercolor row
    // renders identically across presets. Walking all 9 on swiftshader costs
    // 30+ minutes of CPU time for effectively redundant screenshots. Pass
    // ALL_PRESETS=1 when a genuine preset-level regression check is needed
    // (e.g. after changing stamp / path / shape rows that DO read the base
    // preset's fields).
    const runAll = process.env.ALL_PRESETS === '1' || process.env.ALL_PRESETS === 'true'
    const presetIds = runAll ? allPresetIds : allPresetIds.slice(0, 1)
    console.log(
      `Found ${allPresetIds.length} presets total; capturing ${presetIds.length} `
      + `(${runAll ? 'all' : 'first only — set ALL_PRESETS=1 for full sweep'}).`,
    )

    for (const presetId of presetIds) {
      await capturePreset(page, presetId)
    }
  } finally {
    await browser.close()
  }
  console.log(`\nDone. Output: ${OUTDIR}/`)
}

const capturePreset = async (page: import('playwright').Page, presetId: string): Promise<void> => {
  // Clear the status strip so we can't re-match the previous preset's result
  // and skip past our own wait. We then trigger the preset change and wait
  // for ANY ok=N line to re-appear — including ok=0, which is exactly the
  // regression case the capture tool needs to diagnose (a render that
  // finishes with only failures must still produce screenshots, not time
  // out and abort the rest of the run).
  await page.evaluate(() => {
    const el = document.getElementById('vt-status')
    if (el) el.textContent = ''
  })

  // Switch preset. The panel listens for `change` on the select and calls
  // refresh() → renderGrid() synchronously.
  await page.evaluate((id) => {
    const sel = document.getElementById('vt-base-preset') as HTMLSelectElement | null
    if (!sel) throw new Error('vt-base-preset not found')
    sel.value = id
    sel.dispatchEvent(new Event('change', { bubbles: true }))
  }, presetId)

  // renderGrid() → reportDiag() writes "ok=N reg=N ..." regardless of
  // whether any strokes succeeded. We match the prefix only, so ok=0 is a
  // valid completion signal.
  await page.waitForFunction(
    () => /ok=\d+/.test(document.getElementById('vt-status')?.textContent ?? ''),
    undefined,
    { timeout: 600_000 },
  )
  // One more rAF to guarantee the WebGL frame has presented.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))

  const status = await page.$eval('#vt-status', el => el.textContent ?? '')
  console.log(`\n[${presetId}] ${status}`)

  // Full grid screenshot of the .vt-stage element.
  const stage = page.locator('.vt-stage')
  await stage.screenshot({ path: join(OUTDIR, `${presetId}.png`) })

  // Per-row crops so I can focus on one property at a time without scanning
  // through the full image.
  const rows: RowInfo[] = await page.$$eval('.vt-row-label', els =>
    els.map((el, index) => {
      const top = parseFloat((el as HTMLElement).style.top) || 0
      const text = (el.textContent ?? '').trim()
      return { index, section: '', name: text, top }
    }),
  )
  // Row y is the TOP of the tile strip; height = tile + label = 112px.
  // Walk section headings to tag each row with its section for filenames.
  const sections: { top: number; title: string }[] = await page.$$eval('.vt-section', els =>
    els.map(el => ({
      top: parseFloat((el as HTMLElement).style.top) || 0,
      title: (el.textContent ?? '').trim(),
    })),
  )
  const presetDir = join(OUTDIR, presetId)
  await mkdir(presetDir, { recursive: true })

  const stageBox = await stage.boundingBox()
  if (!stageBox) throw new Error(`no bounding box for .vt-stage at preset ${presetId}`)

  for (const row of rows) {
    // Match the row with its section (last section whose top ≤ row.top).
    const section = sections.filter(s => s.top <= row.top).pop()?.title ?? 'unknown'
    const slug = `${String(row.index).padStart(2, '0')}-${section.toLowerCase()}-${row.name.replace(/[^\w]+/g, '_')}`
    const ROW_H = 112 // TILE_H (90) + TILE_LABEL_H (22)
    await page.screenshot({
      path: join(presetDir, `${slug}.png`),
      clip: {
        x: stageBox.x,
        y: stageBox.y + row.top,
        width: stageBox.width,
        height: ROW_H,
      },
    })
  }
  console.log(`  → ${presetId}.png + ${rows.length} row crops`)
}

// Small JSON index so Read can enumerate easily.
const writeIndex = async (presets: string[]): Promise<void> => {
  await writeFile(
    join(OUTDIR, 'index.json'),
    JSON.stringify({ presets, generatedAt: new Date().toISOString() }, null, 2),
  )
}
void writeIndex

main().catch(err => {
  console.error(err)
  process.exit(1)
})
