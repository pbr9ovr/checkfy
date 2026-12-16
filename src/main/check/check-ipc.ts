// Sends the check events (started, progress, finished) to every open app window. All sending goes through `sendEvent`.

import type { WebContents } from 'electron'
import { sendEvent } from '../ipc'
import type { CheckEvent } from './check-service'

function deliver(contents: WebContents, event: CheckEvent): void {
  switch (event.type) {
    case 'started':
      sendEvent(contents, 'check:started', event.payload)
      return
    case 'progress':
      sendEvent(contents, 'check:progress', event.payload)
      return
    case 'finished':
      sendEvent(contents, 'check:finished', event.payload)
      return
    default: {
      // A new `CheckEvent` member that is not handled above fails `tsc` here. The message holds no payload.
      const unhandled: never = event
      throw new Error(`unhandled check event type ${String((unhandled as { type: string }).type)}`)
    }
  }
}

export interface CheckWindowLike {
  readonly webContents: WebContents
  isDestroyed(): boolean
}

/**
 * Every open app window gets every event; only the shell and the notification windows listen. A payload holds
 * `CheckStarted`, `CheckProgress` or `CheckResult` fields only, never a key, a header or a provider message.
 */
export function createCheckBroadcaster(
  getWindows: () => readonly CheckWindowLike[]
): (event: CheckEvent) => void {
  return (event) => {
    for (const win of getWindows()) {
      if (win.isDestroyed()) continue
      // A window that closes between the check above and the send throws; the windows after it still get the event.
      try {
        deliver(win.webContents, event)
      } catch {
        console.warn('CHECKFY: a window did not take a check event')
      }
    }
  }
}
