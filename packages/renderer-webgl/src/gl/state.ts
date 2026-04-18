export class GLState {
  private currentProgram: WebGLProgram | null = null
  private currentFBO: WebGLFramebuffer | null = null
  private viewportRect: [number, number, number, number] | null = null

  constructor(private readonly gl: WebGL2RenderingContext) {}

  useProgram(program: WebGLProgram | null): void {
    if (this.currentProgram === program) return
    this.gl.useProgram(program)
    this.currentProgram = program
  }

  bindFramebuffer(fb: WebGLFramebuffer | null): void {
    if (this.currentFBO === fb) return
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, fb)
    this.currentFBO = fb
  }

  setViewport(x: number, y: number, w: number, h: number): void {
    const r = this.viewportRect
    if (r && r[0] === x && r[1] === y && r[2] === w && r[3] === h) return
    this.gl.viewport(x, y, w, h)
    this.viewportRect = [x, y, w, h]
  }

  reset(): void {
    this.currentProgram = null
    this.currentFBO = null
    this.viewportRect = null
  }
}
