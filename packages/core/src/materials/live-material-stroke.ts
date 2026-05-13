import type { LayerId, StrokeId } from '../types/ids.js'
import type { Size } from '../types/primitives.js'
import type { DrawingRenderer, StampCommand } from '../types/renderer.js'
import type { StrokeSession } from '../types/stroke.js'
import type {
  ColoredStrokeTileRO, StrokeCoverageCache, StrokeStampMetadata,
} from '../engine/operations/stroke-coverage.js'
import { createStrokeCoverageCacheFromConfig } from '../engine/operations/stroke-coverage.js'
import {
  MATERIAL_TILE_SIZE,
  MaterialLayerState,
  cloneMaterialTile,
  createMaterialTile,
  materialStatePayloadBytes,
  materialTileLocalIndex,
  materialTileSnapshot,
  materialTileSnapshotsEqual,
  type MaterialPixel,
  type MaterialRasterTilePayload,
  type MaterialTileSnapshot,
  type MutableMaterialTile,
} from './material-tile-state.js'
import {
  isLiveMaterialFamily,
  resolveLiveMaterialParams,
  type LiveMaterialFamily,
  type LiveMaterialLayerParams,
} from './live-material-params.js'
import type { HistoryPayload } from '../types/history.js'

export type LiveMaterialStrokeRuntime = {
  readonly strokeId: StrokeId
  readonly layerId: LayerId
  readonly family: LiveMaterialFamily
  readonly params: LiveMaterialLayerParams
  readonly cache: StrokeCoverageCache
  readonly documentSize: Size
}

export type LiveMaterialCommitResult = {
  readonly undoPayload: HistoryPayload
  readonly redoPayload: HistoryPayload
  readonly approxBytes: number
  readonly noOp: boolean
}

const clamp01 = (value: number): number => (
  value < 0 ? 0 : value > 1 ? 1 : value
)

const clamp = (value: number, min: number, max: number): number => (
  value < min ? min : value > max ? max : value
)

const clampByte = (value: number): number => Math.max(0, Math.min(255, Math.round(value)))

const EMPTY_PIXEL: MaterialPixel = {
  colorR: 0,
  colorG: 0,
  colorB: 0,
  mass: 0,
  coverage: 0,
  height: 0,
  wetness: 0,
  workability: 0,
  tackiness: 0,
  dryness: 0,
  pickup: 0,
  smear: 0,
  surface: 0,
}

const tileKey = (tileX: number, tileY: number): string => `${tileX}:${tileY}`

const surfaceToothAt = (x: number, y: number): number => {
  const weave = Math.sin(x * 0.42) * 0.32 + Math.cos(y * 0.38) * 0.28
  const thread = (x % 11 === 0 ? 0.55 : 0) + (y % 9 === 0 ? 0.45 : 0)
  const fleck = Math.sin((x * 17.13 + y * 31.91) * 0.13) * 0.2
  return clamp01(0.5 + (weave + thread + fleck) * 0.35)
}

const nearestStamp = (
  stamps: readonly StrokeStampMetadata[],
  x: number,
  y: number,
): StrokeStampMetadata | null => {
  if (stamps.length === 0) return null
  let best = stamps[0]!
  let bestDist = Number.POSITIVE_INFINITY
  for (const stamp of stamps) {
    const dx = x - stamp.position.x
    const dy = y - stamp.position.y
    const dist = dx * dx + dy * dy
    if (dist < bestDist) {
      bestDist = dist
      best = stamp
    }
  }
  return best
}

const strokeProgressAt = (
  stamp: StrokeStampMetadata | null,
  stamps: readonly StrokeStampMetadata[],
): number => {
  if (!stamp || stamps.length === 0) return 0
  const last = stamps[stamps.length - 1]!
  const total = Math.max(last.cumulativeStrokeDistance, 1)
  return clamp01(stamp.cumulativeStrokeDistance / total)
}

const straightColorFromPremul = (
  pixels: Uint8Array,
  idx4: number,
): { readonly r: number; readonly g: number; readonly b: number; readonly a: number } => {
  const a = (pixels[idx4 + 3] ?? 0) / 255
  if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 }
  return {
    r: clamp01(((pixels[idx4] ?? 0) / 255) / a),
    g: clamp01(((pixels[idx4 + 1] ?? 0) / 255) / a),
    b: clamp01(((pixels[idx4 + 2] ?? 0) / 255) / a),
    a,
  }
}

