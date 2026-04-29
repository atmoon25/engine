import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'

/**
 * Phase 2 / 2B regression: the wet pipeline must freeze its brush
 * assets at `beginActiveStroke` so a host re-register or release of
 * the underlying `BrushTextureStore` entry mid-stroke cannot change
 * what later splat batches sample. Mirrors the engine-side
 * `AssetRegistry.fulfill` swap-in-place semantics that already keep
 * masked-source CPU bytes stable for the duration of an in-flight
 * stroke.
 *
 * This test inspects the renderer source so a casual refactor that
 * reverts to per-batch `brushTextures.get(...)` lookups inside
 * `depositWetSplat` gets caught — without it the contract would
 * silently regress and only show up in cross-batch visual artefacts
 * during a host re-register.
 */
describe('wet-deposit brush-asset snapshot', () => {
  const src = readFileSync(
    fileURLToPath(new URL('../src/renderer.ts', import.meta.url)),
    'utf8',
  )

  // Helper: pull a function body by header label using brace-balanced
  // scan (same approach as renderer-init-parity.test.ts).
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

  it('beginActiveStroke snapshots the wet brush texture and shape assets', () => {
    const beginBody = body('beginActiveStroke(_strokeId: StrokeId, config: LockedStrokeConfig)')
    // Both wet brush asset slots are read once from the brushTextures
    // store at stroke start and stored in renderer-scoped variables.
    expect(beginBody).toContain('activeWetBrushTexture')
    expect(beginBody).toContain('activeWetBrushShapeAsset')
    expect(beginBody).toMatch(/activeWetBrushTexture\s*=/)
    expect(beginBody).toMatch(/activeWetBrushShapeAsset\s*=/)
  })

  it('depositWetSplat does not call brushTextures.get for brush coverage assets', () => {
    const depositBody = body('depositWetSplat(layerId: LayerId, splats: readonly WetSplatCommand[]')
    // Per-batch `.get()` lookups would let a host re-register /
    // release the asset mid-stroke change what later splats sample.
    // The wet pipeline should consume the per-stroke snapshot
    // instead. Paper texture is keyed by `params.paperId`, which is
    // a layer-scope wet param (not a brush coverage asset) — that
    // single get is allowed, so we only forbid lookups inside the
    // brushTex / shapeAsset sections.
    const m = depositBody.match(
      /\/\/ Phase 2 brush coverage[\s\S]*?\/\/ Phase 2B/,
    )
    expect(m, 'Phase 2 brush coverage block not found').not.toBeNull()
    const phase2Block = m![0]
    expect(phase2Block).not.toMatch(/brushTextures\??\.get\(/)
    // And the snapshotted handles ARE referenced in that block.
    expect(phase2Block).toContain('activeWetBrushTexture')
    expect(phase2Block).toContain('activeWetBrushShapeAsset')
  })

  it('stroke teardown clears the snapshot slots', () => {
    // compositeActiveStrokeIntoLayer and discardActiveStroke both
    // null out the snapshots so a subsequent stroke that doesn't use
    // brush coverage doesn't accidentally inherit stale handles.
    const compositeBody = body(
      'compositeActiveStrokeIntoLayer(_strokeId: StrokeId, layerId: LayerId)',
    )
    expect(compositeBody).toMatch(/activeWetBrushTexture\s*=\s*null/)
    expect(compositeBody).toMatch(/activeWetBrushShapeAsset\s*=\s*null/)
    const discardBody = body('discardActiveStroke(_strokeId: StrokeId)')
    expect(discardBody).toMatch(/activeWetBrushTexture\s*=\s*null/)
    expect(discardBody).toMatch(/activeWetBrushShapeAsset\s*=\s*null/)
  })
})
