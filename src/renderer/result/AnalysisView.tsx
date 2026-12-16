import { useEffect, useRef, useState } from 'react'
import { categoryOf } from '../../shared/category'
import type { Citation, CheckResult } from '../../shared/check'
import { COPY, fillCopy } from '../../shared/copy'
import { isOpenableUrl } from '../../shared/links'
import { getBridge } from '../bridge'
import { CategoryHeadline } from '../category/CategoryLabel'
import './result.css'

type Loaded = { kind: 'loading' } | { kind: 'none' } | { kind: 'finished'; result: CheckResult }

type OpenCitation = (event: React.MouseEvent<HTMLAnchorElement>, url: string) => void

function reasoningParagraphs(reasoning: string): string[] {
  return reasoning
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== '')
}

function CitationItem(props: { citation: Citation; onOpen: OpenCitation }): React.JSX.Element {
  const { citation, onOpen } = props
  return (
    <li className="citation" data-citation-id={citation.id}>
      {isOpenableUrl(citation.url) ? (
        <a
          className="citation-title"
          href={citation.url}
          aria-describedby="opens-in-browser"
          onClick={(event) => onOpen(event, citation.url)}
          onAuxClick={(event) => onOpen(event, citation.url)}
        >
          {citation.title}
        </a>
      ) : (
        <span className="citation-title">{citation.title}</span>
      )}
      <p className="citation-url">{citation.url}</p>
      {citation.snippet !== '' && <p className="citation-snippet">{citation.snippet}</p>}
      <span className="citation-id">{`[${citation.id}]`}</span>
    </li>
  )
}

function Side(props: {
  kind: 'supporting' | 'contradicting'
  citations: readonly Citation[]
  onOpen: OpenCitation
}): React.JSX.Element {
  const { kind, citations, onOpen } = props
  const supporting = kind === 'supporting'
  const headingId = `${kind}-heading`
  const headingCopy = supporting ? COPY.result.supportingHeading : COPY.result.contradictingHeading
  const emptyCopy = supporting ? COPY.result.noSupporting : COPY.result.noContradicting
  return (
    <section className={`analysis-side analysis-${kind}`} aria-labelledby={headingId}>
      <h2 id={headingId}>{fillCopy(headingCopy, { count: citations.length })}</h2>
      {citations.length === 0 ? (
        <p className="citations-empty">{emptyCopy}</p>
      ) : (
        <ol className="citations">
          {citations.map((citation) => (
            <CitationItem key={citation.id} citation={citation} onOpen={onOpen} />
          ))}
        </ol>
      )}
    </section>
  )
}

/**
 * The "Full analysis" window: the latest check result, with its citations as links that open in
 * the default browser through the main process. The result is read once, on mount: main closes
 * this window when a new check starts, so there is nothing to subscribe to. Everything from the
 * result is rendered as text, never as markup.
 */
export function AnalysisView(): React.JSX.Element {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' })
  const [linkFailed, setLinkFailed] = useState(false)
  const mountedRef = useRef(true)
  // Only the outcome of the latest click may show or clear the link message.
  const clickRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    // Promise.resolve().then also catches a synchronous throw from getBridge().
    Promise.resolve()
      .then(() => getBridge().getResultState())
      .then((state) => {
        if (!mountedRef.current) return
        setLoaded(
          state.phase === 'finished' ? { kind: 'finished', result: state.result } : { kind: 'none' }
        )
      })
      .catch(() => {
        if (mountedRef.current) setLoaded({ kind: 'none' })
      })
    return () => {
      mountedRef.current = false
    }
  }, [])

  const openCitation: OpenCitation = (event, url) => {
    // The renderer never navigates: every click and middle click is stopped here.
    event.preventDefault()
    if (event.button !== 0) return
    const click = ++clickRef.current
    setLinkFailed(false)
    const failed = (): void => {
      if (mountedRef.current && clickRef.current === click) setLinkFailed(true)
    }
    // Called at once, not in a promise callback; the try also catches a missing bridge.
    try {
      getBridge()
        .openLink(url)
        .then((result) => {
          if (!result.ok) failed()
        }, failed)
    } catch {
      failed()
    }
  }

  if (loaded.kind === 'loading') {
    return <main className="analysis" aria-busy="true" />
  }

  if (loaded.kind === 'none') {
    return (
      <main className="analysis">
        <p>{COPY.result.noResult}</p>
      </main>
    )
  }

  const { result } = loaded
  const category = categoryOf(result)

  // The presenter never opens this window for a failure, but a failure has no category: show its
  // message and no label.
  if (category === null) {
    return (
      <main className="analysis" aria-labelledby="analysis-title">
        <h1 id="analysis-title">{COPY.result.failedTitle}</h1>
        <p role="alert">{result.explanation}</p>
      </main>
    )
  }

  const paragraphs = reasoningParagraphs(result.reasoning)

  return (
    <main className="analysis" aria-labelledby="analysis-title">
      <h1 id="analysis-title">{COPY.result.analysisTitle}</h1>
      <span id="opens-in-browser" className="visually-hidden">
        {COPY.result.opensInBrowser}
      </span>

      <section className="analysis-claim">
        <h2>{COPY.result.claimHeading}</h2>
        <blockquote>{result.claim}</blockquote>
      </section>

      <section className="analysis-category">
        <CategoryHeadline category={category} level={2} />
        <p className="analysis-counts">
          {fillCopy(COPY.result.counts, {
            supporting: result.supporting.length,
            contradicting: result.contradicting.length
          })}
        </p>
        <p className="analysis-legend">{COPY.result.legend}</p>
      </section>

      <section>
        <h2>{COPY.result.summaryHeading}</h2>
        <p className="analysis-explanation">{result.explanation}</p>
      </section>

      <section className="analysis-reasoning">
        <h2>{COPY.result.reasoningHeading}</h2>
        {paragraphs.length === 0 ? (
          <p>{COPY.result.noReasoning}</p>
        ) : (
          paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)
        )}
      </section>

      {linkFailed ? (
        <p role="status" className="analysis-link-error">
          {COPY.result.linkFailed}
        </p>
      ) : null}

      <div className="analysis-sides">
        <Side kind="supporting" citations={result.supporting} onOpen={openCitation} />
        <Side kind="contradicting" citations={result.contradicting} onOpen={openCitation} />
      </div>
    </main>
  )
}
