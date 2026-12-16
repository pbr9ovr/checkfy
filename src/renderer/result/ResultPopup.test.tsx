import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { Citation, CheckResult } from '../../shared/check'
import { CHECK_STATUSES, RATING_MAX, RATING_MIN } from '../../shared/check'
import { categoryForRating } from '../../shared/category'
import { COPY } from '../../shared/copy'
import {
  POPUP_AUTO_CLOSE_MS,
  POPUP_EXPLANATION_MAX_CHARS,
  sourceCountLine,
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
import { ResultPopup } from './ResultPopup'

function finished(result: CheckResult): ResultState {
  return { phase: 'finished', result }
}

/** Installs a bridge whose `getResultState` always answers `state`. */
function installState(state: ResultState, overrides: Parameters<typeof installFakeBridge>[0] = {}): void {
  installFakeBridge({ getResultState: () => Promise.resolve(state), ...overrides })
}

function citations(count: number, prefix: string): Citation[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}${index + 1}`,
    url: `https://example.org/${prefix}${index + 1}`,
    title: `Source ${prefix}${index + 1}`,
    snippet: 'A passage about the claim.'
  }))
}

const NOT_ENOUGH: CheckResult = {
  ...FAKE_CHECK_RESULT_NO_RESULTS,
  status: 'not-enough-evidence',
  explanation: COPY.check.status.notEnoughEvidence
}

/** The statuses that end a check without a rating to show: the popup draws nothing for any of them. */
const FAILURE_STATUSES = CHECK_STATUSES.filter(
  (status) => status !== 'rated' && status !== 'not-enough-evidence' && status !== 'no-results'
)

function failure(status: CheckResult['status']): CheckResult {
  return {
    ...FAKE_CHECK_RESULT_NO_RESULTS,
    status,
    explanation: COPY.check.status.error
  }
}

/** Renders the popup and waits until it shows its content. */
async function renderShown(): Promise<ReturnType<typeof render>> {
  const view = render(<ResultPopup />)
  await screen.findByRole('dialog')
  return view
}

let close: MockInstance<() => void>

beforeEach(() => {
  close = vi.spyOn(window, 'close').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  // Closing marks the document as closing, and a second close does nothing while it is.
  document.documentElement.removeAttribute(CLOSING_ATTRIBUTE)
})

