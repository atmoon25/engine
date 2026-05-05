/**
 * Document viewport math — pure functions for computing layout, coordinate
 * transforms, and hit-testing between the screen viewport, the pasteboard
 * (non-drawable workspace), and the finite document (drawable artwork).
 *
 * The viewport is the visible window.  The document is a fixed-size artwork
 * rectangle.  The camera determines where the document sits inside the
 * viewport and at what zoom level.  The pasteboard fills any visible area
 * outside the document.
 *
 * Coordinate spaces
 * -----------------
 * - **Screen / CSS pixels**: origin at top-left of the viewport element.
 * - **Document / logical pixels**: origin at top-left of the document, sized
 *   `documentSize.width × documentSize.height`.
 *
 * The camera stores `(x, y)` = translation of the document top-left corner
 * in screen pixels, and `zoom` = scale factor from document → screen.
 */

import { buildViewportTransform } from '@drawtopia/engine-core'

export type Size2D = { width: number; height: number }
export type Point2D = { x: number; y: number }

export type DocumentCamera = {
  x: number
  y: number
  zoom: number
  /** Display-only horizontal mirror. Does NOT modify document data or export. */
  mirrorX?: boolean
  /** View rotation in radians. Does NOT modify document data or export. */
  rotation?: number
}

export type DocumentViewportState = {
  viewportSize: Size2D
  documentSize: Size2D
  camera: DocumentCamera
  /** Document width/height in screen pixels. */
  documentVisualSize: Size2D
  /** Top-left corner of the document in screen pixels. */
  documentTopLeft: Point2D
}

const eps = 1e-6

function safeSize(w: number, h: number): Size2D {
  return { width: Math.max(eps, w), height: Math.max(eps, h) }
}

function safeZoom(z: number): number {
  return Math.max(eps, z)
}

/** Build the core viewport transform for a DocumentViewportState using buildViewportTransform. */
function getViewportMatrix(state: DocumentViewportState) {
  const { camera, documentSize } = state
  return buildViewportTransform({
    translation: { x: camera.x, y: camera.y },
    scale: camera.zoom,
    rotation: camera.rotation ?? 0,
    viewportSize: state.viewportSize,
    documentSize,
    devicePixelRatio: 1,
    mirrorX: camera.mirrorX ?? false,
  })
}

/**
 * Derive a full `DocumentViewportState` from raw sizes and a camera.
 */
export function createViewportState(
  viewportSize: Size2D,
  documentSize: Size2D,
  camera: DocumentCamera,
): DocumentViewportState {
  const zoom = safeZoom(camera.zoom)
  return {
    viewportSize,
    documentSize,
    camera: {
      x: camera.x,
      y: camera.y,
      zoom,
      ...(camera.mirrorX !== undefined ? { mirrorX: camera.mirrorX as boolean } : {}),
      ...(camera.rotation !== undefined ? { rotation: camera.rotation } : {}),
    },
    documentVisualSize: {
      width: documentSize.width * zoom,
      height: documentSize.height * zoom,
    },
    documentTopLeft: { x: camera.x, y: camera.y },
  }
}

/**
 * Fit the document inside the viewport with optional padding, leaving the
 * document centered and the pasteboard visible around it.
 */
export function fitDocumentToViewport(args: {
  viewportSize: Size2D
  documentSize: Size2D
  padding?: number
  zoomFactor?: number
  minZoom?: number
  maxZoom?: number
}): DocumentViewportState {
  const { viewportSize, documentSize } = args
  const padding = args.padding ?? 32
  const zoomFactor = args.zoomFactor ?? 1
  const minZoom = args.minZoom ?? 0.05
  const maxZoom = args.maxZoom ?? 32

  const availW = Math.max(1, viewportSize.width - 2 * padding)
  const availH = Math.max(1, viewportSize.height - 2 * padding)
  const sx = availW / Math.max(eps, documentSize.width)
  const sy = availH / Math.max(eps, documentSize.height)
  let zoom = Math.min(sx, sy) * zoomFactor
  zoom = Math.max(minZoom, Math.min(maxZoom, zoom))

  return createViewportState(viewportSize, documentSize, {
    x: (viewportSize.width - documentSize.width * zoom) / 2,
    y: (viewportSize.height - documentSize.height * zoom) / 2,
    zoom,
    mirrorX: false,
    rotation: 0,
  })
}

/**
 * Convert a screen point to a document point using the inverse viewport transform.
 * Returns `null` if the point is outside the document bounds.
 * Uses buildViewportTransform from core to ensure consistency with engine rendering.
 */
export function screenToDocumentPoint(
  screenPoint: Point2D,
  state: DocumentViewportState,
): Point2D | null {
  const matrix = getViewportMatrix(state)
  const inv = matrix.inverse
  const sx = screenPoint.x
  const sy = screenPoint.y

  // Apply inverse transform: [docX, docY] = inverse_matrix * [sx, sy]
  const docX = inv.a * sx + inv.c * sy + inv.tx
  const docY = inv.b * sx + inv.d * sy + inv.ty

  if (docX < 0 || docX > state.documentSize.width || docY < 0 || docY > state.documentSize.height) {
    return null
  }
  return { x: docX, y: docY }
}

