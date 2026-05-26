import type { MaterialParamSchema } from '../param-schema.js'

export const SMUDGE_SCHEMA: MaterialParamSchema = {
  family: 'smudge',
  fields: [
    {
      key: 'pigmentLoad',
      type: 'number',
      default: 0,
      layerExclusive: false,
      description: 'Smudge coverage-only pigment load',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
  ],
}
