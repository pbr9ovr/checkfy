import type { ReviewTextResult } from '../shared/claim'
import type { UrlClaimResult } from '../shared/url-claim'
import type { RegionCapturedHandler } from './capture/capture-controller'
import type { ClaimFlow, RecheckClaimInput } from './claim/claim-flow'
import type { UrlClaimService } from './url/url-claim-service'

// The shared review holds one draft, and opening a review replaces the open one. Two things follow, and this
// file answers both.
//
// A page request takes up to 15 s, and the service opens its review only when the page arrives, so a review
// the user opened in the meantime (a capture, text from Check Text, or a saved check from History) would be
// replaced by an answer to a request they have since moved on from, and their edits would be lost. Every way
// to open a review other than the page request goes through here, and a review that opens ends the pending
// page request: it answers `cancelled` and opens nothing.
//
// A saved check is read from disk before its review opens, and that read waits behind any save in progress.
// A review the user opened in the meantime would be replaced the same way. So a re-check takes a token
// before it reads, and refuses to open when anything else opened a review, or started a page request, since.
// The page request opens its review and starts through here too, so the token counts them, but a page
// request never cancels itself.

export interface ReviewSourcesDeps {
  claims: Pick<ClaimFlow, 'handleCapture' | 'handleText' | 'handleRecheck'>
  urlClaims: Pick<UrlClaimService, 'cancel' | 'fetchClaim'>
}

/** What a re-check answers: the review's own answer, or that something else opened while it waited. */
export type RecheckOpenResult = ReviewTextResult | { readonly ok: false; readonly reason: 'superseded' }

export interface ReviewSources {
  /** Opens the review for a captured region, then ends a pending page request. */
  handleCapture: RegionCapturedHandler
  /** Opens the review for Check Text. A refused text opens nothing and leaves a pending page request alone. */
  reviewText(text: string): ReviewTextResult
  /**
   * Takes the re-check's token. Call it before waiting for the saved check; the function it returns opens
   * the review for the saved check, and ends a pending page request. A refused claim opens nothing and
   * leaves a pending page request alone. It answers `superseded` and opens nothing when another review
   * opened, or a page request started, after the token was taken.
   */
  beginRecheck(): (input: RecheckClaimInput) => RecheckOpenResult
  /** Opens the review for a page request's headline. It ends nothing: the request is the one opening it. */
  openPageReview(text: string): ReviewTextResult
  /** Starts a page request, which replaces the one before it. */
  fetchPageClaim(url: string): Promise<UrlClaimResult>
}

const SUPERSEDED = { ok: false, reason: 'superseded' } as const

export function createReviewSources({ claims, urlClaims }: ReviewSourcesDeps): ReviewSources {
  // Counts the reviews that opened and the page requests that started.
  let generation = 0
  return {
    handleCapture(capture) {
      generation += 1
      const opened = claims.handleCapture(capture)
      urlClaims.cancel()
      return opened
    },
    reviewText(text) {
      const result = claims.handleText({ text, source: 'text' })
      if (result.ok) {
        generation += 1
        urlClaims.cancel()
      }
      return result
    },
    beginRecheck() {
      const started = generation
      return (input) => {
        if (generation !== started) return SUPERSEDED
        const result = claims.handleRecheck(input)
        if (result.ok) {
          generation += 1
          urlClaims.cancel()
        }
        return result
      }
    },
    openPageReview(text) {
      const result = claims.handleText({ text, source: 'url' })
      if (result.ok) generation += 1
      return result
    },
    fetchPageClaim(url) {
      generation += 1
      return urlClaims.fetchClaim(url)
    }
  }
}
