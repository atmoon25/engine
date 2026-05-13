import type { LayerId } from '../types/ids.js'
import type { MaterialFamily } from '../types/layer.js'

export const MATERIAL_TILE_SIZE = 128

export type MaterialChannelName =
  | 'colorR'
  | 'colorG'
  | 'colorB'
  | 'mass'
  | 'coverage'
  | 'height'
  | 'wetness'
  | 'workability'
  | 'tackiness'
  | 'dryness'
  | 'pickup'
  | 'smear'
  | 'surface'

export type MaterialTileSnapshot = {
  readonly tileX: number
  readonly tileY: number
  readonly tileSize: number
  readonly empty?: boolean
  readonly channels?: Partial<Record<MaterialChannelName, readonly number[]>>
}

export type MaterialRasterTilePayload = {
  readonly layerId: LayerId
  readonly pigmentLoad?: number
  readonly clockMs?: number
  readonly materialTiles: readonly MaterialTileSnapshot[]
  readonly visibleTiles: ReadonlyArray<{
    readonly tileX: number
    readonly tileY: number
    readonly tileSize: number
    readonly pixels: Uint8Array
  }>
}

export type MaterialPixel = {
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
}

export type MutableMaterialTile = {
  readonly tileX: number
  readonly tileY: number
  readonly tileSize: number
  readonly colorR: Float32Array
  readonly colorG: Float32Array
  readonly colorB: Float32Array
  readonly mass: Float32Array
  readonly coverage: Float32Array
  readonly height: Float32Array
  readonly wetness: Float32Array
  readonly workability: Float32Array
  readonly tackiness: Float32Array
  readonly dryness: Float32Array
  readonly pickup: Float32Array
  readonly smear: Float32Array
  readonly surface: Float32Array
}

const CHANNELS: readonly MaterialChannelName[] = [
  'colorR', 'colorG', 'colorB',
  'mass', 'coverage', 'height',
  'wetness', 'workability', 'tackiness', 'dryness',
  'pickup', 'smear', 'surface',
]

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

const keyFor = (tileX: number, tileY: number): string => `${tileX}:${tileY}`

const makeArray = (tileSize: number): Float32Array => new Float32Array(tileSize * tileSize)

export const createMaterialTile = (
  tileX: number,
  tileY: number,
  tileSize: number = MATERIAL_TILE_SIZE,
): MutableMaterialTile => ({
  tileX,
  tileY,
  tileSize,
  colorR: makeArray(tileSize),
  colorG: makeArray(tileSize),
  colorB: makeArray(tileSize),
  mass: makeArray(tileSize),
  coverage: makeArray(tileSize),
  height: makeArray(tileSize),
  wetness: makeArray(tileSize),
  workability: makeArray(tileSize),
  tackiness: makeArray(tileSize),
  dryness: makeArray(tileSize),
  pickup: makeArray(tileSize),
  smear: makeArray(tileSize),
  surface: makeArray(tileSize),
})

export const cloneMaterialTile = (tile: MutableMaterialTile): MutableMaterialTile => {
  const out = createMaterialTile(tile.tileX, tile.tileY, tile.tileSize)
  for (const name of CHANNELS) out[name].set(tile[name])
  return out
}

export const materialTileLocalIndex = (
  tileX: number,
  tileY: number,
  docX: number,
  docY: number,
  tileSize: number = MATERIAL_TILE_SIZE,
): number => {
  const localX = docX - tileX * tileSize
  const localY = docY - tileY * tileSize
  return (tileSize - 1 - localY) * tileSize + localX
}

export const materialTileSnapshot = (
  tile: MutableMaterialTile | null,
  tileX: number,
  tileY: number,
  tileSize: number = MATERIAL_TILE_SIZE,
): MaterialTileSnapshot => {
  if (!tile || materialTileIsEmpty(tile)) {
    return { tileX, tileY, tileSize, empty: true }
  }
  const channels: Partial<Record<MaterialChannelName, number[]>> = {}
  for (const name of CHANNELS) channels[name] = Array.from(tile[name])
  return { tileX, tileY, tileSize, channels }
}

export const materialTileFromSnapshot = (
  snapshot: MaterialTileSnapshot,
): MutableMaterialTile | null => {
  if (snapshot.empty) return null
  const tile = createMaterialTile(snapshot.tileX, snapshot.tileY, snapshot.tileSize)
  const channels = snapshot.channels ?? {}
  for (const name of CHANNELS) {
    const values = channels[name]
    if (!values) continue
    tile[name].set(values)
  }
  return tile
}

