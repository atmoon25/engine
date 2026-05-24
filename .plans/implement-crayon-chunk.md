This is the implementation spec for Phase 2 — Crayon vertical slice of the starter-brush-quality initiative.

Read the spec at /Users/buddy/Drawing-Engine/.plans/starter-brushes/phase-2-crayon-spec.md

## Files to change

### 1. packages/core/src/brush/presets.ts
Change crayonPreset texture from:
  kind: 'grain', mapping: 'rolling', scale: 1.6
to:
  kind: 'crayon', mapping: 'per-stroke', scale: 1.2

That's it. Just the texture block. Keep everything else the same.

### 2. apps/demo/src/brushes/families.ts
Two changes:
a) Add `crayonPreset` to the import at line 1-6
b) Add `crayonPreset` to the Sketch family presets array at line ~620

### 3. apps/demo/src/eval/types.ts
Add `'starter-brush'` to the EvalFamily union type.

### 4. apps/demo/src/qa/starter-brushes/crayon.ts (NEW FILE)
Create the eval intent for the crayon QA scenario. Follow the pattern in:
- apps/demo/src/eval/intents/other-families.ts (for non-watercolor intents)
- apps/demo/src/eval/intents/watercolor-km.ts (for the intent structure)

The intent should:
- Have id: 'starter-brushes.crayon'
- Be in family: 'starter-brush'
- Have 5 sweep values representing the QA board tiles
- Include signals for coverage, monotonicity, distinctness between tiles
- Include visualReview questions

### 5. apps/demo/src/eval/intent-registry.ts
Import and register the STARTER_BRUSH_INTENTS from '../qa/starter-brushes/crayon.js'

### 6. apps/demo/src/ui/visual-tests-panel.ts
Add a Row for the crayon QA board. The row needs:
- section: 'Starter Brushes'
- name: 'crayon'
- 5 tiles: light pressure, medium pressure, heavy pressure, buildup (5 strokes), fast stroke
- Use scurve stroke pattern
- The base brush is crayonPreset

IMPORTANT NOTES:
- crayonPreset is exported from @drawtopia/engine-core (already confirmed)
- 'per-stroke' texture mapping is fully supported (confirmed by engine tests)
- Do NOT create the demo Row in a separate file. Add it to the ROWS array in visual-tests-panel.ts
- Do NOT modify the test suite in this pass — that will come after the first QA screenshot
- Import crayonPreset from '@drawtopia/engine-core' in families.ts (already an import there)

Run `cd /Users/buddy/Drawing-Engine && npm run build` after changes to verify no build errors.
Run relevant tests with `cd /Users/buddy/Drawing-Engine && npx vitest run packages/core/test/brush/` to check presets.test.ts passes.