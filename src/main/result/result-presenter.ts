// Decides which window follows each check event. Pure logic over injected collaborators, so it has no
// Electron import: the result popup, the check status window and the analysis window are handed in by
// the wiring in `src/main/index.ts`.

import type { OpenAnalysisResult } from '../../shared/result'
import { isCheckFailure } from '../../shared/result'
import type { CheckEvent } from '../check/check-service'
import type { LatestResult } from './latest-result'

export interface ResultPresenterDeps {
  latest: LatestResult
  popup: { show(): void; close(): void }
  status: { show(): void; close(): void }
  analysis: { open(): void; close(): void }
}

export interface ResultPresenter {
  /** The listener for the check service's events. */
  handle(event: CheckEvent): void
  /** Opens the analysis window when the latest check finished with a result; otherwise `no-result`. */
  openAnalysis(): OpenAnalysisResult
  /** Closes the popup and ignores every later event (the app is quitting). */
  dispose(): void
}

export function createResultPresenter(deps: ResultPresenterDeps): ResultPresenter {
  const { latest, popup, status, analysis } = deps
  let disposed = false

  function openAnalysis(): OpenAnalysisResult {
    if (disposed) return { ok: false, reason: 'no-result' }
    // A failure has no analysis to show: the status view already says what went wrong.
    const state = latest.get()
    if (state.phase !== 'finished' || isCheckFailure(state.result.status)) {
      return { ok: false, reason: 'no-result' }
    }
    analysis.open()
    status.close()
    popup.close()
    return { ok: true }
  }

  return {
    handle(event) {
      if (disposed) return
      // The stage is shown by the open status window, which reads it again on its own: nothing opens or closes.
      if (event.type === 'progress') {
        latest.apply(event)
        return
      }
      if (event.type === 'started') {
        latest.apply(event)
        // Every new check closes the popup, so an open popup always belongs to the latest result.
        popup.close()
        analysis.close()
        status.show()
        return
      }

      if (!latest.apply(event)) return
      const result = event.payload
      // A cancelled check follows a newer check, a quit or the user's Cancel in the open status window, which
      // reads the new state on its own: there is nothing new to show.
      if (result.status === 'cancelled') return

      // A failure shows in the status window, which is opened again when the user closed it during the
      // check, so the outcome is not missed. Every other result goes to the popup.
      if (isCheckFailure(result.status)) {
        status.show()
        return
      }
      status.close()
      popup.show()
    },

    openAnalysis,

    dispose() {
      if (disposed) return
      disposed = true
      popup.close()
    }
  }
}
