import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { categoryForRating } from '../../shared/category'
import { CHECK_STATUSES, type CheckResult } from '../../shared/check'
import { COPY, fillCopy } from '../../shared/copy'
import type { OpenLinkResult, ResultState } from '../../shared/result'
import { expectNoBannedWording } from '../test/assertions'
import {
  FAKE_CHECK_RESULT,
  FAKE_CHECK_RESULT_NO_RESULTS,
  installFakeBridge
} from '../test/fake-bridge'
import { AnalysisView } from './AnalysisView'

/** The statuses that end a check without a rating to show: none of them gets a category label. */
const FAILURE_STATUSES = CHECK_STATUSES.filter(
  (status) => status !== 'rated' && status !== 'not-enough-evidence' && status !== 'no-results'
)

function installState(
  state: ResultState,
  openLink?: (url: string) => Promise<OpenLinkResult>
): void {
  installFakeBridge({
    getResultState: () => Promise.resolve(state),
    ...(openLink === undefined ? {} : { openLink })
  })
}

function installFinished(
  result: CheckResult,
  openLink?: (url: string) => Promise<OpenLinkResult>
): void {
  installState({ phase: 'finished', result }, openLink)
}

async function renderFinished(
  result: CheckResult,
  openLink?: (url: string) => Promise<OpenLinkResult>
): Promise<ReturnType<typeof render>> {
  installFinished(result, openLink)
  const view = render(<AnalysisView />)
  await screen.findByRole('heading', { name: COPY.result.analysisTitle })
  return view
}

function citationTitleLink(title: string): HTMLElement {
  return screen.getByRole('link', { name: title })
}

