import { useCallback, useEffect, useRef, useState } from 'react'
import type { FocusEvent } from 'react'
import { categoryOf, type EvidenceCategory } from '../../shared/category'
import type { CheckResult } from '../../shared/check'
import { COPY } from '../../shared/copy'
import {
  POPUP_AUTO_CLOSE_MS,
  POPUP_EXPLANATION_MAX_CHARS,
  firstSentence,
  shortenText,
  sourceCountLine,
  type ResultState
} from '../../shared/result'
import { getBridge } from '../bridge'
import { CategoryHeadline } from '../category/CategoryLabel'
import { closeWindowWithMotion } from '../motion'
import { referencesAsText } from './reference-links'
import './popup.css'

interface Shown {
  result: CheckResult
  category: EvidenceCategory
}

function closeWindow(): void {
  closeWindowWithMotion()
}

/**
 * Counts `POPUP_AUTO_CLOSE_MS` from when `active` turns true and then closes the window. The count
 * waits while the pointer or the keyboard focus is inside the popup and goes on with the time left
 * when neither is. The returned handlers go on the popup's root element.
 */
function useAutoClose(active: boolean): {
  onPointerEnter(): void
  onPointerLeave(): void
  onFocus(): void
  onBlur(event: FocusEvent<HTMLElement>): void
} {
  const left = useRef(POPUP_AUTO_CLOSE_MS)
  // Set only while the timer runs.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startedAt = useRef(0)
  const held = useRef({ pointer: false, focus: false })

  const hold = useCallback((): void => {
    if (timer.current === null) return
    clearTimeout(timer.current)
    timer.current = null
    left.current = Math.max(0, left.current - (Date.now() - startedAt.current))
  }, [])

  const settle = useCallback((): void => {
    if (held.current.pointer || held.current.focus) {
      hold()
      return
    }
    if (timer.current !== null) return
    startedAt.current = Date.now()
    timer.current = setTimeout(() => {
      timer.current = null
      closeWindow()
    }, left.current)
  }, [hold])

  useEffect(() => {
    if (!active) return undefined
    settle()
    return hold
  }, [active, settle, hold])

  return {
    onPointerEnter() {
      held.current.pointer = true
      settle()
    },
    onPointerLeave() {
      held.current.pointer = false
      settle()
    },
    onFocus() {
      held.current.focus = true
      settle()
    },
    onBlur(event) {
      // Focus moving to another element of the popup is still focus inside it.
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
      held.current.focus = false
      settle()
    }
  }
}

/**
 * The result popup: the category label, the source counts, one sentence of the explanation and two
 * buttons, in a frameless window that main shows without focus. Main closes the popup when a new
 * check starts, so the state is read once and no event is followed. With nothing to show (a failure,
 * no finished check, no bridge) the window closes at once and nothing is drawn.
 */
export function ResultPopup(): React.JSX.Element {
  // null until the first answer: the page is then empty and busy.
  const [shown, setShown] = useState<Shown | 'nothing' | null>(null)
  const autoClose = useAutoClose(typeof shown === 'object' && shown !== null)

  useEffect(() => {
    let mounted = true
    const settle = (state: ResultState | null): void => {
      if (!mounted) return
      const category = state?.phase === 'finished' ? categoryOf(state.result) : null
      if (state?.phase === 'finished' && category !== null) {
        setShown({ result: state.result, category })
        return
      }
      setShown('nothing')
      window.close()
    }
    // Called at once, not in a promise callback; the try also catches a missing bridge.
    try {
      getBridge()
        .getResultState()
        .then(settle, () => settle(null))
    } catch {
      settle(null)
    }
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeWindow()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  if (shown === null) {
    return <div className="popup" aria-busy="true" />
  }
  if (shown === 'nothing') {
    return <></>
  }

  const { result, category } = shown

  const openAnalysis = (): void => {
    // Main opens the analysis window and closes this one; nothing is left to do on success.
    // Called at once, not in a promise callback; the try also catches a missing bridge.
    try {
      getBridge()
        .openAnalysis()
        .then(
          (answer) => {
            if (!answer.ok) closeWindow()
          },
          () => closeWindow()
        )
    } catch {
      closeWindow()
    }
  }

  return (
    <div
      className="popup"
      role="dialog"
      aria-modal="false"
      aria-labelledby="popup-mark popup-category"
      aria-describedby="popup-explanation"
      {...autoClose}
    >
      <header className="popup-header">
        <span id="popup-mark" className="popup-mark">
          {COPY.app.name}
        </span>
        <button
          type="button"
          className="popup-close"
          aria-label={COPY.popup.closeLabel}
          onClick={closeWindow}
        >
          {COPY.popup.closeGlyph}
        </button>
      </header>
      <CategoryHeadline category={category} level={1} id="popup-category" />
      <p className="popup-count">{sourceCountLine('supporting', result.supporting.length)}</p>
      <p className="popup-count">{sourceCountLine('contradicting', result.contradicting.length)}</p>
      <p id="popup-explanation" className="popup-explanation">
        {shortenText(
          firstSentence(referencesAsText(result.explanation, [...result.supporting, ...result.contradicting])),
          POPUP_EXPLANATION_MAX_CHARS
        )}
      </p>
      <div className="popup-actions">
        <button type="button" className="popup-open" onClick={openAnalysis}>
          {COPY.popup.openAnalysis}
        </button>
        <button type="button" className="popup-dismiss" onClick={closeWindow}>
          {COPY.popup.dismiss}
        </button>
      </div>
    </div>
  )
}