describe('ResultPopup content', () => {
  it('shows the CHECKFY mark, the close button, the category headline with its glyph, the caption, both source lines, one sentence and the two buttons', async () => {
    const result: CheckResult = {
      ...FAKE_CHECK_RESULT,
      explanation: 'Two sources support the claim. One reports a lower boiling point at altitude.'
    }
    installState(finished(result))
    const { container } = await renderShown()

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAttribute('aria-modal', 'false')
    expect(dialog).toHaveAttribute('aria-labelledby', 'popup-mark popup-category')
    expect(dialog).toHaveAttribute('aria-describedby', 'popup-explanation')

    expect(container.querySelector('#popup-mark')).toHaveTextContent(COPY.app.name)
    const closeButton = screen.getByRole('button', { name: COPY.popup.closeLabel })
    expect(closeButton).toHaveTextContent(COPY.popup.closeGlyph)

    const heading = screen.getByRole('heading', { level: 1, name: COPY.category.label['leans-toward'] })
    expect(heading).toHaveAttribute('id', 'popup-category')
    expect(heading.querySelector('.category-glyph')).toHaveTextContent('+')
    expect(screen.getByText(COPY.category.caption)).toBeInTheDocument()

    expect(screen.getByText('++ Supporting: 2 sources')).toBeInTheDocument()
    expect(screen.getByText('-- Contradicting: 1 source')).toBeInTheDocument()

    const explanation = container.querySelector('#popup-explanation')
    expect(explanation).toHaveTextContent('Two sources support the claim.')
    expect(explanation?.textContent).toBe('Two sources support the claim.')

    expect(screen.getByRole('button', { name: COPY.popup.openAnalysis })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: COPY.popup.dismiss })).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(3)

    // The DOM order the layout and the Tab order rest on.
    const order = Array.from(dialog.children).map((child) => `${child.tagName.toLowerCase()}.${child.className}`)
    expect(order).toEqual([
      'header.popup-header',
      'div.category-headline',
      'p.popup-count',
      'p.popup-count',
      'p.popup-explanation',
      'div.popup-actions'
    ])
    expect(within(dialog).getAllByRole('button').map((button) => button.className)).toEqual([
      'popup-close',
      'popup-open',
      'popup-dismiss'
    ])
  })

  it('is empty and busy until the answer arrives', async () => {
    let answer: (state: ResultState) => void = () => undefined
    installFakeBridge({
      getResultState: () =>
        new Promise<ResultState>((resolve) => {
          answer = resolve
        })
    })
    const { container } = render(<ResultPopup />)

    const busy = container.querySelector('.popup')
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(busy).toBeEmptyDOMElement()
    expect(close).not.toHaveBeenCalled()

    answer(finished(FAKE_CHECK_RESULT))
    expect(await screen.findByRole('dialog')).not.toHaveAttribute('aria-busy')
  })

  it('asks main for the state once and holds no event', async () => {
    const getResultState = vi.fn(() => Promise.resolve(finished(FAKE_CHECK_RESULT)))
    const onCheckStarted = vi.fn(() => () => undefined)
    const onCheckFinished = vi.fn(() => () => undefined)
    installFakeBridge({ getResultState, onCheckStarted, onCheckFinished })
    await renderShown()

    expect(getResultState).toHaveBeenCalledTimes(1)
    expect(onCheckStarted).not.toHaveBeenCalled()
    expect(onCheckFinished).not.toHaveBeenCalled()
  })

  it('says 1 source and N sources', async () => {
    installState(
      finished({ ...FAKE_CHECK_RESULT, supporting: citations(1, 'r'), contradicting: citations(3, 'c') })
    )
    await renderShown()

    expect(screen.getByText('++ Supporting: 1 source')).toBeInTheDocument()
    expect(screen.getByText('-- Contradicting: 3 sources')).toBeInTheDocument()
  })

  it('cuts a long first sentence to the explanation limit', async () => {
    const long = `${'The sources describe the boiling point of water at sea level in detail '.repeat(4).trim()}.`
    expect(long.length).toBeGreaterThan(POPUP_EXPLANATION_MAX_CHARS)
    installState(finished({ ...FAKE_CHECK_RESULT, explanation: long }))
    const { container } = await renderShown()

    const shown = container.querySelector('#popup-explanation')?.textContent ?? ''
    expect(shown.length).toBeLessThanOrEqual(POPUP_EXPLANATION_MAX_CHARS)
    expect(shown.endsWith('…')).toBe(true)
  })

  it.each<CheckResult>([FAKE_CHECK_RESULT_NO_RESULTS, NOT_ENOUGH])(
    '$status shows Not enough evidence with no glyph',
    async (result) => {
      installState(finished(result))
      const { container } = await renderShown()

      expect(
        screen.getByRole('heading', { level: 1, name: COPY.category.label['not-enough-evidence'] })
      ).toBeInTheDocument()
      expect(container.querySelector('.category-glyph')).toBeNull()
      expect(screen.getByText(COPY.category.caption)).toBeInTheDocument()
      expect(screen.getByText(sourceCountLine('supporting', 0))).toBeInTheDocument()
      expect(screen.getByText(sourceCountLine('contradicting', 0))).toBeInTheDocument()
    }
  )

  it.each(Array.from({ length: RATING_MAX - RATING_MIN + 1 }, (_, index) => RATING_MIN + index))(
    'rating %i never shows a rating number or N/A',
    async (rating) => {
      installState(finished({ ...FAKE_CHECK_RESULT, rating }))
      const { container } = await renderShown()

      const text = container.textContent ?? ''
      const withoutCounts = text
        .replace(sourceCountLine('supporting', FAKE_CHECK_RESULT.supporting.length), '')
        .replace(sourceCountLine('contradicting', FAKE_CHECK_RESULT.contradicting.length), '')
      expect(withoutCounts).not.toMatch(/\d/)
      expect(text).not.toMatch(/\/\s*10\b|\bN\/A\b|\bout of 10\b/)
      expect(
        screen.getByRole('heading', { level: 1, name: COPY.category.label[categoryForRating(rating)] })
      ).toBeInTheDocument()
    }
  )

  it('has no banned wording', async () => {
    installState(finished(FAKE_CHECK_RESULT))
    const { container } = await renderShown()

    expectNoBannedWording(container)
  })
})