export const materialTileIsEmpty = (tile: MutableMaterialTile): boolean => {
  for (let i = 0; i < tile.mass.length; i++) {
    if (
      tile.mass[i] !== 0 ||
      tile.coverage[i] !== 0 ||
      tile.height[i] !== 0 ||
      tile.wetness[i] !== 0 ||
      tile.workability[i] !== 0 ||
      tile.tackiness[i] !== 0 ||
      tile.dryness[i] !== 0 ||
      tile.pickup[i] !== 0 ||
      tile.smear[i] !== 0 ||
      tile.surface[i] !== 0 ||
      tile.colorR[i] !== 0 ||
      tile.colorG[i] !== 0 ||
      tile.colorB[i] !== 0
    ) return false
  }
  return true
}

export const materialTileSnapshotsEqual = (
  a: MaterialTileSnapshot,
  b: MaterialTileSnapshot,
): boolean => {
  if (a.tileX !== b.tileX || a.tileY !== b.tileY || a.tileSize !== b.tileSize) return false
  if (!!a.empty !== !!b.empty) return false
  if (a.empty && b.empty) return true
  for (const name of CHANNELS) {
    const av = a.channels?.[name] ?? []
    const bv = b.channels?.[name] ?? []
    if (av.length !== bv.length) return false
    for (let i = 0; i < av.length; i++) {
      if (av[i] !== bv[i]) return false
    }
  }
  return true
}

export const materialStatePayloadBytes = (payload: MaterialRasterTilePayload): number => {
  let bytes = 0
  for (const tile of payload.visibleTiles) bytes += tile.pixels.byteLength
  for (const tile of payload.materialTiles) {
    if (tile.empty) continue
    for (const name of CHANNELS) bytes += (tile.channels?.[name]?.length ?? 0) * 4
  }
  return bytes
}

export class MaterialLayerState {
  readonly layerId: LayerId
  family: MaterialFamily
  params: Record<string, unknown>
  pigmentLoad = 0
  pendingDelta: { readonly strokeId: string; readonly deltaPigmentLoad: number } | null = null
  clockMs = 0

  private readonly tiles = new Map<string, MutableMaterialTile>()

  constructor(input: {
    readonly layerId: LayerId
    readonly family: MaterialFamily
    readonly params?: Readonly<Record<string, unknown>>
  }) {
    this.layerId = input.layerId
    this.family = input.family
    this.params = { ...(input.params ?? {}) }
  }

  get tileCount(): number { return this.tiles.size }

  tileCoords(): readonly { readonly tileX: number; readonly tileY: number }[] {
    return Array.from(this.tiles.values()).map(t => ({ tileX: t.tileX, tileY: t.tileY }))
  }

  getTile(tileX: number, tileY: number): MutableMaterialTile | null {
    return this.tiles.get(keyFor(tileX, tileY)) ?? null
  }

  getOrCreateTile(tileX: number, tileY: number): MutableMaterialTile {
    const key = keyFor(tileX, tileY)
    let tile = this.tiles.get(key)
    if (!tile) {
      tile = createMaterialTile(tileX, tileY)
      this.tiles.set(key, tile)
    }
    return tile
  }

  setTileFromSnapshot(snapshot: MaterialTileSnapshot): void {
    const key = keyFor(snapshot.tileX, snapshot.tileY)
    const tile = materialTileFromSnapshot(snapshot)
    if (!tile) {
      this.tiles.delete(key)
      return
    }
    this.tiles.set(key, tile)
  }

  snapshotTile(tileX: number, tileY: number): MaterialTileSnapshot {
    return materialTileSnapshot(this.getTile(tileX, tileY), tileX, tileY)
  }

  readPixel(docX: number, docY: number): MaterialPixel {
    if (docX < 0 || docY < 0) return EMPTY_PIXEL
    const tileX = Math.floor(docX / MATERIAL_TILE_SIZE)
    const tileY = Math.floor(docY / MATERIAL_TILE_SIZE)
    const tile = this.getTile(tileX, tileY)
    if (!tile) return EMPTY_PIXEL
    const idx = materialTileLocalIndex(tileX, tileY, docX, docY)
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

  serialize(): unknown {
    return {
      family: this.family,
      params: { ...this.params },
      pigmentLoad: this.pigmentLoad,
      clockMs: this.clockMs,
      tiles: this.tileCoords().map(c => this.snapshotTile(c.tileX, c.tileY)),
    }
  }

  restore(payload: unknown): void {
    if (!payload || typeof payload !== 'object') return
    const p = payload as {
      family?: MaterialFamily
      params?: Record<string, unknown>
      pigmentLoad?: number
      clockMs?: number
      tiles?: readonly MaterialTileSnapshot[]
    }
    if (p.family) this.family = p.family
    this.params = { ...(p.params ?? this.params) }
    this.pigmentLoad = typeof p.pigmentLoad === 'number' ? p.pigmentLoad : 0
    this.clockMs = typeof p.clockMs === 'number' ? p.clockMs : 0
    this.tiles.clear()
    for (const snapshot of p.tiles ?? []) this.setTileFromSnapshot(snapshot)
  }
}
