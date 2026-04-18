import type { DocumentSnapshot } from '../types/document.js'
import type { Layer } from '../types/layer.js'
import type {
  AssetManifestEntry, DocumentMetadata, DocumentPackageManifest, DrawingDocument,
  GroupLayerNode, LayerNode, LiveFxLayerNode, MaterialRasterLayerNode,
  PaintRasterLayerNode, PayloadManifestEntry,
} from '../types/document-package.js'
import {
  DRAWING_DOCUMENT_VERSION, STANDARD_CAPABILITIES,
} from '../types/document-package.js'
import type { ViewportState } from '../types/viewport.js'

const cloneRecord = (
  r?: Readonly<Record<string, unknown>>,
): Record<string, unknown> | undefined => (r ? { ...r } : undefined)

const layerRefId = (layerId: string, suffix: string): string => `layer:${layerId}:${suffix}`

/**
 * Convert an internal {@link Layer} (top-level + group children) into a tree
 * of plan-canonical {@link LayerNode}s. The walker is single-pass and reads
 * group children in their declared order so structural diffs round-trip.
 */
const buildLayerNode = (
  layer: Layer,
  bySoul: Map<string, Layer>,
): LayerNode => {
  const base = {
    id: layer.id,
    name: layer.name,
    visible: layer.visible,
    locked: layer.locked,
    opacity: layer.opacity,
    blendMode: layer.blendMode,
  }
  switch (layer.kind) {
    case 'paint_raster': {
      const node: PaintRasterLayerNode = {
        ...base,
        kind: 'paint_raster',
        rasterRef: layerRefId(layer.id, 'raster'),
      }
      return node
    }
    case 'material_raster': {
      const node: MaterialRasterLayerNode = {
        ...base,
        kind: 'material_raster',
        materialFamily: layer.materialFamily,
        visibleRasterRef: layerRefId(layer.id, 'visible'),
        materialStateRef: layerRefId(layer.id, 'state'),
        ...(layer.materialParams ? { materialParams: { ...layer.materialParams } } : {}),
      }
      return node
    }
    case 'live_fx': {
      const node: LiveFxLayerNode = {
        ...base,
        kind: 'live_fx',
        effectType: layer.effectType ?? layer.policy.kind,
        effectStateRef: layerRefId(layer.id, 'fx-state'),
        ...(layer.effectParams
          ? { effectParams: { ...layer.effectParams } }
          : (layer.policy.params ? { effectParams: { ...layer.policy.params } } : {})),
      }
      return node
    }
    case 'group': {
      const children: LayerNode[] = []
      for (const cid of layer.children) {
        const child = bySoul.get(cid)
        if (!child) continue
        children.push(buildLayerNode(child, bySoul))
      }
      const node: GroupLayerNode = {
        ...base,
        kind: 'group',
        children,
      }
      return node
    }
  }
}

const collectCapabilities = (layers: readonly Layer[]): readonly string[] => {
  const caps = new Set<string>([STANDARD_CAPABILITIES.LAYER_PAINT_RASTER])
  const walk = (ls: readonly Layer[]): void => {
    for (const l of ls) {
      if (l.kind === 'material_raster') caps.add(STANDARD_CAPABILITIES.LAYER_MATERIAL_RASTER)
      else if (l.kind === 'live_fx') caps.add(STANDARD_CAPABILITIES.LAYER_LIVE_FX)
      else if (l.kind === 'group') {
        caps.add(STANDARD_CAPABILITIES.LAYER_GROUP)
        caps.add(STANDARD_CAPABILITIES.FEATURE_GROUP_LAYERS)
      }
    }
  }
  walk(layers)
  return Array.from(caps).sort()
}

export type SerializeRichOptions = {
  /** Optional override of the engine's runtime metadata. */
  readonly metadata?: DocumentMetadata
  /** Persist the current viewport state alongside the document. */
  readonly viewportState?: ViewportState
  /** Module-supplied document/layer payload manifest entries (optional). */
  readonly payloads?: readonly PayloadManifestEntry[]
  /** Assets snapshot from the AssetRegistry. */
  readonly assets?: readonly AssetManifestEntry[]
  /** Append additional capability declarations beyond the inferred set. */
  readonly extraCapabilities?: readonly string[]
  /** Free-form package metadata (host name, build, etc.). */
  readonly packageMetadata?: Readonly<Record<string, unknown>>
}

/**
 * Plan section 5 — assemble a {@link DocumentPackageManifest} from a runtime
 * snapshot. The function is pure and serializable: callers persist the
 * returned object as JSON (or wrap it in a binary container of their choice).
 */
