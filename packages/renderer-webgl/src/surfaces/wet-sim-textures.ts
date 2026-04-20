import type { LayerId, Size } from '@drawtopia/engine-core'
import {
  createFloatTexture2D, createTexture2D, disposeTexture, type Texture2D,
} from '../gl/texture.js'
import { GLFramebuffer } from '../gl/framebuffer.js'

/**
 * Per-watercolor-layer wet simulation surfaces.
 *
 * Phase 1 minimum: `pigmentA` (float16) to accumulate suspended pigment in
 * linear-light K/S-compatible space, and `displayRGBA` (RGBA8) for the K-M
 * compositor output that the main `presentScene` pass blits. `wetMap`,
 * `pigmentB`, and `velocityMap` land in Phase 3 when diffusion/advection come
 * online; the store allocates lazily so they don't cost memory yet.
 */
export type WetSimEntry = {
  readonly layerId: LayerId
  readonly size: Size
  /**
   * Active pigment texture — read by the K-M compositor and written by the
   * deposit program. `pigmentB` is a ping-pong partner used by the
   * edge-darken post-pass and Phase 3's advect/diffuse passes.
   */
  pigmentA: Texture2D
  pigmentAFbo: GLFramebuffer
  pigmentB: Texture2D
  pigmentBFbo: GLFramebuffer
  /**
   * Wet-state texture. R channel = waterDepth (standing water, 0..1),
   * G channel = wetness (paper moisture, 0..1). The diffusion pass reads
   * wetness to modulate how far pigment spreads per tick, and the
   * evaporate pass decays both channels over time until the layer quiesces.
   */
  wetMap: Texture2D
  wetMapFbo: GLFramebuffer
  /**
   * 2D velocity field in doc-space pixels per tick. R = vx, G = vy
   * (B/A unused). Driven by `wet-capillary`: paper-height gradient × wetness
   * + a damping term + a backrun source at drying-gradient boundaries. Read
   * by `wet-advect` as the transport field for pigmentA. Ping-pongs with
   * `velocityB` so capillary can write while advect reads a stable state.
   */
  velocityA: Texture2D
  velocityAFbo: GLFramebuffer
  velocityB: Texture2D
  velocityBFbo: GLFramebuffer
  readonly displayRGBA: Texture2D
  readonly displayFbo: GLFramebuffer
}

export type WetSimStats = {
  readonly count: number
  readonly totalBytes: number
}

const bytesPerEntry = (size: Size): number =>
  size.width * size.height * (
    8 /* pigmentA f16 RGBA */
    + 8 /* pigmentB f16 RGBA */
    + 8 /* wetMap f16 RGBA (only RG used but we allocate RGBA for MRT) */
    + 8 /* velocityA f16 RGBA */
    + 8 /* velocityB f16 RGBA */
    + 4 /* displayRGBA */
  )

export class WetSimStore {
  private readonly entries = new Map<LayerId, WetSimEntry>()
  /** Cached capability — set on first `ensure` call. */
  private floatRenderable: boolean | null = null

  constructor(private readonly gl: WebGL2RenderingContext) {}

  /**
   * Probe for renderable float color attachments. WebGL2 always supports
   * HALF_FLOAT sampling, but rendering into one requires the extension. We
   * gate wet-sim on this: unavailable → no wet-sim surfaces allocated and
   * `get()` returns null, so the stroke path falls back to classic stamps.
   */
  private canAllocate(): boolean {
    if (this.floatRenderable !== null) return this.floatRenderable
    const gl = this.gl
    const ext = gl.getExtension('EXT_color_buffer_float')
      ?? gl.getExtension('EXT_color_buffer_half_float')
    this.floatRenderable = !!ext
    return this.floatRenderable
  }

  isSupported(): boolean {
    return this.canAllocate()
  }

  stats(): WetSimStats {
    let totalBytes = 0
    for (const e of this.entries.values()) totalBytes += bytesPerEntry(e.size)
    return { count: this.entries.size, totalBytes }
  }

  ensure(layerId: LayerId, size: Size): WetSimEntry | null {
    if (!this.canAllocate()) return null
    const existing = this.entries.get(layerId)
    if (existing && existing.size.width === size.width && existing.size.height === size.height) {
      return existing
    }
    if (existing) this.release(layerId)
    const gl = this.gl
    const pigmentA = createFloatTexture2D(gl, size.width, size.height)
    const pigmentAFbo = new GLFramebuffer(gl, pigmentA)
    pigmentAFbo.bind()
    gl.disable(gl.BLEND)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)

