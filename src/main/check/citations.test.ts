import { describe, expect, it } from 'vitest'
import type { SearchResult } from '../../shared/check'
import {
  EXPLANATION_MAX_CHARS,
  REASONING_MAX_CHARS,
  parseModelAssessment,
  sanitizeModelText,
  validateCitations
} from './citations'

function results(count: number): SearchResult[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `r${i + 1}`,
    url: `https://host${i + 1}.example/page`,
    title: `Title ${i + 1}`,
    snippet: `Snippet ${i + 1}`
  }))
}

const assessmentJson = JSON.stringify({
  supporting: ['r1', 'r2'],
  contradicting: ['r3'],
  explanation: 'Two sources agree.',
  reasoning: 'Detail with [r1] and [r2].'
})

describe('constants', () => {
  it('pins the text limits', () => {
    expect(EXPLANATION_MAX_CHARS).toBe(240)
    expect(REASONING_MAX_CHARS).toBe(4000)
  })
})

describe('parseModelAssessment', () => {
  const expected = {
    supporting: ['r1', 'r2'],
    contradicting: ['r3'],
    explanation: 'Two sources agree.',
    reasoning: 'Detail with [r1] and [r2].'
  }

  it('parses plain JSON, fenced JSON and JSON after prose', () => {
    expect(parseModelAssessment(assessmentJson)).toEqual({ ok: true, value: expected })
    expect(parseModelAssessment(`  \n${assessmentJson}\n  `)).toEqual({
      ok: true,
      value: expected
    })
    expect(parseModelAssessment(`\`\`\`json\n${assessmentJson}\n\`\`\``)).toEqual({
      ok: true,
      value: expected
    })
    expect(parseModelAssessment(`\`\`\`\n${assessmentJson}\n\`\`\``)).toEqual({
      ok: true,
      value: expected
    })
    expect(parseModelAssessment(`Here is my assessment:\n${assessmentJson}`)).toEqual({
      ok: true,
      value: expected
    })
  })

  it('non-JSON and non-object output is not ok', () => {
    expect(parseModelAssessment('')).toEqual({ ok: false })
    expect(parseModelAssessment('I cannot answer that.')).toEqual({ ok: false })
    expect(parseModelAssessment('{ not json }')).toEqual({ ok: false })
    expect(parseModelAssessment('{"supporting": ["r1"]')).toEqual({ ok: false })
    expect(parseModelAssessment('[1, 2, 3]')).toEqual({ ok: false })
    expect(parseModelAssessment('null')).toEqual({ ok: false })
    expect(parseModelAssessment('"text"')).toEqual({ ok: false })
    expect(parseModelAssessment('42')).toEqual({ ok: false })
  })

  it('missing arrays become empty; non-string ids are ignored; missing texts are empty', () => {
    expect(parseModelAssessment('{}')).toEqual({
      ok: true,
      value: { supporting: [], contradicting: [], explanation: '', reasoning: '' }
    })
    expect(
      parseModelAssessment(
        JSON.stringify({
          supporting: 'r1',
          contradicting: ['r2', 3, null, { id: 'r4' }, ['r5'], 'r6'],
          explanation: 7,
          reasoning: ['x']
        })
      )
    ).toEqual({
      ok: true,
      value: { supporting: [], contradicting: ['r2', 'r6'], explanation: '', reasoning: '' }
    })
  })

  it('caps each array at 50 entries after filtering to strings', () => {
    const ids = Array.from({ length: 80 }, (_, i) => (i % 2 === 0 ? `r${i}` : i))
    const parsed = parseModelAssessment(JSON.stringify({ supporting: ids, contradicting: [] }))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.value.supporting).toHaveLength(40)
      const many = parseModelAssessment(
        JSON.stringify({ supporting: Array.from({ length: 80 }, (_, i) => `r${i}`) })
      )
      expect(many.ok && many.value.supporting).toHaveLength(50)
    }
  })
})

