export type Vec2 = { readonly x: number; readonly y: number }

export type Rect = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type Size = { readonly width: number; readonly height: number }

export type AffineMatrix = {
  readonly a: number; readonly b: number
  readonly c: number; readonly d: number
  readonly tx: number; readonly ty: number
}

export type ColorRGBA = {
  readonly r: number
  readonly g: number
  readonly b: number
  readonly a: number
}

export type DocumentPoint = Vec2
export type ScreenPoint = Vec2
export type ViewportPoint = Vec2
