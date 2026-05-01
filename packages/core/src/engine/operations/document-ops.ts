import type { DocumentDefinition, DocumentSnapshot } from '../../types/document.js'
import { documentId, layerId } from '../../types/ids.js'
import type { LayerId } from '../../types/ids.js'
import type { AddLayerOptions, CreateDocumentResult } from '../../types/engine.js'
import type { BlendMode, MaterialRasterLayer } from '../../types/layer.js'
import type { EngineResult } from '../../types/result.js'
import type { DrawingRenderer } from '../../types/renderer.js'
import { ok, err } from '../../util/result.js'
import { SnapshotStore } from '../../document/snapshot-store.js'
import { createLayer } from '../../document/layer-factory.js'
import { findLayer } from '../../document/layer-lookup.js'
import { buildStructuralDelta, structuralDeltaBytes } from '../../history/payloads/structural-delta.js'
import type { HistoryStore } from '../../history/store.js'
import type { StrokeSessionManager } from '../../stroke/session.js'
import { assertCanMutateDocument, assertDocumentOpen } from '../safety.js'
import type { EngineStateMachine } from '../state-machine.js'
import type { ModuleRegistry } from '../../registry/module-registry.js'
import type { AssetRegistry } from '../../registry/asset-registry.js'
import type { ModuleContext } from '../../types/module.js'
import {
  flattenDocumentForRuntime, planRichImport, type RichImportPlan,
} from '../../document/rich-package.js'
import type { DocumentPackageManifest } from '../../types/document-package.js'

export type DocumentOpsContext = {
  store: SnapshotStore | null
  setStore: (s: SnapshotStore | null) => void
  renderer: DrawingRenderer
  history: HistoryStore
  sessions: StrokeSessionManager
  emitChanged: () => void
  stateMachine: EngineStateMachine
  modules: ModuleRegistry
  assets?: AssetRegistry
  buildModuleContext: () => ModuleContext
}

export type ImportRichOptions = {
  /** Override the document name on import (defaults to manifest metadata.name). */
  readonly name?: string
  /**
   * Allow the engine to skip layer kinds it does not currently support
   * (silently coerced to view-only). Default: `false` — incompatible
   * documents fail unless this is opted-in.
   */
  readonly allowDegradedImport?: boolean
  /** Optional asset manifest entries to seed the registry. */
  readonly seedAssets?: boolean
}

export type ImportRichResult = {
  readonly snapshot: DocumentSnapshot
  readonly plan: RichImportPlan
}

