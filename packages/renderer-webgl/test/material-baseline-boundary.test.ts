import { describe, expect, it } from 'vitest'
import { createWebGLRenderer } from '../src/renderer.js'

describe('material baseline boundary', () => {
  it('getCapabilities advertises supportsWatercolorPaperTexture after initialize', () => {
    // OffscreenCanvas may not be available in Node CLI test runner.
    // Skip gracefully if unavailable.
    if (typeof OffscreenCanvas === 'undefined') {
      return // skip — need browser/headless
    }
    const canvas = new OffscreenCanvas(1, 1)
    const renderer = createWebGLRenderer()
    renderer.initialize(canvas)
    const caps = renderer.getCapabilities()
    expect(caps.supportsWatercolorPaperTexture).toBe(true)
  })
})
