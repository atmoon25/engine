import type { MaterialFamily } from '../types/layer.js'
import type { ResolvedParamsFor } from '../types/material-params.js'
import { getSchema } from './schema-registry.js'
import { createFieldReader, normalizeBag, type ParamBag } from './param-reader.js'

export type MaterialParamResolver<F extends MaterialFamily> = {
  readonly family: F
  readonly resolve: (
    brushParams: ParamBag | undefined,
    layerParams: ParamBag | undefined,
  ) => ResolvedParamsFor<F>
}

const resolverCache = new Map<MaterialFamily, MaterialParamResolver<MaterialFamily>>()

export const getResolver = <F extends MaterialFamily>(
  family: F,
): MaterialParamResolver<F> => {
  let r = resolverCache.get(family) as MaterialParamResolver<F> | undefined
  if (!r) {
    r = createResolver(family)
    resolverCache.set(family, r)
  }
  return r
}

const createResolver = <F extends MaterialFamily>(
  family: F,
): MaterialParamResolver<F> => {
  const schema = getSchema(family)
  const readers = schema.fields.map(createFieldReader)

  const resolve = (
    brushRaw: ParamBag | undefined,
    layerRaw: ParamBag | undefined,
  ): ResolvedParamsFor<F> => {
    const brushBag = normalizeBag(brushRaw)
    const layerBag = normalizeBag(layerRaw)

    const out: Record<string, unknown> = {}
    for (const reader of readers) {
      out[reader.schema.key] = reader.read(brushBag, layerBag)
    }

    // Inject the discriminator
    out.family = family

    return out as ResolvedParamsFor<F>
  }

  return { family, resolve }
}
