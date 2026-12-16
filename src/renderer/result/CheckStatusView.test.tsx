import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CHECK_STATUSES,
  type CheckProgress,
  type CheckResult,
  type CheckStarted
} from '../../shared/check'
import { COPY } from '../../shared/copy'
import {
  STATUS_CLAIM_MAX_CHARS,
  STATUS_EXPLANATION_MAX_CHARS,
  shortenText,
  type OpenAnalysisResult,
  type ResultState
} from '../../shared/result'
import { CLOSING_ATTRIBUTE } from '../motion'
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
  source: 'screenshot',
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

/** The statuses that end a check without a rating to show: none of them gets a category label. */
const FAILURE_STATUSES = CHECK_STATUSES.filter(
  (status) => status !== 'rated' && status !== 'not-enough-evidence' && status !== 'no-results'
)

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
  // Close marks the document as closing, and a second Close does nothing while it is.
  document.documentElement.removeAttribute(CLOSING_ATTRIBUTE)
})

describe('CheckStatusView', () => {
  it('the checking state shows the claim, the Searching stage and exactly one button, Cancel', async () => {
    const longClaim = 'water boils at one hundred degrees '.repeat(10).trim()
    expect(longClaim.length).toBeGreaterThan(STATUS_CLAIM_MAX_CHARS)
    installState({
      phase: 'checking',
      started: { ...STARTED, claim: longClaim },
      stage: 'searching'
    })
    render(<CheckStatusView />)

    expect(await screen.findByRole('heading', { name: COPY.result.checkingTitle })).toBeInTheDocument()
    const shortened = shortenText(longClaim, STATUS_CLAIM_MAX_CHARS)
    expect(shortened.length).toBeLessThanOrEqual(STATUS_CLAIM_MAX_CHARS)
    expect(screen.getByText(shortened)).toBeInTheDocument()
    expect(screen.queryByText(longClaim)).not.toBeInTheDocument()
    expect(screen.getByText(COPY.check.progress.searching)).toBeInTheDocument()
    expect(screen.queryByText(COPY.check.progress.assessing)).not.toBeInTheDocument()
    expect(screen.queryByText(COPY.result.checkingDetail)).not.toBeInTheDocument()
    const bar = screen.getByRole('progressbar', { name: COPY.result.progressLabel })
    expect(bar).not.toHaveAttribute('aria-valuenow')
    const buttons = screen.getAllByRole('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toHaveTextContent(COPY.check.progress.cancel)
    expect(buttons[0]).toBeEnabled()
  })

  it('no stage yet shows the general checking detail', async () => {
    installState(CHECKING)
    render(<CheckStatusView />)

    expect(await screen.findByText(COPY.result.checkingDetail)).toBeInTheDocument()
    expect(screen.queryByText(COPY.check.progress.searching)).not.toBeInTheDocument()
    expect(screen.queryByText(COPY.check.progress.assessing)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: COPY.check.progress.cancel })).toBeInTheDocument()
  })

  it('a progress event refreshes the view and shows the Assessing stage', async () => {
    let onProgress: (event: CheckProgress) => void = () => undefined
    let current: ResultState = { ...CHECKING, stage: 'searching' }
    const getResultState = vi.fn(() => Promise.resolve(current))
    installFakeBridge({
      getResultState,
      onCheckProgress: (listener) => {
        onProgress = listener
        return () => undefined
      }
    })
    render(<CheckStatusView />)
    expect(await screen.findByText(COPY.check.progress.searching)).toBeInTheDocument()
    expect(getResultState).toHaveBeenCalledTimes(1)

    // The payload names the other stage; the view must show what the bridge says.
    current = { ...CHECKING, stage: 'assessing' }
    await act(async () => {
      onProgress({ checkId: STARTED.checkId, stage: 'searching' })
    })
    expect(await screen.findByText(COPY.check.progress.assessing)).toBeInTheDocument()
    expect(screen.queryByText(COPY.check.progress.searching)).not.toBeInTheDocument()
    expect(getResultState).toHaveBeenCalledTimes(2)
  })

  it('Cancel calls cancelCheck once, then shows Cancelling… and is disabled; a second click does nothing', async () => {
    const cancelCheck = vi.fn(() => Promise.resolve(undefined))
    installFakeBridge({
      getResultState: () => Promise.resolve({ ...CHECKING, stage: 'searching' }),
      cancelCheck
    })
    render(<CheckStatusView />)
    fireEvent.click(await screen.findByRole('button', { name: COPY.check.progress.cancel }))

    expect(cancelCheck).toHaveBeenCalledTimes(1)
    // The check the button was shown for, so main never ends a newer one by mistake.
    expect(cancelCheck).toHaveBeenCalledWith(STARTED.checkId)
    const cancelling = await screen.findByRole('button', { name: COPY.check.progress.cancelling })
    expect(cancelling).toBeDisabled()
    expect(screen.queryByRole('button', { name: COPY.check.progress.cancel })).not.toBeInTheDocument()

    fireEvent.click(cancelling)
    expect(cancelCheck).toHaveBeenCalledTimes(1)
  })

  it('a new check resets Cancelling… to Cancel, and that Cancel names the new check', async () => {
    let onStarted: (event: CheckStarted) => void = () => undefined
    let current: ResultState = CHECKING
    const cancelCheck = vi.fn(() => Promise.resolve(undefined))
    installFakeBridge({
      getResultState: () => Promise.resolve(current),
      cancelCheck,
      onCheckStarted: (listener) => {
        onStarted = listener
        return () => undefined
      }
    })
    render(<CheckStatusView />)
    fireEvent.click(await screen.findByRole('button', { name: COPY.check.progress.cancel }))
    expect(await screen.findByRole('button', { name: COPY.check.progress.cancelling })).toBeDisabled()

    const next: CheckStarted = { ...STARTED, checkId: 'check-fake-2' }
    current = { phase: 'checking', started: next }
    await act(async () => {
      onStarted(next)
    })
    const again = await screen.findByRole('button', { name: COPY.check.progress.cancel })
    expect(again).toBeEnabled()
    fireEvent.click(again)
    expect(cancelCheck).toHaveBeenCalledTimes(2)
    expect(cancelCheck).toHaveBeenLastCalledWith('check-fake-2')
  })

  it('a failed cancelCheck gives the Cancel button back', async () => {
    const cancelCheck = vi.fn(() => Promise.reject(new Error('lost')))
    installFakeBridge({ getResultState: () => Promise.resolve(CHECKING), cancelCheck })
    render(<CheckStatusView />)
    fireEvent.click(await screen.findByRole('button', { name: COPY.check.progress.cancel }))

    expect(cancelCheck).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('button', { name: COPY.check.progress.cancel })).toBeEnabled()
  })

  it("after the finished event with the cancel copy, the failure view shows 'You cancelled the check. Nothing was rated.' and Close", async () => {
    let onFinished: (result: CheckResult) => void = () => undefined
    const cancelledResult: CheckResult = {
      ...FAILED_RESULT,
      status: 'cancelled',
      explanation: COPY.check.status.cancelledByUser
    }
    let current: ResultState = { ...CHECKING, stage: 'searching' }
    installFakeBridge({
      getResultState: () => Promise.resolve(current),
      onCheckFinished: (listener) => {
        onFinished = listener
        return () => undefined
      }
    })
    render(<CheckStatusView />)
    fireEvent.click(await screen.findByRole('button', { name: COPY.check.progress.cancel }))
    await screen.findByRole('button', { name: COPY.check.progress.cancelling })

    current = finished(cancelledResult)
    await act(async () => {
      onFinished(cancelledResult)
    })
    expect(await screen.findByRole('heading', { name: COPY.result.failedTitle })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'You cancelled the check. Nothing was rated.'
    )
    expect(screen.getByRole('button', { name: COPY.result.close })).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: COPY.check.progress.cancelling })).not.toBeInTheDocument()
    expect(document.querySelector('.category-label')).toBeNull()
  })

  it.each(FAILURE_STATUSES)('a %s failure shows no category label', async (status) => {
    installState(finished({ ...FAILED_RESULT, status }))
    const { container } = render(<CheckStatusView />)

    expect(await screen.findByRole('heading', { name: COPY.result.failedTitle })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(COPY.check.status.notConfigured)
    expect(screen.getByRole('button', { name: COPY.result.close })).toBeInTheDocument()
    expect(container.querySelector('.category-label')).toBeNull()
    expect(container.querySelector('.category-headline')).toBeNull()
    expect(screen.queryByText(COPY.category.caption)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: COPY.result.openAnalysis })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: COPY.result.readyTitle })).not.toBeInTheDocument()
  })

  it('a finished result shows Result ready, the category headline with its caption, the counts and the explanation', async () => {
    installState(finished(RATED_7))
    const { container } = render(<CheckStatusView />)

    expect(await screen.findByRole('heading', { name: COPY.result.readyTitle })).toBeInTheDocument()
    const headline = container.querySelector('.category-headline') as HTMLElement
    const heading = within(headline).getByRole('heading', {
      level: 2,
      name: COPY.category.label['leans-toward']
    })
    expect(heading.querySelector('.category-label')).toHaveAttribute('data-category', 'leans-toward')
    expect(heading.querySelector('.category-glyph')).toHaveTextContent(
      COPY.category.glyph['leans-toward']
    )
    expect(within(headline).getByText(COPY.category.caption)).toHaveClass('category-caption')
    expect(screen.getByText('++2 supporting · --1 contradicting')).toBeInTheDocument()
    expect(screen.getByText(FAKE_CHECK_RESULT.explanation)).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/\d+\/10/)
    expect(container.querySelector('.status-rating, .status-scale')).toBeNull()
    expect(screen.getByRole('button', { name: COPY.result.openAnalysis })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: COPY.result.close })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('puts Result ready first, then the headline, the counts, the explanation and the actions', async () => {
    installState(finished(RATED_7))
    const { container } = render(<CheckStatusView />)
    await screen.findByRole('heading', { name: COPY.result.readyTitle })

    const main = container.querySelector('main.status') as HTMLElement
    expect(Array.from(main.children, (child) => child.textContent)).toEqual([
      COPY.result.readyTitle,
      `${COPY.category.glyph['leans-toward']}${COPY.category.label['leans-toward']}${COPY.category.caption}`,
      '++2 supporting · --1 contradicting',
      FAKE_CHECK_RESULT.explanation,
      `${COPY.result.openAnalysis}${COPY.result.close}`
    ])
    expect(Array.from(main.children, (child) => child.tagName)).toEqual(['H1', 'DIV', 'P', 'P', 'DIV'])
  })

  it('a rating of 0 shows Strongly contradicted, not Not enough evidence', async () => {
    installState(finished({ ...FAKE_CHECK_RESULT, rating: 0 }))
    const { container } = render(<CheckStatusView />)
    await screen.findByRole('heading', { name: COPY.result.readyTitle })
    expect(container.querySelector('.category-label')).toHaveAttribute(
      'data-category',
      'strongly-contradicted'
    )
    expect(container.textContent).not.toContain('/10')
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

  it('no-results shows Not enough evidence and the no-results text, never N/A or a number', async () => {
    installState(finished(FAKE_CHECK_RESULT_NO_RESULTS))
    const { container } = render(<CheckStatusView />)

    expect(await screen.findByRole('heading', { name: COPY.result.readyTitle })).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 2, name: COPY.category.label['not-enough-evidence'] })
    ).toBeInTheDocument()
    expect(container.querySelector('.category-label')).toHaveAttribute(
      'data-category',
      'not-enough-evidence'
    )
    expect(container.querySelector('.category-glyph')).toBeNull()
    expect(container.textContent).not.toContain('N/A')
    expect(container.textContent).not.toMatch(/\d+\/10/)
    expect(screen.getByText(COPY.category.caption)).toBeInTheDocument()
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
      onStarted({ checkId: 'other', claim: 'An unrelated claim.', source: 'screenshot', startedAt: 'x' })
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

  it('unmount unsubscribes from started, progress and finished once each and ignores a late answer', async () => {
    const answer = deferred<ResultState>()
    const unsubscribeStarted = vi.fn()
    const unsubscribeProgress = vi.fn()
    const unsubscribeFinished = vi.fn()
    const onCheckStarted = vi.fn(() => unsubscribeStarted)
    const onCheckProgress = vi.fn(() => unsubscribeProgress)
    const onCheckFinished = vi.fn(() => unsubscribeFinished)
    const getResultState = vi.fn(() => answer.promise)
    installFakeBridge({ getResultState, onCheckStarted, onCheckProgress, onCheckFinished })
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { unmount } = render(<CheckStatusView />)
    expect(onCheckStarted).toHaveBeenCalledTimes(1)
    expect(onCheckProgress).toHaveBeenCalledTimes(1)
    expect(onCheckFinished).toHaveBeenCalledTimes(1)
    expect(getResultState).toHaveBeenCalledTimes(1)

    unmount()
    expect(unsubscribeStarted).toHaveBeenCalledTimes(1)
    expect(unsubscribeProgress).toHaveBeenCalledTimes(1)
    expect(unsubscribeFinished).toHaveBeenCalledTimes(1)

    await act(async () => {
      answer.resolve(finished(RATED_7))
    })
    expect(errors).not.toHaveBeenCalled()
  })

  it('has no banned wording in each state', async () => {
    const states: ResultState[] = [
      CHECKING,
      { ...CHECKING, stage: 'searching' },
      { ...CHECKING, stage: 'assessing' },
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

  it('has no banned wording in the Cancelling… state', async () => {
    installState({ ...CHECKING, stage: 'assessing' })
    const { container } = render(<CheckStatusView />)
    fireEvent.click(await screen.findByRole('button', { name: COPY.check.progress.cancel }))
    await screen.findByRole('button', { name: COPY.check.progress.cancelling })
    expectNoBannedWording(container)
  })
})
