import { useEffect, useRef, useState } from 'react'
import { CLAIM_MAX_LENGTH } from '../../../shared/claim'
import { COPY, fillCopy } from '../../../shared/copy'
import { URL_INPUT_MAX_LENGTH, isUrlClaimFailure, type UrlClaimResult } from '../../../shared/url-claim'
import { getBridge } from '../../bridge'
import { ShellPage } from '../ShellPage'

interface FoundHeadline {
  readonly headline: string
  readonly cut: boolean
}

/**
 * Check URL: paste a web address and open the headline of that page for review in its own window. Main
 * opens the page and the review; this page only shows the headline it was told and never confirms it. A
 * failure shows one fixed sentence, never a verdict or a category label.
 */
export function CheckUrlPage(): React.JSX.Element {
  const [address, setAddress] = useState('')
  const [pending, setPending] = useState(false)
  const [found, setFound] = useState<FoundHeadline | null>(null)
  const [error, setError] = useState('')
  // A second submit can arrive before React has re-rendered with `pending`, so the ref is the gate.
  const sendingRef = useRef(false)
  // The number of the request whose answer the page shows. Typing and leaving the page move it on, so an
  // answer for an address that is no longer in the field, or that arrives after the page is gone, is dropped.
  const requestRef = useRef(0)

  useEffect(() => {
    return () => {
      requestRef.current += 1
    }
  }, [])

  function showFailure(message: string): void {
    sendingRef.current = false
    setPending(false)
    setError(message)
  }

  function showAnswer(request: number, result: UrlClaimResult): void {
    if (request !== requestRef.current) return
    if (!result.ok) {
      showFailure(isUrlClaimFailure(result.reason) ? COPY.url.errors[result.reason] : COPY.url.failed)
      return
    }
    sendingRef.current = false
    setPending(false)
    setFound({ headline: result.headline, cut: result.cut })
  }

  function showRejection(request: number): void {
    if (request !== requestRef.current) return
    showFailure(COPY.url.failed)
  }

  function submit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (sendingRef.current || address.trim() === '') return

    sendingRef.current = true
    requestRef.current += 1
    const request = requestRef.current
    setPending(true)
    setError('')
    setFound(null)
    try {
      // The address goes on as typed: main trims it and decides whether it is a page CHECKFY may open.
      getBridge()
        .fetchUrlClaim(address)
        .then(
          (result) => showAnswer(request, result),
          () => showRejection(request)
        )
    } catch {
      showRejection(request)
    }
  }

  /**
   * New text is a new question. The request in flight keeps running in main, and a newer one replaces it
   * there, but its answer is no longer about this field, so the page lets go of it and is ready again.
   */
  function edit(value: string): void {
    requestRef.current += 1
    sendingRef.current = false
    setAddress(value)
    setPending(false)
    setError('')
    setFound(null)
  }

  function status(): string {
    if (pending) return COPY.url.fetching
    return found === null ? '' : COPY.url.opened
  }

  return (
    <ShellPage id="check-url">
      <p className="check-url-intro">{COPY.url.intro}</p>
      <form className="check-url-form" noValidate onSubmit={submit}>
        <label htmlFor="check-url-input">{COPY.url.label}</label>
        <input
          id="check-url-input"
          className="check-url-input"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          maxLength={URL_INPUT_MAX_LENGTH}
          placeholder={COPY.url.placeholder}
          aria-describedby="check-url-note"
          value={address}
          onChange={(event) => edit(event.target.value)}
        />
        <p id="check-url-note" className="check-url-note">
          {COPY.url.note}
        </p>
        <button
          type="submit"
          className="page-primary check-url-get"
          disabled={pending || address.trim() === ''}
        >
          {pending ? COPY.url.fetching : COPY.url.submit}
        </button>
      </form>
      <p role="status" className="check-url-status">
        {status()}
      </p>
      {found === null ? null : (
        <>
          <figure className="check-url-found">
            <figcaption>{COPY.url.headlineLabel}</figcaption>
            <blockquote className="check-url-headline">{found.headline}</blockquote>
          </figure>
          {found.cut ? (
            <p className="check-url-cut">{fillCopy(COPY.url.cutNote, { max: CLAIM_MAX_LENGTH })}</p>
          ) : null}
        </>
      )}
      <p role="alert" className="check-url-error">
        {error}
      </p>
    </ShellPage>
  )
}
