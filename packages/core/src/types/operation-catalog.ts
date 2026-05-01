import type { OperationCategory, OperationHistoryBehavior, OperationMutability, OperationStatus } from './operation-result.js'

/**
 * Plan section 7 + Phase 0 "operation catalog" — declares, for every first-class
 * engine op, its mutability class, history behavior, and the statuses it may
 * legally return. Used by both the state machine (legal-op table) and
 * consumers that want to build UI around supported actions.
 */
export type OperationDescriptor = {
  readonly name: string
  readonly category: OperationCategory
  readonly mutability: OperationMutability
  readonly historyBehavior: OperationHistoryBehavior
  readonly transactional: boolean
  readonly allowedStatuses: readonly OperationStatus[]
  readonly owningSubsystem: 'engine' | 'document' | 'history' | 'stroke' | 'viewport' | 'brush' | 'export' | 'module'
  readonly requiresDocument: boolean
  readonly blockedDuringStroke: boolean
}

const DOC_MUT: Omit<OperationDescriptor, 'name'> = {
  category: 'document_mutation',
  mutability: 'document',
  historyBehavior: 'immediate',
  transactional: false,
  allowedStatuses: ['success', 'blocked', 'failed'],
  owningSubsystem: 'document',
  requiresDocument: true,
  blockedDuringStroke: true,
}

const STROKE_OP: Omit<OperationDescriptor, 'name'> = {
  category: 'stroke_op',
  mutability: 'stroke',
  historyBehavior: 'finalize_only',
  transactional: false,
  allowedStatuses: ['success', 'blocked', 'degraded', 'failed'],
  owningSubsystem: 'stroke',
  requiresDocument: true,
  blockedDuringStroke: false,
}

const STATELESS: Omit<OperationDescriptor, 'name'> = {
  category: 'stateless_output',
  mutability: 'none',
  historyBehavior: 'none',
  transactional: false,
  allowedStatuses: ['success', 'blocked', 'degraded', 'failed'],
  owningSubsystem: 'export',
  requiresDocument: true,
  blockedDuringStroke: false,
}

const VIEWPORT_OP: Omit<OperationDescriptor, 'name'> = {
  category: 'stateless_output',
  mutability: 'none',
  historyBehavior: 'none',
  transactional: false,
  allowedStatuses: ['success', 'blocked', 'failed'],
  owningSubsystem: 'viewport',
  requiresDocument: false,
  blockedDuringStroke: false,
}

