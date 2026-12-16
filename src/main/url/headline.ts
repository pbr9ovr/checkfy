// Finds a page's main headline in its HTML text. Pure: no Node module is imported, nothing is parsed into a
// DOM and no page code can run, because the page is only ever read as text. Every scan moves forward only,
// and a tag, comment or element that is never closed owns the rest of the text, so the work is linear in the
// size of the page. A `>` inside a quoted attribute value does not end a tag, as in a browser.

/** Elements removed whole, contents included, before anything is read. */
const HIDDEN_ELEMENTS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'textarea',
  'iframe',
  'noembed',
  'noframes',
  'xmp',
  'svg',
  'math',
  'object'
])

/** The first letters of those names: a `<` followed by any other character starts no hidden element. */
const HIDDEN_INITIALS: ReadonlySet<string> = new Set(Array.from(HIDDEN_ELEMENTS, (name) => name.charAt(0)))

/** Hidden elements that can hold another element of their own name. The others are raw text up to the first end tag. */
const NESTING_ELEMENTS: ReadonlySet<string> = new Set(['svg', 'math', 'template', 'object'])

/** Hidden elements whose start tag may close itself: `<svg/>` is a whole element. */
const SELF_CLOSING_ELEMENTS: ReadonlySet<string> = new Set(['svg', 'math'])

/** The longest hidden element name, plus one: reading a tag name never goes further than this. */
const HIDDEN_NAME_READ = 10

/** Tags that vanish when a fragment becomes text. Every other tag becomes a space. */
const INLINE_TAGS: ReadonlySet<string> = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'cite',
  'code',
  'data',
  'dfn',
  'em',
  'i',
  'kbd',
  'mark',
  'q',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
  'wbr'
])

/** The longest tag name read; a longer run of letters is not an inline tag anyway. */
const TAG_NAME_READ = 16

const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', '\u00a0'],
  ['ndash', '–'],
  ['mdash', '—'],
  ['hellip', '…'],
  ['lsquo', '‘'],
  ['rsquo', '’'],
  ['sbquo', '‚'],
  ['ldquo', '“'],
  ['rdquo', '”'],
  ['bdquo', '„'],
  ['laquo', '«'],
  ['raquo', '»'],
  ['middot', '·'],
  ['bull', '•'],
  ['copy', '©'],
  ['reg', '®'],
  ['trade', '™'],
  ['euro', '€'],
  ['pound', '£']
])

// One pass over the text: `&`, then a decimal number, `x` and a hex number, or a name, then `;`.
const ENTITY = /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z][A-Za-z0-9]*));/g

const REPLACEMENT_CHARACTER = '�'

// C0 controls except tab, line feed, form feed and carriage return (those are white space), the delete
// character and the C1 controls, and the bidirectional marks and embeddings.
const CONTROLS = /[\u0000-\u0008\u000B\u000E-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g

const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

// One attribute: a name, and after `=` a value in double quotes, single quotes or none.
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g

const SITE_NAME_SEPARATORS: readonly string[] = [' | ', ' - ', ' – ', ' — ', ' · ', ' :: ']

const WANTED_META: ReadonlySet<string> = new Set(['og:title', 'twitter:title', 'og:site_name'])

export type HeadlineSource = 'og-title' | 'article-h1' | 'twitter-title' | 'first-h1' | 'title'

export interface Headline {
  text: string
  from: HeadlineSource
}

// ---- reading text ----

/** How many code units `lowerAscii` lower-cases at a time. */
const LOWER_CHUNK = 1 << 14

const lowerChunk = new Uint16Array(LOWER_CHUNK)

// `ignoreBOM` keeps a leading U+FEFF, which would shift every index by one.
const utf16Decoder = new TextDecoder('utf-16le', { ignoreBOM: true })

/**
 * Lower-cases only `A` to `Z`, one code unit for one, so an index in the copy is an index in `text`. A callback
 * per run of capitals took half a second on a 4 MiB page of alternating case, so this copies the code units
 * with the capitals shifted and decodes them back, a chunk at a time with one small buffer. A chunk never ends
 * between the two halves of a surrogate pair.
 */
function lowerAscii(text: string): string {
  const parts: string[] = []
  let from = 0
  while (from < text.length) {
    let to = Math.min(from + LOWER_CHUNK, text.length)
    const last = text.charCodeAt(to - 1)
    if (to < text.length && last >= 0xd800 && last <= 0xdbff) to -= 1
    for (let at = from; at < to; at += 1) {
      const code = text.charCodeAt(at)
      lowerChunk[at - from] = code >= 0x41 && code <= 0x5a ? code + 0x20 : code
    }
    parts.push(utf16Decoder.decode(lowerChunk.subarray(0, to - from)))
    from = to
  }
  return parts.join('')
}

function isAsciiLetter(code: number): boolean {
  return (code >= 0x61 && code <= 0x7a) || (code >= 0x41 && code <= 0x5a)
}

function isAsciiAlphanumeric(code: number): boolean {
  return isAsciiLetter(code) || (code >= 0x30 && code <= 0x39)
}

/** True for what may follow a tag name: the end of the text, `>`, `/` or tag white space. */
function endsTagName(char: string): boolean {
  return char === '' || char === '>' || char === '/' || char === ' ' || char === '\t' || char === '\n' || char === '\f' || char === '\r'
}

function isTagSpace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d
}

