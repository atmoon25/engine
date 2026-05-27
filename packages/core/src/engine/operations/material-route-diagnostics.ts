/**
 * Phase 1 — route diagnostics for explainable material selection.
 */

import { decideMaterialStrokeRoute } from './live-material-router.js'
import type { DecideMaterialStrokeRouteInput, MaterialStrokeRoute } from './live-material-router.js'
import type { MaterialCapabilityKey } from '../../types/material-capabilities.js'
import { WATERCOLOR_CAPABILITIES } from '../../types/material-capabilities.js'

export type MaterialRouteDiagnostics = {
  readonly route: MaterialStrokeRoute
  readonly requiredCapabilities: readonly MaterialCapabilityKey[]
}

export function explainMaterialRoute(input: DecideMaterialStrokeRouteInput): MaterialRouteDiagnostics {
  const route = decideMaterialStrokeRoute(input)
  const capabilities: MaterialCapabilityKey[] = []

  if (route.kind === 'watercolor-wet') {
    capabilities.push(WATERCOLOR_CAPABILITIES.PAPER_TEXTURE)
  } else if (route.kind === 'live-material-acrylic') {
    capabilities.push('acrylic:live-material' as MaterialCapabilityKey)
  } else if (route.kind === 'live-material-oil') {
    capabilities.push('oil:live-material' as MaterialCapabilityKey)
  }

  return { route, requiredCapabilities: capabilities }
}
