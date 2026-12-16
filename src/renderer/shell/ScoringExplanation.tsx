import { Fragment } from 'react'
import { EVIDENCE_CATEGORIES } from '../../shared/category'
import { COPY } from '../../shared/copy'
import { CategoryLabel } from '../category/CategoryLabel'
import './pages/pages.css'

/**
 * The scoring in words: what a label says about the evidence, one line per category. It is read-only
 * text. It shows no number, no range, no bar and no meter: the rating integer never reaches the user.
 * Settings and Help each show it under their own heading, so the caller names the heading and its id.
 */
export function ScoringExplanation(props: { title: string; headingId: string }): React.JSX.Element {
  return (
    <section className="scoring" aria-labelledby={props.headingId}>
      <h2 id={props.headingId}>{props.title}</h2>
      <p className="category-caption">{COPY.category.caption}</p>
      <p className="scoring-intro">{COPY.scoring.intro}</p>
      <dl className="scoring-list">
        {EVIDENCE_CATEGORIES.map((category) => (
          <Fragment key={category}>
            <dt>
              <CategoryLabel category={category} />
            </dt>
            <dd>{COPY.scoring.categories[category]}</dd>
          </Fragment>
        ))}
      </dl>
    </section>
  )
}
