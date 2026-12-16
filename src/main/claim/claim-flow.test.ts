import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CroppedCapture } from '../../shared/capture'
import { CLAIM_MAX_LENGTH } from '../../shared/claim'
import type { ClaimTextReading } from '../ocr/ocr-engine'
import {
  createClaimFlow,
  type ClaimFlowDeps,
  type ClaimReviewHandle,
  type ClaimReviewSession,
  type RecheckClaimInput
} from './claim-flow'
import { isConfirmedClaim } from './confirmed-claim'

const capture: CroppedCapture = { png: Uint8Array.of(1, 2, 3), width: 100, height: 50 }
const otherCapture: CroppedCapture = { png: Uint8Array.of(4, 5, 6), width: 200, height: 80 }

const found: ClaimTextReading = { text: 'The moon is made of rock', ocr: 'found', truncated: false }

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

interface Reading {
  image: CroppedCapture
  resolve(reading: ClaimTextReading): void
  reject(error: unknown): void
}

interface FakeWindow extends ClaimReviewHandle {
  session: ClaimReviewSession
  close: ReturnType<typeof vi.fn<() => void>>
  fireClosed(): void
}

function makeHarness(preview: () => boolean = () => true) {
  const readings: Reading[] = []
  const windows: FakeWindow[] = []

  const readClaimText = vi.fn<ClaimFlowDeps['readClaimText']>(
    (image) =>
      new Promise<ClaimTextReading>((resolve, reject) => {
        readings.push({ image, resolve, reject })
      })
  )
  const openReviewWindow = vi.fn<ClaimFlowDeps['openReviewWindow']>((session) => {
    const listeners: Array<() => void> = []
    const fake: FakeWindow = {
      session,
      close: vi.fn<() => void>(),
      onClosed(listener) {
        listeners.push(listener)
      },
      fireClosed() {
        for (const listener of listeners) listener()
      }
    }
    windows.push(fake)
    return fake
  })
  // Stands in for every later network call: the search and the model.
  const searchAndModel = vi.fn<ClaimFlowDeps['onClaimConfirmed']>()

  const showCaptureNotice = vi.fn<ClaimFlowDeps['showCaptureNotice']>()
  // The preview setting is gone; the stale tests below that still read it fail until they are rewritten.
  const showCapturePreview = vi.fn<() => boolean>(preview)

  const flow = createClaimFlow({
    readClaimText,
    openReviewWindow,
    onClaimConfirmed: searchAndModel,
    showCaptureNotice
  })
  return { flow, readings, windows, readClaimText, openReviewWindow, searchAndModel, showCapturePreview }
}

type Harness = ReturnType<typeof makeHarness>

/** A capture whose draft the window has received, ready to confirm. */
async function openShownReview(
  harness: Harness,
  reading: ClaimTextReading = found
): Promise<ClaimReviewSession> {
  harness.flow.handleCapture(capture)
  // Text reviews open windows without a reading, so the two lists can differ in length.
  const session = harness.windows[harness.windows.length - 1]!.session
  harness.readings[harness.readings.length - 1]!.resolve(reading)
  const result = await session.getDraft()
  expect(result.ok).toBe(true)
  return session
}

let consoleError: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  consoleError.mockRestore()
})