export const OPERATION_CATALOG: Readonly<Record<string, OperationDescriptor>> = Object.freeze({
  createDocument: {
    name: 'createDocument',
    category: 'document_mutation',
    mutability: 'document',
    historyBehavior: 'none',
    transactional: false,
    allowedStatuses: ['success', 'blocked', 'failed'],
    owningSubsystem: 'engine',
    requiresDocument: false,
    blockedDuringStroke: true,
  },
  closeDocument: {
    name: 'closeDocument',
    category: 'document_mutation',
    mutability: 'document',
    historyBehavior: 'none',
    transactional: false,
    allowedStatuses: ['success', 'blocked', 'failed'],
    owningSubsystem: 'engine',
    requiresDocument: false,
    blockedDuringStroke: true,
  },
  addLayer: { name: 'addLayer', ...DOC_MUT },
  removeLayer: { name: 'removeLayer', ...DOC_MUT },
  reorderLayer: { name: 'reorderLayer', ...DOC_MUT },
  moveLayer: { name: 'moveLayer', ...DOC_MUT },
  setLayerVisible: { name: 'setLayerVisible', ...DOC_MUT },
  setLayerLocked: { name: 'setLayerLocked', ...DOC_MUT },
  setLayerOpacity: { name: 'setLayerOpacity', ...DOC_MUT },
  setLayerBlendMode: { name: 'setLayerBlendMode', ...DOC_MUT },
  setLayerName: { name: 'setLayerName', ...DOC_MUT },
  setLayerMaterialParams: { name: 'setLayerMaterialParams', ...DOC_MUT },
  setActiveLayer: {
    name: 'setActiveLayer',
    category: 'document_mutation',
    mutability: 'document',
    historyBehavior: 'none',
    transactional: false,
    allowedStatuses: ['success', 'blocked', 'failed'],
    owningSubsystem: 'document',
    requiresDocument: true,
    blockedDuringStroke: false,
  },
  registerBrush: {
    name: 'registerBrush',
    category: 'stateless_output',
    mutability: 'none',
    historyBehavior: 'none',
    transactional: false,
    allowedStatuses: ['success', 'failed'],
    owningSubsystem: 'brush',
    requiresDocument: false,
    blockedDuringStroke: false,
  },
  beginStroke: { name: 'beginStroke', ...STROKE_OP, allowedStatuses: ['success', 'blocked', 'degraded', 'failed'] },
  appendInput: { name: 'appendInput', ...STROKE_OP },
  flushStroke: { name: 'flushStroke', ...STROKE_OP },
  finalizeStroke: { name: 'finalizeStroke', ...STROKE_OP, historyBehavior: 'finalize_only' },
  cancelStroke: { name: 'cancelStroke', ...STROKE_OP, historyBehavior: 'none' },
  undo: {
    name: 'undo',
    category: 'document_mutation',
    mutability: 'document',
    historyBehavior: 'none',
    transactional: false,
    allowedStatuses: ['success', 'blocked', 'failed'],
    owningSubsystem: 'history',
    requiresDocument: true,
    blockedDuringStroke: true,
  },
  redo: {
    name: 'redo',
    category: 'document_mutation',
    mutability: 'document',
    historyBehavior: 'none',
    transactional: false,
    allowedStatuses: ['success', 'blocked', 'failed'],
    owningSubsystem: 'history',
    requiresDocument: true,
    blockedDuringStroke: true,
  },
  beginTransaction: {
    name: 'beginTransaction',
    category: 'transactional',
    mutability: 'transactional',
    historyBehavior: 'on_commit',
    transactional: true,
    allowedStatuses: ['success', 'blocked', 'failed'],
    owningSubsystem: 'history',
    requiresDocument: true,
    blockedDuringStroke: true,
  },
  commitTransaction: {
    name: 'commitTransaction',
    category: 'transactional',
    mutability: 'transactional',
    historyBehavior: 'on_commit',
    transactional: true,
    allowedStatuses: ['success', 'failed'],
    owningSubsystem: 'history',
    requiresDocument: true,
    blockedDuringStroke: false,
  },
  rollbackTransaction: {
    name: 'rollbackTransaction',
    category: 'transactional',
    mutability: 'transactional',
    historyBehavior: 'on_commit',
    transactional: true,
    allowedStatuses: ['success', 'failed'],
    owningSubsystem: 'history',
    requiresDocument: true,
    blockedDuringStroke: false,
  },
  configureViewport: { name: 'configureViewport', ...VIEWPORT_OP },
  applyCameraIntent: { name: 'applyCameraIntent', ...VIEWPORT_OP },
  setViewportSize: { name: 'setViewportSize', ...VIEWPORT_OP },
  exportFlat: { name: 'exportFlat', ...STATELESS },
  fillAtPoint: {
    name: 'fillAtPoint',
    category: 'document_mutation',
    mutability: 'document',
    historyBehavior: 'immediate',
    transactional: false,
    allowedStatuses: ['success', 'blocked', 'failed'],
    owningSubsystem: 'document',
    requiresDocument: true,
    blockedDuringStroke: true,
  },
  /**
   * Region-map registration. Engine-owned, document-bound, runtime-only
   * in v1. Mutates the registry but not the document, so history is
   * `none`. Asset-style lifecycle: blocked while a stroke is active.
   */
  registerRegionMap: {
    name: 'registerRegionMap',
    category: 'stateless_output',
    mutability: 'none',
    historyBehavior: 'none',
    transactional: false,
    allowedStatuses: ['success', 'blocked', 'failed'],
    owningSubsystem: 'engine',
    requiresDocument: true,
    blockedDuringStroke: true,
  },
  releaseRegionMap: {
    name: 'releaseRegionMap',
    category: 'stateless_output',
    mutability: 'none',
    historyBehavior: 'none',
    transactional: false,
    allowedStatuses: ['success', 'failed'],
    owningSubsystem: 'engine',
    requiresDocument: false,
    blockedDuringStroke: true,
  },
  /** Read-only point hit-test against a registered region map. */
  getRegionIdAtPoint: {
    name: 'getRegionIdAtPoint',
    category: 'stateless_output',
    mutability: 'none',
    historyBehavior: 'none',
    transactional: false,
    allowedStatuses: ['success', 'failed'],
    owningSubsystem: 'engine',
    requiresDocument: true,
    blockedDuringStroke: false,
  },
  /**
   * Deterministic region fill — rewrites every pixel matching a known
   * region id. Records exactly one undoable history entry. Same
   * mutability / blocking profile as `fillAtPoint`.
   */
  fillRegion: {
    name: 'fillRegion',
    category: 'document_mutation',
    mutability: 'document',
    historyBehavior: 'immediate',
    transactional: false,
    allowedStatuses: ['success', 'blocked', 'failed'],
    owningSubsystem: 'document',
    requiresDocument: true,
    blockedDuringStroke: true,
  },
  fillRegionAtPoint: {
    name: 'fillRegionAtPoint',
    category: 'document_mutation',
    mutability: 'document',
    historyBehavior: 'immediate',
    transactional: false,
    allowedStatuses: ['success', 'blocked', 'failed'],
    owningSubsystem: 'document',
    requiresDocument: true,
    blockedDuringStroke: true,
  },
  registerModule: {
    name: 'registerModule',
    category: 'stateless_output',
    mutability: 'none',
    historyBehavior: 'none',
    transactional: false,
    allowedStatuses: ['success', 'blocked', 'failed'],
    owningSubsystem: 'module',
    requiresDocument: false,
    blockedDuringStroke: true,
  },
})

export type OperationName = keyof typeof OPERATION_CATALOG

export const getOperationDescriptor = (name: string): OperationDescriptor | undefined =>
  OPERATION_CATALOG[name]
