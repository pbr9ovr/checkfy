import { isOpenableUrl } from '../../shared/links'
import type { OpenLinkResult, ResultState } from '../../shared/result'

// The one rule for a link that leaves the app: it opens only when it is an http or https URL that
// is a citation of the latest result. The call that hands it to the default browser is injected, so
// this module imports no Electron code and a unit test can stand in for it.

/** The URL of every supporting, then every contradicting, citation of a finished check. */
export function citationUrls(state: ResultState): string[] {
  if (state.phase !== 'finished') return []
  const { supporting, contradicting } = state.result
  return [...supporting, ...contradicting].map((citation) => citation.url)
}

export interface OpenLinkDeps {
  /** The URLs the latest result lists: the only ones that may open. */
  allowedUrls(): readonly string[]
  /** Hands the URL to the default browser. */
  openExternal(url: string): Promise<void>
  log(message: string): void
}

const OPEN_FAILED_MESSAGE = 'CHECKFY: a source link could not be opened'

/**
 * Opens a citation of the latest result in the default browser. The request comes from a window,
 * so a URL that is not http(s) or not on the allowed list is refused before anything is called.
 * A failed open is logged without the URL, which can carry a claim's words.
 */
export async function openCitationLink(url: string, deps: OpenLinkDeps): Promise<OpenLinkResult> {
  if (!isOpenableUrl(url)) return { ok: false, reason: 'not-allowed' }
  if (!deps.allowedUrls().includes(url)) return { ok: false, reason: 'not-allowed' }

  try {
    // The parsed href is the normalised, percent-encoded form the Windows shell expects.
    await deps.openExternal(new URL(url).href)
    return { ok: true }
  } catch {
    deps.log(OPEN_FAILED_MESSAGE)
    return { ok: false, reason: 'failed' }
  }
}
