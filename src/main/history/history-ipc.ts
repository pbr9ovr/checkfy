import {
  isHistoryId,
  parseHistoryListRequest,
  type HistoryActionResult,
  type HistoryEntry,
  type HistoryGetResult,
  type HistoryImage,
  type HistoryListResult,
  type HistoryRecheckResult
} from '../../shared/history'
import type { OpenLinkResult } from '../../shared/result'
import type { RecheckClaimInput } from '../claim/claim-flow'
import { citationUrls } from '../result/link-opener'
import type { RecheckOpenResult } from '../review-sources'
import { handleWindowInvoke, type ScopedIpcLike } from '../window-ipc'
import type { HistoryStore } from './history-store'

// What the shell window may ask for History. The channels are registered on the shell's own `webContents`,
// never globally: every app window passes the sender check, so a global handler would answer the review
// window and the capture overlay too. A failed store call is a result value, and a malformed argument is a
// bug and throws. There is no way to start a check from here: `history:recheck` only opens the shared
// review with a saved claim, and only Confirm in that review starts a check. The one thing this window
// remembers is the saved check it has open, so `result:open-link` can answer a click on one of its
// citations and on nothing else. Nothing here logs: the arguments and the results hold claims and URLs.

export interface HistoryIpcDeps {
  store: Pick<HistoryStore, 'list' | 'get' | 'delete' | 'clear'>
  /**
   * Called before the saved check is read. The function it returns opens the review for the saved claim,
   * and refuses (`superseded`) when another review opened, or a page request started, while the check was
   * being read: opening a review replaces the open one, so a late opener must not. It never sends
   * anything: the person confirms in the review.
   */
  beginRecheck(): (input: RecheckClaimInput) => RecheckOpenResult
  /** Opens one citation link if it is on `allowedUrls`. The opener owns the rule and the call that leaves the app. */
  openCitation(url: string, allowedUrls: readonly string[]): Promise<OpenLinkResult>
}

const UNREADABLE = { ok: false, reason: 'unreadable' } as const
const FAILED = { ok: false, reason: 'failed' } as const
const OK = { ok: true } as const

/** What to review again: a screenshot with its saved image, or, with no image to carry, the claim as text. */
function recheckInput(entry: HistoryEntry, image: HistoryImage | null): RecheckClaimInput {
  const { claim, source } = entry.result
  if (source === 'screenshot') {
    return image === null ? { text: claim, source: 'text', image: null } : { text: claim, source, image }
  }
  return { text: claim, source, image: null }
}

export function registerHistoryHandlers(contents: { ipc: ScopedIpcLike }, deps: HistoryIpcDeps): void {
  // The saved check this window last opened. It belongs to this window, so it lives in this closure.
  let openEntry: HistoryEntry | null = null

  function forget(id: string): void {
    if (openEntry !== null && openEntry.id === id) openEntry = null
  }

  handleWindowInvoke(contents, 'history:list', async (request: unknown): Promise<HistoryListResult> => {
    const parsed = parseHistoryListRequest(request)
    if (parsed === null) throw new Error('history:list: invalid request')
    try {
      return { ok: true, page: await deps.store.list(parsed) }
    } catch {
      return UNREADABLE
    }
  })

  handleWindowInvoke(contents, 'history:get', async (id: unknown): Promise<HistoryGetResult> => {
    if (!isHistoryId(id)) throw new Error('history:get: invalid id')
    let answer: HistoryGetResult
    try {
      answer = await deps.store.get(id)
    } catch {
      answer = UNREADABLE
    }
    if (answer.ok) openEntry = answer.entry
    else forget(id)
    return answer
  })

  handleWindowInvoke(contents, 'history:delete', async (id: unknown): Promise<HistoryActionResult> => {
    if (!isHistoryId(id)) throw new Error('history:delete: invalid id')
    try {
      await deps.store.delete(id)
      forget(id)
      return OK
    } catch {
      // The store kept the check, so the window still has it open.
      return FAILED
    }
  })

  handleWindowInvoke(contents, 'history:clear', async (): Promise<HistoryActionResult> => {
    try {
      await deps.store.clear()
      openEntry = null
      return OK
    } catch {
      // Nothing was cleared, so the window still has its check open.
      return FAILED
    }
  })

  handleWindowInvoke(contents, 'history:recheck', async (id: unknown): Promise<HistoryRecheckResult> => {
    if (!isHistoryId(id)) throw new Error('history:recheck: invalid id')
    // Before the first wait: the opener knows what had opened by now.
    const openReview = deps.beginRecheck()
    let found: HistoryGetResult
    try {
      found = await deps.store.get(id)
    } catch {
      forget(id)
      return UNREADABLE
    }
    if (!found.ok) {
      forget(id)
      return { ok: false, reason: found.reason }
    }
    // The input is built from the saved check and nothing else: no text comes from the renderer.
    return openReview(recheckInput(found.entry, found.image))
  })

  handleWindowInvoke(contents, 'result:open-link', (url: unknown): Promise<OpenLinkResult> => {
    if (typeof url !== 'string') throw new Error('result:open-link: invalid url')
    const allowedUrls =
      openEntry === null ? [] : citationUrls({ phase: 'finished', result: openEntry.result })
    return deps.openCitation(url, allowedUrls)
  })
}
