import { COPY } from '../../../shared/copy'
import { ModelPanel } from '../../models/ModelPanel'
import { ShortcutPanel } from '../../shortcuts/ShortcutPanel'
import { ScoringExplanation } from '../ScoringExplanation'
import { ShellPage } from '../ShellPage'
import { ReviewCaptureSetting } from './ReviewCaptureSetting'

/**
 * Settings: the AI model choice, the screenshot review toggle, the capture shortcut and the scoring in
 * words, each in its own `.settings-section`. The scoring explanation is read-only.
 */
export function SettingsPage(): React.JSX.Element {
  return (
    <ShellPage id="settings">
      <div className="settings-section">
        <ModelPanel />
      </div>
      <ReviewCaptureSetting />
      <div className="settings-section">
        <ShortcutPanel />
      </div>
      <div className="settings-section">
        <ScoringExplanation title={COPY.scoring.title} headingId="settings-scoring-title" />
      </div>
    </ShellPage>
  )
}
