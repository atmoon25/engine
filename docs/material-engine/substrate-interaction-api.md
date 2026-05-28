# Substrate Interaction API (Phase 5)

## SurfaceSampler Overview

`SurfaceSampler` is a pure CPU-side query interface that lets pipeline code sample
surface data at document coordinates without touching WebGL or any renderer path.
It lives entirely in the core package and has no visual side effects.

## API Types

- **`SurfaceSample`** — Result of a single sampling call. Fields: `present`,
  `height`, `absorbency`, `tooth`, `weave`, `encoding`.
- **`SurfaceSamplingParams`** — Sampling parameters: `surfaceId`, `surfaceScale`,
  `surfaceStrength`, `surfaceRotation`.
- **`SurfaceSampler`** — Interface with a single `sample(point, params)` method.

## Sentinel Handling

`SURFACE_ID_NONE` or any unknown/unavailable surface id produces a sentinel:

```ts
{ present: false, height: 0.5, absorbency: 0.5, tooth: 0, weave: 0, encoding: 'legacy-height' }
```

Non-procedural surfaces (RGBA, ImageBitmap, ImageData) that lack CPU-side pixel
data also return the sentinel.

## Channel Semantics

| Channel     | Range | Neutral | Meaning                        |
|-------------|-------|---------|--------------------------------|
| height      | 0–1   | 0.5     | Micro-peak / valley height     |
| absorbency  | 0–1   | 0.5     | 0 = sealed, 1 = blotter        |
| tooth       | 0–1   | 0       | 0 = paved, 1 = rough grip      |
| weave       | 0–1   | 0       | 0 = isotropic, 1 = woven grain |

In `full-physical` encoding, all four channels are independent. In
`legacy-height`, only height carries data; absorbency defaults to 0.5 and
tooth/weave to 0.

## SurfaceStrength Neutralization

Each channel is interpolated toward its neutral value by `surfaceStrength`:

- `height = 0.5 + (rawHeight - 0.5) * strength`
- `absorbency = 0.5 + (rawAbsorbency - 0.5) * strength`
- `tooth = rawTooth * strength`
- `weave = rawWeave * strength`

A `surfaceStrength` of 0 yields all-neutral values with `present: true`.

## Legacy Height-Map Compatibility

Legacy watercolor paper textures pack identical height data into all four RGBA
channels. The registry automatically detects this as `legacy-height` encoding.
The sampler maps R → height, sets absorbency to 0.5, and tooth/weave to 0.

## Sampling Coordinates

Coordinates are in **document space**. The sampler applies `surfaceScale`,
`surfaceRotation`, and periodic wrapping internally.

## Relationship to Other Systems

- **Brush texture** is coverage only — distinct from substrate sampling.
- **Visual substrate rendering** (GPU) is separate from CPU sampling.
- Only **procedural surfaces** expose CPU pixel data for sampling. Image-based
  surfaces cannot be read back without a GPU readback path.
