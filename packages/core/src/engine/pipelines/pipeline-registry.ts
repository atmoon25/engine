import type { Layer } from '../../types/layer.js'
import type { LockedStrokeConfig } from '../../types/stroke.js'
import { decideMaterialStrokeRoute } from '../operations/live-material-router.js'
import type { MaterialPipeline, MaterialStrokeRouteKind } from './pipeline-types.js'

export class PipelineRegistry {
  private readonly pipelines = new Map<MaterialStrokeRouteKind, MaterialPipeline>()

  register(kind: MaterialStrokeRouteKind, pipeline: MaterialPipeline): void {
    this.pipelines.set(kind, pipeline)
  }

  get(kind: MaterialStrokeRouteKind): MaterialPipeline | undefined {
    return this.pipelines.get(kind)
  }

  has(kind: MaterialStrokeRouteKind): boolean {
    return this.pipelines.has(kind)
  }

  select(config: LockedStrokeConfig, layer: Layer): MaterialStrokeRouteKind {
    const route = decideMaterialStrokeRoute({
      brush: config.brush,
      layer,
      toolMode: config.resolvedToolMode,
      performanceTier: config.performanceTier,
      lockedConfig: config,
    })
    if (route.kind === 'unsupported-material') {
      return 'unsupported-material' as MaterialStrokeRouteKind
    }
    return route.kind
  }
}
