/**
 * Wire format between the main-thread coloring-page worker client and
 * the worker that runs the region-detection algorithm. Only typed
 * arrays and POJOs cross the boundary so postMessage can transfer the
 * heavy buffers and structured-clone the small ones.
 *
 * Both message directions are tagged unions discriminated by `type`.
 * `requestId` is a monotonic counter assigned by the client; the
 * worker echoes it on every reply so stale replies from a cancelled
 * job are easy to ignore on the main thread.
 */

import type {
  DetectionPhase,
  RegionBoundsRecord,
  RegionConnectivity,
} from './coloring-page-region-detection.js'

export type ColoringPageWorkerRequest =
  | {
      readonly type: 'detect-regions'
      readonly requestId: number
      readonly width: number
      readonly height: number
      /** Transferred. Treat as moved-from on the sender. */
      readonly rgba: Uint8Array
      readonly options: {
        readonly alphaThreshold: number
        readonly darkThreshold: number
        readonly connectivity: RegionConnectivity
      }
    }
  | {
      readonly type: 'cancel'
      readonly requestId: number
    }

export type ColoringPageWorkerResponse =
  | {
      readonly type: 'progress'
      readonly requestId: number
      readonly phase: DetectionPhase
      readonly completed: number
      readonly total: number
    }
  | {
      readonly type: 'result'
      readonly requestId: number
      readonly width: number
      readonly height: number
      /** Transferred from worker. */
      readonly regionMapData: Uint16Array
      readonly regionCount: number
      readonly regionBounds: readonly RegionBoundsRecord[]
      /** Transferred from worker. */
      readonly lineMask: Uint8Array
      readonly version: number
    }
  | {
      readonly type: 'cancelled'
      readonly requestId: number
    }
  | {
      readonly type: 'error'
      readonly requestId: number
      readonly message: string
      readonly stack?: string
    }
