import type { MaterialFamily } from './layer.js'
import type { PerformanceTier } from '../performance/tier.js'
import type { MaterialCapabilityKey } from './material-capabilities.js'

export interface MaterialRendererExtension<F extends MaterialFamily> {
  readonly family: F
  readonly requiredCapabilities: readonly MaterialCapabilityKey[]
  initialize(renderer: unknown): void | Promise<void>
  getTierCapabilities(tier: PerformanceTier): ReadonlySet<MaterialCapabilityKey>
  rebuild(): void
  dispose(): void
}
