// The shape of one page request, shared by the real transport, the page fetch and
// the smoke transport. Types only: no Node module, no code.

/** One request to one already-checked address. */
export interface PageHop {
  url: URL
  /** Aborting it ends the request; the transport rejects with `signal.reason`. */
  signal: AbortSignal
  /** The most body bytes to read. */
  maxBytes: number
}

/** What came back from one hop. A redirect is returned as it is, never followed. */
export interface HopResponse {
  status: number
  contentType: string | null
  location: string | null
  contentEncoding: string | null
  /** Empty unless the response was a 2xx page that looks like HTML. */
  body: Uint8Array
}

export type PageTransport = (hop: PageHop) => Promise<HopResponse>
