import type { DocumentDefinition, DocumentSnapshot } from '../types/document.js'
import type { LayerId } from '../types/ids.js'
import type { BlendMode, Layer } from '../types/layer.js'
import type { LayerPlacement } from '../types/history.js'

const cloneLayer = (layer: Layer): Layer => {
  switch (layer.kind) {
    case 'group':
      return { ...layer, children: [...layer.children] }
    case 'live_fx':
      return {
        ...layer,
        policy: { ...layer.policy, ...(layer.policy.params ? { params: { ...layer.policy.params } } : {}) },
        ...(layer.effectParams ? { effectParams: { ...layer.effectParams } } : {}),
      }
    case 'material_raster':
      return { ...layer, ...(layer.materialParams ? { materialParams: { ...layer.materialParams } } : {}) }
    default:
      return { ...layer }
  }
}

export class SnapshotStore {
  private snapshot: DocumentSnapshot

  constructor(definition: DocumentDefinition) {
    const initial = definition.initialLayers ?? []
    this.snapshot = {
      id: definition.id,
      name: definition.name,
      size: definition.size,
      background: definition.background,
      layers: initial.map(cloneLayer),
      layerOrder: initial.map(l => l.id),
      activeLayerId: initial.length > 0 ? (initial[0]?.id ?? null) : null,
    }
  }

  getSnapshot(): DocumentSnapshot {
    return this.snapshot
  }

  /**
   * Replace the entire snapshot with a deeply cloned new value. Used by the
   * snapshot-store internally to publish immutable transitions.
   */
  private replace(next: DocumentSnapshot): void {
    this.snapshot = next
  }

  addLayer(layer: Layer, index?: number): void {
    const layers = [...this.snapshot.layers, cloneLayer(layer)]
    const order = [...this.snapshot.layerOrder]
    const insertAt = index === undefined ? order.length : Math.max(0, Math.min(index, order.length))
    order.splice(insertAt, 0, layer.id)
    this.replace({
      ...this.snapshot,
      layers,
      layerOrder: order,
      activeLayerId: this.snapshot.activeLayerId ?? layer.id,
    })
  }

  /**
   * Find the immediate parent group of `id`, or `null` if the layer sits at the
   * top of the document. Returns `undefined` if the layer itself is missing.
   */
  findParentGroupId(id: LayerId): LayerId | null | undefined {
    if (!this.snapshot.layers.some(l => l.id === id)) return undefined
    for (const layer of this.snapshot.layers) {
      if (layer.kind !== 'group') continue
      if (layer.children.includes(id)) return layer.id
    }
    return null
  }

  placementOf(id: LayerId): LayerPlacement | null {
    const parent = this.findParentGroupId(id)
    if (parent === undefined) return null
    if (parent === null) return { parentGroupId: null, index: this.snapshot.layerOrder.indexOf(id) }
    const group = this.snapshot.layers.find(l => l.id === parent)
    if (!group || group.kind !== 'group') return null
    return { parentGroupId: parent, index: group.children.indexOf(id) }
  }

  removeLayer(id: LayerId): { readonly removed: Layer; readonly index: number; readonly parentGroupId: LayerId | null } | null {
    const parent = this.findParentGroupId(id)
    if (parent === undefined) return null
    const removed = this.snapshot.layers.find(l => l.id === id)
    if (!removed) return null
    let idx = -1
    let layers = this.snapshot.layers
    let order = this.snapshot.layerOrder
    if (parent === null) {
      idx = this.snapshot.layerOrder.indexOf(id)
      order = this.snapshot.layerOrder.filter(lid => lid !== id)
    } else {
      const group = this.snapshot.layers.find(l => l.id === parent)
      if (group && group.kind === 'group') idx = group.children.indexOf(id)
      layers = this.snapshot.layers.map(l => {
        if (l.kind !== 'group' || l.id !== parent) return l
        return { ...l, children: l.children.filter(cid => cid !== id) }
      })
    }
    // Drop the removed layer itself and strip it from any group children list
    // so cross-references don't dangle.
    layers = layers
      .filter(l => l.id !== id)
      .map(l => (l.kind === 'group' && l.children.includes(id)
        ? { ...l, children: l.children.filter(cid => cid !== id) }
        : l))
    const nextActive = this.snapshot.activeLayerId === id
      ? (order[0] ?? null)
      : this.snapshot.activeLayerId
    this.replace({
      ...this.snapshot,
      layers,
      layerOrder: order,
      activeLayerId: nextActive,
    })
    return { removed: cloneLayer(removed), index: idx, parentGroupId: parent }
  }

  reorderLayer(id: LayerId, toIndex: number): { fromIndex: number; toIndex: number } | null {
    const from = this.snapshot.layerOrder.indexOf(id)
    if (from < 0) return null
    const order = [...this.snapshot.layerOrder]
    order.splice(from, 1)
    const dest = Math.max(0, Math.min(toIndex, order.length))
    order.splice(dest, 0, id)
    this.replace({ ...this.snapshot, layerOrder: order })
    return { fromIndex: from, toIndex: dest }
  }

  setLayerProp<K extends 'visible' | 'locked' | 'opacity' | 'blendMode' | 'name'>(
    id: LayerId,
    key: K,
    value: K extends 'visible' | 'locked' ? boolean
         : K extends 'opacity' ? number
         : K extends 'blendMode' ? BlendMode
         : K extends 'name' ? string
         : never,
  ): { previous: unknown; next: unknown } | null {
    const layer = this.snapshot.layers.find(l => l.id === id)
    if (!layer) return null
    const previous = (layer as unknown as Record<string, unknown>)[key]
    const updated = { ...layer, [key]: value } as Layer
    const layers = this.snapshot.layers.map(l => (l.id === id ? updated : l))
    this.replace({ ...this.snapshot, layers })
    return { previous, next: value }
  }

