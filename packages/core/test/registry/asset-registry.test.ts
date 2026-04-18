import { describe, it, expect } from 'vitest'
import { AssetRegistry } from '../../src/registry/asset-registry.js'

describe('AssetRegistry — registration', () => {
  it('registers an embedded asset with auto-assigned id', () => {
    const r = new AssetRegistry()
    const res = r.register({ kind: 'texture', source: 'embedded', data: new Uint8Array(8) })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(typeof res.value.id).toBe('string')
    expect(r.getState(res.value.id)).toBe('ready')
  })

  it('accepts a caller-supplied id', () => {
    const r = new AssetRegistry()
    const res = r.register({ id: 'my-id', kind: 'shape', source: 'embedded' })
    expect(res.ok).toBe(true)
    expect(r.has('my-id')).toBe(true)
  })

  it('rejects linked asset without pathOrUrl', () => {
    const r = new AssetRegistry()
    const res = r.register({ kind: 'texture', source: 'linked' })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.code).toBe('invalid_argument')
  })

  it('rejects duplicate ids', () => {
    const r = new AssetRegistry()
    r.register({ id: 'x', kind: 'shape', source: 'embedded' })
    const res = r.register({ id: 'x', kind: 'shape', source: 'embedded' })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.code).toBe('invalid_state')
  })

  it('rejects invalid source', () => {
    const r = new AssetRegistry()
    const res = r.register({ kind: 'shape', source: 'weird' as 'embedded' })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.code).toBe('invalid_argument')
  })

  it('rejects invalid kind', () => {
    const r = new AssetRegistry()
    const res = r.register({ kind: 'bogus' as 'shape', source: 'embedded' })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.code).toBe('invalid_argument')
  })
})

describe('AssetRegistry — state + data flow', () => {
  it('asset starts pending when no data is provided', () => {
    const r = new AssetRegistry()
    const res = r.register({ id: 'a', kind: 'shape', source: 'linked', pathOrUrl: 'x.png' })
    expect(res.ok).toBe(true)
    expect(r.getState('a')).toBe('pending')
  })

  it('fulfill sets data and moves state to ready', () => {
    const r = new AssetRegistry()
    r.register({ id: 'a', kind: 'shape', source: 'linked', pathOrUrl: 'x.png' })
    const res = r.fulfill('a', { pixels: 42 })
    expect(res.ok).toBe(true)
    expect(r.getState('a')).toBe('ready')
    expect(r.getData<{ pixels: number }>('a')).toEqual({ pixels: 42 })
  })

  it('fulfill on unknown id returns missing_target', () => {
    const r = new AssetRegistry()
    const res = r.fulfill('nope', {})
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.code).toBe('missing_target')
  })

  it('markError sets state to error', () => {
    const r = new AssetRegistry()
    r.register({ id: 'a', kind: 'shape', source: 'linked', pathOrUrl: 'x.png' })
    r.markError('a', 'IO failure')
    expect(r.getState('a')).toBe('error')
  })

  it('markMissing flags unregistered id AND updates existing record', () => {
    const r = new AssetRegistry()
    r.markMissing('ghost')
    expect(r.getState('ghost')).toBe('missing')
    expect(r.missingIds()).toContain('ghost')

    r.register({ id: 'b', kind: 'shape', source: 'linked', pathOrUrl: 'x.png' })
    r.markMissing('b')
    expect(r.getState('b')).toBe('missing')
  })

  it('getData returns null for non-ready assets', () => {
    const r = new AssetRegistry()
    r.register({ id: 'a', kind: 'shape', source: 'linked', pathOrUrl: 'x.png' })
    expect(r.getData('a')).toBeNull()
  })

  it('release removes a specific asset', () => {
    const r = new AssetRegistry()
    r.register({ id: 'a', kind: 'shape', source: 'embedded' })
    r.register({ id: 'b', kind: 'shape', source: 'embedded' })
    r.release('a')
    expect(r.has('a')).toBe(false)
    expect(r.has('b')).toBe(true)
  })

  it('release() with no id clears all', () => {
    const r = new AssetRegistry()
    r.register({ id: 'a', kind: 'shape', source: 'embedded' })
    r.release()
    expect(r.ids()).toHaveLength(0)
  })
})

describe('AssetRegistry — manifest round-trip', () => {
  it('toManifest excludes raw data but keeps metadata', () => {
    const r = new AssetRegistry()
    r.register({
      id: 'a', kind: 'texture', source: 'embedded',
      mimeType: 'image/png', checksum: 'abc', sizeBytes: 128,
      data: new Uint8Array([1, 2, 3]),
      metadata: { tag: 'hero' },
    })
    const manifest = r.toManifest()
    expect(manifest).toHaveLength(1)
    const entry = manifest[0]!
    expect(entry.id).toBe('a')
    expect(entry.kind).toBe('texture')
    expect(entry.source).toBe('embedded')
    expect(entry.mimeType).toBe('image/png')
    expect(entry.checksum).toBe('abc')
    expect(entry.sizeBytes).toBe(128)
    expect(entry.metadata).toEqual({ tag: 'hero' })
    expect('data' in entry).toBe(false)
  })

  it('loadManifest restores entries; data remains unresolved', () => {
    const src = new AssetRegistry()
    src.register({
      id: 'a', kind: 'shape', source: 'linked', pathOrUrl: 'https://example.com/a.png',
    })
    src.register({
      id: 'b', kind: 'texture', source: 'embedded', mimeType: 'image/png',
    })
    const manifest = src.toManifest()

    const dst = new AssetRegistry()
    const r = dst.loadManifest(manifest)
    expect(r.ok).toBe(true)
    expect(dst.has('a')).toBe(true)
    expect(dst.has('b')).toBe(true)
    expect(dst.getState('a')).toBe('pending')
  })

  it('loadManifest is idempotent for already-present entries', () => {
    const dst = new AssetRegistry()
    dst.register({ id: 'a', kind: 'shape', source: 'embedded' })
    const r = dst.loadManifest([{ id: 'a', kind: 'shape', source: 'embedded' }])
    expect(r.ok).toBe(true)
  })
})
