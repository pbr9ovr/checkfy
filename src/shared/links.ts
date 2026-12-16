// The rule for a link that may leave the app. Pure: `URL` is a global in main and the renderer.

export const LINK_MAX_CHARS = 2048

// Control characters (U+0000-U+001F, U+007F-U+009F) and whitespace.
const FORBIDDEN_CHARS = /[\u0000-\u001f\u007f-\u009f\s]/

/**
 * True only for an absolute http or https URL with a host, no credentials, no whitespace or
 * control characters, and at most `LINK_MAX_CHARS` characters.
 */
export function isOpenableUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (value.length < 1 || value.length > LINK_MAX_CHARS) return false
  if (FORBIDDEN_CHARS.test(value)) return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    url.username === '' &&
    url.password === '' &&
    url.hostname !== ''
  )
}
