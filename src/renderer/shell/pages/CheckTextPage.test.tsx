import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CLAIM_MAX_LENGTH, type ReviewTextResult } from '../../../shared/claim'
import { COPY, fillCopy } from '../../../shared/copy'
import { expectNoBannedWording } from '../../test/assertions'
import { installFakeBridge } from '../../test/fake-bridge'
import { CheckTextPage } from './CheckTextPage'

const CLAIM = 'Water boils at 100 degrees Celsius at sea level.'

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function textarea(): HTMLTextAreaElement {
  return screen.getByLabelText(COPY.checkText.label) as HTMLTextAreaElement
}

function reviewButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: COPY.checkText.review }) as HTMLButtonElement
}

function type(value: string): void {
  fireEvent.change(textarea(), { target: { value } })
}

/** A `reviewTextClaim` the test settles by hand, so the in-flight state can be read. */
function pendingReview(): {
  reviewTextClaim: ReturnType<typeof vi.fn<(text: string) => Promise<ReviewTextResult>>>
  answer(result: ReviewTextResult): Promise<void>
} {
  let release: (result: ReviewTextResult) => void = () => undefined
  const reviewTextClaim = vi.fn<(text: string) => Promise<ReviewTextResult>>(
    () =>
      new Promise<ReviewTextResult>((resolve) => {
        release = resolve
      })
  )
  return {
    reviewTextClaim,
    answer: async (result) => {
      release(result)
      await settle()
    }
  }
}

