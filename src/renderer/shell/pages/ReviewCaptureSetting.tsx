import { useEffect, useId, useRef, useState } from 'react'
import { COPY } from '../../../shared/copy'
import type { EditableSettings } from '../../../shared/settings'
import { getBridge } from '../../bridge'
import './pages.css'

/**
 * The "Review capture before sending" toggle. The value comes from main and every answer replaces the
 * shown one, so the box never shows a value main did not report: it moves only when main answers, and a
 * failed save leaves the previous value in place.
 */
export function ReviewCaptureSetting(): React.JSX.Element {
  const [settings, setSettings] = useState<EditableSettings | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const mountedRef = useRef(true)
  const titleId = useId()
  const noteId = useId()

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

  const save = (checked: boolean): void => {
    if (saving) return
    setSaving(true)
    setSaveFailed(false)
    // Called from the handler itself, not a microtask later; a synchronous throw is a failed save.
    let call: Promise<EditableSettings>
    try {
      call = getBridge().updateSettings({ reviewCaptureBeforeSending: checked })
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

  return (
    <section className="settings-section review-capture" aria-labelledby={titleId}>
      <h2 className="review-capture-title" id={titleId}>
        {COPY.settings.reviewTitle}
      </h2>
      {loadFailed ? (
        <p className="review-capture-failure" role="alert">
          {COPY.settings.loadFailed}
        </p>
      ) : (
        <>
          <label className="review-capture-row">
            <input
              type="checkbox"
              className="review-capture-toggle"
              checked={settings?.reviewCaptureBeforeSending ?? false}
              disabled={settings === null || saving}
              aria-describedby={noteId}
              onChange={(event) => save(event.target.checked)}
            />
            {COPY.settings.reviewToggle}
          </label>
          <p className="review-capture-note" id={noteId}>
            {COPY.settings.reviewNote}
          </p>
        </>
      )}
      {saving ? (
        <p className="review-capture-saving" role="status">
          {COPY.settings.saving}
        </p>
      ) : null}
      {saveFailed ? (
        <p className="review-capture-failure" role="alert">
          {COPY.settings.saveFailed}
        </p>
      ) : null}
    </section>
  )
}
