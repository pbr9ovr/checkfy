import { COPY } from '../../shared/copy'
import { getBridge } from '../bridge'

/**
 * The title bar of the frameless shell window: the drag area, with the one close button at its right. There
 * are no minimize or maximize buttons. Main closes this window, as the OS close button did.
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
