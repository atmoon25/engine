import { describe, it, expect } from 'vitest'
import { buildDocumentPresentation } from '@drawtopia/engine-web'
import type { DocumentPresentation } from '@drawtopia/engine-web'

describe('@drawtopia/engine-web exports', () => {
  it('should export buildDocumentPresentation as a function', () => {
    expect(buildDocumentPresentation).toBeDefined()
    expect(typeof buildDocumentPresentation).toBe('function')
  })

  it('should call buildDocumentPresentation with a ViewportState and return DocumentPresentation shape', () => {
    const state = {
      translation: { x: 100, y: 50 },
      scale: 2,
      rotation: 0,
      mirrorX: false,
      viewportSize: { width: 800, height: 600 },
      documentSize: { width: 1024, height: 768 },
      devicePixelRatio: 1,
    }
    const result = buildDocumentPresentation(state)
    // Check the shape matches DocumentPresentation
    expect(result).toHaveProperty('transform')
    expect(result).toHaveProperty('matrix')
    expect(result).toHaveProperty('inverse')
    expect(result).toHaveProperty('corners')
    expect(result).toHaveProperty('aabb')
    expect(result).toHaveProperty('documentSize')
    expect(result).toHaveProperty('viewportSize')
    expect(result).toHaveProperty('scale')
    expect(result).toHaveProperty('rotation')
    expect(result).toHaveProperty('mirrorX')
    expect(result.scale).toBe(2)
    expect(result.rotation).toBe(0)
    expect(result.mirrorX).toBe(false)
  })
})
