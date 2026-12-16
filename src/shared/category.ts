// The six categories the evidence rating is shown as. Pure types and functions: no Node or DOM
// APIs, because this file is compiled by both projects. The rating integer stays in the
// result; only this mapping decides what the user sees.

import { RATING_MAX, RATING_MIN } from './check'
import type { CheckResult } from './check'
import { isCheckFailure } from './result'

export const EVIDENCE_CATEGORIES = [
  'strongly-supported',
  'leans-toward',
  'mixed-evidence',
  'leans-against',
  'strongly-contradicted',
  'not-enough-evidence'
] as const

export type EvidenceCategory = (typeof EVIDENCE_CATEGORIES)[number]

/**
 * 0 to 2 is strongly contradicted, 3 to 4 leans against, 5 is mixed, 6 to 7 leans toward and
 * 8 to 10 is strongly supported. `null`, `NaN`, a non-integer and a value outside the rating
 * range are Not enough evidence: a rating that cannot be trusted never forces a band, and
 * never reads as the middle one.
 */
export function categoryForRating(rating: number | null): EvidenceCategory {
  if (
    rating === null ||
    !Number.isInteger(rating) ||
    rating < RATING_MIN ||
    rating > RATING_MAX
  ) {
    return 'not-enough-evidence'
  }
  if (rating <= 2) return 'strongly-contradicted'
  if (rating <= 4) return 'leans-against'
  if (rating === 5) return 'mixed-evidence'
  if (rating <= 7) return 'leans-toward'
  return 'strongly-supported'
}

/**
 * The category a finished check is shown as, or `null` for every failure: a failure has no
 * label at all.
 */
export function categoryOf(result: CheckResult): EvidenceCategory | null {
  if (isCheckFailure(result.status)) return null
  return result.status === 'rated' ? categoryForRating(result.rating) : 'not-enough-evidence'
}
