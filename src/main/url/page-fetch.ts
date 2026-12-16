import { UrlFetchError } from './fetch-error'
import {
  classifyContentType,
  decodeContentEncoding,
  decodePageBytes,
  looksLikeHtml
} from './page-text'
import type { PageTransport } from './page-transport'
import { checkPageUrl, type PageTarget } from './url-target'

// The page fetch: one pasted address in, decoded page text out, or exactly one UrlFetchError.
// It never opens a connection itself. Each hop goes through the injected transport, and every
// redirect target is checked again before the transport sees it.

/** The one deadline for the whole fetch, redirects included. */
export const PAGE_FETCH_TIMEOUT_MS = 15_000

/** The most body bytes read from one hop, and the most a decoded body may grow to. */
export const PAGE_MAX_BYTES = 4 * 1024 * 1024

/** The most redirects followed. The next one gives `too-many-redirects`. */
export const PAGE_MAX_REDIRECTS = 5

export const REDIRECT_STATUSES = [301, 302, 303, 307, 308] as const

export interface FetchedPage {
  /** The address of the last hop, with its fragment removed. */
  finalUrl: string
  /** The decoded page text. */
  html: string
}

export interface FetchPageOptions {
  transport: PageTransport
  /** The caller's cancel. Aborting it ends the fetch with `cancelled`. */
  signal?: AbortSignal
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
}

const isRedirect = (status: number): boolean => (REDIRECT_STATUSES as readonly number[]).includes(status)

/** The next hop's target from a redirect's `Location`, checked like the pasted address. */
function redirectTarget(location: string | null, current: URL): PageTarget {
  if (location === null || location.trim() === '') throw new UrlFetchError('http-error')
  let next: URL
  try {
    next = new URL(location, current)
  } catch {
    throw new UrlFetchError('http-error')
  }
  const checked = checkPageUrl(next)
  if (!checked.ok) throw new UrlFetchError(checked.reason)
  return checked.target
}

/**
 * Fetches the page at `input`. It rejects only with a `UrlFetchError`: the reason
 * of a refused address, an HTTP, content or size failure, `timeout` when the
 * overall timer ran out, `cancelled` when `options.signal` was aborted, and
 * `network` for anything else the transport throws.
 */
export async function fetchPage(input: string, options: FetchPageOptions): Promise<FetchedPage> {
  const first = checkPageUrl(input)
  if (!first.ok) throw new UrlFetchError(first.reason)

  const {
    transport,
    signal: callerSignal,
    timeoutMs = PAGE_FETCH_TIMEOUT_MS,
    maxBytes = PAGE_MAX_BYTES,
    maxRedirects = PAGE_MAX_REDIRECTS
  } = options

  // One controller covers every hop. The timer here is the overall deadline: a request's own
  // timeout only measures idle time, and a page dripping one byte a second never trips it.
  const controller = new AbortController()
  const { signal } = controller
  let timedOut = false
  const abortError = (): UrlFetchError => new UrlFetchError(timedOut ? 'timeout' : 'cancelled')
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new UrlFetchError('timeout'))
  }, timeoutMs)
  const onCallerAbort = (): void => controller.abort(new UrlFetchError('cancelled'))
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true })

  // Rejects when the controller aborts, so a transport that ignores its signal cannot outlast the deadline.
  const aborted = new Promise<never>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(abortError()), { once: true })
  })
  aborted.catch(() => undefined)

  try {
    if (callerSignal?.aborted) onCallerAbort()

    let target = first.target
    let followed = 0
    for (;;) {
      if (signal.aborted) throw abortError()
      const response = await Promise.race([transport({ url: target.url, signal, maxBytes }), aborted])

      if (isRedirect(response.status)) {
        if (followed >= maxRedirects) throw new UrlFetchError('too-many-redirects')
        target = redirectTarget(response.location, target.url)
        followed += 1
        continue
      }
      if (response.status < 200 || response.status >= 300) throw new UrlFetchError('http-error')

      const kind = classifyContentType(response.contentType)
      if (kind === 'other') throw new UrlFetchError('not-a-page')
      const body = decodeContentEncoding(response.body, response.contentEncoding, maxBytes)
      if (kind === 'unknown' && !looksLikeHtml(body)) throw new UrlFetchError('not-a-page')
      return { finalUrl: target.url.href, html: decodePageBytes(body, response.contentType) }
    }
  } catch (error) {
    if (error instanceof UrlFetchError) throw error
    throw signal.aborted ? abortError() : new UrlFetchError('network')
  } finally {
    clearTimeout(timer)
    callerSignal?.removeEventListener('abort', onCallerAbort)
  }
}
