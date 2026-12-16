import type { UrlClaimResult } from '../../shared/url-claim'
import { handleWindowInvoke, type ScopedIpcLike } from '../window-ipc'

// What the shell window may ask for the Check URL page. The channel is registered on the shell's own
// `webContents`, never globally: every app window passes the sender check, so a global handler would
// answer the review window and the capture overlay too. There is no way to start a check from here:
// `url:fetch-claim` only opens the shared review, and only Confirm in that review starts a check.
// The handler checks its renderer-supplied argument at runtime.

export interface UrlIpcDeps {
  /** Fetches the page, opens the review with its headline, and answers the headline or one typed failure. */
  fetchClaim(url: string): Promise<UrlClaimResult>
}

export function registerUrlHandlers(contents: { ipc: ScopedIpcLike }, deps: UrlIpcDeps): void {
  handleWindowInvoke(contents, 'url:fetch-claim', (url: unknown) => {
    if (typeof url !== 'string') throw new Error('url:fetch-claim: invalid url')
    return deps.fetchClaim(url)
  })
}
