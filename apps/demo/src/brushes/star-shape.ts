import type { BrushTextureSource } from '@drawtopia/engine-core'

/**
 * Baked five-point star whose alpha channel defines the stamp silhouette.
 * Used as a demo asset for `shape.kind: 'custom'` — proves the asset-backed
 * shape path end-to-end without requiring a live user PNG upload.
 *
 * Rendered analytically so it's crisp at any resolution. RGB stays white;
 * brush color comes from the stroke invocation, not the asset.
 */
export const buildStarShape = (size = 128, points = 5): BrushTextureSource => {
  const pixels = new Uint8Array(size * size * 4)
  const cx = size / 2
  const cy = size / 2
  const outerR = size * 0.48
  const innerR = outerR * 0.4
  // Vertex angles for a star: alternating outer (k even) and inner (k odd)
  // radii, rotated so one outer point is straight up.
  const tips: { x: number; y: number }[] = []
  const N = points * 2
  for (let k = 0; k < N; k++) {
    const r = k % 2 === 0 ? outerR : innerR
    const a = (k * Math.PI) / points - Math.PI / 2
    tips.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r })
  }
  // Point-in-polygon via the standard ray-casting algorithm.
  const inside = (px: number, py: number): boolean => {
    let hit = false
    for (let i = 0, j = tips.length - 1; i < tips.length; j = i++) {
      const a = tips[i]!
      const b = tips[j]!
      const crosses = a.y > py !== b.y > py
      if (!crosses) continue
      const x = ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x
      if (px < x) hit = !hit
    }
    return hit
  }
  // Distance to the polygon boundary — for anti-aliasing the edge. Slight
  // blur (1px) keeps the silhouette crisp but not aliased.
  const EDGE_SOFTNESS = 1.2
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const isIn = inside(x + 0.5, y + 0.5)
      // Sub-pixel probe for edge smoothing: sample 4 corners.
      let coverage = isIn ? 1 : 0
      if (Math.abs(coverage - 0.5) < 0.6) {
        let acc = 0
        acc += inside(x + 0.25, y + 0.25) ? 1 : 0
        acc += inside(x + 0.75, y + 0.25) ? 1 : 0
        acc += inside(x + 0.25, y + 0.75) ? 1 : 0
        acc += inside(x + 0.75, y + 0.75) ? 1 : 0
        coverage = acc / 4
      }
      pixels[i] = 255
      pixels[i + 1] = 255
      pixels[i + 2] = 255
      pixels[i + 3] = Math.round(Math.max(0, Math.min(1, coverage)) * 255)
    }
  }
  void EDGE_SOFTNESS
  return { kind: 'rgba', width: size, height: size, pixels }
}