const readPixelFromTile = (
  tile: MutableMaterialTile | null,
  docX: number,
  docY: number,
): MaterialPixel => {
  if (!tile) return EMPTY_PIXEL
  const tileX = Math.floor(docX / tile.tileSize)
  const tileY = Math.floor(docY / tile.tileSize)
  if (tileX !== tile.tileX || tileY !== tile.tileY) return EMPTY_PIXEL
  const idx = materialTileLocalIndex(tileX, tileY, docX, docY, tile.tileSize)
  return {
    colorR: tile.colorR[idx] ?? 0,
    colorG: tile.colorG[idx] ?? 0,
    colorB: tile.colorB[idx] ?? 0,
    mass: tile.mass[idx] ?? 0,
    coverage: tile.coverage[idx] ?? 0,
    height: tile.height[idx] ?? 0,
    wetness: tile.wetness[idx] ?? 0,
    workability: tile.workability[idx] ?? 0,
    tackiness: tile.tackiness[idx] ?? 0,
    dryness: tile.dryness[idx] ?? 0,
    pickup: tile.pickup[idx] ?? 0,
    smear: tile.smear[idx] ?? 0,
    surface: tile.surface[idx] ?? 0,
  }
}

const readBasePixel = (
  layerState: MaterialLayerState,
  baseTile: MutableMaterialTile | null,
  docX: number,
  docY: number,
  documentSize: Size,
): MaterialPixel => {
  if (docX < 0 || docY < 0 || docX >= documentSize.width || docY >= documentSize.height) {
    return EMPTY_PIXEL
  }
  const tileX = Math.floor(docX / MATERIAL_TILE_SIZE)
  const tileY = Math.floor(docY / MATERIAL_TILE_SIZE)
  if (baseTile && baseTile.tileX === tileX && baseTile.tileY === tileY) {
    return readPixelFromTile(baseTile, docX, docY)
  }
  return layerState.readPixel(docX, docY)
}

const loadFactorFor = (
  params: LiveMaterialLayerParams,
  progress: number,
  family: LiveMaterialFamily,
): number => {
  const depletionRate = family === 'oil' ? 0.96 : 1.16
  return clamp01((params.load - progress * (1 - params.load) * depletionRate) / Math.max(params.load, 0.08))
}

const sourcePointFor = (
  docX: number,
  docY: number,
  stamp: StrokeStampMetadata | null,
  params: LiveMaterialLayerParams,
  family: LiveMaterialFamily,
): { readonly x: number; readonly y: number } => {
  if (!stamp) return { x: docX, y: docY }
  const distance = (family === 'oil' ? 30 : 9) * (0.25 + params.smear * 0.75)
  return {
    x: Math.round(docX - stamp.tangent.dx * distance),
    y: Math.round(docY - stamp.tangent.dy * distance),
  }
}

const writePixel = (
  working: MutableMaterialTile,
  idx: number,
  pixel: {
    readonly colorR: number
    readonly colorG: number
    readonly colorB: number
    readonly mass: number
    readonly coverage: number
    readonly height: number
    readonly wetness: number
    readonly workability: number
    readonly tackiness: number
    readonly dryness: number
    readonly pickup: number
    readonly smear: number
    readonly surface: number
  },
): void => {
  working.colorR[idx] = clamp01(pixel.colorR)
  working.colorG[idx] = clamp01(pixel.colorG)
  working.colorB[idx] = clamp01(pixel.colorB)
  working.mass[idx] = Math.max(0, pixel.mass)
  working.coverage[idx] = clamp01(pixel.coverage)
  working.height[idx] = Math.max(0, pixel.height)
  working.wetness[idx] = clamp01(pixel.wetness)
  working.workability[idx] = clamp01(pixel.workability)
  working.tackiness[idx] = clamp01(pixel.tackiness)
  working.dryness[idx] = clamp01(pixel.dryness)
  working.pickup[idx] = clamp01(pixel.pickup)
  working.smear[idx] = clamp01(pixel.smear)
  working.surface[idx] = clamp01(pixel.surface)
}

