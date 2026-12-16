import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { categoryOf } from '../../shared/category'
import { COPY, fillCopy } from '../../shared/copy'
import {
  STATUS_CLAIM_MAX_CHARS,
  STATUS_EXPLANATION_MAX_CHARS,
  shortenText,
  type ResultState
} from '../../shared/result'
import { getBridge } from '../bridge'
import { CategoryHeadline } from '../category/CategoryLabel'
import { closeWindowWithMotion } from '../motion'
import { referencesAsText } from './reference-links'
import './result.css'

const IDLE: ResultState = { phase: 'idle' }

function closeWindow(): void {
  closeWindowWithMotion()
}

function CloseButton(): React.JSX.Element {
  return (
    <button type="button" className="status-close" onClick={closeWindow}>
      {COPY.result.close}
    </button>
  )
}

/**
 * The small "check status" window: "Checking the evidence…", a failure, or "Result ready". Main
 * holds the one true state, so every check event only makes this view ask for it again; the
 * event payloads are never rendered. Everything shown is plain text from the state or from COPY.
 */
export function CheckStatusView(): React.JSX.Element {
  // null until the first answer: the page is then empty and busy.
  const [state, setState] = useState<ResultState | null>(null)
  const mountedRef = useRef(true)
  // Each request takes the next number; an answer to any but the latest is dropped.
  const requestRef = useRef(0)
  // The check that Cancel was pressed for. It is tied to the check's id, so a new check starts
  // with a live Cancel button again.
  const [cancelledId, setCancelledId] = useState<string | null>(null)
  // The card, and the height main was last told about, so a render that changes nothing sends nothing.
  const cardRef = useRef<HTMLElement>(null)
  const reportedHeightRef = useRef(0)

  const refresh = useCallback((): void => {
    if (!mountedRef.current) return
    const request = ++requestRef.current
    // A rejection keeps the last state; with no state yet it shows idle, so there is always a Close button.
    const settle = (next: ResultState | null): void => {
      if (!mountedRef.current || requestRef.current !== request) return
      setState((last) => next ?? last ?? IDLE)
    }
    // Called at once, not in a promise callback; the try also catches a missing bridge.
    try {
      getBridge()
        .getResultState()
        .then(settle, () => settle(null))
    } catch {
      settle(null)
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    let unsubscribers: Array<() => void> = []
    // Subscribe before the first request, so a check that starts in between is not missed.
    try {
      const bridge = getBridge()
      unsubscribers = [
        bridge.onCheckStarted(() => refresh()),
        bridge.onCheckProgress(() => refresh()),
        bridge.onCheckFinished(() => refresh())
      ]
    } catch {
      // No bridge outside Electron: the request below then shows the idle state.
    }
    refresh()
    return () => {
      mountedRef.current = false
      for (const unsubscribe of unsubscribers) unsubscribe()
    }
  }, [refresh])

  // After every render: the window is cut to the card, so no empty space is left under it. The card is as tall as
  // its content, whatever the window is; it scrolls only when main's maximum is smaller than that.
  useLayoutEffect(() => {
    const card = cardRef.current
    if (state === null || card === null) return
    const height = Math.ceil(card.scrollHeight)
    // A page with no layout measures 0: there is nothing to report.
    if (height <= 0 || height === reportedHeightRef.current) return
    reportedHeightRef.current = height
    const forget = (): void => {
      reportedHeightRef.current = 0
    }
    // Called at once, not in a promise callback; the try also catches a missing bridge.
    try {
      getBridge().setStatusHeight(height).then(undefined, forget)
    } catch {
      forget()
    }
  })

  const openAnalysis = (): void => {
    // Main opens the analysis window and closes this one; nothing is left to do on success.
    // Called at once, not in a promise callback; the try also catches a missing bridge.
    try {
      getBridge()
        .openAnalysis()
        .then(
          (result) => {
            if (!result.ok) refresh()
          },
          () => refresh()
        )
    } catch {
      refresh()
    }
  }

  if (state === null) {
    return <main className="status" aria-live="polite" aria-busy="true" ref={cardRef} />
  }

  if (state.phase === 'checking') {
    const checkId = state.started.checkId
    const cancelling = cancelledId === checkId
    const cancel = (): void => {
      if (cancelling) return
      setCancelledId(checkId)
      // Main ends the check and pushes the finished event; a failed request gives Cancel back.
      // Called at once, not in a promise callback; the try also catches a missing bridge.
      const giveBack = (): void => setCancelledId((id) => (id === checkId ? null : id))
      try {
        getBridge().cancelCheck(checkId).then(undefined, giveBack)
      } catch {
        giveBack()
      }
    }
    const stageText =
      state.stage === 'searching'
        ? COPY.check.progress.searching
        : state.stage === 'assessing'
          ? COPY.check.progress.assessing
          : COPY.result.checkingDetail
    return (
      <main className="status" aria-live="polite" ref={cardRef}>
        <h1>{COPY.result.checkingTitle}</h1>
        <p className="status-claim">{shortenText(state.started.claim, STATUS_CLAIM_MAX_CHARS)}</p>
        <p className="status-stage">{stageText}</p>
        <button type="button" className="status-cancel" onClick={cancel} disabled={cancelling}>
          {cancelling ? COPY.check.progress.cancelling : COPY.check.progress.cancel}
        </button>
        <div className="status-bar" role="progressbar" aria-label={COPY.result.progressLabel}>
          <span />
        </div>
      </main>
    )
  }

  if (state.phase === 'idle') {
    return (
      <main className="status" aria-live="polite" ref={cardRef}>
        <p>{COPY.result.noResult}</p>
        <CloseButton />
      </main>
    )
  }

  const { result } = state
  // null for every failure, which has no category label.
  const category = categoryOf(result)

  if (category === null) {
    return (
      <main className="status" aria-live="polite" ref={cardRef}>
        <h1>{COPY.result.failedTitle}</h1>
        <p role="alert">{result.explanation}</p>
        <CloseButton />
      </main>
    )
  }

  return (
    <main className="status" aria-live="polite" ref={cardRef}>
      <h1>{COPY.result.readyTitle}</h1>
      <CategoryHeadline category={category} level={2} />
      <p>
        {fillCopy(COPY.result.counts, {
          supporting: result.supporting.length,
          contradicting: result.contradicting.length
        })}
      </p>
      <p>
        {shortenText(
          referencesAsText(result.explanation, [...result.supporting, ...result.contradicting]),
          STATUS_EXPLANATION_MAX_CHARS
        )}
      </p>
      <div className="status-actions">
        <button type="button" className="status-open" onClick={openAnalysis}>
          {COPY.result.openAnalysis}
        </button>
        <CloseButton />
      </div>
    </main>
  )
}
