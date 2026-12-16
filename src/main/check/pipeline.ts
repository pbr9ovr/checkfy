// One check, start to finish: search, then the model, then citation validation, then the
// rating. It always ends in an outcome, never a crash: a missing adapter, no network, a
// provider error, an empty result list, a timeout or an unparseable answer is each a status.

import { findBannedWording } from '../../../scripts/checks/wording-rules'
import type { CheckResult, CheckStage, CheckStatus } from '../../shared/check'
import { COPY, fillCopy } from '../../shared/copy'
import { assertConfirmedClaim, type ConfirmedClaim } from '../claim/confirmed-claim'
import { AdapterError, type ModelAdapter, type SearchAdapter } from './adapters'
import {
  EXPLANATION_MAX_CHARS,
  REASONING_MAX_CHARS,
  parseModelAssessment,
  sanitizeModelText,
  validateCitations
} from './citations'
import { rateEvidence } from './rating'
import { SEARCH_MAX_RESULTS, buildSearchQuery, normalizeSearchResults } from './search-results'

// Each sits above the driver's own timer (40 s for the Claude CLI search, 55 s for its model), so the driver ends first.
export const SEARCH_TIMEOUT_MS = 45_000
export const MODEL_TIMEOUT_MS = 60_000

/** The abort reason the Cancel button gives. A check replaced by a newer one aborts with a different reason. */
export const USER_CANCEL_REASON = 'user-cancelled'

export interface PipelineDeps {
  search: SearchAdapter | null
  model: ModelAdapter | null
  isOnline(): boolean
  /** Aborted when the check is cancelled. */
  signal: AbortSignal
  searchTimeoutMs?: number
  modelTimeoutMs?: number
  /**
   * Called with `'searching'` just before the search call and with `'assessing'` just before the model call. It is
   * never called for a check that ends as `not-configured` or `offline`, and `'assessing'` never follows a search
   * failure or zero results. A throw is ignored.
   */
  onStage?(stage: CheckStage): void
  /** One line, counts and kinds only. The caller redacts it. */
  log(message: string): void
}

export type PipelineOutcome = Omit<CheckResult, 'checkId' | 'claim' | 'source' | 'finishedAt'>

type FailureStatus = Exclude<CheckStatus, 'rated'>

const STATUS_EXPLANATIONS: Readonly<Record<FailureStatus, string>> = {
  'not-configured': COPY.check.status.notConfigured,
  offline: COPY.check.status.offline,
  timeout: COPY.check.status.timeout,
  'search-failed': COPY.check.status.searchFailed,
  'model-failed': COPY.check.status.modelFailed,
  'no-results': COPY.check.status.noResults,
  'not-enough-evidence': COPY.check.status.notEnoughEvidence,
  cancelled: COPY.check.status.cancelled,
  error: COPY.check.status.error
}

/** The fixed sentence a status without a model explanation shows. */
export function statusExplanation(status: FailureStatus): string {
  return STATUS_EXPLANATIONS[status]
}

function failure(
  status: FailureStatus,
  modelId: string | null,
  explanation: string = statusExplanation(status)
): PipelineOutcome {
  return {
    status,
    rating: null,
    supporting: [],
    contradicting: [],
    explanation,
    reasoning: '',
    modelId
  }
}

type StageName = 'search' | 'model'

type StageResult<T> =
  { ok: true; value: T } | { ok: false; reason: 'cancelled' | 'timeout' | 'failed'; error: unknown }

/** The adapter's own words are never logged: an `AdapterError` gives its kind and status, anything else its message. */
function describeFailure(error: unknown): string {
  if (error instanceof AdapterError) {
    return error.status === null ? error.kind : `${error.kind} HTTP ${error.status}`
  }
  return error instanceof Error ? error.message : 'unknown error'
}

/**
 * Runs one adapter call under its own timer and its own abort signal, which follows the
 * check's signal. The call is raced against that signal, so an adapter that ignores it
 * still ends the stage. Every path clears the timer and the listener.
 */
async function stage<T>(
  parent: AbortSignal,
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number
): Promise<StageResult<T>> {
  if (parent.aborted) return { ok: false, reason: 'cancelled', error: null }

  const child = new AbortController()
  let timedOut = false
  const onParentAbort = (): void => child.abort()
  parent.addEventListener('abort', onParentAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    child.abort()
  }, timeoutMs)

  const stopped = new Promise<never>((_resolve, reject) => {
    child.signal.addEventListener('abort', () => reject(new Error('stage stopped')), { once: true })
  })
  stopped.catch(() => undefined)

  try {
    const call = run(child.signal)
    // A rejection that arrives after the race is lost must not become an unhandled rejection.
    call.catch(() => undefined)
    return { ok: true, value: await Promise.race([call, stopped]) }
  } catch (error) {
    const reason = parent.aborted ? 'cancelled' : timedOut ? 'timeout' : 'failed'
    return { ok: false, reason, error }
  } finally {
    clearTimeout(timer)
    parent.removeEventListener('abort', onParentAbort)
  }
}

