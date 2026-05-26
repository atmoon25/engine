import type { MaterialFamily } from '../types/layer.js'

export type FieldType = 'number' | 'string' | 'boolean' | 'enum'

export type NumberFieldConstraints = {
  readonly min: number
  readonly max: number
  readonly clamp: boolean
  readonly rejectNan: boolean
}

export type StringFieldConstraints = {
  readonly minLength: number
  readonly maxLength: number
}

export type EnumFieldConstraints = {
  readonly validValues: readonly string[]
}

export type NumberFieldDescriptor = {
  readonly key: string
  readonly type: 'number'
  readonly default: number
  readonly layerExclusive: boolean
  readonly description: string
  readonly constraints: NumberFieldConstraints
}

export type StringFieldDescriptor = {
  readonly key: string
  readonly type: 'string'
  readonly default: string
  readonly layerExclusive: boolean
  readonly description: string
  readonly constraints: StringFieldConstraints
}

export type BooleanFieldDescriptor = {
  readonly key: string
  readonly type: 'boolean'
  readonly default: boolean
  readonly layerExclusive: boolean
  readonly description: string
}

export type EnumFieldDescriptor = {
  readonly key: string
  readonly type: 'enum'
  readonly default: string
  readonly layerExclusive: boolean
  readonly description: string
  readonly constraints: EnumFieldConstraints
}

export type FieldDescriptor =
  | NumberFieldDescriptor
  | StringFieldDescriptor
  | BooleanFieldDescriptor
  | EnumFieldDescriptor

export type MaterialParamSchema = {
  readonly family: MaterialFamily
  readonly fields: readonly FieldDescriptor[]
}