describe('claim flow: opening a review', () => {
  it('a capture opens one review window and reads that image', () => {
    const harness = makeHarness()

    const result = harness.flow.handleCapture(capture)

    expect(result).toBeUndefined()
    expect(harness.openReviewWindow).toHaveBeenCalledTimes(1)
    expect(harness.readClaimText).toHaveBeenCalledTimes(1)
    expect(harness.readClaimText).toHaveBeenCalledWith(capture)
    expect(harness.flow.hasDraft()).toBe(true)
  })

  it('returns before the reading is done, so the capture controller is free at once', () => {
    const harness = makeHarness()

    harness.flow.handleCapture(capture)

    expect(harness.readings).toHaveLength(1)
    expect(harness.windows).toHaveLength(1)
  })

  it('getDraft waits for the reading and returns text, outcome, truncation and the image', async () => {
    const harness = makeHarness()
    harness.flow.handleCapture(capture)
    const pending = harness.windows[0]!.session.getDraft()

    let settled = false
    void pending.then(() => {
      settled = true
    })
    await flush()
    expect(settled).toBe(false)

    harness.readings[0]!.resolve({ text: 'Cut text', ocr: 'found', truncated: true })

    expect(await pending).toEqual({
      ok: true,
      draft: { text: 'Cut text', source: 'screenshot', ocr: 'found', truncated: true, image: capture }
    })
  })

  it('a rejecting reading becomes a failed draft the user can type into', async () => {
    const harness = makeHarness()
    harness.flow.handleCapture(capture)

    harness.readings[0]!.reject(new Error('engine crashed'))

    expect(await harness.windows[0]!.session.getDraft()).toEqual({
      ok: true,
      draft: { text: '', source: 'screenshot', ocr: 'failed', truncated: false, image: capture }
    })
  })

  it('a reading that throws at once becomes a failed draft', async () => {
    const harness = makeHarness()
    harness.readClaimText.mockImplementationOnce(() => {
      throw new Error('engine missing')
    })

    harness.flow.handleCapture(capture)

    expect(await harness.windows[0]!.session.getDraft()).toEqual({
      ok: true,
      draft: { text: '', source: 'screenshot', ocr: 'failed', truncated: false, image: capture }
    })
  })

  it('a reading that rejects after the draft was cancelled leaves no unhandled rejection', async () => {
    const harness = makeHarness()
    harness.flow.handleCapture(capture)
    harness.flow.cancel()

    harness.readings[0]!.reject(new Error('late failure'))
    await flush()

    expect(harness.searchAndModel).not.toHaveBeenCalled()
  })

  it('drops the draft and rethrows when the window cannot open', () => {
    const harness = makeHarness()
    const failure = new Error('no window')
    harness.openReviewWindow.mockImplementationOnce(() => {
      throw failure
    })

    expect(() => harness.flow.handleCapture(capture)).toThrow(failure)

    expect(harness.flow.hasDraft()).toBe(false)
  })
})

describe('claim flow: nothing leaves before Confirm', () => {
  it('nothing reaches search or the model before Confirm', async () => {
    const harness = makeHarness()
    harness.flow.handleCapture(capture)
    const session = harness.windows[0]!.session
    expect(session.confirm('too early')).toEqual({ ok: false, reason: 'not-ready' })

    harness.readings[0]!.resolve(found)
    await session.getDraft()
    expect(session.confirm('   ')).toEqual({ ok: false, reason: 'empty' })
    expect(session.confirm('x'.repeat(CLAIM_MAX_LENGTH + 1))).toEqual({ ok: false, reason: 'too-long' })
    session.cancel()
    expect(session.confirm('The moon is made of rock')).toEqual({ ok: false, reason: 'no-draft' })
    await flush()

    expect(harness.searchAndModel).not.toHaveBeenCalled()
  })

  it('empty or whitespace text cannot be confirmed', async () => {
    const harness = makeHarness()
    const session = await openShownReview(harness)

    expect(session.confirm('')).toEqual({ ok: false, reason: 'empty' })
    expect(session.confirm(' \n\t ')).toEqual({ ok: false, reason: 'empty' })
    await flush()

    expect(harness.searchAndModel).not.toHaveBeenCalled()
    expect(harness.windows[0]!.close).not.toHaveBeenCalled()
    expect(harness.flow.hasDraft()).toBe(true)
  })

  it('too-long text cannot be confirmed', async () => {
    const harness = makeHarness()
    const session = await openShownReview(harness)

    expect(session.confirm('x'.repeat(CLAIM_MAX_LENGTH + 1))).toEqual({ ok: false, reason: 'too-long' })
    await flush()

    expect(harness.searchAndModel).not.toHaveBeenCalled()
    expect(harness.windows[0]!.close).not.toHaveBeenCalled()
    expect(harness.flow.hasDraft()).toBe(true)
  })

  it('a refused confirm leaves the review open for a corrected one', async () => {
    const harness = makeHarness()
    const session = await openShownReview(harness)

    expect(session.confirm('')).toEqual({ ok: false, reason: 'empty' })
    expect(session.confirm('A corrected claim')).toEqual({ ok: true })
    await flush()

    expect(harness.searchAndModel).toHaveBeenCalledTimes(1)
  })

  it('Confirm before the draft was shown is refused', async () => {
    const harness = makeHarness()
    harness.flow.handleCapture(capture)
    const session = harness.windows[0]!.session
    harness.readings[0]!.resolve(found)

    expect(session.confirm('The moon is made of rock')).toEqual({ ok: false, reason: 'not-ready' })
    await flush()

    expect(harness.searchAndModel).not.toHaveBeenCalled()
    expect(harness.flow.hasDraft()).toBe(true)
  })
})

