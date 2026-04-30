/**
 * Maps each wizard step to the Visual Tests row keys (`${section}::${name}`)
 * that show that step's knob swept across 5 tiles. The wizard renders
 * a compact "Visual tests rows" panel inline listing each linked row,
 * with an "Open in Visual Tests" button that switches tabs and
 * scrolls to the row.
 */

const map: Record<string, readonly string[]> = {
  // Brush primitives
  'brush-size': ['Stamp::size'],
  'brush-spacing': ['Path::spacing'],
  'brush-hardness': ['Stamp::hardness'],
  'brush-smoothing': ['Path::smoothing'],

  // Brush texture
  'brush-texture': [
    'Texture::kind',
    'Texture::scale',
    'Texture::mapping',
  ],

  // Custom tip — covered by Shape::kind
  'custom-tip': ['Shape::kind', 'Shape::aspect', 'Shape::rotation'],

  // PaintSource — Visual Tests doesn't sweep PaintSource directly;
  // the K-M rows are the closest "visible color through coverage" tests.
  'paintsource-solid-gradient-rainbow': [
    'Watercolor K-M::single-pigment',
  ],

  // Sampling spaces — same caveat; Visual Tests doesn't carry
  // sampling-space rows.

  // Watercolor knobs (one row per knob).
  'watercolor-flow': ['Wet-Pigment::flow'],
  'watercolor-wetness': ['Wet-Drying::wetness'],
  'watercolor-drying': ['Wet-Drying::drying rate'],
  'watercolor-edge-darkening': [
    // No "edge darkening" sweep row in Visual Tests; the closest
    // is the Wet-Edge intent (machine-checked) and the Wet-Drying
    // spread row that visualizes the same surface area.
    'Wet-Drying::spread over time',
  ],

  // Paper / surface
  'paper-surface': [
    'Wet-Paper::paper id',
    'Wet-Paper::grain strength',
    'Wet-Paper::paper scale',
  ],

  // Composite & history
  'eraser-composite-history': [
    'Composite::strokeOpacity',
    'Composite::blendMode',
  ],

  // Phase 2 interactions
  'paintsource-plus-brush-texture': [
    'Texture::kind',
    'Texture::scale',
  ],
  'paintsource-plus-sampling-space': [],
  'watercolor-plus-paintsource': [
    'Watercolor K-M::single-pigment',
    'Watercolor K-M::mix-pairs',
  ],
  'watercolor-plus-brush-texture-plus-paper': [
    'Wet-Paper::grain strength',
    'Texture::kind',
  ],
  'preview-final-pen-up': [
    'Wet-Drying::spread over time',
  ],

  // Phase 3 combined
  'combined-rainbow-watercolor-rough-paper-step': [
    'Wet-Paper::paper id',
    'Wet-Paper::grain strength',
    'Wet-Pigment::flow',
  ],
  'combined-two-tone-stamp-watercolor-custom-tip-step': [
    'Watercolor K-M::mix-pairs',
    'Shape::kind',
  ],
  'combined-region-fill-constrained-brush-step': [],
  'combined-document-pattern-document-texture-step': [
    'Texture::mapping',
  ],
  'combined-stroke-rainbow-per-stroke-texture-step': [
    'Texture::mapping',
  ],
  'combined-boss-fight-step': [
    'Watercolor K-M::mix-pairs',
    'Wet-Paper::grain strength',
    'Wet-Drying::drying rate',
    'Texture::kind',
  ],
}

export const STEP_VTEST_ROWS: Readonly<Record<string, readonly string[]>> = map

export const getVtestRowsForStep = (stepId: string): readonly string[] =>
  map[stepId] ?? []

export const allReferencedVtestRowKeys = (): readonly string[] => {
  const keys = new Set<string>()
  for (const list of Object.values(map)) for (const k of list) keys.add(k)
  return [...keys]
}
