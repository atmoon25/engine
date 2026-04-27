/**
 * Main-thread client for the coloring-page region-detection Web
 * Worker. The client owns one worker, multiplexes any number of
 * sequential requests over it (one in flight at a time today, but the
 * id-based protocol leaves room for parallelism), and exposes a
 * Promise-based API mirroring the synchronous detection function.
 *
 * Responsibilities:
 *   - decode the input image to an RGBA8 buffer on the main thread
 *     (canvas readback only — region detection happens in the worker)
 *   - transfer the RGBA buffer to the worker
 *   - wire AbortSignal → `cancel` worker message + AbortError reject
 *   - throttle stale-result messages from previously-cancelled requests
 *   - fall back to the synchronous detection function if Worker
 *     construction fails (jsdom-style test envs, locked-down browsers)
 *   - terminate cleanly on `dispose()` and reject pending requests
 */

import {
  COLORING_PAGE_REGION_DEFAULTS,
  detectRegionsFromRGBA,
  type ColoringPageRegionData,
  type DetectionPhase,
  type RegionConnectivity,
} from './coloring-page-region-detection.js'
import type {
  ColoringPageWorkerRequest,
  ColoringPageWorkerResponse,
} from './coloring-page-worker-protocol.js'

export type ColoringPageImageInput =
  | HTMLImageElement
  | ImageBitmap
  | HTMLCanvasElement

/**
 * Phase identifiers reported up to UI hosts. Includes a synthetic
 * `'decode'` phase emitted on the main thread before the worker
 * starts; the worker itself only reports `'classify' | 'union' | 'assign'`.
 */
export type WorkerPreprocessPhase = 'decode' | DetectionPhase

export type WorkerPreprocessProgress = {
  readonly phase: WorkerPreprocessPhase
  readonly completed: number
  readonly total: number
}

export type WorkerPreprocessInput = {
  readonly image: ColoringPageImageInput
  readonly alphaThreshold?: number
  readonly darkThreshold?: number
  readonly connectivity?: RegionConnectivity
  readonly signal?: AbortSignal
  readonly onProgress?: (progress: WorkerPreprocessProgress) => void
}

/**
 * Minimal subset of the Worker interface the client actually uses.
 * Tests substitute a fake; production code passes the real Worker.
 */
export type WorkerLike = {
  postMessage(message: unknown, transfer?: Transferable[]): void
  addEventListener(
    type: 'message',
    listener: (ev: MessageEvent<ColoringPageWorkerResponse>) => void,
  ): void
  addEventListener(
    type: 'error' | 'messageerror',
    listener: (ev: Event | ErrorEvent) => void,
  ): void
  removeEventListener(
    type: 'message' | 'error' | 'messageerror',
    listener: (ev: Event) => void,
  ): void
  terminate(): void
}

export type ColoringPageRegionWorkerClientOptions = {
  /**
   * Inject a custom worker factory. Returning `null` forces the
   * synchronous fallback; throwing is treated identically. The
   * default factory uses `new Worker(new URL(...), { type: 'module' })`
   * which Vite picks up at build time.
   */
  readonly createWorker?: () => WorkerLike | null
}

/**
 * Synchronous fallback hook. Always available; used when the
 * worker can't be created (or the caller passes `useWorker: false`).
 * Exposed for tests so they can verify the sync path stays functional.
 */
export const detectRegionsSynchronously = (
  rgba: Uint8Array,
  width: number,
  height: number,
  options: {
    alphaThreshold: number
    darkThreshold: number
    connectivity: RegionConnectivity
  },
  signal?: AbortSignal,
): ColoringPageRegionData => {
  if (signal?.aborted) throw makeAbortError()
  return detectRegionsFromRGBA(rgba, width, height, options, {
    isCancelled: () => signal?.aborted === true,
  })
}

const defaultCreateWorker = (): WorkerLike | null => {
  try {
    if (typeof Worker === 'undefined') return null
    // Vite recognises `new URL('./worker.ts', import.meta.url)` and
    // bundles the worker as a separate chunk. The `{ type: 'module' }`
    // tells the browser to load it as an ES module worker.
    return new Worker(
      new URL('./coloring-page-region-worker.ts', import.meta.url),
      { type: 'module' },
    ) as WorkerLike
  } catch (error) {
    console.warn('[coloring-page] Worker unavailable; falling back to synchronous preprocessing', error)
    return null
  }
}

