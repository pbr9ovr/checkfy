// Sends the two check events to every open app window. All sending goes through `sendEvent`.

import type { WebContents } from 'electron'
import { sendEvent } from '../ipc'
import type { CheckEvent } from './check-service'

export interface CheckWindowLike {
  readonly webContents: WebContents
  isDestroyed(): boolean
}

/**
 * Every open app window gets every event; only the shell and the notification windows listen. A payload holds
 * `CheckStarted` or `CheckResult` fields only, never a key, a header or a provider message.
 */
export function createCheckBroadcaster(
  getWindows: () => readonly CheckWindowLike[]
): (event: CheckEvent) => void {
  return (event) => {
    for (const win of getWindows()) {
      if (win.isDestroyed()) continue
      // A window that closes between the check above and the send throws; the windows after it still get the event.
      try {
        if (event.type === 'started') sendEvent(win.webContents, 'check:started', event.payload)
        else sendEvent(win.webContents, 'check:finished', event.payload)
      } catch {
        console.warn('CHECKFY: a window did not take a check event')
      }
    }
  }
}
