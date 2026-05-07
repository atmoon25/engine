export { createWebInputAdapter } from './adapter.js'
export type { WebInputAdapter, WebInputAdapterOptions } from './adapter.js'
export {
  type TouchRoutingPolicy, type TouchRoutingDecision,
  standardPolicy, nonePolicy,
} from './policy/touch-routing.js'
export {
  type PalmRejectionPolicy, type PalmRejectionDecision,
  noneRejection, standardRejection,
} from './policy/palm-rejection.js'
export {
  type Size2D, type Point2D, type DocumentCamera, type DocumentViewportState,
  createViewportState, fitDocumentToViewport,
  screenToDocumentPoint, documentToScreenPoint,
  isScreenPointInsideDocument, zoomAtScreenPoint, panByScreenDelta,
  fromEngineViewport,
  actualSizeView, restorePreviousView, clampCamera, withMirrorX,
} from './document-viewport.js'
export { buildDocumentPresentation, type DocumentPresentation } from '@drawtopia/engine-core'