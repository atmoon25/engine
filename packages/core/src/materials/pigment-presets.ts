import type { PigmentPresetId } from '../types/wet-sim.js'
import type { KSPair } from './kubelka-munk.js'
import { ksFromReflectance, srgbToLinearTriplet } from './kubelka-munk.js'

/**
 * Calibrated Kubelka–Munk K/S triplets per pigment preset. Values are in
 * linear-light space and loosely follow published watercolor pigment K/S
 * datasets (Curtis 1997 supplement; Kim et al. 2022 pigment characterization).
 * They are tuned for visual plausibility in the engine's half-res sim rather
 * than for spectral accuracy.
 *
 * Convention: pigments that *absorb* a channel have high K on that channel;
 * pigments that *scatter* (bright, granulating) have high S. A granulating
 * earth pigment like burnt sienna has low S (less diffuse scattering) and a
 * phthalo stains because its high-S channel sinks into paper and resists lift.
 */
export type PigmentPreset = {
  readonly id: PigmentPresetId
  readonly label: string
  /** Default stamp color for tools that want a one-click pigment swatch. */
  readonly swatchSrgb: { readonly r: number; readonly g: number; readonly b: number }
  /** K/S pair in linear-light. */
  readonly ks: KSPair
  /** Staining tendency (0 = lifts easily, 1 = resists rewet). */
  readonly staining: number
  /** Granulation tendency (0 = smooth, 1 = settles in paper troughs). */
  readonly granulation: number
}

const PRESETS: Record<PigmentPresetId, PigmentPreset> = {
  generic: {
    id: 'generic',
    label: 'Generic',
    swatchSrgb: { r: 0.2, g: 0.4, b: 0.6 },
    ks: {
      K: { r: 0.45, g: 0.25, b: 0.12 },
      S: { r: 0.10, g: 0.15, b: 0.25 },
    },
    staining: 0.4,
    granulation: 0.3,
  },
  ultramarine: {
    id: 'ultramarine',
    label: 'Ultramarine',
    swatchSrgb: { r: 0.12, g: 0.17, b: 0.55 },
    ks: {
      K: { r: 1.40, g: 1.00, b: 0.06 },
      S: { r: 0.05, g: 0.08, b: 0.30 },
    },
    staining: 0.25,
    granulation: 0.80,
  },
  'burnt-sienna': {
    id: 'burnt-sienna',
    label: 'Burnt Sienna',
    swatchSrgb: { r: 0.52, g: 0.23, b: 0.10 },
    ks: {
      K: { r: 0.25, g: 0.70, b: 1.20 },
      S: { r: 0.18, g: 0.12, b: 0.08 },
    },
    staining: 0.35,
    granulation: 0.55,
  },
  'phthalo-blue': {
    id: 'phthalo-blue',
    label: 'Phthalo Blue',
    swatchSrgb: { r: 0.03, g: 0.20, b: 0.48 },
    ks: {
      K: { r: 1.80, g: 1.10, b: 0.10 },
      S: { r: 0.02, g: 0.10, b: 0.50 },
    },
    staining: 0.95,
    granulation: 0.10,
  },
  'cadmium-red': {
    id: 'cadmium-red',
    label: 'Cadmium Red',
    swatchSrgb: { r: 0.72, g: 0.08, b: 0.06 },
    ks: {
      K: { r: 0.10, g: 1.30, b: 1.40 },
      S: { r: 0.40, g: 0.08, b: 0.05 },
    },
    staining: 0.45,
    granulation: 0.25,
  },
  'hansa-yellow': {
    id: 'hansa-yellow',
    label: 'Hansa Yellow',
    swatchSrgb: { r: 0.95, g: 0.78, b: 0.08 },
    ks: {
      K: { r: 0.05, g: 0.12, b: 1.10 },
      S: { r: 0.45, g: 0.50, b: 0.10 },
    },
    staining: 0.65,
    granulation: 0.10,
  },
  'ivory-black': {
    id: 'ivory-black',
    label: 'Ivory Black',
    swatchSrgb: { r: 0.08, g: 0.08, b: 0.09 },
    ks: {
      K: { r: 1.60, g: 1.60, b: 1.60 },
      S: { r: 0.05, g: 0.05, b: 0.05 },
    },
    staining: 0.80,
    granulation: 0.30,
  },
  'titanium-white': {
    id: 'titanium-white',
    label: 'Titanium White',
    swatchSrgb: { r: 0.97, g: 0.97, b: 0.97 },
    ks: {
      K: { r: 0.02, g: 0.02, b: 0.02 },
      S: { r: 2.00, g: 2.00, b: 2.00 },
    },
    staining: 0.20,
    granulation: 0.40,
  },
  'custom-rgb': {
    id: 'custom-rgb',
    label: 'Custom (RGB)',
    swatchSrgb: { r: 0.5, g: 0.5, b: 0.5 },
    // Placeholder — resolveCustomRgb() returns a live KS derived from the
    // brush's current color.
    ks: {
      K: { r: 0.5, g: 0.5, b: 0.5 },
      S: { r: 1, g: 1, b: 1 },
    },
    staining: 0.4,
    granulation: 0.3,
  },
}

export const listPigmentPresets = (): readonly PigmentPreset[] =>
  Object.values(PRESETS).filter(p => p.id !== 'custom-rgb')

export const getPigmentPreset = (id: PigmentPresetId | undefined): PigmentPreset =>
  PRESETS[id ?? 'generic'] ?? PRESETS.generic

/**
 * Runtime K/S for a brush whose `pigmentKS === 'custom-rgb'` — derives an
 * approximate K/S pair from the brush's resolved sRGB color via single-constant
 * Kubelka–Munk. The derived pair is stable across identical inputs so it can
 * be memoized at the callsite.
 */
export const resolveCustomRgb = (srgb: { r: number; g: number; b: number }): PigmentPreset => ({
  ...PRESETS['custom-rgb'],
  ks: ksFromReflectance(srgbToLinearTriplet(srgb)),
})