    const pigmentB = createFloatTexture2D(gl, size.width, size.height)
    const pigmentBFbo = new GLFramebuffer(gl, pigmentB)
    pigmentBFbo.bind()
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)

    const wetMap = createFloatTexture2D(gl, size.width, size.height)
    const wetMapFbo = new GLFramebuffer(gl, wetMap)
    wetMapFbo.bind()
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)

    const velocityA = createFloatTexture2D(gl, size.width, size.height)
    const velocityAFbo = new GLFramebuffer(gl, velocityA)
    velocityAFbo.bind()
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)

    const velocityB = createFloatTexture2D(gl, size.width, size.height)
    const velocityBFbo = new GLFramebuffer(gl, velocityB)
    velocityBFbo.bind()
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)

    const displayRGBA = createTexture2D(gl, size.width, size.height)
    const displayFbo = new GLFramebuffer(gl, displayRGBA)
    displayFbo.bind()
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)

    const entry: WetSimEntry = {
      layerId, size,
      pigmentA, pigmentAFbo,
      pigmentB, pigmentBFbo,
      wetMap, wetMapFbo,
      velocityA, velocityAFbo,
      velocityB, velocityBFbo,
      displayRGBA, displayFbo,
    }
    this.entries.set(layerId, entry)
    return entry
  }

  /**
   * Ping-pong swap: pigmentA ↔ pigmentB. Used by post-stamp passes
   * (edge-darken, Phase 3 advect/diffuse) that render into pigmentB reading
   * pigmentA, then swap so the next read samples the updated texture.
   */
  swapPigment(layerId: LayerId): void {
    const entry = this.entries.get(layerId)
    if (!entry) return
    const texA = entry.pigmentA
    const fboA = entry.pigmentAFbo
    entry.pigmentA = entry.pigmentB
    entry.pigmentAFbo = entry.pigmentBFbo
    entry.pigmentB = texA
    entry.pigmentBFbo = fboA
  }

  /** Same-pattern ping-pong swap for the velocity field. */
  swapVelocity(layerId: LayerId): void {
    const entry = this.entries.get(layerId)
    if (!entry) return
    const texA = entry.velocityA
    const fboA = entry.velocityAFbo
    entry.velocityA = entry.velocityB
    entry.velocityAFbo = entry.velocityBFbo
    entry.velocityB = texA
    entry.velocityBFbo = fboA
  }

  get(layerId: LayerId): WetSimEntry | null {
    return this.entries.get(layerId) ?? null
  }

  has(layerId: LayerId): boolean {
    return this.entries.has(layerId)
  }

  release(layerId: LayerId): void {
    const entry = this.entries.get(layerId)
    if (!entry) return
    entry.pigmentAFbo.dispose()
    disposeTexture(this.gl, entry.pigmentA)
    entry.pigmentBFbo.dispose()
    disposeTexture(this.gl, entry.pigmentB)
    entry.wetMapFbo.dispose()
    disposeTexture(this.gl, entry.wetMap)
    entry.velocityAFbo.dispose()
    disposeTexture(this.gl, entry.velocityA)
    entry.velocityBFbo.dispose()
    disposeTexture(this.gl, entry.velocityB)
    entry.displayFbo.dispose()
    disposeTexture(this.gl, entry.displayRGBA)
    this.entries.delete(layerId)
  }

  clearEntry(layerId: LayerId): void {
    const entry = this.entries.get(layerId)
    if (!entry) return
    const clear = (fbo: GLFramebuffer): void => {
      fbo.bind()
      this.gl.clearColor(0, 0, 0, 0)
      this.gl.clear(this.gl.COLOR_BUFFER_BIT)
    }
    clear(entry.pigmentAFbo)
    clear(entry.pigmentBFbo)
    clear(entry.wetMapFbo)
    clear(entry.velocityAFbo)
    clear(entry.velocityBFbo)
    clear(entry.displayFbo)
  }

  disposeAll(): void {
    for (const id of Array.from(this.entries.keys())) this.release(id)
  }
}
