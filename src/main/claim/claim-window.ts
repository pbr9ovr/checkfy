import { screen, type BrowserWindow } from 'electron'
import type { Rect, Size } from '../../shared/region'
import { createSecureWindow } from '../window'
import { handleWindowClose } from '../window-close'
import { handleWindowInvoke } from '../window-ipc'
import type { ClaimReviewHandle, ClaimReviewSession } from './claim-flow'

// One "Review the claim" window. It answers its own IPC, so only this window can read the draft,
// confirm or cancel it, and the handlers go with the window. Nothing here loads a page or sets web
// preferences: the window comes from `createSecureWindow`.

export const CLAIM_WINDOW_SIZE: Size = { width: 560, height: 520 }

/** The size, clamped to the work area, centred on it. */
export function centeredBounds(workArea: Rect, size: Size): Rect {
  const width = Math.min(size.width, workArea.width)
  const height = Math.min(size.height, workArea.height)
  return {
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2),
    width,
    height
  }
}

/** The work area of the display under the cursor: where the user just dragged. */
export function cursorWorkArea(): Rect {
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
}

function registerSessionHandlers(win: BrowserWindow, session: ClaimReviewSession): void {
  handleWindowInvoke(win.webContents, 'claim:get-draft', () => session.getDraft())

  // The contract types the argument as a string, but it comes from the renderer, so it is checked
  // at runtime before the session sees it.
  handleWindowInvoke(win.webContents, 'claim:confirm', (text: unknown) => {
    if (typeof text !== 'string') throw new Error('claim:confirm: invalid text')
    return session.confirm(text)
  })

  handleWindowInvoke(win.webContents, 'claim:cancel', () => {
    session.cancel()
  })
}

/**
 * Opens the review window, centred on `options.workArea` and shown only once its page is ready.
 * Closing it in any way, the title-bar X and Alt+F4 included, ends the draft through `onClosed`.
 */
export function openClaimReviewWindow(
  session: ClaimReviewSession,
  options: { workArea: Rect }
): ClaimReviewHandle {
  const win = createSecureWindow({
    view: 'claim-review',
    ...centeredBounds(options.workArea, CLAIM_WINDOW_SIZE),
    minWidth: 420,
    minHeight: 420,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    showWhenReady: false
  })

  registerSessionHandlers(win, session)
  // The window is frameless, so the X of its own title bar closes it, and closing ends the draft like Cancel.
  handleWindowClose(win)

  // The app holds foreground rights right after the capture overlay, so the review comes to the front.
  win.once('ready-to-show', () => {
    win.show()
    win.focus()
  })

  return {
    close() {
      if (!win.isDestroyed()) win.destroy()
    },
    onClosed(listener) {
      win.on('closed', listener)
    }
  }
}

/**
 * Turns the session's spellchecker off. On Windows Electron's spellchecker downloads its
 * dictionaries from a remote server, so typing in the review box could reach the network before
 * Confirm. Called once, before any window opens.
 */
export function disableSpellChecker(ses: { setSpellCheckerEnabled(enable: boolean): void }): void {
  ses.setSpellCheckerEnabled(false)
}
