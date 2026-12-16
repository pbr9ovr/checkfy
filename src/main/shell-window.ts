import type { BrowserWindow } from 'electron'
import { createSecureWindow } from './window'

export const SHELL_WINDOW_OPTIONS = {
  view: 'shell',
  width: 720,
  height: 480,
  minWidth: 480,
  minHeight: 320
} as const

let shell: BrowserWindow | null = null

/** Brings the one shell window to the front, opening it first when none exists. */
export function showShellWindow(): BrowserWindow {
  if (shell !== null && !shell.isDestroyed()) {
    if (shell.isMinimized()) shell.restore()
    shell.show()
    shell.focus()
    return shell
  }

  const created = createSecureWindow(SHELL_WINDOW_OPTIONS)
  shell = created
  created.once('closed', () => {
    if (shell === created) shell = null
  })
  return created
}
