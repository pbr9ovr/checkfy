import { describe, expect, it } from 'vitest'
import type { CheckEvent } from '../check/check-service'
import type { CheckResult, CheckStatus } from '../../shared/check'
import { createLatestResult } from './latest-result'
import { createResultPresenter } from './result-presenter'
import { makeCheckResult } from './result-fixtures'

interface Harness {
  latest: ReturnType<typeof createLatestResult>
  /** Each call on a window collaborator, as `popup.show`, `status.close` and so on, in order. */
  calls: string[]
  presenter: ReturnType<typeof createResultPresenter>
}

function harness(): Harness {
  const calls: string[] = []
  const latest = createLatestResult()
  const presenter = createResultPresenter({
    latest,
    popup: {
      show() {
        calls.push('popup.show')
      },
      close() {
        calls.push('popup.close')
      }
    },
    status: {
      show() {
        calls.push('status.show')
      },
      close() {
        calls.push('status.close')
      }
    },
    analysis: {
      open() {
        calls.push('analysis.open')
      },
      close() {
        calls.push('analysis.close')
      }
    }
  })
  return { latest, calls, presenter }
}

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

function progress(checkId: string, stage: 'searching' | 'assessing'): CheckEvent {
  return { type: 'progress', payload: { checkId, stage } }
}

function finishedWith(result: CheckResult): CheckEvent {
  return { type: 'finished', payload: result }
}

/** A result with no rating and no citations, which is valid for every status but `rated`. */
function resultWithStatus(status: CheckStatus, checkId = 'check-test-1'): CheckResult {
  return makeCheckResult({
    checkId,
    status,
    rating: null,
    supporting: [],
    contradicting: [],
    reasoning: ''
  })
}

const FAILURES: CheckStatus[] = ['not-configured', 'offline', 'timeout', 'search-failed', 'model-failed', 'error']

