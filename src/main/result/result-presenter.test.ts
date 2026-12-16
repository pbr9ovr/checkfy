import { describe, expect, it } from 'vitest'
import type { CheckEvent } from '../check/check-service'
import type { CheckResult, CheckStatus } from '../../shared/check'
import { createLatestResult } from './latest-result'
import { createResultPresenter } from './result-presenter'
import { makeCheckResult } from './result-fixtures'
import { buildToastContent } from './toast-content'
import type { ToastContent } from './toast-content'

interface Harness {
  latest: ReturnType<typeof createLatestResult>
  calls: string[]
  toasts: { content: ToastContent; onClick: () => void }[]
  presenter: ReturnType<typeof createResultPresenter>
}

function harness(): Harness {
  const calls: string[] = []
  const toasts: Harness['toasts'] = []
  const latest = createLatestResult()
  const presenter = createResultPresenter({
    latest,
    toasts: {
      show(content, onClick) {
        calls.push('toasts.show')
        toasts.push({ content, onClick })
        return true
      },
      closeCurrent() {
        calls.push('toasts.closeCurrent')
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
  return { latest, calls, toasts, presenter }
}

function started(checkId: string): CheckEvent {
  return {
    type: 'started',
    payload: { checkId, claim: 'Water boils at 100 degrees Celsius.', startedAt: '2026-01-01T00:00:00.000Z' }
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

describe('createResultPresenter', () => {
  it('started closes the previous toast and analysis window and shows the status window', () => {
    const { calls, presenter } = harness()

    presenter.handle(started('check-1'))

    expect(calls).toEqual(['toasts.closeCurrent', 'analysis.close', 'status.show'])
  })

  it('progress applies to the latest result and shows, closes and toasts nothing', () => {
    const { latest, calls, toasts, presenter } = harness()
    presenter.handle(started('check-1'))
    calls.length = 0

    presenter.handle(progress('check-1', 'searching'))
    expect(latest.get()).toMatchObject({ phase: 'checking', stage: 'searching' })
    presenter.handle(progress('check-1', 'assessing'))
    expect(latest.get()).toMatchObject({ phase: 'checking', stage: 'assessing' })
    presenter.handle(progress('check-0', 'searching'))
    expect(latest.get()).toMatchObject({ phase: 'checking', stage: 'assessing' })

    expect(calls).toEqual([])
    expect(toasts).toHaveLength(0)
  })

  it('a user cancel still shows nothing new: the open status window refreshes on finished and no toast comes', () => {
    const { latest, calls, toasts, presenter } = harness()
    presenter.handle(started('check-1'))
    presenter.handle(progress('check-1', 'searching'))
    calls.length = 0

    presenter.handle(finishedWith(resultWithStatus('cancelled', 'check-1')))

    expect(latest.get()).toMatchObject({ phase: 'finished' })
    expect(calls).toEqual([])
    expect(toasts).toHaveLength(0)
  })

  it('finished for the running check shows the status window and one toast built by buildToastContent', () => {
    const { calls, toasts, presenter } = harness()
    const result = makeCheckResult()
    presenter.handle(started(result.checkId))
    calls.length = 0

    presenter.handle(finishedWith(result))

    expect(calls).toEqual(['status.show', 'toasts.show'])
    expect(toasts).toHaveLength(1)
    expect(toasts[0].content).toEqual(buildToastContent(result))
  })

  it.each<CheckStatus>(['no-results', 'not-enough-evidence'])('%s toasts with N/A', (status) => {
    const { calls, toasts, presenter } = harness()
    const result = resultWithStatus(status)
    presenter.handle(started(result.checkId))
    calls.length = 0

    presenter.handle(finishedWith(result))

    expect(calls).toEqual(['status.show', 'toasts.show'])
    expect(toasts).toHaveLength(1)
    expect(toasts[0].content.title.startsWith('Evidence support N/A')).toBe(true)
  })

  it.each<CheckStatus>(['not-configured', 'offline', 'timeout', 'search-failed', 'model-failed', 'error'])(
    'a %s failure shows the status window and no toast',
    (status) => {
      const { calls, toasts, presenter } = harness()
      const result = resultWithStatus(status)
      presenter.handle(started(result.checkId))
      calls.length = 0

      presenter.handle(finishedWith(result))

      expect(calls).toEqual(['status.show'])
      expect(toasts).toHaveLength(0)
    }
  )

  it('a cancelled check shows nothing new and no toast, and neither does a replaced check ending after the newer started', () => {
    const { calls, toasts, presenter } = harness()
    presenter.handle(started('check-1'))
    presenter.handle(started('check-2'))
    calls.length = 0

    presenter.handle(finishedWith(resultWithStatus('cancelled', 'check-1')))
    expect(calls).toEqual([])

    presenter.handle(finishedWith(resultWithStatus('cancelled', 'check-2')))
    expect(calls).toEqual([])
    expect(toasts).toHaveLength(0)
  })

  it('a finished event for another check is ignored', () => {
    const { calls, toasts, presenter } = harness()
    presenter.handle(started('check-2'))
    calls.length = 0

    presenter.handle(finishedWith(makeCheckResult({ checkId: 'check-1' })))

    expect(calls).toEqual([])
    expect(toasts).toHaveLength(0)
    expect(presenter.openAnalysis()).toEqual({ ok: false, reason: 'no-result' })
  })

  it('clicking the latest toast opens the analysis window and closes the status window', () => {
    const { calls, toasts, presenter } = harness()
    presenter.handle(started('check-test-1'))
    presenter.handle(finishedWith(makeCheckResult()))
    calls.length = 0

    toasts[0].onClick()

    expect(calls).toEqual(['analysis.open', 'status.close'])
  })

  it('clicking a stale toast opens no analysis and shows the status window', () => {
    const { calls, toasts, presenter } = harness()
    presenter.handle(started('check-1'))
    presenter.handle(finishedWith(makeCheckResult({ checkId: 'check-1' })))
    presenter.handle(started('check-2'))
    calls.length = 0

    toasts[0].onClick()

    expect(calls).toEqual(['status.show'])
  })

  it('an old toast never opens the analysis of a newer finished check, and the newer toast does', () => {
    const { calls, toasts, presenter } = harness()
    presenter.handle(started('check-1'))
    presenter.handle(finishedWith(makeCheckResult({ checkId: 'check-1' })))
    presenter.handle(started('check-2'))
    presenter.handle(finishedWith(makeCheckResult({ checkId: 'check-2' })))
    expect(toasts).toHaveLength(2)
    calls.length = 0

    toasts[0].onClick()
    expect(calls).toEqual(['status.show'])

    calls.length = 0
    toasts[1].onClick()
    expect(calls).toEqual(['analysis.open', 'status.close'])
  })

  it('openAnalysis without a finished result is no-result and opens nothing', () => {
    const { calls, presenter } = harness()

    expect(presenter.openAnalysis()).toEqual({ ok: false, reason: 'no-result' })

    presenter.handle(started('check-1'))
    calls.length = 0

    expect(presenter.openAnalysis()).toEqual({ ok: false, reason: 'no-result' })
    expect(calls).toEqual([])
  })

  it.each<CheckStatus>(['not-configured', 'offline', 'timeout', 'search-failed', 'model-failed', 'error'])(
    'openAnalysis after a finished %s failure is no-result and opens nothing',
    (status) => {
      const { calls, presenter } = harness()
      const result = resultWithStatus(status)
      presenter.handle(started(result.checkId))
      presenter.handle(finishedWith(result))
      calls.length = 0

      expect(presenter.openAnalysis()).toEqual({ ok: false, reason: 'no-result' })
      expect(calls).toEqual([])
    }
  )

  it('openAnalysis with a finished result opens the analysis window, then closes the status window', () => {
    const { calls, presenter } = harness()
    presenter.handle(started('check-test-1'))
    presenter.handle(finishedWith(makeCheckResult()))
    calls.length = 0

    expect(presenter.openAnalysis()).toEqual({ ok: true })
    expect(calls).toEqual(['analysis.open', 'status.close'])
  })

  it('after dispose, progress is ignored', () => {
    const { latest, presenter } = harness()
    presenter.handle(started('check-1'))
    presenter.dispose()

    presenter.handle(progress('check-1', 'searching'))

    expect(latest.get()).not.toHaveProperty('stage')
  })

  it('after dispose, events change nothing and the current toast is closed', () => {
    const { calls, toasts, presenter } = harness()
    presenter.handle(started('check-test-1'))
    presenter.handle(finishedWith(makeCheckResult()))
    calls.length = 0

    presenter.dispose()
    expect(calls).toEqual(['toasts.closeCurrent'])

    presenter.handle(started('check-2'))
    presenter.handle(finishedWith(resultWithStatus('cancelled', 'check-2')))
    presenter.dispose()

    expect(toasts).toHaveLength(1)
    expect(calls).toEqual(['toasts.closeCurrent'])
  })

  it('after dispose, a toast click and openAnalysis open and show nothing', () => {
    const { calls, toasts, presenter } = harness()
    presenter.handle(started('check-test-1'))
    presenter.handle(finishedWith(makeCheckResult()))
    presenter.dispose()
    calls.length = 0

    toasts[0].onClick()
    expect(presenter.openAnalysis()).toEqual({ ok: false, reason: 'no-result' })

    expect(calls).toEqual([])
  })
})
