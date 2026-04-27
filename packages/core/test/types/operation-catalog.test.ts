import { describe, it, expect } from 'vitest'
import { OPERATION_CATALOG, getOperationDescriptor } from '../../src/types/operation-catalog.js'
import { createDrawingEngine } from '../../src/engine/create.js'
import { MockRenderer } from '../helpers/mock-renderer.js'

describe('OPERATION_CATALOG', () => {
  it('declares every first-class engine operation', () => {
    const required = [
      'createDocument', 'closeDocument',
      'addLayer', 'removeLayer', 'reorderLayer',
      'setLayerVisible', 'setLayerLocked', 'setLayerOpacity', 'setActiveLayer',
      'registerBrush',
      'beginStroke', 'appendInput', 'flushStroke', 'finalizeStroke', 'cancelStroke',
      'undo', 'redo',
      'beginTransaction', 'commitTransaction', 'rollbackTransaction',
      'configureViewport', 'applyCameraIntent', 'setViewportSize',
      'exportFlat', 'registerModule',
      // Region-map primitive (PR 44).
      'registerRegionMap', 'releaseRegionMap', 'getRegionIdAtPoint',
      'fillRegion', 'fillRegionAtPoint',
    ]
    for (const op of required) {
      expect(OPERATION_CATALOG[op], `op '${op}' must have a descriptor`).toBeDefined()
      expect(OPERATION_CATALOG[op]?.name).toBe(op)
    }
  })

  it('strokes are finalize_only history behavior', () => {
    expect(OPERATION_CATALOG.beginStroke?.historyBehavior).toBe('finalize_only')
    expect(OPERATION_CATALOG.appendInput?.historyBehavior).toBe('finalize_only')
    expect(OPERATION_CATALOG.finalizeStroke?.historyBehavior).toBe('finalize_only')
    expect(OPERATION_CATALOG.cancelStroke?.historyBehavior).toBe('none')
  })

  it('document mutations record history immediately', () => {
    expect(OPERATION_CATALOG.addLayer?.historyBehavior).toBe('immediate')
    expect(OPERATION_CATALOG.removeLayer?.historyBehavior).toBe('immediate')
    expect(OPERATION_CATALOG.reorderLayer?.historyBehavior).toBe('immediate')
  })

  it('stateless ops never create history', () => {
    expect(OPERATION_CATALOG.exportFlat?.historyBehavior).toBe('none')
    expect(OPERATION_CATALOG.configureViewport?.historyBehavior).toBe('none')
  })

  it('transactional ops declare transactional:true', () => {
    expect(OPERATION_CATALOG.beginTransaction?.transactional).toBe(true)
    expect(OPERATION_CATALOG.commitTransaction?.transactional).toBe(true)
    expect(OPERATION_CATALOG.rollbackTransaction?.transactional).toBe(true)
  })

  it('document-mutating ops are blocked during strokes', () => {
    expect(OPERATION_CATALOG.addLayer?.blockedDuringStroke).toBe(true)
    expect(OPERATION_CATALOG.removeLayer?.blockedDuringStroke).toBe(true)
    expect(OPERATION_CATALOG.undo?.blockedDuringStroke).toBe(true)
  })

  it('all allowedStatuses subsets of OperationStatus union', () => {
    const valid = new Set(['success', 'blocked', 'degraded', 'failed'])
    for (const desc of Object.values(OPERATION_CATALOG)) {
      for (const s of desc.allowedStatuses) {
        expect(valid.has(s)).toBe(true)
      }
      expect(desc.allowedStatuses.includes('success'), `'${desc.name}' must allow success`).toBe(true)
    }
  })

  it('every descriptor assigns a valid owning subsystem', () => {
    const valid = new Set(['engine', 'document', 'history', 'stroke', 'viewport', 'brush', 'export', 'module'])
    for (const desc of Object.values(OPERATION_CATALOG)) {
      expect(valid.has(desc.owningSubsystem)).toBe(true)
    }
  })
})

describe('getOperationDescriptor helper', () => {
  it('returns descriptor for known ops', () => {
    const d = getOperationDescriptor('addLayer')
    expect(d?.name).toBe('addLayer')
  })

  it('returns undefined for unknown ops', () => {
    expect(getOperationDescriptor('notARealOp')).toBeUndefined()
  })
})

describe('Engine exposes getOperationDescriptor', () => {
  it('engine.getOperationDescriptor returns the catalog entry', () => {
    const engine = createDrawingEngine({ renderer: new MockRenderer() })
    expect(engine.getOperationDescriptor('addLayer')?.name).toBe('addLayer')
    expect(engine.getOperationDescriptor('notReal')).toBeNull()
  })
})
