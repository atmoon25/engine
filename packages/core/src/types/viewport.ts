import type { AffineMatrix, ScreenPoint, Size, Vec2 } from './primitives.js'

export type BoundsMode = 'none' | 'hard' | 'elastic'

export type ViewportConstraints = {
  readonly minScale: number
  readonly maxScale: number
  readonly rotationEnabled: boolean
  readonly rotationSnapAngle?: number
  readonly boundsMode: BoundsMode
  readonly padding?: number
}

export type ViewportState = {
  readonly translation: Vec2
  readonly scale: number
  readonly rotation: number
  readonly viewportSize: Size
  readonly devicePixelRatio: number
  readonly documentSize: Size
  /** Display-only horizontal mirror. Does NOT modify document data or export. */
  readonly mirrorX?: boolean
}

export type ViewportTransform = {
  readonly matrix: AffineMatrix
  readonly inverse: AffineMatrix
}

export type CameraIntent =
  | { readonly kind: 'pan_by'; readonly dx: number; readonly dy: number }
  | { readonly kind: 'zoom_by'; readonly factor: number; readonly origin: ScreenPoint }
  | { readonly kind: 'zoom_to'; readonly scale: number; readonly origin?: ScreenPoint }
  | { readonly kind: 'rotate_by'; readonly delta: number; readonly origin: ScreenPoint }
  | { readonly kind: 'rotate_to'; readonly rotation: number; readonly origin?: ScreenPoint }
  | { readonly kind: 'reset' }
  | { readonly kind: 'zoom_to_fit' }
  | { readonly kind: 'focus_bounds'; readonly bounds: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } }
  | { readonly kind: 'actual_size' }
  | { readonly kind: 'toggle_mirror' }
  | { readonly kind: 'set_mirror'; readonly mirrorX: boolean }
  | { readonly kind: 'reset_rotation' }
  | { readonly kind: 'restore_view' }
