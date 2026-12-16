import { AdapterError } from '../../check/adapters'

export type HttpFetch = (input: string, init: RequestInit) => Promise<Response>

/** Node's fetch in Electron's main process: no cookie jar and no disk cache, so no reply persists. */
export const defaultHttpFetch: HttpFetch = (input, init) => globalThis.fetch(input, init)

/** The longest answer text a driver parses. A longer one is refused. */
export const RESPONSE_MAX_BYTES = 2_000_000

// Every message below is fixed text plus an HTTP status at most. It never holds the URL, a header,
// the request body, the response body or the text of a caught error: those can carry keys or claim text.

function failedRequest(signal: AbortSignal): AdapterError {
  return signal.aborted
    ? new AdapterError('aborted', 'Request aborted')
    : new AdapterError('network', 'Network request failed')
}

function badAnswer(): AdapterError {
  return new AdapterError('bad-response', 'Provider answer was not valid JSON')
}

function refusedStatus(status: number): AdapterError {
  if (status === 401 || status === 403) {
    return new AdapterError('unauthorized', `Provider refused the credential (HTTP ${status})`, status)
  }
  if (status === 429) return new AdapterError('rate-limited', `Provider rate limit reached (HTTP ${status})`, status)
  return new AdapterError('http', `Provider request failed (HTTP ${status})`, status)
}

function discardBody(response: Response): void {
  try {
    response.body?.cancel().catch(() => undefined)
  } catch {
    // The body is already unusable; the status is what matters.
  }
}

/**
 * Sends one request and returns the parsed JSON answer. Redirects are refused, so a key in a header or
 * the query never follows a redirect to another host.
 */
export async function requestJson(
  fetch: HttpFetch,
  url: string,
  init: RequestInit & { signal: AbortSignal }
): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(url, { ...init, redirect: 'error' })
  } catch {
    throw failedRequest(init.signal)
  }

  if (!response.ok) {
    discardBody(response)
    throw refusedStatus(response.status)
  }

  let text: string
  try {
    text = await response.text()
  } catch {
    throw failedRequest(init.signal)
  }
  if (text.length > RESPONSE_MAX_BYTES) throw badAnswer()
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw badAnswer()
  }
}
