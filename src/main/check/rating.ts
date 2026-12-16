// The evidence-support rating, computed in code from the validated citations. It says how
// the retrieved sources lean and how many there are. It is never a probability that the
// claim holds, and the model never supplies it.

import type { Citation } from '../../shared/check'
import { hostOf } from './search-results'

/** Fewer cited results than this on both sides together gives N/A. */
export const MIN_CITED_EVIDENCE = 2
/** Citations from fewer distinct websites than this give N/A. */
export const MIN_DISTINCT_HOSTS = 2
/** The citation count at which one side alone can reach 0 or 10. */
export const FULL_EVIDENCE_COUNT = 6

/** Rounds .5 away from zero, so the rating is symmetric. Never returns negative zero. */
export function roundHalfAwayFromZero(x: number): number {
  return Math.sign(x) * Math.round(Math.abs(x)) + 0
}

/** An integer from 0 to 10, or `null` (N/A) when the evidence is too thin to rate. */
export function rateEvidence(
  supporting: readonly Citation[],
  contradicting: readonly Citation[]
): number | null {
  const support = supporting.length
  const contra = contradicting.length
  if (support + contra < MIN_CITED_EVIDENCE) return null

  const hosts = new Set([...supporting, ...contradicting].map((citation) => hostOf(citation.url)))
  if (hosts.size < MIN_DISTINCT_HOSTS) return null

  const lean = (5 * (support - contra)) / Math.max(support + contra, FULL_EVIDENCE_COUNT)
  return 5 + roundHalfAwayFromZero(lean)
}
