export type SubstrateDebugChannel = 'height' | 'absorbency' | 'tooth' | 'weave' | 'beauty' | 'exaggerated-beauty'

export type SubstrateQAScenarioId = string

export type SubstrateQAScenarioStatus = 'pass' | 'warning' | 'fail' | 'not_implemented'

export type SubstrateQAScenario = {
  readonly id: SubstrateQAScenarioId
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
}

export type SubstrateMetricPacket = {
  readonly scenarioId: SubstrateQAScenarioId
  readonly seamEnergyRatio: number | null
  readonly gridAutocorrelationPeak: number | null
  readonly channelStats: Record<string, { min: number; max: number; mean: number; stddev: number }> | null
  readonly blankPass: boolean | null
}

export type SubstrateDebugViewSpec = {
  readonly id: string
  readonly label: string
  readonly channel: SubstrateDebugChannel
  readonly description: string
}
