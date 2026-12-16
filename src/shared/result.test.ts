import { describe, expect, it } from 'vitest'
import { CHECK_STATUSES } from './check'
import {
  RESULT_STATUSES,
  STATUS_CLAIM_MAX_CHARS,
  STATUS_EXPLANATION_MAX_CHARS,
  isCheckFailure,
  ratingText,
  shortenText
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

describe('ratingText', () => {
  it('shows an integer from 0 to 10 as n/10', () => {
    expect(ratingText(0)).toBe('0/10')
    expect(ratingText(7)).toBe('7/10')
    expect(ratingText(10)).toBe('10/10')
  })

  it.each([null, 6.5, -1, 11, Number.NaN])('shows N/A and never guesses for %s', (rating) => {
    expect(ratingText(rating)).toBe('N/A')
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
