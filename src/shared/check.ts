// What main, preload and the renderer share about a claim check. Pure types and
// functions: no Node or DOM APIs, because this file is compiled by both projects.

import { isClaimSource, type ClaimSource } from './claim'

/** The provider entry a check uses unless the user picks another one. */
export const CHECKFY_DEFAULT_MODEL_ID = 'checkfy-default'

/** A rating is an integer from `RATING_MIN` to `RATING_MAX`, or N/A (`null`). */
export const RATING_MIN = 0
export const RATING_MAX = 10

/** One search hit, as retrieved and normalised in main. */
export interface SearchResult {
  /** `r1`, `r2`, ... assigned by the check pipeline. */
  readonly id: string
  /** An http or https URL. */
  readonly url: string
  /** Plain text. */
  readonly title: string
  /** Plain text. */
  readonly snippet: string
}

/**
 * A retrieved result that survived validation. The array that holds it says which side
 * it is on.
 */
export type Citation = SearchResult

export const CHECK_STATUSES = [
  'rated',
  'not-enough-evidence',
  'no-results',
  'not-configured',
  'offline',
  'timeout',
  'search-failed',
  'model-failed',
  'cancelled',
  'error'
] as const

export type CheckStatus = (typeof CHECK_STATUSES)[number]

/** Pushed to the renderer when a check begins. */
export interface CheckStarted {
  checkId: string
  claim: string
  source: ClaimSource
  /** ISO 8601. */
  startedAt: string
}

/** The two steps of a check that call the Claude command-line app, in the order they run. */
export const CHECK_STAGES = ['searching', 'assessing'] as const

export type CheckStage = (typeof CHECK_STAGES)[number]

/** Pushed to the renderer when the running check starts a stage. */
export interface CheckProgress {
  readonly checkId: string
  readonly stage: CheckStage
}

/** Pushed to the renderer once per check, when it ends. */
export interface CheckResult {
  /** The id of its `CheckStarted`. */
  checkId: string
  /** The confirmed, trimmed claim text. */
  claim: string
  /** Where the claim came from, as on its `CheckStarted`. */
  source: ClaimSource
  status: CheckStatus
  /** An integer from 0 to 10 when `status` is `rated`, otherwise `null` (N/A). */
  rating: number | null
  /** "++" is its length. */
  supporting: readonly Citation[]
  /** "--" is its length. */
  contradicting: readonly Citation[]
  /** Short, 1 to 240 characters, never empty, plain text with no `[rN]` marker. */
  explanation: string
  /** Detailed, may be `''`. Refers to citations only as `[rN]` markers. */
  reasoning: string
  /** The provider entry used, for example `'checkfy-default'`. */
  modelId: string | null
  /** ISO 8601. */
  finishedAt: string
}

const EXPLANATION_MIN = 1
const EXPLANATION_MAX = 240

const MARKER = /\[(r\d+)\]/gi
const LINK = /(?:https?:\/\/|\bwww\.)\S/i

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/** One message per broken invariant of a `CheckResult`; `[]` for a valid result. */
export function findCheckResultProblems(result: CheckResult): string[] {
  const problems: string[] = []
  const { status, rating, supporting, contradicting, explanation, reasoning } = result

  if (!isClaimSource(result.source)) {
    problems.push(`source "${String(result.source)}" is not one of the claim sources`)
  }

  if (!(CHECK_STATUSES as readonly string[]).includes(status)) {
    problems.push(`status "${String(status)}" is not one of the check statuses`)
  }

  const ratingInRange =
    rating === null || (Number.isInteger(rating) && rating >= RATING_MIN && rating <= RATING_MAX)
  if (!ratingInRange) {
    problems.push(`rating ${String(rating)} is neither null nor an integer from 0 to 10`)
  }

  if ((status === 'rated') !== (rating !== null)) {
    problems.push('rating must be set exactly when the status is rated')
  }

  const citations = [...supporting, ...contradicting]

  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const { id } of citations) {
    if (seen.has(id)) repeated.add(id)
    seen.add(id)
  }
  if (repeated.size > 0) {
    problems.push(`citation ids appear more than once: ${[...repeated].join(', ')}`)
  }

  const badUrls = citations.filter((citation) => !isHttpUrl(citation.url))
  if (badUrls.length > 0) {
    problems.push(
      `citation urls are not http or https: ${badUrls.map((c) => `${c.id} ${c.url}`).join(', ')}`
    )
  }

  if (explanation.length < EXPLANATION_MIN || explanation.length > EXPLANATION_MAX) {
    problems.push(`explanation must be 1 to 240 characters, got ${explanation.length}`)
  }

  if (explanation.search(MARKER) !== -1) {
    problems.push('explanation must not hold an [rN] marker')
  }
  if (LINK.test(explanation)) {
    problems.push('explanation must not hold a link')
  }

  const holdsEvidence = status === 'rated' || status === 'not-enough-evidence'
  if (!holdsEvidence) {
    if (citations.length > 0 || reasoning !== '') {
      problems.push(`a ${status} result must have no citations and empty reasoning`)
    }
  } else {
    const shown = new Set(citations.map((citation) => citation.id))
    const uncited = new Set(
      [...reasoning.matchAll(MARKER)].map((marker) => marker[1].toLowerCase()).filter((id) => !shown.has(id))
    )
    if (uncited.size > 0) {
      problems.push(`reasoning names citations that are not shown: ${[...uncited].join(', ')}`)
    }
    if (LINK.test(reasoning)) {
      problems.push('reasoning must not hold a link')
    }
  }

  return problems
}