describe('createResultPresenter', () => {
  it('started closes the popup and the analysis window and shows the status window', () => {
    const { calls, presenter } = harness()

    presenter.handle(started('check-1'))

    expect(calls).toEqual(['popup.close', 'analysis.close', 'status.show'])
  })

  it('progress applies to the latest result and opens and closes no window', () => {
    const { latest, calls, presenter } = harness()
    presenter.handle(started('check-1'))
    calls.length = 0

    presenter.handle(progress('check-1', 'searching'))
    expect(latest.get()).toMatchObject({ phase: 'checking', stage: 'searching' })
    presenter.handle(progress('check-1', 'assessing'))
    expect(latest.get()).toMatchObject({ phase: 'checking', stage: 'assessing' })
    presenter.handle(progress('check-0', 'searching'))
    expect(latest.get()).toMatchObject({ phase: 'checking', stage: 'assessing' })

    expect(calls).toEqual([])
  })

  it('a rated finish closes the status window and shows the popup', () => {
    const { calls, presenter } = harness()
    const result = makeCheckResult()
    presenter.handle(started(result.checkId))
    calls.length = 0

    presenter.handle(finishedWith(result))

    expect(calls).toEqual(['status.close', 'popup.show'])
  })

  it.each<CheckStatus>(['no-results', 'not-enough-evidence'])('%s shows the popup too', (status) => {
    const { calls, presenter } = harness()
    const result = resultWithStatus(status)
    presenter.handle(started(result.checkId))
    calls.length = 0

    presenter.handle(finishedWith(result))

    expect(calls).toEqual(['status.close', 'popup.show'])
  })

  it.each<CheckStatus>(FAILURES)('a %s failure shows the status window and no popup', (status) => {
    const { calls, presenter } = harness()
    const result = resultWithStatus(status)
    presenter.handle(started(result.checkId))
    calls.length = 0

    presenter.handle(finishedWith(result))

    expect(calls).toEqual(['status.show'])
  })

  it('a cancelled check shows nothing new, and neither does a replaced check ending after the newer started', () => {
    const { latest, calls, presenter } = harness()
    presenter.handle(started('check-1'))
    presenter.handle(progress('check-1', 'searching'))
    calls.length = 0

    // The user's Cancel in the open status window: it reads the new state on its own.
    presenter.handle(finishedWith(resultWithStatus('cancelled', 'check-1')))
    expect(latest.get()).toMatchObject({ phase: 'finished' })
    expect(calls).toEqual([])

    presenter.handle(started('check-2'))
    presenter.handle(started('check-3'))
    calls.length = 0

    presenter.handle(finishedWith(resultWithStatus('cancelled', 'check-2')))
    expect(calls).toEqual([])

    presenter.handle(finishedWith(resultWithStatus('cancelled', 'check-3')))
    expect(calls).toEqual([])
  })

  it('a finished event for another check is ignored', () => {
    const { calls, presenter } = harness()
    presenter.handle(started('check-2'))
    calls.length = 0

    presenter.handle(finishedWith(makeCheckResult({ checkId: 'check-1' })))

    expect(calls).toEqual([])
    expect(presenter.openAnalysis()).toEqual({ ok: false, reason: 'no-result' })
  })

  it('a new check closes the popup of the previous result', () => {
    const { calls, presenter } = harness()
    presenter.handle(started('check-1'))
    presenter.handle(finishedWith(makeCheckResult({ checkId: 'check-1' })))
    calls.length = 0

    presenter.handle(started('check-2'))

    expect(calls).toEqual(['popup.close', 'analysis.close', 'status.show'])
  })

  it('openAnalysis with a finished result opens the analysis, then closes the status window and the popup', () => {
    const { calls, presenter } = harness()
    presenter.handle(started('check-test-1'))
    presenter.handle(finishedWith(makeCheckResult()))
    calls.length = 0

    expect(presenter.openAnalysis()).toEqual({ ok: true })
    expect(calls).toEqual(['analysis.open', 'status.close', 'popup.close'])
  })

  it('openAnalysis without a finished result is no-result and opens nothing', () => {
    const { calls, presenter } = harness()

    expect(presenter.openAnalysis()).toEqual({ ok: false, reason: 'no-result' })

    presenter.handle(started('check-1'))
    calls.length = 0

    expect(presenter.openAnalysis()).toEqual({ ok: false, reason: 'no-result' })
    expect(calls).toEqual([])
  })

  it.each<CheckStatus>(FAILURES)('openAnalysis after a finished %s failure is no-result and opens nothing', (status) => {
    const { calls, presenter } = harness()
    const result = resultWithStatus(status)
    presenter.handle(started(result.checkId))
    presenter.handle(finishedWith(result))
    calls.length = 0

    expect(presenter.openAnalysis()).toEqual({ ok: false, reason: 'no-result' })
    expect(calls).toEqual([])
  })

  it('after dispose, progress is ignored', () => {
    const { latest, presenter } = harness()
    presenter.handle(started('check-1'))
    presenter.dispose()

    presenter.handle(progress('check-1', 'searching'))

    expect(latest.get()).not.toHaveProperty('stage')
  })

  it('after dispose the popup is closed and events change nothing', () => {
    const { calls, presenter } = harness()
    presenter.handle(started('check-test-1'))
    presenter.handle(finishedWith(makeCheckResult()))
    calls.length = 0

    presenter.dispose()
    expect(calls).toEqual(['popup.close'])

    presenter.handle(started('check-2'))
    presenter.handle(finishedWith(resultWithStatus('cancelled', 'check-2')))
    presenter.dispose()

    expect(calls).toEqual(['popup.close'])
  })

  it('after dispose, openAnalysis opens and shows nothing', () => {
    const { calls, presenter } = harness()
    presenter.handle(started('check-test-1'))
    presenter.handle(finishedWith(makeCheckResult()))
    presenter.dispose()
    calls.length = 0

    expect(presenter.openAnalysis()).toEqual({ ok: false, reason: 'no-result' })

    expect(calls).toEqual([])
  })
})
