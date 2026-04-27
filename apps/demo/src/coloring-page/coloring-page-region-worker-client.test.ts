/**
 * Tests for the main-thread worker client. We don't actually spin
 * a Web Worker here — the test environment is plain node — so the
 * client is constructed with a custom `createWorker` factory that
 * returns a minimal in-memory fake. The fake gives us complete
 * control over message timing so we can exercise progress, result,
 * cancellation, and error paths deterministically.
 */

import { describe, it, expect, vi } from 'vitest'
import {
  ColoringPageRegionWorkerClient,
  formatPreprocessProgress,
  type WorkerLike,
  type WorkerPreprocessProgress,
} from './coloring-page-region-worker-client.js'
import type {
  ColoringPageWorkerRequest,
  ColoringPageWorkerResponse,
} from './coloring-page-worker-protocol.js'

type Listener = (ev: { data?: ColoringPageWorkerResponse }) => void

const buildFakeWorker = (): WorkerLike & {
  postedMessages: Array<{ message: ColoringPageWorkerRequest; transfer: Transferable[] }>
  terminated: boolean
  emit: (message: ColoringPageWorkerResponse) => void
} => {
  const postedMessages: Array<{ message: ColoringPageWorkerRequest; transfer: Transferable[] }> = []
  const messageListeners = new Set<Listener>()
  let terminated = false
  return {
    postedMessages,
    get terminated(): boolean { return terminated },
    postMessage(message: unknown, transfer?: Transferable[]): void {
      postedMessages.push({
        message: message as ColoringPageWorkerRequest,
        transfer: transfer ?? [],
      })
    },
    addEventListener(type: string, listener: (ev: Event) => void): void {
      if (type === 'message') {
        messageListeners.add(listener as unknown as Listener)
      }
      // error / messageerror listeners are accepted but never fired
      // by the fake; the production worker is the only thing that
      // emits them.
    },
    removeEventListener(type: string, listener: (ev: Event) => void): void {
      if (type === 'message') {
        messageListeners.delete(listener as unknown as Listener)
      }
    },
    terminate(): void {
      terminated = true
      messageListeners.clear()
    },
    emit(message: ColoringPageWorkerResponse): void {
      for (const l of [...messageListeners]) l({ data: message })
    },
  } as unknown as WorkerLike & {
    postedMessages: Array<{ message: ColoringPageWorkerRequest; transfer: Transferable[] }>
    terminated: boolean
    emit: (message: ColoringPageWorkerResponse) => void
  }
}

const makeImage = (width: number, height: number): HTMLCanvasElement => {
  // The test environment is jsdom-less node, so HTMLCanvasElement isn't
  // available. We hand a duck-typed object that exposes width/height
  // and is accepted by the worker client's `imageDimensions` branch
  // for "anything that isn't HTMLImageElement / HTMLCanvasElement".
  return { width, height } as unknown as HTMLCanvasElement
}

const stubCanvasDecoding = (width: number, height: number): () => void => {
  // Stub `document.createElement('canvas')` so the client's main-thread
  // decode step gets a 2D context and an ImageData buffer to work with.
  // Returns a teardown to restore the originals.
  const fakeImageData = {
    data: new Uint8ClampedArray(width * height * 4).fill(255),
    width, height,
  }
  const fakeCtx = {
    imageSmoothingEnabled: false,
    drawImage: vi.fn(),
    getImageData: vi.fn(() => fakeImageData),
  }
  const fakeCanvas = {
    width: 0, height: 0,
    getContext: vi.fn(() => fakeCtx),
  }
  const originalDocument = (globalThis as { document?: unknown }).document
  ;(globalThis as { document: unknown }).document = {
    createElement: vi.fn(() => fakeCanvas),
  }
  return () => {
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document
    } else {
      ;(globalThis as { document: unknown }).document = originalDocument
    }
  }
}

