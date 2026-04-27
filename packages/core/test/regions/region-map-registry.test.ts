import { describe, it, expect } from 'vitest'
import { RegionMapRegistry } from '../../src/regions/region-map-registry.js'

const SIZE = 4

const buildUint8Source = (data: number[]) => ({
  kind: 'uint8-region-map' as const,
  width: SIZE, height: SIZE,
  data: new Uint8Array(data),
})

const buildUint16Source = (data: number[]) => ({
  kind: 'uint16-region-map' as const,
  width: SIZE, height: SIZE,
  data: new Uint16Array(data),
})

/** 4x4 fixture with regions 1, 2 and a frame of 0. */
const FIXTURE: number[] = [
  0, 0, 0, 0,
  0, 1, 1, 0,
  0, 1, 2, 0,
  0, 0, 0, 0,
]

describe('RegionMapRegistry', () => {
  it('registers a uint8 region map and records its positive ids', () => {
    const reg = new RegionMapRegistry()
    const r = reg.register({ source: buildUint8Source(FIXTURE) }, SIZE, SIZE)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.format).toBe('uint8')
    expect(r.value.width).toBe(SIZE)
    expect(r.value.height).toBe(SIZE)
    expect(r.value.regionIds).toEqual([1, 2])
  })

  it('registers a uint16 region map covering values above 255', () => {
    const reg = new RegionMapRegistry()
    const data = new Array(SIZE * SIZE).fill(0)
    data[5] = 1024
    data[10] = 65535
    const r = reg.register({ source: buildUint16Source(data) }, SIZE, SIZE)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.format).toBe('uint16')
    expect(r.value.regionIds).toEqual([1024, 65535])
  })

  it('rejects a source whose dimensions do not match the document', () => {
    const reg = new RegionMapRegistry()
    const r = reg.register({
      source: {
        kind: 'uint8-region-map',
        width: SIZE, height: SIZE,
        data: new Uint8Array(SIZE * SIZE),
      },
    }, SIZE + 1, SIZE)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_argument')
  })

  it('rejects a source whose data length is wrong', () => {
    const reg = new RegionMapRegistry()
    const r = reg.register({
      source: {
        kind: 'uint8-region-map',
        width: SIZE, height: SIZE,
        data: new Uint8Array(3), // way too small
      },
    }, SIZE, SIZE)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.code).toBe('invalid_argument')
  })

  it('rejects duplicate caller-supplied ids', () => {
    const reg = new RegionMapRegistry()
    const a = reg.register({
      id: 'shared',
      source: buildUint8Source(FIXTURE),
    }, SIZE, SIZE)
    expect(a.ok).toBe(true)
    const b = reg.register({
      id: 'shared',
      source: buildUint8Source(FIXTURE),
    }, SIZE, SIZE)
    expect(b.ok).toBe(false)
    if (b.ok) return
    expect(b.error.code).toBe('invalid_state')
  })

  it('does not include 0 in regionIds', () => {
    const reg = new RegionMapRegistry()
    const allZero = new Array(SIZE * SIZE).fill(0)
    const r = reg.register({ source: buildUint8Source(allZero) }, SIZE, SIZE)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.regionIds).toEqual([])
  })

  it('copies host-supplied data so post-register mutation does not affect the map', () => {
    const reg = new RegionMapRegistry()
    const source = buildUint8Source(FIXTURE)
    const r = reg.register({ id: 'rm', source }, SIZE, SIZE)
    expect(r.ok).toBe(true)

    // Sabotage the source after register.
    source.data.fill(99)

    const stored = reg.get('rm')
    expect(stored).not.toBeNull()
    if (!stored) return
    expect(Array.from(stored.data.slice(0, 8))).toEqual([0, 0, 0, 0, 0, 1, 1, 0])
  })

  it('release removes the map and getInfo returns null', () => {
    const reg = new RegionMapRegistry()
    const r = reg.register({ id: 'rm', source: buildUint8Source(FIXTURE) }, SIZE, SIZE)
    expect(r.ok).toBe(true)
    expect(reg.getInfo('rm')).not.toBeNull()
    const rel = reg.release('rm')
    expect(rel.ok).toBe(true)
    expect(reg.getInfo('rm')).toBeNull()
    // Releasing a missing id reports missing_target.
    const rel2 = reg.release('rm')
    expect(rel2.ok).toBe(false)
    if (rel2.ok) return
    expect(rel2.error.code).toBe('missing_target')
  })

  it('clear removes every map at once', () => {
    const reg = new RegionMapRegistry()
    reg.register({ id: 'a', source: buildUint8Source(FIXTURE) }, SIZE, SIZE)
    reg.register({ id: 'b', source: buildUint8Source(FIXTURE) }, SIZE, SIZE)
    expect(reg.list().length).toBe(2)
    reg.clear()
    expect(reg.list().length).toBe(0)
    expect(reg.get('a')).toBeNull()
    expect(reg.get('b')).toBeNull()
  })

  it('list returns metadata views without buffer pointers', () => {
    const reg = new RegionMapRegistry()
    reg.register({ id: 'a', name: 'first', source: buildUint8Source(FIXTURE) }, SIZE, SIZE)
    const infos = reg.list()
    expect(infos.length).toBe(1)
    const first = infos[0]!
    expect(first.id).toBe('a')
    expect(first.name).toBe('first')
    expect(first.format).toBe('uint8')
    expect(first.regionIds).toEqual([1, 2])
    // Make sure the listed shape doesn't accidentally expose `data`.
    expect((first as { data?: unknown }).data).toBeUndefined()
  })
})
