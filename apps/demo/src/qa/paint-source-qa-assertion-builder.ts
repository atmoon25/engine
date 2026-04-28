/**
 * Small builder used inside scenario implementations to record
 * pass/fail assertions without callers manually constructing the
 * result list each time.
 *
 * Usage:
 *   const ab = createAssertionBuilder()
 *   ab.expect('preview written', preview != null)
 *   ab.expect('no fringe', fringe.fringePixelCount === 0,
 *     `fringe pixels=${fringe.fringePixelCount}`)
 *   const list = ab.build()
 */

import type { PaintSourceQAAssertionResult } from './paint-source-qa-types.js'

export type AssertionBuilder = {
  expect(name: string, passed: boolean, message?: string): void
  build(): readonly PaintSourceQAAssertionResult[]
  allPassed(): boolean
}

export const createAssertionBuilder = (): AssertionBuilder => {
  const results: PaintSourceQAAssertionResult[] = []
  return {
    expect: (name, passed, message) => {
      const entry: PaintSourceQAAssertionResult = passed
        ? { name, passed: true }
        : message !== undefined
          ? { name, passed: false, message }
          : { name, passed: false }
      results.push(entry)
    },
    build: () => results.slice(),
    allPassed: () => results.every(r => r.passed),
  }
}
