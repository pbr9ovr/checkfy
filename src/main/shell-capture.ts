// A capture started from the shell's own button hides the shell first and brings it back when the
// capture ends. Without that the frozen frame would carry the shell over the content the user wants
// to check. A capture started by the shortcut leaves every window as it is, as before. Pure: the
// shell window, the capture and the clock come through `deps`, so nothing here imports Electron.

/** Windows animates a hidden window out, so the frozen frame is taken after the animation. */
export const SHELL_HIDE_SETTLE_MS = 300

/** The part of the shell window this module uses. */
export interface ShellCaptureWindow {
  isDestroyed(): boolean
  isVisible(): boolean
  isMinimized(): boolean
  hide(): void
  show(): void
}

export interface ShellCaptureDeps {
  /** Freezes the screens and opens the overlays, as the shortcut does. */
  startCapture(): Promise<void>
  isCapturing(): boolean
  /** The open shell window, or `null` when there is none. */
  shellWindow(): ShellCaptureWindow | null
  wait(ms: number): Promise<void>
}

export interface ShellCapture {
  /** Starts a capture from the shell. Does nothing while a capture runs or an earlier start settles. */
  start(): Promise<void>
  /** Called when a capture session ends. Shows the shell if `start` hid it; otherwise does nothing. */
  sessionEnded(): void
}

export function createShellCapture(deps: ShellCaptureDeps): ShellCapture {
  /** True from the `hide()` that `start` made until the shell is shown again. */
  let hidden = false
  let starting = false

  function showHiddenShell(): void {
    if (!hidden) return
    hidden = false
    const shell = deps.shellWindow()
    if (shell !== null && !shell.isDestroyed()) shell.show()
  }

  async function start(): Promise<void> {
    if (starting || deps.isCapturing()) return
    starting = true
    try {
      const shell = deps.shellWindow()
      if (shell !== null && !shell.isDestroyed() && shell.isVisible() && !shell.isMinimized()) {
        shell.hide()
        hidden = true
        await deps.wait(SHELL_HIDE_SETTLE_MS)
      }
      await deps.startCapture()
      // A capture that is running shows the shell when it ends. One that never opened has no end to wait for.
      if (hidden && !deps.isCapturing()) showHiddenShell()
    } catch (error) {
      showHiddenShell()
      throw error
    } finally {
      starting = false
    }
  }

  return { start, sessionEnded: showHiddenShell }
}
