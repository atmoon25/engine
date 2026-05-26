# PR 108 — Chunk 1: Substrate Type Definitions

## Spec

Create `packages/core/src/types/substrate.ts` with all substrate type interfaces and preset ID constants.

### Types to define:

1. **`SubstrateChannelConfig`** — Per-channel noise generation parameters
   - `octaves: number` (3-6)
   - `frequencyBase: number` (1.0-8.0)
   - `persistence: number` (0.4-0.7)
   - `lacunarity: number` (1.8-2.3)
   - `domainRotation: number` (radians per octave, for anti-tiling)
   - `contrast: number` (0.0-1.0)
   - `offset: number` (-0.5 to 0.5)

2. **`SubstrateVisualParams`** — Visual appearance of blank substrate
   - `baseColor: [number, number, number]` (RGB 0-1)
   - `heightStrength: number` (0.0-1.0)
   - `fiberScale: number` (1.0-10.0)
   - `fiberDirection: number | null` (null = isotropic, else radians)
   - `fiberStrength: number` (0.0-1.0)
   - `warmth: number` (0.0-1.0, color temperature shift)

3. **`SubstrateDefinition`** — Complete substrate preset definition
   - `id: string` (e.g. 'substrate-smooth-drawing')
   - `name: string` (e.g. 'Smooth Drawing Paper')
   - `visual: SubstrateVisualParams`
   - `channel: { height, absorbency, tooth, weave }` each with SubstrateChannelConfig
   - `tileSize: number` (generation resolution, default 1024)
   - `legacy: boolean` (true = all 4 channels identical for backward compat)

4. **Preset ID string constants** — One per preset:
   - `SUBSTRATE_SMOOTH_DRAWING = 'substrate-smooth-drawing'`
   - `SUBSTRATE_SKETCHBOOK = 'substrate-sketchbook'`
   - `SUBSTRATE_HOTPRESS_WATERCOLOR = 'substrate-hotpress-watercolor'`
   - `SUBSTRATE_COLDPRESS_WATERCOLOR = 'substrate-coldpress-watercolor'`
   - `SUBSTRATE_ROUGH_WATERCOLOR = 'substrate-rough-watercolor'`
   - `SUBSTRATE_FINE_CANVAS = 'substrate-fine-canvas'`
   - `SUBSTRATE_ILLUSTRATION_BOARD = 'substrate-illustration-board'`

5. **`SubstratePresetId`** — Union type of all 7 preset ID strings

6. **`SUBRATE_PRESET_IDS`** — Array constant of all preset IDs

### Implementation details

- All types should use `readonly` where applicable
- All numeric types are simple `number` (not branded)
- Preset ID strings match the pattern `substrate-{material-type}`
- Export everything from the file
- No implementation logic — pure types and constants

## Files to create
- `packages/core/src/types/substrate.ts`

## Test plan
- Types are compile-time validated by downstream consumption
- Constants have correct string values
- SubstratePresetId is assignable from each preset constant

## Commands to verify
```
cd packages/core && npx tsc --noEmit
```

## Acceptance criteria
- [x] SubstrateDefinition has all required fields
- [x] SubstrateChannelConfig has all required fields
- [x] SubstrateVisualParams has all required fields
- [x] Preset ID constants defined for all 7 presets
- [x] SubstratePresetId is a union type of the 7 preset ID strings
- [x] Types compile without errors