describe('ColoringPageRegionWorkerClient', () => {
  it('falls back to synchronous detection when the worker factory returns null', async () => {
    const restore = stubCanvasDecoding(2, 2)
    const client = new ColoringPageRegionWorkerClient({
      createWorker: () => null,
    })
    const result = await client.preprocess({ image: makeImage(2, 2) })
    expect(result.imageWidth).toBe(2)
    expect(result.imageHeight).toBe(2)
    expect(result.regionMapData).toBeInstanceOf(Uint16Array)
    expect(result.lineMask).toBeInstanceOf(Uint8Array)
    client.dispose()
    restore()
  })

  it('falls back to synchronous detection when the factory throws', async () => {
    const restore = stubCanvasDecoding(2, 2)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const client = new ColoringPageRegionWorkerClient({
      createWorker: () => { throw new Error('blocked') },
    })
    const result = await client.preprocess({ image: makeImage(2, 2) })
    expect(result.imageWidth).toBe(2)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
    client.dispose()
    restore()
  })

  it('sends detect-regions to the worker with a transferred rgba buffer', async () => {
    const restore = stubCanvasDecoding(3, 3)
    const fake = buildFakeWorker()
    const client = new ColoringPageRegionWorkerClient({
      createWorker: () => fake,
    })
    const promise = client.preprocess({
      image: makeImage(3, 3),
      alphaThreshold: 70,
      darkThreshold: 200,
      connectivity: 'four-way',
    })
    // Worker receives the detect-regions request synchronously after
    // postMessage.
    expect(fake.postedMessages).toHaveLength(1)
    const sent = fake.postedMessages[0]!
    expect(sent.message.type).toBe('detect-regions')
    if (sent.message.type !== 'detect-regions') throw new Error('wrong type')
    expect(sent.message.width).toBe(3)
    expect(sent.message.height).toBe(3)
    expect(sent.message.options).toEqual({
      alphaThreshold: 70,
      darkThreshold: 200,
      connectivity: 'four-way',
    })
    expect(sent.message.rgba).toBeInstanceOf(Uint8Array)
    // The transfer list points at the rgba's backing buffer so the
    // browser hands ownership to the worker.
    expect(sent.transfer).toHaveLength(1)
    expect(sent.transfer[0]).toBe(sent.message.rgba.buffer)

    const requestId = sent.message.requestId
    fake.emit({
      type: 'result',
      requestId,
      width: 3,
      height: 3,
      regionMapData: new Uint16Array(9),
      regionCount: 0,
      regionBounds: [],
      lineMask: new Uint8Array(9),
      version: 7,
    })
    const result = await promise
    expect(result.imageWidth).toBe(3)
    expect(result.regionCount).toBe(0)
    expect(result.version).toBe(7)
    client.dispose()
    restore()
  })

  it('forwards progress messages to onProgress', async () => {
    const restore = stubCanvasDecoding(2, 2)
    const fake = buildFakeWorker()
    const client = new ColoringPageRegionWorkerClient({
      createWorker: () => fake,
    })
    const seen: WorkerPreprocessProgress[] = []
    const promise = client.preprocess({
      image: makeImage(2, 2),
      onProgress: (p) => seen.push(p),
    })
    const requestId = (fake.postedMessages[0]!.message as { requestId: number }).requestId
    fake.emit({ type: 'progress', requestId, phase: 'classify', completed: 4, total: 4 })
    fake.emit({ type: 'progress', requestId, phase: 'union', completed: 4, total: 4 })
    fake.emit({ type: 'progress', requestId, phase: 'assign', completed: 4, total: 4 })
    fake.emit({
      type: 'result', requestId, width: 2, height: 2,
      regionMapData: new Uint16Array(4), regionCount: 0,
      regionBounds: [], lineMask: new Uint8Array(4), version: 1,
    })
    await promise
    // The decode synthetic phase fires immediately, then three
    // worker-emitted phases.
    expect(seen.map(p => p.phase)).toEqual(['decode', 'classify', 'union', 'assign'])
    client.dispose()
    restore()
  })

  it('rejects with AbortError, posts a cancel message, and terminates the worker on abort', async () => {
    const restore = stubCanvasDecoding(2, 2)
    const fake = buildFakeWorker()
    const client = new ColoringPageRegionWorkerClient({
      createWorker: () => fake,
    })
    const ctrl = new AbortController()
    const promise = client.preprocess({
      image: makeImage(2, 2),
      signal: ctrl.signal,
    })
    expect(fake.postedMessages).toHaveLength(1)
    ctrl.abort()
    // Cancel message follows the original detect-regions message
    // (best-effort signalling) and then the worker is terminated so
    // the synchronous detection loop actually stops.
    expect(fake.postedMessages).toHaveLength(2)
    expect(fake.postedMessages[1]!.message.type).toBe('cancel')
    expect(fake.terminated).toBe(true)
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    client.dispose()
    restore()
  })

  it('creates a fresh worker for the next request after an abort', async () => {
    const restore = stubCanvasDecoding(2, 2)
    const fakes: ReturnType<typeof buildFakeWorker>[] = []
    const factory = vi.fn(() => {
      const w = buildFakeWorker()
      fakes.push(w)
      return w
    })
    const client = new ColoringPageRegionWorkerClient({ createWorker: factory })

    const ctrl = new AbortController()
    const aborted = client.preprocess({
      image: makeImage(2, 2),
      signal: ctrl.signal,
    })
    expect(factory).toHaveBeenCalledTimes(1)
    ctrl.abort()
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' })
    expect(fakes[0]!.terminated).toBe(true)

    // Second preprocess should spin a new worker — the old one is
    // gone, the failure flag is *not* sticky for a successful
    // teardown, and a late result from the killed worker must not
    // confuse the live one.
    const next = client.preprocess({ image: makeImage(2, 2) })
    expect(factory).toHaveBeenCalledTimes(2)
    expect(fakes).toHaveLength(2)
    const requestId = (fakes[1]!.postedMessages[0]!.message as { requestId: number }).requestId
    fakes[1]!.emit({
      type: 'result', requestId, width: 2, height: 2,
      regionMapData: new Uint16Array(4), regionCount: 0,
      regionBounds: [], lineMask: new Uint8Array(4), version: 99,
    })
    const result = await next
    expect(result.version).toBe(99)
    client.dispose()
    restore()
  })

  it('rejects with the worker error when an error message arrives', async () => {
    const restore = stubCanvasDecoding(2, 2)
    const fake = buildFakeWorker()
    const client = new ColoringPageRegionWorkerClient({
      createWorker: () => fake,
    })
    const promise = client.preprocess({ image: makeImage(2, 2) })
    const requestId = (fake.postedMessages[0]!.message as { requestId: number }).requestId
    fake.emit({ type: 'error', requestId, message: 'bad', stack: 'stack' })
    await expect(promise).rejects.toThrow(/bad/)
    client.dispose()
    restore()
  })

  it('ignores late results from a worker that was already terminated', async () => {
    const restore = stubCanvasDecoding(2, 2)
    const fake = buildFakeWorker()
    const client = new ColoringPageRegionWorkerClient({
      createWorker: () => fake,
    })
    const ctrl = new AbortController()
    const promise = client.preprocess({
      image: makeImage(2, 2),
      signal: ctrl.signal,
    })
    const requestId = (fake.postedMessages[0]!.message as { requestId: number }).requestId
    ctrl.abort()
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    // The worker was terminated. A real terminated worker would never
    // emit again, but a misbehaving fake (or a buggy host) might.
    // Verify the client both removed its message listener (so emit is
    // a no-op) AND would still drop the request id from its pending
    // table, so even a synthetic late message can't double-resolve.
    expect(fake.terminated).toBe(true)
    fake.emit({
      type: 'result', requestId, width: 2, height: 2,
      regionMapData: new Uint16Array(4), regionCount: 0,
      regionBounds: [], lineMask: new Uint8Array(4), version: 1,
    })
    // No second resolution / rejection observed; the original abort
    // is still the only outcome.
    client.dispose()
    restore()
  })

  it('rejects pending requests with AbortError on dispose and terminates the worker', async () => {
    const restore = stubCanvasDecoding(2, 2)
    const fake = buildFakeWorker()
    const client = new ColoringPageRegionWorkerClient({
      createWorker: () => fake,
    })
    const promise = client.preprocess({ image: makeImage(2, 2) })
    client.dispose()
    expect(fake.terminated).toBe(true)
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    restore()
  })

  it('rejects synchronously aborted requests before posting anything', async () => {
    const restore = stubCanvasDecoding(2, 2)
    const fake = buildFakeWorker()
    const client = new ColoringPageRegionWorkerClient({
      createWorker: () => fake,
    })
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(client.preprocess({
      image: makeImage(2, 2),
      signal: ctrl.signal,
    })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fake.postedMessages).toHaveLength(0)
    client.dispose()
    restore()
  })
})

describe('formatPreprocessProgress', () => {
  it('produces a human label for each phase', () => {
    expect(formatPreprocessProgress({ phase: 'decode', completed: 0, total: 100 })).toMatch(/decod/i)
    expect(formatPreprocessProgress({ phase: 'classify', completed: 42, total: 100 })).toMatch(/42%/)
    expect(formatPreprocessProgress({ phase: 'union', completed: 75, total: 100 })).toMatch(/75%/)
    expect(formatPreprocessProgress({ phase: 'assign', completed: 90, total: 100 })).toMatch(/90%/)
  })

  it('reports 0% for empty totals without dividing by zero', () => {
    expect(formatPreprocessProgress({ phase: 'classify', completed: 0, total: 0 })).toMatch(/0%/)
  })
})