/**
 * The index of the `>` that ends the tag whose text starts at `from`, just past its `<`, or -1 when the tag
 * never ends. A value in quotes after `=` may hold a `>`; a quote anywhere else is plain text; a quote that is
 * never closed owns the rest. One pass, and every step moves forward.
 */
function tagEnd(text: string, from: number): number {
  let at = from
  while (at < text.length) {
    const code = text.charCodeAt(at)
    if (code === 0x3e) return at
    at += 1
    if (code !== 0x3d) continue
    while (at < text.length && isTagSpace(text.charCodeAt(at))) at += 1
    const quote = text.charAt(at)
    if (quote !== '"' && quote !== "'") continue
    const close = text.indexOf(quote, at + 1)
    if (close === -1) return -1
    at = close + 1
  }
  return -1
}

function codePointText(code: number): string {
  if (code === 0 || (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff) return REPLACEMENT_CHARACTER
  return String.fromCodePoint(code)
}

/** Removes controls and bidirectional marks, collapses white space to single spaces and trims. */
function cleanText(text: string): string {
  return text.replace(CONTROLS, '').replace(/\s+/g, ' ').trim()
}

/**
 * Decodes numeric references (`&#NNN;`, `&#xHH;`) and a fixed table of named ones, in one pass. A code point
 * of 0, a surrogate or one above U+10FFFF becomes U+FFFD. An unknown name stays as written.
 */
export function decodeEntities(text: string): string {
  return text.replace(ENTITY, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return NAMED_ENTITIES.get(name) ?? whole
    return codePointText(decimal !== undefined ? Number.parseInt(decimal, 10) : Number.parseInt(hex ?? '', 16))
  })
}

/**
 * The name of the tag that opens at `at` (a `<`), lower-cased, `''` for a declaration, comment or
 * instruction (`<!`, `<?`), or `null` when this `<` is only text.
 */
function tagNameAt(fragment: string, at: number): string | null {
  const next = fragment.charAt(at + 1)
  if (next === '!' || next === '?') return ''
  const start = next === '/' ? at + 2 : at + 1
  if (!isAsciiLetter(fragment.charCodeAt(start))) return null
  let end = start + 1
  while (end < start + TAG_NAME_READ && isAsciiAlphanumeric(fragment.charCodeAt(end))) end += 1
  return fragment.slice(start, end).toLowerCase()
}