const applyStrokePixel = (
  runtime: LiveMaterialStrokeRuntime,
  layerState: MaterialLayerState,
  baseTile: MutableMaterialTile | null,
  working: MutableMaterialTile,
  localIdx: number,
  docX: number,
  docY: number,
  incoming: { readonly r: number; readonly g: number; readonly b: number; readonly a: number },
): void => {
  const stamp = nearestStamp(runtime.cache.getStampMetadata(), docX + 0.5, docY + 0.5)
  const progress = strokeProgressAt(stamp, runtime.cache.getStampMetadata())
  const params = runtime.params
  const family = runtime.family
  const old = readPixelFromTile(working, docX, docY)
  const sourcePoint = sourcePointFor(docX, docY, stamp, params, family)
  const workingSource = readPixelFromTile(working, sourcePoint.x, sourcePoint.y)
  const source = family === 'oil' && (workingSource.mass > 0 || workingSource.coverage > 0)
    ? workingSource
    : readBasePixel(layerState, baseTile, sourcePoint.x, sourcePoint.y, runtime.documentSize)
  const loadFactor = loadFactorFor(params, progress, family)
  const tooth = surfaceToothAt(docX, docY) * params.surfaceTooth
  const oilyFill = family === 'oil' ? 0.18 : 0
  const toothBreak = family === 'oil'
    ? 1 - tooth * (1 - params.flow) * 0.22
    : 1 - tooth * (1 - params.flow) * (0.25 + (1 - loadFactor) * 0.55)
  let contact = clamp01(Math.pow(incoming.a, family === 'oil' ? 0.82 : 1.08) * toothBreak + oilyFill * incoming.a)
  if (family === 'acrylic' && old.dryness > 0.78 && params.load < 0.28) {
    const ridgeCatch = clamp01(old.height * 3.2)
    contact *= 0.22 + ridgeCatch * 0.88
  }
  const flowResponse = Math.sqrt(params.flow)
  const depositContact = clamp01(contact * flowResponse * (0.18 + loadFactor * 0.82))
  const depositMass = params.blender ? 0 : depositContact * (family === 'oil' ? 0.92 : 0.78)

  const sourceWorkability = family === 'oil'
    ? Math.max(source.workability, source.wetness, 0.62)
    : Math.max(0, source.wetness * (1 - source.dryness) + source.tackiness * 0.18)
  const sourcePresence = clamp01(source.mass * 3 + source.coverage * 0.5)
  const pickupStrength = clamp01(contact * params.pickup * sourceWorkability * sourcePresence * (family === 'oil' ? 1 : 0.56))
  const pickupMassScale = params.blender
    ? (family === 'oil' ? 0.68 : 0.48)
    : (family === 'oil' ? 0.36 : 0.24)
  const pickedMass = source.mass * pickupStrength * pickupMassScale

  if (pickedMass > 0 && sourcePoint.x === docX && sourcePoint.y === docY) {
    const reducedMass = Math.max(0, old.mass - pickedMass * 0.22)
    working.mass[localIdx] = reducedMass
    working.height[localIdx] = Math.max(0, (working.height[localIdx] ?? 0) - pickedMass * 0.16)
  }

  const oldMass = old.mass
  const oldWeight = oldMass
  const incomingWeight = depositMass
  const pickupWeight = pickedMass
  const nextMass = oldMass + incomingWeight + pickupWeight
  let nextR = incoming.r
  let nextG = incoming.g
  let nextB = incoming.b
  if (nextMass > 1e-6) {
    nextR = (
      old.colorR * oldWeight +
      incoming.r * incomingWeight +
      (source.mass > 0 ? source.colorR : incoming.r) * pickupWeight
    ) / nextMass
    nextG = (
      old.colorG * oldWeight +
      incoming.g * incomingWeight +
      (source.mass > 0 ? source.colorG : incoming.g) * pickupWeight
    ) / nextMass
    nextB = (
      old.colorB * oldWeight +
      incoming.b * incomingWeight +
      (source.mass > 0 ? source.colorB : incoming.b) * pickupWeight
    ) / nextMass
  }

  const heightDeposit = depositMass * params.body * (family === 'oil' ? 0.82 : 1.02)
  const movedHeight = source.height * pickupStrength * (family === 'oil' ? 0.34 : 0.16)
  const nextWetness = family === 'oil'
    ? Math.max(old.wetness, params.wetness * (depositContact > 0 ? 1 : 0.72), source.wetness * pickupStrength)
    : Math.max(old.wetness * 0.72, params.wetness * depositContact, source.wetness * pickupStrength * 0.35)
  const nextDryness = family === 'oil'
    ? Math.min(old.dryness, 0.08)
    : old.dryness * (1 - depositContact * 0.72)
  const nextTackiness = family === 'oil'
    ? Math.max(old.tackiness * 0.35, params.tackiness * 0.4)
    : Math.max(old.tackiness * 0.92, params.tackiness * depositContact)
  const nextWorkability = family === 'oil'
    ? Math.max(old.workability, params.workability, source.workability * pickupStrength)
    : Math.max(0, Math.max(params.workability * depositContact, old.workability * (1 - nextDryness)) - nextTackiness * 0.18)

  writePixel(working, localIdx, {
    colorR: nextR,
    colorG: nextG,
    colorB: nextB,
    mass: nextMass,
    coverage: clamp01(old.coverage + depositContact * (family === 'oil' ? 0.86 : 0.94) + pickedMass * 0.18),
    height: old.height + heightDeposit + movedHeight,
    wetness: nextWetness,
    workability: nextWorkability,
    tackiness: nextTackiness,
    dryness: nextDryness,
    pickup: Math.max(old.pickup * 0.6, pickupStrength),
    smear: Math.max(old.smear * 0.6, pickupStrength * params.smear),
    surface: clamp01(nextWetness * 0.35 + nextTackiness * 0.6 + nextDryness * 0.9),
  })
}

