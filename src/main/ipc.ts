import { ipcMain, type WebContents } from 'electron'
import type {
  EventChannel,
  InvokeChannel,
  IpcEventContract,
  IpcInvokeContract
} from '../shared/ipc'
import { getRendererTarget, isAppUrl } from './renderer-target'

export const UNTRUSTED_SENDER_MESSAGE = 'Rejected IPC from an untrusted sender'

/**
 * Registers a typed invoke handler. A call from any frame other than the app's
 * own page is rejected before the handler runs.
 */
export function handleInvoke<C extends InvokeChannel>(
  channel: C,
  handler: (
    ...args: IpcInvokeContract[C]['args']
  ) => IpcInvokeContract[C]['result'] | Promise<IpcInvokeContract[C]['result']>
): void {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!isAppUrl(event.senderFrame?.url ?? '', getRendererTarget())) {
      throw new Error(UNTRUSTED_SENDER_MESSAGE)
    }
    return handler(...(args as IpcInvokeContract[C]['args']))
  })
}

export function sendEvent<C extends EventChannel>(
  contents: WebContents,
  channel: C,
  payload: IpcEventContract[C]
): void {
  if (contents.isDestroyed()) return
  contents.send(channel, payload)
}
