import { describe, expect, it } from 'vitest'
import { checkMaterialCapabilities } from '../../../src/engine/operations/material-capability-check.js'
import type { MaterialRendererExtension } from '../../../src/types/material-extension.js'
import type { MaterialCapabilityKey } from '../../../src/types/material-capabilities.js'

const makeMockRenderer = (opts: {
  hasExtension?: boolean
  hasMaterialCapabilities?: boolean
  tierCaps?: readonly MaterialCapabilityKey[]
  rendererCaps?: readonly MaterialCapabilityKey[]
}): unknown => {
  const ext: MaterialRendererExtension<'watercolor'> | null = opts.hasExtension
    ? {
        family: 'watercolor' as const,
        requiredCapabilities: [],
        initialize: () => {},
        getTierCapabilities: (_tier) => new Set(opts.tierCaps ?? []),
        rebuild: () => {},
        dispose: () => {},
      }
    : null

  return {
    getMaterialExtension: opts.hasExtension
      ? (family: string) => (family === 'watercolor' ? ext : null)
      : undefined,
    materialCapabilities: opts.hasMaterialCapabilities
      ? new Map(opts.rendererCaps?.map(k => [k, true] as [MaterialCapabilityKey, boolean]) ?? [])
      : undefined,
  }
}

describe('checkMaterialCapabilities', () => {
  it('returns error when renderer does NOT have getMaterialExtension (legacy fallback)', () => {
    const renderer = makeMockRenderer({ hasExtension: false })
    const caps = new Map<MaterialCapabilityKey, boolean>([['watercolor:paper-texture', true]])
    const result = checkMaterialCapabilities('watercolor', caps, 'high', renderer as never)
    expect(result.ok).toBe(false)
  })

  it('returns error when renderer has extension but missing tier capability', () => {
    const renderer = makeMockRenderer({
      hasExtension: true,
      hasMaterialCapabilities: true,
      tierCaps: [],
      rendererCaps: ['watercolor:paper-texture'],
    })
    const caps = new Map<MaterialCapabilityKey, boolean>([['watercolor:paper-texture', true]])
    const result = checkMaterialCapabilities('watercolor', caps, 'high', renderer as never)
    expect(result.ok).toBe(false)
  })

  it('returns ok when renderer has extension with all required capabilities', () => {
    const renderer = makeMockRenderer({
      hasExtension: true,
      hasMaterialCapabilities: true,
      tierCaps: ['watercolor:paper-texture'],
      rendererCaps: ['watercolor:paper-texture'],
    })
    const caps = new Map<MaterialCapabilityKey, boolean>([['watercolor:paper-texture', true]])
    const result = checkMaterialCapabilities('watercolor', caps, 'high', renderer as never)
    expect(result.ok).toBe(true)
  })

  it('returns error when material extension for family is missing', () => {
    const renderer = makeMockRenderer({
      hasExtension: true,
      hasMaterialCapabilities: true,
      tierCaps: [],
      rendererCaps: [],
    })
    const caps = new Map<MaterialCapabilityKey, boolean>()
    const result = checkMaterialCapabilities('acrylic', caps, 'high', renderer as never)
    expect(result.ok).toBe(false)
  })

  it('skips required=false capabilities', () => {
    const renderer = makeMockRenderer({
      hasExtension: true,
      hasMaterialCapabilities: true,
      tierCaps: [],
      rendererCaps: [],
    })
    const caps = new Map<MaterialCapabilityKey, boolean>([['watercolor:paper-texture', false]])
    const result = checkMaterialCapabilities('watercolor', caps, 'high', renderer as never)
    expect(result.ok).toBe(true)
  })
})
