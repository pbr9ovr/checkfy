import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CLAIM_MAX_LENGTH,
  type ClaimDraft,
  type ClaimDraftResult,
  type ConfirmClaimResult
} from '../../shared/claim'
import { COPY, fillCopy } from '../../shared/copy'
import { expectNoBannedWording } from '../test/assertions'
import { FAKE_CLAIM_DRAFT, FAKE_TEXT_CLAIM_DRAFT, installFakeBridge } from '../test/fake-bridge'
import { ClaimReview } from './ClaimReview'

// The note is gone from the app: a capture has no review any more. The tests below that look for it are stale.
const PREVIEW_OFF_NOTE = 'The screenshot is not shown here because Review capture before sending is off in Settings.'

// jsdom has no URL.createObjectURL / revokeObjectURL: put stubs on the URL class and restore it after.
type UrlStatics = { createObjectURL?: unknown; revokeObjectURL?: unknown }
const urlStatics = URL as unknown as UrlStatics
const originalCreate = urlStatics.createObjectURL
const originalRevoke = urlStatics.revokeObjectURL
let createObjectURL: ReturnType<typeof vi.fn>
let revokeObjectURL: ReturnType<typeof vi.fn>

beforeEach(() => {
  createObjectURL = vi.fn(() => 'blob:claim')
  revokeObjectURL = vi.fn()
  urlStatics.createObjectURL = createObjectURL
  urlStatics.revokeObjectURL = revokeObjectURL
})

afterEach(() => {
  urlStatics.createObjectURL = originalCreate
  urlStatics.revokeObjectURL = originalRevoke
})

const draftResult = (overrides: Partial<ClaimDraft> = {}): ClaimDraftResult => ({
  ok: true,
  draft: { ...FAKE_CLAIM_DRAFT, ...overrides }
})

function textbox(): HTMLTextAreaElement {
  return screen.getByRole('textbox', { name: COPY.claim.textLabel }) as HTMLTextAreaElement
}

function confirmButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: COPY.claim.confirm }) as HTMLButtonElement
}

function cancelButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: COPY.claim.cancel }) as HTMLButtonElement
}

async function renderEditing(overrides: Parameters<typeof installFakeBridge>[0] = {}) {
  const bridge = installFakeBridge({
    getClaimDraft: () => Promise.resolve(draftResult()),
    ...overrides
  })
  const view = render(<ClaimReview />)
  await screen.findByRole('textbox', { name: COPY.claim.textLabel })
  return { bridge, ...view }
}

/** Replaces the text box content in one step, as a paste would. */
async function setText(user: ReturnType<typeof userEvent.setup>, text: string): Promise<void> {
  await user.clear(textbox())
  if (text !== '') await user.click(textbox())
  if (text !== '') await user.paste(text)
}

