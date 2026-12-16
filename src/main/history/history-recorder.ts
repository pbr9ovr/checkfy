// Saves each finished check in History, when the person has History on. It is best effort: a save
// never changes the result the check returned or published, never delays it and never throws. It
// logs fixed text and a system error code, never a claim, a result or a path.

import type { CroppedCapture } from '../../shared/capture'
import { categoryOf } from '../../shared/category'
import type { CheckResult } from '../../shared/check'
import type { ClaimConfirmedHandler } from '../claim/claim-flow'
import type { ConfirmedClaim } from '../claim/confirmed-claim'
import { errorCode } from './atomic-file'
import type { HistoryStore } from './history-store'

export interface HistoryRecorder {
  /**
   * Queues a save for a result that carries a category, when History is on, and returns at once.
   * Failures, cancelled and replaced checks have no category and are never saved.
   */
  record(result: CheckResult, image: CroppedCapture | null): void
}

export interface HistoryRecorderDeps {
  store: Pick<HistoryStore, 'add'>
  /** Read when a check finishes, so turning History off during a check also covers that check. */
  enabled(): boolean
  /** Gets fixed text only. */
  log(message: string): void
}

/** The shape of a system error code. Anything else, such as free text, is logged as `unknown`. */
const LOGGABLE_CODE = /^[A-Z0-9_]{1,32}$/

export function createHistoryRecorder(deps: HistoryRecorderDeps): HistoryRecorder {
  /** A logger that fails must not break a check. */
  function logQuietly(message: string): void {
    try {
      deps.log(message)
    } catch {
      // Nothing is left to report the failure to.
    }
  }

  function isOn(): boolean {
    try {
      return deps.enabled()
    } catch {
      logQuietly('CHECKFY: History setting could not be read')
      return false
    }
  }

  function logSaveFailure(error: unknown): void {
    const code = errorCode(error)
    const shown = code !== undefined && LOGGABLE_CODE.test(code) ? code : 'unknown'
    logQuietly(`CHECKFY: History could not save a check (${shown})`)
  }

  return {
    record(result, image) {
      if (!isOn()) return
      if (categoryOf(result) === null) return
      try {
        // Called here, not on a later turn, so the save is queued before this returns.
        void Promise.resolve(deps.store.add({ result, image })).catch(logSaveFailure)
      } catch (error) {
        logSaveFailure(error)
      }
    }
  }
}

/**
 * The hand-off for a confirmed claim: it starts one check with the claim text only, and when the
 * check ends its result goes to History. The check service publishes `finished` before `run`
 * resolves, so the popup is already on its way when the save is queued. The save is not awaited.
 */
export function createCheckAndRecord(deps: {
  run(claim: ConfirmedClaim): Promise<CheckResult>
  recorder: HistoryRecorder
}): ClaimConfirmedHandler {
  return async (claim, { image }) => {
    const result = await deps.run(claim)
    deps.recorder.record(result, image)
  }
}
