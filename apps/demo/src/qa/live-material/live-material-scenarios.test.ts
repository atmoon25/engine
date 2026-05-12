import { describe, expect, it } from "vitest"
import { runAll, runScenario } from "./live-material-harness.js"
import { ACRYLIC_BLANK_DEPOSIT_IDS } from "./live-material-acrylic-blank-deposit.js"
import { OIL_BLANK_DEPOSIT_IDS } from "./live-material-oil-blank-deposit.js"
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
]

const TOTAL_BLANK_DEPOSIT = ACRYLIC_BLANK_DEPOSIT_IDS.length + OIL_BLANK_DEPOSIT_IDS.length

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
  it("returns a structured not_implemented result for unimplemented scenarios", async () => {
    const result = await runScenario("acrylic-high-body-height")
    expect(result.scenarioId).toBe("acrylic-high-body-height")
    expect(result.status).toBe("not_implemented")
    expect(result.expected.length).toBeGreaterThan(0)
    expect(result.failureSigns.length).toBeGreaterThan(0)
    expect(result.requiredDebugViews.length).toBeGreaterThan(0)
    expect(result.metrics?.finalMaterialSimulationImplemented).toBe(false)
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

  it("keeps adjacent height and wet-surface regressions unimplemented", async () => {
    const adjacent = await Promise.all([
      runScenario("acrylic-high-body-height"),
      runScenario("acrylic-over-wet-thin-blend"),
      runScenario("oil-over-wet-thin-mix"),
      runScenario("oil-high-body-height"),
    ])
    expect(adjacent.map(r => r.status)).toEqual(["not_implemented", "not_implemented", "not_implemented", "not_implemented"])
    for (const result of adjacent) {
      expect(result.metrics?.blankDepositRendererImplemented ?? true).toBe(false)
      expect(result.metrics?.finalMaterialSimulationImplemented).toBe(false)
    }
  })

  it("runAll includes all implemented scenarios", async () => {
    const report = await runAll()
    expect(report.total).toBe(expectedIds.length)
    const passOrWarn = report.scenarios.filter(
      s => s.status === "pass" || s.status === "warning",
    )
    expect(passOrWarn.length).toBe(TOTAL_BLANK_DEPOSIT)
    const notImpl = report.scenarios.filter(s => s.status === "not_implemented")
    expect(notImpl.length).toBe(expectedIds.length - TOTAL_BLANK_DEPOSIT)
  })
})
