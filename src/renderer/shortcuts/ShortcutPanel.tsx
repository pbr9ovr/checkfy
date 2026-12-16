import { useEffect, useId, useRef, useState } from 'react'
import { COPY, fillCopy } from '../../shared/copy'
import type { ShortcutBindingStatus, ShortcutFailureReason, ShortcutStatus } from '../../shared/shortcuts'
import { getBridge } from '../bridge'
import './shortcuts.css'

const FAILURE_COPY: Record<ShortcutFailureReason, string> = {
  'in-use': COPY.shortcuts.failedInUse,
  'windows-setting': COPY.shortcuts.failedWindowsSetting,
  error: COPY.shortcuts.failedError
}

/** The state of one binding. Only `active` ever reads as ready; a failure is an alert with its reason. */
function StateText({
  binding,
  label
}: {
  binding: ShortcutBindingStatus
  label: string
}): React.JSX.Element {
  if (binding.state === 'active') {
    return <span className="shortcut-state-active">{COPY.shortcuts.stateActive}</span>
  }
  if (binding.state === 'off') {
    return <span className="shortcut-state-off">{COPY.shortcuts.stateOff}</span>
  }
  const template = FAILURE_COPY[binding.reason ?? 'error']
  return (
    <p className="shortcut-failure" role="alert">
      {fillCopy(template, { shortcut: label })}
    </p>
  )
}

/**
 * Shows whether Ctrl+Shift+F9 and the optional Print Screen shortcut really work, the Print Screen
 * choice, and a Try again button for any failure. The status comes from main; this panel never
 * guesses a state, so a failed binding is never shown as ready.
 */
export function ShortcutPanel(): React.JSX.Element {
  const [status, setStatus] = useState<ShortcutStatus | null>(null)
  const [applying, setApplying] = useState(false)
  const mountedRef = useRef(true)
  const titleId = useId()

  useEffect(() => {
    mountedRef.current = true
    // Promise.resolve().then also catches a synchronous throw from getBridge().
    Promise.resolve()
      .then(() => getBridge().getShortcutStatus())
      .then(
        (initial) => {
          if (mountedRef.current) setStatus(initial)
        },
        () => {
          // Only the title and the how-to text show: the status is not something to guess.
        }
      )
    return () => {
      mountedRef.current = false
    }
  }, [])

  const apply = (printScreen: boolean): void => {
    setApplying(true)
    Promise.resolve()
      .then(() => getBridge().applyShortcuts({ printScreen }))
      .then(
        (next) => {
          if (mountedRef.current) setStatus(next)
        },
        () => {
          // The previous status stays: it is the last one main reported.
        }
      )
      .then(() => {
        if (mountedRef.current) setApplying(false)
      })
  }

  const anyFailed =
    status !== null && (status.primary.state === 'failed' || status.printScreen.state === 'failed')

  return (
    <section className="shortcuts" aria-labelledby={titleId}>
      <h2 className="shortcuts-title" id={titleId}>
        {COPY.shortcuts.title}
      </h2>
      <p className="shortcuts-how-to">{COPY.shortcuts.howTo}</p>
      {status === null ? null : (
        <>
          <div className="shortcut-row">
            <span className="shortcut-label">{COPY.shortcuts.primaryLabel}</span>
            <StateText binding={status.primary} label={COPY.shortcuts.primaryLabel} />
          </div>
          <div className="shortcut-row">
            <label className="shortcut-toggle">
              <input
                type="checkbox"
                checked={status.printScreen.requested}
                disabled={applying}
                onChange={(event) => apply(event.target.checked)}
              />
              {COPY.shortcuts.printScreenToggle}
            </label>
            {status.printScreen.requested ? (
              <StateText binding={status.printScreen} label={COPY.shortcuts.printScreenLabel} />
            ) : null}
          </div>
          {anyFailed || applying ? (
            <div className="shortcuts-actions">
              {anyFailed ? (
                <button
                  className="shortcuts-retry"
                  type="button"
                  disabled={applying}
                  onClick={() => apply(status.printScreen.requested)}
                >
                  {COPY.shortcuts.retry}
                </button>
              ) : null}
              {applying ? (
                <p className="shortcuts-applying" role="status">
                  {COPY.shortcuts.applying}
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}
