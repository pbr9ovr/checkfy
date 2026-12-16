import { describe, expect, it } from 'vitest'
import { CLAIM_MAX_LENGTH, checkClaimText } from '../../shared/claim'
import {
  CLAIM_EXTRACTION_MODES,
  cutClaimText,
  extractClaim,
  type ClaimExtractionMode
} from './claim-extraction'

describe('extractClaim', () => {
  it("CLAIM_EXTRACTION_MODES is exactly ['headline']", () => {
    expect([...CLAIM_EXTRACTION_MODES]).toEqual(['headline'])
  })

  it('headline mode returns the cleaned headline, cut false', () => {
    const html = '<html><head><title>Ignored</title></head><body><h1>Big <em>news</em>&nbsp;today</h1></body></html>'
    expect(extractClaim(html, 'headline')).toEqual({ ok: true, text: 'Big news today', cut: false })
  })

  it('no headline gives no-headline', () => {
    expect(extractClaim('<p>Nothing to see</p>', 'headline')).toEqual({ ok: false, reason: 'no-headline' })
    expect(extractClaim('', 'headline')).toEqual({ ok: false, reason: 'no-headline' })
  })

  it('a 5000-character headline is cut to at most CLAIM_MAX_LENGTH, ends with …, passes checkClaimText, and cut is true', () => {
    const html = `<h1>${'word '.repeat(1000)}</h1>`
    const result = extractClaim(html, 'headline')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.cut).toBe(true)
    expect(result.text.length).toBeLessThanOrEqual(CLAIM_MAX_LENGTH)
    expect(result.text.endsWith('…')).toBe(true)
    expect(checkClaimText(result.text)).toEqual({ ok: true, text: result.text })

    const unbroken = extractClaim(`<h1>${'x'.repeat(5000)}</h1>`, 'headline')
    expect(unbroken).toEqual({ ok: true, text: `${'x'.repeat(CLAIM_MAX_LENGTH - 1)}…`, cut: true })
  })

  it('a headline of exactly CLAIM_MAX_LENGTH characters is not cut', () => {
    const text = 'y'.repeat(CLAIM_MAX_LENGTH)
    expect(extractClaim(`<h1>${text}</h1>`, 'headline')).toEqual({ ok: true, text, cut: false })
  })

  it('an unknown mode throws', () => {
    expect(() => extractClaim('<h1>Real</h1>', 'page-text' as ClaimExtractionMode)).toThrow('extractClaim: unknown mode')
    expect(() => extractClaim('<h1>Real</h1>', undefined as unknown as ClaimExtractionMode)).toThrow(
      'extractClaim: unknown mode'
    )
  })
})

describe('cutClaimText', () => {
  it('trims, and returns a text of at most max units as is with cut false', () => {
    expect(cutClaimText('  short text  ')).toEqual({ text: 'short text', cut: false })
    expect(cutClaimText('abcde', 5)).toEqual({ text: 'abcde', cut: false })
    expect(cutClaimText('')).toEqual({ text: '', cut: false })
  })

  it('a cut never splits a surrogate pair', () => {
    // 'a' then pairs: the first `max - 1 = 5` units are `a` + two pairs, which ends on a low surrogate.
    const pairs = `a${'\u{1F600}'.repeat(10)}`
    const even = cutClaimText(pairs, 6)
    expect(even.cut).toBe(true)
    expect(even.text).toBe('a\u{1F600}\u{1F600}…')
    expect(even.text.length).toBeLessThanOrEqual(6)

    // The first `max - 1 = 4` units of `a` + pairs end on a high surrogate: it is dropped with its missing half.
    const odd = cutClaimText(pairs, 5)
    expect(odd.text).toBe('a\u{1F600}…')
    expect(odd.text.length).toBeLessThanOrEqual(5)

    for (let max = 2; max < 20; max += 1) {
      const { text } = cutClaimText(pairs, max)
      expect(text.length, `max ${max}`).toBeLessThanOrEqual(max)
      expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text), `max ${max}`).toBe(false)
    }
  })

  it('a cut backs up to a word boundary', () => {
    expect(cutClaimText('one two three four five six', 20)).toEqual({ text: 'one two three four…', cut: true })
    // The last space is not past max / 2, so the cut stays where it fell.
    expect(cutClaimText('ab cdefghijklmnopqrstuvwxyz', 20)).toEqual({ text: 'ab cdefghijklmnopqr…', cut: true })
    // The cut falls inside a run of spaces: the end is trimmed.
    expect(cutClaimText('abcdefghijkl      mnopqrstuvwxyz', 18)).toEqual({ text: 'abcdefghijkl…', cut: true })
    expect(cutClaimText('a\tb\nc d e f g h i j k l m n o', 12).text).toBe('a\tb\nc d e…')
  })

  it('the result always has at most max units and passes checkClaimText', () => {
    for (const text of ['x'.repeat(2000), 'ab '.repeat(900), `${' '.repeat(3)}${'é'.repeat(1500)}`, '\u{1F600}'.repeat(1200)]) {
      const result = cutClaimText(text)
      expect(result.cut).toBe(true)
      expect(result.text.length).toBeLessThanOrEqual(CLAIM_MAX_LENGTH)
      expect(checkClaimText(result.text).ok).toBe(true)
    }
  })
})