const applyColoredStrokeTile = (
  runtime: LiveMaterialStrokeRuntime,
  layerState: MaterialLayerState,
  colored: ColoredStrokeTileRO,
  baseTile: MutableMaterialTile | null,
): MutableMaterialTile => {
  const working = baseTile
    ? cloneMaterialTile(baseTile)
    : createMaterialTile(colored.tileX, colored.tileY, colored.tileSize)
  for (let row = 0; row < colored.tileSize; row++) {
    const docY = colored.tileY * colored.tileSize + (colored.tileSize - 1 - row)
    if (docY < 0 || docY >= runtime.documentSize.height) continue
    for (let localX = 0; localX < colored.tileSize; localX++) {
      const docX = colored.tileX * colored.tileSize + localX
      if (docX < 0 || docX >= runtime.documentSize.width) continue
      const sourceIdx4 = (row * colored.tileSize + localX) * 4
      const incoming = straightColorFromPremul(colored.pixels, sourceIdx4)
      if (incoming.a <= 0) continue
      const localIdx = row * colored.tileSize + localX
      applyStrokePixel(runtime, layerState, baseTile, working, localIdx, docX, docY, incoming)
    }
  }
  return working
}

const heightAt = (
  tile: MutableMaterialTile,
  layerState: MaterialLayerState,
  docX: number,
  docY: number,
  documentSize: Size,
): number => {
  if (docX < 0 || docY < 0 || docX >= documentSize.width || docY >= documentSize.height) return 0
  const sameTile = Math.floor(docX / tile.tileSize) === tile.tileX && Math.floor(docY / tile.tileSize) === tile.tileY
  return sameTile ? readPixelFromTile(tile, docX, docY).height : layerState.readPixel(docX, docY).height
}

export const renderMaterialTileVisible = (
  tile: MutableMaterialTile,
  layerState: MaterialLayerState,
  documentSize: Size,
  family: LiveMaterialFamily,
): Uint8Array => {
  const out = new Uint8Array(tile.tileSize * tile.tileSize * 4)
  const lightX = -0.32
  const lightY = -0.58
  const lightZ = 0.75
  const lightLen = Math.hypot(lightX, lightY, lightZ)
  const lx = lightX / lightLen
  const ly = lightY / lightLen
  const lz = lightZ / lightLen
  for (let row = 0; row < tile.tileSize; row++) {
    const docY = tile.tileY * tile.tileSize + (tile.tileSize - 1 - row)
    for (let localX = 0; localX < tile.tileSize; localX++) {
      const docX = tile.tileX * tile.tileSize + localX
      if (docX < 0 || docY < 0 || docX >= documentSize.width || docY >= documentSize.height) continue
      const idx = row * tile.tileSize + localX
      const mass = tile.mass[idx] ?? 0
      const coverage = tile.coverage[idx] ?? 0
      if (mass <= 0 || coverage <= 0) continue
      const hL = heightAt(tile, layerState, docX - 1, docY, documentSize)
      const hR = heightAt(tile, layerState, docX + 1, docY, documentSize)
      const hU = heightAt(tile, layerState, docX, docY - 1, documentSize)
      const hD = heightAt(tile, layerState, docX, docY + 1, documentSize)
      const strength = family === 'oil' ? 1.85 : 2.35
      const nxRaw = -(hR - hL) * strength
      const nyRaw = -(hD - hU) * strength
      const nzRaw = 1
      const nLen = Math.hypot(nxRaw, nyRaw, nzRaw)
      const nx = nxRaw / nLen
      const ny = nyRaw / nLen
      const nz = nzRaw / nLen
      const diffuse = nx * lx + ny * ly + nz * lz
      const flat = lz
      const height = tile.height[idx] ?? 0
      const relief = (diffuse - flat) * (family === 'oil' ? 0.78 : 1.08)
      const wet = tile.wetness[idx] ?? 0
      const gloss = family === 'oil'
        ? wet * 0.3 + (tile.workability[idx] ?? 0) * 0.18
        : wet * 0.04 + clamp01(height * 1.8) * 0.04
      const oilSpec = family === 'oil'
        ? wet * (tile.workability[idx] ?? 0) * clamp01(height * 2.6) * 0.32
        : 0
      const factor = clamp(1 + relief, family === 'oil' ? 0.66 : 0.6, family === 'oil' ? 1.32 : 1.42)
      const alpha = clamp01(coverage)
      const out4 = idx * 4
      out[out4] = clampByte((tile.colorR[idx] ?? 0) * (factor + gloss) * alpha * 255 + 255 * oilSpec * alpha)
      out[out4 + 1] = clampByte((tile.colorG[idx] ?? 0) * (factor + gloss * 0.78) * alpha * 255 + 245 * oilSpec * alpha)
      out[out4 + 2] = clampByte((tile.colorB[idx] ?? 0) * (factor + gloss * 0.48) * alpha * 255 + 220 * oilSpec * alpha)
      out[out4 + 3] = clampByte(alpha * 255)
    }
  }
  return out
}