export const importRichOp = (
  ctx: DocumentOpsContext,
  manifest: DocumentPackageManifest,
  options: ImportRichOptions,
): EngineResult<ImportRichResult> => {
  const allowed = ctx.stateMachine.assertOpAllowed('createDocument')
  if (!allowed.ok) return allowed
  if (ctx.store) return err('invalid_state', 'document already open; close current document before import')
  if (!manifest || typeof manifest !== 'object' || !manifest.document) {
    return err('invalid_argument', 'manifest must contain a document field')
  }
  const supported = [
    'layer:paint_raster',
    'layer:material_raster',
    'layer:live_fx',
    'layer:group',
    'feature:group_layers',
    ...ctx.modules.capabilities(),
  ]
  const plan = planRichImport(manifest, { supportedCapabilities: supported })
  if (plan.status === 'failed') {
    return err('io_failure', plan.reason ?? 'rich import failed')
  }
  if (plan.status === 'degraded' && !options.allowDegradedImport) {
    return err('unsupported_feature',
      `unsupported capabilities: ${plan.missingCapabilities.join(', ')}`)
  }
  const document = manifest.document
  const flat = flattenDocumentForRuntime(document)
  const def: DocumentDefinition = {
    id: documentId(document.id),
    name: options.name ?? document.metadata.name ?? 'Untitled',
    size: document.size,
    background: 'transparent',
    initialLayers: flat.layers,
  }
  const store = new SnapshotStore(def)
  // Reapply top-level order from the manifest exactly so persistence round-trips.
  const orderedSnapshot = store.getSnapshot()
  const reconstructed: DocumentSnapshot = {
    ...orderedSnapshot,
    layerOrder: flat.order.map(id => layerId(id)),
    activeLayerId: flat.order.length > 0 ? layerId(flat.order[0]!) : null,
  }
  ;(store as unknown as { snapshot: DocumentSnapshot }).snapshot = reconstructed
  ctx.setStore(store)
  ctx.renderer.attachDocument(reconstructed)
  for (const layer of reconstructed.layers) {
    if (layer.kind === 'paint_raster' || layer.kind === 'material_raster') {
      ctx.renderer.ensureLayerTexture(layer, reconstructed.size)
    }
  }
  ctx.stateMachine.transition('open_document')
  ctx.stateMachine.transition('document_ready')
  // Hand module-owned payloads back via deserialize hooks.
  const modulePayloads = (manifest.metadata?.modulePayloads ?? []) as Array<{
    id: string; ownerModuleId: string; kind: string; data: unknown
  }>
  const moduleCtx = ctx.buildModuleContext()
  for (const m of ctx.modules.list()) {
    if (m.onDocumentOpen) {
      try { m.onDocumentOpen(reconstructed, moduleCtx) } catch { /* isolated */ }
    }
    if (m.deserializeDocumentState) {
      const docPayload = modulePayloads.find(p => p.ownerModuleId === m.id && p.kind.endsWith(':document_state'))
      if (docPayload) {
        try { m.deserializeDocumentState(reconstructed, docPayload.data, moduleCtx) } catch { /* isolated */ }
      }
    }
    if (m.deserializeLayerState) {
      for (const layer of reconstructed.layers) {
        const lp = modulePayloads.find(p => p.ownerModuleId === m.id
          && p.id === `module:${m.id}:layer:${layer.id}`)
        if (lp) {
          try { m.deserializeLayerState(layer, lp.data, moduleCtx) } catch { /* isolated */ }
        }
      }
    }
  }
  for (const layer of reconstructed.layers) {
    ctx.modules.dispatch('onLayerCreate', layer, moduleCtx)
  }
  // Seed the asset registry so missing-asset detection has something to look up.
  if (ctx.assets && options.seedAssets !== false) {
    ctx.assets.loadManifest(manifest.assets)
  }
  ctx.emitChanged()
  return ok({ snapshot: reconstructed, plan })
}

export const createDocumentOp = (ctx: DocumentOpsContext, def: DocumentDefinition): EngineResult<CreateDocumentResult> => {
  const allowed = ctx.stateMachine.assertOpAllowed('createDocument')
  if (!allowed.ok) return allowed
  if (ctx.store) return err('invalid_state', 'document already open')
  const store = new SnapshotStore(def)
  ctx.setStore(store)
  const snapshot = store.getSnapshot()
  ctx.renderer.attachDocument(snapshot)
  for (const layer of snapshot.layers) {
    if (layer.kind === 'paint_raster' || layer.kind === 'material_raster') {
      ctx.renderer.ensureLayerTexture(layer, snapshot.size)
    }
  }
  // Plan section 2.B — booted → document_open, then document_open → ready
  // once renderer resources are allocated.
  ctx.stateMachine.transition('open_document')
  ctx.stateMachine.transition('document_ready')
  ctx.modules.dispatch('onDocumentOpen', snapshot, ctx.buildModuleContext())
  for (const layer of snapshot.layers) {
    ctx.modules.dispatch('onLayerCreate', layer, ctx.buildModuleContext())
  }
  ctx.emitChanged()
  return ok({ snapshot })
}

export const closeDocumentOp = (ctx: DocumentOpsContext): EngineResult<void> => {
  if (!ctx.store) return ok(undefined)
  const snapshot = ctx.store.getSnapshot()
  ctx.modules.dispatch('onDocumentClose', snapshot, ctx.buildModuleContext())
  ctx.sessions.clear()
  ctx.history.clear()
  ctx.renderer.detachDocument()
  ctx.setStore(null)
  ctx.stateMachine.transition('close_document')
  ctx.emitChanged()
  return ok(undefined)
}

