// Runs one check at a time and tells everyone who listens. Every `started` event is followed by
// exactly one `finished` event with the same check id, whatever happens in between. `progress` events
// of that check sit between the two.

import type { CheckProgress, CheckResult, CheckStarted } from '../../shared/check'
import { assertConfirmedClaim, type ConfirmedClaim } from '../claim/confirmed-claim'
import { redactSecrets, scrubSecrets } from '../providers/credentials'
import type { AdapterRegistry } from '../providers/registry'
import { EXPLANATION_MAX_CHARS } from './citations'
import { runCheckPipeline, statusExplanation, USER_CANCEL_REASON, type PipelineOutcome } from './pipeline'
import { cutAtWord } from './search-results'

export type CheckEvent =
  | { type: 'started'; payload: CheckStarted }
  | { type: 'progress'; payload: CheckProgress }
  | { type: 'finished'; payload: CheckResult }

export interface CheckService {
  /**
   * Throws at once for a claim the user did not confirm, before any event or adapter. Otherwise it never
   * rejects: the promise resolves with the one `CheckResult`, which `finished` carries too.
   */
  run(claim: ConfirmedClaim): Promise<CheckResult>
  /**
   * Ends the running check as `cancelled` with the user-cancel copy, but only when it is the check `checkId` names:
   * a Cancel pressed for an older check, or one that already ended, does nothing.
   */
  cancel(checkId: string): void
  /** Ends the running check without the user-cancel copy, for the app quitting. Does nothing when idle. */
  stop(): void
  isRunning(): boolean
  subscribe(listener: (event: CheckEvent) => void): () => void
}

export interface CheckServiceDeps {
  registry: AdapterRegistry
  /** Read on every run, so a model selection change applies to the next check. */
  selectModelId(): string
  isOnline(): boolean
  /** Sends an event to the app windows. */
  publish(event: CheckEvent): void
  /** Every credential value, for redaction. */
  secrets(): readonly string[]
  newId?: () => string
  now?: () => Date
  searchTimeoutMs?: number
  modelTimeoutMs?: number
}

interface RunningCheck {
  checkId: string
  controller: AbortController
}

function errorOutcome(): PipelineOutcome {
  return {
    status: 'error',
    rating: null,
    supporting: [],
    contradicting: [],
    explanation: statusExplanation('error'),
    reasoning: '',
    modelId: null
  }
}

export function createCheckService(deps: CheckServiceDeps): CheckService {
  const newId = deps.newId ?? ((): string => crypto.randomUUID())
  const now = deps.now ?? ((): Date => new Date())
  const listeners = new Set<(event: CheckEvent) => void>()
  // The check whose result is still to come, or null when idle.
  let current: RunningCheck | null = null

  // The message only, never the error object, and never an unredacted secret. It never throws, so a failing
  // secrets source cannot turn a logged failure into a check that never finishes.
  function log(message: string): void {
    let safe: string
    try {
      safe = redactSecrets(message, deps.secrets())
    } catch {
      safe = 'a log line was dropped because it could not be redacted'
    }
    console.warn('CHECKFY: ' + safe)
  }

  function emit(event: CheckEvent): void {
    for (const deliver of [deps.publish, ...listeners]) {
      try {
        deliver(event)
      } catch (error) {
        log(`event delivery failed: ${error instanceof Error ? error.message : 'unknown error'}`)
      }
    }
  }

  async function execute(
    claim: ConfirmedClaim,
    started: CheckStarted,
    check: RunningCheck
  ): Promise<CheckResult> {
    let outcome: PipelineOutcome
    try {
      const search = deps.registry.search()
      const model = deps.registry.model(deps.selectModelId())
      outcome = await runCheckPipeline(claim, {
        search,
        model,
        isOnline: deps.isOnline,
        signal: check.controller.signal,
        searchTimeoutMs: deps.searchTimeoutMs,
        modelTimeoutMs: deps.modelTimeoutMs,
        // A check that a newer one replaced sends nothing more: its `finished` is the only event left for it.
        onStage: (stage) => {
          if (current === check) emit({ type: 'progress', payload: { checkId: started.checkId, stage } })
        },
        log
      })
    } catch (error) {
      log(`check failed: ${error instanceof Error ? error.message : 'unknown error'}`)
      outcome = errorOutcome()
    }

    let result: CheckResult
    try {
      // Anything a provider echoed, even inside a snippet, cannot carry a key out.
      const scrubbed = scrubSecrets(
        {
          checkId: started.checkId,
          claim: claim.text,
          source: claim.source,
          ...outcome,
          finishedAt: now().toISOString()
        },
        deps.secrets()
      )
      // `[redacted]` is longer than the shortest secret it replaces, so the explanation may have outgrown its limit.
      result =
        scrubbed.explanation.length > EXPLANATION_MAX_CHARS
          ? { ...scrubbed, explanation: cutAtWord(scrubbed.explanation, EXPLANATION_MAX_CHARS) }
          : scrubbed
    } catch (error) {
      // A dep that throws here must still end the check that `started` announced. Every part of this result was
      // made before the first event: the claim and its source as `started` showed them, the fixed error wording, and
      // its start time.
      log(`result could not be built: ${error instanceof Error ? error.message : 'unknown error'}`)
      result = {
        checkId: started.checkId,
        claim: started.claim,
        source: started.source,
        ...errorOutcome(),
        finishedAt: started.startedAt
      }
    } finally {
      // The service must not keep showing a check as running, whatever happened above.
      if (current === check) current = null
    }
    emit({ type: 'finished', payload: result })
    return result
  }

  return {
    run(claim) {
      assertConfirmedClaim(claim)

      // Everything that can throw runs before the running check is touched and before any event, so a dep that
      // throws here leaves the service exactly as it was. The claim is redacted as in `finished`, so the two match.
      const checkId = newId()
      const startedAt = now().toISOString()
      const shownClaim = redactSecrets(claim.text, deps.secrets())

      current?.controller.abort()
      const check: RunningCheck = { checkId, controller: new AbortController() }
      current = check
      const started: CheckStarted = { checkId, claim: shownClaim, source: claim.source, startedAt }
      emit({ type: 'started', payload: started })
      return execute(claim, started, check)
    },
    cancel(checkId) {
      if (current?.checkId === checkId) current.controller.abort(USER_CANCEL_REASON)
    },
    stop() {
      current?.controller.abort()
    },
    isRunning() {
      return current !== null
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