const tilePixelsEqual = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

export const createLiveMaterialStrokeRuntime = (
  session: StrokeSession,
  layerState: MaterialLayerState,
  documentSize: Size,
): LiveMaterialStrokeRuntime | null => {
  if (!isLiveMaterialFamily(layerState.family)) return null
  return {
    strokeId: session.id,
    layerId: session.config.targetLayerId,
    family: layerState.family,
    params: resolveLiveMaterialParams(
      layerState.family,
      session.config.brush.material?.params as Readonly<Record<string, unknown>> | undefined,
      layerState.params,
    ),
    cache: createStrokeCoverageCacheFromConfig(session.config, documentSize),
    documentSize,
  }
}

export const appendLiveMaterialStamps = (
  runtime: LiveMaterialStrokeRuntime,
  layerState: MaterialLayerState,
  stamps: readonly StampCommand[],
): readonly { readonly tileX: number; readonly tileY: number; readonly tileSize: number; readonly pixels: Uint8Array }[] => {
  runtime.cache.addStamps(stamps)
  const dirty = runtime.cache.drainDirty()
  if (dirty.length === 0) return []
  const out: Array<{ tileX: number; tileY: number; tileSize: number; pixels: Uint8Array }> = []
  for (const coord of dirty) {
    const colored = runtime.cache.getColoredTile(coord.tileX, coord.tileY)
    if (!colored) continue
    const baseTile = layerState.getTile(coord.tileX, coord.tileY)
    const working = applyColoredStrokeTile(runtime, layerState, colored, baseTile)
    out.push({
      tileX: coord.tileX,
      tileY: coord.tileY,
      tileSize: colored.tileSize,
      pixels: renderMaterialTileVisible(working, layerState, runtime.documentSize, runtime.family),
    })
  }
  return out
}