describe('claim flow: Confirm', () => {
  it('Confirm hands the trimmed text off exactly once, after the reply', async () => {
    const harness = makeHarness()
    const session = await openShownReview(harness)

    const reply = session.confirm('  The moon is made of rock  ')

    expect(reply).toEqual({ ok: true })
    expect(harness.searchAndModel).not.toHaveBeenCalled()
    expect(harness.windows[0]!.close).not.toHaveBeenCalled()
    expect(harness.flow.hasDraft()).toBe(false)

    await flush()

    expect(harness.searchAndModel).toHaveBeenCalledTimes(1)
    const claim = harness.searchAndModel.mock.calls[0]![0]
    expect(isConfirmedClaim(claim)).toBe(true)
    expect(claim.text).toBe('The moon is made of rock')
    expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
  })

  it('confirm hands off the claim and the capture once, as { image }', async () => {
    const harness = makeHarness()
    const session = await openShownReview(harness)

    expect(session.confirm('The moon is made of rock')).toEqual({ ok: true })
    await flush()

    expect(harness.searchAndModel).toHaveBeenCalledTimes(1)
    const [claim, context] = harness.searchAndModel.mock.calls[0]!
    expect(isConfirmedClaim(claim)).toBe(true)
    expect(context).toEqual({ image: capture })
    expect(context.image).toBe(capture)
    expect(Object.keys(context)).toEqual(['image'])
  })

  it('with the preview off, the capture is still handed off', async () => {
    const harness = makeHarness(() => false)
    harness.flow.handleCapture(capture)
    harness.readings[0]!.resolve(found)
    const session = harness.windows[0]!.session
    expect(await session.getDraft()).toMatchObject({ ok: true, draft: { image: null } })

    expect(session.confirm('The moon is made of rock')).toEqual({ ok: true })
    await flush()

    expect(harness.searchAndModel).toHaveBeenCalledTimes(1)
    expect(harness.searchAndModel.mock.calls[0]![1]).toEqual({ image: capture })
  })

  it('a text draft hands off image null', async () => {
    const harness = makeHarness()
    harness.flow.handleText({ text: 'A typed claim', source: 'text' })
    const session = harness.windows[0]!.session
    await session.getDraft()

    expect(session.confirm('A typed claim')).toEqual({ ok: true })
    await flush()

    expect(harness.searchAndModel).toHaveBeenCalledTimes(1)
    expect(harness.searchAndModel.mock.calls[0]![1]).toEqual({ image: null })
  })

  it('a url draft hands off image null', async () => {
    const harness = makeHarness()
    harness.flow.handleText({ text: 'https://example.org/moon', source: 'url' })
    const session = harness.windows[0]!.session
    await session.getDraft()

    expect(session.confirm('https://example.org/moon')).toEqual({ ok: true })
    await flush()

    expect(harness.searchAndModel.mock.calls[0]![1]).toEqual({ image: null })
  })

  it('a cancelled review hands off nothing', async () => {
    const harness = makeHarness()
    const session = await openShownReview(harness)

    session.cancel()
    expect(session.confirm('The moon is made of rock')).toEqual({ ok: false, reason: 'no-draft' })
    await flush()

    expect(harness.searchAndModel).not.toHaveBeenCalled()
  })

  it('a review replaced by a newer capture hands off the new capture, never the old one', async () => {
    const harness = makeHarness()
    await openShownReview(harness)
    harness.flow.handleCapture(otherCapture)
    harness.readings[1]!.resolve(found)
    const newSession = harness.windows[1]!.session
    await newSession.getDraft()

    expect(newSession.confirm('The moon is made of rock')).toEqual({ ok: true })
    await flush()

    expect(harness.searchAndModel).toHaveBeenCalledTimes(1)
    expect(harness.searchAndModel.mock.calls[0]![1]).toEqual({ image: otherCapture })
  })

  it('a second confirm answers no-draft and hands off nothing more', async () => {
    const harness = makeHarness()
    const session = await openShownReview(harness)
    expect(session.confirm('The moon is made of rock')).toEqual({ ok: true })

    expect(session.confirm('The moon is made of rock')).toEqual({ ok: false, reason: 'no-draft' })
    await flush()

    expect(harness.searchAndModel).toHaveBeenCalledTimes(1)
  })

  it('confirm after cancel answers no-draft', async () => {
    const harness = makeHarness()
    const session = await openShownReview(harness)

    session.cancel()

    expect(session.confirm('The moon is made of rock')).toEqual({ ok: false, reason: 'no-draft' })
    await flush()
    expect(harness.searchAndModel).not.toHaveBeenCalled()
  })

  it('a throwing or rejecting hand-off is logged and the flow accepts a new capture', async () => {
    const harness = makeHarness()
    const failure = new Error('hand-off broke')

    for (const outcome of [
      () => {
        throw failure
      },
      () => Promise.reject(failure)
    ]) {
      harness.searchAndModel.mockImplementationOnce(outcome)
      consoleError.mockClear()
      const session = await openShownReview(harness)

      expect(session.confirm('The moon is made of rock')).toEqual({ ok: true })
      await flush()

      expect(consoleError).toHaveBeenCalledWith('CHECKFY: claim hand-off failed', failure)
      expect(harness.flow.hasDraft()).toBe(false)
    }

    harness.flow.handleCapture(otherCapture)
    expect(harness.flow.hasDraft()).toBe(true)
  })

  it('a window that throws on close cannot stop the hand-off', async () => {
    const harness = makeHarness()
    const session = await openShownReview(harness)
    const failure = new Error('close broke')
    harness.windows[0]!.close.mockImplementation(() => {
      throw failure
    })

    expect(session.confirm('The moon is made of rock')).toEqual({ ok: true })
    await flush()

    expect(harness.searchAndModel).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledWith(expect.any(String), failure)
  })
})

