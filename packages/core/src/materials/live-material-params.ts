import type { MaterialFamily } from '../types/layer.js'

export type LiveMaterialFamily = 'acrylic' | 'oil'

export type LiveMaterialLayerParams = {
  readonly flow: number
  readonly load: number
  readonly body: number
  readonly wetness: number
  readonly workability: number
  readonly tackiness: number
  readonly dryness: number
  readonly pickup: number
  readonly smear: number
  readonly blend: number
  readonly setSpeed: number
  readonly surfaceTooth: number
  readonly blender: boolean
  readonly surfaceState: string
}

const clamp01 = (value: number): number => (
  value < 0 ? 0 : value > 1 ? 1 : value
)

const numberParam = (
  params: Readonly<Record<string, unknown>> | undefined,
  key: string,
  fallback: number,
): number => {
  const raw = params?.[key]
  return typeof raw === 'number' && Number.isFinite(raw) ? clamp01(raw) : fallback
}

const stringParam = (
  params: Readonly<Record<string, unknown>> | undefined,
  key: string,
  fallback: string,
): string => {
  const raw = params?.[key]
  return typeof raw === 'string' && raw.length > 0 ? raw : fallback
}

const boolParam = (
  params: Readonly<Record<string, unknown>> | undefined,
  key: string,
  fallback: boolean,
): boolean => {
  const raw = params?.[key]
  return typeof raw === 'boolean' ? raw : fallback
}

export const isLiveMaterialFamily = (family: MaterialFamily): family is LiveMaterialFamily =>
  family === 'acrylic' || family === 'oil'

export const resolveLiveMaterialParams = (
  family: LiveMaterialFamily,
  brushParams?: Readonly<Record<string, unknown>>,
  layerParams?: Readonly<Record<string, unknown>>,
): LiveMaterialLayerParams => {
  const defaults: LiveMaterialLayerParams = family === 'oil'
    ? {
        flow: 0.58,
        load: 0.72,
        body: 0.68,
        wetness: 0.88,
        workability: 0.92,
        tackiness: 0.08,
        dryness: 0.02,
        pickup: 0.48,
        smear: 0.52,
        blend: 0.62,
        setSpeed: 0.04,
        surfaceTooth: 0.36,
        blender: false,
        surfaceState: 'wet',
      }
    : {
        flow: 0.56,
        load: 0.62,
        body: 0.55,
        wetness: 0.68,
        workability: 0.58,
        tackiness: 0.12,
        dryness: 0.05,
        pickup: 0.18,
        smear: 0.18,
        blend: 0.28,
        setSpeed: 0.58,
        surfaceTooth: 0.5,
        blender: false,
        surfaceState: 'wet',
      }

  const merged: Record<string, unknown> = {
    ...(layerParams ?? {}),
    ...(brushParams ?? {}),
  }

  return {
    flow: numberParam(merged, 'flow', defaults.flow),
    load: numberParam(merged, 'load', defaults.load),
    body: numberParam(merged, 'body', defaults.body),
    wetness: numberParam(merged, 'wetness', defaults.wetness),
    workability: numberParam(merged, 'workability', defaults.workability),
    tackiness: numberParam(merged, 'tackiness', defaults.tackiness),
    dryness: numberParam(merged, 'dryness', defaults.dryness),
    pickup: numberParam(merged, 'pickup', defaults.pickup),
    smear: numberParam(merged, 'smear', defaults.smear),
    blend: numberParam(merged, 'blend', defaults.blend),
    setSpeed: numberParam(merged, 'setSpeed', defaults.setSpeed),
    surfaceTooth: numberParam(merged, 'surfaceTooth', defaults.surfaceTooth),
    blender: boolParam(merged, 'blender', defaults.blender),
    surfaceState: stringParam(merged, 'surfaceState', defaults.surfaceState),
  }
}
