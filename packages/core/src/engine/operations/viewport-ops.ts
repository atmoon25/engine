import type { CameraIntent, ViewportConstraints } from '../../types/viewport.js'
import type { EngineResult } from '../../types/result.js'
import { ok } from '../../util/result.js'
import type { ViewportController } from '../../viewport/controller.js'

export type ViewportOpsContext = {
  controller: ViewportController
  emitViewportChanged: () => void
  scheduleRender: () => void
}

export const configureViewportOp = (ctx: ViewportOpsContext, c: Partial<ViewportConstraints>): EngineResult<void> => {
  ctx.controller.configure(c)
  ctx.emitViewportChanged()
  ctx.scheduleRender()
  return ok(undefined)
}

export const applyCameraIntentOp = (ctx: ViewportOpsContext, intent: CameraIntent): EngineResult<void> => {
  ctx.controller.apply(intent)
  ctx.emitViewportChanged()
  ctx.scheduleRender()
  return ok(undefined)
}

export const setViewportSizeOp = (
  ctx: ViewportOpsContext,
  size: { width: number; height: number },
  dpr: number,
): EngineResult<void> => {
  ctx.controller.setSize(size, dpr)
  ctx.emitViewportChanged()
  ctx.scheduleRender()
  return ok(undefined)
}
