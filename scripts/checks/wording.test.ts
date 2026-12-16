import { describe, expect, it } from 'vitest'
import { COPY } from '../../src/shared/copy'
import {
  ALLOWED_PHRASES,
  BANNED_WORDING,
  collectCopyStrings,
  findBannedWording
} from './wording-rules'

function groupsOf(text: string): string[] {
  const groupById = new Map(BANNED_WORDING.map((rule) => [rule.id, rule.group]))
  return findBannedWording(text).map((hit) => groupById.get(hit.ruleId) as string)
}

describe('findBannedWording', () => {
  it('catches probability wording', () => {
    for (const text of ['probability', 'Probably', '73%', 'likelihood', 'confidence']) {
      expect(groupsOf(text), text).toContain('probability')
    }
  })

  it('catches verdict wording', () => {
    for (const text of [
      'This claim is true',
      'FALSE',
      'Verdict',
      'fake',
      'debunked',
      'is accurate'
    ]) {
      expect(groupsOf(text), text).toContain('verdict')
    }
  })

  it('catches every listed word form', () => {
    const words = [
      'probability',
      'probabilities',
      'probable',
      'probably',
      'improbable',
      'likely',
      'unlikely',
      'likelihood',
      'chance',
      'chances',
      'odds',
      'percent',
      'percentage',
      'confidence',
      'confident',
      'true',
      'untrue',
      'truth',
      'truthful',
      'false',
      'falsehood',
      'verdict',
      'fake',
      'hoax',
      'debunk',
      'debunked',
      'misleading',
      'lie',
      'lies',
      'is correct',
      'is incorrect',
      'is accurate',
      'is inaccurate',
      'is right',
      'is wrong'
    ]
    for (const word of words) {
      expect(findBannedWording(word), word).not.toHaveLength(0)
    }
  })

  it('respects word boundaries', () => {
    for (const text of ['construe', 'falsetto', 'oddsmaker', 'believe', 'untruthfulness']) {
      expect(findBannedWording(text), text).toEqual([])
    }
  })

  it('allows neutral phrasing', () => {
    for (const text of [
      'Evidence support from 0 to 10. It rates the sources found, not the claim.',
      'N/A: not enough evidence',
      'Correct the claim text',
      'fact-check'
    ]) {
      expect(findBannedWording(text), text).toEqual([])
    }
  })

  it('matches "is <adjective>" across any whitespace', () => {
    expect(findBannedWording('it is  wrong')).toHaveLength(1)
    expect(findBannedWording('it is\nwrong')).toHaveLength(1)
    expect(findBannedWording('this is wronged')).toEqual([])
  })

  it('reports the rule id, the matched text and the index', () => {
    const hits = findBannedWording('It is FALSE here')
    expect(hits).toEqual([{ ruleId: expect.any(String), match: 'FALSE', index: 6 }])
  })

  it('reports every hit in order of appearance within a rule', () => {
    const hits = findBannedWording('false and false')
    expect(hits.map((hit) => hit.index)).toEqual([0, 10])
  })

  it('gives the same answer on repeated calls (no regex lastIndex state)', () => {
    const first = findBannedWording('probability of 73%')
    const second = findBannedWording('probability of 73%')
    expect(second).toEqual(first)
    expect(first.length).toBeGreaterThanOrEqual(2)
    expect(findBannedWording('plain words')).toEqual([])
    expect(findBannedWording('probability of 73%')).toEqual(first)
  })

  it('has unique rule ids, case-insensitive patterns and a reason for each rule', () => {
    const ids = BANNED_WORDING.map((rule) => rule.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const rule of BANNED_WORDING) {
      expect(rule.pattern.flags, rule.id).toContain('i')
      expect(rule.reason, rule.id).not.toBe('')
    }
  })
})

describe('ALLOWED_PHRASES', () => {
  const caption = COPY.category.caption

  it('is exactly the category caption', () => {
    expect([...ALLOWED_PHRASES]).toEqual([COPY.category.caption])
  })

  it('allows the caption and nothing near it', () => {
    for (const text of [
      caption,
      `${caption}.`,
      `${caption}++ Supporting`,
      `${caption}Two sources`,
      `Leans toward ${caption}`
    ]) {
      expect(findBannedWording(text), text).toEqual([])
    }

    for (const text of [
      `${caption}ful`,
      caption.toLowerCase(),
      'The probability of truth',
      'Evidence support, probability of truth'
    ]) {
      expect(findBannedWording(text), text).not.toHaveLength(0)
    }

    expect(findBannedWording(`${caption} 80%`).map((hit) => hit.ruleId)).toEqual(['percent-sign'])
  })

  it('masking keeps the indexes of other hits', () => {
    const text = `False. ${caption} then 80%`
    const hits = findBannedWording(text)
    expect(hits.map((hit) => [hit.ruleId, hit.match, hit.index])).toEqual([
      ['false', 'False', 0],
      ['percent-sign', '%', text.indexOf('%')]
    ])
  })
})

describe('collectCopyStrings', () => {
  it('walks nested objects and arrays with readable paths', () => {
    expect(collectCopyStrings({ app: { name: 'A' }, list: ['x', 'y'] })).toEqual([
      { path: 'app.name', text: 'A' },
      { path: 'list[0]', text: 'x' },
      { path: 'list[1]', text: 'y' }
    ])
  })

  it('throws on a non-string leaf and names its path', () => {
    expect(() => collectCopyStrings({ a: { b: 1 } })).toThrow('COPY leaf at a.b is not a string')
    expect(() => collectCopyStrings({ list: ['x', null] })).toThrow(
      'COPY leaf at list[1] is not a string'
    )
    for (const leaf of [undefined, null, true, 3, () => '']) {
      expect(() => collectCopyStrings({ a: leaf })).toThrow('COPY leaf at a is not a string')
    }
  })
})

describe('COPY wording', () => {
  it('every COPY string is free of banned wording', () => {
    const problems = collectCopyStrings(COPY).flatMap(({ path, text }) =>
      findBannedWording(text).map((hit) => `${path}: "${hit.match}" (${hit.ruleId}) in "${text}"`)
    )
    expect(problems, problems.join('\n')).toEqual([])
  })

  it('COPY holds only strings', () => {
    expect(() => collectCopyStrings(COPY)).not.toThrow()
    expect(() => collectCopyStrings({ a: () => '' })).toThrow('COPY leaf at a is not a string')
  })
})
