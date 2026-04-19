/**
 * Kubelka–Munk pigment optics — pure math module. Used by the wet-paint
 * renderer to mix pigments the way real paints mix (yellow + blue → green, not
 * gray). Every function operates in linear-light space; callers are responsible
 * for sRGB conversion at the boundary.
 *
 * K = absorption coefficient, S = scattering coefficient, both per channel
 * (R, G, B). Ratios K/S drive the reflectance of an infinitely-thick layer via
 * the Kubelka–Munk equation:
 *
 *   R_inf = 1 + (K/S) − sqrt( (K/S)^2 + 2·(K/S) )
 *
 * Finite layers over a substrate use the two-layer substrate equation — see
 * `reflectanceOverSubstrate` below.
 */

export type Triplet = { readonly r: number; readonly g: number; readonly b: number }

export type KSPair = {
  readonly K: Triplet
  readonly S: Triplet
}

/** sRGB → linear-light single component. */
export const srgbToLinear = (c: number): number => {
  if (c <= 0.04045) return c / 12.92
  return Math.pow((c + 0.055) / 1.055, 2.4)
}

/** Linear-light → sRGB single component. */
export const linearToSrgb = (c: number): number => {
  if (c <= 0.0031308) return c * 12.92
  return 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}

export const srgbToLinearTriplet = (t: Triplet): Triplet => ({
  r: srgbToLinear(t.r),
  g: srgbToLinear(t.g),
  b: srgbToLinear(t.b),
})

export const linearToSrgbTriplet = (t: Triplet): Triplet => ({
  r: linearToSrgb(t.r),
  g: linearToSrgb(t.g),
  b: linearToSrgb(t.b),
})

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x))

/**
 * Infinitely-thick reflectance from K/S ratio. Component-wise.
 */
export const reflectanceInfinite = (ks: KSPair): Triplet => {
  const ratio = (k: number, s: number): number => {
    const safe = Math.max(s, 1e-6)
    const q = k / safe
    return clamp01(1 + q - Math.sqrt(q * q + 2 * q))
  }
  return {
    r: ratio(ks.K.r, ks.S.r),
    g: ratio(ks.K.g, ks.S.g),
    b: ratio(ks.K.b, ks.S.b),
  }
}

/**
 * Two-layer K-M substrate equation (Kubelka 1948). `layer` sits on `substrate`
 * with thickness-weighted effective K,S. All inputs in linear-light space.
 * Returns the reflectance of the composite.
 */
export const reflectanceOverSubstrate = (
  layer: KSPair,
  thickness: number,
  substrateReflectance: Triplet,
): Triplet => {
  const computeChan = (K: number, S: number, Rg: number): number => {
    const safeS = Math.max(S, 1e-6)
    const q = K / safeS
    const a = 1 + q
    const b = Math.sqrt(Math.max(q * q + 2 * q, 0))
    const bst = b * safeS * thickness
    // Clamp sinh arguments so exp() doesn't overflow for thick layers.
    const bstClamped = Math.min(bst, 20)
    const sinhBst = Math.sinh(bstClamped)
    const coshBst = Math.cosh(bstClamped)
    const denom = a * sinhBst + b * coshBst
    if (denom < 1e-6) return clamp01(1 + q - b)
    const numer = 1 - Rg * (a - b * (coshBst / Math.max(sinhBst, 1e-6)))
    // Standard K-M substrate equation, rearranged to avoid division by zero:
    //   R = (1 - Rg (a - b cot(b·S·t))) / (a - Rg + b cot(b·S·t))
    // Expressed here via sinh/cosh for numerical stability.
    const cotTerm = coshBst / Math.max(sinhBst, 1e-6)
    const denominator = a - Rg + b * cotTerm
    if (Math.abs(denominator) < 1e-6) return clamp01(numer / Math.max(denom, 1e-6))
    return clamp01(numer / denominator)
  }
  return {
    r: computeChan(layer.K.r, layer.S.r, substrateReflectance.r),
    g: computeChan(layer.K.g, layer.S.g, substrateReflectance.g),
    b: computeChan(layer.K.b, layer.S.b, substrateReflectance.b),
  }
}

/**
 * Single-constant K-M derivation: given a target reflectance in linear-light
 * space, back-solve for a plausible `{K, S}` pair under the single-constant
 * assumption (S=1). This is the cheapest way to let an arbitrary sRGB color
 * participate in K-M mixing without authoring a calibrated preset.
 *
 *   R = 1 + K − sqrt(K^2 + 2K)   (when S=1)
 *   ⇒ K = (1 − R)^2 / (2R)       (algebraic inverse, R ∈ (0, 1])
 */
export const ksFromReflectance = (linearReflectance: Triplet): KSPair => {
  const chan = (R: number): number => {
    const r = Math.max(Math.min(R, 0.9999), 0.0001)
    return (1 - r) * (1 - r) / (2 * r)
  }
  return {
    K: { r: chan(linearReflectance.r), g: chan(linearReflectance.g), b: chan(linearReflectance.b) },
    S: { r: 1, g: 1, b: 1 },
  }
}

/**
 * Weighted combination of two K,S pairs — the physics of mixing pigments at
 * concentrations c1 and c2 (normalized). K and S are linear in concentration.
 */
export const mixKS = (a: KSPair, ca: number, b: KSPair, cb: number): KSPair => {
  const total = ca + cb
  const wa = total > 1e-6 ? ca / total : 0.5
  const wb = total > 1e-6 ? cb / total : 0.5
  return {
    K: {
      r: wa * a.K.r + wb * b.K.r,
      g: wa * a.K.g + wb * b.K.g,
      b: wa * a.K.b + wb * b.K.b,
    },
    S: {
      r: wa * a.S.r + wb * b.S.r,
      g: wa * a.S.g + wb * b.S.g,
      b: wa * a.S.b + wb * b.S.b,
    },
  }
}
