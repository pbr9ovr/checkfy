import { useEffect, useRef, useState } from 'react'
import type { EvidenceCategory } from '../../shared/category'
import type { Citation, CheckResult } from '../../shared/check'
import { COPY, fillCopy } from '../../shared/copy'
import { isOpenableUrl } from '../../shared/links'
import { getBridge } from '../bridge'
import { CategoryHeadline } from '../category/CategoryLabel'
import './result.css'

type OpenCitation = (event: React.MouseEvent<HTMLAnchorElement>, url: string) => void

type HeadingLevel = 2 | 3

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
  headingLevel: HeadingLevel
  onOpen: OpenCitation
}): React.JSX.Element {
  const { kind, citations, headingLevel, onOpen } = props
  const Heading = `h${headingLevel}` as const
  const supporting = kind === 'supporting'
  const headingId = `${kind}-heading`
  const headingCopy = supporting ? COPY.result.supportingHeading : COPY.result.contradictingHeading
  const emptyCopy = supporting ? COPY.result.noSupporting : COPY.result.noContradicting
  return (
    <section className={`analysis-side analysis-${kind}`} aria-labelledby={headingId}>
      <Heading id={headingId}>{fillCopy(headingCopy, { count: citations.length })}</Heading>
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
 * The body of a finished check, from the claim down to both source lists, under whatever heading the
 * caller shows first. The Full analysis window and a saved check on the History page both render it,
 * so they cannot drift apart. Its section headings use the level the caller gives, so the page that
 * holds it keeps one outline. Citations are links that open in the default browser through the main
 * process; everything from the result is rendered as text, never as markup.
 */
export function AnalysisContent(props: {
  result: CheckResult
  category: EvidenceCategory
  headingLevel: HeadingLevel
}): React.JSX.Element {
  const { result, category, headingLevel } = props
  const Heading = `h${headingLevel}` as const
  const [linkFailed, setLinkFailed] = useState(false)
  const mountedRef = useRef(true)
  // Only the outcome of the latest click may show or clear the link message.
  const clickRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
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
        .then((outcome) => {
          if (!outcome.ok) failed()
        }, failed)
    } catch {
      failed()
    }
  }

  const paragraphs = reasoningParagraphs(result.reasoning)

  return (
    <>
      <span id="opens-in-browser" className="visually-hidden">
        {COPY.result.opensInBrowser}
      </span>

      <section className="analysis-claim">
        <Heading>{COPY.result.claimHeading}</Heading>
        <blockquote>{result.claim}</blockquote>
      </section>

      <section className="analysis-category">
        <CategoryHeadline category={category} level={headingLevel} />
        <p className="analysis-counts">
          {fillCopy(COPY.result.counts, {
            supporting: result.supporting.length,
            contradicting: result.contradicting.length
          })}
        </p>
        <p className="analysis-legend">{COPY.result.legend}</p>
      </section>

      <section>
        <Heading>{COPY.result.summaryHeading}</Heading>
        <p className="analysis-explanation">{result.explanation}</p>
      </section>

      <section className="analysis-reasoning">
        <Heading>{COPY.result.reasoningHeading}</Heading>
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
        <Side kind="supporting" citations={result.supporting} headingLevel={headingLevel} onOpen={openCitation} />
        <Side
          kind="contradicting"
          citations={result.contradicting}
          headingLevel={headingLevel}
          onOpen={openCitation}
        />
      </div>
    </>
  )
}
