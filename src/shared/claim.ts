// Types and the one text rule for the claim review between the review window
// (renderer), the preload bridge and main. No Node or DOM APIs: `src/shared`
// is compiled by both the node and the web projects.

import type { CroppedCapture } from './capture'

/** The most characters a claim may have, counted in UTF-16 units like a textarea's `maxLength`. */
export const CLAIM_MAX_LENGTH = 1000

/** What reading the screenshot produced: text, no text, or a read that failed. */
export type OcrOutcome = 'found' | 'empty' | 'failed'

/** The review window's starting point: the text read from the capture and the capture itself. */
export interface ClaimDraft {
  /** The normalised text read from the image, or `''`. */
  text: string
  ocr: OcrOutcome
  /** True when the read text was cut down to `CLAIM_MAX_LENGTH`. */
  truncated: boolean
  /** The cropped capture, shown as a preview. */
  image: CroppedCapture
}

export type ClaimDraftResult = { ok: true; draft: ClaimDraft } | { ok: false; reason: 'no-draft' }

export type ClaimTextProblem = 'empty' | 'too-long'

export type ConfirmClaimResult =
  | { ok: true }
  | { ok: false; reason: ClaimTextProblem | 'not-ready' | 'no-draft' }

/**
 * The single rule for a claim's text: the review window uses it to enable the button and main
 * uses it at the gate. Trims both ends, then rejects an empty or over-long result.
 */
export function checkClaimText(
  text: string
): { ok: true; text: string } | { ok: false; reason: ClaimTextProblem } {
  const trimmed = text.trim()
  if (trimmed.length === 0) return { ok: false, reason: 'empty' }
  if (trimmed.length > CLAIM_MAX_LENGTH) return { ok: false, reason: 'too-long' }
  return { ok: true, text: trimmed }
}
