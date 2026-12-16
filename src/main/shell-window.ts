import type { BrowserWindow } from 'electron'
import { createSecureWindow } from './window'
import { handleWindowInvoke, type ScopedIpcLike } from './window-ipc'

// Wide enough for the sidebar beside the settings panels; 720 × 480 left them no room. Frameless: the page
// draws its own title bar (the drag area and the close button), and the window stays resizable.
export const SHELL_WINDOW_OPTIONS = {
  view: 'shell',
  width: 960,
  height: 640,
  minWidth: 760,
  minHeight: 520,
  frame: false
} as const

/** Registers handlers that only this window can reach, on the `webContents` of a window that was just created. */
export type ShellHandlerRegistrar = (contents: { ipc: ScopedIpcLike }) => void

export interface ShellWindowDeps {
  /** Called once for every window `show` creates, so a reopened shell answers its channels again. */
  registerHandlers: readonly ShellHandlerRegistrar[]
}

export interface ShellWindow {
  /** Brings the one shell window to the front, opening it first when none exists. */
  show(): BrowserWindow
  /** The open shell window, or `null`. Never creates one. */
  current(): BrowserWindow | null
}

export function createShellWindow(deps: ShellWindowDeps): ShellWindow {
  let shell: BrowserWindow | null = null

  function current(): BrowserWindow | null {
    return shell !== null && !shell.isDestroyed() ? shell : null
  }

  function show(): BrowserWindow {
    const existing = current()
    if (existing !== null) {
      if (existing.isMinimized()) existing.restore()
      existing.show()
      existing.focus()
      return existing
    }

    const created = createSecureWindow(SHELL_WINDOW_OPTIONS)
    shell = created
    created.once('closed', () => {
      if (shell === created) shell = null
    })
    // The title bar's X does what the OS close button did: `close()` ends this window, and the app keeps
    // running with its tray. Only this window's own `webContents` answers it, so no other window can close it.
    handleWindowInvoke(created.webContents, 'window:close', (...extra: unknown[]) => {
      if (extra.length > 0) throw new Error('window:close: takes no arguments')
      created.close()
    })
    for (const register of deps.registerHandlers) register(created.webContents)
    return created
  }

  return { show, current }
}
