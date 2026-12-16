import type { BrowserWindow } from 'electron'
import type { Rect, Size } from '../../shared/region'
import type { OpenAnalysisResult, ResultState } from '../../shared/result'
import { createSecureWindow } from '../window'
import { handleWindowInvoke } from '../window-ipc'
import { bottomRightBounds } from './popup-window'

// The small "check status" window at the bottom right of the screen, where the result popup replaces it. There
// is at most one. It answers its own IPC, so only this window can read the latest result, ask for the full
// analysis, cancel the running check or set its own height, and the handlers go with the window. Nothing here
// loads a page or sets web preferences: the window comes from `createSecureWindow`, and it is shown without
// taking keyboard focus.

// The width, and the height until the card has measured itself and asked for its own.
export const STATUS_WINDOW_SIZE: Size = { width: 400, height: 180 }
export const STATUS_WINDOW_MARGIN = 16
// The card's content height is clamped to this range. A taller card scrolls inside the window.
export const STATUS_WINDOW_MIN_HEIGHT = 120
export const STATUS_WINDOW_MAX_HEIGHT = 400

/**
 * `bounds` with its height cut to `contentHeight` (clamped to the range above, and to the work area), where
 * `chrome` is what the window adds around its content. The bottom edge stays where it is, so a taller card
 * grows upward and a window at the bottom right never leaves the screen.
 */
export function fitStatusBounds(bounds: Rect, chrome: number, contentHeight: number, workArea: Rect): Rect {
  const content = Math.min(
    Math.max(Math.ceil(contentHeight), STATUS_WINDOW_MIN_HEIGHT),
    STATUS_WINDOW_MAX_HEIGHT
  )
  const height = Math.min(content + chrome, workArea.height)
  return { x: bounds.x, y: bounds.y + bounds.height - height, width: bounds.width, height }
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

function registerHandlers(win: BrowserWindow, deps: StatusWindowDeps, workArea: Rect): void {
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
  // The card says how tall its content is. It comes from the renderer, so it is checked at runtime.
  handleWindowInvoke(win.webContents, 'status:set-height', (height: unknown) => {
    if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0) {
      throw new Error('status:set-height: invalid height')
    }
    if (win.isDestroyed()) return
    const bounds = win.getBounds()
    const chrome = bounds.height - win.getContentBounds().height
    win.setBounds(fitStatusBounds(bounds, chrome, height, workArea))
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

      const workArea = deps.workArea()
      const win = createSecureWindow({
        view: 'check-status',
        ...bottomRightBounds(workArea, STATUS_WINDOW_SIZE, STATUS_WINDOW_MARGIN),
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
      registerHandlers(win, deps, workArea)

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