describe('AnalysisView', () => {
  it('renders the claim, the category headline with its glyph and caption, the counts and the legend', async () => {
    const { container } = await renderFinished(FAKE_CHECK_RESULT)
    const section = container.querySelector('section.analysis-category') as HTMLElement
    expect(section).toBeInTheDocument()
    const heading = within(section).getByRole('heading', {
      level: 2,
      name: COPY.category.label['leans-toward']
    })
    const label = heading.querySelector('.category-label') as HTMLElement
    expect(label).toHaveAttribute('data-category', 'leans-toward')
    expect(label).toHaveClass('category-size-large')
    expect(label.querySelector('.category-glyph')).toHaveTextContent(
      COPY.category.glyph['leans-toward']
    )
    expect(label.querySelector('.category-glyph')).toHaveAttribute('aria-hidden', 'true')
    expect(within(section).getByText(COPY.category.caption)).toHaveClass('category-caption')
    expect(within(section).getByText('++2 supporting · --1 contradicting')).toHaveClass(
      'analysis-counts'
    )
    expect(within(section).getByText(COPY.result.legend)).toHaveClass('analysis-legend')
    expect(screen.getByRole('heading', { name: COPY.result.claimHeading })).toBeInTheDocument()
    expect(screen.getByText(FAKE_CHECK_RESULT.claim)).toBeInTheDocument()
    expect(container.querySelector('.analysis-rating')).toBeNull()
    expect(container.querySelectorAll('.category-label')).toHaveLength(1)
  })

  it('labels the page with its title and shows the page as not busy once loaded', async () => {
    const { container } = await renderFinished(FAKE_CHECK_RESULT)
    const main = container.querySelector('main.analysis')
    expect(main).toHaveAttribute('aria-labelledby', 'analysis-title')
    expect(main).not.toHaveAttribute('aria-busy')
    expect(screen.getByRole('main', { name: COPY.result.analysisTitle })).toBe(main)
  })

  it('renders an empty busy page until the state arrives, asking for it once', async () => {
    const getResultState = vi.fn(() => Promise.resolve<ResultState>({ phase: 'idle' }))
    installFakeBridge({ getResultState })
    const { container } = render(<AnalysisView />)
    const main = container.querySelector('main.analysis')
    expect(main).toHaveAttribute('aria-busy', 'true')
    expect(main).toBeEmptyDOMElement()
    await screen.findByText(COPY.result.noResult)
    expect(getResultState).toHaveBeenCalledTimes(1)
  })

  it('renders the explanation and one paragraph per reasoning paragraph, as text', async () => {
    await renderFinished({
      ...FAKE_CHECK_RESULT,
      reasoning:
        '\n\nSources [r1] and [r2] agree.\n\n  \n\n   Source [r3] reports a lower value.  \n\n\n'
    })
    expect(screen.getByText(FAKE_CHECK_RESULT.explanation)).toHaveClass('analysis-explanation')
    expect(screen.getByRole('heading', { name: COPY.result.summaryHeading })).toBeInTheDocument()
    const paragraphs = document.querySelectorAll('.analysis-reasoning p')
    expect(Array.from(paragraphs, (p) => p.textContent)).toEqual([
      'Sources [1] and [2] agree.',
      'Source [3] reports a lower value.'
    ])
  })

  it('shows the [rN] markers of a single-paragraph reasoning as source numbers', async () => {
    await renderFinished(FAKE_CHECK_RESULT)
    const paragraphs = document.querySelectorAll('.analysis-reasoning p')
    expect(paragraphs).toHaveLength(1)
    expect(paragraphs[0]?.textContent).toBe(FAKE_CHECK_RESULT.reasoning.replace(/\[r(\d+)\]/g, '[$1]'))
    expect(paragraphs[0]?.textContent).toContain('[1]')
  })

  it('lists supporting and contradicting citations with title, URL and snippet exactly as returned', async () => {
    await renderFinished(FAKE_CHECK_RESULT)
    const sides = [
      ['.analysis-supporting', FAKE_CHECK_RESULT.supporting],
      ['.analysis-contradicting', FAKE_CHECK_RESULT.contradicting]
    ] as const
    for (const [selector, citations] of sides) {
      const items = document.querySelectorAll(`${selector} ol.citations > li.citation`)
      expect(items).toHaveLength(citations.length)
      citations.forEach((citation, index) => {
        const item = items[index] as HTMLElement
        expect(item).toHaveAttribute('data-citation-id', citation.id)
        const title = item.querySelector('.citation-title')
        expect(title?.textContent).toBe(citation.title)
        expect(title).toHaveAttribute('href', citation.url)
        expect(item.querySelector('.citation-url')?.textContent).toBe(citation.url)
        expect(item.querySelector('.citation-snippet')?.textContent).toBe(citation.snippet)
        expect(item.querySelector('.citation-id')?.textContent).toBe(`[${citation.id.slice(1)}]`)
      })
    }
    expect(
      screen.getByRole('heading', { name: fillCopy(COPY.result.supportingHeading, { count: 2 }) })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: fillCopy(COPY.result.contradictingHeading, { count: 1 }) })
    ).toBeInTheDocument()
  })

  it('shows a citation title, URL and snippet without trimming or rewriting them', async () => {
    const citation = {
      id: 'r1',
      url: 'https://example.org/a?b=1&c=2',
      title: '  Spaced   title  ',
      snippet: 'Line one.\n  Line two   with   gaps.'
    }
    await renderFinished({ ...FAKE_CHECK_RESULT, supporting: [citation] })
    const item = document.querySelector('.analysis-supporting .citation') as HTMLElement
    expect(item.querySelector('.citation-title')?.textContent).toBe(citation.title)
    expect(item.querySelector('.citation-url')?.textContent).toBe(citation.url)
    expect(item.querySelector('.citation-snippet')?.textContent).toBe(citation.snippet)
  })

  it('a citation with no snippet shows its title and link and no empty snippet paragraph', async () => {
    const withSnippet = FAKE_CHECK_RESULT.supporting[0]
    const titleOnly = { id: 'r2', url: 'https://example.org/title-only', title: 'Title only source', snippet: '' }
    await renderFinished({ ...FAKE_CHECK_RESULT, supporting: [withSnippet, titleOnly] })

    const item = document.querySelector('[data-citation-id="r2"]') as HTMLElement
    expect(item.querySelector('.citation-snippet')).toBeNull()
    expect(citationTitleLink(titleOnly.title)).toHaveAttribute('href', titleOnly.url)
    expect(item.querySelector('.citation-url')?.textContent).toBe(titleOnly.url)
    expect(item.querySelector('.citation-id')?.textContent).toBe('[2]')

    const first = document.querySelector(`[data-citation-id="${withSnippet.id}"]`) as HTMLElement
    expect(first.querySelector('.citation-snippet')?.textContent).toBe(withSnippet.snippet)
  })

  it('describes every link by one hidden "opens in your browser" note', async () => {
    await renderFinished(FAKE_CHECK_RESULT)
    const notes = document.querySelectorAll('#opens-in-browser')
    expect(notes).toHaveLength(1)
    expect(notes[0]).toHaveTextContent(COPY.result.opensInBrowser)
    expect(notes[0]).toHaveClass('visually-hidden')
    for (const link of screen.getAllByRole('link')) {
      expect(link).toHaveAttribute('aria-describedby', 'opens-in-browser')
    }
    expect(screen.getAllByRole('link')).toHaveLength(3)
  })

  it('an empty side says no sources were found and shows a zero count', async () => {
    await renderFinished({
      ...FAKE_CHECK_RESULT,
      status: 'not-enough-evidence',
      rating: null,
      contradicting: []
    })
    expect(screen.getByText(COPY.result.noContradicting)).toHaveClass('citations-empty')
    expect(
      screen.getByRole('heading', { name: fillCopy(COPY.result.contradictingHeading, { count: 0 }) })
    ).toBeInTheDocument()
    expect(screen.getByText('++2 supporting · --0 contradicting')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 2, name: COPY.category.label['not-enough-evidence'] })
    ).toBeInTheDocument()
    expect(screen.queryByText(COPY.result.noSupporting)).not.toBeInTheDocument()
    expect(document.querySelector('.analysis-contradicting ol')).toBeNull()
  })

  it.each<[string, CheckResult]>([
    ['no-results', FAKE_CHECK_RESULT_NO_RESULTS],
    [
      'not-enough-evidence',
      { ...FAKE_CHECK_RESULT_NO_RESULTS, status: 'not-enough-evidence' }
    ]
  ])('%s shows Not enough evidence and no glyph', async (_status, result) => {
    const { container } = await renderFinished(result)
    const label = container.querySelector('.analysis-category .category-label') as HTMLElement
    expect(label).toHaveAttribute('data-category', 'not-enough-evidence')
    expect(label).toHaveTextContent(COPY.category.label['not-enough-evidence'])
    expect(container.querySelector('.category-glyph')).toBeNull()
    expect(container.textContent).not.toMatch(/\d+\/10/)
    expect(container.textContent).not.toContain('N/A')
    expect(screen.getByText(COPY.category.caption)).toBeInTheDocument()
    expect(screen.getByText(COPY.result.noSupporting)).toBeInTheDocument()
    expect(screen.getByText(COPY.result.noContradicting)).toBeInTheDocument()
    expect(screen.getByText(COPY.result.noReasoning)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it.each([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])(
    'never shows a rating number (rating %i)',
    async (rating) => {
      const { container } = await renderFinished({ ...FAKE_CHECK_RESULT, rating })
      expect(container.textContent).not.toMatch(/\d+\/10/)
      expect(container.textContent).not.toContain('N/A')
      const category = categoryForRating(rating)
      expect(
        screen.getByRole('heading', { level: 2, name: COPY.category.label[category] })
      ).toBeInTheDocument()
      expect(container.querySelector('.analysis-category .category-label')).toHaveAttribute(
        'data-category',
        category
      )
    }
  )

  it('a rated result whose rating is not an integer from 0 to 10 shows Not enough evidence', async () => {
    const { container } = await renderFinished({ ...FAKE_CHECK_RESULT, rating: 7.5 })
    expect(container.querySelector('.analysis-category .category-label')).toHaveAttribute(
      'data-category',
      'not-enough-evidence'
    )
    expect(container.textContent).not.toMatch(/\d+\/10/)
    expect(container.textContent).not.toContain('N/A')
  })

  it.each(FAILURE_STATUSES)('a finished %s failure shows its message and no category label', async (status) => {
    const message = COPY.check.status.notConfigured
    installFinished({
      ...FAKE_CHECK_RESULT,
      status,
      rating: null,
      supporting: [],
      contradicting: [],
      explanation: message,
      reasoning: ''
    })
    const { container } = render(<AnalysisView />)
    expect(await screen.findByRole('heading', { name: COPY.result.failedTitle })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(container.querySelector('.category-label')).toBeNull()
    expect(container.querySelector('.category-headline')).toBeNull()
    expect(screen.queryByText(COPY.category.caption)).not.toBeInTheDocument()
    expect(screen.queryByText(COPY.result.legend)).not.toBeInTheDocument()
    expectNoBannedWording(container)
  })

  it('empty reasoning shows the no-reasoning text', async () => {
    await renderFinished({ ...FAKE_CHECK_RESULT, reasoning: '   \n \n  ' })
    const paragraphs = document.querySelectorAll('.analysis-reasoning p')
    expect(Array.from(paragraphs, (p) => p.textContent)).toEqual([COPY.result.noReasoning])
  })

  it('markup characters in a citation render as text', async () => {
    const title = '<b>Boiling</b> &amp; water'
    const snippet = '<img src=x onerror=alert(1)> and <script>1</script>'
    const { container } = await renderFinished({
      ...FAKE_CHECK_RESULT,
      claim: '<i>Claim</i> text',
      explanation: '<u>Summary</u>',
      reasoning: '<em>Reason</em> [r1]',
      supporting: [{ id: 'r1', url: 'https://example.org/x', title, snippet }],
      contradicting: []
    })
    expect(screen.getByText(title)).toBeInTheDocument()
    expect(screen.getByText(snippet)).toBeInTheDocument()
    for (const tag of ['b', 'i', 'u', 'em', 'img', 'script']) {
      expect(container.querySelector(tag)).toBeNull()
    }
  })

  it('clicking a citation opens it through the bridge and prevents navigation', async () => {
    const openLink = vi.fn((_url: string) => Promise.resolve<OpenLinkResult>({ ok: true }))
    await renderFinished(FAKE_CHECK_RESULT, openLink)
    const link = citationTitleLink('Boiling point of water')
    expect(fireEvent.click(link)).toBe(false)
    await waitFor(() => expect(openLink).toHaveBeenCalledTimes(1))
    expect(openLink).toHaveBeenCalledWith('https://example.org/boiling')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('a middle click is stopped and opens nothing', async () => {
    const openLink = vi.fn((_url: string) => Promise.resolve<OpenLinkResult>({ ok: true }))
    await renderFinished(FAKE_CHECK_RESULT, openLink)
    const link = citationTitleLink('Water and heat')
    const middleClick = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })
    expect(fireEvent(link, middleClick)).toBe(false)
    expect(openLink).not.toHaveBeenCalled()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('a refused link shows the link message', async () => {
    const openLink = vi.fn((_url: string) =>
      Promise.resolve<OpenLinkResult>({ ok: false, reason: 'not-allowed' })
    )
    await renderFinished(FAKE_CHECK_RESULT, openLink)
    fireEvent.click(citationTitleLink('Boiling point of water'))
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent(COPY.result.linkFailed)
    expect(status).toHaveClass('analysis-link-error')
  })

  it('a rejected link shows the link message', async () => {
    const openLink = vi.fn((_url: string) => Promise.reject<OpenLinkResult>(new Error('gone')))
    await renderFinished(FAKE_CHECK_RESULT, openLink)
    fireEvent.click(citationTitleLink('Boiling point of water'))
    expect(await screen.findByRole('status')).toHaveTextContent(COPY.result.linkFailed)
  })

  it('a missing bridge at click time shows the link message', async () => {
    await renderFinished(FAKE_CHECK_RESULT)
    delete (window as unknown as { checkfy?: unknown }).checkfy
    expect(fireEvent.click(citationTitleLink('Boiling point of water'))).toBe(false)
    expect(await screen.findByRole('status')).toHaveTextContent(COPY.result.linkFailed)
  })

  it('the link message stays until the next click clears it', async () => {
    const openLink = vi
      .fn<(url: string) => Promise<OpenLinkResult>>()
      .mockResolvedValueOnce({ ok: false, reason: 'failed' })
      .mockResolvedValueOnce({ ok: true })
    await renderFinished(FAKE_CHECK_RESULT, openLink)
    fireEvent.click(citationTitleLink('Boiling point of water'))
    await screen.findByRole('status')
    fireEvent.click(citationTitleLink('Water and heat'))
    await waitFor(() => expect(openLink).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())
    expect(openLink).toHaveBeenLastCalledWith('https://example.com/water')
  })

  it.each<[string, ResultState | 'reject' | 'no-bridge']>([
    ['idle', { phase: 'idle' }],
    [
      'checking',
      {
        phase: 'checking',
        started: {
          checkId: 'c1',
          claim: 'A claim.',
          source: 'screenshot',
          startedAt: '2026-01-01T00:00:00.000Z'
        }
      }
    ],
    ['a rejecting getResultState', 'reject'],
    ['a missing bridge', 'no-bridge']
  ])('a state other than finished shows the no-result notice (%s)', async (_name, state) => {
    if (state === 'reject') {
      installFakeBridge({ getResultState: () => Promise.reject(new Error('no state')) })
    } else if (state !== 'no-bridge') {
      installState(state)
    }
    const { container } = render(<AnalysisView />)
    const notice = await screen.findByText(COPY.result.noResult)
    expect(notice.tagName).toBe('P')
    expect(container.querySelector('main.analysis')).not.toHaveAttribute('aria-busy')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expectNoBannedWording(container)
  })

  it('a citation whose URL is not openable is plain text, not a link', async () => {
    await renderFinished({
      ...FAKE_CHECK_RESULT,
      supporting: [
        { id: 'r1', url: 'javascript:alert(1)', title: 'Unsafe source', snippet: 'A snippet.' },
        FAKE_CHECK_RESULT.supporting[1] as CheckResult['supporting'][number]
      ]
    })
    const item = document.querySelector('[data-citation-id="r1"]') as HTMLElement
    expect(within(item).queryByRole('link')).not.toBeInTheDocument()
    expect(item.querySelector('.citation-title')?.textContent).toBe('Unsafe source')
    expect(item.querySelector('.citation-title')?.tagName).not.toBe('A')
    expect(item.querySelector('.citation-url')?.textContent).toBe('javascript:alert(1)')
    expect(screen.getAllByRole('link')).toHaveLength(2)
  })

  it('has no banned wording', async () => {
    const rated = await renderFinished(FAKE_CHECK_RESULT)
    expect(rated.container).toHaveTextContent(COPY.category.caption)
    expectNoBannedWording(rated.container)
    rated.unmount()

    const noResults = await renderFinished(FAKE_CHECK_RESULT_NO_RESULTS)
    expectNoBannedWording(noResults.container)
    noResults.unmount()

    const zero = await renderFinished({ ...FAKE_CHECK_RESULT, rating: 0 })
    expectNoBannedWording(zero.container)
    zero.unmount()

    const emptySide = await renderFinished({ ...FAKE_CHECK_RESULT, contradicting: [] })
    expectNoBannedWording(emptySide.container)
    emptySide.unmount()

    const refused = await renderFinished(FAKE_CHECK_RESULT, () =>
      Promise.resolve<OpenLinkResult>({ ok: false, reason: 'failed' })
    )
    fireEvent.click(citationTitleLink('Boiling point of water'))
    await screen.findByRole('status')
    expectNoBannedWording(refused.container)
  })
})
