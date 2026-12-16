import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CroppedCapture } from '../../shared/capture'
import { CLAIM_MAX_LENGTH } from '../../shared/claim'
import type { ClaimTextReading } from '../ocr/ocr-engine'
import {
  createClaimFlow,
  type ClaimFlowDeps,
  type ClaimReviewHandle,
  type ClaimReviewSession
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

function makeHarness() {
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

  const flow = createClaimFlow({ readClaimText, openReviewWindow, onClaimConfirmed: searchAndModel })
  return { flow, readings, windows, readClaimText, openReviewWindow, searchAndModel }
}

type Harness = ReturnType<typeof makeHarness>

/** A capture whose draft the window has received, ready to confirm. */
async function openShownReview(
  harness: Harness,
  reading: ClaimTextReading = found
): Promise<ClaimReviewSession> {
  harness.flow.handleCapture(capture)
  const index = harness.windows.length - 1
  const session = harness.windows[index]!.session
  harness.readings[index]!.resolve(reading)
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
      draft: { text: 'Cut text', ocr: 'found', truncated: true, image: capture }
    })
  })

  it('a rejecting reading becomes a failed draft the user can type into', async () => {
    const harness = makeHarness()
    harness.flow.handleCapture(capture)

    harness.readings[0]!.reject(new Error('engine crashed'))

    expect(await harness.windows[0]!.session.getDraft()).toEqual({
      ok: true,
      draft: { text: '', ocr: 'failed', truncated: false, image: capture }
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
      draft: { text: '', ocr: 'failed', truncated: false, image: capture }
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
