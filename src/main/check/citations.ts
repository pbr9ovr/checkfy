// What the model may say and what survives of it. The model names result ids; every
// citation is rebuilt from the retrieved result, and model text is stripped of links and
// unknown markers. Pure functions, no provider calls.

import type { Citation, SearchResult } from '../../shared/check'
import { cutAtWord, HIDDEN_CHARS } from './search-results'

export const EXPLANATION_MAX_CHARS = 240
export const REASONING_MAX_CHARS = 4000

const MAX_IDS_PER_SIDE = 50

export interface ModelAssessment {
  supporting: string[]
  contradicting: string[]
  explanation: string
  reasoning: string
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is string => typeof entry === 'string').slice(0, MAX_IDS_PER_SIDE)
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** The text with one surrounding code fence removed, when it has one. */
function unwrapFence(text: string): string {
  const fenced = /^```[a-z]*[ \t]*\r?\n?([\s\S]*?)\r?\n?```$/i.exec(text)
  return fenced ? fenced[1].trim() : text
}

/**
 * Reads the model's reply as an assessment. Accepts plain JSON, a fenced block, or JSON
 * inside prose. Anything that is not a JSON object is `ok: false`.
 */
export function parseModelAssessment(
  text: string
): { ok: true; value: ModelAssessment } | { ok: false } {
  const body = unwrapFence(text.trim())
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start === -1 || end < start) return { ok: false }

  let parsed: unknown
  try {
    parsed = JSON.parse(body.slice(start, end + 1))
  } catch {
    return { ok: false }
  }
  if (!isPlainObject(parsed)) return { ok: false }

  return {
    ok: true,
    value: {
      supporting: readIds(parsed.supporting),
      contradicting: readIds(parsed.contradicting),
      explanation: readText(parsed.explanation),
      reasoning: readText(parsed.reasoning)
    }
  }
}

export interface CitationValidation {
  supporting: Citation[]
  contradicting: Citation[]
  dropped: { unknown: string[]; duplicate: string[]; conflicting: string[] }
}

/** Trim, lowercase, and remove one pair of surrounding square brackets. */
function normalizeId(id: string): string {
  const lowered = id.trim().toLowerCase()
  return lowered.length >= 2 && lowered.startsWith('[') && lowered.endsWith(']')
    ? lowered.slice(1, -1)
    : lowered
}

/**
 * Turns the ids the model named into citations. Every citation is a fresh copy of the
 * retrieved result: nothing in it comes from the model. Unknown ids and repeats on one
 * side are dropped, and an id on both sides is dropped from both.
 */
export function validateCitations(
  results: readonly SearchResult[],
  assessment: Pick<ModelAssessment, 'supporting' | 'contradicting'>
): CitationValidation {
  const retrieved = new Map(results.map((result) => [result.id, result]))
  const dropped: CitationValidation['dropped'] = { unknown: [], duplicate: [], conflicting: [] }

  const collect = (ids: readonly string[]): Citation[] => {
    const kept = new Map<string, Citation>()
    for (const raw of ids) {
      const id = normalizeId(raw)
      const result = retrieved.get(id)
      if (result === undefined) {
        dropped.unknown.push(id)
      } else if (kept.has(id)) {
        dropped.duplicate.push(id)
      } else {
        kept.set(id, {
          id: result.id,
          url: result.url,
          title: result.title,
          snippet: result.snippet
        })
      }
    }
    return [...kept.values()]
  }

  const supporting = collect(assessment.supporting)
  const contradicting = collect(assessment.contradicting)

  const contradictingIds = new Set(contradicting.map((citation) => citation.id))
  const conflicting = new Set(
    supporting.map((citation) => citation.id).filter((id) => contradictingIds.has(id))
  )
  dropped.conflicting.push(...conflicting)

  return {
    supporting: supporting.filter((citation) => !conflicting.has(citation.id)),
    contradicting: contradicting.filter((citation) => !conflicting.has(citation.id)),
    dropped
  }
}

const LINKS = /(?:https?:\/\/|\bwww\.)\S+/gi
const MARKER = /([ \t]*)\[(r\d+)\]/gi

/**
 * Model text made safe to show: control and invisible format characters removed, `[rN]` markers whose id is not in `keepIds` removed,
 * links removed (a source is named by id, never by link), whitespace collapsed, and the whole cut to `maxChars` on
 * a word boundary. With `keepParagraphs`, single blank lines between paragraphs survive.
 *
 * Those characters go first, so they cannot hide a marker or a link from the steps that follow. Removing a
 * marker or a link can itself join the text around it into a new one (`[r[r9]9]`), so both steps repeat until the
 * text stops changing. Every pass that changes the text makes it shorter, so the loop ends.
 */
export function sanitizeModelText(
  text: string,
  keepIds: ReadonlySet<string>,
  options: { maxChars: number; keepParagraphs: boolean }
): string {
  const withoutControls = text.replace(/\r\n?/g, '\n').replace(HIDDEN_CHARS, '')

  let cleaned = withoutControls
  for (;;) {
    const next = cleaned
      .replace(MARKER, (_match, space: string, id: string) =>
        keepIds.has(id.toLowerCase()) ? `${space}[${id.toLowerCase()}]` : ''
      )
      .replace(LINKS, '')
    if (next === cleaned) break
    cleaned = next
  }

  const collapsed = options.keepParagraphs
    ? cleaned
        .replace(/[^\S\n]+/g, ' ')
        .split('\n')
        .map((line) => line.trim())
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    : cleaned.replace(/\s+/g, ' ').trim()

  return cutAtWord(collapsed, options.maxChars)
}