/** Removes inline tags and turns every other tag into a space. A tag that never closes owns the rest. */
function removeTags(fragment: string): string {
  const parts: string[] = []
  let from = 0
  let at = 0
  for (;;) {
    const lt = fragment.indexOf('<', at)
    if (lt === -1) break
    const name = tagNameAt(fragment, lt)
    if (name === null) {
      at = lt + 1
      continue
    }
    if (lt > from) parts.push(fragment.slice(from, lt))
    // A declaration or instruction ends at its first `>`; a tag, past any quoted value.
    const gt = name === '' ? fragment.indexOf('>', lt + 1) : tagEnd(fragment, lt + 1)
    if (gt === -1) {
      from = fragment.length
      break
    }
    if (!INLINE_TAGS.has(name)) parts.push(' ')
    from = gt + 1
    at = from
  }
  parts.push(fragment.slice(from))
  return parts.join('')
}

/**
 * The text of an HTML fragment: tags removed first (so an escaped `&lt;b&gt;` stays the text `<b>`), then
 * entities decoded, then controls removed and white space collapsed.
 */
export function htmlToText(fragment: string): string {
  return cleanText(decodeEntities(removeTags(fragment)))
}

// ---- removing what is never shown ----

/** The index just past the comment that opens at `at`, or the end of the text when it never closes. */
function commentEnd(lower: string, at: number): number {
  const body = at + 4
  if (lower.startsWith('>', body)) return body + 1
  if (lower.startsWith('->', body)) return body + 2
  // `-->` or `--!>`, found in one pass: two searches would each run to the end of a page with many comments.
  let dashes = lower.indexOf('--', body)
  while (dashes !== -1) {
    if (lower.startsWith('>', dashes + 2)) return dashes + 3
    if (lower.startsWith('!>', dashes + 2)) return dashes + 4
    dashes = lower.indexOf('--', dashes + 1)
  }
  return lower.length
}

/** Whether a `<title` start tag opens at `at`. Its content is raw text up to its end tag. */
function isTitleStart(lower: string, at: number): boolean {
  return lower.startsWith('<title', at) && endsTagName(lower.charAt(at + 6))
}

/** Whether the `<` at `at` opens a start tag or an end tag: it is followed by a letter, or by `/` and a letter. */
function isTagNameStart(lower: string, at: number): boolean {
  const next = lower.charAt(at + 1)
  return isAsciiLetter(lower.charCodeAt(next === '/' ? at + 2 : at + 1))
}

/** The name of the hidden element whose start tag opens at `at`, or `null`. */
function hiddenElementAt(lower: string, at: number): string | null {
  if (!HIDDEN_INITIALS.has(lower.charAt(at + 1))) return null
  let end = at + 1
  while (end < at + HIDDEN_NAME_READ && isAsciiAlphanumeric(lower.charCodeAt(end))) end += 1
  const name = lower.slice(at + 1, end)
  return HIDDEN_ELEMENTS.has(name) && endsTagName(lower.charAt(end)) ? name : null
}

/**
 * The index just past the hidden element `name` whose start tag opens at `at`, or the end of the text when
 * the start tag or the element never closes. A nesting element ends at the end tag that matches its own start.
 */
function hiddenElementEnd(lower: string, at: number, name: string): number {
  const startTagEnd = tagEnd(lower, at + 1 + name.length)
  if (startTagEnd === -1) return lower.length
  // A start tag that closes itself is the whole element.
  if (SELF_CLOSING_ELEMENTS.has(name) && lower.charAt(startTagEnd - 1) === '/') return startTagEnd + 1
  let depth = 1
  let scan = startTagEnd + 1
  for (;;) {
    const lt = lower.indexOf('<', scan)
    if (lt === -1) return lower.length
    const closing = lower.charAt(lt + 1) === '/'
    const nameStart = closing ? lt + 2 : lt + 1
    scan = lt + 1
    if (!lower.startsWith(name, nameStart) || !endsTagName(lower.charAt(nameStart + name.length))) continue
    if (closing) {
      depth -= 1
      if (depth === 0) {
        const gt = tagEnd(lower, nameStart + name.length)
        return gt === -1 ? lower.length : gt + 1
      }
    } else if (NESTING_ELEMENTS.has(name)) {
      const gt = tagEnd(lower, nameStart + name.length)
      if (gt === -1) return lower.length
      if (!(SELF_CLOSING_ELEMENTS.has(name) && lower.charAt(gt - 1) === '/')) depth += 1
      scan = gt + 1
    }
  }
}

