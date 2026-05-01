import type { HistoryPayload, StructuralDelta } from '../../types/history.js'
import type { Layer } from '../../types/layer.js'
import type { EngineResult } from '../../types/result.js'
import type { SnapshotStore } from '../../document/snapshot-store.js'
import { ok, err } from '../../util/result.js'

export const buildStructuralDelta = (delta: StructuralDelta): HistoryPayload => ({
  kind: 'structural_delta',
  data: delta,
})

export const applyStructuralDelta = (
  store: SnapshotStore,
  payload: HistoryPayload,
): EngineResult<void> => {
  if (payload.kind !== 'structural_delta') {
    return err('invalid_argument', 'payload kind mismatch')
  }
  const data = payload.data
  switch (data.op) {
    case 'add_layer': {
      const layer = data.layerJSON as Layer
      store.insertLayerAt(layer, data.index, data.parentGroupId ?? null)
      return ok(undefined)
    }
    case 'remove_layer': {
      const removed = store.removeLayer(data.layerId)
      if (!removed) return err('missing_target', `layer ${data.layerId} not found`)
      return ok(undefined)
    }
    case 'reorder_layer': {
      const r = store.reorderLayerInParent(data.layerId, data.toIndex)
      if (!r) return err('missing_target', `layer ${data.layerId} not found`)
      return ok(undefined)
    }
    case 'move_layer': {
      const r = store.moveLayer(data.layerId, data.to)
      if (!r) return err('missing_target', `cannot move layer ${data.layerId} to target placement`)
      return ok(undefined)
    }
    case 'set_visible': {
      store.setLayerProp(data.layerId, 'visible', data.next)
      return ok(undefined)
    }
    case 'set_locked': {
      store.setLayerProp(data.layerId, 'locked', data.next)
      return ok(undefined)
    }
    case 'set_opacity': {
      store.setLayerProp(data.layerId, 'opacity', data.next)
      return ok(undefined)
    }
    case 'set_blend': {
      store.setLayerProp(data.layerId, 'blendMode', data.next as import('../../types/layer.js').BlendMode)
      return ok(undefined)
    }
    case 'set_name': {
      store.setLayerProp(data.layerId, 'name', data.next)
      return ok(undefined)
    }
    case 'set_material_params': {
      if (!data.next || typeof data.next !== 'object') {
        return err('invalid_argument', 'material params must be an object')
      }
      const r = store.setLayerMaterialParams(
        data.layerId,
        data.next as Readonly<Record<string, unknown>>,
      )
      if (!r) return err('missing_target', `material layer ${data.layerId} not found`)
      return ok(undefined)
    }
  }
}

export const structuralDeltaBytes = (payload: HistoryPayload): number => {
  if (payload.kind !== 'structural_delta') return 0
  return JSON.stringify(payload.data).length
}
