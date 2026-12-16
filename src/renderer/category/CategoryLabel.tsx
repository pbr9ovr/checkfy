import type { EvidenceCategory } from '../../shared/category'
import { COPY } from '../../shared/copy'
import './category.css'

/**
 * The evidence rating as a category: its glyph and its text, in the flat palette. The glyph is
 * decoration for sighted users and hidden from screen readers, which read the text; the meaning
 * never rests on colour alone.
 */
export function CategoryLabel(props: {
  category: EvidenceCategory
  size?: 'small' | 'large'
  id?: string
}): React.JSX.Element {
  const { category, size = 'small', id } = props
  const glyph = COPY.category.glyph[category]
  return (
    <span
      className={`category-label category-${category} category-size-${size}`}
      data-category={category}
      id={id}
    >
      {glyph === '' ? null : (
        <span className="category-glyph" aria-hidden="true">
          {glyph}
        </span>
      )}
      <span className="category-text">{COPY.category.label[category]}</span>
    </span>
  )
}

/**
 * A category label as the headline of a view, in a heading of the given level, with the caption
 * under it. A view that makes a label its headline uses this component, so the caption always
 * comes with it.
 */
export function CategoryHeadline(props: {
  category: EvidenceCategory
  level: 1 | 2 | 3
  id?: string
}): React.JSX.Element {
  const { category, level, id } = props
  const Heading = `h${level}` as const
  return (
    <div className="category-headline">
      <Heading id={id}>
        <CategoryLabel category={category} size="large" />
      </Heading>
      <p className="category-caption">{COPY.category.caption}</p>
    </div>
  )
}
