export class GLProgram {
  readonly program: WebGLProgram
  private readonly uniforms = new Map<string, WebGLUniformLocation | null>()
  private readonly attributes = new Map<string, number>()

  constructor(private readonly gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string) {
    const vert = compileShader(gl, gl.VERTEX_SHADER, vertSrc)
    const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc)
    const program = gl.createProgram()
    if (!program) throw new Error('failed to create WebGL program')
    gl.attachShader(program, vert)
    gl.attachShader(program, frag)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) ?? '<no info log>'
      gl.deleteProgram(program)
      throw new Error(`program link failed: ${log}`)
    }
    gl.deleteShader(vert)
    gl.deleteShader(frag)
    this.program = program
  }

  use(): void {
    this.gl.useProgram(this.program)
  }

  uniform(name: string): WebGLUniformLocation | null {
    if (this.uniforms.has(name)) return this.uniforms.get(name) ?? null
    const loc = this.gl.getUniformLocation(this.program, name)
    this.uniforms.set(name, loc)
    return loc
  }

  attribute(name: string): number {
    const cached = this.attributes.get(name)
    if (cached !== undefined) return cached
    const loc = this.gl.getAttribLocation(this.program, name)
    this.attributes.set(name, loc)
    return loc
  }

  dispose(): void {
    this.gl.deleteProgram(this.program)
    this.uniforms.clear()
    this.attributes.clear()
  }
}

const compileShader = (gl: WebGL2RenderingContext, type: number, src: string): WebGLShader => {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('failed to create shader')
  gl.shaderSource(shader, src)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? '<no info log>'
    gl.deleteShader(shader)
    throw new Error(`shader compile failed: ${log}\n--- src ---\n${src}`)
  }
  return shader
}
