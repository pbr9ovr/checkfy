import type { IpcRenderer, IpcRendererEvent } from 'electron'
import type { CheckProgress, CheckResult, CheckStarted } from '../shared/check'
import type { HistoryChanged } from '../shared/history'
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
  const bridge: CheckfyBridge = {
    getAppInfo: () => invoke(ipc, 'app:get-info'),
    getShortcutStatus: () => invoke(ipc, 'shortcut:get-status'),
    applyShortcuts: (prefs) => invoke(ipc, 'shortcut:apply', prefs),
    getCaptureFrame: () => invoke(ipc, 'capture:get-frame'),
    submitRegion: (selection) => invoke(ipc, 'capture:submit-region', selection),
    cancelCapture: () => invoke(ipc, 'capture:cancel'),
    getClaimDraft: () => invoke(ipc, 'claim:get-draft'),
    confirmClaim: (text) => invoke(ipc, 'claim:confirm', text),
    cancelClaim: () => invoke(ipc, 'claim:cancel'),
    getResultState: () => invoke(ipc, 'result:get-state'),
    openAnalysis: () => invoke(ipc, 'result:open-analysis'),
    openLink: (url) => invoke(ipc, 'result:open-link', url),
    listModels: () => invoke(ipc, 'model:list'),
    selectModel: (id) => invoke(ipc, 'model:select', id),
    cancelCheck: (checkId) => invoke(ipc, 'check:cancel', checkId),
    startCapture: () => invoke(ipc, 'capture:start'),
    reviewTextClaim: (text) => invoke(ipc, 'claim:review-text', text),
    getSettings: () => invoke(ipc, 'settings:get'),
    updateSettings: (patch) => invoke(ipc, 'settings:update', patch),
    fetchUrlClaim: (url) => invoke(ipc, 'url:fetch-claim', url),
    listHistory: (request) => invoke(ipc, 'history:list', request),
    getHistoryEntry: (id) => invoke(ipc, 'history:get', id),
    deleteHistoryEntry: (id) => invoke(ipc, 'history:delete', id),
    clearHistory: () => invoke(ipc, 'history:clear'),
    recheckHistoryEntry: (id) => invoke(ipc, 'history:recheck', id),
    closeWindow: () => invoke(ipc, 'window:close'),
    setStatusHeight: (height) => invoke(ipc, 'status:set-height', height),
    onCheckStarted: (listener) => subscribe<CheckStarted>(ipc, 'check:started', listener),
    onCheckProgress: (listener) => subscribe<CheckProgress>(ipc, 'check:progress', listener),
    onCheckFinished: (listener) => subscribe<CheckResult>(ipc, 'check:finished', listener),
    onHistoryChanged: (listener) => subscribe<HistoryChanged>(ipc, 'history:changed', listener)
  }
  return Object.freeze(bridge)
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
