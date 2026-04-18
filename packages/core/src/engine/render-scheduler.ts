type RAFLike = (cb: () => void) => number
type CAFLike = (id: number) => void

const getRAF = (): { request: RAFLike; cancel: CAFLike } | null => {
  const g = globalThis as unknown as { requestAnimationFrame?: RAFLike; cancelAnimationFrame?: CAFLike }
  if (typeof g.requestAnimationFrame === 'function' && typeof g.cancelAnimationFrame === 'function') {
    return { request: g.requestAnimationFrame.bind(g), cancel: g.cancelAnimationFrame.bind(g) }
  }
  return null
}

export class RenderScheduler {
  private pending: number | null = null
  private readonly raf: { request: RAFLike; cancel: CAFLike } | null

  constructor(private readonly render: () => void) {
    this.raf = getRAF()
  }

  request(): void {
    if (this.pending !== null) return
    if (!this.raf) {
      this.render()
      return
    }
    this.pending = this.raf.request(() => {
      this.pending = null
      this.render()
    })
  }

  /** Render synchronously, cancelling any pending frame. */
  flush(): void {
    if (this.pending !== null && this.raf) {
      this.raf.cancel(this.pending)
      this.pending = null
    }
    this.render()
  }

  dispose(): void {
    if (this.pending !== null && this.raf) {
      this.raf.cancel(this.pending)
      this.pending = null
    }
  }
}