describe('claim flow: leaving without Confirm', () => {
  it('cancel closes the window, drops the draft and never hands off', async () => {
    const harness = makeHarness()
    const session = await openShownReview(harness)

    session.cancel()
    await flush()

    expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
    expect(harness.flow.hasDraft()).toBe(false)
    expect(await session.getDraft()).toEqual({ ok: false, reason: 'no-draft' })
    expect(harness.searchAndModel).not.toHaveBeenCalled()
  })

  it('cancel on an expired session still closes its window', async () => {
    const harness = makeHarness()
    const session = await openShownReview(harness)
    harness.flow.cancel()
    harness.windows[0]!.close.mockClear()

    session.cancel()

    expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
  })

  it('closing the window by other means cancels the draft', async () => {
    const harness = makeHarness()
    const session = await openShownReview(harness)

    harness.windows[0]!.fireClosed()

    expect(harness.flow.hasDraft()).toBe(false)
    expect(session.confirm('The moon is made of rock')).toEqual({ ok: false, reason: 'no-draft' })
    await flush()
    expect(harness.searchAndModel).not.toHaveBeenCalled()
  })

  it('a new capture replaces the open review', async () => {
    const harness = makeHarness()
    const oldSession = await openShownReview(harness)

    harness.flow.handleCapture(otherCapture)

    expect(harness.windows).toHaveLength(2)
    expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
    expect(harness.windows[1]!.close).not.toHaveBeenCalled()
    expect(harness.readClaimText).toHaveBeenLastCalledWith(otherCapture)
    expect(await oldSession.getDraft()).toEqual({ ok: false, reason: 'no-draft' })
    expect(oldSession.confirm('The moon is made of rock')).toEqual({ ok: false, reason: 'no-draft' })
    expect(harness.flow.hasDraft()).toBe(true)
    expect(harness.searchAndModel).not.toHaveBeenCalled()
  })

  it('an old window closing after a replacement leaves the new review alone', async () => {
    const harness = makeHarness()
    await openShownReview(harness)
    harness.flow.handleCapture(otherCapture)

    harness.windows[0]!.fireClosed()

    expect(harness.flow.hasDraft()).toBe(true)
    expect(harness.windows[1]!.close).not.toHaveBeenCalled()
  })

  it('a reading that finishes after cancel goes nowhere', async () => {
    const harness = makeHarness()
    harness.flow.handleCapture(capture)
    const session = harness.windows[0]!.session
    const pending = session.getDraft()

    session.cancel()
    harness.readings[0]!.resolve(found)

    expect(await pending).toEqual({ ok: false, reason: 'no-draft' })
    expect(await session.getDraft()).toEqual({ ok: false, reason: 'no-draft' })
  })

  it('a reading that finishes after a replacement goes nowhere', async () => {
    const harness = makeHarness()
    harness.flow.handleCapture(capture)
    const oldSession = harness.windows[0]!.session
    const pending = oldSession.getDraft()

    harness.flow.handleCapture(otherCapture)
    harness.readings[0]!.resolve(found)

    expect(await pending).toEqual({ ok: false, reason: 'no-draft' })
  })

  it('flow.cancel closes the current review and is a no-op when idle', async () => {
    const harness = makeHarness()

    expect(() => harness.flow.cancel()).not.toThrow()
    expect(harness.flow.hasDraft()).toBe(false)

    await openShownReview(harness)
    harness.flow.cancel()

    expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
    expect(harness.flow.hasDraft()).toBe(false)
    expect(harness.searchAndModel).not.toHaveBeenCalled()

    harness.flow.cancel()
    expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
  })
})

