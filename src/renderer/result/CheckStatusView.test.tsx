import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CheckResult, CheckStarted } from '../../shared/check'
import { COPY } from '../../shared/copy'
import {
  STATUS_CLAIM_MAX_CHARS,
  STATUS_EXPLANATION_MAX_CHARS,
  shortenText,
  type OpenAnalysisResult,
  type ResultState
} from '../../shared/result'
import { expectNoBannedWording } from '../test/assertions'
import {
  FAKE_CHECK_RESULT,
  FAKE_CHECK_RESULT_NO_RESULTS,
  installFakeBridge
} from '../test/fake-bridge'
import { CheckStatusView } from './CheckStatusView'

const STARTED: CheckStarted = {
  checkId: 'check-fake-1',
  claim: FAKE_CHECK_RESULT.claim,
  startedAt: '2026-01-01T00:00:00.000Z'
}

const CHECKING: ResultState = { phase: 'checking', started: STARTED }

const FAILED_RESULT: CheckResult = {
  ...FAKE_CHECK_RESULT,
  status: 'not-configured',
  rating: null,
  supporting: [],
  contradicting: [],
  explanation: COPY.check.status.notConfigured,
  reasoning: ''
}

const RATED_7: CheckResult = { ...FAKE_CHECK_RESULT, rating: 7 }

function finished(result: CheckResult): ResultState {
  return { phase: 'finished', result }
}

/** Installs a bridge whose `getResultState` always answers `state`. */
function installState(state: ResultState): void {
  installFakeBridge({ getResultState: () => Promise.resolve(state) })
}

