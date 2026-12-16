// Decides which window or toast follows each check event. Pure logic over injected collaborators,
// so it has no Electron import: the toast, the check status window and the analysis window are
// handed in by the wiring in `src/main/index.ts`.

import type { OpenAnalysisResult } from '../../shared/result'
import { isCheckFailure } from '../../shared/result'
import type { CheckEvent } from '../check/check-service'
import type { LatestResult } from './latest-result'
import type { ToastContent } from './toast-content'
import { buildToastContent } from './toast-content'

export interface ResultPresenterDeps {
  latest: LatestResult
  toasts: { show(content: ToastContent, onClick: () => void): boolean; closeCurrent(): void }
  status: { show(): void; close(): void }
  analysis: { open(): void; close(): void }
}

export interface ResultPresenter {
  /** The listener for the check service's events. */
  handle(event: CheckEvent): void
  /** Opens the analysis window when the latest check finished with a result; otherwise `no-result`. */
  openAnalysis(): OpenAnalysisResult
  /** Closes the current toast and ignores every later event (the app is quitting). */
  dispose(): void
}

export function createResultPresenter(deps: ResultPresenterDeps): ResultPresenter {
  const { latest, toasts, status, analysis } = deps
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
    return { ok: true }
  }

  // A toast of an older check can still be on screen or in the action centre. Nothing of that
  // check is kept, so a click on it shows the status of the current check instead.
  function toastClicked(checkId: string): void {
    if (disposed) return
    const state = latest.get()
    if (state.phase === 'finished' && state.result.checkId === checkId) {
      openAnalysis()
      return
    }
    status.show()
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
        toasts.closeCurrent()
        analysis.close()
        status.show()
        return
      }

      if (!latest.apply(event)) return
      const result = event.payload
      // A cancelled check follows a newer check, a quit or the user's Cancel in the open status window, which
      // reads the new state on its own: there is nothing new to show.
      if (result.status === 'cancelled') return

      // Re-opens the window when the user closed it during the check, so the outcome is not missed.
      status.show()
      if (!isCheckFailure(result.status)) {
        toasts.show(buildToastContent(result), () => toastClicked(result.checkId))
      }
    },

    openAnalysis,

    dispose() {
      if (disposed) return
      disposed = true
      toasts.closeCurrent()
    }
  }
}
