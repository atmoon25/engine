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
