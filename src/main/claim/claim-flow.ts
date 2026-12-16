import type { CroppedCapture } from '../../shared/capture'
import {
  checkClaimText,
  type ClaimDraftResult,
  type ClaimSource,
  type ConfirmClaimResult,
  type OcrOutcome,
  type ReviewTextResult,
  type TextClaimSource
} from '../../shared/claim'
import type { RegionCapturedHandler } from '../capture/capture-controller'
import type { ClaimTextReading } from '../ocr/ocr-engine'
import { confirmClaimText, type ConfirmedClaim } from './confirmed-claim'

// Runs one claim from its source to a check. A typed, page-headline or saved claim runs a review from the
// claim to Confirm or Cancel. It is the only code that mints a `ConfirmedClaim`, and only from the user's
// Confirm. The draft lives in this module's memory while the review is open. After Confirm it leaves once,
// through `onClaimConfirmed`. A screenshot has no review: its capture is read into text here, and the text
// read goes straight to `onClaimConfirmed` as the claim the user captured, unless the reading found no text.
// Main runs the check with the claim text only, and History may save the image on this computer. Nothing
// here logs, writes or sends either (the only logs carry an error object). Every collaborator comes through
// `deps`.

/** What leaves a review with its claim: the capture the claim came from, or `null` for text and a URL. */
export interface ClaimConfirmedContext {
  readonly image: CroppedCapture | null
}

/**
 * A saved claim to review again. A screenshot re-check always carries its saved image; a saved
 * screenshot whose image is gone is re-checked as text.
 */
export type RecheckClaimInput =
  | { readonly text: string; readonly source: 'screenshot'; readonly image: CroppedCapture }
  | { readonly text: string; readonly source: TextClaimSource; readonly image: null }

/** What receives a confirmed claim. It is called once per Confirm, never on Cancel. */
export type ClaimConfirmedHandler = (
  claim: ConfirmedClaim,
  context: ClaimConfirmedContext
) => void | Promise<void>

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
  /** Tells the user that a capture produced no claim to check: no text was found, or it could not be read. */
  showCaptureNotice(reason: CaptureNoticeReason): void
}

/** Why a capture was not checked: its reading found no text (`empty`), or the reading failed. */
export type CaptureNoticeReason = Exclude<OcrOutcome, 'found'>

export interface ClaimFlow {
  /**
   * Reads a capture and checks the text read, with no review. A capture whose reading found no text
   * (or failed) is not checked and shows a notice instead. A newer capture, or `cancel`, drops a reading
   * that is still pending. Returns at once. An open review is left alone.
   */
  handleCapture: RegionCapturedHandler
  /**
   * Opens the review for a claim that starts as text, replacing an open review. Returns at once.
   * Refuses empty or over-long text, after trimming, without opening anything.
   */
  handleText(input: { text: string; source: TextClaimSource }): ReviewTextResult
  /**
   * Opens the review for a saved claim, with its source and, for a screenshot, its saved image, replacing
   * an open review. The user confirms there, and nothing is sent before. Refuses empty or over-long text
   * without opening anything.
   */
  handleRecheck(input: RecheckClaimInput): ReviewTextResult
  /** Ends and closes the current review, and drops a pending capture reading. Does nothing when idle. */
  cancel(): void
  hasDraft(): boolean
}

/** What a review starts from: the claim text, and for a capture what reading it produced. */
interface DraftReading {
  text: string
  /** `null` when no reading happened: a typed or URL claim, or a saved screenshot checked again. */
  ocr: OcrOutcome | null
  truncated: boolean
}

/**
 * One review. While it is the current draft it holds its image, if any, and the pending reading;
 * ending it drops both. Each session is bound to its own draft, so a late callback from an old window
 * cannot touch a newer review.
 */
interface Draft {
  /** True once the draft is over. A text draft never has an image, so `image === null` cannot say so. */
  ended: boolean
  source: ClaimSource
  /** The saved screenshot of a re-check, shown in the review. `null` for text. */
  image: CroppedCapture | null
  reading: Promise<DraftReading> | null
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
  // Counts the captures. Only the reading of the newest one may reach the check.
  let captureRun = 0

