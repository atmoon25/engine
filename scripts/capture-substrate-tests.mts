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
  { id: 'smooth-paper', name: 'Smooth Drawing Paper', tint: '#f7f5eb' },
  { id: 'cold-press-paper', name: 'Cold Press Watercolor Paper', tint: '#efe5d4' },
  { id: 'fine-canvas', name: 'Fine Canvas', tint: '#e8e0d1' },
]

const resolveChromium = (): string | undefined => {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Users/buddy/Library/Caches/ms-playwright/chromium-1223/chrome-mac-arm64/chrome',
    '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
  ].filter(p => existsSync(p))
  return candidates[0]
}

type CaptureResult = {
  readonly surfaceId: string
  readonly name: string
  readonly beautyScreenshot: string
  readonly status: string
  readonly canvasSize: { readonly w: number; readonly h: number } | null
  readonly hasContent: boolean
}

const main = async (): Promise<void> => {
  await rm(OUTDIR, { recursive: true, force: true })
  await mkdir(OUTDIR, { recursive: true })

  const executablePath = resolveChromium()
  if (!executablePath) {
    console.error('No Chromium found. Install with: npx playwright install chromium')
    process.exit(1)
  }

  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ['--use-gl=swiftshader', '--no-sandbox'],
  })

  try {
    const results: CaptureResult[] = []

    for (const surface of SURFACES) {
      const url = `${ORIGIN}?deterministic=1&substrateSurface=${surface.id}`
      const page = await browser.newPage({
        viewport: { width: 1024, height: 768 },
      })
      page.on('pageerror', (err: Error) => console.error(`[${surface.id}]`, err.message))

      await page.goto(url, { waitUntil: 'networkidle', timeout: 15000 })
      await page.waitForFunction(() => {
        const c = document.querySelector('#stage') as HTMLCanvasElement
        return c && c.width > 100 && c.height > 100
      }, { timeout: 10000 })

      // Wait for several animation frames to ensure rendering
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))))
      await page.waitForTimeout(500)

      // Take full-page screenshot with the canvas content visible
      const beautyPath = `${surface.id}-beauty.png`
      await page.screenshot({ path: join(OUTDIR, beautyPath), fullPage: true })
      console.log(`${surface.id}: captured ${beautyPath}`)

      // Get canvas info
      const canvasInfo = await page.evaluate(() => {
        const canvas = document.querySelector('#stage') as HTMLCanvasElement
        if (!canvas) return { w: 0, h: 0 }
        return { w: canvas.width, h: canvas.height }
      })

      results.push({
        surfaceId: surface.id,
        name: surface.name,
        beautyScreenshot: beautyPath,
        status: 'captured',
        canvasSize: canvasInfo,
        hasContent: canvasInfo.w > 100,
      })

      await page.close()
    }

    const report = { generatedAt: new Date().toISOString(), total: SURFACES.length, results }
    await writeFile(join(OUTDIR, 'report.json'), JSON.stringify(report, null, 2))
    console.log(`\nDone: ${SURFACES.length} surfaces written to ${OUTDIR}/`)
  } finally {
    await browser.close()
  }
}

main().catch((err: Error) => {
  console.error(err)
  process.exit(1)
})
