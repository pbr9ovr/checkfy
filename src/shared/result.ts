// What main and the windows share about the latest check result. Pure types and
// functions: no Node or DOM APIs, because this file is compiled by both projects.

import { RATING_MAX, RATING_MIN } from './check'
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

/** The checks that finished their search and so produce a toast. Every other status is a failure. */
export const RESULT_STATUSES = [
  'rated',
  'not-enough-evidence',
  'no-results'
] as const satisfies readonly CheckStatus[]

export function isCheckFailure(status: CheckStatus): boolean {
  return !(RESULT_STATUSES as readonly CheckStatus[]).includes(status)
}

/**
 * `7/10` for an integer from 0 to 10, otherwise `N/A`. Never tests truthiness, so a rating of
 * 0 is shown as `0/10`.
 */
export function ratingText(rating: number | null): string {
  if (rating !== null && Number.isInteger(rating) && rating >= RATING_MIN && rating <= RATING_MAX) {
    return fillCopy(COPY.result.ratingValue, { rating })
  }
  return COPY.result.notApplicable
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

export type OpenAnalysisResult = { ok: true } | { ok: false; reason: 'no-result' }

export type OpenLinkResult = { ok: true } | { ok: false; reason: 'not-allowed' | 'failed' }
