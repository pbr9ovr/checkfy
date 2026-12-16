import type { BrowserWindow } from 'electron'
import type { OpenLinkResult, ResultState } from '../../shared/result'
import { createSecureWindow } from '../window'
import { handleWindowClose } from '../window-close'
import { handleWindowInvoke } from '../window-ipc'

// The "Full analysis" window. There is at most one. It answers its own IPC, so only this window can
// read the latest result or ask to open a source link, and the handlers go with the window. Nothing
// here loads a page or sets web preferences: the window comes from `createSecureWindow`.

export const ANALYSIS_WINDOW_OPTIONS = {
  view: 'analysis',
  width: 760,
  height: 680,
  minWidth: 520,
  minHeight: 420
} as const

export interface AnalysisWindowDeps {
  getState(): ResultState
  openLink(url: string): Promise<OpenLinkResult>
}

export interface AnalysisWindowController {
  /** Opens the window, or brings the open one to the front. */
  open(): void
  /** Closes the window, if any. Safe to call at any time. */
  close(): void
  isOpen(): boolean
}

function registerHandlers(win: BrowserWindow, deps: AnalysisWindowDeps): void {
  handleWindowInvoke(win.webContents, 'result:get-state', () => deps.getState())

  // The contract types the argument as a string, but it comes from the renderer, so it is checked
  // at runtime before the opener sees it.
  handleWindowInvoke(win.webContents, 'result:open-link', (url: unknown) => {
    if (typeof url !== 'string') throw new Error('result:open-link: invalid url')
    return deps.openLink(url)
  })

  // The window is frameless, so the X of its own title bar closes it.
  handleWindowClose(win)
}

export function createAnalysisWindow(deps: AnalysisWindowDeps): AnalysisWindowController {
  let current: BrowserWindow | null = null

  function liveWindow(): BrowserWindow | null {
    return current !== null && !current.isDestroyed() ? current : null
  }

  return {
    open() {
      const existing = liveWindow()
      if (existing) {
        if (existing.isMinimized()) existing.restore()
        existing.show()
        existing.focus()
        return
      }

      // `createSecureWindow` shows the window on `ready-to-show`, and showing takes focus.
      const win = createSecureWindow(ANALYSIS_WINDOW_OPTIONS)
      current = win
      registerHandlers(win, deps)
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
