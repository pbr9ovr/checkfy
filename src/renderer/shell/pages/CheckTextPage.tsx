import { useRef, useState } from 'react'
import { CLAIM_MAX_LENGTH, checkClaimText, type ClaimTextProblem } from '../../../shared/claim'
import { COPY, fillCopy } from '../../../shared/copy'
import { getBridge } from '../../bridge'
import { ShellPage } from '../ShellPage'

function refusalText(reason: ClaimTextProblem): string {
  return reason === 'empty'
    ? COPY.claim.emptyError
    : fillCopy(COPY.claim.tooLongError, { max: CLAIM_MAX_LENGTH })
}

/**
 * Check Text: type or paste one claim and open its review in its own window. The text stays in this page
 * until the user selects Check claim in that window; this page sends it nowhere else and never confirms it.
 */
export function CheckTextPage(): React.JSX.Element {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // A second submit can arrive before React has re-rendered with `sending`, so the ref is the gate.
  const sendingRef = useRef(false)

  function showFailure(message: string): void {
    sendingRef.current = false
    setSending(false)
    setStatus(null)
    setError(message)
  }

  function submit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (sendingRef.current || !checkClaimText(text).ok) return

    sendingRef.current = true
    setSending(true)
    setError(null)
    setStatus(COPY.checkText.opening)
    try {
      getBridge()
        .reviewTextClaim(text)
        .then(
          (result) => {
            if (!result.ok) {
              showFailure(refusalText(result.reason))
              return
            }
            sendingRef.current = false
            setSending(false)
            setStatus(COPY.checkText.opened)
          },
          () => showFailure(COPY.checkText.failed)
        )
    } catch {
      showFailure(COPY.checkText.failed)
    }
  }

  return (
    <ShellPage id="check-text">
      <p className="check-text-intro">{COPY.checkText.intro}</p>
      <form className="check-text-form" onSubmit={submit}>
        <label htmlFor="check-text-input">{COPY.checkText.label}</label>
        <textarea
          id="check-text-input"
          className="check-text-input"
          value={text}
          maxLength={CLAIM_MAX_LENGTH}
          spellCheck={false}
          rows={8}
          onChange={(event) => {
            setText(event.target.value)
            setStatus(null)
            setError(null)
          }}
        />
        {text.length >= CLAIM_MAX_LENGTH ? (
          <p className="check-text-limit">
            {fillCopy(COPY.checkText.limitNote, { max: CLAIM_MAX_LENGTH })}
          </p>
        ) : null}
        <button
          type="submit"
          className="page-primary check-text-review"
          disabled={sending || !checkClaimText(text).ok}
        >
          {COPY.checkText.review}
        </button>
        {status === null ? null : (
          <p role="status" className="check-text-status">
            {status}
          </p>
        )}
        {error === null ? null : (
          <p role="alert" className="check-text-error">
            {error}
          </p>
        )}
      </form>
    </ShellPage>
  )
}