/** The page without what is never shown, and the same text lower-cased, so the two share every index. */
interface Stripped {
  text: string
  lower: string
}

function stripHidden(html: string): Stripped {
  const lower = lowerAscii(html)
  const keptText: string[] = []
  const keptLower: string[] = []
  let from = 0
  let at = 0
  for (;;) {
    const lt = lower.indexOf('<', at)
    if (lt === -1) break
    at = lt + 1
    let end: number
    if (lower.startsWith('<!--', lt)) {
      end = commentEnd(lower, lt)
    } else {
      const name = hiddenElementAt(lower, lt)
      if (name !== null) {
        end = hiddenElementEnd(lower, lt, name)
      } else {
        // Anything else that is a tag is only passed over, so a quoted value in it is never read as markup,
        // and a title is raw text up to its end tag. Nothing is removed from either.
        if (!isTagNameStart(lower, lt)) continue
        const gt = tagEnd(lower, lt + 1)
        if (gt === -1) break
        at = gt + 1
        if (isTitleStart(lower, lt)) {
          const close = findEndTag(lower, 'title', at, lower.length)
          if (close === -1) break
          at = close
        }
        continue
      }
    }
    keptText.push(html.slice(from, lt))
    keptLower.push(lower.slice(from, lt))
    from = end
    at = end
  }
  if (from === 0) return { text: html, lower }
  keptText.push(html.slice(from))
  keptLower.push(lower.slice(from))
  return { text: keptText.join(''), lower: keptLower.join('') }
}

/**
 * Removes comments, and the whole element, contents included, for `script`, `style`, `noscript`, `template`,
 * `textarea`, `iframe`, `noembed`, `noframes`, `xmp`, `svg`, `math` and `object`. Works with `indexOf` on an
 * ASCII-lower-cased copy, never a backtracking pattern. An unterminated comment or element removes everything
 * to the end. A quoted attribute value is never read as markup, and a `title` is kept whole.
 */
export function stripHiddenContent(html: string): string {
  return stripHidden(html).text
}

// ---- finding the candidates ----

/** The index of the first start tag `<name` in `[from, to)` that is followed by a tag name end, or -1. */
function findStartTag(lower: string, name: string, from: number, to: number): number {
  const needle = `<${name}`
  let at = from
  for (;;) {
    const index = lower.indexOf(needle, at)
    if (index === -1 || index >= to) return -1
    if (endsTagName(lower.charAt(index + needle.length))) return index
    at = index + 1
  }
}

/** The index of the first end tag `</name` in `[from, to)`, or -1. */
function findEndTag(lower: string, name: string, from: number, to: number): number {
  const needle = `</${name}`
  let at = from
  for (;;) {
    const index = lower.indexOf(needle, at)
    if (index === -1 || index >= to) return -1
    if (endsTagName(lower.charAt(index + needle.length))) return index
    at = index + 1
  }
}

/**
 * The content of the first `name` element that starts in `[from, to)`: after its start tag up to its end tag.
 * A start tag with no `>`, or an element with no end tag, owns the rest up to `to`.
 */
function elementContent(
  lower: string,
  name: string,
  from: number,
  to: number
): { start: number; end: number } | null {
  const open = findStartTag(lower, name, from, to)
  if (open === -1) return null
  const startEnd = tagEnd(lower, open + name.length + 1)
  if (startEnd === -1 || startEnd >= to) return { start: to, end: to }
  const close = findEndTag(lower, name, startEnd + 1, to)
  return { start: startEnd + 1, end: close === -1 ? to : close }
}

/** The text of the first `h1` inside the first `container` element, or anywhere when `container` is `null`. */
function headingText(page: string, lower: string, container: 'article' | 'main' | null): string | null {
  let range = { start: 0, end: lower.length }
  if (container !== null) {
    const inner = elementContent(lower, container, 0, lower.length)
    if (inner === null) return null
    range = inner
  }
  const heading = elementContent(lower, 'h1', range.start, range.end)
  return heading === null ? null : htmlToText(page.slice(heading.start, heading.end))
}

