// The result contract of the Check URL page: what the main process answers
// when the user asks for the headline of a pasted address. No Node or DOM
// APIs: `src/shared` is compiled by both the node and the web projects.

/** The longest address the page accepts, in characters, after trimming. */
export const URL_INPUT_MAX_LENGTH = 2048

/** Every way a Check URL request can fail. Each one has its own message in the copy. */
export const URL_CLAIM_FAILURES = [
  'invalid-url',
  'not-http',
  'has-credentials',
  'blocked-address',
  'not-found',
  'network',
  'insecure',
  'timeout',
  'too-large',
  'too-many-redirects',
  'http-error',
  'not-a-page',
  'no-headline',
  'review-failed',
  'cancelled',
  'failed'
] as const

export type UrlClaimFailure = (typeof URL_CLAIM_FAILURES)[number]

/**
 * The answer to one "Get headline" request. On success `headline` is the
 * text the review window opened with and `cut` says it was shortened.
 */
export type UrlClaimResult =
  | { ok: true; headline: string; cut: boolean }
  | { ok: false; reason: UrlClaimFailure }

export function isUrlClaimFailure(value: unknown): value is UrlClaimFailure {
  return typeof value === 'string' && (URL_CLAIM_FAILURES as readonly string[]).includes(value)
}
