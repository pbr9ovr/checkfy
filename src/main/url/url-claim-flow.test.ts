import { describe, expect, it, vi } from 'vitest'
import type { CroppedCapture } from '../../shared/capture'
import {
  createClaimFlow,
  type ClaimFlowDeps,
  type ClaimReviewHandle,
  type ClaimReviewSession
} from '../claim/claim-flow'
import { isConfirmedClaim } from '../claim/confirmed-claim'
import { createReviewSources } from '../review-sources'
import type { FetchedPage } from './page-fetch'
import { createUrlClaimService } from './url-claim-service'

// The real claim flow behind the real URL claim service: only the window, the page fetch and the hand-off
// are fakes. The hand-off stands in for the search and the model, the first thing that sends anything out.

const HEADLINE = 'City council approves new bike lanes downtown'
const PAGE: FetchedPage = {
  finalUrl: 'https://news.example/article',
  html: `<html><head><meta property="og:title" content="${HEADLINE}"></head><body><p>Body text.</p></body></html>`
}

const CAPTURE: CroppedCapture = { png: Uint8Array.of(1, 2, 3), width: 100, height: 50 }

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

interface FakeWindow extends ClaimReviewHandle {
  session: ClaimReviewSession
  close: ReturnType<typeof vi.fn<() => void>>
}

function makeHarness() {
  const windows: FakeWindow[] = []
  const openReviewWindow = vi.fn<ClaimFlowDeps['openReviewWindow']>((session) => {
    const fake: FakeWindow = { session, close: vi.fn<() => void>(), onClosed: () => undefined }
    windows.push(fake)
    return fake
  })
  const readClaimText = vi.fn<ClaimFlowDeps['readClaimText']>(() => Promise.reject(new Error('no capture here')))
  const showCapturePreview = vi.fn<ClaimFlowDeps['showCapturePreview']>(() => true)
  const onClaimConfirmed = vi.fn<ClaimFlowDeps['onClaimConfirmed']>()

  const claims = createClaimFlow({ readClaimText, openReviewWindow, onClaimConfirmed, showCapturePreview })
  const fetchPage = vi.fn((_url: string, _signal: AbortSignal) => Promise.resolve(PAGE))
  const urlClaims = createUrlClaimService({
    fetchPage,
    openReview: (text) => claims.handleText({ text, source: 'url' })
  })
  // The review openers the app wires in: every way to open a review besides this service goes through them.
  const sources = createReviewSources({ claims, urlClaims })

  /** Holds the next page back until the test lets it arrive. */
  function holdNextPage(): { arrive(): void } {
    let arrive: () => void = () => undefined
    fetchPage.mockImplementationOnce(
      () =>
        new Promise<FetchedPage>((resolve) => {
          arrive = () => resolve(PAGE)
        })
    )
    return { arrive: () => arrive() }
  }
  return { urlClaims, claims, sources, windows, openReviewWindow, readClaimText, onClaimConfirmed, fetchPage, holdNextPage }
}

