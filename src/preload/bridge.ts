import type { IpcRenderer, IpcRendererEvent } from 'electron'
import type { CheckfyBridge, InvokeChannel, IpcInvokeContract } from '../shared/ipc'

export type IpcRendererLike = Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>

function invoke<C extends InvokeChannel>(
  ipc: IpcRendererLike,
  channel: C,
  ...args: IpcInvokeContract[C]['args']
): Promise<IpcInvokeContract[C]['result']> {
  return ipc.invoke(channel, ...args)
}

export function createBridge(ipc: IpcRendererLike): CheckfyBridge {
  return Object.freeze({
    getAppInfo: () => invoke(ipc, 'app:get-info')
  })
}

export function subscribe<P>(
  ipc: IpcRendererLike,
  channel: string,
  listener: (payload: P) => void
): () => void {
  const wrapper = (_event: IpcRendererEvent, payload: P): void => {
    listener(payload)
  }
  ipc.on(channel, wrapper)
  return () => {
    ipc.removeListener(channel, wrapper)
  }
}
