import { describe, it, expect } from 'vitest'
import {
  toOperationResult, operationOk, operationBlocked, operationDegraded,
  operationFailed, fromEngineError,
} from '../../src/types/operation-result.js'
import { ok, err } from '../../src/util/result.js'

describe('toOperationResult — EngineResult → OperationResult mapping', () => {
  it('ok → success with data', () => {
    const r = toOperationResult(ok({ n: 1 }))
    expect(r.status).toBe('success')
    expect(r.data).toEqual({ n: 1 })
  })

  it('blocked error → blocked status with code/reason', () => {
    const r = toOperationResult(err('blocked', 'stroke active'))
    expect(r.status).toBe('blocked')
    expect(r.reason).toBe('stroke active')
    expect(r.code).toBe('blocked')
  })

  it('non-blocked error → failed status (e.g., invalid_state)', () => {
    const r = toOperationResult(err('invalid_state', 'no doc'))
    expect(r.status).toBe('failed')
    expect(r.code).toBe('invalid_state')
  })

  it('missing_target → failed', () => {
    const r = toOperationResult(err('missing_target', 'layer gone'))
    expect(r.status).toBe('failed')
    expect(r.code).toBe('missing_target')
  })

  it('renderer_failure → failed', () => {
    const r = toOperationResult(err('renderer_failure', 'ctx lost'))
    expect(r.status).toBe('failed')
    expect(r.code).toBe('renderer_failure')
  })

  it('includes warnings in the mapped result (as strings)', () => {
    const r = toOperationResult(ok(1, [{ code: 'w1', message: 'slow' }]))
    expect(r.warnings).toEqual(['[w1] slow'])
  })

  it('omits warnings when EngineResult carries none', () => {
    const r = toOperationResult(ok(1))
    expect(r.warnings).toBeUndefined()
  })
})

describe('operationOk / operationBlocked / operationDegraded / operationFailed helpers', () => {
  it('operationOk → success', () => {
    expect(operationOk(42).status).toBe('success')
    expect(operationOk(42).data).toBe(42)
  })

  it('operationOk accepts warnings', () => {
    const r = operationOk(1, ['slow start'])
    expect(r.warnings).toEqual(['slow start'])
  })

  it('operationBlocked carries reason + default code', () => {
    const r = operationBlocked('stroke active')
    expect(r.status).toBe('blocked')
    expect(r.reason).toBe('stroke active')
    expect(r.code).toBe('blocked')
  })

  it('operationDegraded keeps data + reason', () => {
    const r = operationDegraded({ x: 1 }, 'low-fi fallback', ['used fallback shape'])
    expect(r.status).toBe('degraded')
    expect(r.data).toEqual({ x: 1 })
    expect(r.reason).toBe('low-fi fallback')
    expect(r.warnings).toEqual(['used fallback shape'])
  })

  it('operationFailed carries reason + code', () => {
    const r = operationFailed('boom', 'internal')
    expect(r.status).toBe('failed')
    expect(r.reason).toBe('boom')
    expect(r.code).toBe('internal')
  })
})

describe('fromEngineError', () => {
  it('blocked EngineError → blocked OperationResult', () => {
    const r = fromEngineError({ code: 'blocked', message: 'x' })
    expect(r.status).toBe('blocked')
  })

  it('non-blocked EngineError → failed OperationResult', () => {
    const r = fromEngineError({ code: 'invalid_argument', message: 'bad' })
    expect(r.status).toBe('failed')
    expect(r.code).toBe('invalid_argument')
  })
})

describe('OperationResult status union completeness', () => {
  it('all 4 statuses are producible', () => {
    expect(operationOk(0).status).toBe('success')
    expect(operationBlocked('x').status).toBe('blocked')
    expect(operationDegraded(0, 'r').status).toBe('degraded')
    expect(operationFailed('x').status).toBe('failed')
  })
})
