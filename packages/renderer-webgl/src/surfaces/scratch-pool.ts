import type { Size } from '@drawtopia/engine-core'
import { createTexture2D, disposeTexture, type Texture2D } from '../gl/texture.js'
import { GLFramebuffer } from '../gl/framebuffer.js'

type Slot = { texture: Texture2D; framebuffer: GLFramebuffer; size: Size; inUse: boolean }

export type ScratchPoolStats = {
  readonly slotCount: number
  readonly inUseCount: number
  readonly totalBytes: number
}

/**
 * Max idle slots retained per-size bucket before we evict on release. Keeps
 * long sessions from leaking framebuffers when the viewport resizes across a
 * variety of sizes.
 */
const IDLE_SLOT_CAP = 4

export class ScratchPool {
  private readonly slots: Slot[] = []

  constructor(private readonly gl: WebGL2RenderingContext) {}

  acquire(size: Size): { texture: Texture2D; framebuffer: GLFramebuffer; release: () => void } {
    let slot = this.slots.find(s => !s.inUse && s.size.width === size.width && s.size.height === size.height)
    if (!slot) {
      const texture = createTexture2D(this.gl, size.width, size.height)
      const framebuffer = new GLFramebuffer(this.gl, texture)
      slot = { texture, framebuffer, size, inUse: false }
      this.slots.push(slot)
    }
    slot.inUse = true
    return {
      texture: slot.texture,
      framebuffer: slot.framebuffer,
      release: () => {
        slot!.inUse = false
        this.evictExcess(slot!.size)
      },
    }
  }

  stats(): ScratchPoolStats {
    let bytes = 0
    let inUse = 0
    for (const s of this.slots) {
      bytes += s.size.width * s.size.height * 4
      if (s.inUse) inUse++
    }
    return { slotCount: this.slots.length, inUseCount: inUse, totalBytes: bytes }
  }

  dispose(): void {
    for (const s of this.slots) {
      s.framebuffer.dispose()
      disposeTexture(this.gl, s.texture)
    }
    this.slots.length = 0
  }

  private evictExcess(size: Size): void {
    // Keep the most recent IDLE_SLOT_CAP idle slots of this size and dispose
    // the older ones so a large session doesn't permanently hold buffers.
    let idle = 0
    for (let i = this.slots.length - 1; i >= 0; i--) {
      const s = this.slots[i]
      if (!s) continue
      if (s.inUse) continue
      if (s.size.width !== size.width || s.size.height !== size.height) continue
      idle++
      if (idle > IDLE_SLOT_CAP) {
        s.framebuffer.dispose()
        disposeTexture(this.gl, s.texture)
        this.slots.splice(i, 1)
      }
    }
  }
}
