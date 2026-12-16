import type { ReviewTextResult } from '../../shared/claim'
import type { UrlClaimFailure, UrlClaimResult } from '../../shared/url-claim'
import { extractClaim, type ExtractedClaim } from './claim-extraction'
import { UrlFetchError } from './fetch-error'
import type { FetchedPage } from './page-fetch'

// One "Get headline" request from start to finish: fetch the page, pick its headline, open the shared
// review with it, and answer the headline or one typed failure. The page text is read inside one call and
// kept nowhere, and only the headline leaves. Nothing here starts a check: the review's Confirm does.
// The service never logs, because an error object can hold the host name.

export interface UrlClaimServiceDeps {
  /** The page at `url`. Rejects with a `UrlFetchError` for a failure the user is told about. */
  fetchPage(url: string, signal: AbortSignal): Promise<FetchedPage>
  /** Opens the shared review with `text` as its draft. Answers why when it refuses the text. */
  openReview(text: string): ReviewTextResult
}

export interface UrlClaimService {
  /** Latest wins: a call aborts the one before it, which then answers `cancelled`. */
  fetchClaim(url: string): Promise<UrlClaimResult>
  /** Aborts the fetch in flight, if any. */
  cancel(): void
}

function failure(reason: UrlClaimFailure): UrlClaimResult {
  return { ok: false, reason }
}

export function createUrlClaimService(deps: UrlClaimServiceDeps): UrlClaimService {
  /** The fetch in flight; `null` when none. A call that ends clears its own entry only. */
  let current: AbortController | null = null

  async function fetchClaim(url: string): Promise<UrlClaimResult> {
    current?.abort()
    const controller = new AbortController()
    current = controller
    // The controller is also the call's token: a fetch that ignores its signal and still delivers a page
    // finds `current` changed here, so a stale page never opens a review.
    const superseded = (): boolean => controller.signal.aborted || current !== controller

    try {
      let picked: ExtractedClaim | { ok: false; reason: UrlClaimFailure }
      try {
        // The page goes out of scope with this block: only the extracted claim is kept.
        const page = await deps.fetchPage(url, controller.signal)
        picked = extractClaim(page.html, 'headline')
      } catch (error) {
        picked = { ok: false, reason: error instanceof UrlFetchError ? error.reason : 'failed' }
      }
      if (superseded()) return failure('cancelled')
      if (!picked.ok) return failure(picked.reason)

      let opened: ReviewTextResult
      try {
        opened = deps.openReview(picked.text)
      } catch {
        return failure('review-failed')
      }
      if (!opened.ok) return failure(opened.reason === 'empty' ? 'no-headline' : 'review-failed')
      return { ok: true, headline: picked.text, cut: picked.cut }
    } finally {
      if (current === controller) current = null
    }
  }

  function cancel(): void {
    current?.abort()
    current = null
  }

  return { fetchClaim, cancel }
}
