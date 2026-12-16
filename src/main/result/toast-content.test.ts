import { describe, expect, it } from 'vitest'
import { findBannedWording } from '../../../scripts/checks/wording-rules'
import { findCheckResultProblems } from '../../shared/check'
import type { CheckResult } from '../../shared/check'
import { COPY } from '../../shared/copy'
import { makeCheckResult, makeCitation } from './result-fixtures'
import {
  TOAST_BODY_MAX_CHARS,
  TOAST_EXPLANATION_MAX_CHARS,
  buildToastContent
} from './toast-content'

/**
 * Short words only, so a cut always has a word boundary close to the limit. The words are 5 and
 * 4 letters long, so a text of this length never ends on a space.
 */
function explanationOfLength(length: number): string {
  const text = 'alpha beta '.repeat(Math.ceil(length / 11)).slice(0, length)
  if (text.endsWith(' ')) throw new Error(`a text of ${length} characters ends on a space`)
  return text
}

function makeNotApplicable(): CheckResult {
  return makeCheckResult({
    status: 'no-results',
    rating: null,
    supporting: [],
    contradicting: [],
    reasoning: '',
    explanation: 'The search found no sources for this claim, so there is no rating.'
  })
}

function makeLongExplanation(): CheckResult {
  return makeCheckResult({ explanation: explanationOfLength(240) })
}

describe('buildToastContent', () => {
  it("a rated result gives 'Evidence support 6/10 · ++2 · --1'", () => {
    expect(buildToastContent(makeCheckResult()).title).toBe('Evidence support 6/10 · ++2 · --1')
  })

  it('rating 0 gives 0/10, never N/A', () => {
    const { title } = buildToastContent(makeCheckResult({ rating: 0 }))
    expect(title).toBe('Evidence support 0/10 · ++2 · --1')
  })

  it("a null rating gives 'Evidence support N/A · ++0 · --0' and no digit before /10", () => {
    const { title } = buildToastContent(makeNotApplicable())
    expect(title).toBe('Evidence support N/A · ++0 · --0')
    expect(title).not.toMatch(/\d\/10/)
  })

  it('counts are the array lengths', () => {
    const supporting = [
      makeCitation('r1', 'example.org'),
      makeCitation('r2', 'example.com'),
      makeCitation('r3', 'example.net')
    ]
    const { title } = buildToastContent(makeCheckResult({ supporting, contradicting: [] }))
    expect(title).toBe('Evidence support 6/10 · ++3 · --0')
  })

  it('a short explanation is kept whole and followed by the short scale note', () => {
    const result = makeCheckResult()
    expect(buildToastContent(result).body).toBe(
      `${result.explanation} ${COPY.result.scaleNoteShort}`
    )
  })

  it('a 240-character explanation is cut at a word boundary with … and the body fits', () => {
    const result = makeLongExplanation()
    expect(result.explanation).toHaveLength(240)
    const { body } = buildToastContent(result)
    expect(body.length).toBeLessThanOrEqual(TOAST_BODY_MAX_CHARS)
    expect(body.endsWith(COPY.result.scaleNoteShort)).toBe(true)
    const shown = body.slice(0, body.indexOf('…'))
    expect(body).toContain('…')
    expect(shown.length).toBeLessThan(TOAST_EXPLANATION_MAX_CHARS)
    // The text before the ellipsis is a prefix of the explanation that ends on a whole word.
    expect(result.explanation.startsWith(shown)).toBe(true)
    expect(result.explanation.charAt(shown.length)).toBe(' ')
  })

  it('newlines and runs of spaces in the explanation become single spaces', () => {
    const { body } = buildToastContent(
      makeCheckResult({ explanation: 'First line\n\nsecond   line\tthird' })
    )
    expect(body).toBe(`First line second line third ${COPY.result.scaleNoteShort}`)
  })

  it('toast text has no banned wording', () => {
    for (const result of [makeCheckResult(), makeNotApplicable(), makeLongExplanation()]) {
      const { title, body } = buildToastContent(result)
      expect(findBannedWording(`${title} ${body}`)).toEqual([])
    }
  })

  it('scaleNoteShort fits the budget', () => {
    expect(COPY.result.scaleNoteShort.length).toBeLessThanOrEqual(
      TOAST_BODY_MAX_CHARS - TOAST_EXPLANATION_MAX_CHARS - 1
    )
  })
})

describe('result fixtures', () => {
  it('are valid CheckResults', () => {
    expect(findCheckResultProblems(makeCheckResult())).toEqual([])
    expect(findCheckResultProblems(makeNotApplicable())).toEqual([])
    expect(findCheckResultProblems(makeLongExplanation())).toEqual([])
    expect(findCheckResultProblems(makeCheckResult({ rating: 0 }))).toEqual([])
  })

  it('the rated fixture has two supporting citations on two hosts and one contradicting', () => {
    const result = makeCheckResult()
    expect(result.supporting.map((c) => new URL(c.url).host)).toEqual([
      'example.org',
      'example.com'
    ])
    expect(result.contradicting.map((c) => c.id)).toEqual(['r3'])
  })
})
