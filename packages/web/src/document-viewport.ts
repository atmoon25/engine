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

export type Size2D = { width: number; height: number }
export type Point2D = { x: number; y: number }

export type DocumentCamera = {
  x: number
  y: number
  zoom: number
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
    camera: { x: camera.x, y: camera.y, zoom },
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
  })
}

/**
 * Convert a screen point to document coordinates.
 * Returns `null` if the point is outside the document bounds.
 */
export function screenToDocumentPoint(
  screenPoint: Point2D,
  state: DocumentViewportState,
): Point2D | null {
  const docX = (screenPoint.x - state.camera.x) / state.camera.zoom
  const docY = (screenPoint.y - state.camera.y) / state.camera.zoom
  if (
    docX < 0 || docX > state.documentSize.width ||
    docY < 0 || docY > state.documentSize.height
  ) {
    return null
  }
  return { x: docX, y: docY }
}

/**
 * Convert a document point to screen coordinates.
 */
export function documentToScreenPoint(
  documentPoint: Point2D,
  state: DocumentViewportState,
): Point2D {
  return {
    x: documentPoint.x * state.camera.zoom + state.camera.x,
    y: documentPoint.y * state.camera.zoom + state.camera.y,
  }
}

/**
 * Test whether a screen point falls inside the visible document rectangle.
 */
export function isScreenPointInsideDocument(
  screenPoint: Point2D,
  state: DocumentViewportState,
): boolean {
  const docX = (screenPoint.x - state.camera.x) / state.camera.zoom
  const docY = (screenPoint.y - state.camera.y) / state.camera.zoom
  return (
    docX >= 0 && docX <= state.documentSize.width &&
    docY >= 0 && docY <= state.documentSize.height
  )
}

/**
 * Zoom around a screen point, keeping that point anchored in document space.
 */
export function zoomAtScreenPoint(
  state: DocumentViewportState,
  screenPoint: Point2D,
  nextZoom: number,
): DocumentViewportState {
  const clamped = Math.max(0.05, Math.min(32, nextZoom))
  // Document point under the cursor must stay fixed after zoom.
  const docX = (screenPoint.x - state.camera.x) / state.camera.zoom
  const docY = (screenPoint.y - state.camera.y) / state.camera.zoom
  const newX = screenPoint.x - docX * clamped
  const newY = screenPoint.y - docY * clamped
  return createViewportState(state.viewportSize, state.documentSize, {
    x: newX,
    y: newY,
    zoom: clamped,
  })
}

/**
 * Pan the document by a screen-space delta.
 */
export function panByScreenDelta(
  state: DocumentViewportState,
  delta: Point2D,
): DocumentViewportState {
  return createViewportState(state.viewportSize, state.documentSize, {
    x: state.camera.x + delta.x,
    y: state.camera.y + delta.y,
    zoom: state.camera.zoom,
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
    { x: s.translation.x, y: s.translation.y, zoom: s.scale },
  )
}