import type { ReviewTextResult } from '../shared/claim'
import type { ResultState } from '../shared/result'
import { parseEditableSettingsPatch, pickEditableSettings } from '../shared/settings'
import type { SettingsStore } from './settings-store'
import { handleWindowInvoke, type ScopedIpcLike } from './window-ipc'

// What the shell window may ask main. Every channel is registered on the shell's own `webContents`, never
// globally: all app windows pass the sender check, so a global handler would answer the capture overlay
// and the review window too. There is no `claim:confirm` here: only a review window can start a check,
// so `claim:review-text` only opens a review. Each handler checks its renderer-supplied arguments.

export interface ShellIpcDeps {
  /** Starts a capture the way the Capture button does: the shell steps aside first. */
  startCapture(): Promise<void>
  /** Opens a review for typed text. Answers why when the text is empty or too long. */
  reviewText(text: string): ReviewTextResult
  settings: Pick<SettingsStore, 'get' | 'update'>
  getResultState(): ResultState
  /** Ends the check `checkId` as cancelled by the user. Does nothing when that check is not the one running. */
  cancelCheck(checkId: string): void
}

export function registerShellHandlers(contents: { ipc: ScopedIpcLike }, deps: ShellIpcDeps): void {
  handleWindowInvoke(contents, 'capture:start', () => deps.startCapture())

  handleWindowInvoke(contents, 'claim:review-text', (text: unknown) => {
    if (typeof text !== 'string') throw new Error('claim:review-text: invalid text')
    return deps.reviewText(text)
  })

  // The store holds more than the shell may see (the model id, the Print Screen choice), so both
  // answers are cut down to the editable settings.
  handleWindowInvoke(contents, 'settings:get', () => pickEditableSettings(deps.settings.get()))

  handleWindowInvoke(contents, 'settings:update', (patch: unknown) => {
    const parsed = parseEditableSettingsPatch(patch)
    if (parsed === null) throw new Error('settings:update: invalid settings')
    return pickEditableSettings(deps.settings.update(parsed))
  })

  handleWindowInvoke(contents, 'result:get-state', () => deps.getResultState())

  // The id says which check the Cancel was shown for, so a newer check is never ended by it. It comes from the
  // renderer, so it is checked at runtime.
  handleWindowInvoke(contents, 'check:cancel', (checkId: unknown) => {
    if (typeof checkId !== 'string') throw new Error('check:cancel: invalid check id')
    deps.cancelCheck(checkId)
  })
}
