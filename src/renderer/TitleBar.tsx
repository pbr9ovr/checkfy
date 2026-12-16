import { COPY } from '../shared/copy'
import { getBridge } from './bridge'
import './styles/titlebar.css'

/**
 * The title bar of a frameless window that is more than a transient card (the shell, the Full analysis, the
 * claim review): the drag area, with the one close button at its right. There are no minimize or maximize
 * buttons. Main closes the sender's window, as the OS close button did.
 */
export function TitleBar(): React.JSX.Element {
  const close = (): void => {
    // Called at once, not in a promise callback; the try also catches a missing bridge.
    try {
      getBridge()
        .closeWindow()
        .then(undefined, () => undefined)
    } catch {
      // No bridge outside Electron: there is no window to close.
    }
  }

  return (
    <div className="titlebar">
      <button type="button" className="titlebar-close" aria-label={COPY.shell.closeLabel} onClick={close}>
        <span aria-hidden="true">{COPY.shell.closeGlyph}</span>
      </button>
    </div>
  )
}