describe('ClaimReview', () => {
  it('shows the reading state and Cancel until the draft arrives', async () => {
    let release: (result: ClaimDraftResult) => void = () => {}
    const getClaimDraft = vi.fn(
      () =>
        new Promise<ClaimDraftResult>((resolve) => {
          release = resolve
        })
    )
    installFakeBridge({ getClaimDraft })
    render(<ClaimReview />)

    expect(screen.getByRole('heading', { name: COPY.claim.title })).toBeInTheDocument()
    expect(screen.getByText(COPY.claim.intro)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(COPY.claim.reading)
    expect(cancelButton()).toBeEnabled()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: COPY.claim.confirm })).not.toBeInTheDocument()

    // The bridge is called a microtask after mount; release the held promise only once it was.
    await waitFor(() => expect(getClaimDraft).toHaveBeenCalledTimes(1))
    await act(async () => {
      release(draftResult())
    })
    expect(await screen.findByRole('textbox', { name: COPY.claim.textLabel })).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('fills the textarea with the OCR text and shows the captured image', async () => {
    const { container } = await renderEditing()
    expect(textbox()).toHaveValue(FAKE_CLAIM_DRAFT.text)
    const image = container.querySelector<HTMLImageElement>('img.claim-image')
    expect(image).not.toBeNull()
    expect(image).toHaveAttribute('src', 'blob:claim')
    expect(image).toHaveAttribute('alt', COPY.claim.imageAlt)
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    const blob = createObjectURL.mock.calls[0][0] as Blob
    expect(blob).toBeInstanceOf(Blob)
    expect(blob.type).toBe('image/png')
    expect(blob.size).toBe(FAKE_CLAIM_DRAFT.image?.png.length)
  })

  it('a text draft shows the text, the neutral intro, no image and no OCR note', async () => {
    const { container } = await renderEditing({
      getClaimDraft: () => Promise.resolve({ ok: true, draft: FAKE_TEXT_CLAIM_DRAFT })
    })

    expect(textbox()).toHaveValue(FAKE_TEXT_CLAIM_DRAFT.text)
    expect(screen.getByText(COPY.claim.intro)).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(container.querySelector('#claim-notes')).toBeEmptyDOMElement()
    expect(screen.queryByText(PREVIEW_OFF_NOTE)).not.toBeInTheDocument()
    expect(confirmButton()).toBeEnabled()
  })

  it('a text draft confirms like a capture: the raw text goes to confirmClaim', async () => {
    const user = userEvent.setup()
    const confirmClaim = vi.fn((): Promise<ConfirmClaimResult> => Promise.resolve({ ok: true }))
    await renderEditing({
      getClaimDraft: () => Promise.resolve({ ok: true, draft: FAKE_TEXT_CLAIM_DRAFT }),
      confirmClaim
    })

    await setText(user, 'Honey never spoils.')
    await user.click(confirmButton())

    expect(confirmClaim).toHaveBeenCalledTimes(1)
    expect(confirmClaim).toHaveBeenCalledWith('Honey never spoils.')
  })

  it('a text draft revokes no blob URL on unmount', async () => {
    const { unmount } = await renderEditing({
      getClaimDraft: () => Promise.resolve({ ok: true, draft: FAKE_TEXT_CLAIM_DRAFT })
    })

    unmount()

    expect(revokeObjectURL).not.toHaveBeenCalled()
  })

  it('edits are sent with Check claim', async () => {
    const user = userEvent.setup()
    const confirmClaim = vi.fn((): Promise<ConfirmClaimResult> => Promise.resolve({ ok: true }))
    await renderEditing({ confirmClaim })

    await setText(user, '  Honey never spoils.  ')
    await user.click(confirmButton())

    expect(confirmClaim).toHaveBeenCalledTimes(1)
    // The raw text goes to main, which trims it.
    expect(confirmClaim).toHaveBeenCalledWith('  Honey never spoils.  ')
  })

  it('Check claim is disabled for empty or whitespace text', async () => {
    const user = userEvent.setup()
    const confirmClaim = vi.fn((): Promise<ConfirmClaimResult> => Promise.resolve({ ok: true }))
    await renderEditing({ confirmClaim })
    expect(confirmButton()).toBeEnabled()

    await setText(user, '')
    expect(confirmButton()).toBeDisabled()

    await setText(user, '   \n  ')
    expect(confirmButton()).toBeDisabled()

    await setText(user, 'Something to check')
    expect(confirmButton()).toBeEnabled()

    // A submit that bypasses the disabled button (Enter in a form) still sends nothing.
    await setText(user, '   ')
    fireEvent.submit(confirmButton().closest('form') as HTMLFormElement)
    expect(confirmClaim).not.toHaveBeenCalled()
  })

  it('controls are disabled while confirming and a second click sends nothing', async () => {
    const user = userEvent.setup()
    let release: (result: ConfirmClaimResult) => void = () => {}
    const confirmClaim = vi.fn(
      () =>
        new Promise<ConfirmClaimResult>((resolve) => {
          release = resolve
        })
    )
    await renderEditing({ confirmClaim })

    await user.click(confirmButton())
    expect(confirmClaim).toHaveBeenCalledTimes(1)
    expect(textbox()).toBeDisabled()
    expect(confirmButton()).toBeDisabled()
    expect(cancelButton()).toBeDisabled()

    await user.click(confirmButton())
    fireEvent.submit(confirmButton().closest('form') as HTMLFormElement)
    expect(confirmClaim).toHaveBeenCalledTimes(1)

    // After main accepts, everything stays disabled until the window closes.
    await act(async () => {
      release({ ok: true })
    })
    expect(textbox()).toBeDisabled()
    expect(confirmButton()).toBeDisabled()
    expect(cancelButton()).toBeDisabled()
    expect(confirmClaim).toHaveBeenCalledTimes(1)
  })

  it('a rejected confirm shows the expired message', async () => {
    const user = userEvent.setup()
    const confirmClaim = vi.fn(() => Promise.reject(new Error('gone')))
    await renderEditing({ confirmClaim })

    await user.click(confirmButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.claim.expired)
    expect(screen.queryByRole('button', { name: COPY.claim.confirm })).not.toBeInTheDocument()
    expect(cancelButton()).toBeEnabled()
  })

  describe('a refused confirm shows the reason', () => {
    const cases: Array<[string, ConfirmClaimResult & { ok: false }, string]> = [
      ['empty', { ok: false, reason: 'empty' }, COPY.claim.emptyError],
      [
        'too-long',
        { ok: false, reason: 'too-long' },
        fillCopy(COPY.claim.tooLongError, { max: CLAIM_MAX_LENGTH })
      ],
      ['not-ready', { ok: false, reason: 'not-ready' }, COPY.claim.reading]
    ]

    it.each(cases)('%s', async (_name, refusal, message) => {
      const user = userEvent.setup()
      const confirmClaim = vi.fn((): Promise<ConfirmClaimResult> => Promise.resolve(refusal))
      await renderEditing({ confirmClaim })

      await user.click(confirmButton())

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(message)
      expect(alert).toHaveClass('claim-error')
      // Back to editing: the text box and Check claim are usable again.
      expect(textbox()).toBeEnabled()
      expect(confirmButton()).toBeEnabled()
      expect(cancelButton()).toBeEnabled()
    })

    it('no-draft', async () => {
      const user = userEvent.setup()
      const confirmClaim = vi.fn(
        (): Promise<ConfirmClaimResult> => Promise.resolve({ ok: false, reason: 'no-draft' })
      )
      await renderEditing({ confirmClaim })

      await user.click(confirmButton())

      expect(await screen.findByRole('alert')).toHaveTextContent(COPY.claim.expired)
      expect(screen.queryByRole('button', { name: COPY.claim.confirm })).not.toBeInTheDocument()
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
      expect(cancelButton()).toBeEnabled()
    })
  })

  it('typing clears the error', async () => {
    const user = userEvent.setup()
    const confirmClaim = vi.fn(
      (): Promise<ConfirmClaimResult> => Promise.resolve({ ok: false, reason: 'empty' })
    )
    await renderEditing({ confirmClaim })

    await user.click(confirmButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.claim.emptyError)

    await user.type(textbox(), '!')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('Cancel and Escape call cancelClaim', async () => {
    const user = userEvent.setup()
    const cancelClaim = vi.fn(() => Promise.resolve(undefined))
    await renderEditing({ cancelClaim })

    await user.click(cancelButton())
    expect(cancelClaim).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(cancelClaim).toHaveBeenCalledTimes(2)

    fireEvent.keyDown(window, { key: 'a' })
    expect(cancelClaim).toHaveBeenCalledTimes(2)
  })

  it('Escape cancels while reading and ignores a missing bridge or a rejection', async () => {
    const cancelClaim = vi.fn(() => Promise.reject(new Error('closed')))
    installFakeBridge({ getClaimDraft: () => new Promise<ClaimDraftResult>(() => {}), cancelClaim })
    render(<ClaimReview />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(cancelClaim).toHaveBeenCalledTimes(1)
    await act(async () => {
      await Promise.resolve()
    })

    delete (window as unknown as { checkfy?: unknown }).checkfy
    expect(() => fireEvent.keyDown(window, { key: 'Escape' })).not.toThrow()
  })

  it('Escape does nothing once the claim is confirmed', async () => {
    const user = userEvent.setup()
    const cancelClaim = vi.fn(() => Promise.resolve(undefined))
    await renderEditing({ cancelClaim })

    await user.click(confirmButton())
    await waitFor(() => expect(textbox()).toBeDisabled())
    // Let the confirm result land so the phase is done.
    await act(async () => {
      await Promise.resolve()
    })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(cancelClaim).not.toHaveBeenCalled()
  })

  describe('notes for no text, unreadable and shortened text', () => {
    it('no text', async () => {
      await renderEditing({
        getClaimDraft: () => Promise.resolve(draftResult({ text: '', ocr: 'empty' }))
      })
      expect(screen.getByText(COPY.claim.noText)).toBeInTheDocument()
      expect(screen.queryByText(COPY.claim.unreadable)).not.toBeInTheDocument()
      expect(confirmButton()).toBeDisabled()
    })

    it('unreadable', async () => {
      await renderEditing({
        getClaimDraft: () => Promise.resolve(draftResult({ text: '', ocr: 'failed' }))
      })
      expect(screen.getByText(COPY.claim.unreadable)).toBeInTheDocument()
      expect(screen.queryByText(COPY.claim.noText)).not.toBeInTheDocument()
    })

    it('shortened', async () => {
      await renderEditing({
        getClaimDraft: () => Promise.resolve(draftResult({ truncated: true }))
      })
      expect(
        screen.getByText(fillCopy(COPY.claim.truncated, { max: CLAIM_MAX_LENGTH }))
      ).toBeInTheDocument()
    })

    it('found text carries no note', async () => {
      const { container } = await renderEditing()
      expect(container.querySelector('#claim-notes')).toBeEmptyDOMElement()
      expect(screen.queryByText(PREVIEW_OFF_NOTE)).not.toBeInTheDocument()
    })

    it('a screenshot draft with no image shows the preview-off note and the OCR note', async () => {
      const { container } = await renderEditing({
        getClaimDraft: () =>
          Promise.resolve(draftResult({ text: '', ocr: 'empty', image: null }))
      })

      expect(screen.getByText(PREVIEW_OFF_NOTE)).toBeInTheDocument()
      expect(screen.getByText(COPY.claim.noText)).toBeInTheDocument()
      expect(container.querySelector('#claim-notes')).toContainElement(
        screen.getByText(PREVIEW_OFF_NOTE)
      )
      expect(container.querySelector('img')).toBeNull()
      expect(createObjectURL).not.toHaveBeenCalled()
    })

    it('a screenshot draft with no image and found text shows only the preview-off note', async () => {
      await renderEditing({
        getClaimDraft: () => Promise.resolve(draftResult({ image: null }))
      })

      expect(screen.getByText(PREVIEW_OFF_NOTE)).toBeInTheDocument()
      expect(screen.queryByText(COPY.claim.noText)).not.toBeInTheDocument()
      expect(screen.queryByText(COPY.claim.unreadable)).not.toBeInTheDocument()
      expect(textbox()).toHaveValue(FAKE_CLAIM_DRAFT.text)
    })

    it('an unreadable capture shows the plain message and no category label', async () => {
      const { container } = await renderEditing({
        getClaimDraft: () =>
          Promise.resolve(draftResult({ text: '', ocr: 'failed', image: null }))
      })

      expect(screen.getByText(COPY.claim.unreadable)).toBeInTheDocument()
      expect(container.querySelector('.category-label')).toBeNull()
      expect(textbox()).toHaveValue('')
      expect(confirmButton()).toBeDisabled()
    })
  })

  describe('no draft or a rejected getClaimDraft shows the expired message and Cancel', () => {
    it('no-draft', async () => {
      installFakeBridge({
        getClaimDraft: () => Promise.resolve({ ok: false, reason: 'no-draft' })
      })
      render(<ClaimReview />)
      expect(await screen.findByRole('alert')).toHaveTextContent(COPY.claim.expired)
      expect(cancelButton()).toBeEnabled()
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: COPY.claim.confirm })).not.toBeInTheDocument()
      expect(createObjectURL).not.toHaveBeenCalled()
    })

    it('rejection', async () => {
      installFakeBridge({ getClaimDraft: () => Promise.reject(new Error('no bridge')) })
      render(<ClaimReview />)
      expect(await screen.findByRole('alert')).toHaveTextContent(COPY.claim.expired)
      expect(cancelButton()).toBeEnabled()
    })

    it('a missing bridge', async () => {
      render(<ClaimReview />)
      expect(await screen.findByRole('alert')).toHaveTextContent(COPY.claim.expired)
      expect(cancelButton()).toBeEnabled()
    })

    it('Cancel calls cancelClaim', async () => {
      const user = userEvent.setup()
      const cancelClaim = vi.fn(() => Promise.resolve(undefined))
      installFakeBridge({
        getClaimDraft: () => Promise.resolve({ ok: false, reason: 'no-draft' }),
        cancelClaim
      })
      render(<ClaimReview />)
      await screen.findByRole('alert')
      await user.click(cancelButton())
      expect(cancelClaim).toHaveBeenCalledTimes(1)
    })
  })

  it('the textarea is labelled, limited to CLAIM_MAX_LENGTH and has spellcheck off', async () => {
    await renderEditing()
    const box = textbox()
    expect(box).toHaveAttribute('spellcheck', 'false')
    expect(box.maxLength).toBe(CLAIM_MAX_LENGTH)
    expect(box).toHaveAccessibleName(COPY.claim.textLabel)
    expect(box).toHaveFocus()
  })

  it('revokes the blob URL on unmount', async () => {
    const { unmount } = await renderEditing()
    expect(revokeObjectURL).not.toHaveBeenCalled()
    unmount()
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:claim')
  })

  it('ignores a draft that arrives after unmount', async () => {
    let release: (result: ClaimDraftResult) => void = () => {}
    const getClaimDraft = vi.fn(
      () =>
        new Promise<ClaimDraftResult>((resolve) => {
          release = resolve
        })
    )
    installFakeBridge({ getClaimDraft })
    const { unmount } = render(<ClaimReview />)
    await waitFor(() => expect(getClaimDraft).toHaveBeenCalledTimes(1))
    unmount()
    await act(async () => {
      release(draftResult())
    })
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(revokeObjectURL).not.toHaveBeenCalled()
  })

  describe('has no banned wording in every state', () => {
    it('loading', () => {
      installFakeBridge({ getClaimDraft: () => new Promise<ClaimDraftResult>(() => {}) })
      const { container } = render(<ClaimReview />)
      expectNoBannedWording(container)
    })

    it('editing', async () => {
      const { container } = await renderEditing()
      expectNoBannedWording(container)
    })

    it('editing with every note', async () => {
      const { container } = await renderEditing({
        getClaimDraft: () =>
          Promise.resolve(draftResult({ text: '', ocr: 'failed', truncated: true, image: null }))
      })
      expect(screen.getByText(PREVIEW_OFF_NOTE)).toBeInTheDocument()
      expectNoBannedWording(container)
    })

    it('a text draft', async () => {
      const { container } = await renderEditing({
        getClaimDraft: () => Promise.resolve({ ok: true, draft: FAKE_TEXT_CLAIM_DRAFT })
      })
      expectNoBannedWording(container)
    })

    it('the preview-off state', async () => {
      const { container } = await renderEditing({
        getClaimDraft: () => Promise.resolve(draftResult({ image: null }))
      })
      expect(screen.getByText(PREVIEW_OFF_NOTE)).toBeInTheDocument()
      expectNoBannedWording(container)
    })

    it('each refusal', async () => {
      const user = userEvent.setup()
      for (const reason of ['empty', 'too-long', 'not-ready'] as const) {
        const { container, unmount } = await renderEditing({
          confirmClaim: () => Promise.resolve({ ok: false, reason })
        })
        await user.click(confirmButton())
        await screen.findByRole('alert')
        expectNoBannedWording(container)
        unmount()
      }
    })

    it('gone', async () => {
      installFakeBridge()
      const { container } = render(<ClaimReview />)
      await screen.findByRole('alert')
      expectNoBannedWording(container)
    })
  })
})
