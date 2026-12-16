import { describe, expect, it } from 'vitest'
import {
  CHECKFY_DEFAULT_MODEL_ID,
  CHECK_STAGES,
  CHECK_STATUSES,
  RATING_MAX,
  RATING_MIN,
  findCheckResultProblems,
  type Citation,
  type CheckResult
} from './check'
import { CLAIM_SOURCES } from './claim'

function citation(id: string, url = `https://example.org/${id}`): Citation {
  return { id, url, title: `Title ${id}`, snippet: `Snippet ${id}` }
}

const RATED: CheckResult = {
  checkId: 'check-1',
  claim: 'Water boils at 100 degrees Celsius at sea level.',
  source: 'screenshot',
  status: 'rated',
  rating: 6,
  supporting: [citation('r1'), citation('r2')],
  contradicting: [citation('r3')],
  explanation: 'Two sources support the claim and one reports a lower boiling point.',
  reasoning: 'Sources [r1] and [r2] agree. Source [r3] reports a lower boiling point.',
  modelId: CHECKFY_DEFAULT_MODEL_ID,
  finishedAt: '2026-01-01T00:00:00.000Z'
}

const NOT_RATED: CheckResult = {
  checkId: 'check-2',
  claim: 'Water boils at 100 degrees Celsius at sea level.',
  source: 'text',
  status: 'no-results',
  rating: null,
  supporting: [],
  contradicting: [],
  explanation: 'The search found no sources for this claim, so there is no rating.',
  reasoning: '',
  modelId: CHECKFY_DEFAULT_MODEL_ID,
  finishedAt: '2026-01-01T00:00:00.000Z'
}

describe('check constants', () => {
  it('CHECKFY_DEFAULT_MODEL_ID is checkfy-default', () => {
    expect(CHECKFY_DEFAULT_MODEL_ID).toBe('checkfy-default')
  })

  it('rating bounds are 0 and 10', () => {
    expect(RATING_MIN).toBe(0)
    expect(RATING_MAX).toBe(10)
  })

  it('CHECK_STATUSES are unique and include rated and not-enough-evidence', () => {
    expect(new Set(CHECK_STATUSES).size).toBe(CHECK_STATUSES.length)
    expect(CHECK_STATUSES).toEqual(expect.arrayContaining(['rated', 'not-enough-evidence']))
  })

  it('CHECK_STAGES are searching, then assessing', () => {
    expect([...CHECK_STAGES]).toEqual(['searching', 'assessing'])
  })
})

