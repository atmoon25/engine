import type { AssetManager, AssetState } from './types.js'

type Entry = {
  state: AssetState
  data: unknown
  error: Error | null
  promise: Promise<unknown> | null
}

const runAsync = <T>(fn: () => Promise<T>): Promise<T> => {
  // Defer the loader so it never runs synchronously on the call path.
  // Paint-thread callers never wait for even the first microtask of work.
  return new Promise<T>((resolve, reject) => {
    queueMicrotask(() => {
      try {
        fn().then(resolve, reject)
      } catch (e) {
        reject(e)
      }
    })
  })
}

export const createAssetManager = (): AssetManager => {
  const entries = new Map<string, Entry>()
  let disposed = false

  const ensure = (id: string): Entry => {
    let e = entries.get(id)
    if (!e) {
      e = { state: 'unknown', data: null, error: null, promise: null }
      entries.set(id, e)
    }
    return e
  }

  return {
    load<T>(id: string, loader: () => Promise<T>): Promise<T> {
      if (disposed) return Promise.reject(new Error('asset manager disposed'))
      const e = ensure(id)
      if (e.state === 'ready') return Promise.resolve(e.data as T)
      if (e.state === 'pending' && e.promise) return e.promise as Promise<T>
      e.state = 'pending'
      e.error = null
      const p = runAsync(loader).then(
        data => {
          if (disposed) throw new Error('asset manager disposed')
          e.state = 'ready'
          e.data = data
          e.promise = null
          return data
        },
        err => {
          e.state = 'error'
          e.error = err instanceof Error ? err : new Error(String(err))
          e.promise = null
          throw e.error
        },
      )
      e.promise = p
      return p
    },
    get<T>(id: string): T | null {
      const e = entries.get(id)
      if (!e || e.state !== 'ready') return null
      return e.data as T
    },
    getState(id: string): AssetState {
      return entries.get(id)?.state ?? 'unknown'
    },
    has(id: string): boolean {
      const e = entries.get(id)
      return !!e && e.state === 'ready'
    },
    release(id?: string): void {
      if (id === undefined) {
        entries.clear()
        return
      }
      entries.delete(id)
    },
    ids(): readonly string[] {
      return Array.from(entries.keys())
    },
    dispose(): void {
      disposed = true
      entries.clear()
    },
  }
}