export const buildDocumentPackageManifest = (
  snapshot: DocumentSnapshot,
  options: SerializeRichOptions = {},
): DocumentPackageManifest => {
  const bySoul = new Map<string, Layer>()
  for (const l of snapshot.layers) bySoul.set(l.id, l)
  const root: LayerNode[] = []
  for (const id of snapshot.layerOrder) {
    const layer = bySoul.get(id)
    if (!layer) continue
    root.push(buildLayerNode(layer, bySoul))
  }
  const capsSet = new Set<string>([
    ...collectCapabilities(snapshot.layers),
    ...(options.extraCapabilities ?? []),
  ])
  const document: DrawingDocument = {
    id: snapshot.id,
    version: DRAWING_DOCUMENT_VERSION,
    capabilities: Array.from(capsSet).sort(),
    metadata: options.metadata ?? {},
    size: snapshot.size,
    root,
    ...(options.viewportState ? { viewportState: options.viewportState } : {}),
  }
  const manifest: DocumentPackageManifest = {
    version: DRAWING_DOCUMENT_VERSION,
    capabilities: document.capabilities,
    document,
    assets: options.assets ?? [],
    payloads: options.payloads ?? [],
    ...(options.packageMetadata ? { metadata: { ...options.packageMetadata } } : {}),
  }
  return manifest
}

export type RichImportContext = {
  /** Capabilities the runtime/engine actually supports. */
  readonly supportedCapabilities: readonly string[]
}

export type RichImportPlan = {
  readonly status: 'success' | 'degraded' | 'failed' | 'blocked'
  readonly document?: DrawingDocument
  readonly missingCapabilities: readonly string[]
  readonly warnings: readonly string[]
  readonly reason?: string
}

const isSemverIsh = (v: string): boolean => /^\d+\.\d+\.\d+/.test(v)

/**
 * Validate a manifest and produce a degradation plan. The engine's import
 * operation consumes this plan to decide between rejection, view-only import,
 * and full restore.
 */
export const planRichImport = (
  manifest: DocumentPackageManifest,
  ctx: RichImportContext,
): RichImportPlan => {
  if (!manifest.version || !isSemverIsh(manifest.version)) {
    return { status: 'failed', missingCapabilities: [], warnings: [], reason: 'manifest.version missing or malformed' }
  }
  const supported = new Set(ctx.supportedCapabilities)
  const missing: string[] = []
  for (const cap of manifest.capabilities) {
    if (!supported.has(cap)) missing.push(cap)
  }
  const warnings: string[] = []
  if (missing.length > 0) {
    warnings.push(`unsupported capabilities: ${missing.join(', ')}`)
    // Capability degradation policy: layer:material_raster and layer:live_fx
    // missing means the runtime can't restore those layers fully — but the
    // baseline paint_raster + group structure can still be opened in
    // view-only mode without their persistent state.
    return {
      status: 'degraded',
      document: manifest.document,
      missingCapabilities: missing,
      warnings,
    }
  }
  return {
    status: 'success',
    document: manifest.document,
    missingCapabilities: [],
    warnings,
  }
}

const cloneCommon = (n: LayerNode) => ({
  name: n.name,
  visible: n.visible,
  locked: n.locked,
  opacity: n.opacity,
  blendMode: n.blendMode,
  ...(n.metadata ? { metadata: cloneRecord(n.metadata) as Readonly<Record<string, unknown>> } : {}),
})

/**
 * Walk a {@link DrawingDocument} root tree and produce the runtime
 * {@link Layer} list + ordering needed by `SnapshotStore`. The returned tuple
 * contains every layer flat (so `layers` aligns with snapshot.layers) and the
 * top-level ordering. Group children are wired by id and appear in `layers`.
 */
export const flattenDocumentForRuntime = (
  document: DrawingDocument,
): { readonly layers: readonly Layer[]; readonly order: readonly string[] } => {
  const layers: Layer[] = []
  const order: string[] = []
  const visit = (n: LayerNode): void => {
    switch (n.kind) {
      case 'paint_raster':
        layers.push({
          kind: 'paint_raster',
          id: n.id as Layer['id'],
          ...cloneCommon(n),
        } as Layer)
        return
      case 'material_raster':
        layers.push({
          kind: 'material_raster',
          id: n.id as Layer['id'],
          materialFamily: n.materialFamily,
          ...(n.materialParams ? { materialParams: { ...n.materialParams } } : {}),
          ...cloneCommon(n),
        } as Layer)
        return
      case 'live_fx':
        layers.push({
          kind: 'live_fx',
          id: n.id as Layer['id'],
          policy: { kind: n.effectType, ...(n.effectParams ? { params: { ...n.effectParams } } : {}) },
          effectType: n.effectType,
          ...(n.effectParams ? { effectParams: { ...n.effectParams } } : {}),
          ...cloneCommon(n),
        } as Layer)
        return
      case 'group': {
        const childIds: string[] = []
        for (const c of n.children) {
          childIds.push(c.id)
          visit(c)
        }
        layers.push({
          kind: 'group',
          id: n.id as Layer['id'],
          children: childIds as Layer['id'][] as never,
          ...cloneCommon(n),
        } as Layer)
        return
      }
    }
  }
  for (const node of document.root) {
    order.push(node.id)
    visit(node)
  }
  return { layers, order }
}
