import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CheckProgress, CheckResult, CheckStage, CheckStarted } from '../../shared/check'
import { COPY } from '../../shared/copy'
import type { CheckfyBridge } from '../../shared/ipc'
import type { ResultState } from '../../shared/result'
import { expectNoBannedWording } from '../test/assertions'
import { FAKE_CHECK_RESULT, installFakeBridge } from '../test/fake-bridge'
import { CheckActivity } from './CheckActivity'

function started(checkId: string): CheckStarted {
  return {
    checkId,
    claim: 'Water boils at 100 degrees Celsius at sea level.',
    source: 'text',
    startedAt: '2026-01-01T00:00:00.000Z'
  }
}

function checking(checkId: string, stage?: CheckStage): ResultState {
  return stage === undefined
    ? { phase: 'checking', started: started(checkId) }
    : { phase: 'checking', started: started(checkId), stage }
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

/**
 * A bridge whose result state the test sets and whose three events the test fires. Each `on…` method
 * hands out one counted unsubscribe, so the test can see them called.
 */
function activityBridge(initial: ResultState, overrides: Partial<CheckfyBridge> = {}) {
  const current = { state: initial }
  const listeners = {
    started: [] as Array<(event: CheckStarted) => void>,
    progress: [] as Array<(event: CheckProgress) => void>,
    finished: [] as Array<(result: CheckResult) => void>
  }
  const unsubscribe = { started: vi.fn(), progress: vi.fn(), finished: vi.fn() }
  const getResultState = vi.fn(() => Promise.resolve(current.state))
  const cancelCheck = vi.fn((_checkId: string) => Promise.resolve())
  const bridge = installFakeBridge({
    getResultState,
    cancelCheck,
    onCheckStarted: vi.fn((listener) => {
      listeners.started.push(listener)
      return unsubscribe.started
    }),
    onCheckProgress: vi.fn((listener) => {
      listeners.progress.push(listener)
      return unsubscribe.progress
    }),
    onCheckFinished: vi.fn((listener) => {
      listeners.finished.push(listener)
      return unsubscribe.finished
    }),
    ...overrides
  })
  return {
    bridge,
    current,
    getResultState,
    cancelCheck,
    listeners,
    unsubscribe,
    /** Moves main to `state`, then fires the event that announces it, as main does. */
    async fireStarted(state: ResultState): Promise<void> {
      current.state = state
      const checkId = state.phase === 'checking' ? state.started.checkId : 'none'
      await act(async () => {
        for (const listener of listeners.started) listener(started(checkId))
        await Promise.resolve()
      })
      await settle()
    },
    async fireProgress(state: ResultState, payload: CheckProgress): Promise<void> {
      current.state = state
      await act(async () => {
        for (const listener of listeners.progress) listener(payload)
        await Promise.resolve()
      })
      await settle()
    },
    async fireFinished(state: ResultState): Promise<void> {
      current.state = state
      await act(async () => {
        for (const listener of listeners.finished) listener(FAKE_CHECK_RESULT)
        await Promise.resolve()
      })
      await settle()
    }
  }
}

function strip(container: HTMLElement): HTMLElement {
  const live = container.querySelector('div.activity')
  if (live === null) throw new Error('the live region is missing')
  return live as HTMLElement
}

describe('CheckActivity', () => {
  it('idle and finished states render nothing inside the live region', async () => {
    const { current } = activityBridge({ phase: 'idle' })
    const idle = render(<CheckActivity />)
    await settle()
    expect(strip(idle.container)).toHaveAttribute('aria-live', 'polite')
    expect(strip(idle.container)).toBeEmptyDOMElement()
    idle.unmount()

    current.state = { phase: 'finished', result: FAKE_CHECK_RESULT }
    const finished = render(<CheckActivity />)
    await settle()
    expect(strip(finished.container)).toHaveAttribute('aria-live', 'polite')
    expect(strip(finished.container)).toBeEmptyDOMElement()
  })

  it('a checking state shows the title, the Searching stage and Cancel', async () => {
    activityBridge(checking('check-1', 'searching'))
    const { container } = render(<CheckActivity />)
    await settle()

    const live = strip(container)
    expect(live).toHaveAttribute('aria-live', 'polite')
    expect(live.querySelector('p.activity-title')).toHaveTextContent(COPY.result.checkingTitle)
    expect(live.querySelector('p.activity-stage')).toHaveTextContent(COPY.check.progress.searching)
    const cancel = screen.getByRole('button', { name: COPY.check.progress.cancel })
    expect(live).toContainElement(cancel)
    expect(cancel).toHaveClass('page-secondary', 'activity-cancel')
    expect(cancel).toHaveAttribute('type', 'button')
    expect(cancel).toBeEnabled()
  })

  it('a progress event refreshes to Assessing, from the state main reports', async () => {
    const bridge = activityBridge(checking('check-1', 'searching'))
    const { container } = render(<CheckActivity />)
    await settle()
    expect(screen.getByText(COPY.check.progress.searching)).toBeInTheDocument()
    expect(bridge.getResultState).toHaveBeenCalledTimes(1)

    await bridge.fireProgress(checking('check-1', 'assessing'), { checkId: 'check-1', stage: 'assessing' })
    expect(bridge.getResultState).toHaveBeenCalledTimes(2)
    expect(strip(container).querySelector('.activity-stage')).toHaveTextContent(COPY.check.progress.assessing)
    expect(screen.queryByText(COPY.check.progress.searching)).not.toBeInTheDocument()

    // The event payload is never what is drawn: a payload that disagrees with the state loses.
    await bridge.fireProgress(checking('check-1', 'assessing'), { checkId: 'check-1', stage: 'searching' })
    expect(bridge.getResultState).toHaveBeenCalledTimes(3)
    expect(strip(container).querySelector('.activity-stage')).toHaveTextContent(COPY.check.progress.assessing)
  })

  it('started and finished events read the state again, and finishing empties the strip', async () => {
    const bridge = activityBridge({ phase: 'idle' })
    const { container } = render(<CheckActivity />)
    await settle()
    expect(strip(container)).toBeEmptyDOMElement()

    await bridge.fireStarted(checking('check-1'))
    expect(bridge.getResultState).toHaveBeenCalledTimes(2)
    expect(strip(container).querySelector('.activity-title')).not.toBeNull()

    await bridge.fireFinished({ phase: 'finished', result: FAKE_CHECK_RESULT })
    expect(bridge.getResultState).toHaveBeenCalledTimes(3)
    expect(strip(container)).toBeEmptyDOMElement()
  })

  it('no stage shows the general checking detail', async () => {
    activityBridge(checking('check-1'))
    const { container } = render(<CheckActivity />)
    await settle()

    expect(strip(container).querySelector('.activity-stage')).toHaveTextContent(COPY.result.checkingDetail)
    expect(screen.queryByText(COPY.check.progress.searching)).not.toBeInTheDocument()
    expect(screen.queryByText(COPY.check.progress.assessing)).not.toBeInTheDocument()
  })

  it('Cancel calls cancelCheck once with the check id, then shows Cancelling… disabled', async () => {
    const { cancelCheck } = activityBridge(checking('check-1', 'searching'))
    render(<CheckActivity />)
    await settle()

    fireEvent.click(screen.getByRole('button', { name: COPY.check.progress.cancel }))
    expect(cancelCheck).toHaveBeenCalledTimes(1)
    expect(cancelCheck).toHaveBeenCalledWith('check-1')

    const cancelling = screen.getByRole('button', { name: COPY.check.progress.cancelling })
    expect(cancelling).toBeDisabled()
    expect(screen.queryByRole('button', { name: COPY.check.progress.cancel })).not.toBeInTheDocument()

    fireEvent.click(cancelling)
    await settle()
    expect(cancelCheck).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: COPY.check.progress.cancelling })).toBeDisabled()
  })

  it('a new checkId resets the cancelling state', async () => {
    const bridge = activityBridge(checking('check-1', 'searching'))
    render(<CheckActivity />)
    await settle()

    fireEvent.click(screen.getByRole('button', { name: COPY.check.progress.cancel }))
    expect(screen.getByRole('button', { name: COPY.check.progress.cancelling })).toBeDisabled()

    // A progress event of the same check keeps the button cancelling.
    await bridge.fireProgress(checking('check-1', 'assessing'), { checkId: 'check-1', stage: 'assessing' })
    expect(screen.getByRole('button', { name: COPY.check.progress.cancelling })).toBeDisabled()

    // A newer check brings a button that works, and it cancels the newer check.
    await bridge.fireStarted(checking('check-2', 'searching'))
    const fresh = screen.getByRole('button', { name: COPY.check.progress.cancel })
    expect(fresh).toBeEnabled()
    fireEvent.click(fresh)
    expect(bridge.cancelCheck).toHaveBeenCalledTimes(2)
    expect(bridge.cancelCheck).toHaveBeenLastCalledWith('check-2')
  })

  it('a failed cancel gives the button back', async () => {
    const cancelCheck = vi.fn((_checkId: string) => Promise.reject(new Error('no cancel')))
    activityBridge(checking('check-1', 'searching'), { cancelCheck })
    render(<CheckActivity />)
    await settle()

    fireEvent.click(screen.getByRole('button', { name: COPY.check.progress.cancel }))
    await settle()
    expect(cancelCheck).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: COPY.check.progress.cancel })).toBeEnabled()
  })

  it('a rejected read or a missing bridge renders nothing', async () => {
    const getResultState = vi.fn(() => Promise.reject<ResultState>(new Error('no state')))
    activityBridge({ phase: 'idle' }, { getResultState })
    const rejected = render(<CheckActivity />)
    await settle()
    expect(getResultState).toHaveBeenCalledTimes(1)
    expect(strip(rejected.container)).toHaveAttribute('aria-live', 'polite')
    expect(strip(rejected.container)).toBeEmptyDOMElement()
    rejected.unmount()

    delete (window as unknown as { checkfy?: unknown }).checkfy
    const missing = render(<CheckActivity />)
    await settle()
    expect(strip(missing.container)).toHaveAttribute('aria-live', 'polite')
    expect(strip(missing.container)).toBeEmptyDOMElement()
  })

  it('a slow earlier read never overwrites a later one', async () => {
    const answers: Array<(state: ResultState) => void> = []
    const getResultState = vi.fn(
      () =>
        new Promise<ResultState>((resolve) => {
          answers.push(resolve)
        })
    )
    const bridge = activityBridge({ phase: 'idle' }, { getResultState })
    const { container } = render(<CheckActivity />)
    await settle()
    expect(answers).toHaveLength(1)

    await act(async () => {
      for (const listener of bridge.listeners.progress) listener({ checkId: 'check-1', stage: 'assessing' })
    })
    expect(answers).toHaveLength(2)

    await act(async () => {
      answers[1]!(checking('check-1', 'assessing'))
    })
    await act(async () => {
      answers[0]!({ phase: 'idle' })
    })
    expect(strip(container).querySelector('.activity-stage')).toHaveTextContent(COPY.check.progress.assessing)
  })

  it('unmount unsubscribes from started, progress and finished once each', async () => {
    const bridge = activityBridge(checking('check-1', 'searching'))
    const { unmount } = render(<CheckActivity />)
    await settle()
    expect(bridge.bridge.onCheckStarted).toHaveBeenCalledTimes(1)
    expect(bridge.bridge.onCheckProgress).toHaveBeenCalledTimes(1)
    expect(bridge.bridge.onCheckFinished).toHaveBeenCalledTimes(1)
    expect(bridge.unsubscribe.started).not.toHaveBeenCalled()

    unmount()
    expect(bridge.unsubscribe.started).toHaveBeenCalledTimes(1)
    expect(bridge.unsubscribe.progress).toHaveBeenCalledTimes(1)
    expect(bridge.unsubscribe.finished).toHaveBeenCalledTimes(1)
  })

  it('a read that answers after unmount changes nothing', async () => {
    let answer: (state: ResultState) => void = () => undefined
    const getResultState = vi.fn(
      () =>
        new Promise<ResultState>((resolve) => {
          answer = resolve
        })
    )
    activityBridge({ phase: 'idle' }, { getResultState })
    const { unmount } = render(<CheckActivity />)
    await vi.waitFor(() => expect(getResultState).toHaveBeenCalledTimes(1))
    unmount()

    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await act(async () => {
      answer(checking('check-1', 'searching'))
      await Promise.resolve()
    })
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('never shows a category label or a number', async () => {
    const bridge = activityBridge({ phase: 'finished', result: FAKE_CHECK_RESULT })
    const { container } = render(<CheckActivity />)
    await settle()
    expect(container.textContent).toBe('')

    await bridge.fireStarted(checking('check-1', 'searching'))
    for (const label of Object.values(COPY.category.label)) {
      expect(screen.queryByText(label)).not.toBeInTheDocument()
    }
    expect(container.querySelector('.category-label')).toBeNull()
    expect(container.textContent ?? '').not.toMatch(/\d/)
    expect(screen.queryByText(COPY.category.caption)).not.toBeInTheDocument()

    await bridge.fireFinished({ phase: 'finished', result: FAKE_CHECK_RESULT })
    expect(container.textContent).toBe('')
  })

  it('has no banned wording', async () => {
    const bridge = activityBridge({ phase: 'idle' })
    const { container } = render(<CheckActivity />)
    await settle()
    expectNoBannedWording(container)

    await bridge.fireStarted(checking('check-1'))
    expectNoBannedWording(container)

    await bridge.fireProgress(checking('check-1', 'searching'), { checkId: 'check-1', stage: 'searching' })
    expectNoBannedWording(container)

    await bridge.fireProgress(checking('check-1', 'assessing'), { checkId: 'check-1', stage: 'assessing' })
    expectNoBannedWording(container)

    fireEvent.click(screen.getByRole('button', { name: COPY.check.progress.cancel }))
    expect(screen.getByRole('button', { name: COPY.check.progress.cancelling })).toBeInTheDocument()
    expectNoBannedWording(container)

    await bridge.fireFinished({ phase: 'finished', result: FAKE_CHECK_RESULT })
    expectNoBannedWording(container)
  })
})
