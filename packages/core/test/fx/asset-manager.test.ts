import { describe, it, expect } from 'vitest'
import { createAssetManager } from '../../src/fx/asset-manager.js'

describe('asset manager', () => {
  it('starts unknown, goes pending, then ready', async () => {
    const am = createAssetManager()
    expect(am.getState('a')).toBe('unknown')
    const p = am.load<string>('a', () => Promise.resolve('hello'))
    expect(am.getState('a')).toBe('pending')
    expect(am.get<string>('a')).toBeNull()
    const v = await p
    expect(v).toBe('hello')
    expect(am.getState('a')).toBe('ready')
    expect(am.get<string>('a')).toBe('hello')
    expect(am.has('a')).toBe(true)
  })

  it('does not block the caller — loader runs async via microtask', async () => {
    const am = createAssetManager()
    let loaderStarted = false
    const p = am.load('b', () => {
      loaderStarted = true
      return Promise.resolve(1)
    })
    // Loader has not run synchronously.
    expect(loaderStarted).toBe(false)
    await p
    expect(loaderStarted).toBe(true)
  })

  it('returns the same promise for duplicate in-flight loads', async () => {
    const am = createAssetManager()
    let calls = 0
    const loader = () => {
      calls++
      return new Promise<number>(r => setTimeout(() => r(42), 5))
    }
    const p1 = am.load('c', loader)
    const p2 = am.load('c', loader)
    expect(p1).toBe(p2)
    const [a, b] = await Promise.all([p1, p2])
    expect(a).toBe(42)
    expect(b).toBe(42)
    expect(calls).toBe(1)
  })

  it('captures load errors into error state', async () => {
    const am = createAssetManager()
    const p = am.load('e', () => Promise.reject(new Error('bad')))
    await expect(p).rejects.toThrow('bad')
    expect(am.getState('e')).toBe('error')
  })

  it('release removes cached asset', async () => {
    const am = createAssetManager()
    await am.load('x', () => Promise.resolve('X'))
    expect(am.has('x')).toBe(true)
    am.release('x')
    expect(am.getState('x')).toBe('unknown')
  })

  it('ids() lists loaded/pending entries', async () => {
    const am = createAssetManager()
    void am.load('a', () => Promise.resolve(1))
    void am.load('b', () => Promise.resolve(2))
    const ids = [...am.ids()].sort()
    expect(ids).toEqual(['a', 'b'])
  })

  it('rejects load after dispose', async () => {
    const am = createAssetManager()
    am.dispose()
    await expect(am.load('z', () => Promise.resolve(0))).rejects.toThrow(/disposed/)
  })
})