  setLayerMaterialParams(
    id: LayerId,
    params: Readonly<Record<string, unknown>>,
  ): { previous: unknown; next: unknown } | null {
    const layer = this.snapshot.layers.find(l => l.id === id)
    if (!layer || layer.kind !== 'material_raster') return null
    const previous = layer.materialParams ? { ...layer.materialParams } : undefined
    const next = { ...params }
    const updated = { ...layer, materialParams: next } as Layer
    const layers = this.snapshot.layers.map(l => (l.id === id ? updated : l))
    this.replace({ ...this.snapshot, layers })
    return { previous, next }
  }

  setActiveLayer(id: LayerId | null): boolean {
    if (id !== null && !this.snapshot.layerOrder.includes(id)) return false
    this.replace({ ...this.snapshot, activeLayerId: id })
    return true
  }

  /**
   * Restore a previously removed layer at a specific index in a given parent
   * (or top-level when `parentGroupId` is null). Used by undo of add/remove
   * structural deltas.
   */
  insertLayerAt(layer: Layer, index: number, parentGroupId: LayerId | null = null): void {
    let order = this.snapshot.layerOrder
    let layers: Layer[] = [...this.snapshot.layers, cloneLayer(layer)]
    if (parentGroupId === null) {
      const mutableOrder: LayerId[] = [...this.snapshot.layerOrder]
      const insertAt = Math.max(0, Math.min(index, mutableOrder.length))
      mutableOrder.splice(insertAt, 0, layer.id)
      order = mutableOrder
    } else {
      layers = layers.map(l => {
        if (l.kind !== 'group' || l.id !== parentGroupId) return l
        const nextChildren = [...l.children]
        const insertAt = Math.max(0, Math.min(index, nextChildren.length))
        nextChildren.splice(insertAt, 0, layer.id)
        return { ...l, children: nextChildren }
      })
    }
    this.replace({ ...this.snapshot, layers, layerOrder: order })
  }

  /**
   * Move a layer from its current placement to another placement. The
   * destination parent must be a group (or null for top-level). Returns the
   * original placement so history can round-trip the move.
   */
  moveLayer(id: LayerId, to: LayerPlacement): { readonly from: LayerPlacement; readonly to: LayerPlacement } | null {
    const from = this.placementOf(id)
    if (!from) return null
    if (to.parentGroupId !== null) {
      const group = this.snapshot.layers.find(l => l.id === to.parentGroupId)
      if (!group || group.kind !== 'group') return null
      // Prevent descending into own subtree: destination must not be `id`
      // itself or anywhere inside `id`'s subtree.
      if (to.parentGroupId === id) return null
      if (this.isInSubtreeOf(id, to.parentGroupId)) return null
    }
    // Detach from current parent.
    let layers: Layer[] = this.snapshot.layers.map(l => {
      if (l.kind !== 'group') return l
      if (!l.children.includes(id)) return l
      return { ...l, children: l.children.filter(cid => cid !== id) }
    })
    let order = from.parentGroupId === null
      ? this.snapshot.layerOrder.filter(lid => lid !== id)
      : this.snapshot.layerOrder
    // Attach at destination.
    if (to.parentGroupId === null) {
      const next = [...order]
      const insertAt = Math.max(0, Math.min(to.index, next.length))
      next.splice(insertAt, 0, id)
      order = next
    } else {
      layers = layers.map(l => {
        if (l.kind !== 'group' || l.id !== to.parentGroupId) return l
        const nextChildren = [...l.children]
        const insertAt = Math.max(0, Math.min(to.index, nextChildren.length))
        nextChildren.splice(insertAt, 0, id)
        return { ...l, children: nextChildren }
      })
    }
    this.replace({ ...this.snapshot, layers, layerOrder: order })
    const finalTo = this.placementOf(id) ?? to
    return { from, to: finalTo }
  }

  /**
   * Flat reorder within the current parent (top-level or inside a group).
   * Returns old/new indices so history can round-trip. Extends the original
   * top-level-only reorder to cover in-group reordering as well.
   */
  reorderLayerInParent(id: LayerId, toIndex: number): { fromIndex: number; toIndex: number } | null {
    const parent = this.findParentGroupId(id)
    if (parent === undefined) return null
    if (parent === null) return this.reorderLayer(id, toIndex)
    const group = this.snapshot.layers.find(l => l.id === parent)
    if (!group || group.kind !== 'group') return null
    const from = group.children.indexOf(id)
    if (from < 0) return null
    const nextChildren = [...group.children]
    nextChildren.splice(from, 1)
    const dest = Math.max(0, Math.min(toIndex, nextChildren.length))
    nextChildren.splice(dest, 0, id)
    const layers = this.snapshot.layers.map(l =>
      (l.kind === 'group' && l.id === parent) ? { ...l, children: nextChildren } : l)
    this.replace({ ...this.snapshot, layers })
    return { fromIndex: from, toIndex: dest }
  }

  private isInSubtreeOf(descendantOrSelf: LayerId, ancestor: LayerId): boolean {
    if (descendantOrSelf === ancestor) return true
    const node = this.snapshot.layers.find(l => l.id === descendantOrSelf)
    if (!node || node.kind !== 'group') return false
    for (const childId of node.children) {
      if (childId === ancestor) return true
      if (this.isInSubtreeOf(childId, ancestor)) return true
    }
    return false
  }
}
