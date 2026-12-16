import { COPY } from '../../../shared/copy'
import { ModelPanel } from '../../models/ModelPanel'
import { ShortcutPanel } from '../../shortcuts/ShortcutPanel'
import { ScoringExplanation } from '../ScoringExplanation'
import { ShellPage } from '../ShellPage'
import { HistorySetting } from './HistorySetting'

/**
 * Settings: the AI model choice, the capture shortcut, the History
 * toggle with Clear all, and the scoring in words, each in its own `.settings-section`. The scoring
 * explanation is read-only.
 */
export function SettingsPage(): React.JSX.Element {
  return (
    <ShellPage id="settings">
      <div className="settings-section">
        <ModelPanel />
      </div>
      <div className="settings-section">
        <ShortcutPanel />
      </div>
      <HistorySetting />
      <div className="settings-section">
        <ScoringExplanation title={COPY.scoring.title} headingId="settings-scoring-title" />
      </div>
    </ShellPage>
  )
}
