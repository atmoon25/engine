import type { FlatExportOptions, FlatExportResult } from '../../types/export.js'
import type { EngineResult } from '../../types/result.js'
import { ok, err } from '../../util/result.js'
import type { DrawingRenderer } from '../../types/renderer.js'
import type { SnapshotStore } from '../../document/snapshot-store.js'
import type { ViewportController } from '../../viewport/controller.js'
import type { ModuleRegistry } from '../../registry/module-registry.js'
import type { AssetRegistry } from '../../registry/asset-registry.js'
import type { ModuleContext } from '../../types/module.js'
import {
  buildDocumentPackageManifest, planRichImport, type SerializeRichOptions,
  type RichImportContext, type RichImportPlan,
} from '../../document/rich-package.js'
import type { DocumentPackageManifest } from '../../types/document-package.js'

export type ExportOpsContext = {
  renderer: DrawingRenderer
  store: SnapshotStore | null
  viewport: ViewportController
  modules: ModuleRegistry
  assets: AssetRegistry
  buildModuleContext: () => ModuleContext
}

export const exportFlatOp = async (
  ctx: ExportOpsContext,
  options: FlatExportOptions,
): Promise<EngineResult<FlatExportResult>> => {
  if (!ctx.store) return err('invalid_state', 'no document open')
  if (options.region.kind === 'viewport') {
    // Plan section 9.A — viewport region maps to a crop in document space at
    // current viewport framing. We resolve the document-space rect here so the
    // renderer keeps a single code path (crop-based capture).
    const docRect = ctx.viewport.documentBoundsForExport()
    const cropOptions: FlatExportOptions = {
      ...options,
      region: {
        kind: 'crop',
        x: docRect.x,
        y: docRect.y,
        width: Math.max(1, docRect.width),
        height: Math.max(1, docRect.height),
      },
    }
    try {
      const result = await ctx.renderer.exportFlat(cropOptions)
      return ok(result)
    } catch (cause) {
      return err('renderer_failure', 'export failed', { cause })
    }
  }
  try {
    const result = await ctx.renderer.exportFlat(options)
    return ok(result)
  } catch (cause) {
    return err('renderer_failure', 'export failed', { cause })
  }
}

export const exportRichOp = (
  ctx: ExportOpsContext,
  options: SerializeRichOptions = {},
): EngineResult<DocumentPackageManifest> => {
  if (!ctx.store) return err('invalid_state', 'no document open')
  const snapshot = ctx.store.getSnapshot()
  // Module-owned document/layer state is collected via official module hooks
  // and published through the manifest so reopening can hand each blob back
  // to the right module.
  const modulePayloads: Array<{ id: string; kind: string; ownerModuleId: string; data: unknown }> = []
  const moduleCtx = ctx.buildModuleContext()
  for (const m of ctx.modules.list()) {
    if (m.serializeDocumentState) {
      try {
        const data = m.serializeDocumentState(snapshot, moduleCtx)
        if (data !== undefined) {
          modulePayloads.push({
            id: `module:${m.id}:document`,
            kind: `${m.kind}:document_state`,
            ownerModuleId: m.id,
            data,
          })
        }
      } catch {
        // Module isolation: ignore; do not abort export.
      }
    }
    if (m.serializeLayerState) {
      for (const layer of snapshot.layers) {
        try {
          const data = m.serializeLayerState(layer, moduleCtx)
          if (data !== undefined) {
            modulePayloads.push({
              id: `module:${m.id}:layer:${layer.id}`,
              kind: `${m.kind}:layer_state`,
              ownerModuleId: m.id,
              data,
            })
          }
        } catch {
          // Module isolation: continue.
        }
      }
    }
  }
  const payloadEntries = modulePayloads.map(p => ({
    id: p.id, kind: p.kind, ownerModuleId: p.ownerModuleId,
    sizeBytes: estimatePayloadBytes(p.data),
  }))
  const assets = ctx.assets.toManifest()
  const viewport = options.viewportState ?? ctx.viewport.getState()
  const manifest = buildDocumentPackageManifest(snapshot, {
    ...options,
    viewportState: viewport,
    payloads: payloadEntries,
    assets,
  })
  // The plan-canonical manifest carries metadata-only payload entries; the
  // raw module bytes ride alongside in the `metadata.modulePayloads` field
  // so a single JSON write fully captures rich state.
  const enriched: DocumentPackageManifest = {
    ...manifest,
    metadata: {
      ...(manifest.metadata ?? {}),
      modulePayloads: modulePayloads.map(p => ({
        id: p.id, ownerModuleId: p.ownerModuleId, kind: p.kind, data: p.data,
      })),
    },
  }
  return ok(enriched)
}

const estimatePayloadBytes = (data: unknown): number => {
  if (data === null || data === undefined) return 0
  try {
    const json = JSON.stringify(data)
    return json ? json.length : 0
  } catch {
    return 0
  }
}

export type ImportRichResult = {
  readonly plan: RichImportPlan
  readonly manifest: DocumentPackageManifest
}

export const planImportRichOp = (
  manifest: DocumentPackageManifest,
  ctx: RichImportContext,
): EngineResult<RichImportPlan> => {
  if (!manifest || typeof manifest !== 'object') {
    return err('invalid_argument', 'manifest must be an object')
  }
  const plan = planRichImport(manifest, ctx)
  if (plan.status === 'failed') return err('io_failure', plan.reason ?? 'rich import failed')
  return ok(plan)
}