describe('ResultPopup with nothing to show', () => {
  it.each<[string, () => void]>([
    ...FAILURE_STATUSES.map((status): [string, () => void] => [
      `a ${status} failure`,
      () => installState(finished(failure(status)))
    ]),
    ['an idle state', () => installState({ phase: 'idle' })],
    [
      'a checking state',
      () =>
        installState({
          phase: 'checking',
          started: {
            checkId: 'check-fake-1',
            claim: FAKE_CHECK_RESULT.claim,
            source: 'screenshot',
            startedAt: '2026-01-01T00:00:00.000Z'
          }
        })
    ],
    ['a rejected request', () => installFakeBridge({ getResultState: () => Promise.reject(new Error('lost')) })],
    ['a missing bridge', () => undefined]
  ])('%s shows nothing and closes the window', async (_name, setUp) => {
    setUp()
    const { container } = render(<ResultPopup />)

    await waitFor(() => expect(close).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })
})

describe('ResultPopup closing', () => {
  it('Dismiss, × and Escape close it at once', async () => {
    installState(finished(FAKE_CHECK_RESULT))
    await renderShown()

    fireEvent.click(screen.getByRole('button', { name: COPY.popup.dismiss }))
    expect(close).toHaveBeenCalledTimes(1)

    document.documentElement.removeAttribute(CLOSING_ATTRIBUTE)
    fireEvent.click(screen.getByRole('button', { name: COPY.popup.closeLabel }))
    expect(close).toHaveBeenCalledTimes(2)

    document.documentElement.removeAttribute(CLOSING_ATTRIBUTE)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(close).toHaveBeenCalledTimes(3)
  })

  it('another key does not close it', async () => {
    installState(finished(FAKE_CHECK_RESULT))
    await renderShown()

    fireEvent.keyDown(document, { key: 'Enter' })
    fireEvent.keyDown(document, { key: 'a' })

    expect(close).not.toHaveBeenCalled()
  })

  it('stops listening for Escape once it is unmounted', async () => {
    installState(finished(FAKE_CHECK_RESULT))
    const { unmount } = await renderShown()
    unmount()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(close).not.toHaveBeenCalled()
  })
})

describe('ResultPopup full analysis', () => {
  it('asks main once and leaves closing to main when it succeeds', async () => {
    const openAnalysis = vi.fn((): Promise<OpenAnalysisResult> => Promise.resolve({ ok: true }))
    installState(finished(FAKE_CHECK_RESULT), { openAnalysis })
    await renderShown()

    fireEvent.click(screen.getByRole('button', { name: COPY.popup.openAnalysis }))
    expect(openAnalysis).toHaveBeenCalledTimes(1)
    await act(async () => {
      await Promise.resolve()
    })

    expect(close).not.toHaveBeenCalled()
  })

  it.each<[string, () => Promise<OpenAnalysisResult>]>([
    ['a refused request', () => Promise.resolve({ ok: false, reason: 'no-result' })],
    ['a failed request', () => Promise.reject(new Error('lost'))]
  ])('%s closes the popup', async (_name, answer) => {
    const openAnalysis = vi.fn(answer)
    installState(finished(FAKE_CHECK_RESULT), { openAnalysis })
    await renderShown()

    fireEvent.click(screen.getByRole('button', { name: COPY.popup.openAnalysis }))

    expect(openAnalysis).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1))
  })

  it('calls the bridge at once, not after a tick', async () => {
    const openAnalysis = vi.fn((): Promise<OpenAnalysisResult> => Promise.resolve({ ok: true }))
    installState(finished(FAKE_CHECK_RESULT), { openAnalysis })
    await renderShown()

    fireEvent.click(screen.getByRole('button', { name: COPY.popup.openAnalysis }))

    expect(openAnalysis).toHaveBeenCalledTimes(1)
  })
})

describe('ResultPopup focus', () => {
  it('takes no focus when it opens', async () => {
    installState(finished(FAKE_CHECK_RESULT))
    const { container } = await renderShown()

    expect(document.activeElement).toBe(document.body)
    expect(container.contains(document.activeElement)).toBe(false)
  })

  it('Tab moves close, Full analysis, Dismiss in that order', async () => {
    installState(finished(FAKE_CHECK_RESULT))
    await renderShown()
    const user = userEvent.setup()

    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.popup.closeLabel }))
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.popup.openAnalysis }))
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.popup.dismiss }))
  })

  it('Enter on Dismiss closes it', async () => {
    installState(finished(FAKE_CHECK_RESULT))
    await renderShown()
    const user = userEvent.setup()

    await user.tab()
    await user.tab()
    await user.tab()
    await user.keyboard('{Enter}')

    expect(close).toHaveBeenCalledTimes(1)
  })
})