/**
 * Convert a document point to screen coordinates.
 * Uses buildViewportTransform from core to ensure consistency with engine rendering.
 */
export function documentToScreenPoint(
  documentPoint: Point2D,
  state: DocumentViewportState,
): Point2D {
  const matrix = getViewportMatrix(state)
  const m = matrix.matrix
  return {
    x: m.a * documentPoint.x + m.c * documentPoint.y + m.tx,
    y: m.b * documentPoint.x + m.d * documentPoint.y + m.ty,
  }
}

/**
 * Test whether a screen point falls inside the visible document rectangle.
 * Uses rotation-aware inverse transform when rotation is set.
 */
export function isScreenPointInsideDocument(
  screenPoint: Point2D,
  state: DocumentViewportState,
): boolean {
  const doc = screenToDocumentPoint(screenPoint, state)
  if (!doc) return false
  return (
    doc.x >= 0 && doc.x <= state.documentSize.width &&
    doc.y >= 0 && doc.y <= state.documentSize.height
  )
}

/**
 * Zoom around a screen point, keeping that point anchored in document space.
 * Uses rotation-aware inverse transform to correctly compute the anchor document
 * point even when rotation is set.
 */
export function zoomAtScreenPoint(
  state: DocumentViewportState,
  screenPoint: Point2D,
  nextZoom: number,
): DocumentViewportState {
  const clamped = Math.max(0.05, Math.min(32, nextZoom))
  // Document point under the cursor must stay fixed after zoom.
  // Use rotation-aware inverse transform to get the correct anchor point.
  const doc = screenToDocumentPoint(screenPoint, state)
  if (!doc) {
    // Point is outside document, just zoom without changing position
    return createViewportState(state.viewportSize, state.documentSize, {
      x: state.camera.x,
      y: state.camera.y,
      zoom: clamped,
      mirrorX: state.camera.mirrorX ?? false,
      rotation: state.camera.rotation ?? 0,
    })
  }
  // To keep the document point anchored at screenPoint after zoom change:
  // newCamera = screenPoint - forwardTransform(doc, clamped, rotation, mirrorX)
  // where forwardTransform applies scale → rotate → mirror → translate (with tx=ty=0)
  const cosR = Math.cos(state.camera.rotation ?? 0)
  const sinR = Math.sin(state.camera.rotation ?? 0)
  const mirrored = state.camera.mirrorX ?? false
  const docW = state.documentSize.width

  if (mirrored) {
    // scale → rotate → mirror(translate(docW*s, 0)*scale(-s, s))
    // Forward: screen = T(tx,ty) * T(docW*s,0) * S(-s,s) * R(r) * S(s,s) * doc
    // After simplifying: screenX = tx + s*docW - s*(docX*cosR - docY*sinR)
    //                   screenY = ty + s*(docX*sinR + docY*cosR)
    const sx = doc.x * clamped
    const sy = doc.y * clamped
    const rx = sx * cosR - sy * sinR
    const ry = sx * sinR + sy * cosR
    const mx = docW * clamped - rx  // tx + s*docW - s*(docX*cosR - docY*sinR) → tx = screenX - (s*docW - s*(...))
    const my = ry  // screenY = ty + ry → ty = screenY - ry
    const newX = screenPoint.x - mx
    const newY = screenPoint.y - my
    return createViewportState(state.viewportSize, state.documentSize, {
      x: newX,
      y: newY,
      zoom: clamped,
      mirrorX: state.camera.mirrorX ?? false,
      rotation: state.camera.rotation ?? 0,
    })
  } else {
    // scale → rotate (no mirror)
    const sx = doc.x * clamped
    const sy = doc.y * clamped
    const rx = sx * cosR - sy * sinR
    const ry = sx * sinR + sy * cosR
    const newX = screenPoint.x - rx
    const newY = screenPoint.y - ry
    return createViewportState(state.viewportSize, state.documentSize, {
      x: newX,
      y: newY,
      zoom: clamped,
      mirrorX: state.camera.mirrorX ?? false,
      rotation: state.camera.rotation ?? 0,
    })
  }
}

/**
 * Pan the document by a screen-space delta.
 */
export function panByScreenDelta(
  state: DocumentViewportState,
  delta: Point2D,
): DocumentViewportState {
  const rotation = state.camera.rotation ?? 0
  if (rotation !== 0) {
    // Rotate the screen-space delta by -rotation before applying.
    // A rightward drag on screen should move the document's right edge toward
    // the pointer, which means rotating the delta into document-space first.
    const cosR = Math.cos(rotation)
    const sinR = Math.sin(rotation)
    const dx = delta.x * cosR + delta.y * sinR
    const dy = -delta.x * sinR + delta.y * cosR
    return createViewportState(state.viewportSize, state.documentSize, {
      x: state.camera.x + dx,
      y: state.camera.y + dy,
      zoom: state.camera.zoom,
      mirrorX: state.camera.mirrorX ?? false,
      rotation: state.camera.rotation ?? 0,
    })
  }
  return createViewportState(state.viewportSize, state.documentSize, {
    x: state.camera.x + delta.x,
    y: state.camera.y + delta.y,
    zoom: state.camera.zoom,
    mirrorX: state.camera.mirrorX ?? false,
    rotation: state.camera.rotation ?? 0,
  })
}

