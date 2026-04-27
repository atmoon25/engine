/// <reference lib="webworker" />
/**
 * Coloring-page region-detection Web Worker. Receives an RGBA8 buffer
 * + thresholds, runs the existing union-find algorithm with
 * cooperative-cancellation hooks, and posts back either a `result`
 * (with the heavy typed-array buffers transferred) or a `cancelled` /
 * `error` message.
 *
 * The worker imports only pure modules; no DOM, no canvas helpers.
 */

import {
  detectRegionsFromRGBA,
  RegionDetectionCancelledError,
  type DetectionPhase,
} from './coloring-page-region-detection.js'
import type {
  ColoringPageWorkerRequest,
  ColoringPageWorkerResponse,
} from './coloring-page-worker-protocol.js'

declare const self: DedicatedWorkerGlobalScope

const cancelled = new Set<number>()

// Throttle so we don't flood postMessage on small images. ~33ms ≈ 30 Hz
// is plenty for a "Working…" indicator and keeps the event loop quiet.
const PROGRESS_INTERVAL_MS = 33

const now = (): number => {
  // performance.now() is available in modern worker globals; fall back
  // to Date.now() for older / mocked environments.
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now()
  }
  return Date.now()
}

const post = (
  message: ColoringPageWorkerResponse,
  transfer?: Transferable[],
): void => {
  // Cast: TS lib.webworker types `postMessage` with optional transfer
  // list, but `self` here is typed as `DedicatedWorkerGlobalScope`.
  // The two-argument signature is supported in every browser that
  // can host module workers.
  if (transfer && transfer.length > 0) {
    self.postMessage(message, transfer)
  } else {
    self.postMessage(message)
  }
}

const handleDetect = (
  req: Extract<ColoringPageWorkerRequest, { type: 'detect-regions' }>,
): void => {
  const { requestId, width, height, rgba, options } = req
  // Cancellation can arrive before we even start (the main thread
  // raced our message). Honor it without doing any work.
  if (cancelled.has(requestId)) {
    cancelled.delete(requestId)
    post({ type: 'cancelled', requestId })
    return
  }

  let lastProgressAt = 0
  let lastPhase: DetectionPhase | null = null

  try {
    const result = detectRegionsFromRGBA(
      rgba, width, height, {
        alphaThreshold: options.alphaThreshold,
        darkThreshold: options.darkThreshold,
        connectivity: options.connectivity,
      },
      {
        isCancelled: () => cancelled.has(requestId),
        onProgress: (p) => {
          // Always emit the first sample of a new phase so the UI can
          // switch label promptly even on tiny inputs; otherwise honor
          // the throttle interval.
          const t = now()
          if (lastPhase !== p.phase || t - lastProgressAt >= PROGRESS_INTERVAL_MS) {
            lastPhase = p.phase
            lastProgressAt = t
            post({
              type: 'progress',
              requestId,
              phase: p.phase,
              completed: p.completed,
              total: p.total,
            })
          }
        },
      },
    )

    post(
      {
        type: 'result',
        requestId,
        width: result.imageWidth,
        height: result.imageHeight,
        // The detection function builds these as fresh typed arrays so
        // it's safe to transfer their backing buffers back to the main
        // thread.
        regionMapData: result.regionMapData,
        regionCount: result.regionCount,
        regionBounds: result.regionBounds,
        lineMask: result.lineMask,
        version: result.version,
      },
      [result.regionMapData.buffer, result.lineMask.buffer],
    )
  } catch (error) {
    if (error instanceof RegionDetectionCancelledError) {
      post({ type: 'cancelled', requestId })
      return
    }
    post({
      type: 'error',
      requestId,
      message: error instanceof Error ? error.message : String(error),
      ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
    })
  } finally {
    cancelled.delete(requestId)
  }
}

self.addEventListener('message', (ev: MessageEvent<ColoringPageWorkerRequest>) => {
  const msg = ev.data
  if (!msg || typeof msg !== 'object') return
  switch (msg.type) {
    case 'detect-regions':
      handleDetect(msg)
      return
    case 'cancel':
      // The detection loop polls `cancelled.has(...)` every row; the
      // checkpoint will throw on the next iteration.
      cancelled.add(msg.requestId)
      return
    default:
      // Unknown message types are intentionally ignored — keeps the
      // worker forward-compatible with extra fields.
      return
  }
})
