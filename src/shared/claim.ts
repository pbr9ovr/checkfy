// Types and the one text rule for the claim review between the review window
// (renderer), the preload bridge and main. No Node or DOM APIs: `src/shared`
// is compiled by both the node and the web projects.

import type { CroppedCapture } from './capture'

/** The most characters a claim may have, counted in UTF-16 units like a textarea's `maxLength`. */
export const CLAIM_MAX_LENGTH = 1000

/** Where a claim came from: a screenshot, typed or pasted text, or the text of a link. */
export const CLAIM_SOURCES = ['screenshot', 'text', 'url'] as const

export type ClaimSource = (typeof CLAIM_SOURCES)[number]

/** The sources whose claim starts as text. */
export type TextClaimSource = Exclude<ClaimSource, 'screenshot'>

export function isClaimSource(value: unknown): value is ClaimSource {
  return typeof value === 'string' && (CLAIM_SOURCES as readonly string[]).includes(value)
}

/** What reading the screenshot produced: text, no text, or a read that failed. */
export type OcrOutcome = 'found' | 'empty' | 'failed'

/**
 * The review window's starting point: the claim text and where it came from. A screenshot claim
 * also carries what reading it produced and, when the preview is on, the capture itself.
 */
export interface ClaimDraft {
  /** The claim text: the normalised text read from the image (or `''`), or the trimmed text the user gave. */
  text: string
  source: ClaimSource
  /** What reading the screenshot produced. `null` when no reading happened: a typed or URL claim, or a saved screenshot checked again. */
  ocr: OcrOutcome | null
  /** True when the read text was cut down to `CLAIM_MAX_LENGTH`. */
  truncated: boolean
  /** The cropped capture, shown as a preview. `null` for a text or URL claim, and for a capture when the preview is off. */
  image: CroppedCapture | null
}

export type ClaimDraftResult = { ok: true; draft: ClaimDraft } | { ok: false; reason: 'no-draft' }

export type ClaimTextProblem = 'empty' | 'too-long'

/** What opening a review for a claim that starts as text answers: opened, or why the text was refused. */
export type ReviewTextResult = { ok: true } | { ok: false; reason: ClaimTextProblem }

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