export const addLayerOp = (ctx: DocumentOpsContext, options: AddLayerOptions): EngineResult<{ layerId: LayerId }> => {
  const snap = assertDocumentOpen(ctx.store?.getSnapshot() ?? null)
  if (!snap.ok) return snap
  const guard = assertCanMutateDocument(snap.value, ctx.sessions)
  if (!guard.ok) return guard
  const parentGroupId = options.parentGroupId ?? null
  if (parentGroupId !== null) {
    const parent = findLayer(snap.value, parentGroupId)
    if (!parent) return err('missing_target', `parent group ${parentGroupId} not found`)
    if (parent.kind !== 'group') return err('invalid_argument', `layer ${parentGroupId} is not a group`)
  }
  const layer = createLayer({
    kind: options.kind,
    name: options.name,
    ...(options.opacity !== undefined ? { opacity: options.opacity } : {}),
    ...(options.visible !== undefined ? { visible: options.visible } : {}),
    ...(options.blendMode !== undefined ? { blendMode: options.blendMode } : {}),
    ...(options.materialFamily !== undefined ? { materialFamily: options.materialFamily } : {}),
    ...(options.materialParams !== undefined ? { materialParams: options.materialParams } : {}),
    ...(options.effectType !== undefined ? { effectType: options.effectType } : {}),
    ...(options.effectParams !== undefined ? { effectParams: options.effectParams } : {}),
  })
  if (parentGroupId === null) {
    ctx.store!.addLayer(layer, options.index)
  } else {
    ctx.store!.addLayer(layer)
    // Move into the target group at the requested child index.
    const group = findLayer(ctx.store!.getSnapshot(), parentGroupId)
    const destIndex = options.index ?? (group && group.kind === 'group' ? group.children.length : 0)
    ctx.store!.moveLayer(layer.id, { parentGroupId, index: destIndex })
  }
  if (layer.kind === 'paint_raster' || layer.kind === 'material_raster') {
    ctx.renderer.ensureLayerTexture(layer, snap.value.size)
  }
  ctx.modules.dispatch('onLayerCreate', layer, ctx.buildModuleContext())
  const placement = ctx.store!.placementOf(layer.id)
  const insertedIndex = placement?.index ?? 0
  const payload = buildStructuralDelta({
    op: 'add_layer', layerId: layer.id, layerJSON: layer, index: insertedIndex, parentGroupId,
  })
  const undoPayload = buildStructuralDelta({
    op: 'remove_layer', layerId: layer.id, layerJSON: layer, index: insertedIndex, parentGroupId,
  })
  ctx.history.record({
    kind: 'add_layer',
    affectedLayerIds: [layer.id],
    undoPayload,
    redoPayload: payload,
    approxBytes: structuralDeltaBytes(payload) + structuralDeltaBytes(undoPayload),
  })
  ctx.emitChanged()
  return ok({ layerId: layer.id })
}

export const removeLayerOp = (ctx: DocumentOpsContext, id: LayerId): EngineResult<void> => {
  const snap = assertDocumentOpen(ctx.store?.getSnapshot() ?? null)
  if (!snap.ok) return snap
  const guard = assertCanMutateDocument(snap.value, ctx.sessions)
  if (!guard.ok) return guard
  const target = findLayer(snap.value, id)
  if (!target) return err('missing_target', `layer ${id} not found`)
  // v1 keeps group removal simple: callers must empty a group (move children
  // out) before removing it. Cascaded delete would need multi-layer history
  // payloads and isn't in scope for Phase 7 baseline.
  if (target.kind === 'group' && target.children.length > 0) {
    return err('blocked', `cannot remove non-empty group ${id}; move children out first`)
  }
  const removed = ctx.store!.removeLayer(id)
  if (!removed) return err('missing_target', `layer ${id} not found`)
  ctx.renderer.releaseLayerTexture(id)
  ctx.modules.dispatch('onLayerDestroy', removed.removed, ctx.buildModuleContext())
  const undoPayload = buildStructuralDelta({
    op: 'add_layer', layerId: id, layerJSON: removed.removed, index: removed.index, parentGroupId: removed.parentGroupId,
  })
  const redoPayload = buildStructuralDelta({
    op: 'remove_layer', layerId: id, layerJSON: removed.removed, index: removed.index, parentGroupId: removed.parentGroupId,
  })
  ctx.history.record({
    kind: 'remove_layer',
    affectedLayerIds: [id],
    undoPayload, redoPayload,
    approxBytes: structuralDeltaBytes(undoPayload) + structuralDeltaBytes(redoPayload),
  })
  ctx.emitChanged()
  return ok(undefined)
}

