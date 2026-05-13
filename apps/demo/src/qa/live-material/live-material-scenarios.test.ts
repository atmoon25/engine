import { describe, expect, it } from "vitest"
import { runAll, runScenario } from "./live-material-harness.js"
import { ACRYLIC_BLANK_DEPOSIT_IDS } from "./live-material-acrylic-blank-deposit.js"
import { OIL_BLANK_DEPOSIT_IDS } from "./live-material-oil-blank-deposit.js"
import { PHASE_3_BODY_HEIGHT_IDS } from "./live-material-phase-3-height-lighting.js"
import { OIL_SURFACE_INTERACTION_IDS } from "./live-material-oil-surface-interaction.js"
import { ACRYLIC_SURFACE_LIFECYCLE_IDS } from "./live-material-acrylic-surface-lifecycle.js"
import { OIL_ACRYLIC_COMPARISON_IDS } from "./live-material-oil-acrylic-comparison.js"
import { BOSS_FIGHT_IDS } from "./live-material-boss-fights.js"
import { LIVE_MATERIAL_SCENARIOS, listLiveMaterialScenarios } from "./live-material-scenarios.js"

const expectedIds = [
  "acrylic-blank-low-flow",
  "acrylic-blank-high-flow",
  "acrylic-low-load-runs-dry",
  "acrylic-high-load-long-stroke",
  "acrylic-high-body-height",
  "acrylic-over-wet-thin-blend",
  "acrylic-over-wet-thick-partial-smear",
  "acrylic-over-tacky-drag",
  "acrylic-over-dry-thin-layer",
  "acrylic-dry-brush-over-dry-thick",
  "acrylic-wet-tacky-dry-lifecycle",
  "oil-blank-low-flow",
  "oil-blank-high-flow",
  "oil-low-load-runs-dry",
  "oil-high-load-long-stroke",
  "oil-high-body-height",
  "oil-over-wet-thin-mix",
  "oil-over-wet-thick-smear",
  "oil-high-pickup-color-carry",
  "oil-dry-brush-through-wet-thick",
  "oil-blender-existing-paint",
  "oil-remains-workable",
  "oil-vs-acrylic-blank",
  "oil-vs-acrylic-over-wet-thick",
  "oil-vs-acrylic-dry-brush-over-ridges",
  "boss-acrylic-gradient-over-dry-thick-textured",
  "boss-oil-wet-thick-high-pickup-height",
  "boss-constrained-acrylic-oil-region-lock",
  "boss-oil-vs-acrylic-same-source-same-surface",
  "boss-undo-redo-material-interaction",
  "boss-save-load-material-interaction",
]

const TOTAL_IMPLEMENTED = ACRYLIC_BLANK_DEPOSIT_IDS.length
  + OIL_BLANK_DEPOSIT_IDS.length
  + PHASE_3_BODY_HEIGHT_IDS.length
  + OIL_SURFACE_INTERACTION_IDS.length
  + ACRYLIC_SURFACE_LIFECYCLE_IDS.length
  + OIL_ACRYLIC_COMPARISON_IDS.length
  + BOSS_FIGHT_IDS.length

describe("Live Material QA scenario registry", () => {
  it("lists the Phase 1 oil, acrylic, and comparison scenario ids", () => {
    expect(listLiveMaterialScenarios().map(s => s.id)).toEqual(expectedIds)
  })

  it("keeps every scenario UX-oriented and diagnostic-ready", () => {
    for (const scenario of LIVE_MATERIAL_SCENARIOS) {
      expect(scenario.userExpectation.length).toBeGreaterThan(0)
      expect(scenario.failureSigns.length).toBeGreaterThan(0)
      expect(scenario.requiredDebugViews.length).toBeGreaterThan(0)
      expect(scenario.setup.brush.length).toBeGreaterThan(0)
      expect(scenario.setup.paintSourceDescription.length).toBeGreaterThan(0)
      expect(scenario.setup.strokePatternDescription.length).toBeGreaterThan(0)
    }
  })
})

