import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'

/**
 * Regression: `initialize()` at one point allocated the wet-sim programs
 * by hand and a couple (wetDebugView, wetEdgeDeposit) were only set up in
 * `rebuildGpuResources`. Without a context-loss event those stayed null
 * and the Phase 1 debug view + Phase 3 front-deposition pass silently
 * did nothing on the normal first-load path. This check asserts that
 * every wet-program factory called in `rebuildGpuResources` is also
 * called in `initialize` so the two paths cannot drift.
 */
describe('renderer wet-program initialization parity', () => {
  it('initialize() and rebuildGpuResources() call the same wet-program factories', () => {
    const src = readFileSync(
      fileURLToPath(new URL('../src/renderer.ts', import.meta.url)),
      'utf8',
    )

    // Pull the two function bodies. `initialize(` is a method shorthand,
    // `rebuildGpuResources` is an arrow const. Match from the opening brace
    // through the matching close using a conservative brace-balanced scan.
    const body = (label: string): string => {
      const start = src.indexOf(label)
      expect(start, `${label} not found`).toBeGreaterThan(-1)
      const openBrace = src.indexOf('{', start)
      let depth = 0
      for (let i = openBrace; i < src.length; i++) {
        const ch = src[i]
        if (ch === '{') depth++
        else if (ch === '}') {
          depth--
          if (depth === 0) return src.slice(openBrace, i + 1)
        }
      }
      throw new Error(`no closing brace for ${label}`)
    }

    const initializeBody = body('initialize(c: HTMLCanvasElement)')
    const rebuildBody = body('const rebuildGpuResources =')

    const rebuildFactories = Array.from(
      rebuildBody.matchAll(/\bcreate(Wet\w+)Program\b/g),
      m => m[1]!,
    )
    expect(rebuildFactories.length).toBeGreaterThan(0)

    for (const name of rebuildFactories) {
      expect(
        initializeBody,
        `initialize() must also call create${name}Program (regression from the Phase 1/3 drift)`,
      ).toContain(`create${name}Program(gl)`)
    }
  })
})