const makeAbortError = (): DOMException => {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Aborted', 'AbortError')
  }
  // Node test environments without DOMException — fall back to a
  // plain Error tagged with the same `.name` so callers checking
  // `error.name === 'AbortError'` still match.
  const e = new Error('Aborted')
  ;(e as { name: string }).name = 'AbortError'
  return e as unknown as DOMException
}

const imageDimensions = (img: ColoringPageImageInput): { width: number; height: number } => {
  if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) {
    return { width: img.naturalWidth || img.width, height: img.naturalHeight || img.height }
  }
  if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) {
    return { width: img.width, height: img.height }
  }
  // ImageBitmap (or duck-typed test inputs) carry width/height directly.
  return { width: img.width, height: img.height }
}

const decodeImageToRGBA = (
  image: ColoringPageImageInput,
  width: number,
  height: number,
): Uint8Array => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('coloring-page worker client: 2d canvas context unavailable')
  ctx.imageSmoothingEnabled = COLORING_PAGE_REGION_DEFAULTS.imageSmoothingEnabled
  ctx.drawImage(image as CanvasImageSource, 0, 0, width, height)
  const imageData = ctx.getImageData(0, 0, width, height)
  // Copy the Uint8ClampedArray into a fresh Uint8Array so we own the
  // backing buffer outright and can transfer it without invalidating
  // the canvas's internal buffer.
  const out = new Uint8Array(imageData.data.length)
  out.set(imageData.data)
  return out
}

type PendingRequest = {
  readonly id: number
  readonly resolve: (data: ColoringPageRegionData) => void
  readonly reject: (error: unknown) => void
  readonly onProgress?: (progress: WorkerPreprocessProgress) => void
  readonly signal?: AbortSignal
  readonly onAbort?: () => void
}

export class ColoringPageRegionWorkerClient {
  private worker: WorkerLike | null
  private workerCreationFailed = false
  private readonly createWorker: () => WorkerLike | null
  private readonly pending = new Map<number, PendingRequest>()
  private nextRequestId = 1
  private disposed = false
  private messageListener: ((ev: MessageEvent<ColoringPageWorkerResponse>) => void) | null = null
  private errorListener: ((ev: Event) => void) | null = null

  constructor(options: ColoringPageRegionWorkerClientOptions = {}) {
    this.createWorker = options.createWorker ?? defaultCreateWorker
    this.worker = null
  }

  preprocess(input: WorkerPreprocessInput): Promise<ColoringPageRegionData> {
    return this.preprocessInternal(input, /*forceSync*/ false)
  }

  /**
   * Force the synchronous in-process detection path even if a worker
   * is available. Used by tests and by the public preprocessor's
   * `useWorker: false` escape hatch.
   */
  preprocessSync(input: WorkerPreprocessInput): Promise<ColoringPageRegionData> {
    return this.preprocessInternal(input, /*forceSync*/ true)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    // Reject any in-flight requests with AbortError before tearing
    // down the worker — otherwise their promises would hang forever.
    for (const req of this.pending.values()) {
      if (req.signal && req.onAbort) {
        try { req.signal.removeEventListener('abort', req.onAbort) } catch { /* contained */ }
      }
      req.reject(makeAbortError())
    }
    this.pending.clear()
    this.teardownWorker()
  }

  private async preprocessInternal(
    input: WorkerPreprocessInput,
    forceSync: boolean,
  ): Promise<ColoringPageRegionData> {
    if (this.disposed) throw new Error('ColoringPageRegionWorkerClient is disposed')
    if (input.signal?.aborted) throw makeAbortError()

    const { width, height } = imageDimensions(input.image)
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      throw new Error(
        `ColoringPageRegionWorkerClient: image must report positive integer dimensions (got ${width}x${height})`)
    }