export const commitLiveMaterialStroke = (
  runtime: LiveMaterialStrokeRuntime,
  layerState: MaterialLayerState,
  renderer: DrawingRenderer,
): LiveMaterialCommitResult => {
  const undoMaterial: MaterialTileSnapshot[] = []
  const redoMaterial: MaterialTileSnapshot[] = []
  const undoVisible: Array<MaterialRasterTilePayload['visibleTiles'][number]> = []
  const redoVisible: Array<MaterialRasterTilePayload['visibleTiles'][number]> = []
  const beforePigmentLoad = layerState.pigmentLoad
  const beforeClockMs = layerState.clockMs
  let anyDifferent = false
  const changes: Array<{
    readonly afterSnapshot: MaterialTileSnapshot
    readonly visibleTile: MaterialRasterTilePayload['visibleTiles'][number]
  }> = []

  for (const colored of runtime.cache.getColoredTiles()) {
    const beforeTile = layerState.getTile(colored.tileX, colored.tileY)
    const beforeSnapshot = materialTileSnapshot(beforeTile, colored.tileX, colored.tileY, colored.tileSize)
    const afterTile = applyColoredStrokeTile(runtime, layerState, colored, beforeTile)
    const afterSnapshot = materialTileSnapshot(afterTile, colored.tileX, colored.tileY, colored.tileSize)
    const beforeVisible = renderer.readLayerTile(runtime.layerId, colored.tileX, colored.tileY, colored.tileSize)
    const afterVisible = renderMaterialTileVisible(afterTile, layerState, runtime.documentSize, runtime.family)
    const materialChanged = !materialTileSnapshotsEqual(beforeSnapshot, afterSnapshot)
    const visibleChanged = !tilePixelsEqual(beforeVisible, afterVisible)
    if (!materialChanged && !visibleChanged) continue
    anyDifferent = true
    undoMaterial.push(beforeSnapshot)
    redoMaterial.push(afterSnapshot)
    undoVisible.push({
      tileX: colored.tileX,
      tileY: colored.tileY,
      tileSize: colored.tileSize,
      pixels: beforeVisible,
    })
    const visibleTile = {
      tileX: colored.tileX,
      tileY: colored.tileY,
      tileSize: colored.tileSize,
      pixels: afterVisible,
    }
    redoVisible.push(visibleTile)
    changes.push({ afterSnapshot, visibleTile })
  }

  for (const change of changes) {
    layerState.setTileFromSnapshot(change.afterSnapshot)
    renderer.writeLayerTile(
      runtime.layerId,
      change.visibleTile.tileX,
      change.visibleTile.tileY,
      change.visibleTile.tileSize,
      change.visibleTile.pixels,
    )
  }

  if (anyDifferent) {
    let mass = 0
    for (const snapshot of redoMaterial) {
      const values = snapshot.channels?.mass ?? []
      for (const v of values) mass += v
    }
    layerState.pigmentLoad = Math.min(runtime.family === 'acrylic' ? 1 : 4, layerState.pigmentLoad + mass * 0.00002)
  }

  const undoPayload: HistoryPayload = {
    kind: 'material_raster_state_delta',
    data: {
      layerId: runtime.layerId,
      pigmentLoad: beforePigmentLoad,
      clockMs: beforeClockMs,
      materialTiles: undoMaterial,
      visibleTiles: undoVisible,
    },
  }
  const redoPayload: HistoryPayload = {
    kind: 'material_raster_state_delta',
    data: {
      layerId: runtime.layerId,
      pigmentLoad: layerState.pigmentLoad,
      clockMs: layerState.clockMs,
      materialTiles: redoMaterial,
      visibleTiles: redoVisible,
    },
  }
  return {
    undoPayload,
    redoPayload,
    approxBytes: materialStatePayloadBytes(undoPayload.data as MaterialRasterTilePayload)
      + materialStatePayloadBytes(redoPayload.data as MaterialRasterTilePayload),
    noOp: !anyDifferent,
  }
}

export const applyAcrylicLifecycle = (
  layerState: MaterialLayerState,
  dtMs: number,
): void => {
  if (layerState.family !== 'acrylic' || dtMs <= 0) return
  const speedRaw = layerState.params.setSpeed
  const speed = typeof speedRaw === 'number' ? clamp01(speedRaw) : 0.58
  const wetDecay = dtMs * (0.0001 + speed * 0.00032)
  const dryGain = dtMs * (0.00004 + speed * 0.00018)
  for (const coord of layerState.tileCoords()) {
    const tile = layerState.getTile(coord.tileX, coord.tileY)
    if (!tile) continue
    for (let i = 0; i < tile.mass.length; i++) {
      if ((tile.mass[i] ?? 0) <= 0) continue
      const wetness = Math.max(0, (tile.wetness[i] ?? 0) - wetDecay)
      const dryness = clamp01((tile.dryness[i] ?? 0) + dryGain * (1 - (tile.dryness[i] ?? 0)))
      const tackyHump = Math.max(0, 1 - Math.abs(dryness - 0.52) / 0.3)
      tile.wetness[i] = wetness
      tile.dryness[i] = dryness
      tile.tackiness[i] = clamp01(Math.max((tile.tackiness[i] ?? 0) * 0.92, tackyHump * (1 - wetness * 0.35)))
      const tackiness = tile.tackiness[i] ?? 0
      tile.workability[i] = clamp01(wetness * (1 - dryness) + tackiness * 0.22)
      tile.surface[i] = clamp01(wetness * 0.35 + tackiness * 0.6 + dryness * 0.9)
    }
  }
  layerState.clockMs += dtMs
}