describe('claim flow: a claim that starts as text', () => {
  it('handleText opens one review whose draft is the trimmed text, source text, no OCR and no image', async () => {
    const harness = makeHarness()

    const result = harness.flow.handleText({ text: '  Honey never spoils.  ', source: 'text' })

    expect(result).toEqual({ ok: true })
    expect(harness.openReviewWindow).toHaveBeenCalledTimes(1)
    expect(harness.readClaimText).not.toHaveBeenCalled()
    expect(harness.showCapturePreview).not.toHaveBeenCalled()
    expect(harness.flow.hasDraft()).toBe(true)
    expect(await harness.windows[0]!.session.getDraft()).toEqual({
      ok: true,
      draft: { text: 'Honey never spoils.', source: 'text', ocr: null, truncated: false, image: null }
    })
  })

  it('handleText with source url gives source url', async () => {
    const harness = makeHarness()

    expect(harness.flow.handleText({ text: 'https://example.org/moon', source: 'url' })).toEqual({
      ok: true
    })

    expect(await harness.windows[0]!.session.getDraft()).toEqual({
      ok: true,
      draft: {
        text: 'https://example.org/moon',
        source: 'url',
        ocr: null,
        truncated: false,
        image: null
      }
    })
  })

  it('handleText refuses empty and over-long text without opening a window or touching the open review', async () => {
    const harness = makeHarness()

    expect(harness.flow.handleText({ text: ' \n\t ', source: 'text' })).toEqual({
      ok: false,
      reason: 'empty'
    })
    expect(
      harness.flow.handleText({ text: 'x'.repeat(CLAIM_MAX_LENGTH + 1), source: 'text' })
    ).toEqual({ ok: false, reason: 'too-long' })
    expect(harness.openReviewWindow).not.toHaveBeenCalled()
    expect(harness.flow.hasDraft()).toBe(false)

    // Padding does not count: the length is checked after trimming.
    expect(
      harness.flow.handleText({ text: `  ${'x'.repeat(CLAIM_MAX_LENGTH)}  `, source: 'text' })
    ).toEqual({ ok: true })
    harness.flow.cancel()

    const openSession = await openShownReview(harness)
    const windowsBefore = harness.windows.length
    expect(harness.flow.handleText({ text: '', source: 'text' })).toEqual({
      ok: false,
      reason: 'empty'
    })

    expect(harness.windows).toHaveLength(windowsBefore)
    expect(harness.windows[windowsBefore - 1]!.close).not.toHaveBeenCalled()
    expect(harness.flow.hasDraft()).toBe(true)
    expect(await openSession.getDraft()).toMatchObject({ ok: true })
  })

  it('handleText replaces an open capture review, and a capture replaces an open text review', async () => {
    const harness = makeHarness()
    const captureSession = await openShownReview(harness)

    expect(harness.flow.handleText({ text: 'A typed claim', source: 'text' })).toEqual({ ok: true })

    expect(harness.windows).toHaveLength(2)
    expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
    expect(harness.windows[1]!.close).not.toHaveBeenCalled()
    expect(await captureSession.getDraft()).toEqual({ ok: false, reason: 'no-draft' })
    expect(captureSession.confirm('The moon is made of rock')).toEqual({
      ok: false,
      reason: 'no-draft'
    })
    const textSession = harness.windows[1]!.session
    expect(await textSession.getDraft()).toMatchObject({ ok: true, draft: { source: 'text' } })

    harness.flow.handleCapture(otherCapture)

    expect(harness.windows).toHaveLength(3)
    expect(harness.windows[1]!.close).toHaveBeenCalledTimes(1)
    expect(harness.windows[2]!.close).not.toHaveBeenCalled()
    expect(await textSession.getDraft()).toEqual({ ok: false, reason: 'no-draft' })
    expect(textSession.confirm('A typed claim')).toEqual({ ok: false, reason: 'no-draft' })
    expect(harness.flow.hasDraft()).toBe(true)
    expect(harness.searchAndModel).not.toHaveBeenCalled()
  })

  it('confirm on a text draft mints a claim with source text and hands it off once', async () => {
    const harness = makeHarness()
    harness.flow.handleText({ text: 'A typed claim', source: 'text' })
    const session = harness.windows[0]!.session
    expect(session.confirm('A typed claim')).toEqual({ ok: false, reason: 'not-ready' })
    await session.getDraft()

    expect(session.confirm('  An edited claim  ')).toEqual({ ok: true })
    expect(session.confirm('An edited claim')).toEqual({ ok: false, reason: 'no-draft' })
    await flush()

    expect(harness.searchAndModel).toHaveBeenCalledTimes(1)
    const claim = harness.searchAndModel.mock.calls[0]![0]
    expect(isConfirmedClaim(claim)).toBe(true)
    expect(claim.text).toBe('An edited claim')
    expect(claim.source).toBe('text')
    expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
  })

  it('confirm on a url draft mints a claim with source url', async () => {
    const harness = makeHarness()
    harness.flow.handleText({ text: 'https://example.org/moon', source: 'url' })
    const session = harness.windows[0]!.session
    await session.getDraft()

    expect(session.confirm('https://example.org/moon')).toEqual({ ok: true })
    await flush()

    expect(harness.searchAndModel.mock.calls[0]![0].source).toBe('url')
  })

  it('confirm on a capture draft mints a claim with source screenshot', async () => {
    const harness = makeHarness()
    const session = await openShownReview(harness)

    expect(session.confirm('The moon is made of rock')).toEqual({ ok: true })
    await flush()

    expect(harness.searchAndModel.mock.calls[0]![0].source).toBe('screenshot')
  })

  it('a text draft that ended answers no-draft', async () => {
    const harness = makeHarness()
    harness.flow.handleText({ text: 'A typed claim', source: 'text' })
    const session = harness.windows[0]!.session
    const pending = session.getDraft()

    session.cancel()

    // A text draft never has an image, so only the ended flag can tell that it is over.
    expect(await pending).toEqual({ ok: false, reason: 'no-draft' })
    expect(await session.getDraft()).toEqual({ ok: false, reason: 'no-draft' })
    expect(session.confirm('A typed claim')).toEqual({ ok: false, reason: 'no-draft' })
    expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
    expect(harness.flow.hasDraft()).toBe(false)
    await flush()
    expect(harness.searchAndModel).not.toHaveBeenCalled()
  })

  it('closing a text review by other means ends its draft', async () => {
    const harness = makeHarness()
    harness.flow.handleText({ text: 'A typed claim', source: 'text' })
    const session = harness.windows[0]!.session
    await session.getDraft()

    harness.windows[0]!.fireClosed()

    expect(harness.flow.hasDraft()).toBe(false)
    expect(await session.getDraft()).toEqual({ ok: false, reason: 'no-draft' })
  })

  it('a window that fails to open from handleText ends the draft and rethrows', () => {
    const harness = makeHarness()
    const failure = new Error('no window')
    harness.openReviewWindow.mockImplementationOnce(() => {
      throw failure
    })

    expect(() => harness.flow.handleText({ text: 'A typed claim', source: 'text' })).toThrow(failure)

    expect(harness.flow.hasDraft()).toBe(false)
  })

  it('a failed open from handleText has already closed the review it replaced', async () => {
    const harness = makeHarness()
    await openShownReview(harness)
    harness.openReviewWindow.mockImplementationOnce(() => {
      throw new Error('no window')
    })

    expect(() => harness.flow.handleText({ text: 'A typed claim', source: 'text' })).toThrow()

    expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
    expect(harness.flow.hasDraft()).toBe(false)
  })
})

