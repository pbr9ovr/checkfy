import { useEffect, useState } from 'react'
import { COPY } from '../../shared/copy'
import type { ResultState } from '../../shared/result'
import { getBridge } from '../bridge'

/**
 * The strip above every page: while a check runs it shows the stage and a Cancel button. It draws only what
 * `getResultState` returns, read again on each check event, never the event itself. The live region is
 * always on the page, so a screen reader announces the strip when it fills. It shows no result, category or
 * number: the popup and the status window show those.
 */
export function CheckActivity(): React.JSX.Element {
  const [state, setState] = useState<ResultState | null>(null)
  // The check the Cancel was clicked for. A newer check has another id, so its button starts fresh.
  const [cancellingId, setCancellingId] = useState<string | null>(null)

  useEffect(() => {
    let mounted = true
    let latestRead = 0

    // Only the newest read counts, so a slow answer never replaces a later one.
    const refresh = (): void => {
      const read = ++latestRead
      // Promise.resolve().then also catches a synchronous throw from getBridge().
      Promise.resolve()
        .then(() => getBridge().getResultState())
        .then(
          (next) => {
            if (mounted && read === latestRead) setState(next)
          },
          () => {
            if (mounted && read === latestRead) setState(null)
          }
        )
    }

    refresh()
    let unsubscribe: Array<() => void> = []
    try {
      const bridge = getBridge()
      unsubscribe = [
        bridge.onCheckStarted(refresh),
        bridge.onCheckProgress(refresh),
        bridge.onCheckFinished(refresh)
      ]
    } catch {
      // Without a bridge there is nothing to show.
    }

    return () => {
      mounted = false
      for (const off of unsubscribe) off()
    }
  }, [])

  function cancel(checkId: string): void {
    setCancellingId(checkId)
    const giveBack = (): void => setCancellingId((current) => (current === checkId ? null : current))
    try {
      getBridge().cancelCheck(checkId).then(undefined, giveBack)
    } catch {
      giveBack()
    }
  }

  const checking = state !== null && state.phase === 'checking' ? state : null
  const cancelling = checking !== null && cancellingId === checking.started.checkId

  return (
    <div className="activity glass-card" aria-live="polite">
      {checking === null ? null : (
        <>
          <p className="activity-title">{COPY.result.checkingTitle}</p>
          <p className="activity-stage">
            {checking.stage === undefined ? COPY.result.checkingDetail : COPY.check.progress[checking.stage]}
          </p>
          <button
            type="button"
            className="page-secondary activity-cancel"
            disabled={cancelling}
            onClick={() => cancel(checking.started.checkId)}
          >
            {cancelling ? COPY.check.progress.cancelling : COPY.check.progress.cancel}
          </button>
        </>
      )}
    </div>
  )
}
