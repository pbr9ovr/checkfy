// The text of the "result ready" toast. Pure: it reads only the rating, the two citation counts and
// the explanation, which the check pipeline has already sanitised.

import type { CheckResult } from '../../shared/check'
import { COPY, fillCopy } from '../../shared/copy'
import { ratingText, shortenText } from '../../shared/result'

export interface ToastContent {
  title: string
  body: string
}

/**
 * A Windows toast shows a bold title of up to two lines and a body of about four lines. The
 * explanation is cut to fit, and the short scale note follows it:
 * 120 + 1 (the space) + 39 (the note) = 160.
 */
export const TOAST_EXPLANATION_MAX_CHARS = 120
export const TOAST_BODY_MAX_CHARS = 160

export function buildToastContent(result: CheckResult): ToastContent {
  const title = fillCopy(COPY.result.toastTitle, {
    rating: ratingText(result.rating),
    supporting: result.supporting.length,
    contradicting: result.contradicting.length
  })
  const body = `${shortenText(result.explanation, TOAST_EXPLANATION_MAX_CHARS)} ${COPY.result.scaleNoteShort}`
  return { title, body }
}