export const reorderLayerOp = (ctx: DocumentOpsContext, id: LayerId, toIndex: number): EngineResult<void> => {
  const snap = assertDocumentOpen(ctx.store?.getSnapshot() ?? null)
  if (!snap.ok) return snap
  const guard = assertCanMutateDocument(snap.value, ctx.sessions)
  if (!guard.ok) return guard
  const r = ctx.store!.reorderLayerInParent(id, toIndex)
  if (!r) return err('missing_target', `layer ${id} not found`)
  const undoPayload = buildStructuralDelta({ op: 'reorder_layer', layerId: id, fromIndex: r.toIndex, toIndex: r.fromIndex })
  const redoPayload = buildStructuralDelta({ op: 'reorder_layer', layerId: id, fromIndex: r.fromIndex, toIndex: r.toIndex })
  ctx.history.record({
    kind: 'reorder_layer',
    affectedLayerIds: [id],
    undoPayload, redoPayload,
    approxBytes: structuralDeltaBytes(undoPayload) + structuralDeltaBytes(redoPayload),
  })
  ctx.emitChanged()
  return ok(undefined)
}

export const moveLayerOp = (
  ctx: DocumentOpsContext,
  id: LayerId,
  parentGroupId: LayerId | null,
  index: number,
): EngineResult<void> => {
  const snap = assertDocumentOpen(ctx.store?.getSnapshot() ?? null)
  if (!snap.ok) return snap
  const guard = assertCanMutateDocument(snap.value, ctx.sessions)
  if (!guard.ok) return guard
  if (!findLayer(snap.value, id)) return err('missing_target', `layer ${id} not found`)
  if (parentGroupId !== null) {
    const parent = findLayer(snap.value, parentGroupId)
    if (!parent) return err('missing_target', `parent group ${parentGroupId} not found`)
    if (parent.kind !== 'group') return err('invalid_argument', `layer ${parentGroupId} is not a group`)
  }
  const r = ctx.store!.moveLayer(id, { parentGroupId, index })
  if (!r) return err('invalid_argument', 'cannot move layer into itself or its descendant')
  const undoPayload = buildStructuralDelta({ op: 'move_layer', layerId: id, from: r.to, to: r.from })
  const redoPayload = buildStructuralDelta({ op: 'move_layer', layerId: id, from: r.from, to: r.to })
  ctx.history.record({
    kind: 'move_layer',
    affectedLayerIds: [id],
    undoPayload, redoPayload,
    approxBytes: structuralDeltaBytes(undoPayload) + structuralDeltaBytes(redoPayload),
  })
  ctx.emitChanged()
  return ok(undefined)
}

const setBoolPropOp = (
  op: 'set_visible' | 'set_locked',
  key: 'visible' | 'locked',
) => (ctx: DocumentOpsContext, id: LayerId, value: boolean): EngineResult<void> => {
  const snap = assertDocumentOpen(ctx.store?.getSnapshot() ?? null)
  if (!snap.ok) return snap
  const guard = assertCanMutateDocument(snap.value, ctx.sessions)
  if (!guard.ok) return guard
  const r = ctx.store!.setLayerProp(id, key, value)
  if (!r) return err('missing_target', `layer ${id} not found`)
  const undo = buildStructuralDelta({ op, layerId: id, previous: value, next: r.previous as boolean })
  const redo = buildStructuralDelta({ op, layerId: id, previous: r.previous as boolean, next: value })
  ctx.history.record({
    kind: op, affectedLayerIds: [id],
    undoPayload: undo, redoPayload: redo,
    approxBytes: structuralDeltaBytes(undo) + structuralDeltaBytes(redo),
  })
  ctx.emitChanged()
  return ok(undefined)
}

export const setLayerVisibleOp = setBoolPropOp('set_visible', 'visible')
export const setLayerLockedOp = setBoolPropOp('set_locked', 'locked')

export const setLayerOpacityOp = (ctx: DocumentOpsContext, id: LayerId, value: number): EngineResult<void> => {
  const snap = assertDocumentOpen(ctx.store?.getSnapshot() ?? null)
  if (!snap.ok) return snap
  const guard = assertCanMutateDocument(snap.value, ctx.sessions)
  if (!guard.ok) return guard
  const r = ctx.store!.setLayerProp(id, 'opacity', value)
  if (!r) return err('missing_target', `layer ${id} not found`)
  const undo = buildStructuralDelta({ op: 'set_opacity', layerId: id, previous: value, next: r.previous as number })
  const redo = buildStructuralDelta({ op: 'set_opacity', layerId: id, previous: r.previous as number, next: value })
  ctx.history.record({
    kind: 'set_opacity', affectedLayerIds: [id],
    undoPayload: undo, redoPayload: redo,
    approxBytes: structuralDeltaBytes(undo) + structuralDeltaBytes(redo),
  })
  ctx.emitChanged()
  return ok(undefined)
}