/** A promise settled by hand, so a test decides the order of the answers. */
function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('CheckStatusView', () => {
  it('checking shows the title, the shortened claim and a progressbar', async () => {
    const longClaim = 'water boils at one hundred degrees '.repeat(10).trim()
    expect(longClaim.length).toBeGreaterThan(STATUS_CLAIM_MAX_CHARS)
    installState({ phase: 'checking', started: { ...STARTED, claim: longClaim } })
    render(<CheckStatusView />)

    expect(await screen.findByRole('heading', { name: COPY.result.checkingTitle })).toBeInTheDocument()
    const shortened = shortenText(longClaim, STATUS_CLAIM_MAX_CHARS)
    expect(shortened.length).toBeLessThanOrEqual(STATUS_CLAIM_MAX_CHARS)
    expect(screen.getByText(shortened)).toBeInTheDocument()
    expect(screen.queryByText(longClaim)).not.toBeInTheDocument()
    expect(screen.getByText(COPY.result.checkingDetail)).toBeInTheDocument()
    const bar = screen.getByRole('progressbar', { name: COPY.result.progressLabel })
    expect(bar).not.toHaveAttribute('aria-valuenow')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('a failure shows the failure title, the explanation as an alert and Close, with no rating', async () => {
    installState(finished(FAILED_RESULT))
    render(<CheckStatusView />)

    expect(await screen.findByRole('heading', { name: COPY.result.failedTitle })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(COPY.check.status.notConfigured)
    expect(screen.getByRole('button', { name: COPY.result.close })).toBeInTheDocument()
    expect(screen.queryByText(new RegExp(COPY.result.ratingLabel))).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: COPY.result.openAnalysis })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: COPY.result.readyTitle })).not.toBeInTheDocument()
  })

  it('a finished result shows Result ready, the rating, the counts, the explanation and the short scale note', async () => {
    installState(finished(RATED_7))
    const { container } = render(<CheckStatusView />)

    expect(await screen.findByRole('heading', { name: COPY.result.readyTitle })).toBeInTheDocument()
    expect(container).toHaveTextContent(`${COPY.result.ratingLabel} 7/10`)
    expect(screen.getByText('++2 supporting · --1 contradicting')).toBeInTheDocument()
    expect(screen.getByText(FAKE_CHECK_RESULT.explanation)).toBeInTheDocument()
    expect(screen.getByText(COPY.result.scaleNoteShort)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: COPY.result.openAnalysis })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: COPY.result.close })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows a rating of 0 as 0/10', async () => {
    installState(finished({ ...FAKE_CHECK_RESULT, rating: 0 }))
    const { container } = render(<CheckStatusView />)
    await screen.findByRole('heading', { name: COPY.result.readyTitle })
    expect(container).toHaveTextContent(`${COPY.result.ratingLabel} 0/10`)
  })

  it('shortens a long explanation to the status limit', async () => {
    const explanation = 'Several independent sources agree on the point. '.repeat(8).trim()
    expect(explanation.length).toBeGreaterThan(STATUS_EXPLANATION_MAX_CHARS)
    installState(finished({ ...RATED_7, explanation }))
    render(<CheckStatusView />)
    await screen.findByRole('heading', { name: COPY.result.readyTitle })
    expect(screen.getByText(shortenText(explanation, STATUS_EXPLANATION_MAX_CHARS))).toBeInTheDocument()
    expect(screen.queryByText(explanation)).not.toBeInTheDocument()
  })

  it('an N/A result shows N/A', async () => {
    installState(finished(FAKE_CHECK_RESULT_NO_RESULTS))
    const { container } = render(<CheckStatusView />)

    expect(await screen.findByRole('heading', { name: COPY.result.readyTitle })).toBeInTheDocument()
    expect(container).toHaveTextContent(`${COPY.result.ratingLabel} ${COPY.result.notApplicable}`)
    expect(container.textContent).not.toContain('/10')
    expect(screen.getByText('++0 supporting · --0 contradicting')).toBeInTheDocument()
    expect(screen.getByText(COPY.check.status.noResults)).toBeInTheDocument()
  })

  it('idle shows the no-result note and Close', async () => {
    installState({ phase: 'idle' })
    render(<CheckStatusView />)

    expect(await screen.findByText(COPY.result.noResult)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: COPY.result.close })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: COPY.result.openAnalysis })).not.toBeInTheDocument()
  })

  it('renders an empty busy page until the first answer, asking for the state once', async () => {
    const answer = deferred<ResultState>()
    const getResultState = vi.fn(() => answer.promise)
    installFakeBridge({ getResultState })
    const { container } = render(<CheckStatusView />)

    const main = container.querySelector('main.status')
    expect(main).toHaveAttribute('aria-live', 'polite')
    expect(main).toHaveAttribute('aria-busy', 'true')
    expect(main).toBeEmptyDOMElement()
    expect(getResultState).toHaveBeenCalledTimes(1)

    await act(async () => {
      answer.resolve({ phase: 'idle' })
    })
    expect(await screen.findByText(COPY.result.noResult)).toBeInTheDocument()
    expect(main).not.toHaveAttribute('aria-busy')
    expect(getResultState).toHaveBeenCalledTimes(1)
  })

  it('Open full analysis calls openAnalysis; a no-result answer refreshes the state', async () => {
    const openAnalysis = vi.fn(() =>
      Promise.resolve<OpenAnalysisResult>({ ok: false, reason: 'no-result' })
    )
    const getResultState = vi.fn(() => Promise.resolve(finished(RATED_7)))
    installFakeBridge({ getResultState, openAnalysis })
    render(<CheckStatusView />)
    fireEvent.click(await screen.findByRole('button', { name: COPY.result.openAnalysis }))

    expect(openAnalysis).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(getResultState).toHaveBeenCalledTimes(2))
  })

  it('Open full analysis does not refresh the state when main opened the window', async () => {
    const openAnalysis = vi.fn(() => Promise.resolve<OpenAnalysisResult>({ ok: true }))
    const getResultState = vi.fn(() => Promise.resolve(finished(RATED_7)))
    installFakeBridge({ getResultState, openAnalysis })
    render(<CheckStatusView />)
    fireEvent.click(await screen.findByRole('button', { name: COPY.result.openAnalysis }))
    await act(async () => {
      await Promise.resolve()
    })

    expect(openAnalysis).toHaveBeenCalledTimes(1)
    expect(getResultState).toHaveBeenCalledTimes(1)
  })

  it('a rejected openAnalysis refreshes the state', async () => {
    const openAnalysis = vi.fn(() => Promise.reject(new Error('no channel')))
    const getResultState = vi.fn(() => Promise.resolve(finished(RATED_7)))
    installFakeBridge({ getResultState, openAnalysis })
    render(<CheckStatusView />)
    fireEvent.click(await screen.findByRole('button', { name: COPY.result.openAnalysis }))

    await waitFor(() => expect(getResultState).toHaveBeenCalledTimes(2))
  })

  it('a synchronous throw from openAnalysis refreshes the state', async () => {
    const openAnalysis = vi.fn(() => {
      throw new Error('no bridge')
    })
    const getResultState = vi.fn(() => Promise.resolve(finished(RATED_7)))
    installFakeBridge({ getResultState, openAnalysis })
    render(<CheckStatusView />)
    fireEvent.click(await screen.findByRole('button', { name: COPY.result.openAnalysis }))

    await waitFor(() => expect(getResultState).toHaveBeenCalledTimes(2))
  })

  it('Close calls window.close', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined)
    installState(finished(FAILED_RESULT))
    render(<CheckStatusView />)
    fireEvent.click(await screen.findByRole('button', { name: COPY.result.close }))
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('check events refresh the state from the bridge, never from the payload', async () => {
    let onStarted: (event: CheckStarted) => void = () => undefined
    let onFinished: (result: CheckResult) => void = () => undefined
    let current: ResultState = { phase: 'idle' }
    const getResultState = vi.fn(() => Promise.resolve(current))
    installFakeBridge({
      getResultState,
      onCheckStarted: (listener) => {
        onStarted = listener
        return () => undefined
      },
      onCheckFinished: (listener) => {
        onFinished = listener
        return () => undefined
      }
    })
    render(<CheckStatusView />)
    expect(await screen.findByText(COPY.result.noResult)).toBeInTheDocument()

    // The payloads name a different claim and a failure; the view must show what the bridge says.
    current = CHECKING
    await act(async () => {
      onStarted({ checkId: 'other', claim: 'An unrelated claim.', startedAt: 'x' })
    })
    expect(await screen.findByRole('heading', { name: COPY.result.checkingTitle })).toBeInTheDocument()
    expect(screen.getByText(STARTED.claim)).toBeInTheDocument()
    expect(screen.queryByText('An unrelated claim.')).not.toBeInTheDocument()
    expect(getResultState).toHaveBeenCalledTimes(2)

    current = finished(RATED_7)
    await act(async () => {
      onFinished(FAILED_RESULT)
    })
    expect(await screen.findByRole('heading', { name: COPY.result.readyTitle })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: COPY.result.failedTitle })).not.toBeInTheDocument()
    expect(getResultState).toHaveBeenCalledTimes(3)
  })

  it('an older answer never overwrites a newer one', async () => {
    let onStarted: (event: CheckStarted) => void = () => undefined
    const first = deferred<ResultState>()
    const second = deferred<ResultState>()
    const third = deferred<ResultState>()
    const answers = [first, second, third]
    const getResultState = vi.fn(() => {
      const next = answers.shift()
      if (next === undefined) throw new Error('unexpected request')
      return next.promise
    })
    installFakeBridge({
      getResultState,
      onCheckStarted: (listener) => {
        onStarted = listener
        return () => undefined
      }
    })
    render(<CheckStatusView />)
    expect(getResultState).toHaveBeenCalledTimes(1)
    act(() => onStarted(STARTED))
    act(() => onStarted(STARTED))
    expect(getResultState).toHaveBeenCalledTimes(3)

    // The newest answer arrives first, then the older ones; they must not replace it.
    await act(async () => {
      third.resolve(finished(RATED_7))
    })
    expect(await screen.findByRole('heading', { name: COPY.result.readyTitle })).toBeInTheDocument()
    await act(async () => {
      second.resolve(CHECKING)
      first.resolve({ phase: 'idle' })
    })
    expect(screen.getByRole('heading', { name: COPY.result.readyTitle })).toBeInTheDocument()
    expect(screen.queryByText(COPY.result.noResult)).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: COPY.result.checkingTitle })).not.toBeInTheDocument()
  })

  it('a rejected getResultState keeps the last state', async () => {
    let onFinished: (result: CheckResult) => void = () => undefined
    const getResultState = vi
      .fn<() => Promise<ResultState>>()
      .mockResolvedValueOnce(finished(RATED_7))
      .mockRejectedValueOnce(new Error('lost'))
    installFakeBridge({
      getResultState,
      onCheckFinished: (listener) => {
        onFinished = listener
        return () => undefined
      }
    })
    render(<CheckStatusView />)
    await screen.findByRole('heading', { name: COPY.result.readyTitle })

    await act(async () => {
      onFinished(RATED_7)
    })
    expect(getResultState).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('heading', { name: COPY.result.readyTitle })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: COPY.result.openAnalysis })).toBeInTheDocument()
  })

  it('a rejected first request shows the idle state, so the window has a Close button', async () => {
    installFakeBridge({ getResultState: () => Promise.reject(new Error('lost')) })
    render(<CheckStatusView />)
    expect(await screen.findByText(COPY.result.noResult)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: COPY.result.close })).toBeInTheDocument()
  })

  it('shows the idle state when the bridge is missing', async () => {
    render(<CheckStatusView />)
    expect(await screen.findByText(COPY.result.noResult)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: COPY.result.close })).toBeInTheDocument()
  })

  it('unmount unsubscribes from both events and ignores a late answer', async () => {
    const answer = deferred<ResultState>()
    const unsubscribeStarted = vi.fn()
    const unsubscribeFinished = vi.fn()
    const onCheckStarted = vi.fn(() => unsubscribeStarted)
    const onCheckFinished = vi.fn(() => unsubscribeFinished)
    const getResultState = vi.fn(() => answer.promise)
    installFakeBridge({ getResultState, onCheckStarted, onCheckFinished })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { unmount } = render(<CheckStatusView />)
    expect(onCheckStarted).toHaveBeenCalledTimes(1)
    expect(onCheckFinished).toHaveBeenCalledTimes(1)
    expect(getResultState).toHaveBeenCalledTimes(1)

    unmount()
    expect(unsubscribeStarted).toHaveBeenCalledTimes(1)
    expect(unsubscribeFinished).toHaveBeenCalledTimes(1)

    await act(async () => {
      answer.resolve(finished(RATED_7))
    })
    expect(errors).not.toHaveBeenCalled()
  })

  it('has no banned wording in each state', async () => {
    const states: ResultState[] = [
      CHECKING,
      finished(FAILED_RESULT),
      finished(RATED_7),
      finished(FAKE_CHECK_RESULT_NO_RESULTS),
      { phase: 'idle' }
    ]
    for (const state of states) {
      installState(state)
      const { container, unmount } = render(<CheckStatusView />)
      await waitFor(() => expect(container.querySelector('main')).not.toHaveAttribute('aria-busy'))
      expect(container.querySelector('main')).not.toBeEmptyDOMElement()
      expectNoBannedWording(container)
      unmount()
    }
  })
})
