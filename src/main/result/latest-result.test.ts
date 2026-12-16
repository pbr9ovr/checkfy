import { describe, expect, it } from 'vitest'
import type { CheckEvent } from '../check/check-service'
import { createLatestResult } from './latest-result'
import { makeCheckResult } from './result-fixtures'

function started(checkId: string): CheckEvent {
  return {
    type: 'started',
    payload: {
      checkId,
      claim: 'Water boils at 100 degrees Celsius.',
      source: 'screenshot',
      startedAt: '2026-01-01T00:00:00.000Z'
    }
  }
}

function progress(checkId: string, stage: 'searching' | 'assessing' = 'searching'): CheckEvent {
  return { type: 'progress', payload: { checkId, stage } }
}

function finished(checkId: string, status: 'rated' | 'cancelled' = 'rated'): CheckEvent {
  return {
    type: 'finished',
    payload:
      status === 'rated'
        ? makeCheckResult({ checkId })
        : makeCheckResult({
            checkId,
            status,
            rating: null,
            supporting: [],
            contradicting: [],
            reasoning: ''
          })
  }
}

describe('createLatestResult', () => {
  it('starts idle', () => {
    expect(createLatestResult().get()).toEqual({ phase: 'idle' })
  })

  it('started gives checking with the started payload', () => {
    const latest = createLatestResult()
    const event = started('check-1')

    expect(latest.apply(event)).toBe(true)
    expect(latest.get()).toEqual({
      phase: 'checking',
      started: event.type === 'started' ? event.payload : undefined
    })
  })

  it('finished with the running checkId gives finished and returns true', () => {
    const latest = createLatestResult()
    latest.apply(started('check-1'))
    const event = finished('check-1')

    expect(latest.apply(event)).toBe(true)
    expect(latest.get()).toEqual({
      phase: 'finished',
      result: event.type === 'finished' ? event.payload : undefined
    })
  })

  it('finished with another checkId is ignored and returns false (a replaced check ends cancelled after the newer started)', () => {
    const latest = createLatestResult()
    const running = started('check-2')
    latest.apply(running)

    expect(latest.apply(finished('check-1', 'cancelled'))).toBe(false)
    expect(latest.get()).toEqual({
      phase: 'checking',
      started: running.type === 'started' ? running.payload : undefined
    })
  })

  it('finished while idle, or a second finished for the same check, is ignored', () => {
    const latest = createLatestResult()

    expect(latest.apply(finished('check-1'))).toBe(false)
    expect(latest.get()).toEqual({ phase: 'idle' })

    latest.apply(started('check-1'))
    const first = finished('check-1')
    expect(latest.apply(first)).toBe(true)

    expect(latest.apply(finished('check-1', 'cancelled'))).toBe(false)
    expect(latest.get()).toEqual({
      phase: 'finished',
      result: first.type === 'finished' ? first.payload : undefined
    })
  })

  it('progress for the running check sets its stage and returns true; a later stage replaces it', () => {
    const latest = createLatestResult()
    const running = started('check-1')
    latest.apply(running)
    expect(latest.get()).not.toHaveProperty('stage')

    expect(latest.apply(progress('check-1', 'searching'))).toBe(true)
    expect(latest.get()).toEqual({
      phase: 'checking',
      started: running.type === 'started' ? running.payload : undefined,
      stage: 'searching'
    })

    expect(latest.apply(progress('check-1', 'assessing'))).toBe(true)
    expect(latest.get()).toMatchObject({ phase: 'checking', stage: 'assessing' })
  })

  it('progress for another checkId is ignored and returns false', () => {
    const latest = createLatestResult()
    latest.apply(started('check-2'))
    latest.apply(progress('check-2', 'searching'))

    expect(latest.apply(progress('check-1', 'assessing'))).toBe(false)
    expect(latest.get()).toMatchObject({ phase: 'checking', stage: 'searching' })
  })

  it('progress while idle, or after finished, is ignored and returns false', () => {
    const latest = createLatestResult()

    expect(latest.apply(progress('check-1'))).toBe(false)
    expect(latest.get()).toEqual({ phase: 'idle' })

    latest.apply(started('check-1'))
    const done = finished('check-1')
    latest.apply(done)

    expect(latest.apply(progress('check-1', 'assessing'))).toBe(false)
    expect(latest.get()).toEqual({
      phase: 'finished',
      result: done.type === 'finished' ? done.payload : undefined
    })
  })

  it('a new started drops the stage of the previous check', () => {
    const latest = createLatestResult()
    latest.apply(started('check-1'))
    latest.apply(progress('check-1', 'assessing'))

    latest.apply(started('check-2'))

    expect(latest.get()).not.toHaveProperty('stage')
  })

  it('finished is accepted only as finished, never as progress', () => {
    const latest = createLatestResult()
    latest.apply(started('check-1'))
    latest.apply(progress('check-1', 'searching'))

    expect(latest.apply(finished('check-1'))).toBe(true)
    expect(latest.get()).toMatchObject({ phase: 'finished' })
    expect(latest.get()).not.toHaveProperty('stage')
  })

  it('a new started drops the previous result, so only one state is held', () => {
    const latest = createLatestResult()
    latest.apply(started('check-1'))
    latest.apply(finished('check-1'))

    const next = started('check-2')
    expect(latest.apply(next)).toBe(true)

    const state = latest.get()
    expect(state).toEqual({
      phase: 'checking',
      started: next.type === 'started' ? next.payload : undefined
    })
    expect(JSON.stringify(state)).not.toContain('check-1')
  })
})