describe('claim flow: a saved claim re-checked from History', () => {
  it('handleRecheck opens one review whose draft is the trimmed saved text, its source and no OCR', async () => {
    const harness = makeHarness()

    const result = harness.flow.handleRecheck({ text: '  Honey never spoils.  ', source: 'text', image: null })

    expect(result).toEqual({ ok: true })
    expect(harness.openReviewWindow).toHaveBeenCalledTimes(1)
    expect(harness.readClaimText).not.toHaveBeenCalled()
    expect(harness.showCapturePreview).not.toHaveBeenCalled()
    expect(harness.flow.hasDraft()).toBe(true)
    expect(await harness.windows[0]!.session.getDraft()).toEqual({
      ok: true,
      draft: { text: 'Honey never spoils.', source: 'text', ocr: null, truncated: false, image: null }
    })
    // Opening the review sends nothing: only the person's Confirm does.
    await flush()
    expect(harness.searchAndModel).not.toHaveBeenCalled()
  })

  it('a url re-check keeps its source url', async () => {
    const harness = makeHarness()

    expect(
      harness.flow.handleRecheck({ text: 'https://example.org/moon', source: 'url', image: null })
    ).toEqual({ ok: true })

    expect(await harness.windows[0]!.session.getDraft()).toMatchObject({
      ok: true,
      draft: { source: 'url', image: null }
    })
  })

  it('a screenshot re-check shows the saved image with the preview on, and hides it with the preview off', async () => {
    const on = makeHarness(() => true)
    expect(on.flow.handleRecheck({ text: 'The moon is made of rock', source: 'screenshot', image: capture })).toEqual({
      ok: true
    })
    expect(await on.windows[0]!.session.getDraft()).toEqual({
      ok: true,
      draft: { text: 'The moon is made of rock', source: 'screenshot', ocr: null, truncated: false, image: capture }
    })
    expect(on.readClaimText).not.toHaveBeenCalled()

    const off = makeHarness(() => false)
    off.flow.handleRecheck({ text: 'The moon is made of rock', source: 'screenshot', image: capture })
    expect(await off.windows[0]!.session.getDraft()).toEqual({
      ok: true,
      draft: { text: 'The moon is made of rock', source: 'screenshot', ocr: null, truncated: false, image: null }
    })
    expect(off.showCapturePreview).toHaveBeenCalledTimes(1)
  })

  it('confirming a screenshot re-check hands off the saved image', async () => {
    const harness = makeHarness(() => false)
    harness.flow.handleRecheck({ text: 'The moon is made of rock', source: 'screenshot', image: capture })
    const session = harness.windows[0]!.session
    await session.getDraft()

    expect(session.confirm('  The moon is made of rock, edited  ')).toEqual({ ok: true })
    await flush()

    expect(harness.searchAndModel).toHaveBeenCalledTimes(1)
    const [claim, context] = harness.searchAndModel.mock.calls[0]!
    expect(isConfirmedClaim(claim)).toBe(true)
    expect(claim.source).toBe('screenshot')
    expect(claim.text).toBe('The moon is made of rock, edited')
    // The preview is off, so the review never showed the image, and it is still saved again.
    expect(context.image).toBe(capture)
  })

  it('confirming a text re-check hands off no image', async () => {
    const harness = makeHarness()
    harness.flow.handleRecheck({ text: 'A typed claim', source: 'text', image: null })
    const session = harness.windows[0]!.session
    await session.getDraft()

    expect(session.confirm('A typed claim')).toEqual({ ok: true })
    await flush()

    expect(harness.searchAndModel.mock.calls[0]![0].source).toBe('text')
    expect(harness.searchAndModel.mock.calls[0]![1]).toEqual({ image: null })
  })

  it('handleRecheck refuses empty and over-long text without opening a window or touching the open review', async () => {
    const harness = makeHarness()

    expect(harness.flow.handleRecheck({ text: ' \n\t ', source: 'text', image: null })).toEqual({
      ok: false,
      reason: 'empty'
    })
    expect(
      harness.flow.handleRecheck({ text: 'x'.repeat(CLAIM_MAX_LENGTH + 1), source: 'screenshot', image: capture })
    ).toEqual({ ok: false, reason: 'too-long' })
    expect(harness.openReviewWindow).not.toHaveBeenCalled()
    expect(harness.showCapturePreview).not.toHaveBeenCalled()
    expect(harness.flow.hasDraft()).toBe(false)

    const openSession = await openShownReview(harness)
    const windowsBefore = harness.windows.length
    expect(harness.flow.handleRecheck({ text: '', source: 'text', image: null })).toEqual({
      ok: false,
      reason: 'empty'
    })

    expect(harness.windows).toHaveLength(windowsBefore)
    expect(harness.windows[windowsBefore - 1]!.close).not.toHaveBeenCalled()
    expect(harness.flow.hasDraft()).toBe(true)
    expect(await openSession.getDraft()).toMatchObject({ ok: true })
  })

  it('handleRecheck replaces an open review, and a capture replaces an open re-check', async () => {
    const harness = makeHarness()
    const captureSession = await openShownReview(harness)

    expect(harness.flow.handleRecheck({ text: 'A saved claim', source: 'text', image: null })).toEqual({ ok: true })

    expect(harness.windows).toHaveLength(2)
    expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
    expect(harness.windows[1]!.close).not.toHaveBeenCalled()
    expect(await captureSession.getDraft()).toEqual({ ok: false, reason: 'no-draft' })
    expect(captureSession.confirm('The moon is made of rock')).toEqual({ ok: false, reason: 'no-draft' })
    const recheckSession = harness.windows[1]!.session
    expect(await recheckSession.getDraft()).toMatchObject({ ok: true, draft: { text: 'A saved claim' } })

    harness.flow.handleCapture(otherCapture)

    expect(harness.windows).toHaveLength(3)
    expect(harness.windows[1]!.close).toHaveBeenCalledTimes(1)
    expect(harness.windows[2]!.close).not.toHaveBeenCalled()
    expect(await recheckSession.getDraft()).toEqual({ ok: false, reason: 'no-draft' })
    expect(recheckSession.confirm('A saved claim')).toEqual({ ok: false, reason: 'no-draft' })
    expect(harness.flow.hasDraft()).toBe(true)
    expect(harness.searchAndModel).not.toHaveBeenCalled()
  })

  it('a throwing showCapturePreview counts as on for a re-check', async () => {
    const harness = makeHarness(() => {
      throw new Error('settings unreadable')
    })

    expect(() =>
      harness.flow.handleRecheck({ text: 'The moon is made of rock', source: 'screenshot', image: capture })
    ).not.toThrow()

    expect(await harness.windows[0]!.session.getDraft()).toMatchObject({
      ok: true,
      draft: { source: 'screenshot', image: capture }
    })
  })

  it('a window that fails to open from handleRecheck ends the draft and rethrows', () => {
    const harness = makeHarness()
    const failure = new Error('no window')
    harness.openReviewWindow.mockImplementationOnce(() => {
      throw failure
    })

    expect(() => harness.flow.handleRecheck({ text: 'A saved claim', source: 'text', image: null })).toThrow(failure)

    expect(harness.flow.hasDraft()).toBe(false)
  })

  it('a screenshot re-check cannot be built without its image, and a text one cannot carry one', () => {
    // Compile-time pins, checked by `npm run typecheck`.
    const screenshot: RecheckClaimInput = { text: 'A saved claim', source: 'screenshot', image: capture }
    const typed: RecheckClaimInput = { text: 'A saved claim', source: 'url', image: null }
    // @ts-expect-error a screenshot re-check always carries its image
    const noImage: RecheckClaimInput = { text: 'A saved claim', source: 'screenshot', image: null }
    // @ts-expect-error a text re-check never carries an image
    const textWithImage: RecheckClaimInput = { text: 'A saved claim', source: 'text', image: capture }
    // @ts-expect-error a re-check source is a claim source
    const unknownSource: RecheckClaimInput = { text: 'A saved claim', source: 'fax', image: null }
    expect([screenshot, typed, noImage, textWithImage, unknownSource]).toHaveLength(5)
  })
})

