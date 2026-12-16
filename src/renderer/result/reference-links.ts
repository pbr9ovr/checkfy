import type { Citation } from '../../shared/check'
import { isOpenableUrl } from '../../shared/links'

// Finds the places in a result's text that point at one of its own sources, so the Full analysis can turn
// them into links. Pure: it only splits text. Only a source of the result's own list, with a URL that may
// leave the app, can be linked; a marker or a title that matches no such source stays plain text.
//
// A source is shown by its number: the model's `R1` or `[r1]` becomes `[1]`, the same `[1]` that the source's
// card carries. A marker that names no linkable source is shown as a plain number where that is safe: in
// brackets and after "Source" it is unmistakably a marker, but a bare `R9` could be ordinary text.

/** A stretch of text. `citation` is the source it links to, or `null` for plain text. */
export interface ReferenceSegment {
  readonly text: string
  readonly citation: Citation | null
}

// A reference group: "[r1]", "[r1, r2]", "[1]", "R1", "R 1", "Source 2" or "Sources 1 and 2". The numbers inside
// a group are read one by one, so each one links to its own source.
const SEPARATOR = String.raw`\s*(?:[,;&]|and)\s*`
const MARKER_NUMBER = String.raw`(?:r\s?)?\d+`
const GROUP = new RegExp(
  String.raw`\[\s*${MARKER_NUMBER}(?:${SEPARATOR}${MARKER_NUMBER})*\s*\]` +
    String.raw`|(?<![\p{L}\p{N}_])sources?\s+${MARKER_NUMBER}(?:${SEPARATOR}${MARKER_NUMBER})*(?![\p{L}\p{N}_])` +
    String.raw`|(?<![\p{L}\p{N}_])r\s?\d+(?![\p{L}\p{N}_])`,
  'giu'
)
const NUMBER = /(?:r\s?)?(\d+)/gi

// Shorter titles would match inside ordinary words and phrases.
const TITLE_MIN_CHARS = 3

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function titlePattern(titles: readonly string[]): RegExp | null {
  if (titles.length === 0) return null
  const longestFirst = [...titles].sort((a, b) => b.length - a.length).map(escapeRegExp)
  return new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${longestFirst.join('|')})(?![\p{L}\p{N}])`, 'gu')
}

function pushPlain(out: ReferenceSegment[], text: string): void {
  if (text !== '') out.push({ text, citation: null })
}

/** The number a source is shown by, in its card and in every marker that links to it: `2` for the id `r2`. */
export function citationNumber(citation: Citation): string | null {
  return /^r(\d+)$/i.exec(citation.id)?.[1] ?? null
}

/**
 * Splits `text` into plain and linked segments, in order. A marker links when its number names a source
 * the result lists (`3` or `R3` is the source with the id `r3`), and its segment reads `[3]`. A mention of
 * a source's exact title links too, under the title's own words. Sources without a URL that may open in
 * the browser are never linked. Apart from the markers, which lose their `R` and gain brackets, joining
 * the segment texts gives `text` back.
 */
export function linkReferences(text: string, citations: readonly Citation[]): ReferenceSegment[] {
  const openable = citations.filter((citation) => isOpenableUrl(citation.url))

  const byId = new Map<string, Citation>()
  const byTitle = new Map<string, Citation>()
  for (const citation of openable) {
    if (!byId.has(citation.id.toLowerCase())) byId.set(citation.id.toLowerCase(), citation)
    const title = citation.title.trim()
    if (title.length >= TITLE_MIN_CHARS && !byTitle.has(title)) byTitle.set(title, citation)
  }
  const titles = titlePattern([...byTitle.keys()])
  // Every source of the result, linkable or not: a marker that names one is shown by its number either way.
  const known = new Set(citations.map(citationNumber))

  const out: ReferenceSegment[] = []

  const pushWithTitles = (plain: string): void => {
    if (titles === null) {
      pushPlain(out, plain)
      return
    }
    let last = 0
    for (const found of plain.matchAll(titles)) {
      const citation = byTitle.get(found[0])
      if (citation === undefined) continue
      pushPlain(out, plain.slice(last, found.index))
      out.push({ text: found[0], citation })
      last = found.index + found[0].length
    }
    pushPlain(out, plain.slice(last))
  }

  const pushGroup = (group: string): void => {
    // Each number gets its own brackets, so the brackets of a "[r1, r2]" group are dropped.
    const bracketed = group.startsWith('[')
    const bare = /^r\s?\d+$/i.test(group)
    const body = bracketed ? group.slice(1, -1).trim() : group
    let last = 0
    for (const found of body.matchAll(NUMBER)) {
      pushPlain(out, body.slice(last, found.index))
      const number = found[1] as string
      const citation = byId.get(`r${number}`)
      if (citation !== undefined) {
        out.push({ text: `[${number}]`, citation })
      } else if (bracketed) {
        pushPlain(out, `[${number}]`)
      } else {
        // A source with no link is still shown by its number. "Source r9" loses its R; a bare "R9" that names
        // no source of the result may be ordinary text and stays as it was.
        pushPlain(out, !bare ? number : known.has(number) ? `[${number}]` : found[0])
      }
      last = found.index + found[0].length
    }
    pushPlain(out, body.slice(last))
  }

  let last = 0
  for (const found of text.matchAll(GROUP)) {
    pushWithTitles(text.slice(last, found.index))
    pushGroup(found[0])
    last = found.index + found[0].length
  }
  pushWithTitles(text.slice(last))
  return out
}

/**
 * `text` with its source markers shown as numbers, for places that show the text without links (the result
 * popup and the status window). The markers are read the same way as in `linkReferences`.
 */
export function referencesAsText(text: string, citations: readonly Citation[]): string {
  return linkReferences(text, citations)
    .map((segment) => segment.text)
    .join('')
}