describe('the URL claim through the real claim flow', () => {
  it('a URL claim opens one review whose draft is the headline with source url, no image and no OCR, and nothing is handed off', async () => {
    const harness = makeHarness()

    const result = await harness.urlClaims.fetchClaim('https://news.example/article')

    expect(result).toEqual({ ok: true, headline: HEADLINE, cut: false })
    expect(harness.openReviewWindow).toHaveBeenCalledTimes(1)
    expect(harness.claims.hasDraft()).toBe(true)
    await expect(harness.windows[0]!.session.getDraft()).resolves.toEqual({
      ok: true,
      draft: { text: HEADLINE, source: 'url', ocr: null, truncated: false, image: null }
    })
    // Nothing reads a capture, and nothing is handed on before the user confirms.
    expect(harness.readClaimText).not.toHaveBeenCalled()
    await flush()
    expect(harness.onClaimConfirmed).not.toHaveBeenCalled()
  })

  it('only Confirm in that review hands off one claim with source url', async () => {
    const harness = makeHarness()
    await harness.urlClaims.fetchClaim('https://news.example/article')
    const session = harness.windows[0]!.session
    await session.getDraft()
    await flush()
    expect(harness.onClaimConfirmed).not.toHaveBeenCalled()

    expect(session.confirm(`  ${HEADLINE} (edited)  `)).toEqual({ ok: true })
    await flush()

    expect(harness.onClaimConfirmed).toHaveBeenCalledTimes(1)
    // The claim is the first argument, so this still holds when a later plan adds a second one.
    const claim = harness.onClaimConfirmed.mock.calls[0]![0]
    expect(isConfirmedClaim(claim)).toBe(true)
    expect(claim.source).toBe('url')
    expect(claim.text).toBe(`${HEADLINE} (edited)`)
  })

  it('a second URL claim replaces the open review, and the first review can no longer confirm', async () => {
    const harness = makeHarness()
    await harness.urlClaims.fetchClaim('https://news.example/article')
    await harness.urlClaims.fetchClaim('https://news.example/article')

    expect(harness.windows).toHaveLength(2)
    expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
    expect(harness.windows[0]!.session.confirm(HEADLINE)).toEqual({ ok: false, reason: 'no-draft' })
    await flush()
    expect(harness.onClaimConfirmed).not.toHaveBeenCalled()
  })

  it('a review window that fails to open is review-failed and leaves no draft', async () => {
    const harness = makeHarness()
    harness.openReviewWindow.mockImplementationOnce(() => {
      throw new Error('window failed')
    })

    await expect(harness.urlClaims.fetchClaim('https://news.example/article')).resolves.toEqual({
      ok: false,
      reason: 'review-failed'
    })

    expect(harness.claims.hasDraft()).toBe(false)
    expect(harness.onClaimConfirmed).not.toHaveBeenCalled()
  })

  describe('a page that arrives after the user opened another review', () => {
    it('a screenshot review opened while the page loads stays open, keeps its draft and still confirms', async () => {
      const harness = makeHarness()
      harness.readClaimText.mockResolvedValueOnce({ text: 'screenshot claim', ocr: 'found', truncated: false })
      const page = harness.holdNextPage()

      const pending = harness.urlClaims.fetchClaim('https://news.example/article')
      harness.sources.handleCapture(CAPTURE)
      const screenshot = harness.windows[0]!
      page.arrive()

      await expect(pending).resolves.toEqual({ ok: false, reason: 'cancelled' })
      expect(harness.windows).toHaveLength(1)
      expect(screenshot.close).not.toHaveBeenCalled()
      await expect(screenshot.session.getDraft()).resolves.toMatchObject({
        ok: true,
        draft: { text: 'screenshot claim', source: 'screenshot' }
      })
      expect(screenshot.session.confirm('screenshot claim, edited')).toEqual({ ok: true })
      await flush()
      expect(harness.onClaimConfirmed).toHaveBeenCalledTimes(1)
      expect(harness.onClaimConfirmed.mock.calls[0]![0].source).toBe('screenshot')
    })

    it('a Check Text review opened while the page loads stays open and still confirms', async () => {
      const harness = makeHarness()
      const page = harness.holdNextPage()

      const pending = harness.urlClaims.fetchClaim('https://news.example/article')
      expect(harness.sources.reviewText('A claim the user typed')).toEqual({ ok: true })
      const typed = harness.windows[0]!
      await typed.session.getDraft()
      page.arrive()

      await expect(pending).resolves.toEqual({ ok: false, reason: 'cancelled' })
      expect(harness.windows).toHaveLength(1)
      expect(typed.close).not.toHaveBeenCalled()
      expect(typed.session.confirm('A claim the user typed')).toEqual({ ok: true })
      await flush()
      expect(harness.onClaimConfirmed).toHaveBeenCalledTimes(1)
      expect(harness.onClaimConfirmed.mock.calls[0]![0].source).toBe('text')
    })

    it('text the review refuses opens nothing and leaves the page request alone', async () => {
      const harness = makeHarness()
      const page = harness.holdNextPage()

      const pending = harness.urlClaims.fetchClaim('https://news.example/article')
      expect(harness.sources.reviewText('   ')).toEqual({ ok: false, reason: 'empty' })
      expect(harness.windows).toHaveLength(0)
      page.arrive()

      await expect(pending).resolves.toEqual({ ok: true, headline: HEADLINE, cut: false })
      expect(harness.windows).toHaveLength(1)
    })

    it('a review opened before the request started is still replaced by the page, as before', async () => {
      const harness = makeHarness()
      expect(harness.sources.reviewText('An older claim')).toEqual({ ok: true })

      await expect(harness.urlClaims.fetchClaim('https://news.example/article')).resolves.toEqual({
        ok: true,
        headline: HEADLINE,
        cut: false
      })
      expect(harness.windows).toHaveLength(2)
      expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
    })

    it('a capture or a text review with no page request pending opens as usual', () => {
      const harness = makeHarness()
      harness.sources.handleCapture(CAPTURE)
      expect(harness.sources.reviewText('A claim')).toEqual({ ok: true })
      expect(harness.windows).toHaveLength(2)
      expect(harness.windows[0]!.close).toHaveBeenCalledTimes(1)
    })
  })
})
