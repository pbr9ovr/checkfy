// Where a claim is picked from a fetched page. Only `headline` exists today.
//
// A later 'page text' mode adds a value to `CLAIM_EXTRACTION_MODES`, a `case` here and its own result shape.
// The fetch and its safeguards stay as they are.

import { CLAIM_MAX_LENGTH } from '../../shared/claim'
import { findHeadline } from './headline'

export const CLAIM_EXTRACTION_MODES = ['headline'] as const

export type ClaimExtractionMode = (typeof CLAIM_EXTRACTION_MODES)[number]

export type ExtractedClaim = { ok: true; text: string; cut: boolean } | { ok: false; reason: 'no-headline' }

const ELLIPSIS = '…'

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

/**
 * Trims `text` and cuts it to at most `max` UTF-16 units, the same count `checkClaimText` uses. A longer text
 * keeps its first `max - 1` units, never ends on half of a surrogate pair, backs up to the last white space
 * when that lies past `max / 2`, loses trailing white space and gets `…` appended, so the result always
 * passes `checkClaimText`.
 */
export function cutClaimText(text: string, max: number = CLAIM_MAX_LENGTH): { text: string; cut: boolean } {
  const trimmed = text.trim()
  if (trimmed.length <= max) return { text: trimmed, cut: false }
  let end = Math.max(0, max - 1)
  if (end > 0 && isHighSurrogate(trimmed.charCodeAt(end - 1))) end -= 1
  let kept = trimmed.slice(0, end)
  for (let index = kept.length - 1; index > max / 2; index -= 1) {
    if (/\s/.test(kept.charAt(index))) {
      kept = kept.slice(0, index)
      break
    }
  }
  return { text: `${kept.trimEnd()}${ELLIPSIS}`, cut: true }
}

function unknownMode(_mode: never): never {
  throw new Error('extractClaim: unknown mode')
}

/**
 * The claim the page offers in `mode`, ready for the review. `headline` gives the page's main headline,
 * cut to the claim length limit. The page text is read, never kept: only the claim leaves.
 */
export function extractClaim(html: string, mode: ClaimExtractionMode): ExtractedClaim {
  switch (mode) {
    case 'headline': {
      const headline = findHeadline(html)
      if (headline === null) return { ok: false, reason: 'no-headline' }
      const { text, cut } = cutClaimText(headline.text)
      return { ok: true, text, cut }
    }
    default:
      return unknownMode(mode)
  }
}
