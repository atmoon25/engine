import type { MaterialFamily } from '../../types/layer.js'
import type { MaterialCapabilityKey } from '../../types/material-capabilities.js'
import type { DrawingRenderer } from '../../types/renderer.js'
import type { PerformanceTier } from '../../performance/tier.js'
import type { EngineResult } from '../../types/result.js'
import { ok, err } from '../../util/result.js'

export function checkMaterialCapabilities(
  family: MaterialFamily,
  capabilities: ReadonlyMap<MaterialCapabilityKey, boolean>,
  tier: PerformanceTier,
  renderer: DrawingRenderer,
): EngineResult<boolean> {
  // If the renderer doesn't support the extension API, fall back to legacy flat flags
  if (!renderer.getMaterialExtension || !renderer.materialCapabilities) {
    return err('unsupported_feature',
      `Renderer does not support material extension API for family '${family}'`)
  }

  const ext = renderer.getMaterialExtension(family)
  if (!ext) {
    return err('unsupported_feature',
      `No material extension registered for family '${family}'`)
  }

  const tierCaps = ext.getTierCapabilities(tier)

  for (const [key, required] of capabilities) {
    if (!required) continue
    if (!tierCaps.has(key)) {
      return err('unsupported_feature',
        `Capability '${key}' is not available at tier '${tier}' for family '${family}'`)
    }
    if (!renderer.materialCapabilities.get(key)) {
      return err('unsupported_feature',
        `Renderer does not support capability '${key}' for family '${family}'`)
    }
  }

  return ok(true)
}
