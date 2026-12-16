import { URL_INPUT_MAX_LENGTH } from '../../shared/url-claim'
import { isPublicAddress, parseIpAddress } from './address-policy'

/** A page address that passed the URL rules, ready to be resolved and fetched. */
export interface PageTarget {
  /** The address to request, with its fragment removed. */
  url: URL
  /** The host name or IP literal, lowercase, with no brackets and no trailing dot. */
  hostname: string
  /** The explicit port, or 80 for http and 443 for https. */
  port: number
  /** The IP family when the host is an address literal, else `null` (a name that still needs DNS). */
  literal: 4 | 6 | null
}

/** A host name ending with one of these never reaches DNS: it is a local or reverse-lookup name. */
export const LOCAL_NAME_SUFFIXES = ['.localhost', '.local', '.internal', '.arpa'] as const

export type PageUrlCheck =
  | { ok: true; target: PageTarget }
  | { ok: false; reason: 'invalid-url' | 'not-http' | 'has-credentials' | 'blocked-address' }

const refuse = (reason: Extract<PageUrlCheck, { ok: false }>['reason']): PageUrlCheck => ({
  ok: false,
  reason
})

function isLocalName(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    !hostname.includes('.') ||
    LOCAL_NAME_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  )
}

/**
 * Decides, with no network, whether an address may be opened. The WHATWG
 * parser has already turned 2130706433, 0x7f.1, 0177.0.0.1, 127.1 and
 * fullwidth digits into 127.0.0.1, and [::ffff:127.0.0.1] into [::ffff:7f00:1],
 * so the literal check below sees the address the socket would use.
 */
export function checkPageUrl(input: string | URL): PageUrlCheck {
  let parsed: URL
  if (typeof input === 'string') {
    const text = input.trim()
    if (text === '' || text.length > URL_INPUT_MAX_LENGTH) return refuse('invalid-url')
    try {
      parsed = new URL(text)
    } catch {
      return refuse('invalid-url')
    }
  } else {
    parsed = new URL(input.href)
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return refuse('not-http')
  if (parsed.username !== '' || parsed.password !== '') return refuse('has-credentials')
  if (parsed.hostname === '' || parsed.port === '0') return refuse('invalid-url')

  let hostname = parsed.hostname
  if (hostname.startsWith('[') && hostname.endsWith(']')) hostname = hostname.slice(1, -1)
  if (hostname.endsWith('.')) hostname = hostname.slice(0, -1)
  // The parser keeps every dot after the first, and `localhost..` or `router..` would get past the local-name
  // refusal below and still go to LLMNR or mDNS. It is no host name either: an empty label.
  if (hostname === '' || hostname.endsWith('.')) return refuse('invalid-url')

  const literal = parseIpAddress(hostname)
  if (literal !== null) {
    if (!isPublicAddress(hostname)) return refuse('blocked-address')
  } else if (isLocalName(hostname)) {
    return refuse('blocked-address')
  }

  parsed.hash = ''
  const defaultPort = parsed.protocol === 'https:' ? 443 : 80
  return {
    ok: true,
    target: {
      url: parsed,
      hostname,
      port: parsed.port === '' ? defaultPort : Number(parsed.port),
      literal: literal === null ? null : literal.family
    }
  }
}
