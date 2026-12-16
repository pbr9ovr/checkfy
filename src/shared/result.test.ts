import { describe, expect, it } from 'vitest'
import { CHECK_STATUSES } from './check'
import {
  FIRST_SENTENCE_MIN_CHARS,
  POPUP_AUTO_CLOSE_MS,
  POPUP_EXPLANATION_MAX_CHARS,
  RESULT_STATUSES,
  STATUS_CLAIM_MAX_CHARS,
  STATUS_EXPLANATION_MAX_CHARS,
  firstSentence,
  isCheckFailure,
  shortenText,
  sourceCountLine
} from './result'

describe('RESULT_STATUSES and isCheckFailure', () => {
  it('every CHECK_STATUSES entry is either a result or a failure', () => {
    expect([...RESULT_STATUSES]).toEqual(['rated', 'not-enough-evidence', 'no-results'])

    const failures = CHECK_STATUSES.filter((status) => !RESULT_STATUSES.some((s) => s === status))
    expect(failures).toHaveLength(7)
    for (const status of failures) {
      expect(isCheckFailure(status), status).toBe(true)
    }
    for (const status of RESULT_STATUSES) {
      expect(isCheckFailure(status), status).toBe(false)
    }
  })
})

describe('shortenText', () => {
  it('keeps short text and collapses whitespace', () => {
    expect(shortenText('a\n\n b', 20)).toBe('a b')
    expect(shortenText('  a \t\r\n b  ', 20)).toBe('a b')
    expect(shortenText('abcde', 5)).toBe('abcde')
    expect(shortenText('ab cd', 5)).toBe('ab cd')
  })

  it('cuts at a word boundary with an ellipsis within the limit', () => {
    const text = 'Water boils at\n100 degrees Celsius at sea level, and lower at altitude.'
    const collapsed = 'Water boils at 100 degrees Celsius at sea level, and lower at altitude.'
    for (const limit of [10, 20, 33, 40, 60]) {
      const out = shortenText(text, limit)
      expect(out.length).toBeLessThanOrEqual(limit)
      expect(out.endsWith('…')).toBe(true)
      const head = out.slice(0, -1)
      expect(collapsed.startsWith(head)).toBe(true)
      expect(collapsed[head.length]).toBe(' ')
    }
    expect(shortenText(text, 20)).toBe('Water boils at 100…')
  })

  it('hard-cuts a single long word', () => {
    const out = shortenText('a'.repeat(50), 10)
    expect(out).toBe(`${'a'.repeat(9)}…`)
    expect(out).toHaveLength(10)
  })

  it('never returns more than maxChars', () => {
    expect(shortenText('anything', 0)).toBe('')
    expect(shortenText('anything', -3)).toBe('')
    expect(shortenText('anything', 1)).toBe('…')
  })
})

describe('status window limits', () => {
  it('are the planned numbers', () => {
    expect(STATUS_EXPLANATION_MAX_CHARS).toBe(160)
    expect(STATUS_CLAIM_MAX_CHARS).toBe(140)
  })
})

describe('result popup', () => {
  it('the popup closes after 30 seconds, and shows at most 160 characters of explanation', () => {
    expect(POPUP_AUTO_CLOSE_MS).toBe(30_000)
    expect(POPUP_EXPLANATION_MAX_CHARS).toBe(160)
    expect(FIRST_SENTENCE_MIN_CHARS).toBe(20)
  })

  it('firstSentence cuts after the first full sentence', () => {
    expect(firstSentence('Two sources support the claim. One differs.')).toBe('Two sources support the claim.')
    expect(firstSentence('Do the sources agree on this point? Mostly. Not all.')).toBe(
      'Do the sources agree on this point?'
    )
    expect(firstSentence('Every source agrees on this point! The rest follows.')).toBe(
      'Every source agrees on this point!'
    )
    // A digit or a quote after the space also starts a new sentence.
    expect(firstSentence('The agency reported the figure. 2020 was the year.')).toBe(
      'The agency reported the figure.'
    )
    expect(firstSentence('The agency reported the figure. "Later" it changed.')).toBe(
      'The agency reported the figure.'
    )
    // Whitespace is collapsed first.
    expect(firstSentence('  Two sources\n support the   claim.\tOne differs.  ')).toBe(
      'Two sources support the claim.'
    )
  })

  it('firstSentence keeps abbreviations such as U.S. and e.g. and returns text with no cut whole', () => {
    expect(firstSentence('The U.S. agency said so in 2020. More.')).toBe('The U.S. agency said so in 2020.')
    expect(firstSentence('Sources differ, e.g. Reuters. Others agree.')).toBe('Sources differ, e.g. Reuters.')
    // The next word is lower case, so there is no new sentence.
    expect(firstSentence('The report is dated 3 Jan. and it is long.')).toBe('The report is dated 3 Jan. and it is long.')
    expect(firstSentence('No end mark here')).toBe('No end mark here')
    expect(firstSentence('One sentence only.')).toBe('One sentence only.')
    expect(firstSentence('')).toBe('')
  })

  it('firstSentence cuts only at or after the minimum length', () => {
    // The mark is the 19th character (index 18) and the 21st (index 20).
    const early = `${'a'.repeat(18)}. Next one.`
    expect(early.indexOf('.')).toBe(FIRST_SENTENCE_MIN_CHARS - 2)
    expect(firstSentence(early)).toBe(early)

    const atMinimum = `${'a'.repeat(FIRST_SENTENCE_MIN_CHARS)}. Next one.`
    expect(atMinimum.indexOf('.')).toBe(FIRST_SENTENCE_MIN_CHARS)
    expect(firstSentence(atMinimum)).toBe(`${'a'.repeat(FIRST_SENTENCE_MIN_CHARS)}.`)
  })

  it('sourceCountLine says 1 source and N sources', () => {
    expect(sourceCountLine('supporting', 0)).toBe('++ Supporting: 0 sources')
    expect(sourceCountLine('supporting', 1)).toBe('++ Supporting: 1 source')
    expect(sourceCountLine('supporting', 3)).toBe('++ Supporting: 3 sources')
    expect(sourceCountLine('contradicting', 0)).toBe('-- Contradicting: 0 sources')
    expect(sourceCountLine('contradicting', 1)).toBe('-- Contradicting: 1 source')
    expect(sourceCountLine('contradicting', 3)).toBe('-- Contradicting: 3 sources')
  })
})
