import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { EVIDENCE_CATEGORIES } from '../../shared/category'
import { COPY } from '../../shared/copy'
import { expectNoBannedWording } from '../test/assertions'
import { ScoringExplanation } from './ScoringExplanation'

function renderExplanation() {
  return render(<ScoringExplanation title={COPY.scoring.title} headingId="test-scoring-title" />)
}

describe('ScoringExplanation', () => {
  it('shows the title, the caption, the intro and the six categories in order, each with its label and its description', () => {
    const { container } = renderExplanation()

    const section = container.querySelector('section.scoring') as HTMLElement
    expect(section).not.toBeNull()
    expect(section).toHaveAttribute('aria-labelledby', 'test-scoring-title')
    expect(screen.getByRole('region', { name: COPY.scoring.title })).toBe(section)

    const heading = screen.getByRole('heading', { level: 2, name: COPY.scoring.title })
    expect(heading).toHaveAttribute('id', 'test-scoring-title')

    expect(screen.getByText(COPY.category.caption)).toHaveClass('category-caption')
    expect(screen.getByText(COPY.scoring.intro)).toHaveClass('scoring-intro')

    const list = container.querySelector('dl.scoring-list') as HTMLElement
    expect(list).not.toBeNull()
    const terms = [...list.querySelectorAll('dt')]
    const descriptions = [...list.querySelectorAll('dd')]
    expect(terms).toHaveLength(EVIDENCE_CATEGORIES.length)
    expect(descriptions).toHaveLength(EVIDENCE_CATEGORIES.length)
    EVIDENCE_CATEGORIES.forEach((category, index) => {
      const label = terms[index]!.querySelector('.category-label')
      expect(label, category).not.toBeNull()
      expect(label).toHaveAttribute('data-category', category)
      expect(label!.querySelector('.category-text')).toHaveTextContent(COPY.category.label[category])
      expect(descriptions[index]).toHaveTextContent(COPY.scoring.categories[category])
    })
    // The pairs alternate: every term is followed by its description.
    expect([...list.children].map((child) => child.tagName)).toEqual(
      EVIDENCE_CATEGORIES.flatMap(() => ['DT', 'DD'])
    )
  })

  it('shows no digit, no bar and no meter', () => {
    const { container } = renderExplanation()
    expect(container.textContent).not.toMatch(/\d/)
    expect(container.querySelector('meter, progress, svg, canvas, img')).toBeNull()
    expect(container.querySelector('[role="meter"], [role="progressbar"], [role="slider"]')).toBeNull()
    expect(container.querySelector('input, button, a')).toBeNull()
  })

  it('has no banned wording', () => {
    const { container } = renderExplanation()
    // The caption names probability on purpose; findBannedWording masks that one phrase.
    expect(container.textContent).toContain(COPY.category.caption)
    expectNoBannedWording(container)
  })
})
