import type { AffineMatrix, Vec2 } from '../types/primitives.js'

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v

export const distance = (ax: number, ay: number, bx: number, by: number): number => {
  const dx = ax - bx, dy = ay - by
  return Math.sqrt(dx * dx + dy * dy)
}

export const hypot = (dx: number, dy: number): number => Math.sqrt(dx * dx + dy * dy)

export const mat3 = {
  identity(): AffineMatrix {
    return { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }
  },
  translate(tx: number, ty: number): AffineMatrix {
    return { a: 1, b: 0, c: 0, d: 1, tx, ty }
  },
  scale(sx: number, sy: number): AffineMatrix {
    return { a: sx, b: 0, c: 0, d: sy, tx: 0, ty: 0 }
  },
  rotate(theta: number): AffineMatrix {
    const c = Math.cos(theta), s = Math.sin(theta)
    return { a: c, b: s, c: -s, d: c, tx: 0, ty: 0 }
  },
  /**
   * Compose: out = m * n. Applied as (m * n) * v ≡ m(n(v)).
   */
  multiply(m: AffineMatrix, n: AffineMatrix): AffineMatrix {
    return {
      a: m.a * n.a + m.c * n.b,
      b: m.b * n.a + m.d * n.b,
      c: m.a * n.c + m.c * n.d,
      d: m.b * n.c + m.d * n.d,
      tx: m.a * n.tx + m.c * n.ty + m.tx,
      ty: m.b * n.tx + m.d * n.ty + m.ty,
    }
  },
  invert(m: AffineMatrix): AffineMatrix {
    const det = m.a * m.d - m.b * m.c
    if (det === 0) return mat3.identity()
    const inv = 1 / det
    return {
      a: m.d * inv,
      b: -m.b * inv,
      c: -m.c * inv,
      d: m.a * inv,
      tx: (m.c * m.ty - m.d * m.tx) * inv,
      ty: (m.b * m.tx - m.a * m.ty) * inv,
    }
  },
  apply(m: AffineMatrix, v: Vec2): Vec2 {
    return {
      x: m.a * v.x + m.c * v.y + m.tx,
      y: m.b * v.x + m.d * v.y + m.ty,
    }
  },
}