describe("Live Material QA harness", () => {
  it("returns a Phase 3 result packet for acrylic high-body height", async () => {
    const result = await runScenario("acrylic-high-body-height")
    expect(result.scenarioId).toBe("acrylic-high-body-height")
    expect(result.status === "pass" || result.status === "warning").toBe(true)
    expect(result.expected.length).toBeGreaterThan(0)
    expect(result.failureSigns.length).toBeGreaterThan(0)
    expect(result.requiredDebugViews).toEqual(["height", "normal", "lit-composite"])
    expect(result.thumbnails?.normal).toBeDefined()
    expect(result.thumbnails?.debugViews.height).toBeDefined()
    expect(result.thumbnails?.debugViews.normal).toBeDefined()
    expect(result.thumbnails?.debugViews["lit-composite"]).toBeDefined()
    expect(result.metrics?.phase).toBe("3-body-height-lighting")
    expect(result.metrics?.phase3HeightLightingRendererImplemented).toBe(true)
    expect(result.metrics?.evidenceSource).toBe("production-engine")
    expect(result.metrics?.finalMaterialSimulationImplemented).toBe(true)
  })

  it("acrylic blank-deposit batch returns pass or warning results with scoped metrics", async () => {
    const results = await Promise.all(ACRYLIC_BLANK_DEPOSIT_IDS.map(id => runScenario(id)))
    for (const result of results) {
      expect(result.status === "pass" || result.status === "warning").toBe(true)
      expect(result.metrics?.blankDepositRendererImplemented).toBe(true)
      expect(result.metrics?.paintedPixelsTotal).toBeGreaterThan(0)
      expect(result.metrics?.meanPaintedAlpha).toBeGreaterThan(0)
      expect(result.metrics?.maxAlpha).toBeGreaterThan(0)
      expect(result.metrics?.phase).toBe("2-blank-canvas-deposit")
    }

    const lowFlow = results.find(r => r.scenarioId === "acrylic-blank-low-flow")!
    const highFlow = results.find(r => r.scenarioId === "acrylic-blank-high-flow")!
    expect(Number(highFlow.metrics?.meanPaintedAlpha)).toBeGreaterThan(Number(lowFlow.metrics?.meanPaintedAlpha))
    expect(Number(highFlow.metrics?.opaqueCoveragePct)).toBeGreaterThan(Number(lowFlow.metrics?.opaqueCoveragePct))

    const lowLoad = results.find(r => r.scenarioId === "acrylic-low-load-runs-dry")!
    const highLoad = results.find(r => r.scenarioId === "acrylic-high-load-long-stroke")!
    expect(Number(lowLoad.metrics?.tailToStartAlphaRatio)).toBeLessThan(Number(highLoad.metrics?.tailToStartAlphaRatio))
    expect(Number(lowLoad.metrics?.tailMeanPaintedAlpha)).toBeLessThan(Number(highLoad.metrics?.tailMeanPaintedAlpha))
  })

  it("oil blank-deposit batch returns pass or warning results with scoped metrics", async () => {
    const results = await Promise.all(OIL_BLANK_DEPOSIT_IDS.map(id => runScenario(id)))
    for (const result of results) {
      expect(result.status === "pass" || result.status === "warning").toBe(true)
      expect(result.metrics?.blankDepositRendererImplemented).toBe(true)
      expect(result.metrics?.paintedPixelsTotal).toBeGreaterThan(0)
      expect(result.metrics?.meanPaintedAlpha).toBeGreaterThan(0)
      expect(result.metrics?.maxAlpha).toBeGreaterThan(0)
      expect(result.metrics?.phase).toBe("2-blank-canvas-deposit")
      expect(result.metrics?.batch).toBe("phase-2-batch-2-oil-blank-deposit")
      expect(result.metrics?.watercolorBloomEnabled).toBe(false)
      expect(result.metrics?.pickupEnabled).toBe(false)
      expect(result.metrics?.smearEnabled).toBe(false)
      expect(result.metrics?.oilWetMixingEnabled).toBe(false)
      expect(result.metrics?.oilBlenderEnabled).toBe(false)
      expect(result.metrics?.heightLightingImplemented).toBe(false)
    }

    const lowFlow = results.find(r => r.scenarioId === "oil-blank-low-flow")!
    const highFlow = results.find(r => r.scenarioId === "oil-blank-high-flow")!
    expect(Number(highFlow.metrics?.meanPaintedAlpha)).toBeGreaterThan(Number(lowFlow.metrics?.meanPaintedAlpha))
    expect(Number(highFlow.metrics?.opaqueCoveragePct)).toBeGreaterThan(Number(lowFlow.metrics?.opaqueCoveragePct))
    expect(Number(highFlow.metrics?.richDepositPct)).toBeGreaterThan(Number(lowFlow.metrics?.richDepositPct))
    expect(Number(highFlow.metrics?.unpaintedGapPct)).toBeLessThan(Number(lowFlow.metrics?.unpaintedGapPct))

    const lowLoad = results.find(r => r.scenarioId === "oil-low-load-runs-dry")!
    const highLoad = results.find(r => r.scenarioId === "oil-high-load-long-stroke")!
    expect(Number(lowLoad.metrics?.tailToStartAlphaRatio)).toBeLessThan(Number(highLoad.metrics?.tailToStartAlphaRatio))
    expect(Number(lowLoad.metrics?.tailMeanPaintedAlpha)).toBeLessThan(Number(highLoad.metrics?.tailMeanPaintedAlpha))
    expect(Number(lowLoad.metrics?.tailCoveragePct)).toBeLessThan(Number(highLoad.metrics?.tailCoveragePct))
  })

  it("keeps oil blank deposit smoother than adjacent acrylic blank deposit", async () => {
    const [acrylicLowFlow, acrylicHighFlow, oilLowFlow, oilHighFlow] = await Promise.all([
      runScenario("acrylic-blank-low-flow"),
      runScenario("acrylic-blank-high-flow"),
      runScenario("oil-blank-low-flow"),
      runScenario("oil-blank-high-flow"),
    ])

    expect(Number(oilLowFlow.metrics?.coveragePct)).toBeGreaterThan(Number(acrylicLowFlow.metrics?.coveragePct))
    expect(Number(oilLowFlow.metrics?.unpaintedGapPct)).toBeLessThan(100 - Number(acrylicLowFlow.metrics?.coveragePct))
    expect(Number(oilHighFlow.metrics?.coveragePct)).toBeGreaterThan(Number(acrylicHighFlow.metrics?.coveragePct) - 10)
    expect(Number(oilHighFlow.metrics?.meanPaintedAlpha)).toBeGreaterThan(Number(oilLowFlow.metrics?.meanPaintedAlpha))
  })

  it("body/height/lighting scenarios expose height, normal, and lit-composite evidence", async () => {
    const results = await Promise.all([
      runScenario("acrylic-high-body-height"),
      runScenario("oil-high-body-height"),
    ])
    for (const result of results) {
      expect(result.status === "pass" || result.status === "warning").toBe(true)
      expect(result.metrics?.phase).toBe("3-body-height-lighting")
      expect(result.metrics?.evidenceSource).toBe("production-engine")
      expect(result.metrics?.finalMaterialSimulationImplemented).toBe(true)
      expect(result.metrics?.paintedPixelsTotal).toBeGreaterThan(7000)
      expect(result.metrics?.visibleHeightPct).toBeGreaterThan(60)
      expect(result.metrics?.ridgeDirectionScore).toBeGreaterThan(0.25)
      expect(result.metrics?.lightingDeltaRange).toBeGreaterThan(20)
      expect(result.metrics?.heightDebugViewImplemented).toBe(true)
      expect(result.metrics?.normalDebugViewImplemented).toBe(true)
      expect(result.metrics?.litCompositeDebugViewImplemented).toBe(true)
      expect(result.metrics?.pickupEnabled).toBe(false)
      expect(result.metrics?.smearEnabled).toBe(false)
      expect(result.metrics?.wetSurfaceInteractionImplemented).toBe(false)
    }

    const acrylic = results.find(r => r.scenarioId === "acrylic-high-body-height")!
    const oil = results.find(r => r.scenarioId === "oil-high-body-height")!
    expect(Number(acrylic.metrics?.acrylicHoldScore)).toBeGreaterThan(0)
    expect(Number(oil.metrics?.oilCreaminessScore)).toBeGreaterThan(0)
    expect(Number(oil.metrics?.broadRaisedPct)).toBeGreaterThan(Number(acrylic.metrics?.broadRaisedPct))
  })

  it("oil surface-interaction batch returns pass or warning results with scoped metrics", async () => {
    const results = await Promise.all(OIL_SURFACE_INTERACTION_IDS.map(id => runScenario(id)))
    for (const result of results) {
      expect(result.status === "pass" || result.status === "warning").toBe(true)
      expect(result.metrics?.phase).toBe("4-oil-surface-interaction")
      expect(result.metrics?.batch).toBe("phase-4-oil-surface-interaction")
      expect(result.metrics?.oilSurfaceInteractionRendererImplemented).toBe(true)
      expect(result.metrics?.wetSurfaceInteractionImplemented).toBe(true)
      expect(result.metrics?.oilWetMixingEnabled).toBe(true)
      expect(result.metrics?.pickupEnabled).toBe(true)
      expect(result.metrics?.smearEnabled).toBe(true)
      expect(result.metrics?.watercolorBloomEnabled).toBe(false)
      expect(result.metrics?.acrylicLifecycleEnabled).toBe(false)
      expect(result.metrics?.paintSourceSemanticsChanged).toBe(false)
      expect(result.metrics?.brushTextureColorSource).toBe(false)
      expect(result.thumbnails?.normal).toBeDefined()
      expect(result.thumbnails?.debugViews.color).toBeDefined()
      expect(result.thumbnails?.debugViews.wetness).toBeDefined()
      expect(result.thumbnails?.debugViews.workability).toBeDefined()
      expect(result.thumbnails?.debugViews.pickup).toBeDefined()
      expect(result.thumbnails?.debugViews.height).toBeDefined()
      expect(result.thumbnails?.debugViews["surface-state"]).toBeDefined()
      expect(result.thumbnails?.debugViews["preview-final-diff"]).toBeDefined()
      expect(Number(result.metrics?.meanPickup)).toBeGreaterThan(0)
      expect(Number(result.metrics?.directionalCarryScore)).toBeGreaterThan(0.05)
      expect(Number(result.metrics?.oldColorCarryPct)).toBeGreaterThan(5)
      expect(Number(result.metrics?.bloomOutsideStrokePixels)).toBe(0)
      expect(Number(result.metrics?.previewFinalMismatchPixels)).toBe(0)
    }

    const wetThick = results.find(r => r.scenarioId === "oil-over-wet-thick-smear")!
    expect(Number(wetThick.metrics?.directionalCarryScore)).toBeGreaterThan(0.3)
    expect(Number(wetThick.metrics?.heightMovementPct)).toBeGreaterThan(10)
    expect(Number(wetThick.metrics?.heightColorAgreement)).toBeGreaterThan(0.25)

    const highPickup = results.find(r => r.scenarioId === "oil-high-pickup-color-carry")!
    expect(Number(highPickup.metrics?.directionalCarryScore)).toBeGreaterThan(0.5)
    expect(Number(highPickup.metrics?.oldColorCarryPct)).toBeGreaterThan(20)

    const dryBrush = results.find(r => r.scenarioId === "oil-dry-brush-through-wet-thick")!
    expect(Number(dryBrush.metrics?.newColorDepositPct)).toBeLessThan(30)

    const blender = results.find(r => r.scenarioId === "oil-blender-existing-paint")!
    expect(blender.metrics?.oilBlenderEnabled).toBe(true)
    expect(Number(blender.metrics?.newColorDepositPct)).toBeLessThan(2.5)

    const workable = results.find(r => r.scenarioId === "oil-remains-workable")!
    expect(Number(workable.metrics?.workabilityAfterWait)).toBeGreaterThan(0.8)
    expect(Number(workable.metrics?.drynessAfterWait)).toBeLessThan(0.1)
  })

  it("acrylic surface/lifecycle batch returns pass or warning results with scoped metrics", async () => {
    const results = await Promise.all(ACRYLIC_SURFACE_LIFECYCLE_IDS.map(id => runScenario(id)))
    for (const result of results) {
      expect(result.status === "pass" || result.status === "warning").toBe(true)
      expect(result.metrics?.phase).toBe("5-acrylic-surface-lifecycle")
      expect(result.metrics?.batch).toBe("phase-5-acrylic-surface-lifecycle")
      expect(result.metrics?.acrylicSurfaceLifecycleRendererImplemented).toBe(true)
      expect(result.metrics?.dryingLifecycleImplemented).toBe(true)
      expect(result.metrics?.wetSurfaceInteractionImplemented).toBe(true)
      expect(result.metrics?.watercolorBloomEnabled).toBe(false)
      expect(result.metrics?.oilWetMixingEnabled).toBe(false)
      expect(result.metrics?.paintSourceSemanticsChanged).toBe(false)
      expect(result.metrics?.brushTextureColorSource).toBe(false)
      expect(result.thumbnails?.normal).toBeDefined()
      expect(result.thumbnails?.debugViews.color).toBeDefined()
      expect(result.thumbnails?.debugViews.coverage).toBeDefined()
      expect(result.thumbnails?.debugViews.height).toBeDefined()
      expect(result.thumbnails?.debugViews.wetness).toBeDefined()
      expect(result.thumbnails?.debugViews.tackiness).toBeDefined()
      expect(result.thumbnails?.debugViews.dryness).toBeDefined()
      expect(result.thumbnails?.debugViews.pickup).toBeDefined()
      expect(result.thumbnails?.debugViews["surface-state"]).toBeDefined()
      expect(Number(result.metrics?.bloomOutsideStrokePixels)).toBe(0)
      expect(Number(result.metrics?.previewFinalMismatchPixels)).toBe(0)
    }

    const wetThin = results.find(r => r.scenarioId === "acrylic-over-wet-thin-blend")!
    expect(Number(wetThin.metrics?.meanPickup)).toBeLessThan(0.25)
    expect(Number(wetThin.metrics?.oldColorCarryPct)).toBeGreaterThan(1)
    expect(Number(wetThin.metrics?.oldColorCarryPct)).toBeLessThan(30)

    const wetThick = results.find(r => r.scenarioId === "acrylic-over-wet-thick-partial-smear")!
    expect(Number(wetThick.metrics?.heightMovementPct)).toBeGreaterThan(5)
    expect(Number(wetThick.metrics?.movedExistingPaintPct)).toBeLessThan(35)

    const tacky = results.find(r => r.scenarioId === "acrylic-over-tacky-drag")!
    expect(Number(tacky.metrics?.tackyBreakupPct)).toBeGreaterThan(20)
    expect(Number(tacky.metrics?.meanTackiness)).toBeGreaterThan(0.35)

    const dryThin = results.find(r => r.scenarioId === "acrylic-over-dry-thin-layer")!
    expect(Number(dryThin.metrics?.cleanLayerPct)).toBeGreaterThan(55)
    expect(Number(dryThin.metrics?.dryPickupPct)).toBeLessThan(2)
    expect(Number(dryThin.metrics?.drySmearPct)).toBeLessThan(2)

    const dryThick = results.find(r => r.scenarioId === "acrylic-dry-brush-over-dry-thick")!
    expect(Number(dryThick.metrics?.ridgeCatchPct)).toBeGreaterThan(25)
    expect(Number(dryThick.metrics?.valleyFillPct)).toBeLessThan(25)
    expect(dryThick.thumbnails?.debugViews.normal).toBeDefined()

    const lifecycle = results.find(r => r.scenarioId === "acrylic-wet-tacky-dry-lifecycle")!
    expect(Number(lifecycle.metrics?.wetCheckpointWetness)).toBeGreaterThan(0.4)
    expect(Number(lifecycle.metrics?.tackyCheckpointTackiness)).toBeGreaterThan(0.4)
    expect(Number(lifecycle.metrics?.dryCheckpointDryness)).toBeGreaterThan(0.4)
  })

  it("oil/acrylic comparison batch returns pass or warning results with side-by-side behavior metrics", async () => {
    const results = await Promise.all(OIL_ACRYLIC_COMPARISON_IDS.map(id => runScenario(id)))
    for (const result of results) {
      expect(result.status === "pass" || result.status === "warning").toBe(true)
      expect(result.metrics?.phase).toBe("6-oil-acrylic-comparison")
      expect(result.metrics?.batch).toBe("phase-6-oil-acrylic-comparison")
      expect(result.metrics?.oilAcrylicComparisonRendererImplemented).toBe(true)
      expect(result.metrics?.comparisonScenarioImplemented).toBe(true)
      expect(result.metrics?.phase7BossFightsImplemented).toBe(false)
      expect(result.metrics?.evidenceSource).toBe("production-engine")
      expect(result.metrics?.finalMaterialSimulationImplemented).toBe(true)
      expect(result.metrics?.samePaintSourceSamplesMatched).toBe(true)
      expect(Number(result.metrics?.paintSourceColorDelta)).toBe(0)
      expect(result.metrics?.sameStrokePath).toBe(true)
      expect(result.metrics?.sameBrushContactPattern).toBe(true)
      expect(result.metrics?.sameNominalFlowLoadBodyInputs).toBe(true)
      expect(result.metrics?.watercolorBloomEnabled).toBe(false)
      expect(result.metrics?.paintSourceSemanticsChanged).toBe(false)
      expect(result.metrics?.brushTextureColorSource).toBe(false)
      expect(result.thumbnails?.normal).toBeDefined()
      expect(result.thumbnails?.debugViews.color).toBeDefined()
      expect(result.thumbnails?.debugViews.coverage).toBeDefined()
      expect(result.thumbnails?.debugViews.height).toBeDefined()
      expect(result.thumbnails?.debugViews.normal).toBeDefined()
      expect(result.thumbnails?.debugViews.wetness).toBeDefined()
      expect(result.thumbnails?.debugViews.workability).toBeDefined()
      expect(result.thumbnails?.debugViews.pickup).toBeDefined()
      expect(result.thumbnails?.debugViews["surface-state"]).toBeDefined()
      expect(result.thumbnails?.debugViews["preview-final-diff"]).toBeDefined()
      expect(Number(result.metrics?.visualSeparationScore)).toBeGreaterThan(0.025)
      expect(Number(result.metrics?.bloomOutsideStrokePixels)).toBe(0)
      expect(Number(result.metrics?.previewFinalMismatchPixels)).toBe(0)
    }

    const blank = results.find(r => r.scenarioId === "oil-vs-acrylic-blank")!
    expect(Number(blank.metrics?.oilMeanWetness)).toBeGreaterThan(Number(blank.metrics?.acrylicMeanWetness))
    expect(Number(blank.metrics?.oilMeanWorkability)).toBeGreaterThan(Number(blank.metrics?.acrylicMeanWorkability))
    expect(Number(blank.metrics?.acrylicMeanCoverage)).toBeGreaterThan(Number(blank.metrics?.oilMeanCoverage))

    const wetThick = results.find(r => r.scenarioId === "oil-vs-acrylic-over-wet-thick")!
    expect(Number(wetThick.metrics?.oilMeanPickup)).toBeGreaterThan(Number(wetThick.metrics?.acrylicMeanPickup))
    expect(Number(wetThick.metrics?.oilMovedExistingPaintPct)).toBeGreaterThan(Number(wetThick.metrics?.acrylicMovedExistingPaintPct))
    expect(Number(wetThick.metrics?.oilHeightMovementPct)).toBeGreaterThan(Number(wetThick.metrics?.acrylicHeightMovementPct))
    expect(Number(wetThick.metrics?.acrylicStructureRetentionPct)).toBeGreaterThan(Number(wetThick.metrics?.oilStructureRetentionPct))

    const dryRidges = results.find(r => r.scenarioId === "oil-vs-acrylic-dry-brush-over-ridges")!
    expect(dryRidges.thumbnails?.debugViews.dryness).toBeDefined()
    expect(Number(dryRidges.metrics?.oilMeanPickup)).toBeGreaterThan(Number(dryRidges.metrics?.acrylicMeanPickup))
    expect(Number(dryRidges.metrics?.oilMovedExistingPaintPct)).toBeGreaterThan(Number(dryRidges.metrics?.acrylicMovedExistingPaintPct))
    expect(Number(dryRidges.metrics?.acrylicRidgeCatchPct)).toBeGreaterThan(25)
    expect(Number(dryRidges.metrics?.acrylicValleyFillPct)).toBeLessThan(25)
    expect(Number(dryRidges.metrics?.acrylicDrySmearPct)).toBeLessThan(5)
  })

  it("combined boss-fight batch returns production-engine evidence for composed behaviors", async () => {
    const results = await Promise.all(BOSS_FIGHT_IDS.map(id => runScenario(id)))
    for (const result of results) {
      expect(result.status).toBe("pass")
      expect(result.metrics?.phase).toBe("7-combined-production-boss-fights")
      expect(result.metrics?.batch).toBe("phase-7-combined-production-boss-fights")
      expect(result.metrics?.phase7BossFightsImplemented).toBe(true)
      expect(result.metrics?.bossFightScenarioImplemented).toBe(true)
      expect(result.metrics?.evidenceSource).toBe("production-engine")
      expect(result.metrics?.finalMaterialSimulationImplemented).toBe(true)
      expect(result.metrics?.paintSourceSemanticsChanged).toBe(false)
      expect(result.metrics?.brushTextureColorSource).toBe(false)
      expect(result.metrics?.watercolorBloomEnabled).toBe(false)
      expect(result.thumbnails?.normal).toBeDefined()
      expect(result.thumbnails?.debugViews.color).toBeDefined()
      expect(result.thumbnails?.debugViews.coverage).toBeDefined()
      expect(result.thumbnails?.debugViews.height).toBeDefined()
      expect(result.thumbnails?.debugViews.normal).toBeDefined()
      expect(result.thumbnails?.debugViews["surface-state"]).toBeDefined()
      expect(result.thumbnails?.debugViews["preview-final-diff"]).toBeDefined()
      expect(Number(result.metrics?.previewComparedPixels)).toBeGreaterThan(0)
      expect(Number(result.metrics?.previewFinalMismatchPixels)).toBe(0)
    }

    const acrylicGradient = results.find(r => r.scenarioId === "boss-acrylic-gradient-over-dry-thick-textured")!
    expect(acrylicGradient.metrics?.gradientPaintSourceUsed).toBe(true)
    expect(acrylicGradient.metrics?.brushTextureUsed).toBe(true)
    expect(Number(acrylicGradient.metrics?.ridgeCatchPct)).toBeGreaterThan(20)
    expect(Number(acrylicGradient.metrics?.drySmearPct)).toBeLessThan(5)

    const oilPickup = results.find(r => r.scenarioId === "boss-oil-wet-thick-high-pickup-height")!
    expect(oilPickup.metrics?.imagePaintSourceUsed).toBe(true)
    expect(Number(oilPickup.metrics?.heightMovementPct)).toBeGreaterThan(8)
    expect(Number(oilPickup.metrics?.oldColorCarryPct)).toBeGreaterThan(8)

    const constrained = results.find(r => r.scenarioId === "boss-constrained-acrylic-oil-region-lock")!
    expect(constrained.metrics?.constraintApplied).toBe(true)
    expect(Number(constrained.metrics?.constraintLeakPixels)).toBe(0)

    const comparison = results.find(r => r.scenarioId === "boss-oil-vs-acrylic-same-source-same-surface")!
    expect(comparison.metrics?.patternPaintSourceUsed).toBe(true)
    expect(Number(comparison.metrics?.visualSeparationScore)).toBeGreaterThan(0.025)
    expect(Number(comparison.metrics?.oilMovedExistingPaintPct)).toBeGreaterThan(Number(comparison.metrics?.acrylicMovedExistingPaintPct))

    const undoRedo = results.find(r => r.scenarioId === "boss-undo-redo-material-interaction")!
    expect(undoRedo.metrics?.undoMaterialStateChanged).toBe(true)
    expect(undoRedo.metrics?.redoMaterialStateMatches).toBe(true)
    expect(undoRedo.metrics?.futureStrokeAfterRedoMaterialAware).toBe(true)

    const saveLoad = results.find(r => r.scenarioId === "boss-save-load-material-interaction")!
    expect(saveLoad.metrics?.richSaveLoadRoundTrip).toBe(true)
    expect(saveLoad.metrics?.importedMaterialStateMatches).toBe(true)
    expect(saveLoad.metrics?.futureStrokeAfterReloadMaterialAware).toBe(true)
  })

  it("runAll includes all implemented scenarios", async () => {
    const report = await runAll()
    expect(report.total).toBe(expectedIds.length)
    const passOrWarn = report.scenarios.filter(
      s => s.status === "pass" || s.status === "warning",
    )
    expect(passOrWarn.length).toBe(TOTAL_IMPLEMENTED)
    const notImpl = report.scenarios.filter(s => s.status === "not_implemented")
    expect(notImpl.length).toBe(0)
    expect(TOTAL_IMPLEMENTED).toBe(31)
  })
})
