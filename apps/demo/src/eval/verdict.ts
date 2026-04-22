/**
 * Turn a list of check results into a single `Verdict`.
 *
 *   PASS    — every check passed and the render completed cleanly
 *   PARTIAL — some checks failed but the intent is flagged as having
 *             known limitations (so the failures aren't new regressions)
 *   FAIL    — one or more checks failed with no known-limitation tag
 *   UNCLEAR — the render itself failed (no metrics to check against)
 */

import type { CheckResult, EvalIntent, Verdict } from './types.js'

export const rollUpVerdict = (args: {
  readonly intent: EvalIntent
  readonly renderOk: boolean
  readonly checks: readonly CheckResult[]
}): Verdict => {
  const { intent, renderOk, checks } = args
  if (!renderOk) return 'UNCLEAR'
  if (checks.length === 0) return 'UNCLEAR'
  const failing = checks.filter(c => !c.pass)
  if (failing.length === 0) return 'PASS'
  const hasKnownLimitation = (intent.knownLimitations?.length ?? 0) > 0
  return hasKnownLimitation ? 'PARTIAL' : 'FAIL'
}

export const formatVerdict = (v: Verdict): string => {
  switch (v) {
    case 'PASS': return 'PASS'
    case 'PARTIAL': return 'PARTIAL'
    case 'FAIL': return 'FAIL'
    case 'UNCLEAR': return 'UNCLEAR'
  }
}
