import { describe, it, expect } from 'vitest'
import { PaintImageRegistry } from '../../src/paint/paint-image-registry.js'
import type { PaintImageSource } from '../../src/types/paint-image.js'

const buildSource = (
  width: number, height: number, fill = 0,
): PaintImageSource => {
  const data = new Uint8Array(width * height * 4)
  if (fill !== 0) data.fill(fill)
  return { kind: 'rgba8', width, height, data }
}

describe('PaintImageRegistry', () => {
  it('registers a valid RGBA8 source and returns its id + metadata', () => {
    const reg = new PaintImageRegistry()
    const r = reg.register({ source: buildSource(2, 2), name: 'fixture' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.width).toBe(2)
    expect(r.value.height).toBe(2)
    expect(r.value.name).toBe('fixture')
    expect(r.value.id).toMatch(/^paint-image_/)
    expect(reg.has(r.value.id)).toBe(true)
  })

  it('honors caller-supplied ids', () => {
    const reg = new PaintImageRegistry()
    const r = reg.register({ id: 'tex-a', source: buildSource(1, 1) })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.id).toBe('tex-a')
  })

  it('rejects invalid dimensions', () => {
    const reg = new PaintImageRegistry()
    const a = reg.register({
      source: { kind: 'rgba8', width: 0, height: 1, data: new Uint8Array(0) },
    })
    expect(a.ok).toBe(false)
    if (!a.ok) expect(a.error.code).toBe('invalid_argument')
    const b = reg.register({
      source: { kind: 'rgba8', width: 1.5, height: 1, data: new Uint8Array(4) },
    })
    expect(b.ok).toBe(false)
    if (!b.ok) expect(b.error.code).toBe('invalid_argument')
    const c = reg.register({
      source: { kind: 'rgba8', width: 1, height: -1, data: new Uint8Array(0) },
    })
    expect(c.ok).toBe(false)
    if (!c.ok) expect(c.error.code).toBe('invalid_argument')
  })

  it('rejects mismatched data length', () => {
    const reg = new PaintImageRegistry()
    const r = reg.register({
      source: { kind: 'rgba8', width: 2, height: 2, data: new Uint8Array(15) },
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('rejects unknown source kind', () => {
    const reg = new PaintImageRegistry()
    const r = reg.register({
      source: { kind: 'rgb8', width: 1, height: 1, data: new Uint8Array(4) } as never,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('invalid_argument')
  })

  it('copies the input data buffer (caller mutation does not bleed through)', () => {
    const reg = new PaintImageRegistry()
    const data = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255])
    const r = reg.register({
      source: { kind: 'rgba8', width: 2, height: 1, data },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // Mutate the caller's buffer; the registry copy must remain intact.
    data[0] = 7
    const got = reg.get(r.value.id)!
    expect(got.data[0]).toBe(255)
    // And the zero-copy internal accessor agrees with the snapshot.
    const sampled = reg.getForSampling(r.value.id)!
    expect(sampled.data[0]).toBe(255)
  })

  it('rejects duplicate caller-supplied ids', () => {
    const reg = new PaintImageRegistry()
    const a = reg.register({ id: 'dup', source: buildSource(1, 1) })
    expect(a.ok).toBe(true)
    const b = reg.register({ id: 'dup', source: buildSource(1, 1) })
    expect(b.ok).toBe(false)
    if (!b.ok) expect(b.error.code).toBe('invalid_state')
  })

  it('getInfo returns metadata without exposing the buffer', () => {
    const reg = new PaintImageRegistry()
    const r = reg.register({ source: buildSource(3, 4), name: 'meta' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const info = reg.getInfo(r.value.id)!
    expect(info.width).toBe(3)
    expect(info.height).toBe(4)
    expect(info.name).toBe('meta')
    expect((info as { data?: unknown }).data).toBeUndefined()
  })

  it('public get(id) returns a defensive copy — caller mutation is contained', () => {
    const reg = new PaintImageRegistry()
    const r = reg.register({ source: buildSource(1, 1, 9) })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const first = reg.get(r.value.id)!
    // Mutate the host-visible bytes; nothing the registry samples
    // through later may observe the mutation.
    first.data[0] = 99
    const second = reg.get(r.value.id)!
    expect(second.data[0]).toBe(9)
    // The internal sampling accessor — which the paint source
    // resolver uses on the per-fill hot path — also still sees the
    // original byte, proving that mutating `get`'s result does not
    // bleed into image-pattern fills.
    const sampled = reg.getForSampling(r.value.id)!
    expect(sampled.data[0]).toBe(9)
  })

  it('getForSampling returns the registered asset for resolver use', () => {
    const reg = new PaintImageRegistry()
    const data = new Uint8Array([1, 2, 3, 4])
    const r = reg.register({
      source: { kind: 'rgba8', width: 1, height: 1, data },
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const a = reg.getForSampling(r.value.id)!
    expect(a.id).toBe(r.value.id)
    expect(a.width).toBe(1)
    expect(a.height).toBe(1)
    // Two consecutive zero-copy lookups return the same buffer
    // reference — that is the whole point of `getForSampling`.
    const b = reg.getForSampling(r.value.id)!
    expect(b.data).toBe(a.data)
  })

  it('getForSampling returns null for unknown ids', () => {
    const reg = new PaintImageRegistry()
    expect(reg.getForSampling('missing')).toBeNull()
  })

  it('list reports all registered image metadata', () => {
    const reg = new PaintImageRegistry()
    reg.register({ id: 'a', source: buildSource(1, 1) })
    reg.register({ id: 'b', source: buildSource(2, 2) })
    const list = reg.list()
    expect(list.length).toBe(2)
    const ids = list.map(x => x.id).sort()
    expect(ids).toEqual(['a', 'b'])
  })

  it('release removes the entry; double-release errors', () => {
    const reg = new PaintImageRegistry()
    const r = reg.register({ id: 'x', source: buildSource(1, 1) })
    expect(r.ok).toBe(true)
    expect(reg.release('x').ok).toBe(true)
    expect(reg.has('x')).toBe(false)
    const second = reg.release('x')
    expect(second.ok).toBe(false)
    if (!second.ok) expect(second.error.code).toBe('missing_target')
  })

  it('clear empties the registry', () => {
    const reg = new PaintImageRegistry()
    reg.register({ source: buildSource(1, 1) })
    reg.register({ source: buildSource(1, 1) })
    expect(reg.list().length).toBe(2)
    reg.clear()
    expect(reg.list().length).toBe(0)
  })
})