describe('ResultPopup countdown', () => {
  beforeEach(() => {
    // Only what the countdown reads: the bridge promises and React's own scheduling stay real.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  })

  /** Renders the popup on fake timers and lets its first answer arrive. */
  async function shown(): Promise<HTMLElement> {
    installState(finished(FAKE_CHECK_RESULT))
    render(<ResultPopup />)
    await advance(0)
    return screen.getByRole('dialog')
  }

  const advance = (ms: number): Promise<void> =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })

  it('closes itself after 30 seconds', async () => {
    expect(POPUP_AUTO_CLOSE_MS).toBe(30_000)
    await shown()

    await advance(POPUP_AUTO_CLOSE_MS - 1)
    expect(close).not.toHaveBeenCalled()

    await advance(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('counts from when the content appears, not from the mount', async () => {
    let answer: (state: ResultState) => void = () => undefined
    installFakeBridge({
      getResultState: () =>
        new Promise<ResultState>((resolve) => {
          answer = resolve
        })
    })
    render(<ResultPopup />)
    await advance(5_000)

    answer(finished(FAKE_CHECK_RESULT))
    await advance(0)
    await advance(POPUP_AUTO_CLOSE_MS - 1)
    expect(close).not.toHaveBeenCalled()

    await advance(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('the pointer over it pauses the countdown and leaving resumes it with the time left', async () => {
    const dialog = await shown()

    await advance(10_000)
    fireEvent.pointerEnter(dialog)
    await advance(60_000)
    expect(close).not.toHaveBeenCalled()

    fireEvent.pointerLeave(dialog)
    await advance(19_999)
    expect(close).not.toHaveBeenCalled()

    await advance(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('keyboard focus inside it pauses the countdown', async () => {
    const dialog = await shown()
    const dismiss = within(dialog).getByRole('button', { name: COPY.popup.dismiss })

    await advance(10_000)
    act(() => dismiss.focus())
    await advance(60_000)
    expect(close).not.toHaveBeenCalled()

    act(() => dismiss.blur())
    await advance(19_999)
    expect(close).not.toHaveBeenCalled()

    await advance(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('moving focus from one of its buttons to another keeps the countdown paused', async () => {
    const dialog = await shown()
    const closeButton = within(dialog).getByRole('button', { name: COPY.popup.closeLabel })
    const open = within(dialog).getByRole('button', { name: COPY.popup.openAnalysis })

    act(() => closeButton.focus())
    await advance(5_000)
    act(() => open.focus())
    await advance(POPUP_AUTO_CLOSE_MS * 2)

    expect(close).not.toHaveBeenCalled()
  })

  it('a blur whose target is another element of the popup does not resume the countdown', async () => {
    const dialog = await shown()
    const closeButton = within(dialog).getByRole('button', { name: COPY.popup.closeLabel })
    const open = within(dialog).getByRole('button', { name: COPY.popup.openAnalysis })

    act(() => closeButton.focus())
    // Only the blur half of a focus move, so the focus event that follows it cannot hide a wrong resume.
    fireEvent.focusOut(closeButton, { relatedTarget: open })
    await advance(POPUP_AUTO_CLOSE_MS * 2)
    expect(close).not.toHaveBeenCalled()

    fireEvent.focusOut(closeButton, { relatedTarget: null })
    await advance(POPUP_AUTO_CLOSE_MS)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('stays paused while the pointer or the focus is still inside, and resumes only when neither is', async () => {
    const dialog = await shown()
    const dismiss = within(dialog).getByRole('button', { name: COPY.popup.dismiss })

    fireEvent.pointerEnter(dialog)
    act(() => dismiss.focus())
    fireEvent.pointerLeave(dialog)
    await advance(POPUP_AUTO_CLOSE_MS * 2)
    expect(close).not.toHaveBeenCalled()

    fireEvent.pointerEnter(dialog)
    act(() => dismiss.blur())
    await advance(POPUP_AUTO_CLOSE_MS * 2)
    expect(close).not.toHaveBeenCalled()

    fireEvent.pointerLeave(dialog)
    await advance(POPUP_AUTO_CLOSE_MS - 1)
    expect(close).not.toHaveBeenCalled()

    await advance(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('does not close after it is unmounted', async () => {
    installState(finished(FAKE_CHECK_RESULT))
    const { unmount } = render(<ResultPopup />)
    await advance(0)

    unmount()
    await advance(POPUP_AUTO_CLOSE_MS * 2)

    expect(close).not.toHaveBeenCalled()
  })
})
