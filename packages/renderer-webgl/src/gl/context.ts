export type ContextLossHandlers = {
  readonly onLost: (handler: () => void) => () => void
  readonly onRestored: (handler: () => void) => () => void
  readonly dispose: () => void
}

export const acquireContext = (canvas: HTMLCanvasElement): WebGL2RenderingContext => {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    antialias: false,
    depth: false,
    stencil: false,
  })
  if (!gl) {
    throw Object.assign(new Error('WebGL2 unavailable on this canvas'), {
      code: 'renderer_failure',
    })
  }
  return gl
}

export const attachLossHandlers = (canvas: HTMLCanvasElement): ContextLossHandlers => {
  const lost = new Set<() => void>()
  const restored = new Set<() => void>()
  const onLost = (e: Event) => {
    e.preventDefault()
    for (const h of lost) h()
  }
  const onRestored = () => {
    for (const h of restored) h()
  }
  canvas.addEventListener('webglcontextlost', onLost as EventListener, false)
  canvas.addEventListener('webglcontextrestored', onRestored, false)
  return {
    onLost: handler => {
      lost.add(handler)
      return () => lost.delete(handler)
    },
    onRestored: handler => {
      restored.add(handler)
      return () => restored.delete(handler)
    },
    dispose: () => {
      canvas.removeEventListener('webglcontextlost', onLost as EventListener)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      lost.clear()
      restored.clear()
    },
  }
}
