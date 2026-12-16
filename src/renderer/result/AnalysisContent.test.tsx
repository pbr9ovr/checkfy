import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { categoryForRating, categoryOf } from '../../shared/category'
import type { CheckResult } from '../../shared/check'
import { COPY, fillCopy } from '../../shared/copy'
import type { OpenLinkResult } from '../../shared/result'
import { expectNoBannedWording } from '../test/assertions'
import { FAKE_CHECK_RESULT, FAKE_CHECK_RESULT_NO_RESULTS, installFakeBridge } from '../test/fake-bridge'
import { AnalysisContent } from './AnalysisContent'

function renderContent(
  result: CheckResult,
  headingLevel: 2 | 3 = 3,
  openLink?: (url: string) => Promise<OpenLinkResult>
): ReturnType<typeof render> {
  installFakeBridge(openLink === undefined ? {} : { openLink })
  const category = categoryOf(result)
  if (category === null) throw new Error('the fixture has no category')
  return render(<AnalysisContent result={result} category={category} headingLevel={headingLevel} />)
}

function citationTitleLink(title: string): HTMLElement {
  return screen.getByRole('link', { name: title })
}

describe('AnalysisContent', () => {
  it('renders the claim, the category headline with its glyph and caption, the counts, the legend, the explanation, the reasoning and both sides at heading level 3', () => {
    const { container } = renderContent(FAKE_CHECK_RESULT, 3)

    const claim = screen.getByRole('heading', { level: 3, name: COPY.result.claimHeading })
    expect(claim).toBeInTheDocument()
    expect(screen.getByText(FAKE_CHECK_RESULT.claim).tagName).toBe('BLOCKQUOTE')

    const section = container.querySelector('section.analysis-category') as HTMLElement
    const headline = within(section).getByRole('heading', {
      level: 3,
      name: COPY.category.label['leans-toward']
    })
    const label = headline.querySelector('.category-label') as HTMLElement
    expect(label).toHaveAttribute('data-category', 'leans-toward')
    expect(label.querySelector('.category-glyph')).toHaveTextContent(COPY.category.glyph['leans-toward'])
    expect(within(section).getByText(COPY.category.caption)).toHaveClass('category-caption')
    expect(within(section).getByText('++2 supporting · --1 contradicting')).toHaveClass('analysis-counts')
    expect(within(section).getByText(COPY.result.legend)).toHaveClass('analysis-legend')

    expect(screen.getByRole('heading', { level: 3, name: COPY.result.summaryHeading })).toBeInTheDocument()
    expect(screen.getByText(FAKE_CHECK_RESULT.explanation)).toHaveClass('analysis-explanation')
    expect(screen.getByRole('heading', { level: 3, name: COPY.result.reasoningHeading })).toBeInTheDocument()
    expect(container.querySelector('.analysis-reasoning p')?.textContent).toBe(
      FAKE_CHECK_RESULT.reasoning.replace(/\[r(\d+)\]/g, '[$1]')
    )

    expect(
      screen.getByRole('heading', { level: 3, name: fillCopy(COPY.result.supportingHeading, { count: 2 }) })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 3, name: fillCopy(COPY.result.contradictingHeading, { count: 1 }) })
    ).toBeInTheDocument()
    expect(container.querySelectorAll('.analysis-supporting .citation')).toHaveLength(2)
    expect(container.querySelectorAll('.analysis-contradicting .citation')).toHaveLength(1)

    // No heading of any other level, no page title and no landmark of its own.
    expect(container.querySelectorAll('h1, h2, h4')).toHaveLength(0)
    expect(screen.queryByRole('main')).not.toBeInTheDocument()
    const note = container.querySelector('#opens-in-browser') as HTMLElement
    expect(note).toHaveClass('visually-hidden')
    expect(note).toHaveTextContent(COPY.result.opensInBrowser)
  })

  it('uses heading level 2 for every section heading when asked, as the analysis window does', () => {
    const { container } = renderContent(FAKE_CHECK_RESULT, 2)
    const levels = Array.from(container.querySelectorAll('h1, h2, h3, h4'), (heading) => heading.tagName)
    expect(levels).toEqual(['H2', 'H2', 'H2', 'H2', 'H2', 'H2'])
    expect(screen.getByRole('heading', { level: 2, name: COPY.category.label['leans-toward'] })).toBeInTheDocument()
  })

  it('a citation click calls openLink once with the URL and never navigates', async () => {
    const openLink = vi.fn((_url: string) => Promise.resolve<OpenLinkResult>({ ok: true }))
    renderContent(FAKE_CHECK_RESULT, 3, openLink)
    expect(fireEvent.click(citationTitleLink('Boiling point of water'))).toBe(false)
    await waitFor(() => expect(openLink).toHaveBeenCalledTimes(1))
    expect(openLink).toHaveBeenCalledWith('https://example.org/boiling')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('a middle click is stopped and opens nothing', () => {
    const openLink = vi.fn((_url: string) => Promise.resolve<OpenLinkResult>({ ok: true }))
    renderContent(FAKE_CHECK_RESULT, 3, openLink)
    const middleClick = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })
    expect(fireEvent(citationTitleLink('Water and heat'), middleClick)).toBe(false)
    expect(openLink).not.toHaveBeenCalled()
  })

  it('a refusal, a rejection or a missing bridge shows the link failure, and the next click clears it', async () => {
    const openLink = vi
      .fn<(url: string) => Promise<OpenLinkResult>>()
      .mockResolvedValueOnce({ ok: false, reason: 'not-allowed' })
      .mockRejectedValueOnce(new Error('gone'))
      .mockResolvedValueOnce({ ok: true })
    renderContent(FAKE_CHECK_RESULT, 3, openLink)

    fireEvent.click(citationTitleLink('Boiling point of water'))
    const refused = await screen.findByRole('status')
    expect(refused).toHaveTextContent(COPY.result.linkFailed)
    expect(refused).toHaveClass('analysis-link-error')

    fireEvent.click(citationTitleLink('Water and heat'))
    await waitFor(() => expect(openLink).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('status')).toHaveTextContent(COPY.result.linkFailed)

    fireEvent.click(citationTitleLink('Boiling point and altitude'))
    await waitFor(() => expect(openLink).toHaveBeenCalledTimes(3))
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument())

    delete (window as unknown as { checkfy?: unknown }).checkfy
    fireEvent.click(citationTitleLink('Boiling point of water'))
    expect(await screen.findByRole('status')).toHaveTextContent(COPY.result.linkFailed)
  })

  it('an empty snippet is not rendered', () => {
    const titleOnly = { id: 'r9', url: 'https://example.org/title-only', title: 'Title only source', snippet: '' }
    const { container } = renderContent({
      ...FAKE_CHECK_RESULT,
      supporting: [FAKE_CHECK_RESULT.supporting[0]!, titleOnly]
    })
    const item = container.querySelector('[data-citation-id="r9"]') as HTMLElement
    expect(item.querySelector('.citation-snippet')).toBeNull()
    expect(item.querySelector('.citation-url')?.textContent).toBe(titleOnly.url)
    expect(container.querySelector('[data-citation-id="r1"] .citation-snippet')?.textContent).toBe(
      FAKE_CHECK_RESULT.supporting[0]!.snippet
    )
  })

  it('a citation whose URL cannot be opened is text, not a link', () => {
    renderContent({
      ...FAKE_CHECK_RESULT,
      supporting: [{ id: 'r1', url: 'javascript:alert(1)', title: 'Unsafe source', snippet: '' }],
      contradicting: []
    })
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.getByText('Unsafe source').tagName).toBe('SPAN')
  })

  it('markup in the result renders as text', () => {
    const { container } = renderContent({
      ...FAKE_CHECK_RESULT,
      claim: '<i>Claim</i> text',
      explanation: '<u>Summary</u>',
      reasoning: '<em>Reason</em> [r1]',
      supporting: [{ id: 'r1', url: 'https://example.org/x', title: '<b>Title</b>', snippet: '<script>1</script>' }],
      contradicting: []
    })
    expect(screen.getByText('<b>Title</b>')).toBeInTheDocument()
    for (const tag of ['b', 'i', 'u', 'em', 'script']) expect(container.querySelector(tag)).toBeNull()
  })

  it.each([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])('never shows a rating number or N/A (rating %i)', (rating) => {
    const { container } = renderContent({ ...FAKE_CHECK_RESULT, rating })
    expect(container.textContent).not.toMatch(/\d+\s*\/\s*10/)
    expect(container.textContent).not.toContain('N/A')
    const category = categoryForRating(rating)
    expect(screen.getByRole('heading', { level: 3, name: COPY.category.label[category] })).toBeInTheDocument()
  })

  it('a result with nothing found shows its empty sides and the no-reasoning text', () => {
    const { container } = renderContent({ ...FAKE_CHECK_RESULT_NO_RESULTS, status: 'not-enough-evidence' })
    expect(container.querySelector('.category-glyph')).toBeNull()
    expect(screen.getByText(COPY.result.noSupporting)).toBeInTheDocument()
    expect(screen.getByText(COPY.result.noContradicting)).toBeInTheDocument()
    expect(screen.getByText(COPY.result.noReasoning)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('has no banned wording', async () => {
    const rated = renderContent(FAKE_CHECK_RESULT)
    expectNoBannedWording(rated.container)
    rated.unmount()

    const none = renderContent(FAKE_CHECK_RESULT_NO_RESULTS)
    expectNoBannedWording(none.container)
    none.unmount()

    const refused = renderContent(FAKE_CHECK_RESULT, 3, () =>
      Promise.resolve<OpenLinkResult>({ ok: false, reason: 'failed' })
    )
    fireEvent.click(citationTitleLink('Boiling point of water'))
    await screen.findByRole('status')
    expectNoBannedWording(refused.container)
  })
})
