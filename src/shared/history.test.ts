import { describe, expect, it } from 'vitest'
import { CHECKFY_DEFAULT_MODEL_ID, type Citation, type CheckResult } from './check'
import { CLAIM_MAX_LENGTH } from './claim'
import { categoryOf } from './category'
import {
  HISTORY_FORMAT_VERSION,
  HISTORY_ID_PATTERN,
  HISTORY_PAGE_MAX,
  HISTORY_PAGE_SIZE,
  HISTORY_SUMMARY_CLAIM_MAX,
  findHistoryEntryProblems,
  findHistorySummaryProblems,
  isHistoryId,
  parseHistoryListRequest,
  summarizeHistoryEntry,
  type HistoryEntry
} from './history'

const ID = '1765886400000-0a1b2c3d'

function citation(id: string): Citation {
  return {
    id,
    url: `https://example.org/${id}`,
    title: `Title ${id}`,
    snippet: `Snippet ${id}`
  }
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

const NOT_ENOUGH: CheckResult = {
  ...RATED,
  source: 'text',
  status: 'not-enough-evidence',
  rating: null,
  contradicting: [],
  reasoning: 'Sources [r1] and [r2] agree, but two sources are too few to rate the claim.'
}

const NO_RESULTS: CheckResult = {
  ...RATED,
  source: 'url',
  status: 'no-results',
  rating: null,
  supporting: [],
  contradicting: [],
  reasoning: '',
  modelId: null
}

function entryOf(result: CheckResult, screenshot: HistoryEntry['screenshot'] = null): HistoryEntry {
  const category = categoryOf(result)
  if (category === null) throw new Error('fixture is a failure')
  return {
    version: HISTORY_FORMAT_VERSION,
    id: ID,
    savedAt: '2026-01-01T00:00:01.000Z',
    category,
    result,
    screenshot
  }
}

const ENTRY = entryOf(RATED, { width: 640, height: 480 })

/** A copy of `ENTRY` with `result` fields replaced. */
function withResult(overrides: Record<string, unknown>): unknown {
  return { ...ENTRY, result: { ...RATED, ...overrides } }
}

describe('history constants', () => {
  it('has the format the store writes', () => {
    expect(HISTORY_FORMAT_VERSION).toBe(1)
    expect(HISTORY_PAGE_SIZE).toBe(50)
    expect(HISTORY_PAGE_MAX).toBe(100)
    expect(HISTORY_SUMMARY_CLAIM_MAX).toBe(160)
    expect(HISTORY_ID_PATTERN.test(ID)).toBe(true)
  })
})

describe('isHistoryId', () => {
  it('accepts a 13-digit time and 8 lowercase hex', () => {
    expect(isHistoryId(ID)).toBe(true)
    expect(isHistoryId('0000000000000-00000000')).toBe(true)
  })

  it.each([
    '',
    '../x',
    '1765886400000-0A1B2C3D',
    '1765886400000-0a1b2c3d/',
    '1765886400000-0a1b2c3d.json',
    '..\\1765886400000-0a1b2c3d',
    '1765886400000-0a1b2c3d\n',
    '176588640000-0a1b2c3d',
    null,
    1,
    undefined
  ])('refuses %o', (value) => {
    expect(isHistoryId(value)).toBe(false)
  })
})

describe('parseHistoryListRequest', () => {
  it.each([
    null,
    [],
    'x',
    {},
    { limit: 0 },
    { before: null, limit: 0 },
    { before: null, limit: 101 },
    { before: null, limit: 1.5 },
    { before: null, limit: '10' },
    { before: '../x', limit: 10 },
    { before: undefined, limit: 10 },
    { before: null, limit: 10, extra: 1 },
    JSON.parse('{"__proto__":{},"before":null,"limit":5}')
  ])('refuses %o', (value) => {
    expect(parseHistoryListRequest(value)).toBeNull()
  })

  it('keeps a valid request and copies it', () => {
    const input = { before: ID, limit: HISTORY_PAGE_MAX }
    const parsed = parseHistoryListRequest(input)

    expect(parsed).toEqual({ before: ID, limit: 100 })
    expect(parsed).not.toBe(input)
    expect(parseHistoryListRequest({ before: null, limit: 1 })).toEqual({ before: null, limit: 1 })
  })
})

describe('summarizeHistoryEntry', () => {
  it('cuts the claim, counts both sides, and carries only the list fields', () => {
    const long = entryOf({ ...RATED, claim: 'word '.repeat(300).trim(), source: 'text' })
    const summary = summarizeHistoryEntry(long)

    expect(Object.keys(summary).sort()).toEqual(
      [
        'category',
        'claim',
        'contradictingCount',
        'hasScreenshot',
        'id',
        'savedAt',
        'source',
        'supportingCount'
      ].sort()
    )
    expect(summary.claim.length).toBeLessThanOrEqual(HISTORY_SUMMARY_CLAIM_MAX)
    expect(summary.claim.endsWith('…')).toBe(true)
    expect(summary).toMatchObject({
      id: ID,
      savedAt: '2026-01-01T00:00:01.000Z',
      source: 'text',
      category: 'leans-toward',
      supportingCount: 2,
      contradictingCount: 1,
      hasScreenshot: false
    })
  })

  it('marks a screenshot entry', () => {
    expect(summarizeHistoryEntry(ENTRY).hasScreenshot).toBe(true)
    expect(summarizeHistoryEntry(ENTRY).source).toBe('screenshot')
  })

  it('produces a summary that passes its own check', () => {
    for (const result of [RATED, NOT_ENOUGH, NO_RESULTS]) {
      expect(findHistorySummaryProblems(summarizeHistoryEntry(entryOf(result)))).toEqual([])
    }
  })
})

describe('findHistoryEntryProblems', () => {
  it.each([
    ['rated', entryOf(RATED)],
    ['not-enough-evidence', entryOf(NOT_ENOUGH)],
    ['no-results', entryOf(NO_RESULTS)],
    ['screenshot with its size', ENTRY]
  ])('a valid %s entry has no problem', (_name, entry) => {
    expect(findHistoryEntryProblems(entry)).toEqual([])
  })

  it('does not change a valid entry that went through JSON', () => {
    expect(findHistoryEntryProblems(JSON.parse(JSON.stringify(ENTRY)))).toEqual([])
  })

  it.each<[string, unknown]>([
    ['a wrong version', { ...ENTRY, version: 2 }],
    ['a bad id', { ...ENTRY, id: '../1765886400000-0a1b2c3d' }],
    ['a non-ISO savedAt', { ...ENTRY, savedAt: '2026-01-01' }],
    ['an impossible savedAt', { ...ENTRY, savedAt: 'not a date' }],
    ['rating 11', withResult({ rating: 11 })],
    ['a rated result with a null rating', withResult({ rating: null })],
    ['a failure status', { ...entryOf(RATED), result: { ...RATED, status: 'offline', rating: null } }],
    ['a cancelled status', { ...entryOf(RATED), result: { ...RATED, status: 'cancelled', rating: null } }],
    ['a category that differs from the result', { ...ENTRY, category: 'strongly-supported' }],
    ['an unknown category', { ...ENTRY, category: 'sort-of-true' }],
    ['an unknown source', withResult({ source: 'radio' })],
    [
      'a javascript: citation url',
      withResult({ supporting: [{ ...citation('r1'), url: 'javascript:alert(1)' }] })
    ],
    ['a screenshot on a text result', { ...entryOf(NOT_ENOUGH), screenshot: { width: 10, height: 10 } }],
    ['a screenshot width of 0', { ...ENTRY, screenshot: { width: 0, height: 480 } }],
    ['a fractional screenshot height', { ...ENTRY, screenshot: { width: 640, height: 480.5 } }],
    ['a missing screenshot field', { ...ENTRY, screenshot: undefined }],
    ['an empty claim', withResult({ claim: '' })],
    ['a blank claim', withResult({ claim: '   ' })],
    ['a claim over CLAIM_MAX_LENGTH', withResult({ claim: 'a'.repeat(CLAIM_MAX_LENGTH + 1) })]
  ])('an entry with %s has a problem', (_name, entry) => {
    const problems = findHistoryEntryProblems(entry)

    expect(problems.length).toBeGreaterThan(0)
    expect(problems.every((problem) => typeof problem === 'string' && problem !== '')).toBe(true)
  })

  it('accepts a claim of exactly CLAIM_MAX_LENGTH', () => {
    expect(findHistoryEntryProblems(withResult({ claim: 'a'.repeat(CLAIM_MAX_LENGTH) }))).toEqual([])
  })

  it('holds at most 100 citations a side, so every entry it accepts has a summary that passes its own check', () => {
    const many = (side: string, count: number): Citation[] =>
      Array.from({ length: count }, (_, i) => citation(`${side}${i}`))

    const reasoning = 'Many sources were read.'
    const atCap = withResult({ supporting: many('s', 100), contradicting: many('c', 100), reasoning })
    const over = withResult({ supporting: many('s', 101), reasoning })

    expect(findHistoryEntryProblems(atCap)).toEqual([])
    expect(findHistorySummaryProblems(summarizeHistoryEntry(atCap as HistoryEntry))).toEqual([])
    expect(findHistoryEntryProblems(over)).toEqual(['result.supporting must hold at most 100 citations'])
    expect(findHistoryEntryProblems(withResult({ contradicting: many('c', 101), reasoning }))).toEqual([
      'result.contradicting must hold at most 100 citations'
    ])
  })

  it.each<[unknown]>([
    [null],
    [[]],
    ['x'],
    [1],
    [{}],
    [{ version: 1 }],
    [{ version: 1, id: ID, result: null }],
    [{ version: 1, id: ID, result: { supporting: 'x' } }],
    [{ version: 1, id: ID, result: { ...RATED, supporting: [null] } }],
    [{ version: 1, id: ID, result: { ...RATED, contradicting: [{ id: 1 }] } }],
    [{ version: 1, id: ID, result: { ...RATED, explanation: 5 } }],
    [{ version: 1, id: ID, result: { ...RATED, rating: '6' } }],
    [{ version: 1, id: ID, result: { ...RATED, modelId: 3 } }]
  ])('never throws on %o and reports a problem', (value) => {
    expect(() => findHistoryEntryProblems(value)).not.toThrow()
    expect(findHistoryEntryProblems(value).length).toBeGreaterThan(0)
  })

  it('does not run the result checks on a result of the wrong shape', () => {
    const problems = findHistoryEntryProblems({ ...ENTRY, result: { ...RATED, supporting: 'x' } })

    expect(problems.length).toBeGreaterThan(0)
  })
})

describe('findHistorySummaryProblems', () => {
  const SUMMARY = summarizeHistoryEntry(ENTRY)

  it('accepts a summary from summarizeHistoryEntry', () => {
    expect(findHistorySummaryProblems(SUMMARY)).toEqual([])
    expect(findHistorySummaryProblems(JSON.parse(JSON.stringify(SUMMARY)))).toEqual([])
  })

  it.each<[string, unknown]>([
    ['a bad id', { ...SUMMARY, id: 'x' }],
    ['a non-ISO savedAt', { ...SUMMARY, savedAt: 'yesterday' }],
    ['an unknown source', { ...SUMMARY, source: 'radio' }],
    ['an unknown category', { ...SUMMARY, category: 'maybe' }],
    ['an empty claim', { ...SUMMARY, claim: '' }],
    ['a claim over 160', { ...SUMMARY, claim: 'a'.repeat(HISTORY_SUMMARY_CLAIM_MAX + 1) }],
    ['a negative count', { ...SUMMARY, supportingCount: -1 }],
    ['a count over 100', { ...SUMMARY, contradictingCount: 101 }],
    ['a fractional count', { ...SUMMARY, supportingCount: 1.5 }],
    ['a non-boolean hasScreenshot', { ...SUMMARY, hasScreenshot: 'yes' }],
    ['null', null],
    ['an array', []],
    ['a string', 'x']
  ])('refuses a summary with %s', (_name, value) => {
    expect(findHistorySummaryProblems(value).length).toBeGreaterThan(0)
  })

  it('accepts a claim of exactly 160 and counts of 0 and 100', () => {
    const edge = {
      ...SUMMARY,
      claim: 'a'.repeat(HISTORY_SUMMARY_CLAIM_MAX),
      supportingCount: 0,
      contradictingCount: 100
    }

    expect(findHistorySummaryProblems(edge)).toEqual([])
  })
})
