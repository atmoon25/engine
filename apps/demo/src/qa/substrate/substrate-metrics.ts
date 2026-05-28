/**
 * Low-level image-analysis functions for the Substrate QA harness.
 *
 * These operate on raw pixel arrays and are intentionally free of
 * renderer or DOM dependencies so they can be tested in isolation
 * and called from both the browser harness and Node.js scripts.
 */

// Seeded PRNG based on mulberry32 for reproducible test patterns
const mulberry32 = (seed: number): (() => number) => {
  let s = seed | 0
  return (): number => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const measureEdgeSeamEnergy = (
  pixels: Uint8Array,
  width: number,
  height: number,
): number => {
  // Returns ratio of edge-adjacent gradient magnitude to within-tile
  // gradient magnitude. For flat data (all same value), gradient is 0
  // everywhere, so edge energy = 0. For a tiled pattern, the edge
  // between repeat boundaries should have higher gradient than within
  // the tile.
  if (width < 3 || height < 3) return 0

  let edgeGradSum = 0
  let edgeCount = 0
  let withinGradSum = 0
  let withinCount = 0

  const stride = 4 // RGBA
  const get = (i: number): number => pixels[i]!

  const lum = (idx: number): number =>
    0.299 * get(idx) + 0.587 * get(idx + 1) + 0.114 * get(idx + 2)

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * stride
      const center = lum(idx)
      let gradH = 0
      let gradV = 0

      if (x > 0) gradH = Math.abs(center - lum(idx - stride))
      if (x < width - 1) {
        const rightGrad = Math.abs(center - lum(idx + stride))
        if (rightGrad > gradH) gradH = rightGrad
      }
      if (y > 0) gradV = Math.abs(center - lum(idx - width * stride))
      if (y < height - 1) {
        const downGrad = Math.abs(center - lum((idx + width * stride)))
        if (downGrad > gradV) gradV = downGrad
      }

      const mag = Math.sqrt(gradH * gradH + gradV * gradV)
      const isEdge = x === 0 || x === width - 1 || y === 0 || y === height - 1

      if (isEdge) {
        edgeGradSum += mag
        edgeCount++
      } else {
        withinGradSum += mag
        withinCount++
      }
    }
  }

  const withinMean = withinCount > 0 ? withinGradSum / withinCount : 0
  if (withinMean === 0) return 0
  const edgeMean = edgeCount > 0 ? edgeGradSum / edgeCount : 0
  return edgeMean / withinMean
}

export const measureGridAutocorrelation = (
  channel: Float32Array,
  width: number,
  height: number,
): number => {
  // Compute 2D autocorrelation via brute force, return max secondary peak
  // amplitude as fraction of central peak.
  // For checkerboard: returns high value (>0.3)
  // For random noise: returns low value (<0.2)
  if (width < 4 || height < 4) return 0

  const get = (i: number): number => channel[i]!

  // Compute mean for zero-mean correlation
  let sum = 0
  for (let i = 0; i < channel.length; i++) sum += get(i)
  const mean = sum / channel.length

  // Compute zero-mean signal variance (central peak = autocorrelation at (0,0))
  let central = 0
  for (let i = 0; i < channel.length; i++) {
    const d = get(i) - mean
    central += d * d
  }
  if (central === 0) return 0

  // Search for secondary peaks at a set of key offsets
  let maxPeak = 0
  const step = Math.max(1, Math.floor(Math.min(width, height) / 8))

  for (let dy = -height + 1; dy < height; dy++) {
    for (let dx = -width + 1; dx < width; dx++) {
      if (dx === 0 && dy === 0) continue
      if (dx % step !== 0 || dy % step !== 0) continue

      let cross = 0
      let count = 0
      for (let y = 0; y < height; y++) {
        const sy = y + dy
        if (sy < 0 || sy >= height) continue
        for (let x = 0; x < width; x++) {
          const sx = x + dx
          if (sx < 0 || sx >= width) continue
          cross += (get(y * width + x) - mean) * (get(sy * width + sx) - mean)
          count++
        }
      }
      if (count > 0) {
        const peak = Math.abs(cross / central)
        if (peak > maxPeak) maxPeak = peak
      }
    }
  }

  return maxPeak
}

export const measureChannelHistogram = (
  channel: Float32Array,
): { min: number; max: number; mean: number; stddev: number } => {
  if (channel.length === 0) return { min: 0, max: 0, mean: 0, stddev: 0 }

  const get = (i: number): number => channel[i]!

  let min = Infinity
  let max = -Infinity
  let sum = 0

  for (let i = 0; i < channel.length; i++) {
    const v = get(i)
    if (v < min) min = v
    if (v > max) max = v
    sum += v
  }

  const mean = sum / channel.length

  let varianceSum = 0
  for (let i = 0; i < channel.length; i++) {
    const d = get(i) - mean
    varianceSum += d * d
  }
  const stddev = Math.sqrt(varianceSum / channel.length)

  return { min, max, mean, stddev }
}

export const makeCheckerboardTestPattern = (width: number, height: number): Float32Array => {
  // Creates 8x8 checkerboard grid pattern (square blocks, alternating 0.0 and 1.0)
  const data = new Float32Array(width * height)
  const blockSize = 8
  for (let y = 0; y < height; y++) {
    const by = Math.floor(y / blockSize)
    for (let x = 0; x < width; x++) {
      const bx = Math.floor(x / blockSize)
      data[y * width + x] = (by + bx) % 2 === 0 ? 0.0 : 1.0
    }
  }
  return data
}

export const makeBlueNoiseLikeTestPattern = (width: number, height: number, seed: number): Float32Array => {
  // Creates seeded pseudo-random pattern (seeded PRNG, values 0-1)
  const data = new Float32Array(width * height)
  const rng = mulberry32(seed)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data[y * width + x] = rng()
    }
  }
  return data
}
