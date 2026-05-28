// Capture rendered substrate surface screenshots via the
// ?substrateSurface=<id> URL mode.
//
// Workflow:
//   Terminal A:  pnpm --filter @drawtopia/engine-demo dev
//   Terminal B:  pnpm capture:substrate-tests
//
// Output: screenshots/substrate/report.json
//         screenshots/substrate/<surfaceId>-beauty.png

import { chromium } from 'playwright'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { existsSync } from 'node:fs'

const PORT = Number(process.env.PORT ?? 5174)
const ORIGIN = `http://localhost:${PORT}`
const OUTDIR = 'screenshots/substrate'

const SURFACES = [
  { id: 'smooth-paper', name: 'Smooth Drawing Paper' },
  { id: 'cold-press-paper', name: 'Cold Press Watercolor Paper' },
  { id: 'fine-canvas', name: 'Fine Canvas' },
]

const resolveChromium = (): string | undefined => {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH
  const candidates = [
    '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
    '/opt/pw-browsers/chromium/chrome-linux/chrome',
  ]
  return candidates.find(p => existsSync(p))
}

type CaptureResult = {
  readonly surfaceId: string
  readonly name: string
  readonly beautyScreenshot: string
  readonly status: string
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
    const results: CaptureResult[] = []

    for (const surface of SURFACES) {
      const url = `${ORIGIN}?deterministic=1&substrateSurface=${surface.id}`
      const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
      page.on('pageerror', err => console.error(`[${surface.id}] ${err.message}`))

      await page.goto(url, { waitUntil: 'networkidle' })
      await page.waitForTimeout(500)

      const beautyPath = `${surface.id}-beauty.png`
      const stage = page.locator('#stage')
      if (await stage.count() > 0) {
        await stage.screenshot({ path: join(OUTDIR, beautyPath) })
      } else {
        await page.screenshot({ path: join(OUTDIR, beautyPath), fullPage: true })
      }
      console.log(`${surface.id}: captured -> ${beautyPath}`)
      await page.close()

      results.push({
        surfaceId: surface.id,
        name: surface.name,
        beautyScreenshot: beautyPath,
        status: 'captured',
      })
    }

    const report = { generatedAt: new Date().toISOString(), total: SURFACES.length, results }
    await writeFile(join(OUTDIR, 'report.json'), JSON.stringify(report, null, 2))
    console.log(`\nDone: ${SURFACES.length} surfaces written to ${OUTDIR}/`)
  } finally {
    await browser.close()
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
