// What main and the windows share about the latest check result. Pure types and
// functions: no Node or DOM APIs, because this file is compiled by both projects.

import type { CheckResult, CheckStage, CheckStarted, CheckStatus } from './check'
import { COPY, fillCopy } from './copy'

/**
 * The latest check, held in memory only: nothing, one in flight, or one finished. A running check has no
 * `stage` until its first progress event.
 */
export type ResultState =
  | { phase: 'idle' }
  | { phase: 'checking'; started: CheckStarted; stage?: CheckStage }
  | { phase: 'finished'; result: CheckResult }

/** The checks that finished their search and so end in a category. Every other status is a failure. */
export const RESULT_STATUSES = [
  'rated',
  'not-enough-evidence',
  'no-results'
] as const satisfies readonly CheckStatus[]

export function isCheckFailure(status: CheckStatus): boolean {
  return !(RESULT_STATUSES as readonly CheckStatus[]).includes(status)
}

/**
 * Collapses every whitespace run to one space and trims. Text of at most `maxChars` characters
 * is returned as it is; longer text is cut at a whole word and ends in `…`, and a single long
 * word is hard-cut. The result is never longer than `maxChars`.
 */
export function shortenText(text: string, maxChars: number): string {
  if (maxChars < 1) return ''
  const collapsed = text.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= maxChars) return collapsed
  const cut = collapsed.lastIndexOf(' ', maxChars - 1)
  return `${collapsed.slice(0, cut > 0 ? cut : maxChars - 1)}…`
}

/** The limits for the text shown in the check status window. */
export const STATUS_EXPLANATION_MAX_CHARS = 160
export const STATUS_CLAIM_MAX_CHARS = 140

/** The result popup closes itself this long after it appears, unless the pointer or the focus is on it. */
export const POPUP_AUTO_CLOSE_MS = 30_000
/** The limit for the explanation text shown in the result popup. */
export const POPUP_EXPLANATION_MAX_CHARS = 160
/** A sentence mark before this position never ends the first sentence, so "U.S." and "e.g." do not cut early. */
export const FIRST_SENTENCE_MIN_CHARS = 20

// A `.`, `!` or `?` that is followed by whitespace and the start of a new sentence: an uppercase letter, a digit or a quote.
const SENTENCE_END = /[.!?](?=\s+[\p{Lu}\d"'\u2018\u201C])/gu

/**
 * The first sentence of `text`, with whitespace collapsed. It ends at the first `.`, `!` or `?`
 * at position `FIRST_SENTENCE_MIN_CHARS` or later that is followed by whitespace and an uppercase
 * letter, a digit or a quote. Text with no such mark is returned whole.
 */
export function firstSentence(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim()
  for (const mark of collapsed.matchAll(SENTENCE_END)) {
    if (mark.index >= FIRST_SENTENCE_MIN_CHARS) return collapsed.slice(0, mark.index + 1)
  }
  return collapsed
}

/** "++ Supporting: 1 source" or "-- Contradicting: 3 sources": the count line of one side. */
export function sourceCountLine(side: 'supporting' | 'contradicting', count: number): string {
  const one = count === 1
  const template =
    side === 'supporting'
      ? one
        ? COPY.popup.supportingOne
        : COPY.popup.supportingMany
      : one
        ? COPY.popup.contradictingOne
        : COPY.popup.contradictingMany
  return fillCopy(template, { count })
}

export type OpenAnalysisResult = { ok: true } | { ok: false; reason: 'no-result' }

export type OpenLinkResult = { ok: true } | { ok: false; reason: 'not-allowed' | 'failed' }
