import type { SearchResult } from '../../shared/check'

/**
 * One provider result, mapped but not yet trusted. It stays untrusted until
 * `normalizeSearchResults` has run: the pipeline assigns the ids, so a buggy or hostile
 * driver cannot choose them.
 */
export interface SearchHit {
  url: string
  title: string
  snippet: string
}

export interface SearchOptions {
  signal: AbortSignal
  maxResults: number
}

export interface SearchAdapter {
  readonly providerId: string
  /** True when the provider returns titles and links only; the pipeline then keeps a hit without a snippet. Absent means false. */
  readonly withoutSnippets?: boolean
  search(query: string, options: SearchOptions): Promise<SearchHit[]>
}

export interface AssessmentRequest {
  claim: string
  results: readonly SearchResult[]
}

export interface ModelAdapter {
  readonly providerId: string
  /** Resolves to the model's raw text output, which the evidence rules parse. */
  assess(request: AssessmentRequest, options: { signal: AbortSignal }): Promise<string>
}

export type AdapterErrorKind =
  | 'unauthorized'
  | 'rate-limited'
  | 'http'
  | 'network'
  | 'bad-response'
  | 'refused'
  | 'aborted'
  /** A local program the driver needs (the Claude CLI) is missing, cannot be started, or is not signed in. */
  | 'unavailable'
  /** A search driver's tool or account cannot search: the local program runs, but web search is off. */
  | 'search-unavailable'
  /** The driver's own timer ran out and it stopped what it had started. The pipeline ends the check as `timeout` for this kind from either stage. */
  | 'timeout'

// Rule for every driver: the message is fixed text plus an HTTP status at most. It never
// holds a URL, a header, a request body or a response body, because those can carry keys
// or claim text.
export class AdapterError extends Error {
  readonly kind: AdapterErrorKind
  readonly status: number | null

  constructor(kind: AdapterErrorKind, message: string, status?: number) {
    super(message)
    this.name = 'AdapterError'
    this.kind = kind
    this.status = status ?? null
  }
}