export const setLayerBlendModeOp = (ctx: DocumentOpsContext, id: LayerId, value: BlendMode): EngineResult<void> => {
  const snap = assertDocumentOpen(ctx.store?.getSnapshot() ?? null)
  if (!snap.ok) return snap
  const guard = assertCanMutateDocument(snap.value, ctx.sessions)
  if (!guard.ok) return guard
  const r = ctx.store!.setLayerProp(id, 'blendMode', value)
  if (!r) return err('missing_target', `layer ${id} not found`)
  const undo = buildStructuralDelta({ op: 'set_blend', layerId: id, previous: value, next: r.previous as string })
  const redo = buildStructuralDelta({ op: 'set_blend', layerId: id, previous: r.previous as string, next: value })
  ctx.history.record({
    kind: 'set_blend', affectedLayerIds: [id],
    undoPayload: undo, redoPayload: redo,
    approxBytes: structuralDeltaBytes(undo) + structuralDeltaBytes(redo),
  })
  ctx.emitChanged()
  return ok(undefined)
}

export const setLayerNameOp = (ctx: DocumentOpsContext, id: LayerId, value: string): EngineResult<void> => {
  const snap = assertDocumentOpen(ctx.store?.getSnapshot() ?? null)
  if (!snap.ok) return snap
  const guard = assertCanMutateDocument(snap.value, ctx.sessions)
  if (!guard.ok) return guard
  if (typeof value !== 'string' || value.length === 0) {
    return err('invalid_argument', 'layer name must be a non-empty string')
  }
  const r = ctx.store!.setLayerProp(id, 'name', value)
  if (!r) return err('missing_target', `layer ${id} not found`)
  const undo = buildStructuralDelta({ op: 'set_name', layerId: id, previous: value, next: r.previous as string })
  const redo = buildStructuralDelta({ op: 'set_name', layerId: id, previous: r.previous as string, next: value })
  ctx.history.record({
    kind: 'set_name', affectedLayerIds: [id],
    undoPayload: undo, redoPayload: redo,
    approxBytes: structuralDeltaBytes(undo) + structuralDeltaBytes(redo),
  })
  ctx.emitChanged()
  return ok(undefined)
}

export const setLayerMaterialParamsOp = (
  ctx: DocumentOpsContext,
  id: LayerId,
  params: Readonly<Record<string, unknown>>,
): EngineResult<void> => {
  const snap = assertDocumentOpen(ctx.store?.getSnapshot() ?? null)
  if (!snap.ok) return snap
  const guard = assertCanMutateDocument(snap.value, ctx.sessions)
  if (!guard.ok) return guard
  const layer = findLayer(snap.value, id)
  if (!layer) return err('missing_target', `layer ${id} not found`)
  if (layer.kind !== 'material_raster') {
    return err('invalid_argument', `layer ${id} is not a material_raster layer`)
  }
  if (!params || typeof params !== 'object') {
    return err('invalid_argument', 'material params must be an object')
  }
  const r = ctx.store!.setLayerMaterialParams(id, params)
  if (!r) return err('missing_target', `material layer ${id} not found`)
  const undo = buildStructuralDelta({
    op: 'set_material_params',
    layerId: id,
    previous: r.next,
    next: r.previous ?? {},
  })
  const redo = buildStructuralDelta({
    op: 'set_material_params',
    layerId: id,
    previous: r.previous ?? {},
    next: r.next,
  })
  ctx.history.record({
    kind: 'set_material_params', affectedLayerIds: [id],
    undoPayload: undo, redoPayload: redo,
    approxBytes: structuralDeltaBytes(undo) + structuralDeltaBytes(redo),
  })
  const updated = findLayer(ctx.store!.getSnapshot(), id) as MaterialRasterLayer | null
  if (updated) ctx.modules.dispatch('onLayerCreate', updated, ctx.buildModuleContext())
  ctx.emitChanged()
  return ok(undefined)
}

export const setActiveLayerOp = (ctx: DocumentOpsContext, id: LayerId): EngineResult<void> => {
  const snap = assertDocumentOpen(ctx.store?.getSnapshot() ?? null)
  if (!snap.ok) return snap
  if (!ctx.store!.setActiveLayer(id)) return err('missing_target', `layer ${id} not found`)
  ctx.emitChanged()
  return ok(undefined)
}

export const getSnapshot = (ctx: DocumentOpsContext): DocumentSnapshot | null =>
  ctx.store?.getSnapshot() ?? null
