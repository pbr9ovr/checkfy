import { describe, expect, it } from 'vitest'
import { EVIDENCE_CATEGORIES, categoryForRating, categoryOf } from './category'
import type { CheckResult, CheckStatus } from './check'
import { CHECK_STATUSES } from './check'
import { isCheckFailure } from './result'

function resultWith(overrides: Partial<CheckResult>): CheckResult {
  return {
    checkId: 'check-test-1',
    claim: 'Water boils at 100 degrees Celsius at sea level.',
    source: 'screenshot',
    status: 'rated',
    rating: 6,
    supporting: [],
    contradicting: [],
    explanation: 'An explanation.',
    reasoning: '',
    modelId: null,
    finishedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}

describe('EVIDENCE_CATEGORIES', () => {
  it('lists the six categories in order', () => {
    expect([...EVIDENCE_CATEGORIES]).toEqual([
      'strongly-supported',
      'leans-toward',
      'mixed-evidence',
      'leans-against',
      'strongly-contradicted',
      'not-enough-evidence'
    ])
  })
})

describe('categoryForRating', () => {
  it.each([
    [0, 'strongly-contradicted'],
    [1, 'strongly-contradicted'],
    [2, 'strongly-contradicted'],
    [3, 'leans-against'],
    [4, 'leans-against'],
    [5, 'mixed-evidence'],
    [6, 'leans-toward'],
    [7, 'leans-toward'],
    [8, 'strongly-supported'],
    [9, 'strongly-supported'],
    [10, 'strongly-supported']
  ])('rating %i is %s', (rating, category) => {
    expect(categoryForRating(rating)).toBe(category)
  })

  it.each([null, Number.NaN, -1, 11, 5.5, 2.5])('never forces a band for %s', (rating) => {
    expect(categoryForRating(rating)).toBe('not-enough-evidence')
    expect(categoryForRating(rating)).not.toBe('mixed-evidence')
  })
})

describe('categoryOf', () => {
  it('rated gives its band, no-results and not-enough-evidence give Not enough evidence', () => {
    expect(categoryOf(resultWith({ status: 'rated', rating: 9 }))).toBe('strongly-supported')
    expect(categoryOf(resultWith({ status: 'rated', rating: 5 }))).toBe('mixed-evidence')
    expect(categoryOf(resultWith({ status: 'rated', rating: 0 }))).toBe('strongly-contradicted')
    expect(categoryOf(resultWith({ status: 'no-results', rating: null }))).toBe(
      'not-enough-evidence'
    )
    expect(categoryOf(resultWith({ status: 'not-enough-evidence', rating: null }))).toBe(
      'not-enough-evidence'
    )
  })

  it('a rated result with a null rating is Not enough evidence', () => {
    expect(categoryOf(resultWith({ status: 'rated', rating: null }))).toBe('not-enough-evidence')
  })

  const failures = CHECK_STATUSES.filter((status: CheckStatus) => isCheckFailure(status))

  it('has a failure case for every failing status', () => {
    expect(failures).toHaveLength(7)
  })

  it.each(failures)('categoryOf of a %s failure is null', (status) => {
    expect(categoryOf(resultWith({ status, rating: null }))).toBeNull()
    // A stray rating on a failure still never gives a label.
    expect(categoryOf(resultWith({ status, rating: 9 }))).toBeNull()
  })
})
