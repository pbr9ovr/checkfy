import type { BrowserWindow } from 'electron'
import {
  parseRegionSelection,
  type CaptureFrameResult,
  type RegionSelection,
  type SubmitRegionResult
} from '../../shared/capture'
import { createSecureWindow } from '../window'
import { handleWindowInvoke } from '../window-ipc'
import type { DisplayLike } from './frames'

// One frameless, always-on-top window per display. Each window answers its own
// IPC, so main knows which display's overlay asked for a frame or sent a
// selection. Nothing here loads a page or sets web preferences: the window
// comes from `createSecureWindow`.

/** What one overlay may ask of the capture session that opened it. */
export interface OverlaySession {
  getFrame(): CaptureFrameResult
  submit(selection: RegionSelection): SubmitRegionResult
  cancel(): void
}

export interface OverlayHandle {
  readonly displayId: number
  close(): void
  onClosed(listener: () => void): void
}

function sameBounds(a: DisplayLike['bounds'], b: DisplayLike['bounds']): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

function registerSessionHandlers(win: BrowserWindow, session: OverlaySession): void {
  handleWindowInvoke(win.webContents, 'capture:get-frame', () => session.getFrame())

  // The contract types the argument as a selection, but it comes from the
  // renderer, so it is checked at runtime before the session sees it.
  handleWindowInvoke(win.webContents, 'capture:submit-region', (selection: unknown) => {
    const parsed = parseRegionSelection(selection)
    if (parsed === null) throw new Error('capture:submit-region: invalid selection')
    return session.submit(parsed)
  })

  handleWindowInvoke(win.webContents, 'capture:cancel', () => {
    session.cancel()
  })
}

/**
 * Opens the overlay for one display, shown only once its page is ready. The
 * window never moves to another display; when Windows places it at other bounds
 * (mixed DPI), the display's own bounds are applied once before it shows.
 */
export function openOverlayWindow(
  display: DisplayLike,
  session: OverlaySession,
  options: { focus: boolean }
): OverlayHandle {
  const { bounds } = display
  const win = createSecureWindow({
    view: 'capture',
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    thickFrame: false,
    showWhenReady: false
  })

  registerSessionHandlers(win, session)

  function destroy(): void {
    if (!win.isDestroyed()) win.destroy()
  }

  win.once('ready-to-show', () => {
    // 'screen-saver' puts the overlay above the Windows taskbar.
    win.setAlwaysOnTop(true, 'screen-saver')
    if (!sameBounds(win.getBounds(), bounds)) win.setBounds(bounds)
    win.show()
    if (options.focus) win.focus()
  })

  // A page that fails to load never shows, and one whose process dies cannot
  // answer Esc. Either would hold the session for good, so the window goes and
  // its `closed` event ends the session.
  win.webContents.on('render-process-gone', destroy)
  win.webContents.on('did-fail-load', (_event, _code, _description, _url, isMainFrame) => {
    if (isMainFrame) destroy()
  })

  return {
    displayId: display.id,
    close: destroy,
    onClosed(listener) {
      win.on('closed', listener)
    }
  }
}
