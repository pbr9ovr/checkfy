// The local text-reading interface and what the review screen needs from it.
// An engine reads a PNG crop on this machine and nothing else; `readClaimText`
// turns any engine's answer, failure or silence into a draft the user can edit.

import type { CroppedCapture } from '../../shared/capture'
import { CLAIM_MAX_LENGTH, type OcrOutcome } from '../../shared/claim'

/** Reads the text in an image. Implementations must work without a network. */
export interface OcrEngine {
  /** Reads the text of the PNG crop on this machine. Rejects on any failure. */
  recognize(image: CroppedCapture): Promise<string>
  /** Stops any worker now, or as soon as it has started. Safe at any time; never throws. */
  dispose(): void
}

/** What the review screen starts from, before it has an image attached. */
export interface ClaimTextReading {
  text: string
  ocr: OcrOutcome
  /** True when the text was cut down to `CLAIM_MAX_LENGTH`. */
  truncated: boolean
}

/** Long enough for the first read's worker start on a slow machine. */
export const OCR_TIMEOUT_MS = 30_000

const CONTROL_AND_ZERO_WIDTH = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\uFEFF]/g
const SOFT_HYPHEN_BREAK = /(?<=\p{L})-\n(?=\p{Ll})/gu
const HARD_HYPHEN_BREAK = /-\n(?=\S)/g
const WHITESPACE_RUN = /\s+/g

/**
 * Turns raw engine output into one paragraph: a claim has no line breaks, so the
 * screenshot's layout is dropped. A word split across lines by a hyphen is joined,
 * and any other hyphen at a line end is kept.
 */
export function normalizeOcrText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_AND_ZERO_WIDTH, '')
    .replace(SOFT_HYPHEN_BREAK, '')
    .replace(HARD_HYPHEN_BREAK, '-')
    .replace(WHITESPACE_RUN, ' ')
    .trim()
}

const TIMED_OUT = Symbol('ocr timed out')

const FAILED: ClaimTextReading = { text: '', ocr: 'failed', truncated: false }

function failedReading(err: unknown): ClaimTextReading {
  console.warn('CHECKFY: text extraction failed', err)
  return { ...FAILED }
}

// The newest read on each engine. A replaced capture's read keeps running, and its timeout must not
// stop the worker a newer read now uses: `dispose` stops whatever worker is current, not the one
// the timed-out read started on.
const latestRead = new WeakMap<OcrEngine, number>()

function disposeQuietly(engine: OcrEngine): void {
  try {
    engine.dispose()
  } catch {
    // A worker that is already gone has nothing left to stop.
  }
}

function readingFromText(raw: string): ClaimTextReading {
  const normalized = normalizeOcrText(raw)
  if (normalized.length === 0) return { text: '', ocr: 'empty', truncated: false }
  if (normalized.length <= CLAIM_MAX_LENGTH) {
    return { text: normalized, ocr: 'found', truncated: false }
  }
  let cut = normalized.slice(0, CLAIM_MAX_LENGTH)
  const last = cut.charCodeAt(cut.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1)
  return { text: cut.trimEnd(), ocr: 'found', truncated: true }
}

/**
 * Reads the text of a capture. Never rejects: a failure, a throw or a timeout is a
 * `failed` reading with no text. A timeout also disposes the engine so the next capture
 * starts a fresh worker, but only when no newer read has started on the same engine since.
 */
export async function readClaimText(
  engine: OcrEngine,
  image: CroppedCapture,
  options: { timeoutMs?: number } = {}
): Promise<ClaimTextReading> {
  const thisRead = (latestRead.get(engine) ?? 0) + 1
  latestRead.set(engine, thisRead)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const recognition = engine.recognize(image)
    // If the timer wins, a later rejection of this promise must not go unhandled.
    recognition.catch(() => undefined)
    const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => resolve(TIMED_OUT), options.timeoutMs ?? OCR_TIMEOUT_MS)
    })
    const raw = await Promise.race([recognition, timeout])
    if (raw === TIMED_OUT) {
      if (latestRead.get(engine) === thisRead) disposeQuietly(engine)
      return failedReading(new Error('text extraction timed out'))
    }
    return readingFromText(raw)
  } catch (err) {
    return failedReading(err)
  } finally {
    clearTimeout(timer)
  }
}
