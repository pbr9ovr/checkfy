import type { BrowserWindow } from 'electron'
import type { Rect, Size } from '../../shared/region'
import type { OpenAnalysisResult, ResultState } from '../../shared/result'
import { createSecureWindow } from '../window'
import { handleWindowInvoke } from '../window-ipc'

// The result popup: a small frameless window at the bottom right of the screen under the pointer. There is
// at most one. It answers its own IPC, so only this window can read the latest result or ask for the full
// analysis, and the handlers go with the window. Nothing here loads a page or sets web preferences: the
// window comes from `createSecureWindow`, and it is shown without taking keyboard focus.

export const POPUP_WINDOW_SIZE: Size = { width: 380, height: 300 }
export const POPUP_WINDOW_MARGIN = 16

/**
 * The size, clamped to the work area, in its bottom right corner with `margin` to spare. The window
 * never starts left of or above the work area, however small it is.
 */
export function bottomRightBounds(workArea: Rect, size: Size, margin: number): Rect {
  const width = Math.min(size.width, workArea.width)
  const height = Math.min(size.height, workArea.height)
  return {
    x: Math.max(workArea.x, workArea.x + workArea.width - width - margin),
    y: Math.max(workArea.y, workArea.y + workArea.height - height - margin),
    width,
    height
  }
}

export interface PopupWindowDeps {
  getState(): ResultState
  openAnalysis(): OpenAnalysisResult
  /** The work area to place the window on, read each time a popup is shown. */
  workArea(): Rect
}

export interface PopupWindowController {
  /** Shows a new popup without taking focus. A popup that is already open is replaced. */
  show(): void
  /** Closes the popup, if any. Safe to call at any time. */
  close(): void
  isOpen(): boolean
}

function registerHandlers(win: BrowserWindow, deps: PopupWindowDeps): void {
  handleWindowInvoke(win.webContents, 'result:get-state', () => deps.getState())
  handleWindowInvoke(win.webContents, 'result:open-analysis', () => deps.openAnalysis())
}

export function createPopupWindow(deps: PopupWindowDeps): PopupWindowController {
  let current: BrowserWindow | null = null

  function liveWindow(): BrowserWindow | null {
    return current !== null && !current.isDestroyed() ? current : null
  }

  // Forgets the window at once and destroys it a tick later, so an invoke reply still in flight goes out first.
  function release(): void {
    const win = current
    current = null
    if (win === null) return
    setImmediate(() => {
      if (!win.isDestroyed()) win.destroy()
    })
  }

  return {
    show() {
      release()

      // `focusable` keeps its default, so a keyboard user can reach the popup with Alt+Tab.
      const win = createSecureWindow({
        view: 'result-popup',
        ...bottomRightBounds(deps.workArea(), POPUP_WINDOW_SIZE, POPUP_WINDOW_MARGIN),
        frame: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        showWhenReady: false
      })
      current = win
      // The popup stays on top until it closes, so it would otherwise sit in the next screenshot: the
      // overlay's frozen frame and the crop would carry its pixels, and a drag over it would send CHECKFY's
      // own text to OCR. Windows leaves a protected window out of captures.
      win.setContentProtection(true)
      registerHandlers(win, deps)

      // Never `show()`: that would take keyboard focus from the app the user is reading.
      win.once('ready-to-show', () => win.showInactive())
      win.on('closed', () => {
        // An older window's late event must not forget a newer one.
        if (current === win) current = null
      })
    },

    close: release,

    isOpen() {
      return liveWindow() !== null
    }
  }
}