describe('CheckTextPage', () => {
  it('shows the intro, a labelled textarea limited to CLAIM_MAX_LENGTH with spellcheck off, and Review claim', () => {
    installFakeBridge()
    const { container } = render(<CheckTextPage />)

    expect(screen.getByRole('heading', { level: 1, name: COPY.nav.labels['check-text'] })).toBeInTheDocument()
    expect(container.querySelector('.shell-page-check-text')).not.toBeNull()
    expect(screen.getByText(COPY.checkText.intro)).toHaveClass('check-text-intro')

    const form = container.querySelector('form.check-text-form') as HTMLFormElement
    expect(form).not.toBeNull()
    const field = textarea()
    expect(form).toContainElement(field)
    expect(field.tagName).toBe('TEXTAREA')
    expect(field.id).toBe('check-text-input')
    expect(field).toHaveClass('check-text-input')
    expect(field.maxLength).toBe(CLAIM_MAX_LENGTH)
    expect(field.getAttribute('spellcheck')).toBe('false')
    expect(field.rows).toBe(8)
    expect(field).toHaveValue('')

    const button = reviewButton()
    expect(button).toHaveAttribute('type', 'submit')
    expect(button).toHaveClass('page-primary', 'check-text-review')
    expect(form).toContainElement(button)
    expect(container.querySelector('.check-text-status')).toBeNull()
    expect(container.querySelector('.check-text-error')).toBeNull()
    expect(container.querySelector('.check-text-limit')).toBeNull()
  })

  it('Review claim is disabled for empty or whitespace text', () => {
    installFakeBridge()
    render(<CheckTextPage />)
    expect(reviewButton()).toBeDisabled()

    type('   \n\t ')
    expect(reviewButton()).toBeDisabled()

    type(CLAIM)
    expect(reviewButton()).toBeEnabled()

    type('')
    expect(reviewButton()).toBeDisabled()
  })

  it('submitting sends the raw text once through reviewTextClaim and shows the opened status', async () => {
    const reviewTextClaim = vi.fn((_text: string) => Promise.resolve<ReviewTextResult>({ ok: true }))
    installFakeBridge({ reviewTextClaim })
    const { container } = render(<CheckTextPage />)

    const raw = `  ${CLAIM}  `
    type(raw)
    fireEvent.click(reviewButton())
    expect(reviewTextClaim).toHaveBeenCalledTimes(1)
    expect(reviewTextClaim).toHaveBeenCalledWith(raw)
    expect(await screen.findByText(COPY.checkText.opened)).toHaveClass('check-text-status')
    expect(screen.getByText(COPY.checkText.opened)).toHaveAttribute('role', 'status')

    // The text stays, so the user can open the review again, and nothing is shown as an error.
    expect(textarea()).toHaveValue(raw)
    expect(container.querySelector('.check-text-error')).toBeNull()
    expect(reviewTextClaim).toHaveBeenCalledTimes(1)
    expect(reviewButton()).toBeEnabled()
  })

  it('a second submit while one is in flight sends nothing', async () => {
    const { reviewTextClaim, answer } = pendingReview()
    installFakeBridge({ reviewTextClaim })
    const { container } = render(<CheckTextPage />)

    type(CLAIM)
    const form = container.querySelector('form.check-text-form') as HTMLFormElement
    fireEvent.submit(form)
    expect(screen.getByText(COPY.checkText.opening)).toHaveAttribute('role', 'status')
    expect(reviewButton()).toBeDisabled()

    fireEvent.submit(form)
    fireEvent.click(reviewButton())
    expect(reviewTextClaim).toHaveBeenCalledTimes(1)

    await answer({ ok: true })
    expect(screen.getByText(COPY.checkText.opened)).toBeInTheDocument()
    expect(screen.queryByText(COPY.checkText.opening)).not.toBeInTheDocument()
    expect(reviewTextClaim).toHaveBeenCalledTimes(1)
  })

  it.each<[string, 'empty' | 'too-long', string]>([
    ['empty', 'empty', COPY.claim.emptyError],
    ['too-long', 'too-long', fillCopy(COPY.claim.tooLongError, { max: CLAIM_MAX_LENGTH })]
  ])('a %s refusal shows the claim copy and no opened status', async (_name, reason, message) => {
    const reviewTextClaim = vi.fn((_text: string) => Promise.resolve<ReviewTextResult>({ ok: false, reason }))
    installFakeBridge({ reviewTextClaim })
    const { container } = render(<CheckTextPage />)

    type(CLAIM)
    fireEvent.click(reviewButton())
    const alert = await screen.findByText(message)
    expect(alert).toHaveClass('check-text-error')
    expect(alert).toHaveAttribute('role', 'alert')
    expect(container.querySelector('.check-text-status')).toBeNull()
    expect(screen.queryByText(COPY.checkText.opened)).not.toBeInTheDocument()
    expect(textarea()).toHaveValue(CLAIM)
    expect(reviewButton()).toBeEnabled()
  })

  it('a rejection or a missing bridge shows the failed message', async () => {
    const reviewTextClaim = vi.fn((_text: string) => Promise.reject<ReviewTextResult>(new Error('no review')))
    installFakeBridge({ reviewTextClaim })
    const rejected = render(<CheckTextPage />)
    type(CLAIM)
    fireEvent.click(reviewButton())
    const alert = await screen.findByText(COPY.checkText.failed)
    expect(alert).toHaveClass('check-text-error')
    expect(alert).toHaveAttribute('role', 'alert')
    expect(reviewTextClaim).toHaveBeenCalledTimes(1)
    expect(rejected.container.querySelector('.check-text-status')).toBeNull()
    expect(reviewButton()).toBeEnabled()
    rejected.unmount()

    delete (window as unknown as { checkfy?: unknown }).checkfy
    render(<CheckTextPage />)
    type(CLAIM)
    fireEvent.click(reviewButton())
    expect(await screen.findByText(COPY.checkText.failed)).toHaveAttribute('role', 'alert')
    expect(textarea()).toHaveValue(CLAIM)
    expect(reviewButton()).toBeEnabled()
  })

  it('typing clears the message', async () => {
    const answers: ReviewTextResult[] = [{ ok: true }, { ok: false, reason: 'empty' }]
    const reviewTextClaim = vi.fn((_text: string) => Promise.resolve(answers.shift() as ReviewTextResult))
    installFakeBridge({ reviewTextClaim })
    const { container } = render(<CheckTextPage />)

    type(CLAIM)
    fireEvent.click(reviewButton())
    await screen.findByText(COPY.checkText.opened)
    type(`${CLAIM} Really.`)
    expect(container.querySelector('.check-text-status')).toBeNull()

    fireEvent.click(reviewButton())
    await screen.findByText(COPY.claim.emptyError)
    type(`${CLAIM} Again.`)
    expect(container.querySelector('.check-text-error')).toBeNull()
    expect(container.querySelector('.check-text-status')).toBeNull()
  })

  it('the limit note shows at the maximum length', () => {
    installFakeBridge()
    const { container } = render(<CheckTextPage />)

    type('a'.repeat(CLAIM_MAX_LENGTH - 1))
    expect(container.querySelector('.check-text-limit')).toBeNull()

    type('a'.repeat(CLAIM_MAX_LENGTH))
    const note = screen.getByText(fillCopy(COPY.checkText.limitNote, { max: CLAIM_MAX_LENGTH }))
    expect(note).toHaveClass('check-text-limit')
    expect(note.tagName).toBe('P')
    expect(reviewButton()).toBeEnabled()

    type('a'.repeat(CLAIM_MAX_LENGTH - 1))
    expect(container.querySelector('.check-text-limit')).toBeNull()
  })

  it('never calls confirmClaim', async () => {
    const confirmClaim = vi.fn(() => Promise.resolve({ ok: true as const }))
    const reviewTextClaim = vi.fn((_text: string) => Promise.resolve<ReviewTextResult>({ ok: true }))
    installFakeBridge({ confirmClaim, reviewTextClaim })
    render(<CheckTextPage />)

    type(CLAIM)
    fireEvent.click(reviewButton())
    await screen.findByText(COPY.checkText.opened)
    expect(reviewTextClaim).toHaveBeenCalledTimes(1)
    expect(confirmClaim).not.toHaveBeenCalled()
  })

  it('has no banned wording in every state', async () => {
    const { reviewTextClaim, answer } = pendingReview()
    installFakeBridge({ reviewTextClaim })
    const { container } = render(<CheckTextPage />)
    expectNoBannedWording(container)

    type('a'.repeat(CLAIM_MAX_LENGTH))
    expectNoBannedWording(container)

    fireEvent.submit(container.querySelector('form') as HTMLFormElement)
    expect(screen.getByText(COPY.checkText.opening)).toBeInTheDocument()
    expectNoBannedWording(container)

    await answer({ ok: true })
    expect(screen.getByText(COPY.checkText.opened)).toBeInTheDocument()
    expectNoBannedWording(container)

    for (const reason of ['empty', 'too-long'] as const) {
      installFakeBridge({ reviewTextClaim: () => Promise.resolve({ ok: false, reason }) })
      fireEvent.click(reviewButton())
      await settle()
      expect(container.querySelector('.check-text-error')).not.toBeNull()
      expectNoBannedWording(container)
    }

    installFakeBridge({ reviewTextClaim: () => Promise.reject(new Error('no review')) })
    fireEvent.click(reviewButton())
    await settle()
    expect(screen.getByText(COPY.checkText.failed)).toBeInTheDocument()
    expectNoBannedWording(container)
  })
})
