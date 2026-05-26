import type { FieldDescriptor } from './param-schema.js'

export type ParamBag = Readonly<Record<string, unknown>>

const isRecord = (v: unknown): v is ParamBag =>
  typeof v === 'object' && v !== null

export const normalizeBag = (v: unknown): ParamBag =>
  isRecord(v) ? v : {}

const warnedMessages = new Set<string>()

const isDev = (): boolean => {
  try {
    return typeof process !== 'undefined' && process.env?.NODE_ENV !== 'production'
  } catch {
    return false
  }
}

const warnOnce = (message: string): void => {
  if (!isDev()) return
  if (warnedMessages.has(message)) return
  warnedMessages.add(message)
  console.warn(message)
}

export const readNumber = (
  bag: ParamBag,
  key: string,
  constraints: { readonly min: number; readonly max: number; readonly clamp: boolean; readonly rejectNan: boolean },
): number | undefined => {
  const v = bag[key]
  if (typeof v !== 'number') return undefined
  if (constraints.rejectNan && !Number.isFinite(v)) return undefined
  if (constraints.clamp) {
    return v < constraints.min ? constraints.min
         : v > constraints.max ? constraints.max
         : v
  }
  return v
}

export const readString = (
  bag: ParamBag,
  key: string,
  constraints: { readonly minLength: number; readonly maxLength: number },
): string | undefined => {
  const v = bag[key]
  if (typeof v !== 'string' || v.length < constraints.minLength || v.length > constraints.maxLength) return undefined
  return v
}

export const readBoolean = (bag: ParamBag, key: string): boolean | undefined => {
  const v = bag[key]
  return typeof v === 'boolean' ? v : undefined
}

export const readEnum = (
  bag: ParamBag,
  key: string,
  validValues: readonly string[],
): string | undefined => {
  const v = bag[key]
  if (typeof v !== 'string') return undefined
  if (validValues.includes(v)) return v
  warnOnce(`Invalid enum value "${v}" for key "${key}". Expected one of: ${validValues.join(', ')}`)
  return undefined
}

export type FieldReader = {
  readonly schema: FieldDescriptor
  read: (brushBag: ParamBag, layerBag: ParamBag) => unknown
}

export const createFieldReader = (desc: FieldDescriptor): FieldReader => {
  switch (desc.type) {
    case 'number': {
      return {
        schema: desc,
        read(brushBag, layerBag) {
          const v = desc.layerExclusive
            ? readNumber(layerBag, desc.key, desc.constraints)
            : readNumber(brushBag, desc.key, desc.constraints)
              ?? readNumber(layerBag, desc.key, desc.constraints)
          return v !== undefined ? v : desc.default
        },
      }
    }
    case 'string': {
      return {
        schema: desc,
        read(brushBag, layerBag) {
          const v = desc.layerExclusive
            ? readString(layerBag, desc.key, desc.constraints)
            : readString(brushBag, desc.key, desc.constraints)
              ?? readString(layerBag, desc.key, desc.constraints)
          return v !== undefined ? v : desc.default
        },
      }
    }
    case 'boolean': {
      return {
        schema: desc,
        read(brushBag, layerBag) {
          const v = desc.layerExclusive
            ? readBoolean(layerBag, desc.key)
            : readBoolean(brushBag, desc.key) ?? readBoolean(layerBag, desc.key)
          return v !== undefined ? v : desc.default
        },
      }
    }
    case 'enum': {
      return {
        schema: desc,
        read(brushBag, layerBag) {
          const v = desc.layerExclusive
            ? readEnum(layerBag, desc.key, desc.constraints.validValues)
            : readEnum(brushBag, desc.key, desc.constraints.validValues)
              ?? readEnum(layerBag, desc.key, desc.constraints.validValues)
          return v !== undefined ? v : desc.default
        },
      }
    }
  }
}
