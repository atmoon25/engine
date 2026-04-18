type PerfHost = { performance?: { now?: () => number } }

export const now = (): number => {
  const g = globalThis as unknown as PerfHost
  if (g.performance?.now) return g.performance.now()
  return Date.now()
}
