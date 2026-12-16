import { useEffect, useRef, useState } from 'react'
import {
  CLAIM_MAX_LENGTH,
  checkClaimText,
  type ClaimDraft,
  type ConfirmClaimResult
} from '../../shared/claim'
import { COPY, fillCopy } from '../../shared/copy'
import { getBridge } from '../bridge'
import './claim.css'

type Phase = 'loading' | 'editing' | 'submitting' | 'done' | 'gone'

type ConfirmRefusal = Extract<ConfirmClaimResult, { ok: false }>['reason']

function refusalMessage(reason: ConfirmRefusal): string {
  switch (reason) {
    case 'empty':
      return COPY.claim.emptyError
    case 'too-long':
      return fillCopy(COPY.claim.tooLongError, { max: CLAIM_MAX_LENGTH })
    case 'not-ready':
      return COPY.claim.reading
    case 'no-draft':
      return COPY.claim.expired
  }
}

/**
 * The "Review the claim" window: the captured image when there is one, the claim text in an editable
 * box, and Check claim or Cancel. The claim may start as a screenshot, typed text or a link. The text
 * goes nowhere but `confirmClaim`; this component makes no network request and never logs what is typed.
 */
export function ClaimReview(): React.JSX.Element {
  const [phase, setPhaseState] = useState<Phase>('loading')
  const [text, setText] = useState('')
  const [draft, setDraft] = useState<ClaimDraft | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [error, setError] = useState<ConfirmRefusal | null>(null)
  // The phase and a pending confirm are read by handlers before React has re-rendered, so they
  // live in refs too: the Escape handler needs the current phase, and a second click must see
  // that the first one is already in flight.
  const phaseRef = useRef<Phase>('loading')
  const confirmingRef = useRef(false)

  const setPhase = (next: Phase): void => {
    phaseRef.current = next
    setPhaseState(next)
  }

  useEffect(() => {
    let mounted = true
    let url: string | null = null
    // Promise.resolve().then also catches a synchronous throw from getBridge().
    Promise.resolve()
      .then(() => getBridge().getClaimDraft())
      .then((result) => {
        if (!mounted) return
        if (!result.ok) {
          setPhase('gone')
          return
        }
        // A text claim, or a capture whose preview is off, comes without an image.
        const { image } = result.draft
        if (image !== null) {
          // The bytes arrive by IPC structured clone, so they sit in a plain ArrayBuffer, never a shared one;
          // the cast lets Blob take them without a copy of the whole image.
          const png = image.png as Uint8Array<ArrayBuffer>
          url = URL.createObjectURL(new Blob([png], { type: 'image/png' }))
        }
        setDraft(result.draft)
        setText(result.draft.text)
        setImageUrl(url)
        setPhase('editing')
      })
      .catch(() => {
        if (mounted) setPhase('gone')
      })
    return () => {
      mounted = false
      if (url !== null) URL.revokeObjectURL(url)
    }
  }, [])

  const cancel = (): void => {
    // Called at once, not in a promise callback; the try also catches a missing bridge.
    try {
      getBridge()
        .cancelClaim()
        .catch(() => {
          // Main closes the window on its own when it cannot be reached from here.
        })
    } catch {
      // No bridge outside Electron: nothing to cancel.
    }
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || phaseRef.current === 'done') return
      cancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const canConfirm = phase === 'editing' && checkClaimText(text).ok

  const onSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (confirmingRef.current || phaseRef.current !== 'editing' || !checkClaimText(text).ok) return

    confirmingRef.current = true
    setPhase('submitting')
    const gone = (): void => {
      confirmingRef.current = false
      setPhase('gone')
    }
    // Called at once, not in a promise callback; a missing bridge or a rejection ends the review.
    try {
      // The raw text is sent; main trims it.
      getBridge()
        .confirmClaim(text)
        .then((result) => {
          if (result.ok) {
            // Main closes this window; the controls stay disabled until then.
            setPhase('done')
          } else if (result.reason === 'no-draft') {
            gone()
          } else {
            confirmingRef.current = false
            setError(result.reason)
            setPhase('editing')
          }
        }, gone)
    } catch {
      gone()
    }
  }

  const onTextChange = (event: React.ChangeEvent<HTMLTextAreaElement>): void => {
    setText(event.target.value)
    setError(null)
  }

  const cancelButton = (
    <button
      type="button"
      className="claim-cancel"
      disabled={phase === 'submitting' || phase === 'done'}
      onClick={cancel}
    >
      {COPY.claim.cancel}
    </button>
  )

  let body: React.JSX.Element
  if (phase === 'loading') {
    body = (
      <>
        <p role="status" className="claim-reading">
          {COPY.claim.reading}
        </p>
        <div className="claim-actions">{cancelButton}</div>
      </>
    )
  } else if (phase === 'gone') {
    body = (
      <>
        <p role="alert" className="claim-error">
          {COPY.claim.expired}
        </p>
        <div className="claim-actions">{cancelButton}</div>
      </>
    )
  } else {
    body = (
      <form className="claim-form" onSubmit={onSubmit}>
        {imageUrl === null ? null : (
          <img className="claim-image" src={imageUrl} alt={COPY.claim.imageAlt} />
        )}
        <label htmlFor="claim-text">{COPY.claim.textLabel}</label>
        <textarea
          id="claim-text"
          className="claim-text"
          value={text}
          maxLength={CLAIM_MAX_LENGTH}
          spellCheck={false}
          autoFocus
          rows={6}
          aria-describedby="claim-notes"
          disabled={phase !== 'editing'}
          onChange={onTextChange}
        />
        <div id="claim-notes">
          {draft?.source === 'screenshot' && draft.image === null ? (
            <p className="claim-note">{COPY.claim.previewOff}</p>
          ) : null}
          {draft?.ocr === 'empty' ? <p className="claim-note">{COPY.claim.noText}</p> : null}
          {draft?.ocr === 'failed' ? <p className="claim-note">{COPY.claim.unreadable}</p> : null}
          {draft?.truncated === true ? (
            <p className="claim-note">
              {fillCopy(COPY.claim.truncated, { max: CLAIM_MAX_LENGTH })}
            </p>
          ) : null}
        </div>
        {error === null ? null : (
          <p role="alert" className="claim-error">
            {refusalMessage(error)}
          </p>
        )}
        <div className="claim-actions">
          {cancelButton}
          <button type="submit" className="claim-confirm" disabled={!canConfirm}>
            {COPY.claim.confirm}
          </button>
        </div>
      </form>
    )
  }

  return (
    <main className="claim" aria-labelledby="claim-title">
      <h1 id="claim-title" className="claim-title">
        {COPY.claim.title}
      </h1>
      <p className="claim-intro">{COPY.claim.intro}</p>
      {body}
    </main>
  )
}
