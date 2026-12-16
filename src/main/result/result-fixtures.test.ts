import { describe, expect, it } from 'vitest'
import { findCheckResultProblems } from '../../shared/check'
import type { CheckResult } from '../../shared/check'
import { makeCheckResult } from './result-fixtures'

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