    input.onProgress?.({
      phase: 'decode',
      completed: 0,
      total: width * height,
    })
    const rgba = decodeImageToRGBA(input.image, width, height)
    if (input.signal?.aborted) throw makeAbortError()

    const options = {
      alphaThreshold: input.alphaThreshold ?? COLORING_PAGE_REGION_DEFAULTS.alphaThreshold,
      darkThreshold: input.darkThreshold ?? COLORING_PAGE_REGION_DEFAULTS.darkThreshold,
      connectivity: input.connectivity ?? COLORING_PAGE_REGION_DEFAULTS.connectivity,
    }

    const worker = forceSync ? null : this.ensureWorker()
    if (!worker) {
      // Synchronous fallback. Still respects AbortSignal at the
      // boundaries (and inside detection via the cancellation hook)
      // but cannot keep the UI fully responsive — that's the
      // tradeoff for environments without Worker support.
      return detectRegionsSynchronously(
        rgba, width, height, options, input.signal,
      )
    }

    return new Promise<ColoringPageRegionData>((resolve, reject) => {
      const id = this.nextRequestId++
      const onAbort = (): void => {
        const pending = this.pending.get(id)
        if (!pending) return
        this.pending.delete(id)
        if (pending.signal && pending.onAbort) {
          try { pending.signal.removeEventListener('abort', pending.onAbort) } catch { /* contained */ }
        }
        // Best-effort cancel signal first. The worker can only act on
        // it before the synchronous detection loop starts (or after
        // it finishes); during the loop the worker's event queue is
        // blocked and the message goes unread. The teardown below is
        // what actually stops in-flight CPU work.
        try {
          worker.postMessage({ type: 'cancel', requestId: id } satisfies ColoringPageWorkerRequest)
        } catch { /* contained — worker may be terminating */ }
        pending.reject(makeAbortError())
        // True cancellation: terminate the worker so the synchronous
        // detection loop actually stops, then drop the reference so
        // the next preprocess call spins a fresh worker. The v1
        // protocol assumes one preprocess request in flight at a
        // time; if that ever changes, this teardown also rejects any
        // siblings via `terminateAndRejectPending`.
        this.terminateAndRejectPending()
      }
      const pending: PendingRequest = {
        id,
        resolve,
        reject,
        ...(input.onProgress ? { onProgress: input.onProgress } : {}),
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.signal ? { onAbort } : {}),
      }
      this.pending.set(id, pending)
      if (input.signal) {
        input.signal.addEventListener('abort', onAbort, { once: true })
      }
      const request: ColoringPageWorkerRequest = {
        type: 'detect-regions',
        requestId: id,
        width,
        height,
        rgba,
        options,
      }
      try {
        worker.postMessage(request, [rgba.buffer])
      } catch (error) {
        // postMessage failure (very rare — usually structured-clone
        // hostility) bubbles back as a synchronous reject after
        // unwiring the abort listener.
        this.pending.delete(id)
        if (input.signal) input.signal.removeEventListener('abort', onAbort)
        reject(error)
      }
    })
  }

  /**
   * Terminate the active worker and reject any *other* pending
   * requests. The caller is responsible for resolving / rejecting the
   * request that triggered the teardown — this method only handles
   * the side-effect of stopping background work and forcing the next
   * preprocess call to recreate the worker. v1 only ever has one
   * pending request, so the loop is defensive rather than load-bearing.
   */
  private terminateAndRejectPending(): void {
    if (this.pending.size > 0) {
      const abortError = makeAbortError()
      for (const req of this.pending.values()) {
        if (req.signal && req.onAbort) {
          try { req.signal.removeEventListener('abort', req.onAbort) } catch { /* contained */ }
        }
        req.reject(abortError)
      }
      this.pending.clear()
    }
    this.teardownWorker()
  }

  private ensureWorker(): WorkerLike | null {
    if (this.worker) return this.worker
    if (this.workerCreationFailed) return null
    let created: WorkerLike | null = null
    try {
      created = this.createWorker()
    } catch (error) {
      console.warn('[coloring-page] Worker unavailable; falling back to synchronous preprocessing', error)
      this.workerCreationFailed = true
      return null
    }
    if (!created) {
      this.workerCreationFailed = true
      return null
    }
    const onMessage = (ev: MessageEvent<ColoringPageWorkerResponse>): void => {
      this.handleWorkerMessage(ev.data)
    }
    const onError = (ev: Event): void => {
      const message = ev instanceof ErrorEvent && ev.message
        ? ev.message
        : 'Coloring-page worker errored'
      // Treat a worker-level error as a fatal failure — reject every
      // pending request and tear the worker down so the next
      // preprocess call recreates (or falls back).
      const error = new Error(message)
      for (const req of this.pending.values()) {
        if (req.signal && req.onAbort) {
          try { req.signal.removeEventListener('abort', req.onAbort) } catch { /* contained */ }
        }
        req.reject(error)
      }
      this.pending.clear()
      this.teardownWorker()
      this.workerCreationFailed = true
    }
    created.addEventListener('message', onMessage)
    created.addEventListener('error', onError)
    created.addEventListener('messageerror', onError)
    this.messageListener = onMessage
    this.errorListener = onError
    this.worker = created
    return created
  }

  private handleWorkerMessage(message: ColoringPageWorkerResponse | undefined): void {
    if (!message || typeof message !== 'object' || typeof (message as { type?: unknown }).type !== 'string') {
      // Malformed message — ignore. Worker is forward-compatible with
      // unknown shapes too, so this should never fire in production.
      return
    }
    const requestId = (message as { requestId?: unknown }).requestId
    if (typeof requestId !== 'number') return
    const pending = this.pending.get(requestId)
    if (!pending) {
      // Stale — the request was cancelled or completed already. The
      // worker may still be flushing in-flight progress / late
      // results from a job we already gave up on; drop them.
      return
    }
    switch (message.type) {
      case 'progress':
        pending.onProgress?.({
          phase: message.phase,
          completed: message.completed,
          total: message.total,
        })
        return
      case 'result': {
        this.pending.delete(requestId)
        if (pending.signal && pending.onAbort) {
          try { pending.signal.removeEventListener('abort', pending.onAbort) } catch { /* contained */ }
        }
        const data: ColoringPageRegionData = {
          imageWidth: message.width,
          imageHeight: message.height,
          regionMapData: message.regionMapData,
          regionCount: message.regionCount,
          regionBounds: message.regionBounds,
          lineMask: message.lineMask,
          version: message.version,
        }
        pending.resolve(data)
        return
      }
      case 'cancelled':
        this.pending.delete(requestId)
        if (pending.signal && pending.onAbort) {
          try { pending.signal.removeEventListener('abort', pending.onAbort) } catch { /* contained */ }
        }
        pending.reject(makeAbortError())
        return
      case 'error': {
        this.pending.delete(requestId)
        if (pending.signal && pending.onAbort) {
          try { pending.signal.removeEventListener('abort', pending.onAbort) } catch { /* contained */ }
        }
        const error = new Error(message.message)
        if (message.stack) error.stack = message.stack
        pending.reject(error)
        return
      }
      default:
        return
    }
  }

  private teardownWorker(): void {
    if (!this.worker) return
    if (this.messageListener) {
      this.worker.removeEventListener('message', this.messageListener as (ev: Event) => void)
    }
    if (this.errorListener) {
      this.worker.removeEventListener('error', this.errorListener)
      this.worker.removeEventListener('messageerror', this.errorListener)
    }
    try { this.worker.terminate() } catch { /* contained */ }
    this.worker = null
    this.messageListener = null
    this.errorListener = null
  }
}

/**
 * Format helper for UI status strings. Pure / DOM-free so it can be
 * unit-tested.
 */
export const formatPreprocessProgress = (p: WorkerPreprocessProgress): string => {
  const pct = p.total > 0 ? Math.round((p.completed / p.total) * 100) : 0
  switch (p.phase) {
    case 'decode': return 'Decoding image…'
    case 'classify': return `Classifying pixels… ${pct}%`
    case 'union': return `Connecting regions… ${pct}%`
    case 'assign': return `Assigning region ids… ${pct}%`
  }
}
