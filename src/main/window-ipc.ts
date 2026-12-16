import type { InvokeChannel, IpcInvokeContract } from '../shared/ipc'
import { UNTRUSTED_SENDER_MESSAGE } from './ipc'
import { getRendererTarget, isAppUrl } from './renderer-target'

/** The part of a window's own `webContents.ipc` this module uses. */
export interface ScopedIpcLike {
  handle(
    channel: string,
    listener: (event: { senderFrame?: { url: string } | null }, ...args: unknown[]) => unknown
  ): void
}

/**
 * Registers a typed invoke handler that only the given window can reach. The
 * global handler gets the arguments but not the sender, so it cannot tell which
 * window asked; a window's own handler answers before the global IPC object and
 * knows its window. A call from any frame other than the app's own page is
 * rejected before the handler runs. The handler dies with the window, so there
 * is nothing to dispose.
 */
export function handleWindowInvoke<C extends InvokeChannel>(
  contents: { ipc: ScopedIpcLike },
  channel: C,
  handler: (
    ...args: IpcInvokeContract[C]['args']
  ) => IpcInvokeContract[C]['result'] | Promise<IpcInvokeContract[C]['result']>
): void {
  contents.ipc.handle(channel, async (event, ...args) => {
    if (!isAppUrl(event.senderFrame?.url ?? '', getRendererTarget())) {
      throw new Error(UNTRUSTED_SENDER_MESSAGE)
    }
    return handler(...(args as IpcInvokeContract[C]['args']))
  })
}
