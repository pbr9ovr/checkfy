import * as dns from 'node:dns/promises'
import * as http from 'node:http'
import * as https from 'node:https'
import { isPublicAddress, normalizeAddress, parseIpAddress } from './address-policy'
import { requestErrorReason, UrlFetchError } from './fetch-error'
import { classifyContentType } from './page-text'
import type { HopResponse, PageHop, PageTransport } from './page-transport'
import { createPinnedLookup, remoteAddressAllowed, type Resolver } from './pinned-lookup'

// The only file in src/main, outside the provider drivers, that opens a connection.
// One GET to an address that already passed the URL rules. Node's own HTTP client
// is used, not Electron's: it has no cookie jar, follows no redirect, uses no proxy
// and lets the connection's own lookup decide which address the socket may reach.

/** Every header a page request carries: no cookie, no authorization, no referer, no language. */
export const PAGE_REQUEST_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'user-agent': 'Mozilla/5.0 (compatible; CHECKFY)',
  accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
  'accept-encoding': 'identity'
})

/** Tests hand in a resolver and a policy for the test server's address. Production passes nothing. */
export interface NodePageTransportOptions {
  resolve?: Resolver
  isAllowedAddress?(ip: string): boolean
}

const resolveWithSystemDns: Resolver = (hostname) => dns.lookup(hostname, { all: true })

/** The host as the socket code wants it: no IPv6 brackets and no trailing dot. */
function requestHostname(url: URL): string {
  let hostname = url.hostname
  if (hostname.startsWith('[') && hostname.endsWith(']')) hostname = hostname.slice(1, -1)
  if (hostname.endsWith('.')) hostname = hostname.slice(0, -1)
  return hostname
}

/** The first value of a header, so a repeated header contributes only one. */
function firstHeader(response: http.IncomingMessage, name: string): string | null {
  return response.headersDistinct[name]?.[0] ?? null
}

interface Exchange {
  options: http.RequestOptions
  secure: boolean
  signal: AbortSignal
  maxBytes: number
  /** The addresses the connected socket may have. */
  expected(): ReadonlySet<string>
  isAllowedAddress(ip: string): boolean
}

/** Sends one request and settles with the response head and, for a page, its body. */
function exchange({ options, secure, signal, maxBytes, expected, isAllowedAddress }: Exchange): Promise<HopResponse> {
  return new Promise<HopResponse>((resolveHop, rejectHop) => {
    let finished = false
    let request: http.ClientRequest

    const fail = (error: unknown): void => {
      if (finished) return
      finished = true
      request.destroy()
      // An aborted signal says why (a timeout or a cancel); any other error becomes its user-facing reason.
      rejectHop(signal.aborted ? signal.reason : new UrlFetchError(requestErrorReason(error)))
    }
    const succeed = (response: HopResponse): void => {
      if (finished) return
      finished = true
      resolveHop(response)
    }

    try {
      request = secure ? https.request(options) : http.request(options)
    } catch (error) {
      rejectHop(new UrlFetchError(requestErrorReason(error)))
      return
    }
    request.on('error', fail)
    request.on('response', (response) => {
      response.on('error', fail)
      response.on('close', () => {
        if (!response.complete) fail(new Error('response closed early'))
      })

      if (!remoteAddressAllowed(response.socket.remoteAddress, expected(), isAllowedAddress)) {
        fail(new UrlFetchError('blocked-address'))
        return
      }

      const status = response.statusCode ?? 0
      const head = {
        status,
        contentType: firstHeader(response, 'content-type'),
        location: firstHeader(response, 'location'),
        contentEncoding: firstHeader(response, 'content-encoding')
      }
      const kind = classifyContentType(head.contentType)
      if (status < 200 || status >= 300 || kind === 'other') {
        succeed({ ...head, body: new Uint8Array(0) })
        response.destroy()
        return
      }

      const declared = Number(firstHeader(response, 'content-length'))
      if (Number.isFinite(declared) && declared > maxBytes) {
        fail(new UrlFetchError('too-large'))
        return
      }

      const chunks: Buffer[] = []
      let received = 0
      response.on('data', (chunk: Buffer) => {
        if (finished) return
        received += chunk.length
        if (received > maxBytes) {
          fail(new UrlFetchError('too-large'))
          return
        }
        chunks.push(chunk)
      })
      response.on('end', () => {
        const body = new Uint8Array(received)
        let offset = 0
        for (const chunk of chunks) {
          body.set(chunk, offset)
          offset += chunk.length
        }
        succeed({ ...head, body })
      })
    })
    request.end()
  })
}

async function requestOnce(
  hop: PageHop,
  resolve: Resolver,
  isAllowedAddress: (ip: string) => boolean
): Promise<HopResponse> {
  const { url, signal, maxBytes } = hop
  signal.throwIfAborted()
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UrlFetchError('not-http')

  // Node never calls the lookup for an address literal, so a literal is checked here.
  const hostname = requestHostname(url)
  // `checkPageUrl` refuses this already; a second dot is no host name, and the name would still go to LLMNR or mDNS.
  if (hostname.endsWith('.')) throw new UrlFetchError('invalid-url')
  const literal = parseIpAddress(hostname) !== null
  if (literal && !isAllowedAddress(hostname)) throw new UrlFetchError('blocked-address')

  const secure = url.protocol === 'https:'
  const pinned = createPinnedLookup({ resolve, isAllowedAddress })
  // A dedicated agent is never sent through a proxy, so the lookup above always decides the address.
  const agentOptions = { keepAlive: false, maxSockets: 1 }
  const agent = secure ? new https.Agent(agentOptions) : new http.Agent(agentOptions)
  // No auth, no SNI override and no certificate option: the certificate is checked against the host name.
  const options: http.RequestOptions = {
    protocol: url.protocol,
    hostname,
    port: url.port === '' ? (secure ? 443 : 80) : Number(url.port),
    path: url.pathname + url.search,
    method: 'GET',
    headers: { ...PAGE_REQUEST_HEADERS },
    agent,
    lookup: pinned.lookup,
    signal
  }
  const checkedLiteral: ReadonlySet<string> = new Set([normalizeAddress(hostname)])
  try {
    return await exchange({
      options,
      secure,
      signal,
      maxBytes,
      expected: () => (literal ? checkedLiteral : pinned.validated()),
      isAllowedAddress
    })
  } finally {
    agent.destroy()
  }
}

/**
 * The transport the page fetch uses. Each hop makes one request with a fresh
 * lookup and a fresh agent, so nothing is cached or reused between hops.
 */
export function createNodePageTransport(options: NodePageTransportOptions = {}): PageTransport {
  const resolve = options.resolve ?? resolveWithSystemDns
  const isAllowedAddress = options.isAllowedAddress ?? isPublicAddress
  return (hop) => requestOnce(hop, resolve, isAllowedAddress)
}
