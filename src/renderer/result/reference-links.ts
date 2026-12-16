import type { Citation } from '../../shared/check'
import { isOpenableUrl } from '../../shared/links'

// Finds the places in a result's text that point at one of its own sources, so the Full analysis can turn
// them into links. Pure: it only splits text. Only a source of the result's own list, with a URL that may
// leave the app, can be linked; a marker or a title that matches no such source stays plain text.

/** A stretch of text. `citation` is the source it links to, or `null` for plain text. */
export interface ReferenceSegment {
  readonly text: string
  readonly citation: Citation | null
}

// A reference group: "[r1]", "[r1, r2]", "[1]", "R1", "Source 2" or "Sources 1 and 2". The numbers inside a
// group are read one by one, so each one links to its own source.
const SEPARATOR = String.raw`\s*(?:[,;&]|and)\s*`
const GROUP = new RegExp(
  String.raw`\[\s*r?\d+(?:${SEPARATOR}r?\d+)*\s*\]` +
    String.raw`|(?<![\p{L}\p{N}_])sources?\s+r?\d+(?:${SEPARATOR}r?\d+)*(?![\p{L}\p{N}_])` +
    String.raw`|(?<![\p{L}\p{N}_])r\d+(?![\p{L}\p{N}_])`,
  'giu'
)
const NUMBER = /r?(\d+)/gi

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

/**
 * Splits `text` into plain and linked segments, in order, and joining their texts gives `text` back.
 * A marker links when its number names a source the result lists (`3` or `R3` is the source with the
 * id `r3`). A mention of a source's exact title links too. Sources without a URL that may open in the
 * browser are never linked.
 */
export function linkReferences(text: string, citations: readonly Citation[]): ReferenceSegment[] {
  const openable = citations.filter((citation) => isOpenableUrl(citation.url))
  if (openable.length === 0) return [{ text, citation: null }]

  const byId = new Map<string, Citation>()
  const byTitle = new Map<string, Citation>()
  for (const citation of openable) {
    if (!byId.has(citation.id.toLowerCase())) byId.set(citation.id.toLowerCase(), citation)
    const title = citation.title.trim()
    if (title.length >= TITLE_MIN_CHARS && !byTitle.has(title)) byTitle.set(title, citation)
  }
  const titles = titlePattern([...byTitle.keys()])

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
    let last = 0
    for (const found of group.matchAll(NUMBER)) {
      const citation = byId.get(`r${found[1]}`)
      if (citation === undefined) continue
      pushPlain(out, group.slice(last, found.index))
      out.push({ text: found[0], citation })
      last = found.index + found[0].length
    }
    pushPlain(out, group.slice(last))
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
