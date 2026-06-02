export type SubstrateDebugChannel = 'height' | 'absorbency' | 'tooth' | 'weave' | 'beauty' | 'exaggerated-beauty'

export type SubstrateQAScenarioId = string

export type SubstrateQAScenarioStatus = 'pass' | 'warning' | 'fail' | 'not_implemented'

/** Review status for human or LLM review tracking. */
export type SubstrateReviewStatus = 'not_reviewed' | 'pass' | 'warning' | 'fail'

export type SubstrateQAScenario = {
  readonly id: SubstrateQAScenarioId
  readonly group: string
  readonly title: string
  readonly surface: string
  readonly debugChannel: SubstrateDebugChannel
  readonly status: SubstrateQAScenarioStatus
  readonly expected: readonly string[]
  readonly failureSigns: readonly string[]
  readonly thresholds: {
    readonly seamEnergyRatio?: number
    readonly gridAutocorrelationMax?: number
    readonly channelStddevMin?: number
    readonly channelStddevMax?: number
  }
  /** Optional brush preset id for stroke-based scenarios. */
  readonly brushId?: string
  /** Optional stroke pressure (0-1). */
  readonly pressure?: number
  /** Optional number of passes. */
  readonly passCount?: number
  /** Optional review strength multiplier. */
  readonly reviewStrength?: number
}

export type SubstrateMetricPacket = {
  readonly scenarioId: SubstrateQAScenarioId
  readonly seamEnergyRatio: number | null
  readonly gridAutocorrelationPeak: number | null
  readonly channelStats: Record<string, { min: number; max: number; mean: number; stddev: number }> | null
  readonly blankPass: boolean | null
}

/** Extended report entry with review fields. */
export type SubstrateQAReportEntry = {
  readonly scenarioId: SubstrateQAScenarioId
  readonly title: string
  readonly surface: string
  readonly debugChannel: SubstrateDebugChannel
  readonly status: SubstrateQAScenarioStatus
  readonly screenshotPath: string | null
  readonly expected: readonly string[]
  readonly failureSigns: readonly string[]
  readonly thresholds: Record<string, number | undefined>
  readonly metrics: SubstrateMetricPacket | null
  readonly humanReviewNotes: string
  readonly llmReviewPrompt: string
  readonly humanReviewStatus: SubstrateReviewStatus
  readonly llmReviewStatus: SubstrateReviewStatus
  readonly reviewerVerdict: SubstrateReviewStatus
}

export type SubstrateDebugViewSpec = {
  readonly id: string
  readonly label: string
  readonly channel: SubstrateDebugChannel
  readonly description: string
}
