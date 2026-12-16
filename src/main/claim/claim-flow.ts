import type { CroppedCapture } from '../../shared/capture'
import type { ClaimDraftResult, ConfirmClaimResult } from '../../shared/claim'
import type { RegionCapturedHandler } from '../capture/capture-controller'
import type { ClaimTextReading } from '../ocr/ocr-engine'
import { confirmClaimText, type ConfirmedClaim } from './confirmed-claim'

// Runs one review from a capture to Confirm or Cancel. It is the only code that mints a
// `ConfirmedClaim`, and only from the user's Confirm. The draft and its image live in this module's
// memory while the review is open and nowhere else: neither is logged, written or sent from here (the
// only logs carry an error object), and the one hand-off after Confirm is `onClaimConfirmed`. Every
// collaborator comes through `deps`.

/** What receives a confirmed claim. It is called once per Confirm, never on Cancel. */
export type ClaimConfirmedHandler = (claim: ConfirmedClaim) => void | Promise<void>

/** What one review window may ask main. A session answers `no-draft` once its draft has ended. */
export interface ClaimReviewSession {
  getDraft(): Promise<ClaimDraftResult>
  confirm(text: string): ConfirmClaimResult
  cancel(): void
}

export interface ClaimReviewHandle {
  close(): void
  /** Calls `listener` when the window closes, however it closes. */
  onClosed(listener: () => void): void
}

export interface ClaimFlowDeps {
  /** Reads the text of the capture. A rejection counts as a failed reading. */
  readClaimText(image: CroppedCapture): Promise<ClaimTextReading>
  openReviewWindow(session: ClaimReviewSession): ClaimReviewHandle
  onClaimConfirmed: ClaimConfirmedHandler
}

export interface ClaimFlow {
  /** Opens the review for a capture, replacing an open one. Returns at once. */
  handleCapture: RegionCapturedHandler
  /** Ends and closes the current review. Does nothing when idle. */
  cancel(): void
  hasDraft(): boolean
}

/**
 * One review. While it is the current draft it holds the image and the pending reading; ending it
 * drops both. Each session is bound to its own draft, so a late callback from an old window cannot
 * touch a newer review.
 */
interface Draft {
  image: CroppedCapture | null
  reading: Promise<ClaimTextReading> | null
  /** True once the window has received the draft. Main accepts a Confirm only after that. */
  shown: boolean
  handle: ClaimReviewHandle | null
}

const NO_DRAFT = { ok: false, reason: 'no-draft' } as const

function unreadable(): ClaimTextReading {
  return { text: '', ocr: 'failed', truncated: false }
}

export function createClaimFlow(deps: ClaimFlowDeps): ClaimFlow {
  let current: Draft | null = null

  /** Starts the reading. A throw or a rejection becomes a failed reading, and no rejection is left unhandled. */
  function startReading(image: CroppedCapture): Promise<ClaimTextReading> {
    try {
      return Promise.resolve(deps.readClaimText(image)).catch(unreadable)
    } catch {
      return Promise.resolve(unreadable())
    }
  }

  /** Ends a draft: it stops being current and drops its image and its reading. The window is not touched. */
  function end(draft: Draft): void {
    if (current === draft) current = null
    draft.image = null
    draft.reading = null
  }

  /** A window that fails to close must not stop the caller from finishing. */
  function closeQuietly(handle: ClaimReviewHandle | null): void {
    try {
      handle?.close()
    } catch (error) {
      console.error('CHECKFY: review window close failed', error)
    }
  }

  /** Runs on the turn after the reply, so the window has its answer before it is destroyed. */
  async function handOff(handle: ClaimReviewHandle | null, claim: ConfirmedClaim): Promise<void> {
    closeQuietly(handle)
    try {
      await deps.onClaimConfirmed(claim)
    } catch (error) {
      console.error('CHECKFY: claim hand-off failed', error)
    }
  }

  function sessionFor(draft: Draft): ClaimReviewSession {
    return {
      async getDraft(): Promise<ClaimDraftResult> {
        const reading = draft.reading
        if (current !== draft || reading === null) return NO_DRAFT
        const { text, ocr, truncated } = await reading
        // A reading that finishes after Cancel or a newer capture goes nowhere.
        const image = draft.image
        if (current !== draft || image === null) return NO_DRAFT
        draft.shown = true
        return { ok: true, draft: { text, ocr, truncated, image } }
      },
      confirm(text: string): ConfirmClaimResult {
        if (current !== draft) return NO_DRAFT
        if (!draft.shown) return { ok: false, reason: 'not-ready' }
        const minted = confirmClaimText(text)
        if (!minted.ok) return { ok: false, reason: minted.reason }
        const { claim } = minted
        const { handle } = draft
        // Committed: later requests answer no-draft, so the hand-off happens once.
        end(draft)
        setImmediate(() => {
          void handOff(handle, claim)
        })
        return { ok: true }
      },
      cancel() {
        end(draft)
        closeQuietly(draft.handle)
      }
    }
  }

  function handleCapture(capture: CroppedCapture): void {
    const previous = current
    if (previous !== null) {
      end(previous)
      closeQuietly(previous.handle)
    }

    const draft: Draft = { image: capture, reading: startReading(capture), shown: false, handle: null }
    current = draft
    try {
      draft.handle = deps.openReviewWindow(sessionFor(draft))
    } catch (error) {
      end(draft)
      throw error
    }
    draft.handle.onClosed(() => {
      if (current === draft) end(draft)
    })
  }

  return {
    handleCapture,
    cancel() {
      const draft = current
      if (draft === null) return
      end(draft)
      closeQuietly(draft.handle)
    },
    hasDraft() {
      return current !== null
    }
  }
}
