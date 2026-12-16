// The one contract that crosses the preload bridge. Pure types and constants:
// no Node or DOM APIs, because a sandboxed preload cannot load Node built-ins.
//
// Rules for every channel:
// - Expected failures travel as result values. A throw means a bug or an
//   untrusted sender.
// - Each handler validates its renderer-supplied arguments at runtime, because
//   the renderer is untrusted.
// - Event listeners receive only the payload, never Electron's event object.
// - Channel names are `<area>:<action>`, lowercase kebab-case.
//
// To add a channel:
// 1. add its entry to `IpcInvokeContract` or `IpcEventContract`, and to
//    `INVOKE_CHANNELS` or `EVENT_CHANNELS`;
// 2. add the bridge method to `CheckfyBridge` and `BRIDGE_METHODS`;
// 3. implement it in `createBridge` (src/preload/bridge.ts);
// 4. register the main handler with `handleInvoke` (src/main/ipc.ts), or push
//    with `sendEvent`;
// 5. add its default to `installFakeBridge` (src/renderer/test/fake-bridge.ts).

import type { CaptureFrameResult, RegionSelection, SubmitRegionResult } from './capture'
import type { CheckProgress, CheckResult, CheckStarted } from './check'
import type { ClaimDraftResult, ConfirmClaimResult, ReviewTextResult } from './claim'
import type {
  HistoryActionResult,
  HistoryChanged,
  HistoryGetResult,
  HistoryListRequest,
  HistoryListResult,
  HistoryRecheckResult
} from './history'
import type { ModelSelectionState, SelectModelResult } from './model-options'
import type { OpenAnalysisResult, OpenLinkResult, ResultState } from './result'
import type { EditableSettings } from './settings'
import type { ShortcutPreferences, ShortcutStatus } from './shortcuts'
import type { UrlClaimResult } from './url-claim'

export const BRIDGE_KEY = 'checkfy'

export interface AppInfo {
  name: string
  version: string
}

/** Renderer to main request/response channels: `channel: { args, result }`. */
export interface IpcInvokeContract {
  'app:get-info': { args: []; result: AppInfo }
  'shortcut:get-status': { args: []; result: ShortcutStatus }
  'shortcut:apply': { args: [prefs: ShortcutPreferences]; result: ShortcutStatus }
  'capture:get-frame': { args: []; result: CaptureFrameResult }
  'capture:submit-region': { args: [selection: RegionSelection]; result: SubmitRegionResult }
  'capture:cancel': { args: []; result: void }
  'claim:get-draft': { args: []; result: ClaimDraftResult }
  'claim:confirm': { args: [text: string]; result: ConfirmClaimResult }
  'claim:cancel': { args: []; result: void }
  'result:get-state': { args: []; result: ResultState }
  'result:open-analysis': { args: []; result: OpenAnalysisResult }
  'result:open-link': { args: [url: string]; result: OpenLinkResult }
  'model:list': { args: []; result: ModelSelectionState }
  'model:select': { args: [id: string]; result: SelectModelResult }
  'check:cancel': { args: [checkId: string]; result: void }
  'capture:start': { args: []; result: void }
  'claim:review-text': { args: [text: string]; result: ReviewTextResult }
  'settings:get': { args: []; result: EditableSettings }
  'settings:update': { args: [patch: Partial<EditableSettings>]; result: EditableSettings }
  'url:fetch-claim': { args: [url: string]; result: UrlClaimResult }
  'history:list': { args: [request: HistoryListRequest]; result: HistoryListResult }
  'history:get': { args: [id: string]; result: HistoryGetResult }
  'history:delete': { args: [id: string]; result: HistoryActionResult }
  'history:clear': { args: []; result: HistoryActionResult }
  'history:recheck': { args: [id: string]; result: HistoryRecheckResult }
  'window:close': { args: []; result: void }
  'status:set-height': { args: [height: number]; result: void }
}

/**
 * Main to renderer pushes: `channel: payload`. A check starts only from the user's Confirm in a
 * review window; `claim:review-text` only opens that review. `url:fetch-claim` only opens that
 * review too, and so does `history:recheck`. `history:changed` goes to the shell window only.
 */
export interface IpcEventContract {
  'check:started': CheckStarted
  'check:progress': CheckProgress
  'check:finished': CheckResult
  'history:changed': HistoryChanged
}

export type InvokeChannel = keyof IpcInvokeContract
export type EventChannel = keyof IpcEventContract

