import type { MaterialFamily } from '../types/layer.js'
import type { MaterialParamSchema } from './param-schema.js'
import { WATERCOLOR_SCHEMA, ACRYLIC_SCHEMA, OIL_SCHEMA, SMUDGE_SCHEMA } from './schemas/index.js'

const SCHEMAS = new Map<MaterialFamily, MaterialParamSchema>()

// Register standard schemas at module init time
SCHEMAS.set(WATERCOLOR_SCHEMA.family, WATERCOLOR_SCHEMA)
SCHEMAS.set(ACRYLIC_SCHEMA.family, ACRYLIC_SCHEMA)
SCHEMAS.set(OIL_SCHEMA.family, OIL_SCHEMA)
SCHEMAS.set(SMUDGE_SCHEMA.family, SMUDGE_SCHEMA)

export const getSchema = (family: MaterialFamily): MaterialParamSchema => {
  const schema = SCHEMAS.get(family)
  if (!schema) {
    throw new Error(`No param schema registered for material family '${family}'`)
  }
  return schema
}

export const registerSchema = (schema: MaterialParamSchema): void => {
  if (SCHEMAS.has(schema.family)) {
    throw new Error(`Schema for family '${schema.family}' already registered`)
  }
  SCHEMAS.set(schema.family, schema)
}

export const registeredMaterialFamilies = (): readonly MaterialFamily[] =>
  Array.from(SCHEMAS.keys())
