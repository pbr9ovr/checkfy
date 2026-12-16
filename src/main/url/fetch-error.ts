import type { UrlClaimFailure } from '../../shared/url-claim'

/**
 * A page fetch that failed for a reason the user can be told. It holds the
 * reason only: error objects can carry a host name, so the address, the page
 * and the headline never travel on it.
 */
export class UrlFetchError extends Error {
  readonly reason: UrlClaimFailure

  constructor(reason: UrlClaimFailure) {
    super(`URL fetch failed: ${reason}`)
    this.name = 'UrlFetchError'
    this.reason = reason
  }
}

const NOT_FOUND_CODES: ReadonlySet<string> = new Set(['ENOTFOUND', 'EAI_NONAME', 'EAI_NODATA', 'ENODATA'])

const INSECURE_CODES: ReadonlySet<string> = new Set([
  'EPROTO',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'
])

function errorCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null
  const { code } = error as { code?: unknown }
  return typeof code === 'string' ? code : null
}

/** Maps whatever a request threw to the reason the user is told. Anything unrecognised is `network`. */
export function requestErrorReason(error: unknown): UrlClaimFailure {
  if (error instanceof UrlFetchError) return error.reason
  const code = errorCode(error)
  if (code === null) return 'network'
  if (NOT_FOUND_CODES.has(code)) return 'not-found'
  if (INSECURE_CODES.has(code) || code.startsWith('ERR_TLS_') || code.startsWith('ERR_SSL_')) {
    return 'insecure'
  }
  return 'network'
}