describe('claim flow: Review capture before sending', () => {
  it('a capture with the preview on sends the image', async () => {
    const harness = makeHarness(() => true)
    harness.flow.handleCapture(capture)
    harness.readings[0]!.resolve(found)

    expect(await harness.windows[0]!.session.getDraft()).toEqual({
      ok: true,
      draft: { ...found, source: 'screenshot', image: capture }
    })
  })

  it('with the preview off, getDraft gives image null and the OCR outcome', async () => {
    const harness = makeHarness(() => false)
    harness.flow.handleCapture(capture)
    harness.readings[0]!.resolve(found)

    expect(await harness.windows[0]!.session.getDraft()).toEqual({
      ok: true,
      draft: { ...found, source: 'screenshot', ocr: 'found', image: null }
    })
    // The capture is still read, and the review still confirms as a screenshot claim.
    expect(harness.readClaimText).toHaveBeenCalledWith(capture)
    expect(harness.windows[0]!.session.confirm('The moon is made of rock')).toEqual({ ok: true })
    await flush()
    expect(harness.searchAndModel.mock.calls[0]![0].source).toBe('screenshot')
  })

  it('showCapturePreview is read once per capture, at capture', async () => {
    let on = true
    const harness = makeHarness(() => on)

    harness.flow.handleCapture(capture)
    expect(harness.showCapturePreview).toHaveBeenCalledTimes(1)
    on = false
    harness.readings[0]!.resolve(found)
    const session = harness.windows[0]!.session
    await session.getDraft()
    await session.getDraft()

    // Turning the setting off after the capture does not change that review.
    expect(harness.showCapturePreview).toHaveBeenCalledTimes(1)
    expect(await session.getDraft()).toMatchObject({ ok: true, draft: { image: capture } })

    harness.flow.handleCapture(otherCapture)
    expect(harness.showCapturePreview).toHaveBeenCalledTimes(2)
    harness.readings[1]!.resolve(found)
    expect(await harness.windows[1]!.session.getDraft()).toMatchObject({
      ok: true,
      draft: { image: null }
    })
  })

  it('a throwing showCapturePreview counts as on', async () => {
    const harness = makeHarness(() => {
      throw new Error('settings unreadable')
    })

    expect(() => harness.flow.handleCapture(capture)).not.toThrow()
    harness.readings[0]!.resolve(found)

    expect(await harness.windows[0]!.session.getDraft()).toMatchObject({
      ok: true,
      draft: { image: capture }
    })
  })

  it('a capture whose reading failed still answers the failed outcome with the preview off', async () => {
    const harness = makeHarness(() => false)
    harness.flow.handleCapture(capture)

    harness.readings[0]!.reject(new Error('engine crashed'))

    expect(await harness.windows[0]!.session.getDraft()).toEqual({
      ok: true,
      draft: { text: '', source: 'screenshot', ocr: 'failed', truncated: false, image: null }
    })
  })
})