function failedStatus(stageName: StageName): FailureStatus {
  return stageName === 'search' ? 'search-failed' : 'model-failed'
}

/**
 * Runs search, the model, citation validation and the rating for one confirmed claim.
 * Rejects only for a claim the user did not confirm. Every other end is an outcome.
 */
export async function runCheckPipeline(
  claim: ConfirmedClaim,
  deps: PipelineDeps
): Promise<PipelineOutcome> {
  assertConfirmedClaim(claim)

  const { search, model, signal, log } = deps
  const modelId = model?.providerId ?? null

  // A listener bug must not turn into a failed check.
  const announce = (stageName: CheckStage): void => {
    try {
      deps.onStage?.(stageName)
    } catch {
      // Ignored: the stage is only shown to the person, it changes nothing about the check.
    }
  }

  // A stage failure is an outcome; anything else thrown below is a bug in this code. One table for both stages.
  const stageOutcome = (stageName: StageName, failed: { reason: string; error: unknown }): PipelineOutcome => {
    if (failed.reason === 'failed') log(`${stageName} failed: ${describeFailure(failed.error)}`)
    if (failed.reason === 'cancelled') {
      const byUser = signal.reason === USER_CANCEL_REASON
      return failure('cancelled', modelId, byUser ? COPY.check.status.cancelledByUser : COPY.check.status.cancelled)
    }
    const kind = failed.error instanceof AdapterError ? failed.error.kind : null
    // A driver with its own timer (the command-line one) can run out before the pipeline's timer does. For the user
    // that is the same cause: the check took too long.
    if (failed.reason === 'timeout' || kind === 'timeout') return failure('timeout', modelId)
    // A local program that is missing or signed out is a setup problem, not a service error.
    if (kind === 'unavailable') return failure('not-configured', modelId, COPY.check.status.claudeCliSetup)
    if (kind === 'search-unavailable' && stageName === 'search') {
      return failure('search-failed', modelId, COPY.check.status.claudeCliSearchUnavailable)
    }
    if (kind === 'rate-limited') return failure(failedStatus(stageName), modelId, COPY.check.status.rateLimited)
    return failure(failedStatus(stageName), modelId)
  }

  try {
    if (search === null || model === null) return failure('not-configured', modelId)
    if (!deps.isOnline()) return failure('offline', modelId)

    announce('searching')
    const found = await stage(
      signal,
      (stageSignal) =>
        search.search(buildSearchQuery(claim.text), { signal: stageSignal, maxResults: SEARCH_MAX_RESULTS }),
      deps.searchTimeoutMs ?? SEARCH_TIMEOUT_MS
    )
    if (!found.ok) return stageOutcome('search', found)

    // A provider that returns titles and links only has no snippet to require; the model still reads the titles.
    const results = normalizeSearchResults(found.value, SEARCH_MAX_RESULTS, {
      requireSnippet: search.withoutSnippets !== true
    })
    if (results.length === 0) return failure('no-results', modelId)

    announce('assessing')
    const answered = await stage(
      signal,
      (stageSignal) => model.assess({ claim: claim.text, results }, { signal: stageSignal }),
      deps.modelTimeoutMs ?? MODEL_TIMEOUT_MS
    )
    if (!answered.ok) return stageOutcome('model', answered)

    const parsed = parseModelAssessment(answered.value)
    if (!parsed.ok) return failure('model-failed', modelId)

    const validated = validateCitations(results, parsed.value)
    const { unknown, duplicate, conflicting } = validated.dropped
    if (unknown.length + duplicate.length + conflicting.length > 0) {
      log(
        `dropped citations: unknown ${unknown.length}, duplicate ${duplicate.length}, conflicting ${conflicting.length}`
      )
    }

    const { supporting, contradicting } = validated
    const rating = rateEvidence(supporting, contradicting)
    const keep = new Set([...supporting, ...contradicting].map((citation) => citation.id))
    const reasoning = sanitizeModelText(parsed.value.reasoning, keep, {
      maxChars: REASONING_MAX_CHARS,
      keepParagraphs: true
    })

    if (rating === null) {
      return {
        status: 'not-enough-evidence',
        rating: null,
        supporting,
        contradicting,
        explanation: statusExplanation('not-enough-evidence'),
        reasoning,
        modelId
      }
    }

    // The explanation is shown as plain text next to the rating, so it keeps no marker. The reasoning is not
    // filtered for wording: it may report that a source calls a figure false.
    const modelExplanation = sanitizeModelText(parsed.value.explanation, new Set(), {
      maxChars: EXPLANATION_MAX_CHARS,
      keepParagraphs: false
    })
    const explanation =
      modelExplanation === '' || findBannedWording(modelExplanation).length > 0
        ? fillCopy(COPY.check.countsSummary, {
            supporting: supporting.length,
            contradicting: contradicting.length
          })
        : modelExplanation

    return { status: 'rated', rating, supporting, contradicting, explanation, reasoning, modelId }
  } catch (error) {
    log(`check failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return failure('error', modelId)
  }
}
