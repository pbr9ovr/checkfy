import type { ReviewTextResult } from '../shared/claim'
import type { RegionCapturedHandler } from './capture/capture-controller'
import type { ClaimFlow } from './claim/claim-flow'
import type { UrlClaimService } from './url/url-claim-service'

// The shared review holds one draft, and opening a review replaces the open one. A page request takes up to
// 15 s, and the service opens its review only when the page arrives, so a review the user opened in the
// meantime (a capture, or text from Check Text) would be replaced by an answer to a request they have
// since moved on from, and their edits would be lost. Every way to open a review other than the page
// request goes through here, and a review that opens ends the pending page request: it answers `cancelled`
// and opens nothing. The page request opens its own review straight on the claim flow, not through here.

export interface ReviewSourcesDeps {
  claims: Pick<ClaimFlow, 'handleCapture' | 'handleText'>
  urlClaims: Pick<UrlClaimService, 'cancel'>
}

export interface ReviewSources {
  /** Opens the review for a captured region, then ends a pending page request. */
  handleCapture: RegionCapturedHandler
  /** Opens the review for Check Text. A refused text opens nothing and leaves a pending page request alone. */
  reviewText(text: string): ReviewTextResult
}

export function createReviewSources({ claims, urlClaims }: ReviewSourcesDeps): ReviewSources {
  return {
    handleCapture(capture) {
      const opened = claims.handleCapture(capture)
      urlClaims.cancel()
      return opened
    },
    reviewText(text) {
      const result = claims.handleText({ text, source: 'text' })
      if (result.ok) urlClaims.cancel()
      return result
    }
  }
}