/**
 * Derive a `DocumentViewportState` from the engine's `ViewportState`.
 *
 * **Important**: this conversion assumes `rotation === 0`. When the viewport
 * is rotated, the `translation` field is a post-rotation offset, not the
 * document top-left in screen pixels. The demo does not expose rotation
 * controls (default viewport constraints set `rotationEnabled: false`), so
 * this is safe. If rotation support is added later, the document-frame
 * overlay and hit-testing must switch to full affine transforms.
 */
export function fromEngineViewport(
  s: import('@drawtopia/engine-core').ViewportState,
): DocumentViewportState {
  return createViewportState(
    { width: s.viewportSize.width, height: s.viewportSize.height },
    { width: s.documentSize.width, height: s.documentSize.height },
    {
      x: s.translation.x,
      y: s.translation.y,
      zoom: s.scale,
      ...(s.mirrorX !== undefined ? { mirrorX: s.mirrorX } : {}),
      ...(s.rotation !== undefined ? { rotation: s.rotation } : {}),
    },
  )
}

/**
 * Return a state at 100% zoom (1.0) with the document centered.
 * Preserves mirrorX and rotation.
 */
export function actualSizeView(state: DocumentViewportState): DocumentViewportState {
  return createViewportState(state.viewportSize, state.documentSize, {
    x: (state.viewportSize.width - state.documentSize.width) / 2,
    y: (state.viewportSize.height - state.documentSize.height) / 2,
    zoom: 1,
    mirrorX: state.camera.mirrorX ?? false,
    rotation: state.camera.rotation ?? 0,
  })
}

/**
 * Restore a previous camera state. Returns null if no previous state is available.
 * Copies the camera (x, y, zoom, mirrorX, rotation) from previous.
 * Only restores mirrorX/rotation if previous explicitly defined them.
 */
export function restorePreviousView(
  current: DocumentViewportState,
  previous: DocumentViewportState | null,
): DocumentViewportState | null {
  if (!previous) return null
  const mirrorX = previous.camera.mirrorX ?? current.camera.mirrorX
  const rotation = previous.camera.rotation ?? current.camera.rotation
  const newCamera: Record<string, unknown> = {
    x: previous.camera.x,
    y: previous.camera.y,
    zoom: previous.camera.zoom,
  }
  if (previous.camera.mirrorX !== undefined) {
    newCamera.mirrorX = mirrorX
  } else if (current.camera.mirrorX !== undefined) {
    newCamera.mirrorX = current.camera.mirrorX
  }
  if (previous.camera.rotation !== undefined) {
    newCamera.rotation = rotation
  } else if (current.camera.rotation !== undefined) {
    newCamera.rotation = current.camera.rotation
  }
  return createViewportState(current.viewportSize, current.documentSize, newCamera as DocumentCamera)
}

/**
 * Apply zoom clamp and pan soft-constraints to the camera.
 *
 * - Zoom is clamped to [minZoom, maxZoom].
 * - Pan is soft-constrained: document may drift partially off-screen but
 *   not so far it becomes unrecoverable.
 */
export function clampCamera(
  state: DocumentViewportState,
  minZoom: number,
  maxZoom: number,
  overscrollFraction = 0.1,
): DocumentViewportState {
  const clampedZoom = Math.max(minZoom, Math.min(maxZoom, state.camera.zoom))

  const { viewportSize, documentSize } = state
  const docVisW = documentSize.width * clampedZoom
  const docVisH = documentSize.height * clampedZoom

  const minX = -docVisW - viewportSize.width * overscrollFraction
  const maxX = viewportSize.width + viewportSize.width * overscrollFraction
  const minY = -docVisH - viewportSize.height * overscrollFraction
  const maxY = viewportSize.height + viewportSize.height * overscrollFraction

  const clampedX = Math.max(minX, Math.min(maxX, state.camera.x))
  const clampedY = Math.max(minY, Math.min(maxY, state.camera.y))

  return createViewportState(state.viewportSize, state.documentSize, {
    x: clampedX,
    y: clampedY,
    zoom: clampedZoom,
    mirrorX: state.camera.mirrorX ?? false,
    rotation: state.camera.rotation ?? 0,
  })
}

/**
 * Return a new state with the mirrorX flag set.
 * All other fields are unchanged.
 */
export function withMirrorX(state: DocumentViewportState, mirror: boolean): DocumentViewportState {
  return {
    ...state,
    camera: { ...state.camera, mirrorX: mirror },
  }
}