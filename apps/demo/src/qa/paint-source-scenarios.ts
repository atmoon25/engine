/**
 * Registry + runner for the PaintSource QA harness.
 *
 * Each registered entry pairs a static {@link PaintSourceQAScenarioMeta}
 * (id / name / category / description) with a function that runs the
 * scenario and returns a {@link PaintSourceQAScenarioResult}.
 *
 * The runner is intentionally synchronous — every scenario uses the
 * in-memory mock renderer, so there is no async I/O to await. The
 * public global wraps `runScenario` / `runAll` in promises so the
 * Codex / Playwright surface can stay async-stable if a future
 * scenario becomes async.
 */

import type {
  PaintSourceQAReport, PaintSourceQAScenarioId,
  PaintSourceQAScenarioMeta, PaintSourceQAScenarioResult,
} from './paint-source-qa-types.js'
import {
  scenario_imageTextureDocumentStroke, scenario_rainbowDocumentStroke,
  scenario_solidRedStroke, scenario_stripesDocumentStroke,
} from './scenarios/paint-source-stroke-basics.js'
import {
  scenario_documentVsStampPattern, scenario_documentVsStrokeGradient,
  scenario_stampSpaceRepeatPerDab, scenario_strokeSpacePhaseReset,
} from './scenarios/paint-source-sampling-space.js'
import {
  scenario_imageTextureDocument, scenario_imageTextureStamp,
  scenario_imageTextureStroke,
} from './scenarios/paint-source-image-texture.js'
import {
  scenario_coloringPageImageRegionBrush,
  scenario_coloringPageRainbowRegionBrush,
  scenario_coloringPageRegionBoundaryCross,
} from './scenarios/paint-source-selected-region.js'
import {
  scenario_bucketFillOutsideRegionBlocks, scenario_bucketFillRegionLockOff,
  scenario_bucketFillRegionLockOn,
} from './scenarios/paint-source-bucket-fill.js'
import {
  scenario_paintSourceStrokeCancel, scenario_regionBrushCancel,
} from './scenarios/paint-source-cancel.js'
import {
  scenario_customTipImageTextureStroke, scenario_customTipSolidStroke,
  scenario_texturedRainbowStroke, scenario_texturedRegionBrush,
} from './scenarios/paint-source-brush-assets.js'
import {
  scenario_documentTextureRainbowStroke,
  scenario_documentTextureRegionBrush,
  scenario_documentTextureTwoStrokeAlignment,
  scenario_rollingTextureRejected,
} from './scenarios/paint-source-document-texture.js'
import {
  TEXTURE_LIBRARY_SCENARIO_META,
  scenario_textureDocumentAlignment,
  scenario_texturePerStampRepeat,
  scenario_texturePerStrokeDirection,
  scenario_texturePerStrokeDivergence,
  scenario_textureRegionClipping,
  scenario_textureScaleSmallVsLarge,
  scenario_textureSolidVsRainbow,
} from './scenarios/paint-source-texture-library.js'
import {
  scenario_dynamicPaintCandyStripe, scenario_dynamicPaintDirectionalTwoTone,
  scenario_dynamicPaintEdgeHighlight,
  scenario_dynamicPaintFireTrail, scenario_dynamicPaintOceanTrail,
  scenario_dynamicPaintRainbowTrail, scenario_dynamicPaintSamplingSpaceComparison,
  scenario_dynamicPaintSunsetTrail, scenario_dynamicPaintTriColorCrayon,
  scenario_dynamicPaintTwoToneMarker,
} from './scenarios/paint-source-dynamic-presets.js'

export type PaintSourceQAScenarioFn = () => PaintSourceQAScenarioResult

type RegistryEntry = PaintSourceQAScenarioMeta & {
  readonly run: PaintSourceQAScenarioFn
}

/**
 * Single source of truth for scenario metadata. The id / name /
 * category / description here MUST match what the scenario function
 * returns — `paint-source-scenarios.test.ts` enforces this so a
 * drifting id can't slip past the test suite.
 */
