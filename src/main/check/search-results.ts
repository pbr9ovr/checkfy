// The trust boundary for search output: whatever a search provider returns is reduced
// here to plain, bounded, http(s)-only results. Pure functions, no provider calls.

import type { SearchResult } from '../../shared/check'

export const SEARCH_MAX_RESULTS = 8
export const SEARCH_QUERY_MAX_CHARS = 300
export const TITLE_MAX_CHARS = 200
export const SNIPPET_MAX_CHARS = 500

const ELLIPSIS = '…'
const MAX_CODE_POINT = 0x10ffff

/**
 * C0 and C1 control characters, leaving tab, line feed, vertical tab, form feed and CR, and every invisible format
 * character (category Cf: zero-width, joiner, bidi override, byte order mark). Left in, those hide a marker or a link
 * from a filter, or reorder what the shell shows.
 */
export const HIDDEN_CHARS = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f\p{Cf}]/gu

const ENTITY = /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
}

/** The text of one entity, or `''` when a numeric entity is not a valid code point. */
function decodeEntity(entity: string, body: string): string {
  const lower = body.toLowerCase()
  if (!lower.startsWith('#')) return NAMED_ENTITIES[lower] ?? entity
  const codePoint = lower.startsWith('#x')
    ? Number.parseInt(lower.slice(2), 16)
    : Number.parseInt(lower.slice(1), 10)
  const isSurrogate = codePoint >= 0xd800 && codePoint <= 0xdfff
  if (!Number.isFinite(codePoint) || codePoint > MAX_CODE_POINT || isSurrogate) return ''
  return String.fromCodePoint(codePoint)
}

/**
 * The claim itself is the query: whitespace collapsed, and cut at the last space at or
 * before character 300 (or hard-cut at 300 when there is none).
 */
export function buildSearchQuery(claimText: string): string {
  const text = claimText.replace(/\s+/g, ' ').trim()
  if (text.length <= SEARCH_QUERY_MAX_CHARS) return text
  const head = text.slice(0, SEARCH_QUERY_MAX_CHARS + 1)
  const lastSpace = head.lastIndexOf(' ')
  return lastSpace > 0 ? head.slice(0, lastSpace) : text.slice(0, SEARCH_QUERY_MAX_CHARS)
}

/**
 * Text from a search API as plain text: tags removed, entities decoded in a single pass
 * (so an escaped entity is not decoded twice), control and invisible format characters removed, whitespace
 * collapsed.
 */
export function toPlainText(text: string): string {
  return text
    .replace(/<[^>]*>/g, '')
    .replace(ENTITY, decodeEntity)
    .replace(HIDDEN_CHARS, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The lowercased hostname without a leading `www.`. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return url.toLowerCase()
  }
}

function lastWhitespaceIndex(text: string): number {
  for (let index = text.length - 1; index >= 0; index -= 1) {
    if (/\s/.test(text.charAt(index))) return index
  }
  return -1
}

/**
 * `text` when it fits; otherwise a cut on a word boundary with a final ellipsis, the
 * ellipsis included in `maxChars`. Hard-cuts when there is no usable space.
 */
export function cutAtWord(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  if (maxChars <= 0) return ''
  const budget = maxChars - 1
  const head = text.slice(0, budget + 1)
  const space = lastWhitespaceIndex(head)
  let kept = space > 0 ? head.slice(0, space) : text.slice(0, budget)
  const last = kept.charCodeAt(kept.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) kept = kept.slice(0, -1)
  return kept.trimEnd() + ELLIPSIS
}

function readString(hit: Record<string, unknown>, key: string): string {
  const value = hit[key]
  return typeof value === 'string' ? value : ''
}

/** A parsed http or https URL without credentials, or `null`. */
function parseWebUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (parsed.username !== '' || parsed.password !== '') return null
    return parsed
  } catch {
    return null
  }
}

function dedupeKey(url: URL): string {
  return `${url.host.toLowerCase()}${url.pathname.replace(/\/$/, '')}${url.search}`
}

/**
 * Reduces raw search hits to results the rest of the check can trust: http(s) URLs only,
 * plain bounded text, no hit without a snippet (unless `requireSnippet` is false, for a
 * provider that returns titles and links only: the hit then keeps `snippet: ''`), no repeated
 * page, at most `max`, with ids `r1`, `r2`, ... in order. Each output holds exactly `id`,
 * `url`, `title` and `snippet`.
 */
export function normalizeSearchResults(
  hits: readonly unknown[],
  max = SEARCH_MAX_RESULTS,
  options: { requireSnippet?: boolean } = {}
): SearchResult[] {
  const requireSnippet = options.requireSnippet !== false
  const results: SearchResult[] = []
  if (!Array.isArray(hits)) return results
  const seen = new Set<string>()

  for (const hit of hits) {
    if (results.length >= max) break
    if (typeof hit !== 'object' || hit === null) continue
    const fields = hit as Record<string, unknown>

    const url = readString(fields, 'url').trim()
    const parsed = parseWebUrl(url)
    if (parsed === null) continue

    const snippet = cutAtWord(toPlainText(readString(fields, 'snippet')), SNIPPET_MAX_CHARS)
    if (requireSnippet && snippet === '') continue

    const title = cutAtWord(toPlainText(readString(fields, 'title')), TITLE_MAX_CHARS)

    const key = dedupeKey(parsed)
    if (seen.has(key)) continue
    seen.add(key)

    results.push({ id: `r${results.length + 1}`, url, title: title || hostOf(url), snippet })
  }

  return results
}
