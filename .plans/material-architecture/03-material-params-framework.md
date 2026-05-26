# 03 — Material Params Framework

> **Status**: Draft  
> **Author**: Architecture Team  
> **Date**: 2026-05-25  
> **Branch**: `watercolor-generalization-analysis`

---

## 1. Problem Statement

The engine currently has **two independent parameter resolution patterns** with no shared infrastructure:

| Aspect | `resolveWatercolorParams` | `resolveLiveMaterialParams` |
|--------|--------------------------|----------------------------|
| File | `materials/watercolor-params.ts` | `materials/live-material-params.ts` |
| Input types | `WatercolorParams` (brush) + `WatercolorLayerParams` (layer) | `Record<string, unknown>` (both) |
| Resolved type | `ResolvedWatercolorParams` | `LiveMaterialLayerParams` (misnamed — it's the resolved bag) |
| Layer exclusivity | Explicit list of layer-only fields, separate merge | Spread merge (layer then brush); no exclusivity concept |
| Validation | `isFinite` checks, `pickNumber`/`pickString` | `clamp01`, `numberParam`/`stringParam`/`boolParam` |
| Family branching | N/A (watercolor only) | `family === 'oil'` vs `'acrylic'` inline in defaults |
| Defaults | Single `WATERCOLOR_DEFAULTS` constant | Inline object literal in resolver body |

Adding a new material family (e.g. `'ink'`, `'marker'`, or a future real `'oil'` with GPU support) requires duplicating the entire pattern. The two existing implementations already drift in edge-case handling (NaN checks, layer-exclusivity, clamping strategy).

**Goal**: A single, type-safe, schema-driven framework that every material family plugs into. One resolution engine, family-specific schemas.

---

## 2. Design Constraints & Non-Goals

### Constraints

1. **Backward compatibility**: Existing `resolveWatercolorParams` and `resolveLiveMaterialParams` call sites must continue to work with minimal mechanical changes. The new framework should *wrap* the old resolvers initially, then absorb them.
2. **Zero-overhead at runtime when no material family is involved**: Classic `paint_raster` strokes must not allocate or dispatch through the framework.
3. **Lazy, stable resolution**: Resolved once at stroke begin (`onStrokeBegin`), cached for the stroke's lifetime. No re-resolution during `appendInput` or `onTick`.
4. **TypeScript type-safety**: A consumer of `acrylic` params must NOT be able to access `.edgeDarkening`. A consumer of `watercolor` params must NOT be able to access `.setSpeed`. Discriminated unions at the type level.
5. **Validation is mandatory**: Every resolver must clamp to [0,1] by default, reject NaN/Infinity, and validate string enums against the family's schema.

### Non-Goals

- This framework does NOT own material *state* (tile data, pigmentLoad accumulation, wetnessMax). That remains in `WetLayerState` / `MaterialLayerState`.
- This framework does NOT own the renderer-visible param shapes (`WetSplatCommand` fields, shader uniforms). Those are downstream consumers of resolved params.
- This framework does NOT define how params are authored by the host (UI sliders, preset files). It defines the contract between authoring and consumption.

---

## 3. Architecture Overview

```
┌─────────────────────────────────────────────────────┐
│                  Host / Preset Files                │
│  Brush: { material: { family: 'watercolor',         │
│            params: { pigmentLoad: 0.8, ... } } }    │
│  Layer: { materialParams: { paperId: 'rough', ... }}│
└──────────────┬──────────────────────────┬───────────┘
               │ brush params             │ layer params
               ▼                          ▼
┌─────────────────────────────────────────────────────┐
│              ModuleRegistry dispatches               │
│         onStrokeBegin → family's resolver            │
│                                                      │
│   family === 'watercolor' → Resolver<Watercolor>     │
│   family === 'acrylic'    → Resolver<Acrylic>        │
│   family === 'oil'        → Resolver<Oil>            │
└──────────────────────┬──────────────────────────────┘
                       │ resolved bag (immutable)
                       ▼
┌─────────────────────────────────────────────────────┐
│              StrokeCachedResolvedParams              │
│  • cached on WetLayerState / LiveMaterialStrokeRuntime│
│  • read by renderer (drawStamps, depositWetSplat)    │
│  • read by onTick (dryingRate, wetness, etc.)        │
└─────────────────────────────────────────────────────┘
```

### Resolution Precedence (Canonical)

```
family defaults < layer params < brush params
     (lowest)          ▲                (highest)
                       │
             Layer-exclusive fields
             STOP here — brush cannot override
```

Layer-exclusive fields (paper identity, absorbency, initialWetness, pigmentDensity) are resolved from layer params only. Brush params for those keys are silently ignored. This prevents a brush change from recolorizing or re-papering existing canvas content.

Brush-overridable fields use the priority: `brush ?? layer ?? default`.

---

## 4. Core Types

### 4.1 MaterialFamilyDiscriminated Resolved Types

```typescript
// === packages/core/src/types/material-params.ts ===

import type { MaterialFamily } from './layer.js'
import type { PigmentPresetId } from './wet-sim.js'

// ── Shared base: every resolved param bag carries these ──

export type ResolvedMaterialParamsBase = {
  /** The family discriminator — enables type-narrowing */
  readonly family: MaterialFamily
  /** Pigment load (0..1), the most commonly tweaked knob across families */
  readonly pigmentLoad: number
}

// ── Family-specific extensions ──

export type ResolvedWatercolorParams = ResolvedMaterialParamsBase & {
  readonly family: 'watercolor'
  readonly flow: number
  readonly wetness: number
  readonly pigmentDensity: number
  readonly dilution: number
  readonly bleed: number
  readonly edgeDarkening: number
  readonly dryingRate: number
  readonly backrunStrength: number
  readonly rewetting: number
  readonly pickup: number
  readonly depositRate: number
  readonly paperGrainStrength: number
  readonly pigmentStaining: number
  readonly pigmentKS: PigmentPresetId
  readonly capillaryRadius: number
  readonly rimIntensity: number
  readonly rimWidth: number
  readonly paperTooth: number
  readonly surfaceTension: number
  readonly granulation: number
  readonly cellMode: 'natural' | 'geometric'
  readonly cellThreshold: number
  readonly cellSoftness: number
  readonly cellScale: number
  readonly cellDepth: number
  // ── Layer-exclusive fields ──
  readonly absorbency: number
  readonly paperId: string
  readonly paperScale: number
  readonly initialWetness: number
}

export type ResolvedAcrylicParams = ResolvedMaterialParamsBase & {
  readonly family: 'acrylic'
  readonly flow: number
  readonly load: number
  readonly body: number
  readonly wetness: number
  readonly workability: number
  readonly tackiness: number
  readonly dryness: number
  readonly pickup: number
  readonly smear: number
  readonly blend: number
  readonly setSpeed: number
  readonly surfaceTooth: number
  readonly blender: boolean
  readonly surfaceState: string
}

export type ResolvedOilParams = ResolvedAcrylicParams & {
  readonly family: 'oil'
  // Oil shares the same fields as acrylic but with different
  // defaults and behaviour. The family discriminator is sufficient
  // for consumers to branch.
}

/**
 * Union of all resolved material param types.
 * Consumer narrows via `.family`.
 */
export type ResolvedMaterialParams =
  | ResolvedWatercolorParams
  | ResolvedAcrylicParams
  | ResolvedOilParams

// ── Helper type: extract resolved type by family ──

export type ResolvedParamsFor<F extends MaterialFamily> =
  Extract<ResolvedMaterialParams, { family: F }>
```

### 4.2 Input Types: Brush Params vs Layer Params

```typescript
// === packages/core/src/types/material-params.ts (continued) ===

/**
 * Marker interface for brush-level material params.
 * Every field is optional — the resolver supplies defaults.
 */
export type MaterialBrushParams<F extends MaterialFamily> = {
  readonly family?: F
  readonly pigmentLoad?: number
  // Family-specific fields are declared per-family
}

export type WatercolorBrushParams = MaterialBrushParams<'watercolor'> & {
  readonly flow?: number
  readonly wetness?: number
  readonly pigmentDensity?: number
  readonly dilution?: number
  readonly bleed?: number
  readonly edgeDarkening?: number
  readonly dryingRate?: number
  readonly backrunStrength?: number
  readonly rewetting?: number
  readonly pickup?: number
  readonly depositRate?: number
  readonly paperGrainStrength?: number
  readonly pigmentStaining?: number
  readonly pigmentKS?: PigmentPresetId
  readonly capillaryRadius?: number
  readonly rimIntensity?: number
  readonly rimWidth?: number
  readonly paperTooth?: number
  readonly surfaceTension?: number
  readonly granulation?: number
  readonly cellMode?: 'natural' | 'geometric'
  readonly cellThreshold?: number
  readonly cellSoftness?: number
  readonly cellScale?: number
  readonly cellDepth?: number
}

export type AcrylicBrushParams = MaterialBrushParams<'acrylic'> & {
  readonly flow?: number
  readonly load?: number
  readonly body?: number
  readonly wetness?: number
  readonly workability?: number
  readonly tackiness?: number
  readonly dryness?: number
  readonly pickup?: number
  readonly smear?: number
  readonly blend?: number
  readonly setSpeed?: number
  readonly surfaceTooth?: number
  readonly blender?: boolean
  readonly surfaceState?: string
}

export type OilBrushParams = MaterialBrushParams<'oil'> & {
  // Same fields as AcrylicBrushParams
  readonly flow?: number
  readonly load?: number
  readonly body?: number
  readonly wetness?: number
  readonly workability?: number
  readonly tackiness?: number
  readonly dryness?: number
  readonly pickup?: number
  readonly smear?: number
  readonly blend?: number
  readonly setSpeed?: number
  readonly surfaceTooth?: number
  readonly blender?: boolean
  readonly surfaceState?: string
}

/**
 * Layer-level material params.
 * Layer-exclusive fields go here and are NOT overridable by brush.
 * Brush-overridable fields MAY appear here as layer-scope defaults.
 */
export type WatercolorLayerParams = {
  readonly family?: 'watercolor'
  // ── Layer-exclusive ──
  readonly absorbency?: number
  readonly paperId?: string
  readonly paperScale?: number
  readonly initialWetness?: number
  // ── Brush-overridable (layer-scope defaults) ──
  readonly pigmentDensity?: number
  readonly paperGrainStrength?: number
  readonly paperTooth?: number
  readonly granulation?: number
}

export type AcrylicLayerParams = {
  readonly family?: 'acrylic'
  // No layer-exclusive fields currently; reserved for future use.
  // Brush-overridable defaults at layer scope:
  readonly load?: number
  readonly body?: number
  readonly setSpeed?: number
  readonly surfaceTooth?: number
}

export type OilLayerParams = AcrylicLayerParams & {
  readonly family?: 'oil'
}

export type MaterialLayerParams =
  | WatercolorLayerParams
  | AcrylicLayerParams
  | OilLayerParams
```

### 4.3 Why Discriminated Families at the Type Level

The `family` discriminator on every resolved bag achieves two things:

1. **Type narrowing at consumption sites**:
   ```typescript
   // Before: runtime checks + casts
   if (params.family === 'watercolor') {
     renderer.tickWetSimulation(layerId, dtMs, params as ResolvedWatercolorParams)
   }

   // After: automatic narrowing
   function tick(layerId: LayerId, dtMs: number, params: ResolvedMaterialParams) {
     if (params.family === 'watercolor') {
       // TypeScript knows params is ResolvedWatercolorParams here
       renderer.tickWetSimulation(layerId, dtMs, params)
     }
   }
   ```

2. **Schema-driven dispatch**: The registry maps `MaterialFamily → Resolver<F>` using a mapped type:
   ```typescript
   type ResolverMap = {
     [F in MaterialFamily]: MaterialParamResolver<F>
   }
   ```

### 4.4 Migration Path for Existing Types

The existing `ResolvedWatercolorParams` in `wet-sim.ts` becomes a **type alias** pointing at the new discriminated type:

```typescript
// packages/core/src/types/wet-sim.ts
// No duplication — re-export from material-params
export type { ResolvedWatercolorParams } from './material-params.js'
```

The old `ResolvedWatercolorParams` was `Required<WatercolorParams> & { absorbency, paperId, paperScale, initialWetness }` — the new discriminated type is equivalent but with `family` added.

The old `LiveMaterialLayerParams` in `live-material-params.ts` is deprecated:
```typescript
// packages/core/src/materials/live-material-params.ts
/** @deprecated Use ResolvedAcrylicParams or ResolvedOilParams */
export type LiveMaterialLayerParams = ResolvedAcrylicParams
```

---

## 5. Schema Declaration

The core of the framework is a **field descriptor map** per family. Each field declares its type, default, validation rules, and override policy.

### 5.1 FieldDescriptor Type

```typescript
// === packages/core/src/materials/param-schema.ts ===

export type FieldType = 'number' | 'string' | 'boolean' | 'enum'

export type NumberFieldConstraints = {
  readonly min: number
  readonly max: number
  readonly clamp: boolean       // clamp to [min, max] on resolution
  readonly rejectNan: boolean   // reject NaN/Infinity → fallback to default
}

export type StringFieldConstraints = {
  readonly minLength: number
  readonly maxLength: number
}

export type EnumFieldConstraints = {
  readonly validValues: readonly string[]
}

export type FieldDescriptor<
  T extends FieldType = FieldType,
> = {
  readonly key: string
  readonly type: T
  readonly default: unknown
  readonly layerExclusive: boolean  // true = brush cannot override
  readonly description: string
} & (T extends 'number' ? { readonly constraints: NumberFieldConstraints }
   : T extends 'string' ? { readonly constraints: StringFieldConstraints }
   : T extends 'enum'   ? { readonly constraints: EnumFieldConstraints }
   : {})

export type MaterialParamSchema = {
  readonly family: MaterialFamily
  readonly fields: readonly FieldDescriptor[]
}
```

### 5.2 Concrete Schemas

```typescript
// === packages/core/src/materials/schemas/watercolor-schema.ts ===

export const WATERCOLOR_SCHEMA: MaterialParamSchema = {
  family: 'watercolor',
  fields: [
    // Shared base field
    {
      key: 'pigmentLoad',
      type: 'number',
      default: 0.6,
      layerExclusive: false,
      description: 'Pigment load (0..1)',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    // Per-stroke fields
    {
      key: 'flow',
      type: 'number',
      default: 0.7,
      layerExclusive: false,
      description: 'Water volume multiplier per stamp',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'wetness',
      type: 'number',
      default: 0.8,
      layerExclusive: false,
      description: 'Paper moisture content (0..1)',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    // ... (all other watercolor fields, same pattern)
    {
      key: 'cellMode',
      type: 'enum',
      default: 'natural',
      layerExclusive: false,
      description: 'Wet/dry boundary shaping mode',
      constraints: { validValues: ['natural', 'geometric'] },
    },
    // Layer-exclusive fields
    {
      key: 'absorbency',
      type: 'number',
      default: 0.5,
      layerExclusive: true,
      description: 'Paper absorbency (layer-scope)',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'paperId',
      type: 'string',
      default: 'cold-press-140',
      layerExclusive: true,
      description: 'Paper texture registry key (layer-scope)',
      constraints: { minLength: 1, maxLength: 64 },
    },
    {
      key: 'paperScale',
      type: 'number',
      default: 1.0,
      layerExclusive: true,
      description: 'Paper texture scale (layer-scope)',
      constraints: { min: 0.01, max: 10, clamp: true, rejectNan: true },
    },
  ],
}
```

```typescript
// === packages/core/src/materials/schemas/acrylic-schema.ts ===

export const ACRYLIC_SCHEMA: MaterialParamSchema = {
  family: 'acrylic',
  fields: [
    {
      key: 'pigmentLoad',
      type: 'number',
      default: 0.62,
      layerExclusive: false,
      description: 'Pigment load (0..1)',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'flow',
      type: 'number',
      default: 0.56,
      layerExclusive: false,
      description: 'Flow / dilution',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'load',
      type: 'number',
      default: 0.62,
      layerExclusive: false,
      description: 'Paint load on brush tip',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'body',
      type: 'number',
      default: 0.55,
      layerExclusive: false,
      description: 'Paint body / thickness',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'wetness',
      type: 'number',
      default: 0.68,
      layerExclusive: false,
      description: 'Wetness of deposited paint',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'workability',
      type: 'number',
      default: 0.58,
      layerExclusive: false,
      description: 'How easy it is to blend/move paint',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'tackiness',
      type: 'number',
      default: 0.12,
      layerExclusive: false,
      description: 'Stickiness of drying paint',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'dryness',
      type: 'number',
      default: 0.05,
      layerExclusive: false,
      description: 'How dry the deposited paint is',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'pickup',
      type: 'number',
      default: 0.18,
      layerExclusive: false,
      description: 'Amount of paint picked up from canvas',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'smear',
      type: 'number',
      default: 0.18,
      layerExclusive: false,
      description: 'How much paint smears on contact',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'blend',
      type: 'number',
      default: 0.28,
      layerExclusive: false,
      description: 'Blending factor',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'setSpeed',
      type: 'number',
      default: 0.58,
      layerExclusive: false,
      description: 'How fast paint dries/sets',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'surfaceTooth',
      type: 'number',
      default: 0.5,
      layerExclusive: false,
      description: 'Surface roughness / tooth',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true },
    },
    {
      key: 'blender',
      type: 'boolean',
      default: false,
      layerExclusive: false,
      description: 'Blender mode (no pigment deposit)',
    },
    {
      key: 'surfaceState',
      type: 'string',
      default: 'wet',
      layerExclusive: false,
      description: 'Surface state descriptor',
      constraints: { minLength: 1, maxLength: 32 },
    },
  ],
}
```

### 5.3 Schema Registry

```typescript
// === packages/core/src/materials/schema-registry.ts ===

import type { MaterialFamily } from '../types/layer.js'
import type { MaterialParamSchema } from './param-schema.js'
import { WATERCOLOR_SCHEMA } from './schemas/watercolor-schema.js'
import { ACRYLIC_SCHEMA } from './schemas/acrylic-schema.js'
import { OIL_SCHEMA } from './schemas/oil-schema.js'

const SCHEMAS = new Map<MaterialFamily, MaterialParamSchema>([
  ['watercolor', WATERCOLOR_SCHEMA],
  ['acrylic',    ACRYLIC_SCHEMA],
  ['oil',        OIL_SCHEMA],
])

export const getSchema = (family: MaterialFamily): MaterialParamSchema => {
  const schema = SCHEMAS.get(family)
  if (!schema) {
    throw new TypeError(`Unknown material family: '${family}'`)
  }
  return schema
}

export const registerSchema = (schema: MaterialParamSchema): void => {
  if (SCHEMAS.has(schema.family)) {
    throw new Error(`Schema for '${schema.family}' already registered`)
  }
  SCHEMAS.set(schema.family, schema)
}

/**
 * List all families with registered schemas.
 */
export const registeredMaterialFamilies = (): readonly MaterialFamily[] =>
  Array.from(SCHEMAS.keys())
```

---

## 6. Resolver Factory Pattern

### 6.1 ParamReader Utility

Replace the ad-hoc `pickNumber`/`numberParam` helpers with a schema-aware reader:

```typescript
// === packages/core/src/materials/param-reader.ts ===

import type { FieldDescriptor, NumberFieldConstraints } from './param-schema.js'

export type ParamBag = Readonly<Record<string, unknown>>

const isRecord = (v: unknown): v is ParamBag =>
  typeof v === 'object' && v !== null

export const normalizeBag = (v: unknown): ParamBag =>
  isRecord(v) ? v : {}

const readNumber = (
  bag: ParamBag,
  key: string,
  constraints: NumberFieldConstraints,
): number | undefined => {
  const v = bag[key]
  if (typeof v !== 'number') return undefined
  if (constraints.rejectNan && !Number.isFinite(v)) return undefined
  if (constraints.clamp) {
    return v < constraints.min ? constraints.min
         : v > constraints.max ? constraints.max
         : v
  }
  return v
}

const readString = (
  bag: ParamBag,
  key: string,
  constraints: { minLength: number; maxLength: number },
): string | undefined => {
  const v = bag[key]
  if (typeof v !== 'string' || v.length < constraints.minLength) return undefined
  return v
}

const readBoolean = (bag: ParamBag, key: string): boolean | undefined => {
  const v = bag[key]
  return typeof v === 'boolean' ? v : undefined
}

const readEnum = (
  bag: ParamBag,
  key: string,
  validValues: readonly string[],
): string | undefined => {
  const v = bag[key]
  if (typeof v !== 'string') return undefined
  return validValues.includes(v) ? v : undefined
}

export type FieldReader = {
  readonly schema: FieldDescriptor
  read: (brushBag: ParamBag, layerBag: ParamBag) => unknown
}

export const createFieldReader = (desc: FieldDescriptor): FieldReader => {
  switch (desc.type) {
    case 'number': {
      const constraints = desc.constraints as NumberFieldConstraints
      return {
        schema: desc,
        read(brushBag, layerBag) {
          const v = desc.layerExclusive
            ? readNumber(layerBag, desc.key, constraints)
            : readNumber(brushBag, desc.key, constraints)
              ?? readNumber(layerBag, desc.key, constraints)
          return v !== undefined ? v : desc.default
        },
      }
    }
    case 'string': {
      const constraints = desc.constraints as { minLength: number; maxLength: number }
      return {
        schema: desc,
        read(brushBag, layerBag) {
          const v = desc.layerExclusive
            ? readString(layerBag, desc.key, constraints)
            : readString(brushBag, desc.key, constraints)
              ?? readString(layerBag, desc.key, constraints)
          return v !== undefined ? v : desc.default
        },
      }
    }
    case 'boolean': {
      return {
        schema: desc,
        read(brushBag, layerBag) {
          const v = desc.layerExclusive
            ? readBoolean(layerBag, desc.key)
            : readBoolean(brushBag, desc.key) ?? readBoolean(layerBag, desc.key)
          return v !== undefined ? v : desc.default
        },
      }
    }
    case 'enum': {
      const constraints = desc.constraints as { validValues: readonly string[] }
      return {
        schema: desc,
        read(brushBag, layerBag) {
          const v = desc.layerExclusive
            ? readEnum(layerBag, desc.key, constraints.validValues)
            : readEnum(brushBag, desc.key, constraints.validValues)
              ?? readEnum(layerBag, desc.key, constraints.validValues)
          return v !== undefined ? v : desc.default
        },
      }
    }
  }
}
```

### 6.2 Resolver Factory

```typescript
// === packages/core/src/materials/param-resolver.ts ===

import type { MaterialFamily } from '../types/layer.js'
import type { ResolvedMaterialParams, ResolvedParamsFor } from '../types/material-params.js'
import { getSchema } from './schema-registry.js'
import { createFieldReader, normalizeBag, type ParamBag } from './param-reader.js'

/**
 * A configured resolver for a specific material family.
 * Created once per family via `createResolver`.
 */
export type MaterialParamResolver<F extends MaterialFamily> = {
  readonly family: F
  readonly resolve: (
    brushParams: ParamBag | undefined,
    layerParams: ParamBag | undefined,
  ) => ResolvedParamsFor<F>
}

const resolverCache = new Map<MaterialFamily, MaterialParamResolver<MaterialFamily>>()

/**
 * Get or create a resolver for the given family.
 * Resolvers are stateless singletons — safe to share across modules.
 */
export const getResolver = <F extends MaterialFamily>(
  family: F,
): MaterialParamResolver<F> => {
  let r = resolverCache.get(family) as MaterialParamResolver<F> | undefined
  if (!r) {
    r = createResolver(family)
    resolverCache.set(family, r)
  }
  return r
}

const createResolver = <F extends MaterialFamily>(
  family: F,
): MaterialParamResolver<F> => {
  const schema = getSchema(family)
  const readers = schema.fields.map(createFieldReader)

  const resolve = (
    brushRaw: ParamBag | undefined,
    layerRaw: ParamBag | undefined,
  ): ResolvedParamsFor<F> => {
    const brushBag = normalizeBag(brushRaw)
    const layerBag = normalizeBag(layerRaw)

    const out: Record<string, unknown> = {}
    for (const reader of readers) {
      out[reader.schema.key] = reader.read(brushBag, layerBag)
    }

    // Inject the discriminator
    out.family = family

    return out as ResolvedParamsFor<F>
  }

  return { family, resolve }
}
```

### 6.3 Usage at Call Sites

```typescript
// === packages/core/src/modules/wet-simulation-module.ts (onStrokeBegin) ===

import { getResolver } from '../materials/param-resolver.js'

onStrokeBegin(session: StrokeSession): ModuleResult {
  const cfg = session.config
  const brush = cfg.brush
  const material = brush.material
  if (!material || material.family !== 'watercolor') return moduleOk()

  const resolver = getResolver('watercolor')
  const resolved = resolver.resolve(
    material.params,
    layerState.layerParams,
  )
  // resolved type is narrowed to ResolvedWatercolorParams
  // because resolver.family === 'watercolor'
  layerState.resolvedParams = resolved
  // ...
}
```

```typescript
// === packages/core/src/materials/live-material-stroke.ts (createLiveMaterialStrokeRuntime) ===

import { getResolver } from '../materials/param-resolver.js'

export const createLiveMaterialStrokeRuntime = (
  session: StrokeSession,
  layerState: MaterialLayerState,
  documentSize: Size,
): LiveMaterialStrokeRuntime | null => {
  const family = layerState.family
  if (family === 'watercolor' || family === 'smudge') return null

  const resolver = getResolver(family)
  const params = resolver.resolve(
    session.config.brush.material?.params,
    layerState.params,
  )

  return {
    strokeId: session.id,
    layerId: session.config.targetLayerId,
    family,
    params,            // ResolvedAcrylicParams | ResolvedOilParams
    // ...
  }
}
```

---

## 7. Module Registry Dispatch

The module registry dispatches resolution to the correct family resolver. This happens once at `onStrokeBegin`.

```typescript
// === packages/core/src/registry/param-dispatch.ts ===

import type { ModuleContext } from '../types/module.js'
import type { LockedStrokeConfig } from '../types/stroke.js'
import type { ResolvedMaterialParams } from '../types/material-params.js'
import { getResolver } from '../materials/param-resolver.js'

/**
 * Resolve material params for a stroke at begin time.
 * Called by the module registry's onStrokeBegin dispatch before
 * any per-stroke state is allocated.
 *
 * Returns null when the brush has no material family (non-material stroke).
 */
export const resolveStrokeMaterialParams = (
  config: LockedStrokeConfig,
  layerParams: Readonly<Record<string, unknown>> | undefined,
): ResolvedMaterialParams | null => {
  const family = config.brush.material?.family
  if (!family) return null  // classic paint_raster stroke

  const resolver = getResolver(family)
  return resolver.resolve(config.brush.material?.params, layerParams)
}
```

The module registry does NOT need to know about individual families. It delegates to `getResolver(family)`.

```typescript
// === packages/core/src/modules/wet-simulation-module.ts ===

onStrokeBegin(session: StrokeSession): ModuleResult {
  const cfg = session.config
  const material = cfg.brush.material
  if (!material) return moduleOk()

  // Let the dispatch handle family selection
  const resolved = resolveStrokeMaterialParams(cfg, layerState.layerParams)
  if (!resolved || resolved.family !== 'watercolor') return moduleOk()
  // TypeScript narrows resolved to ResolvedWatercolorParams here
  // ...
}
```

---

## 8. Validation Strategy

### 8.1 Per-Field Validation at Resolution Time

Validation happens inside `createFieldReader` → `readNumber`/`readString`/`readBoolean`/`readEnum`. Each returns `undefined` when the value is invalid, causing the default to be used.

Key rules:
- **NaN/Infinity rejection**: `number` fields with `rejectNan: true` check `Number.isFinite(v)`. Default is used when NaN is encountered.
- **Range clamping**: `number` fields with `clamp: true` clamp to `[min, max]`. This is preferred over returning `undefined` because a user slider at 0.97 should not silently jump to 0.5 default — it should stay at the clamped value.
- **Enum validation**: string enum values not in `validValues` fall back to default, with a development-mode warning.
- **Empty string rejection**: `string` fields with `minLength: 1` reject empty strings.

### 8.2 Development-Time Warnings

```typescript
// === packages/core/src/materials/param-reader.ts ===

const DEV = typeof process !== 'undefined'
  && process.env?.NODE_ENV !== 'production'

const warnOnce = (() => {
  const seen = new Set<string>()
  return (msg: string): void => {
    if (!DEV) return
    if (seen.has(msg)) return
    seen.add(msg)
    console.warn(`[material-params] ${msg}`)
  }
})()

// Inside readEnum:
const v = bag[key]
if (typeof v === 'string' && !validValues.includes(v)) {
  warnOnce(
    `Invalid enum value '${v}' for field '${key}'. `
    + `Expected one of: [${validValues.join(', ')}]. Falling back to default.`
  )
  return undefined
}
```

### 8.3 Integration with Existing Validation

The existing `resolveWatercolorParams` function has a manual validation step that the framework absorbs:

```typescript
// Old: manual pickNumber with isFinite check
const v = pickNumber(b, key)
if (v !== undefined) out[k] = v

// New: schema-driven, equivalent logic
const reader = createFieldReader(fieldDescriptor)
out[key] = reader.read(brushBag, layerBag)
```

The old `clamp01` used in `live-material-params.ts` is replaced by the schema's `constraints: { min: 0, max: 1, clamp: true }`.

---

## 9. Backward Compatibility

### 9.1 Adapter Pattern for Existing Functions

The existing `resolveWatercolorParams` and `resolveLiveMaterialParams` are preserved as **thin wrappers** around the new framework:

```typescript
// === packages/core/src/materials/watercolor-params.ts ===

import { getResolver } from './param-resolver.js'
import type { ResolvedWatercolorParams } from '../types/wet-sim.js'

/** @deprecated Use getResolver('watercolor').resolve(brushParams, layerParams) */
export const resolveWatercolorParams = (
  brushParams: WatercolorParams | Readonly<Record<string, unknown>> | undefined,
  layerParams: WatercolorLayerParams | Readonly<Record<string, unknown>> | undefined,
): ResolvedWatercolorParams => {
  const resolver = getResolver('watercolor')
  return resolver.resolve(
    brushParams as Readonly<Record<string, unknown>> | undefined,
    layerParams as Readonly<Record<string, unknown>> | undefined,
  )
}
```

```typescript
// === packages/core/src/materials/live-material-params.ts ===

import { getResolver } from './param-resolver.js'
import type { LiveMaterialLayerParams } from './live-material-params.js'

/** @deprecated Use getResolver(family).resolve(brushParams, layerParams) */
export const resolveLiveMaterialParams = (
  family: LiveMaterialFamily,
  brushParams?: Readonly<Record<string, unknown>>,
  layerParams?: Readonly<Record<string, unknown>>,
): LiveMaterialLayerParams => {
  const resolver = getResolver(family)
  return resolver.resolve(brushParams, layerParams) as unknown as LiveMaterialLayerParams
}
```

### 9.2 Migration Timeline

1. **Phase 1 (this PR)**: Introduce the framework alongside existing resolvers. No call site changes.
2. **Phase 2**: Migrate internal call sites (wet-simulation-module, live-material-stroke, stroke-ops) to use `getResolver` directly.
3. **Phase 3**: Deprecate old resolver functions. Host code gets a migration guide.
4. **Phase 4**: Remove old resolvers.

---

## 10. Layer-Exclusive Fields: Design Rationale

### 10.1 Why Layer-Exclusive Exists

Certain material properties describe the *canvas*, not the *brush*:

- `paperId` — which paper texture the layer uses. Changing the brush should not swap the paper under existing pigment.
- `absorbency` — how thirsty the paper is. Layer-scope constant.
- `paperScale` — texture tiling scale. Changing brushes should not re-tile existing deposits.
- `initialWetness` — pre-wetted paper state at layer creation.

Watercolor already treats these as layer-exclusive. Acrylic/oil currently have no layer-exclusive fields, but the schema reserves the mechanism for future use (e.g., a future `canvaseToothId` for oil).

### 10.2 Schema Annotation

```typescript
// In the schema:
{
  key: 'absorbency',
  layerExclusive: true,    // ← field descriptor marks this
  // ...
}
```

The `createFieldReader` for a layer-exclusive field only reads from `layerBag`, never from `brushBag`:

```typescript
read(brushBag, layerBag) {
  // layerExclusive: true → brushBag is IGNORED
  return readNumber(layerBag, desc.key, constraints) ?? desc.default
}
```

### 10.3 Visual Precedent

The layer `materialParams` object is authored once (when the layer is created or when the user changes the paper). The brush `material.params` object is authored per-brush. The two concerns are orthogonal:

```
Layer materialParams (sheet-scope):
  { paperId: 'rough', absorbency: 0.6, paperScale: 1.5,
    pigmentDensity: 0.8 }   ← pigmentDensity is brush-overridable layer default

Brush material.params (per-stroke):
  { pigmentLoad: 0.9, flow: 0.8, pigmentDensity: 0.3 }  ← overrides layer's
```

---

## 11. Type Safety Patterns

### 11.1 Branded Types for Param Bags

To prevent accidental mixing of brush params and layer params at the type level:

```typescript
// === packages/core/src/types/material-params.ts ===

declare const BRAND_BRUSH_PARAMS: unique symbol
declare const BRAND_LAYER_PARAMS: unique symbol
declare const BRAND_RESOLVED_PARAMS: unique symbol

export type BrushParamBag<F extends MaterialFamily = MaterialFamily> =
  Readonly<Record<string, unknown>> & { readonly [BRAND_BRUSH_PARAMS]: F }

export type LayerParamBag<F extends MaterialFamily = MaterialFamily> =
  Readonly<Record<string, unknown>> & { readonly [BRAND_LAYER_PARAMS]: F }

export type ResolvedParamBag<F extends MaterialFamily = MaterialFamily> =
  ResolvedParamsFor<F> & { readonly [BRAND_RESOLVED_PARAMS]: F }
```

In practice this may be too strict for the current codebase where raw objects flow from JSON deserialization. A lighter-weight approach:

```typescript
// Use nominal typing via intersection with a phantom type field
// that only exists at compile time.
export type BrushParams<F extends MaterialFamily> =
  Readonly<Record<string, unknown>> & { __brushFamily?: F }

export type LayerParams<F extends MaterialFamily> =
  Readonly<Record<string, unknown>> & { __layerFamily?: F }
```

**Recommendation**: Start without branded types. The `family` discriminator on the resolved bag is sufficient for type safety at consumption sites. Branded inputs add complexity without catching real bugs in a JS-interop-heavy engine. Revisit if we see production bugs that brands would have caught.

### 11.2 Discriminated Union Dispatch Pattern

```typescript
// === packages/core/src/types/material-params.ts ===

// Mapped type: for each family, extract the resolved type
export type FamilyParamMap = {
  [F in MaterialFamily]: {
    brush: BrushParamBag<F>     // input shape
    layer: LayerParamBag<F>     // input shape
    resolved: ResolvedParamBag<F>  // output shape
  }
}

// Type-level function: given a family, get the resolved type
export type ResolvedOf<F extends MaterialFamily> =
  FamilyParamMap[F]['resolved']
```

### 11.3 Schema-Driven Type Generation

The schema definitions can drive type generation via TypeScript mapped types:

```typescript
// === packages/core/src/materials/param-schema.ts ===

type SchemaToResolvedType<S extends MaterialParamSchema> = {
  [F in S['fields'][number] as F['key']]:
    F['type'] extends 'number' ? number
    : F['type'] extends 'string' ? string
    : F['type'] extends 'boolean' ? boolean
    : F['type'] extends 'enum' ? F['constraints']['validValues'][number]
    : never
} & { readonly family: S['family'] }

// Usage:
type AutoResolvedWatercolor = SchemaToResolvedType<typeof WATERCOLOR_SCHEMA>
// Produces the equivalent of ResolvedWatercolorParams automatically
```

This ensures the TypeScript type and the runtime schema are always in sync. If a field is added to the schema but not reflected in the hand-written type, `SchemaToResolvedType` catches it.

**Recommendation**: Use `SchemaToResolvedType` for the canonical resolved type in Phase 2, after migration. For Phase 1, keep explicit hand-written types and add a compile-time assertion:

```typescript
// === types/material-params.test.ts (compile-time check) ===
type _AssertWatercolorParamsEqual<
  // If these types are not identical, the build produces a type error.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _A extends keyof ResolvedWatercolorParams,
  _B extends keyof SchemaToResolvedType<typeof WATERCOLOR_SCHEMA>,
> = true
```

---

## 12. Lazy / Stable Resolution Contract

### 12.1 Contract

```
┌──────────────────────────────────────────────┐
│                Stroke Lifecycle              │
├──────────────────────────────────────────────┤
│  1. beginStrokeOp                            │
│     ├── lockStrokeConfig() → LockedStrokeCfg │
│     ├── onStrokeBegin → resolver.resolve()   │
│     │   └── result CACHED per stroke         │
│     └── first stamps drawn                   │
│                                              │
│  2. appendInputOp (repeated)                 │
│     └── reads cached params, NEVER re-resolve│
│                                              │
│  3. finalizeStrokeOp                         │
│     └── reads cached params                  │
│                                              │
│  4. onTick (repeated, after finalize)        │
│     └── reads layerState.resolvedParams      │
│         (updated to last stroke's resolution) │
└──────────────────────────────────────────────┘
```

### 12.2 Cache Location

The resolved bag is cached per-stroke on `WetStrokeState.resolvedParams` (watercolor) or `LiveMaterialStrokeRuntime.params` (acrylic/oil).

For the `onTick` path, the layer's `WetLayerState.resolvedParams` is updated to the last stroke's resolved bag. This means the drying simulation uses the same physical knobs the most recent stroke was painted with.

### 12.3 Preventing Brush-Param Leakage

**Prior bug** (documented in wet-simulation-module.ts line 197-202): The engine was using `layerState.resolvedParams` as the layer input for the next stroke's resolution. If the previous stroke's brush set `pigmentLoad: 0.9`, and the next stroke's brush omitted `pigmentLoad`, the resolution would inherit 0.9 from the previous resolved bag instead of falling back to the family default.

**Fix with this framework**: The resolver always receives the **raw, immutable** `layerState.layerParams` (the authored layer materialParams), not the previously resolved bag. The resolver applies defaults + layer params + brush params from scratch every time:

```typescript
// Correct:
const resolved = resolver.resolve(
  brush.material?.params,              // current brush params
  layerState.layerParams,              // raw layer params (immutable)
)
// NOT:
const resolved = resolver.resolve(
  brush.material?.params,
  layerState.resolvedParams,           // ← BUG: contains previous brush overrides
)
```

The framework enforces this by requiring both input arguments explicitly. The resolver has no state — it cannot accidentally mix cached values.

---

## 13. Code Sketch: Complete Flow

### 13.1 Schema + Resolver Setup

```typescript
// packages/core/src/materials/schemas/index.ts
export { WATERCOLOR_SCHEMA } from './watercolor-schema.js'
export { ACRYLIC_SCHEMA } from './acrylic-schema.js'
export { OIL_SCHEMA } from './oil-schema.js'
```

```typescript
// packages/core/src/materials/param-schema.ts
// (as defined in Section 5)
```

```typescript
// packages/core/src/materials/param-reader.ts
// (as defined in Section 6.1)
```

```typescript
// packages/core/src/materials/param-resolver.ts
// (as defined in Section 6.2)
```

### 13.2 Integration in Wet-Simulation Module

```typescript
// packages/core/src/modules/wet-simulation-module.ts

import { getResolver } from '../materials/param-resolver.js'
import type { ResolvedWatercolorParams } from '../types/material-params.js'

// Updated onStrokeBegin:
onStrokeBegin(session: StrokeSession): ModuleResult {
  const cfg = session.config
  const material = cfg.brush.material
  if (!material || material.family !== 'watercolor') return moduleOk()

  const layerState = layerStates.get(cfg.targetLayerId)
  if (!layerState) return moduleOk()

  // Use the framework resolver
  const resolver = getResolver('watercolor')
  const resolved = resolver.resolve(
    material.params,
    layerState.layerParams,
  )

  layerState.resolvedParams = resolved

  // Resolve pigment K,S (watercolor-specific — not part of param framework)
  const ks = resolveKubelkaMunk(resolved, cfg)
  strokeStates.set(session.id, {
    strokeId: session.id,
    layerId: cfg.targetLayerId,
    resolvedParams: resolved,
    ks,
    staining: ks.staining,
    granulation: ks.granulation,
  })

  return moduleOk()
}
```

### 13.3 Integration in Materials Module

```typescript
// packages/core/src/modules/materials-module.ts

import { getResolver } from '../materials/param-resolver.js'
import { isLiveMaterialFamily } from '../materials/live-material-params.js'

// Updated createLiveMaterialStrokeRuntime:
export const createLiveMaterialStrokeRuntime = (
  session: StrokeSession,
  layerState: MaterialLayerState,
  documentSize: Size,
): LiveMaterialStrokeRuntime | null => {
  const family = layerState.family
  if (!isLiveMaterialFamily(family)) return null

  const resolver = getResolver(family)
  const params = resolver.resolve(
    session.config.brush.material?.params,
    layerState.params,
  )

  return {
    strokeId: session.id,
    layerId: session.config.targetLayerId,
    family,
    params,
    cache: createStrokeCoverageCacheFromConfig(session.config, documentSize),
    documentSize,
  }
}
```

### 13.4 Integration in Stroke-Ops (beginStrokeOp validation)

```typescript
// packages/core/src/engine/operations/stroke-ops.ts

import { resolveStrokeMaterialParams } from '../../registry/param-dispatch.js'

// In beginStrokeOp, after lockStrokeConfig:
// Replace the inline resolveWatercolorParams call with the framework version
const resolvedParams = resolveStrokeMaterialParams(
  locked.value,
  (layer.kind === 'material_raster') ? layer.materialParams : undefined,
)

if (resolvedParams?.family === 'watercolor') {
  // Use resolvedParams for paper texture validation, etc.
  if (resolvedParams.paperId !== WATERCOLOR_PAPER_NONE
      && ctx.paperTextures.has(resolvedParams.paperId)
      && (resolvedParams.paperGrainStrength > 0
          || resolvedParams.paperTooth > 0
          || resolvedParams.granulation > 0)) {
    // gate check...
  }
}
```

---

## 14. Future Family: Ink (Example)

To demonstrate extensibility, here's what adding an `'ink'` family looks like:

```typescript
// packages/core/src/types/material-params.ts

export type ResolvedInkParams = ResolvedMaterialParamsBase & {
  readonly family: 'ink'
  readonly flow: number
  readonly wetness: number
  readonly bleed: number
  readonly feathering: number
  readonly dryingRate: number
  readonly waterResistance: number
  readonly nibFlex: number
  readonly capillaryAction: number
}

// packages/core/src/materials/schemas/ink-schema.ts

export const INK_SCHEMA: MaterialParamSchema = {
  family: 'ink',
  fields: [
    { key: 'pigmentLoad', type: 'number', default: 0.85, layerExclusive: false,
      description: 'Ink opacity / darkness',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true } },
    { key: 'flow', type: 'number', default: 0.6, layerExclusive: false,
      description: 'Ink flow rate from nib',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true } },
    { key: 'feathering', type: 'number', default: 0.3, layerExclusive: false,
      description: 'How much ink feathers along paper fibers',
      constraints: { min: 0, max: 1, clamp: true, rejectNan: true } },
    // ...etc
  ],
}

// packages/core/src/materials/schema-registry.ts
// Add: ['ink', INK_SCHEMA]
```

No resolver needs to be written. `getResolver('ink')` creates one automatically from the schema. Every consumer that dispatches on `family` immediately supports ink.

---

## 15. File Structure

```
packages/core/src/
├── types/
│   ├── material-params.ts          # New: discriminated types, FamilyParamMap
│   └── wet-sim.ts                  # Re-export ResolvedWatercolorParams from material-params
│
├── materials/
│   ├── param-schema.ts             # New: FieldDescriptor, MaterialParamSchema types
│   ├── param-reader.ts             # New: createFieldReader, normalizeBag
│   ├── param-resolver.ts           # New: MaterialParamResolver, getResolver, createResolver
│   ├── schema-registry.ts          # New: getSchema, registerSchema, registeredMaterialFamilies
│   ├── schemas/
│   │   ├── index.ts                # New: barrel export
│   │   ├── watercolor-schema.ts    # New: WATERCOLOR_SCHEMA
│   │   ├── acrylic-schema.ts       # New: ACRYLIC_SCHEMA
│   │   ├── oil-schema.ts           # New: OIL_SCHEMA (same fields as acrylic, different defaults)
│   │   └── ink-schema.ts           # Example for future use
│   │
│   ├── watercolor-params.ts        # Adapted: thin wrapper around getResolver
│   └── live-material-params.ts     # Adapted: thin wrapper around getResolver
│
├── engine/
│   └── operations/
│       └── stroke-ops.ts           # Updated: use resolveStrokeMaterialParams
│
├── modules/
│   ├── wet-simulation-module.ts    # Updated: use getResolver('watercolor')
│   └── materials-module.ts         # Updated: use getResolver(family)
│
└── registry/
    └── param-dispatch.ts           # New: resolveStrokeMaterialParams convenience
```

---

## 16. Open Questions & Risks

### 16.1 `smudge` Family

The `smudge` material family exists in `MaterialFamily` but has no params resolver. Smudge strokes are coverage-only (no pigment deposit). **Decision**: Smudge gets a minimal schema with only `pigmentLoad: 0` and `family: 'smudge'` — the resolver returns a bag that consumers can check but has no physical knobs.

### 16.2 Performance of createFieldReader per Resolution

`createFieldReader` iterates the schema fields and creates closures. Called once per family at first `getResolver` call. The actual `resolve` call is a tight loop over the readers — no dynamic allocations. This is **faster** than the current approach for watercolor (which creates a new object and iterates the numKeys array every call) because the reader closures are pre-compiled.

### 16.3 Schema Mutation at Runtime

The schema registry supports `registerSchema` for extensibility. However, schemas should be registered before any resolver is created. Late registration after `getResolver` has been called for a family is undefined behavior. **Mitigation**: The registry throws on late registration for an existing family, and we document that all standard schemas are registered at module init time.

### 16.4 JSON Serialization of Resolved Params

The resolved bag is a plain object — no classes, no getters. It serializes cleanly with `JSON.stringify`. The `family` discriminator is preserved, enabling round-trip for history entries.

---

## 17. Summary

| What | How |
|------|-----|
| Shared base type | `ResolvedMaterialParamsBase` with `family` discriminator |
| Family-specific extensions | `ResolvedWatercolorParams`, `ResolvedAcrylicParams`, `ResolvedOilParams` |
| Resolution precedence | `defaults < layerParams < brushParams` with layer-exclusive gating |
| Schema declaration | `MaterialParamSchema` with array of `FieldDescriptor` objects |
| Validation | Per-field via `FieldReader`: NaN check, range clamp, enum validation |
| Resolver pattern | Stateless singleton per family, created lazily via `getResolver(family)` |
| Type-safety | Discriminated union narrowed via `.family`, schema-driven type generation |
| Module dispatch | `resolveStrokeMaterialParams(config, layerParams)` → dispatches by `material.family` |
| Backward compat | Old resolver functions become thin wrappers around new framework |
| Extensibility | New family = new schema + register + add to union type; no resolver code needed |
