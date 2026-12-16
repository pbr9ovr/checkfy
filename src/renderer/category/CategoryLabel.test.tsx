import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { EVIDENCE_CATEGORIES } from '../../shared/category'
import { COPY } from '../../shared/copy'
import { expectNoBannedWording } from '../test/assertions'
import { CategoryHeadline, CategoryLabel } from './CategoryLabel'

describe('CategoryLabel', () => {
  it.each(EVIDENCE_CATEGORIES)('renders %s with its text, class and data-category', (category) => {
    const { container } = render(<CategoryLabel category={category} />)
    const label = container.querySelector('.category-label') as HTMLElement
    expect(label).toBeInTheDocument()
    expect(label.tagName).toBe('SPAN')
    expect(label).toHaveClass(`category-${category}`, 'category-size-small')
    expect(label).toHaveAttribute('data-category', category)
    expect(label.querySelector('.category-text')).toHaveTextContent(COPY.category.label[category])
    expect(screen.getByText(COPY.category.label[category])).toBeInTheDocument()
  })

  it('defaults to the small size and takes the large size and an id', () => {
    const small = render(<CategoryLabel category="leans-toward" />)
    expect(small.container.querySelector('.category-label')).toHaveClass('category-size-small')
    expect(small.container.querySelector('.category-label')).not.toHaveAttribute('id')
    small.unmount()

    const large = render(<CategoryLabel category="leans-toward" size="large" id="label-1" />)
    const label = large.container.querySelector('.category-label') as HTMLElement
    expect(label).toHaveClass('category-size-large')
    expect(label).not.toHaveClass('category-size-small')
    expect(label).toHaveAttribute('id', 'label-1')
  })

  it('each banded label shows its glyph, hidden from screen readers; Not enough evidence has none', () => {
    for (const category of EVIDENCE_CATEGORIES) {
      const { container, unmount } = render(<CategoryLabel category={category} />)
      const glyph = container.querySelector('.category-glyph')
      if (category === 'not-enough-evidence') {
        expect(glyph, category).toBeNull()
      } else {
        expect(glyph, category).toHaveTextContent(COPY.category.glyph[category])
        expect(glyph, category).toHaveAttribute('aria-hidden', 'true')
        expect(glyph?.textContent, category).not.toBe('')
      }
      unmount()
    }
  })

  it('meaning does not depend on colour: six distinct texts and five distinct glyphs', () => {
    const texts = EVIDENCE_CATEGORIES.map((category) => COPY.category.label[category])
    expect(new Set(texts).size).toBe(6)
    const glyphs = EVIDENCE_CATEGORIES.map((category) => COPY.category.glyph[category]).filter(
      (glyph) => glyph !== ''
    )
    expect(glyphs).toHaveLength(5)
    expect(new Set(glyphs).size).toBe(5)
  })

  it('has no banned wording', () => {
    const { container } = render(
      <div>
        {EVIDENCE_CATEGORIES.map((category) => (
          <CategoryHeadline key={category} category={category} level={2} />
        ))}
      </div>
    )
    expect(container).toHaveTextContent(COPY.category.caption)
    expectNoBannedWording(container)
  })
})

describe('CategoryHeadline', () => {
  it.each([1, 2, 3] as const)(
    'puts the label in a heading of level %i with the caption under it',
    (level) => {
      const { container } = render(
        <CategoryHeadline category="strongly-supported" level={level} id="headline-1" />
      )
      const headline = container.querySelector('.category-headline') as HTMLElement
      expect(headline.tagName).toBe('DIV')
      const heading = screen.getByRole('heading', { level })
      expect(heading.tagName).toBe(`H${level}`)
      expect(heading).toHaveAttribute('id', 'headline-1')
      expect(heading.parentElement).toBe(headline)
      expect(heading).toHaveAccessibleName(COPY.category.label['strongly-supported'])
      const label = heading.querySelector('.category-label') as HTMLElement
      expect(label).toHaveClass('category-strongly-supported', 'category-size-large')
      const caption = headline.querySelector('p.category-caption') as HTMLElement
      expect(caption).toHaveTextContent(COPY.category.caption)
      expect(heading.nextElementSibling).toBe(caption)
      expect(headline.children).toHaveLength(2)
    }
  )
})
