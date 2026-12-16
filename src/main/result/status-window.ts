import type { BrowserWindow } from 'electron'
import type { Rect, Size } from '../../shared/region'
import type { OpenAnalysisResult, ResultState } from '../../shared/result'
import { createSecureWindow } from '../window'
import { handleWindowInvoke } from '../window-ipc'

// The small "check status" window at the top right of the screen. There is at most one. It answers
// its own IPC, so only this window can read the latest result, ask for the full analysis or cancel the
// running check, and the handlers go with the window. Nothing here loads a page or sets web preferences: the window comes
// from `createSecureWindow`, and it is shown without taking keyboard focus.

export const STATUS_WINDOW_SIZE: Size = { width: 400, height: 300 }
export const STATUS_WINDOW_MARGIN = 16

/**
 * The size, clamped to the work area, in its top right corner with `margin` to spare. The top right
 * keeps the window clear of the result popup, which appears at the bottom right.
 */
export function topRightBounds(workArea: Rect, size: Size, margin: number): Rect {
  const width = Math.min(size.width, workArea.width)
  const height = Math.min(size.height, workArea.height)
  return {
    x: Math.max(workArea.x, workArea.x + workArea.width - width - margin),
    y: workArea.y + Math.min(margin, workArea.height - height),
    width,
    height
  }
}

export interface StatusWindowDeps {
  getState(): ResultState
  openAnalysis(): OpenAnalysisResult
  /** Ends the check `checkId` as cancelled by the user. Does nothing when that check is not the one running. */
  cancelCheck(checkId: string): void
  /** The work area to place the window on, read each time a window is created. */
  workArea(): Rect
}

export interface StatusWindowController {
  /** Shows the window without taking focus, creating it when there is none. */
  show(): void
  /** Closes the window, if any. Safe to call at any time. */
  close(): void
  isOpen(): boolean
}

function registerHandlers(win: BrowserWindow, deps: StatusWindowDeps): void {
  handleWindowInvoke(win.webContents, 'result:get-state', () => deps.getState())
  handleWindowInvoke(win.webContents, 'result:open-analysis', () => deps.openAnalysis())
  // Only here, never on the global handlers: every app window passes the sender check, so a global
  // registration would let the capture overlay or the review window cancel a check.
  // The id says which check the Cancel was shown for, so a newer check is never ended by it. It comes from the
  // renderer, so it is checked at runtime.
  handleWindowInvoke(win.webContents, 'check:cancel', (checkId: unknown) => {
    if (typeof checkId !== 'string') throw new Error('check:cancel: invalid check id')
    deps.cancelCheck(checkId)
  })
}

export function createStatusWindow(deps: StatusWindowDeps): StatusWindowController {
  let current: BrowserWindow | null = null

  function liveWindow(): BrowserWindow | null {
    return current !== null && !current.isDestroyed() ? current : null
  }

  return {
    show() {
      const existing = liveWindow()
      if (existing) {
        // The window follows the check events itself, so it only needs to be on screen.
        if (!existing.isVisible()) existing.showInactive()
        return
      }

      const win = createSecureWindow({
        view: 'check-status',
        ...topRightBounds(deps.workArea(), STATUS_WINDOW_SIZE, STATUS_WINDOW_MARGIN),
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        showWhenReady: false
      })
      current = win
      // The window stays on top until the user closes it, so it would otherwise sit in every later
      // screenshot: the overlay's frozen frame and the crop would carry its pixels, and a drag over it
      // would send CHECKFY's own text to OCR. Windows leaves a protected window out of captures.
      win.setContentProtection(true)
      registerHandlers(win, deps)

      // Never `show()`: that would take keyboard focus from the app the user is reading.
      win.once('ready-to-show', () => win.showInactive())
      win.on('closed', () => {
        // An older window's late event must not forget a newer one.
        if (current === win) current = null
      })
    },

    close() {
      const win = current
      current = null
      if (win === null) return
      // Destroyed a tick later, so an invoke reply still in flight goes out first.
      setImmediate(() => {
        if (!win.isDestroyed()) win.destroy()
      })
    },

    isOpen() {
      return liveWindow() !== null
    }
  }
}
