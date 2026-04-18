import type { DocumentSnapshot } from '../types/document.js'
import type { LayerId } from '../types/ids.js'
import type { Layer } from '../types/layer.js'

export const findLayer = (snapshot: DocumentSnapshot, id: LayerId): Layer | null =>
  snapshot.layers.find(l => l.id === id) ?? null

export const findLayerIndex = (snapshot: DocumentSnapshot, id: LayerId): number =>
  snapshot.layerOrder.indexOf(id)

export const isAncestor = (snapshot: DocumentSnapshot, ancestorId: LayerId, descendantId: LayerId): boolean => {
  const ancestor = findLayer(snapshot, ancestorId)
  if (!ancestor || ancestor.kind !== 'group') return false
  if (ancestor.children.includes(descendantId)) return true
  for (const childId of ancestor.children) {
    if (isAncestor(snapshot, childId, descendantId)) return true
  }
  return false
}