describe('validateCitations', () => {
  it('known ids become citations copied from the retrieved results', () => {
    const retrieved = results(4)
    const out = validateCitations(retrieved, { supporting: ['r1', 'r2'], contradicting: ['r4'] })
    expect(out.supporting).toEqual([retrieved[0], retrieved[1]])
    expect(out.contradicting).toEqual([retrieved[3]])
    for (const citation of [...out.supporting, ...out.contradicting]) {
      expect(Object.keys(citation).sort()).toEqual(['id', 'snippet', 'title', 'url'])
      expect(retrieved).not.toContain(citation)
    }
    expect(out.dropped).toEqual({ unknown: [], duplicate: [], conflicting: [] })
  })

  it('an unknown id is dropped', () => {
    const out = validateCitations(results(3), { supporting: ['r1', 'r9'], contradicting: [] })
    expect(out.supporting.map((c) => c.id)).toEqual(['r1'])
    expect(out.dropped.unknown).toEqual(['r9'])
  })

  it('a duplicate id on one side is kept once', () => {
    const out = validateCitations(results(3), {
      supporting: ['r2', 'r1', 'r2'],
      contradicting: ['r3', 'r3']
    })
    expect(out.supporting.map((c) => c.id)).toEqual(['r2', 'r1'])
    expect(out.contradicting.map((c) => c.id)).toEqual(['r3'])
    expect(out.dropped.duplicate).toEqual(['r2', 'r3'])
  })

  it('an id on both sides is dropped from both', () => {
    const out = validateCitations(results(4), {
      supporting: ['r1', 'r2', 'r2'],
      contradicting: ['r2', 'r3', 'r1']
    })
    expect(out.supporting).toEqual([])
    expect(out.contradicting.map((c) => c.id)).toEqual(['r3'])
    expect(out.dropped.conflicting).toEqual(['r1', 'r2'])
  })

  it('ids match after trim, lowercase and brackets', () => {
    const out = validateCitations(results(4), {
      supporting: [' R2 ', '[r3]'],
      contradicting: ['[R1]', '  [R4]  ']
    })
    expect(out.supporting.map((c) => c.id)).toEqual(['r2', 'r3'])
    expect(out.contradicting.map((c) => c.id)).toEqual(['r1', 'r4'])
    expect(out.dropped.unknown).toEqual([])
  })

  it('records normalised ids in the dropped lists', () => {
    const out = validateCitations(results(2), {
      supporting: ['[R9]', ' r1', 'R1 '],
      contradicting: []
    })
    expect(out.dropped.unknown).toEqual(['r9'])
    expect(out.dropped.duplicate).toEqual(['r1'])
  })

  it('an empty model list gives no citations', () => {
    const out = validateCitations(results(3), { supporting: [], contradicting: [] })
    expect(out).toEqual({
      supporting: [],
      contradicting: [],
      dropped: { unknown: [], duplicate: [], conflicting: [] }
    })
  })

  it('an empty retrieved set drops every id', () => {
    const out = validateCitations([], { supporting: ['r1', 'r2'], contradicting: ['r1'] })
    expect(out.supporting).toEqual([])
    expect(out.contradicting).toEqual([])
    expect(out.dropped.unknown).toEqual(['r1', 'r2', 'r1'])
  })

  it('never takes a field from the model: an id names only a retrieved result', () => {
    const retrieved = results(2)
    const out = validateCitations(retrieved, {
      supporting: ['r1'],
      contradicting: []
    })
    expect(out.supporting[0]).toEqual({
      id: 'r1',
      url: 'https://host1.example/page',
      title: 'Title 1',
      snippet: 'Snippet 1'
    })
  })
})

