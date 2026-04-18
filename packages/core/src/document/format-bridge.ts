import type { DocumentPackageManifest } from '../types/document-package.js'
import { DRAWING_DOCUMENT_VERSION } from '../types/document-package.js'

/**
 * Plan section 13 — format compatibility bridges.
 *
 * The engine carries a single canonical schema version. As that version moves
 * forward we may need to read manifests written by older runtimes. Bridges
 * are pure manifest-rewrites: take an arbitrary `unknown` payload, normalize
 * it into a {@link DocumentPackageManifest} the rest of the import pipeline
 * understands, and report what bridging happened so callers can warn the
 * user.
 */

export type FormatBridgeResult = {
  readonly manifest: DocumentPackageManifest
  /** Bridge steps actually executed, in order. */
  readonly applied: readonly string[]
  /** Surfaces non-fatal hints (e.g. "viewport ignored"). */
  readonly warnings: readonly string[]
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)

const sortedCapabilities = (caps: unknown): readonly string[] => {
  if (!Array.isArray(caps)) return []
  const out: string[] = []
  for (const c of caps) if (typeof c === 'string') out.push(c)
  return Array.from(new Set(out)).sort()
}

/**
 * Accept manifests written before the layer-kind-specific fields existed
 * (`materialFamily`, `effectType`, etc.) and infer sensible defaults so
 * importRich can succeed without losing structure.
 */
export const bridgeManifestToCurrent = (input: unknown): FormatBridgeResult => {
  const applied: string[] = []
  const warnings: string[] = []
  if (!isObj(input)) {
    throw new Error('manifest must be an object')
  }
  let manifest = input as Record<string, unknown>
  if (typeof manifest.version !== 'string') {
    manifest = { ...manifest, version: DRAWING_DOCUMENT_VERSION }
    applied.push('inject_version')
    warnings.push('version field was missing; assumed current schema')
  }
  if (!Array.isArray(manifest.capabilities)) {
    manifest = { ...manifest, capabilities: [] }
    applied.push('inject_capabilities')
  } else {
    manifest = { ...manifest, capabilities: sortedCapabilities(manifest.capabilities) }
  }
  if (!Array.isArray(manifest.assets)) {
    manifest = { ...manifest, assets: [] }
    applied.push('inject_empty_assets')
  }
  if (!Array.isArray(manifest.payloads)) {
    manifest = { ...manifest, payloads: [] }
    applied.push('inject_empty_payloads')
  }
  if (!isObj(manifest.document)) {
    throw new Error('manifest.document missing or not an object')
  }
  let document = manifest.document as Record<string, unknown>
  if (!isObj(document.metadata)) {
    document = { ...document, metadata: {} }
    applied.push('inject_metadata')
  }
  if (!Array.isArray(document.root)) {
    document = { ...document, root: [] }
    applied.push('inject_root')
  } else {
    const bridgedRoot: unknown[] = []
    for (const node of document.root as unknown[]) {
      bridgedRoot.push(bridgeLayerNode(node, applied, warnings))
    }
    document = { ...document, root: bridgedRoot }
  }
  manifest = { ...manifest, document }
  return {
    manifest: manifest as DocumentPackageManifest,
    applied,
    warnings,
  }
}

const bridgeLayerNode = (node: unknown, applied: string[], warnings: string[]): unknown => {
  if (!isObj(node)) return node
  let n = node
  // Material layers without `materialFamily` default to watercolor; legacy
  // exports that just said `kind: material_raster` still load.
  if (n.kind === 'material_raster' && typeof n.materialFamily !== 'string') {
    n = { ...n, materialFamily: 'watercolor' }
    if (!applied.includes('default_materialFamily')) applied.push('default_materialFamily')
    warnings.push(`layer ${String(n.id)} missing materialFamily; defaulted to watercolor`)
  }
  if (n.kind === 'material_raster' && typeof n.materialStateRef !== 'string') {
    n = { ...n, materialStateRef: `layer:${String(n.id)}:state` }
    if (!applied.includes('inject_materialStateRef')) applied.push('inject_materialStateRef')
  }
  if (n.kind === 'live_fx' && typeof n.effectType !== 'string') {
    const policy = (n.policy ?? {}) as Record<string, unknown>
    const t = typeof policy.kind === 'string' ? policy.kind : 'noop'
    n = { ...n, effectType: t }
    if (!applied.includes('default_effectType')) applied.push('default_effectType')
  }
  if (n.kind === 'live_fx' && typeof n.effectStateRef !== 'string') {
    n = { ...n, effectStateRef: `layer:${String(n.id)}:fx-state` }
    if (!applied.includes('inject_effectStateRef')) applied.push('inject_effectStateRef')
  }
  if (n.kind === 'paint_raster' && typeof n.rasterRef !== 'string') {
    n = { ...n, rasterRef: `layer:${String(n.id)}:raster` }
    if (!applied.includes('inject_rasterRef')) applied.push('inject_rasterRef')
  }
  if (n.kind === 'group' && Array.isArray(n.children)) {
    const bridgedChildren: unknown[] = []
    for (const c of n.children as unknown[]) {
      bridgedChildren.push(bridgeLayerNode(c, applied, warnings))
    }
    n = { ...n, children: bridgedChildren }
  }
  return n
}
