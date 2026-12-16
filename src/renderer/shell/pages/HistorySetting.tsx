import { useEffect, useRef, useState } from 'react'
import { COPY } from '../../../shared/copy'
import type { HistoryActionResult } from '../../../shared/history'
import type { EditableSettings } from '../../../shared/settings'
import { getBridge } from '../../bridge'
import './pages.css'

const TITLE_ID = 'history-setting-title'
const NOTE_ID = 'history-setting-note'

/**
 * The History block of Settings: the "Save checks in History" toggle, a note on what is saved and
 * where, and Clear all behind a question. The toggle follows `ReviewCaptureSetting`: its value comes
 * from main and moves only when main answers, and a failed save leaves the previous value in place.
 * Clear all does not depend on the settings, so it works when they could not be loaded.
 */
export function HistorySetting(): React.JSX.Element {
  const [settings, setSettings] = useState<EditableSettings | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [asking, setAsking] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [cleared, setCleared] = useState(false)
  const [clearFailed, setClearFailed] = useState(false)
  const mountedRef = useRef(true)
  const clearButtonRef = useRef<HTMLButtonElement>(null)
  const cancelButtonRef = useRef<HTMLButtonElement>(null)
  // Set when the question closes, so the focus goes back to Clear all once that button is rendered again.
  const returnFocusRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    // Promise.resolve().then also catches a synchronous throw from getBridge().
    Promise.resolve()
      .then(() => getBridge().getSettings())
      .then(
        (initial) => {
          if (mountedRef.current) setSettings(initial)
        },
        () => {
          if (mountedRef.current) setLoadFailed(true)
        }
      )
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (asking) {
      cancelButtonRef.current?.focus()
    } else if (returnFocusRef.current) {
      returnFocusRef.current = false
      clearButtonRef.current?.focus()
    }
  }, [asking])

  const save = (checked: boolean): void => {
    if (saving) return
    setSaving(true)
    setSaveFailed(false)
    // Called from the handler itself, not a microtask later; a synchronous throw is a failed save.
    let call: Promise<EditableSettings>
    try {
      call = getBridge().updateSettings({ historyEnabled: checked })
    } catch (error) {
      call = Promise.reject(error)
    }
    call
      .then(
        (next) => {
          if (mountedRef.current) setSettings(next)
        },
        () => {
          if (mountedRef.current) setSaveFailed(true)
        }
      )
      .then(() => {
        if (mountedRef.current) setSaving(false)
      })
  }

  const openQuestion = (): void => {
    setCleared(false)
    setClearFailed(false)
    setAsking(true)
  }

  const closeQuestion = (): void => {
    if (clearing) return
    returnFocusRef.current = true
    setAsking(false)
  }

  const clearAll = (): void => {
    if (clearing) return
    setClearing(true)
    // Called from the handler itself, not a microtask later; a synchronous throw is a failed clear.
    let call: Promise<HistoryActionResult>
    try {
      call = getBridge().clearHistory()
    } catch (error) {
      call = Promise.reject(error)
    }
    call
      .then(
        (result) => {
          if (!mountedRef.current) return
          if (result.ok) setCleared(true)
          else setClearFailed(true)
        },
        () => {
          if (mountedRef.current) setClearFailed(true)
        }
      )
      .then(() => {
        if (!mountedRef.current) return
        setClearing(false)
        returnFocusRef.current = true
        setAsking(false)
      })
  }

  return (
    <section className="settings-section history-setting" aria-labelledby={TITLE_ID}>
      <h2 className="history-setting-title" id={TITLE_ID}>
        {COPY.history.settingsTitle}
      </h2>
      {loadFailed ? (
        <p className="history-setting-failure history-load-failure" role="alert">
          {COPY.settings.loadFailed}
        </p>
      ) : (
        <label className="history-setting-row">
          <input
            type="checkbox"
            className="history-toggle"
            checked={settings?.historyEnabled ?? false}
            disabled={settings === null || saving}
            aria-describedby={NOTE_ID}
            onChange={(event) => save(event.target.checked)}
          />
          {COPY.history.toggle}
        </label>
      )}
      <p className="history-setting-note" id={NOTE_ID}>
        {COPY.history.settingsNote}
      </p>
      {saving ? (
        <p className="history-setting-saving" role="status">
          {COPY.settings.saving}
        </p>
      ) : null}
      {saveFailed ? (
        <p className="history-setting-failure history-save-failure" role="alert">
          {COPY.settings.saveFailed}
        </p>
      ) : null}
      <div className="history-clear-area">
        {asking ? (
          <div
            className="history-clear-ask"
            onKeyDown={(event) => {
              if (event.key === 'Escape') closeQuestion()
            }}
          >
            <p className="history-clear-question">{COPY.history.clearQuestion}</p>
            <div className="history-clear-buttons">
              <button
                type="button"
                className="page-primary history-clear-confirm"
                disabled={clearing}
                onClick={clearAll}
              >
                {COPY.history.clearConfirm}
              </button>
              <button
                type="button"
                className="page-secondary history-clear-cancel"
                ref={cancelButtonRef}
                disabled={clearing}
                onClick={closeQuestion}
              >
                {COPY.history.clearCancel}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="page-secondary history-clear"
            ref={clearButtonRef}
            onClick={openQuestion}
          >
            {COPY.history.clearAll}
          </button>
        )}
        {cleared ? (
          <p className="history-setting-saving history-cleared" role="status">
            {COPY.history.cleared}
          </p>
        ) : null}
        {clearFailed ? (
          <p className="history-setting-failure history-clear-failure" role="alert">
            {COPY.history.clearFailed}
          </p>
        ) : null}
      </div>
    </section>
  )
}