describe('sanitizeModelText', () => {
  const plain = { maxChars: 240, keepParagraphs: false }

  it('removes markers that are not kept and keeps kept ones', () => {
    expect(
      sanitizeModelText('Per [r1], [R2] but not [r3].', new Set(['r1']), plain)
    ).toBe('Per [r1], but not.')
    expect(sanitizeModelText('See [R1].', new Set(['r1']), plain)).toBe('See [r1].')
    expect(sanitizeModelText('Nothing [r1] kept [r22]', new Set(), plain)).toBe('Nothing kept')
  })

  it('removes the marker in the worked example and collapses spacing', () => {
    expect(
      sanitizeModelText(
        'Three sources support the claim and one [r4] reports a lower boiling point at altitude.',
        new Set(),
        plain
      )
    ).toBe('Three sources support the claim and one reports a lower boiling point at altitude.')
  })

  it('removes http, https and www links', () => {
    const out = sanitizeModelText(
      'Read http://a.example/x and https://b.example/y?z=1 or www.c.example/p today.',
      new Set(),
      plain
    )
    expect(out).toBe('Read and or today.')
    expect(out).not.toMatch(/https?:|www\./i)
    expect(sanitizeModelText('HTTPS://UP.EXAMPLE/A is loud', new Set(), plain)).toBe('is loud')
  })

  it('removes control characters', () => {
    expect(sanitizeModelText('a\u0000b\u0007c\u009fd', new Set(), plain)).toBe('abcd')
    expect(sanitizeModelText('a\tb\r\nc\nd', new Set(), plain)).toBe('a b c d')
  })

  it('cannot rebuild a removed marker or link out of control characters or nesting', () => {
    // Each reply is what JSON.parse gives for the model's text: the escapes are real control characters.
    const crafted = JSON.parse(
      '"Two agree [r\\u00019]; see ht\\u0001tps://evil.example and [r[r9]9] plus htt\\u0000ps://x.example"'
    ) as string
    for (const options of [plain, { maxChars: 4000, keepParagraphs: true }]) {
      const out = sanitizeModelText(crafted, new Set(), options)
      expect(out).toBe('Two agree; see and plus')
      expect(out).not.toMatch(/\[r\d+\]/i)
      expect(out).not.toMatch(/https?:|www\./i)
    }
    expect(sanitizeModelText('x [r\u00019] y', new Set(), plain)).toBe('x y')
    expect(sanitizeModelText('[r[r[r9]9]9]', new Set(), plain)).toBe('')
    expect(sanitizeModelText('htt\u0000ps://x.example/a', new Set(), plain)).toBe('')
  })

  it('removes invisible format characters, so they cannot hide a marker or a link or reorder the text', () => {
    for (const options of [plain, { maxChars: 4000, keepParagraphs: true }]) {
      expect(sanitizeModelText('[r​9] ht​tps://evil.example', new Set(), options)).toBe('')
      expect(sanitizeModelText('ww⁠w.evil.example/a [‍r9]', new Set(), options)).toBe('')
      expect(sanitizeModelText('safe ‮txet‬ ﻿here', new Set(), options)).toBe('safe txet here')
    }
    expect(sanitizeModelText('Per [r​1] only', new Set(['r1']), plain)).toBe('Per [r1] only')
  })

  it('a kept marker survives while a rebuilt one for an id not kept does not', () => {
    expect(
      sanitizeModelText('Per [r1] and [r\u00012] and [r[r2]2] end', new Set(['r1']), plain)
    ).toBe('Per [r1] and and end')
  })

  it('leaves no unkept marker and no link, whatever mix of nesting and control characters it is given', () => {
    // Few pieces and many rounds, so the sequences that rebuild a marker or a link come up often.
    const pieces = ['[r', '\u0001', '9', ']', 'ht', 'tps://a.example', 'www', '.', ' ', '[r1]']
    let seed = 7
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed >>> 8
    }
    for (let round = 0; round < 5000; round += 1) {
      const length = 3 + (next() % 12)
      const text = Array.from({ length }, () => pieces[next() % pieces.length]).join('')
      const out = sanitizeModelText(text, new Set(['r1']), plain)
      expect([...out.matchAll(/\[(r\d+)\]/gi)].map((marker) => marker[1].toLowerCase())).toSatisfy(
        (ids: string[]) => ids.every((id) => id === 'r1')
      )
      // A bare scheme or `www.` with nothing after it is not a link, so the pattern asks for a character after it.
      expect(out).not.toMatch(/https?:\/\/\S|\bwww\.\S/i)
    }
  })

  it('keeps paragraphs only when asked and cuts at a word boundary', () => {
    const text = 'First   paragraph.\r\n\r\n\r\n\r\n  Second\tparagraph [r9].\nSame paragraph line.'
    expect(sanitizeModelText(text, new Set(), { maxChars: 4000, keepParagraphs: true })).toBe(
      'First paragraph.\n\nSecond paragraph.\nSame paragraph line.'
    )
    expect(sanitizeModelText(text, new Set(), { maxChars: 4000, keepParagraphs: false })).toBe(
      'First paragraph. Second paragraph. Same paragraph line.'
    )

    const long = Array.from({ length: 100 }, (_, i) => `word${i}`).join(' ')
    for (const keepParagraphs of [true, false]) {
      const cut = sanitizeModelText(long, new Set(), { maxChars: 50, keepParagraphs })
      expect(cut.length).toBeLessThanOrEqual(50)
      expect(cut.endsWith('…')).toBe(true)
      expect(long.startsWith(cut.slice(0, -1))).toBe(true)
      expect(long[cut.length - 1]).toBe(' ')
    }
  })

  it('does not leave a blank line at the start or end of kept paragraphs', () => {
    expect(
      sanitizeModelText('\n\n  [r5]  \nBody\n\n[r6]\n', new Set(), {
        maxChars: 100,
        keepParagraphs: true
      })
    ).toBe('Body')
  })

  it('an empty text stays empty', () => {
    expect(sanitizeModelText('', new Set(), plain)).toBe('')
    expect(sanitizeModelText(' [r1] ', new Set(), plain)).toBe('')
  })
})