export const INVOKE_CHANNELS = [
  'app:get-info',
  'shortcut:get-status',
  'shortcut:apply',
  'capture:get-frame',
  'capture:submit-region',
  'capture:cancel',
  'claim:get-draft',
  'claim:confirm',
  'claim:cancel',
  'result:get-state',
  'result:open-analysis',
  'result:open-link',
  'model:list',
  'model:select',
  'check:cancel',
  'capture:start',
  'claim:review-text',
  'settings:get',
  'settings:update',
  'url:fetch-claim',
  'history:list',
  'history:get',
  'history:delete',
  'history:clear',
  'history:recheck',
  'window:close',
  'status:set-height'
] as const satisfies readonly InvokeChannel[]

export const EVENT_CHANNELS = [
  'check:started',
  'check:progress',
  'check:finished',
  'history:changed'
] as const satisfies readonly EventChannel[]

export interface CheckfyBridge {
  getAppInfo(): Promise<AppInfo>
  getShortcutStatus(): Promise<ShortcutStatus>
  applyShortcuts(prefs: ShortcutPreferences): Promise<ShortcutStatus>
  getCaptureFrame(): Promise<CaptureFrameResult>
  submitRegion(selection: RegionSelection): Promise<SubmitRegionResult>
  cancelCapture(): Promise<void>
  getClaimDraft(): Promise<ClaimDraftResult>
  confirmClaim(text: string): Promise<ConfirmClaimResult>
  cancelClaim(): Promise<void>
  getResultState(): Promise<ResultState>
  openAnalysis(): Promise<OpenAnalysisResult>
  openLink(url: string): Promise<OpenLinkResult>
  listModels(): Promise<ModelSelectionState>
  selectModel(id: string): Promise<SelectModelResult>
  cancelCheck(checkId: string): Promise<void>
  startCapture(): Promise<void>
  reviewTextClaim(text: string): Promise<ReviewTextResult>
  getSettings(): Promise<EditableSettings>
  updateSettings(patch: Partial<EditableSettings>): Promise<EditableSettings>
  fetchUrlClaim(url: string): Promise<UrlClaimResult>
  listHistory(request: HistoryListRequest): Promise<HistoryListResult>
  getHistoryEntry(id: string): Promise<HistoryGetResult>
  deleteHistoryEntry(id: string): Promise<HistoryActionResult>
  clearHistory(): Promise<HistoryActionResult>
  recheckHistoryEntry(id: string): Promise<HistoryRecheckResult>
  closeWindow(): Promise<void>
  setStatusHeight(height: number): Promise<void>
  onCheckStarted(listener: (event: CheckStarted) => void): () => void
  onCheckProgress(listener: (event: CheckProgress) => void): () => void
  onCheckFinished(listener: (result: CheckResult) => void): () => void
  onHistoryChanged(listener: (change: HistoryChanged) => void): () => void
}

export const BRIDGE_METHODS = [
  'getAppInfo',
  'getShortcutStatus',
  'applyShortcuts',
  'getCaptureFrame',
  'submitRegion',
  'cancelCapture',
  'getClaimDraft',
  'confirmClaim',
  'cancelClaim',
  'getResultState',
  'openAnalysis',
  'openLink',
  'listModels',
  'selectModel',
  'cancelCheck',
  'startCapture',
  'reviewTextClaim',
  'getSettings',
  'updateSettings',
  'fetchUrlClaim',
  'listHistory',
  'getHistoryEntry',
  'deleteHistoryEntry',
  'clearHistory',
  'recheckHistoryEntry',
  'closeWindow',
  'setStatusHeight',
  'onCheckStarted',
  'onCheckProgress',
  'onCheckFinished',
  'onHistoryChanged'
] as const satisfies readonly (keyof CheckfyBridge)[]

// Compile-time completeness checks. `satisfies` above only proves that every
// listed name is a real key; these prove the reverse, that no key is missing
// from its list. `Assert` rejects anything but `true`, so a missing key makes
// `tsc` fail here and the error names the keys that were left out.
type Assert<T extends true> = T
type Covers<Listed, Required> = [Exclude<Required, Listed>] extends [never]
  ? true
  : { missingFromList: Exclude<Required, Listed> }

type InvokeChannelsCoverContract = Assert<
  Covers<(typeof INVOKE_CHANNELS)[number], InvokeChannel>
>
type EventChannelsCoverContract = Assert<Covers<(typeof EVENT_CHANNELS)[number], EventChannel>>
type BridgeMethodsCoverBridge = Assert<
  Covers<(typeof BRIDGE_METHODS)[number], keyof CheckfyBridge>
>
