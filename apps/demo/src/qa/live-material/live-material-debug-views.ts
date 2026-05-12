import type { LiveMaterialDebugViewId } from './live-material-types.js'

export type LiveMaterialDebugViewDefinition = {
  readonly id: LiveMaterialDebugViewId
  readonly label: string
  readonly description: string
  readonly phase1Placeholder: string
}

export const LIVE_MATERIAL_DEBUG_VIEWS: readonly LiveMaterialDebugViewDefinition[] = [
  { id: 'color', label: 'Color', description: 'Visible composite color entering and leaving material behavior.', phase1Placeholder: 'Placeholder final color preview — no live material renderer is wired in Phase 1.' },
  { id: 'coverage', label: 'Coverage', description: 'Brush contact/deposit mask independent of PaintSource RGB.', phase1Placeholder: 'Placeholder contact mask. Brush texture remains coverage-only.' },
  { id: 'height', label: 'Height', description: 'Paint buildup/ridges/grooves used for lighting review.', phase1Placeholder: 'Placeholder height buffer. Future phases will show raised oil/acrylic relief.' },
  { id: 'normal', label: 'Normal', description: 'Derived normals from height for highlights and shadows.', phase1Placeholder: 'Placeholder normal map. No height-derived lighting is implemented yet.' },
  { id: 'lit-composite', label: 'Lit composite', description: 'Color composite with height-derived highlights and shadows applied.', phase1Placeholder: 'Placeholder lit composite. Phase 3 scenarios render this from height and normal maps.' },
  { id: 'wetness', label: 'Wetness', description: 'How wet/moveable material is at the surface.', phase1Placeholder: 'Placeholder wetness map. Acrylic/oil wetness behavior is not implemented yet.' },
  { id: 'workability', label: 'Workability', description: 'How much existing material can still be reworked by a stroke.', phase1Placeholder: 'Placeholder workability map for future oil/acrylic interaction checks.' },
  { id: 'dryness', label: 'Dryness', description: 'Acrylic set state and dry-layer stability.', phase1Placeholder: 'Placeholder dryness map. Acrylic lifecycle is deferred to a later phase.' },
  { id: 'tackiness', label: 'Tackiness', description: 'Acrylic sticky middle state that drags/breaks/resists.', phase1Placeholder: 'Placeholder tackiness map. Tacky acrylic behavior is deferred.' },
  { id: 'pickup', label: 'Pickup', description: 'Existing color/material carried forward by the brush.', phase1Placeholder: 'Placeholder pickup channel. Oil/acrylic pickup is not implemented yet.' },
  { id: 'surface-state', label: 'Surface state', description: 'Named receiving surface: blank, wet, tacky, dry, or ridged.', phase1Placeholder: 'Placeholder surface-state classifier for scenario setup review.' },
  { id: 'preview-final-diff', label: 'Preview/final diff', description: 'Difference between in-stroke preview and committed result.', phase1Placeholder: 'Placeholder parity view. Future phases should prove no pen-up pop.' },
]

const byId = new Map<LiveMaterialDebugViewId, LiveMaterialDebugViewDefinition>(
  LIVE_MATERIAL_DEBUG_VIEWS.map(view => [view.id, view]),
)

export const getLiveMaterialDebugView = (id: LiveMaterialDebugViewId): LiveMaterialDebugViewDefinition => {
  const view = byId.get(id)
  if (!view) throw new Error(`Unknown Live Material debug view: ${id}`)
  return view
}
