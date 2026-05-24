/**
 * Brush-evaluation intent registry. The list below is the machine-readable
 * source of truth for "what does this setting *mean*". Each intent has a
 * key matching the existing `${section}::${name}` visual-tests row, so
 * the runtime can find the corresponding `Row` in
 * `visual-tests-panel.ts`'s exported `ROWS` and render it.
 *
 * Prose intent lives in two places today:
 *   - inline `ROW_DESCRIPTIONS` (one-liner per row; visual-tests grid)
 *   - `docs/watercolor-visual-tests.md` (paragraph per row)
 * This registry encodes the same knowledge as checkable signals.
 *
 * See `docs/brush-evaluation.md` for how to add a new intent.
 */

import { OTHER_FAMILY_INTENTS } from './intents/other-families.js'
import { WATERCOLOR_INTENTS } from './intents/watercolor-km.js'
import { WET_DRYING_INTENTS } from './intents/wet-drying.js'
import { WET_EDGE_INTENTS } from './intents/wet-edge.js'
import { WET_FLOW_INTENTS } from './intents/wet-flow.js'
import { WET_INTERACTIONS_INTENTS } from './intents/wet-interactions.js'
import { WET_LAYERING_INTENTS } from './intents/wet-layering.js'
import { WET_PAPER_INTENTS } from './intents/wet-paper.js'
import { WET_PIGMENT_INTENTS } from './intents/wet-pigment.js'
import { STARTER_BRUSH_INTENTS } from '../qa/starter-brushes/crayon.js'
import type { EvalFamily, EvalIntent } from './types.js'

export const INTENT_REGISTRY: readonly EvalIntent[] = [
  ...WATERCOLOR_INTENTS,
  ...WET_PIGMENT_INTENTS,
  ...WET_PAPER_INTENTS,
  ...WET_DRYING_INTENTS,
  ...WET_FLOW_INTENTS,
  ...WET_LAYERING_INTENTS,
  ...WET_INTERACTIONS_INTENTS,
  ...WET_EDGE_INTENTS,
  ...OTHER_FAMILY_INTENTS,
  ...STARTER_BRUSH_INTENTS,
]

export const intentKey = (intent: { section: string; setting: string }): string =>
  `${intent.section}::${intent.setting}`

export const getIntentById = (id: string): EvalIntent | undefined =>
  INTENT_REGISTRY.find(i => i.id === id)

export const getIntentByRowKey = (key: string): EvalIntent | undefined =>
  INTENT_REGISTRY.find(i => intentKey(i) === key)

export const listFamilies = (): readonly EvalFamily[] => {
  const seen = new Set<EvalFamily>()
  for (const i of INTENT_REGISTRY) seen.add(i.family)
  return Array.from(seen)
}

export const listIntents = (): readonly EvalIntent[] => INTENT_REGISTRY