  /** Starts the reading. A throw or a rejection becomes a failed reading, and no rejection is left unhandled. */
  function startReading(image: CroppedCapture): Promise<DraftReading> {
    try {
      return Promise.resolve(deps.readClaimText(image)).catch(unreadable)
    } catch {
      return Promise.resolve(unreadable())
    }
  }

  /** Ends a draft: it stops being current and drops its image and its reading. The window is not touched. */
  function end(draft: Draft): void {
    if (current === draft) current = null
    draft.ended = true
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
  async function handOff(
    handle: ClaimReviewHandle | null,
    claim: ConfirmedClaim,
    context: ClaimConfirmedContext
  ): Promise<void> {
    closeQuietly(handle)
    try {
      await deps.onClaimConfirmed(claim, context)
    } catch (error) {
      console.error('CHECKFY: claim hand-off failed', error)
    }
  }

  function sessionFor(draft: Draft): ClaimReviewSession {
    return {
      async getDraft(): Promise<ClaimDraftResult> {
        const reading = draft.reading
        if (draft.ended || reading === null) return NO_DRAFT
        const { text, ocr, truncated } = await reading
        // A reading that finishes after Cancel or a newer review goes nowhere.
        if (draft.ended) return NO_DRAFT
        draft.shown = true
        const { image } = draft
        return { ok: true, draft: { text, source: draft.source, ocr, truncated, image } }
      },
      confirm(text: string): ConfirmClaimResult {
        if (current !== draft) return NO_DRAFT
        if (!draft.shown) return { ok: false, reason: 'not-ready' }
        const minted = confirmClaimText(text, draft.source)
        if (!minted.ok) return { ok: false, reason: minted.reason }
        const { claim } = minted
        const { handle } = draft
        // Read before `end`, which drops the image.
        const { image } = draft
        // Committed: later requests answer no-draft, so the hand-off happens once.
        end(draft)
        setImmediate(() => {
          void handOff(handle, claim, { image })
        })
        return { ok: true }
      },
      cancel() {
        end(draft)
        closeQuietly(draft.handle)
      }
    }
  }

  /** Makes `draft` the current review: ends and closes the previous one, then opens the window. */
  function open(draft: Draft): void {
    const previous = current
    if (previous !== null) {
      end(previous)
      closeQuietly(previous.handle)
    }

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

  /** A notice that cannot be shown is logged and goes no further. */
  function noticeQuietly(reason: CaptureNoticeReason): void {
    try {
      deps.showCaptureNotice(reason)
    } catch (error) {
      console.error('CHECKFY: capture notice failed', error)
    }
  }

  /** Reads the capture, then checks what was read. The text read is the claim: nothing asks the user first. */
  function handleCapture(capture: CroppedCapture): void {
    const run = ++captureRun
    void startReading(capture).then(async (reading) => {
      // A reading that finishes after a newer capture or `cancel` goes nowhere.
      if (run !== captureRun) return
      const minted = reading.ocr === 'found' ? confirmClaimText(reading.text, 'screenshot') : null
      if (minted === null || !minted.ok) {
        noticeQuietly(reading.ocr === 'failed' ? 'failed' : 'empty')
        return
      }
      await handOff(null, minted.claim, { image: capture })
    })
  }

  function handleText({ text, source }: { text: string; source: TextClaimSource }): ReviewTextResult {
    const checked = checkClaimText(text)
    if (!checked.ok) return { ok: false, reason: checked.reason }
    open({
      ended: false,
      source,
      image: null,
      reading: Promise.resolve({ text: checked.text, ocr: null, truncated: false }),
      shown: false,
      handle: null
    })
    return { ok: true }
  }

  function handleRecheck(input: RecheckClaimInput): ReviewTextResult {
    const checked = checkClaimText(input.text)
    if (!checked.ok) return { ok: false, reason: checked.reason }
    open({
      ended: false,
      source: input.source,
      image: input.image,
      reading: Promise.resolve({ text: checked.text, ocr: null, truncated: false }),
      shown: false,
      handle: null
    })
    return { ok: true }
  }

  return {
    handleCapture,
    handleText,
    handleRecheck,
    cancel() {
      captureRun += 1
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