/** The text of the first `title` element: entities are decoded and tags are not stripped. */
function titleText(page: string, lower: string): string | null {
  const title = elementContent(lower, 'title', 0, lower.length)
  return title === null ? null : cleanText(decodeEntities(page.slice(title.start, title.end)))
}

/** The attributes of a tag's text, by lower-cased name. The first of a name that repeats wins. */
function readAttributes(tag: string): Map<string, string> {
  const attributes = new Map<string, string>()
  for (const match of tag.matchAll(ATTRIBUTE)) {
    const name = (match[1] ?? '').toLowerCase()
    if (!attributes.has(name)) attributes.set(name, match[2] ?? match[3] ?? match[4] ?? '')
  }
  return attributes
}

/**
 * The cleaned `content` of the first meta tag, for each wanted key, named by its `property` or `name`
 * attribute in any letter case. A meta tag whose content is empty once cleaned does not count.
 */
function readMeta(page: string, lower: string): Map<string, string> {
  const found = new Map<string, string>()
  let at = 0
  for (;;) {
    const open = findStartTag(lower, 'meta', at, lower.length)
    if (open === -1) break
    const end = tagEnd(lower, open + 5)
    if (end === -1) break
    at = end + 1
    const tag = page.slice(open + 5, end)
    if (!tag.includes('=')) continue
    const attributes = readAttributes(tag)
    const content = attributes.get('content')
    if (content === undefined) continue
    for (const attribute of ['property', 'name']) {
      const key = attributes.get(attribute)?.trim().toLowerCase()
      if (key === undefined || !WANTED_META.has(key) || found.has(key)) continue
      const text = cleanText(decodeEntities(content))
      if (text !== '') found.set(key, text)
    }
  }
  return found
}

// ---- choosing ----

/** A candidate is usable when it holds a letter or a digit and is not the site name (a logo heading). */
function isUsable(text: string, siteName: string): boolean {
  return HAS_LETTER_OR_DIGIT.test(text) && text.toLowerCase() !== siteName.toLowerCase()
}

/**
 * Cuts the site name, with a separator, off the end of `text`, and off the start. A cut that would leave
 * nothing usable is not made.
 */
function cutSiteName(text: string, siteName: string): string {
  if (siteName === '') return text
  let result = text
  for (const separator of SITE_NAME_SEPARATORS) {
    const tail = `${separator}${siteName}`
    if (result.length <= tail.length || result.slice(result.length - tail.length).toLowerCase() !== tail.toLowerCase()) continue
    const rest = result.slice(0, result.length - tail.length).trim()
    if (!isUsable(rest, siteName)) continue
    result = rest
    break
  }
  for (const separator of SITE_NAME_SEPARATORS) {
    const head = `${siteName}${separator}`
    if (result.length <= head.length || result.slice(0, head.length).toLowerCase() !== head.toLowerCase()) continue
    const rest = result.slice(head.length).trim()
    if (!isUsable(rest, siteName)) continue
    result = rest
    break
  }
  return result
}

/**
 * The page's main headline, from the first usable candidate, in this order: `og:title`; the first `h1`
 * inside the first `article`, else inside `main`; `twitter:title`; the first `h1`; the first `title`. When
 * the page names its site (`og:site_name`), that name is cut off the chosen text. `null` when there is none.
 */
export function findHeadline(html: string): Headline | null {
  const { text: page, lower } = stripHidden(html)
  const meta = readMeta(page, lower)
  const siteName = meta.get('og:site_name') ?? ''
  const candidates: ReadonlyArray<readonly [HeadlineSource, () => string | null]> = [
    ['og-title', () => meta.get('og:title') ?? null],
    ['article-h1', () => headingText(page, lower, 'article')],
    ['article-h1', () => headingText(page, lower, 'main')],
    ['twitter-title', () => meta.get('twitter:title') ?? null],
    ['first-h1', () => headingText(page, lower, null)],
    ['title', () => titleText(page, lower)]
  ]
  for (const [from, read] of candidates) {
    const text = read()
    if (text !== null && isUsable(text, siteName)) return { text: cutSiteName(text, siteName), from }
  }
  return null
}