describe('findCheckResultProblems', () => {
  it('accepts FAKE-like rated and N/A results', () => {
    expect(findCheckResultProblems(RATED)).toEqual([])
    expect(findCheckResultProblems(NOT_RATED)).toEqual([])
  })

  it('accepts a not-enough-evidence result that keeps its citations and reasoning', () => {
    const result: CheckResult = {
      ...RATED,
      status: 'not-enough-evidence',
      rating: null,
      supporting: [citation('r1')],
      contradicting: [],
      reasoning: 'Source [r1] is the only one found.'
    }
    expect(findCheckResultProblems(result)).toEqual([])
  })

  it('accepts the rating bounds 0 and 10', () => {
    expect(findCheckResultProblems({ ...RATED, rating: RATING_MIN })).toEqual([])
    expect(findCheckResultProblems({ ...RATED, rating: RATING_MAX })).toEqual([])
  })

  it('a result with an unknown source has one problem naming it', () => {
    const result = { ...RATED, source: 'fax' } as unknown as CheckResult
    const problems = findCheckResultProblems(result)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('"fax"')
    for (const source of CLAIM_SOURCES) {
      expect(findCheckResultProblems({ ...RATED, source })).toEqual([])
    }
  })

  it('flags a status that is not in CHECK_STATUSES', () => {
    const result = { ...NOT_RATED, status: 'verified' } as unknown as CheckResult
    expect(findCheckResultProblems(result)).toHaveLength(1)
  })

  it('flags rating/status mismatches, one invariant each', () => {
    // A rating on a result that is not rated breaks only "rated iff rating".
    expect(findCheckResultProblems({ ...NOT_RATED, rating: 5 })).toHaveLength(1)
    // A null rating on a rated result breaks only "rated iff rating".
    expect(findCheckResultProblems({ ...RATED, rating: null })).toHaveLength(1)
    // Out-of-range or fractional ratings on a rated result break only the range invariant.
    for (const rating of [6.5, -1, 11]) {
      expect(findCheckResultProblems({ ...RATED, rating })).toHaveLength(1)
    }
  })

  it('names different problems for the range and the status mismatch', () => {
    const [range] = findCheckResultProblems({ ...RATED, rating: 6.5 })
    const [mismatch] = findCheckResultProblems({ ...RATED, rating: null })
    expect(range).not.toBe(mismatch)
  })

  it('flags citation and text problems', () => {
    // An id on both sides counts as a duplicate.
    const bothSides: CheckResult = {
      ...RATED,
      supporting: [citation('r1'), citation('r2')],
      contradicting: [citation('r2')],
      reasoning: 'Sources [r1] and [r2] disagree.'
    }
    const bothSidesProblems = findCheckResultProblems(bothSides)
    expect(bothSidesProblems).toHaveLength(1)
    expect(bothSidesProblems[0]).toContain('r2')

    // A repeated id on one side too.
    const repeated: CheckResult = {
      ...RATED,
      supporting: [citation('r1'), citation('r1')],
      reasoning: 'Source [r1] agrees.'
    }
    expect(findCheckResultProblems(repeated)).toHaveLength(1)

    // A javascript: URL.
    const badUrl: CheckResult = {
      ...RATED,
      supporting: [citation('r1', 'javascript:alert(1)'), citation('r2')]
    }
    const urlProblems = findCheckResultProblems(badUrl)
    expect(urlProblems).toHaveLength(1)
    expect(urlProblems[0]).toContain('javascript:alert(1)')

    // A URL that does not parse at all.
    const unparsable: CheckResult = {
      ...RATED,
      supporting: [citation('r1', 'not a url'), citation('r2')]
    }
    expect(findCheckResultProblems(unparsable)).toHaveLength(1)

    // The explanation is 1 to 240 characters.
    expect(findCheckResultProblems({ ...RATED, explanation: '' })).toHaveLength(1)
    expect(findCheckResultProblems({ ...RATED, explanation: 'x'.repeat(240) })).toEqual([])
    expect(findCheckResultProblems({ ...RATED, explanation: 'x'.repeat(241) })).toHaveLength(1)

    // Model text that holds what the pipeline removes: a marker or a link in the explanation, a marker in the
    // reasoning that names no shown citation, a link in the reasoning.
    const withMarker = findCheckResultProblems({ ...RATED, explanation: 'Two sources [r1] agree.' })
    expect(withMarker).toHaveLength(1)
    expect(withMarker[0]).toContain('explanation')
    expect(findCheckResultProblems({ ...RATED, explanation: 'Two agree [R9].' })).toHaveLength(1)
    const withLink = findCheckResultProblems({ ...RATED, explanation: 'See https://evil.example now.' })
    expect(withLink).toHaveLength(1)
    expect(withLink[0]).toContain('explanation')
    expect(findCheckResultProblems({ ...RATED, explanation: 'See www.evil.example now.' })).toHaveLength(1)

    const uncited = findCheckResultProblems({ ...RATED, reasoning: 'Sources [r1] and [r9] agree.' })
    expect(uncited).toHaveLength(1)
    expect(uncited[0]).toContain('r9')
    expect(findCheckResultProblems({ ...RATED, reasoning: 'Sources [r3] and [R1] agree.' })).toEqual([])
    const reasoningLink = findCheckResultProblems({ ...RATED, reasoning: 'See http://evil.example/x.' })
    expect(reasoningLink).toHaveLength(1)
    expect(reasoningLink[0]).toContain('reasoning')

    // Citations or reasoning on a result that failed.
    const failedWithCitations: CheckResult = {
      ...NOT_RATED,
      status: 'search-failed',
      supporting: [citation('r1')]
    }
    expect(findCheckResultProblems(failedWithCitations)).toHaveLength(1)
    const failedWithReasoning: CheckResult = {
      ...NOT_RATED,
      status: 'search-failed',
      reasoning: 'Source [r1] says so.'
    }
    expect(findCheckResultProblems(failedWithReasoning)).toHaveLength(1)
  })

  it('reports each broken invariant separately', () => {
    const result: CheckResult = {
      ...NOT_RATED,
      status: 'model-failed',
      rating: 3,
      explanation: '',
      supporting: [citation('r1')],
      contradicting: [citation('r1', 'ftp://example.org/r1')]
    }
    // rated iff rating, duplicate id, scheme, explanation length, citations on a failed result.
    expect(findCheckResultProblems(result)).toHaveLength(5)
  })
})
