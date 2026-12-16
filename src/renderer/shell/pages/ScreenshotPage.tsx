import { useRef, useState } from 'react'
import { COPY } from '../../../shared/copy'
import { getBridge } from '../../bridge'
import { ShellPage } from '../ShellPage'
import { useShortcutStatus } from '../useShortcutStatus'

/**
 * Screenshot: starts the same capture as Ctrl+Shift+F9. Main hides this window while the user selects, so
 * the page only shows that the start is pending and, when it cannot start, a plain message. A capture that
 * fails later in main shows its own native box.
 */
export function ScreenshotPage(): React.JSX.Element {
  const shortcut = useShortcutStatus()
  const [starting, setStarting] = useState(false)
  const [failed, setFailed] = useState(false)
  // A second click can arrive before React has re-rendered with `starting`, so the ref is the gate.
  const startingRef = useRef(false)

  function start(): void {
    if (startingRef.current) return
    startingRef.current = true
    setStarting(true)
    setFailed(false)
    const end = (ok: boolean): void => {
      startingRef.current = false
      setStarting(false)
      setFailed(!ok)
    }
    try {
      getBridge()
        .startCapture()
        .then(
          () => end(true),
          () => end(false)
        )
    } catch {
      end(false)
    }
  }

  return (
    <ShellPage id="screenshot">
      <p className="screenshot-intro">{COPY.screenshot.intro}</p>
      <button type="button" className="page-primary screenshot-start" disabled={starting} onClick={start}>
        {starting ? COPY.screenshot.starting : COPY.screenshot.start}
      </button>
      {failed ? (
        <p role="alert" className="screenshot-error">
          {COPY.screenshot.failed}
        </p>
      ) : null}
      {shortcut !== null && shortcut.primary.state === 'active' ? (
        <p className="screenshot-tip">{COPY.screenshot.shortcutTip}</p>
      ) : null}
    </ShellPage>
  )
}
