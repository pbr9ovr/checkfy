import { handleWindowInvoke, type ScopedIpcLike } from './window-ipc'

/**
 * Answers the parameterless `window:close` channel for `win` alone. The handler lives on this window's own
 * `webContents`, so only this window's page can reach it and it closes this window and no other, and it
 * goes with the window. This is what the X of a frameless window's own title bar calls; `close()` ends the
 * window the way the OS close button did, so its `closed` listeners still run.
 */
export function handleWindowClose(win: { webContents: { ipc: ScopedIpcLike }; close(): void }): void {
  handleWindowInvoke(win.webContents, 'window:close', (...extra: unknown[]) => {
    if (extra.length > 0) throw new Error('window:close: takes no arguments')
    win.close()
  })
}