const REGISTRY: readonly RegistryEntry[] = [
  // 1. PaintSource stroke basics
  {
    id: 'solid-red-stroke',
    name: 'Solid red stroke',
    category: 'stroke-basics',
    description: 'Solid red PaintSource stroke. No fringe, preview/final parity, undo/redo stable.',
    run: scenario_solidRedStroke,
  },
  {
    id: 'rainbow-document-stroke',
    name: 'Rainbow gradient (document)',
    category: 'stroke-basics',
    description: 'Document-space rainbow gradient stroke. Preview matches final commit; no pen-up pop.',
    run: scenario_rainbowDocumentStroke,
  },
  {
    id: 'stripes-document-stroke',
    name: 'Stripes pattern (document)',
    category: 'stroke-basics',
    description: 'Document-space stripes pattern. Preview matches final commit; tiles are premultiplied.',
    run: scenario_stripesDocumentStroke,
  },
  {
    id: 'image-texture-document-stroke',
    name: 'Image texture (document)',
    category: 'stroke-basics',
    description: 'Document-space image-pattern stroke using a deterministic 16×16 checker texture.',
    run: scenario_imageTextureDocumentStroke,
  },
  // 2. Sampling-space comparison
  {
    id: 'document-vs-stroke-gradient',
    name: 'Sampling: document vs stroke (rainbow)',
    category: 'sampling-space',
    description: 'Same rainbow gradient rendered with paintSamplingSpace=document vs stroke. Bytes must differ.',
    run: scenario_documentVsStrokeGradient,
  },
  {
    id: 'document-vs-stamp-pattern',
    name: 'Sampling: document vs stamp (dots)',
    category: 'sampling-space',
    description: 'Same dots pattern rendered with paintSamplingSpace=document vs stamp. Bytes must differ.',
    run: scenario_documentVsStampPattern,
  },
  {
    id: 'stroke-space-phase-reset',
    name: 'Sampling: stroke-space phase reset',
    category: 'sampling-space',
    description: 'Two stroke-space strokes at different doc positions both write non-empty pixels (pattern phase resets per stroke).',
    run: scenario_strokeSpacePhaseReset,
  },
  {
    id: 'stamp-space-repeat-per-dab',
    name: 'Sampling: stamp-space repeats per dab',
    category: 'sampling-space',
    description: 'Stamp-space stroke writes non-empty pixels. Combined with document-vs-stamp this proves the path is wired.',
    run: scenario_stampSpaceRepeatPerDab,
  },
  // 3. Image texture strokes
  {
    id: 'image-texture-document',
    name: 'Image texture (document)',
    category: 'image-texture',
    description: '16×16 RGBA8 checker, document sampling space.',
    run: scenario_imageTextureDocument,
  },
  {
    id: 'image-texture-stroke',
    name: 'Image texture (stroke)',
    category: 'image-texture',
    description: '16×16 RGBA8 checker, stroke-local sampling space.',
    run: scenario_imageTextureStroke,
  },
  {
    id: 'image-texture-stamp',
    name: 'Image texture (stamp)',
    category: 'image-texture',
    description: '16×16 RGBA8 checker, stamp-local sampling space.',
    run: scenario_imageTextureStamp,
  },
  // 4. Selected-region brush
  {
    id: 'coloring-page-rainbow-region-brush',
    name: 'Coloring page: rainbow region brush',
    category: 'selected-region',
    description: 'Rainbow PaintSource stroke clipped to LEFT region; sweep crosses the divider.',
    run: scenario_coloringPageRainbowRegionBrush,
  },
  {
    id: 'coloring-page-image-region-brush',
    name: 'Coloring page: image region brush',
    category: 'selected-region',
    description: 'Image-pattern PaintSource (16×16 RGBA8 checker) clipped to the LEFT region — covers the combined image-pattern × selected-region path.',
    run: scenario_coloringPageImageRegionBrush,
  },
  {
    id: 'coloring-page-region-boundary-cross',
    name: 'Coloring page: boundary cross',
    category: 'selected-region',
    description: 'Solid red stroke explicitly sweeps from left region into right region; bytes must remain in left.',
    run: scenario_coloringPageRegionBoundaryCross,
  },
  // 5. Bucket / fill safety
  {
    id: 'bucket-fill-region-lock-on',
    name: 'Bucket fill: region lock ON',
    category: 'bucket-fill',
    description: 'Lock ON + region found. Wiring resolves both stroke + fill to region-paint; the engine fill stays inside the picked region.',
    run: scenario_bucketFillRegionLockOn,
  },
  {
    id: 'bucket-fill-region-lock-off',
    name: 'Bucket fill: brush-lock OFF (still constrained)',
    category: 'bucket-fill',
    description: 'Lock OFF + region found. Wiring split: stroke→free, fill→region-paint. The bucket path must NOT receive undefined when a coloring page is loaded.',
    run: scenario_bucketFillRegionLockOff,
  },
  {
    id: 'bucket-fill-outside-region-blocks',
    name: 'Bucket fill: outside region blocks',
    category: 'bucket-fill',
    description: 'Lock OFF, press on the dividing line. Wiring fill constraint = region-block; bucket cannot flood the page.',
    run: scenario_bucketFillOutsideRegionBlocks,
  },
  // 6. Cancel behavior
  {
    id: 'paint-source-stroke-cancel',
    name: 'PaintSource stroke: cancel',
    category: 'cancel',
    description: 'Begin a PaintSource stroke, append moves, cancel — no preview tiles, no committed pixels, no history.',
    run: scenario_paintSourceStrokeCancel,
  },
  {
    id: 'region-brush-cancel',
    name: 'Region brush: cancel',
    category: 'cancel',
    description: 'Begin a constrained PaintSource stroke (left-region mask), cancel — no preview tiles remain.',
    run: scenario_regionBrushCancel,
  },
  // 7. Brush asset coverage (textured / custom-tip strokes)
  {
    id: 'textured-rainbow-stroke',
    name: 'Textured rainbow stroke (grain)',
    category: 'brush-assets',
    description: 'Procedural grain texture punches transparent holes through a rainbow PaintSource stroke.',
    run: scenario_texturedRainbowStroke,
  },
  {
    id: 'custom-tip-solid-stroke',
    name: 'Custom tip + solid red stroke',
    category: 'brush-assets',
    description: 'Custom tip alpha (left-half mask) leaves only the masked half painted; no fringe on the masked half.',
    run: scenario_customTipSolidStroke,
  },
  {
    id: 'custom-tip-image-texture-stroke',
    name: 'Custom tip + image texture stroke',
    category: 'brush-assets',
    description: 'Custom tip combined with an image-pattern PaintSource. Preview matches final commit byte-for-byte.',
    run: scenario_customTipImageTextureStroke,
  },
  {
    id: 'textured-region-brush',
    name: 'Textured region brush',
    category: 'brush-assets',
    description: 'Procedural grain texture inside a selected-region constraint. No paint outside the region; undo/redo stable.',
    run: scenario_texturedRegionBrush,
  },
  {
    id: 'document-texture-rainbow-stroke',
    name: 'Document texture + rainbow stroke',
    category: 'brush-assets',
    description: 'Document-mapped brush texture punches transparent holes through a rainbow PaintSource stroke; preview matches final.',
    run: scenario_documentTextureRainbowStroke,
  },
  {
    id: 'document-texture-two-stroke-alignment',
    name: 'Document texture: two-stroke alignment',
    category: 'brush-assets',
    description: 'Two separate document-mapped strokes line up to the same canvas texture field — pixels the first stroke left holed stay holed under the second stroke.',
    run: scenario_documentTextureTwoStrokeAlignment,
  },
  {
    id: 'document-texture-region-brush',
    name: 'Document texture + region brush',
    category: 'brush-assets',
    description: 'Document-mapped texture inside a selected-region constraint. Texture visible inside region; nothing painted outside.',
    run: scenario_documentTextureRegionBrush,
  },
  {
    id: 'rolling-texture-rejected',
    name: 'Rolling texture mapping is rejected',
    category: 'brush-assets',
    description: 'PaintSource stroke with rolling brush texture mapping returns unsupported_feature; error message lists the supported alternatives.',
    run: scenario_rollingTextureRejected,
  },
  // 8. Brush texture library + visual quality pass
  ...TEXTURE_LIBRARY_SCENARIO_META.map(({ meta, run }) => ({
    id: meta.id,
    name: meta.name,
    category: meta.category,
    description: meta.description,
    run,
  })),
  {
    id: 'texture-scale-small-vs-large',
    name: 'Texture scale: small vs large',
    category: 'texture-library',
    description: 'Same brush, scale=0.5 vs scale=4. Lower scale produces denser features (more alpha transitions per row); higher scale produces coarser features.',
    run: scenario_textureScaleSmallVsLarge,
  },
  {
    id: 'texture-document-alignment',
    name: 'Document mapping: cross-stroke alignment',
    category: 'texture-library',
    description: 'Two separate document-mapped strokes (using a procedural canvas texture) line up to the same canvas alpha field — a hole the first stroke left stays a hole under the second.',
    run: scenario_textureDocumentAlignment,
  },
  {
    id: 'texture-per-stroke-divergence',
    name: 'Per-stroke mapping: cross-stroke divergence',
    category: 'texture-library',
    description: 'Two separate per-stroke-mapped strokes painting the same doc band do NOT line up to the same canvas-fixed pattern. Pattern phase resets per stroke.',
    run: scenario_texturePerStrokeDivergence,
  },
  {
    id: 'texture-per-stroke-direction',
    name: 'Per-stroke mapping: follows stroke direction',
    category: 'texture-library',
    description: 'Two per-stroke-mapped strokes traversing the same doc range in opposite directions paint different alpha bytes — per-stroke U follows the stamp tangent, so reversing the path reverses the pattern. Document mapping in the same setup paints byte-identical bytes (canvas-fixed).',
    run: scenario_texturePerStrokeDirection,
  },
  {
    id: 'texture-per-stamp-repeat',
    name: 'Per-stamp mapping: re-anchors per dab',
    category: 'texture-library',
    description: 'Per-stamp mapping repeats the dab-local pattern across stamps. A widely-spaced sponge brush shows visibly distinct dab cells (each stamp carries its own copy of the pattern). Per-stamp differs from document for the same stroke.',
    run: scenario_texturePerStampRepeat,
  },
  {
    id: 'texture-region-clipping',
    name: 'Texture + region clipping',
    category: 'texture-library',
    description: 'A textured PaintSource stroke (chalk + solid red) inside a selected-region constraint paints visible textured pixels inside the region and zero pixels outside.',
    run: scenario_textureRegionClipping,
  },
  {
    id: 'texture-solid-vs-rainbow',
    name: 'Texture: solid vs rainbow PaintSource',
    category: 'texture-library',
    description: 'Same `weave` brush texture under two different PaintSources (solid red vs rainbow gradient). Coverage alpha pattern matches across both — proves brush.texture is coverage-only and never colorizes.',
    run: scenario_textureSolidVsRainbow,
  },
  // 9. Dynamic PaintSource presets — color while drawing.
  {
    id: 'dynamic-paint-rainbow-trail',
    name: 'Rainbow Trail (stroke)',
    category: 'dynamic-paint',
    description:
      'Hue cycles through the rainbow along stroke distance. Stroke sampling drives U=cumulative distance. Preview/final parity exact; undo/redo stable.',
    run: scenario_dynamicPaintRainbowTrail,
  },
  {
    id: 'dynamic-paint-fire-trail',
    name: 'Fire Trail (stroke)',
    category: 'dynamic-paint',
    description:
      'Yellow → orange → red → dark red along stroke distance. Mirror repeat keeps hot core re-igniting on long sweeps.',
    run: scenario_dynamicPaintFireTrail,
  },
  {
    id: 'dynamic-paint-ocean-trail',
    name: 'Ocean Trail (stroke)',
    category: 'dynamic-paint',
    description:
      'White foam → cyan → blue → deep navy along stroke distance.',
    run: scenario_dynamicPaintOceanTrail,
  },
  {
    id: 'dynamic-paint-sunset-trail',
    name: 'Sunset Trail (stroke)',
    category: 'dynamic-paint',
    description:
      'Gold → coral → magenta → indigo along stroke distance. Mirrors so a back-and-forth stroke retraces the palette.',
    run: scenario_dynamicPaintSunsetTrail,
  },
  {
    id: 'dynamic-paint-two-tone-marker',
    name: 'Two-Tone Marker (stamp)',
    category: 'dynamic-paint',
    description:
      'Stamp-local left/right split between two colors. Stamp sampling so the split travels with each dab.',
    run: scenario_dynamicPaintTwoToneMarker,
  },
  {
    id: 'dynamic-paint-directional-two-tone',
    name: 'Directional Two-Tone (stroke)',
    category: 'dynamic-paint',
    description:
      'Color A on the left of the stroke direction, Color B on the right. Built on linear-gradient running along V (perpendicular to stamp tangent) + stroke sampling. The split rotates with the path.',
    run: scenario_dynamicPaintDirectionalTwoTone,
  },
  {
    id: 'dynamic-paint-tricolor-crayon',
    name: 'Tri-Color Crayon (stamp)',
    category: 'dynamic-paint',
    description:
      'Three flat color bands across the stamp footprint. Stamp sampling — each dab carries the same three bands.',
    run: scenario_dynamicPaintTriColorCrayon,
  },
  {
    id: 'dynamic-paint-candy-stripe',
    name: 'Candy Stripe (stroke)',
    category: 'dynamic-paint',
    description:
      'Repeating red/white candy-cane bands along stroke distance.',
    run: scenario_dynamicPaintCandyStripe,
  },
  {
    id: 'dynamic-paint-edge-highlight',
    name: 'Edge Highlight (stamp)',
    category: 'dynamic-paint',
    description:
      'Center color in the middle of each dab, edge color around the rim. Built on radial-gradient + stamp sampling.',
    run: scenario_dynamicPaintEdgeHighlight,
  },
  {
    id: 'dynamic-paint-sampling-space-comparison',
    name: 'Dynamic preset: doc / stroke / stamp differ',
    category: 'dynamic-paint',
    description:
      'Fire-trail preset rendered with paintSamplingSpace=document, =stroke, and =stamp. Committed bytes must differ across all three.',
    run: scenario_dynamicPaintSamplingSpaceComparison,
  },
]

