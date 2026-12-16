import { COPY } from '../../../shared/copy'
import { ScoringExplanation } from '../ScoringExplanation'
import { ShellPage } from '../ShellPage'

/**
 * Help & Support: what CHECKFY measures, how to read the labels, how to start a check, what it needs, its
 * limits and what to do when a check does not finish. Plain text only: no link and no button.
 */
export function HelpPage(): React.JSX.Element {
  return (
    <ShellPage id="help">
      <section className="help-section" aria-labelledby="help-measures-title">
        <h2 id="help-measures-title">{COPY.help.measuresTitle}</h2>
        <p>{COPY.help.measures}</p>
      </section>
      <ScoringExplanation title={COPY.help.labelsTitle} headingId="help-labels-title" />
      <section className="help-section" aria-labelledby="help-start-title">
        <h2 id="help-start-title">{COPY.help.startTitle}</h2>
        <p>{COPY.help.start}</p>
        <p>{COPY.help.review}</p>
      </section>
      <section className="help-section" aria-labelledby="help-setup-title">
        <h2 id="help-setup-title">{COPY.help.setupTitle}</h2>
        <p>{COPY.help.setup}</p>
      </section>
      <section className="help-section" aria-labelledby="help-limits-title">
        <h2 id="help-limits-title">{COPY.help.limitsTitle}</h2>
        <ul className="help-limits">
          <li>{COPY.help.limits.search}</li>
          <li>{COPY.help.limits.model}</li>
          <li>{COPY.help.limits.ocr}</li>
          <li>{COPY.help.limits.url}</li>
          <li>{COPY.help.limits.connection}</li>
        </ul>
      </section>
      <section className="help-section" aria-labelledby="help-trouble-title">
        <h2 id="help-trouble-title">{COPY.help.troubleTitle}</h2>
        <p>{COPY.help.trouble}</p>
      </section>
    </ShellPage>
  )
}