const META_BY_ID = new Map<PaintSourceQAScenarioId, PaintSourceQAScenarioMeta>(
  REGISTRY.map(e => [e.id, { id: e.id, name: e.name, category: e.category, description: e.description }]),
)
const RUN_BY_ID = new Map<PaintSourceQAScenarioId, PaintSourceQAScenarioFn>(
  REGISTRY.map(e => [e.id, e.run]),
)

export const listScenarios = (): readonly PaintSourceQAScenarioMeta[] =>
  REGISTRY.map(e => ({ id: e.id, name: e.name, category: e.category, description: e.description }))

export const runScenario = (id: PaintSourceQAScenarioId): PaintSourceQAScenarioResult => {
  const fn = RUN_BY_ID.get(id)
  const meta = META_BY_ID.get(id)
  if (!fn || !meta) {
    return {
      id,
      name: id,
      category: 'stroke-basics',
      description: 'unknown scenario',
      passed: false,
      assertions: [{ name: 'scenario exists', passed: false, message: `unknown scenario id: ${id}` }],
      durationMs: 0,
      errorMessage: `unknown scenario id: ${id}`,
    }
  }
  return fn()
}

export const runAll = (): PaintSourceQAReport => {
  const startedAt = performance.now()
  const generatedAt = new Date().toISOString()
  const scenarios: PaintSourceQAScenarioResult[] = []
  for (const e of REGISTRY) scenarios.push(e.run())
  const passedCount = scenarios.filter(s => s.passed).length
  const failedCount = scenarios.length - passedCount
  return {
    passed: failedCount === 0,
    total: scenarios.length,
    passedCount,
    failedCount,
    scenarios,
    generatedAt,
    durationMs: performance.now() - startedAt,
  }
}
