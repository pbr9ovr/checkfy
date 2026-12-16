import { describe, expect, it } from 'vitest'
import type { Citation } from '../../shared/check'
import {
  FULL_EVIDENCE_COUNT,
  MIN_CITED_EVIDENCE,
  MIN_DISTINCT_HOSTS,
  rateEvidence,
  roundHalfAwayFromZero
} from './rating'

let counter = 0

/** `count` citations, each on its own host unless `host` is given. */
function cite(count: number, host?: string): Citation[] {
  return Array.from({ length: count }, () => {
    counter += 1
    return {
      id: `r${counter}`,
      url: `https://${host ?? `host${counter}.example`}/page${counter}`,
      title: `Title ${counter}`,
      snippet: `Snippet ${counter}`
    }
  })
}

describe('constants', () => {
  it('pins the thresholds', () => {
    expect(MIN_CITED_EVIDENCE).toBe(2)
    expect(MIN_DISTINCT_HOSTS).toBe(2)
    expect(FULL_EVIDENCE_COUNT).toBe(6)
  })
})

describe('rateEvidence', () => {
  it('no citations gives N/A', () => {
    expect(rateEvidence([], [])).toBeNull()
  })

  it('one citation gives N/A', () => {
    expect(rateEvidence(cite(1), [])).toBeNull()
    expect(rateEvidence([], cite(1))).toBeNull()
  })

  it('two citations from one website give N/A', () => {
    const [a] = cite(1, 'www.example.org')
    const [b] = cite(1, 'example.org')
    expect(rateEvidence([a, b], [])).toBeNull()
    expect(rateEvidence([a], [b])).toBeNull()
    expect(rateEvidence(cite(4, 'EXAMPLE.org'), [])).toBeNull()
  })

  it('counts the hosts of both sides together', () => {
    const [a] = cite(1, 'one.example')
    const [b] = cite(1, 'two.example')
    expect(rateEvidence([a], [b])).toBe(5)
  })

  it('pins the worked values', () => {
    const rows: Array<[number, number, number]> = [
      [2, 0, 7],
      [3, 0, 8],
      [0, 3, 2],
      [2, 1, 6],
      [3, 1, 7],
      [1, 3, 3],
      [1, 1, 5],
      [5, 0, 9],
      [6, 0, 10],
      [0, 6, 0],
      [8, 2, 8]
    ]
    for (const [s, c, rating] of rows) {
      expect(rateEvidence(cite(s), cite(c)), `S=${s} C=${c}`).toBe(rating)
    }
  })

  it('rounds half away from zero symmetrically', () => {
    expect(rateEvidence(cite(3), cite(0))).toBe(8)
    expect(rateEvidence(cite(0), cite(3))).toBe(2)
    expect(roundHalfAwayFromZero(2.5)).toBe(3)
    expect(roundHalfAwayFromZero(-2.5)).toBe(-3)
    expect(roundHalfAwayFromZero(0.4)).toBe(0)
    expect(roundHalfAwayFromZero(-0.4)).toBe(0)
    expect(roundHalfAwayFromZero(-1.6)).toBe(-2)
  })

  it('never returns negative zero from the rounding helper', () => {
    expect(Object.is(roundHalfAwayFromZero(-0.2), 0)).toBe(true)
    expect(Object.is(roundHalfAwayFromZero(-0), 0)).toBe(true)
  })

  it('balanced evidence gives 5', () => {
    expect(rateEvidence(cite(1), cite(1))).toBe(5)
    expect(rateEvidence(cite(3), cite(3))).toBe(5)
    expect(rateEvidence(cite(4), cite(4))).toBe(5)
  })

  it('reaches 0 or 10 only with at least 6 citations on one side and none on the other', () => {
    for (let s = 0; s <= 10; s += 1) {
      for (let c = 0; c <= 10; c += 1) {
        if (s + c < MIN_CITED_EVIDENCE) continue
        const rating = rateEvidence(cite(s), cite(c))
        if (rating === 0) expect(c >= 6 && s === 0, `S=${s} C=${c}`).toBe(true)
        if (rating === 10) expect(s >= 6 && c === 0, `S=${s} C=${c}`).toBe(true)
      }
    }
  })

  it('always an integer from 0 to 10', () => {
    let rated = 0
    for (let s = 0; s <= 10; s += 1) {
      for (let c = 0; c <= 10; c += 1) {
        if (s + c < MIN_CITED_EVIDENCE) continue
        const rating = rateEvidence(cite(s), cite(c))
        expect(rating, `S=${s} C=${c}`).not.toBeNull()
        expect(Number.isInteger(rating), `S=${s} C=${c}`).toBe(true)
        expect(rating as number, `S=${s} C=${c}`).toBeGreaterThanOrEqual(0)
        expect(rating as number, `S=${s} C=${c}`).toBeLessThanOrEqual(10)
        expect(Object.is(rating, -0)).toBe(false)
        rated += 1
      }
    }
    expect(rated).toBe(121 - 3)
  })

  it('leans the right way: more support never lowers the rating', () => {
    for (let c = 0; c <= 6; c += 1) {
      let previous = -1
      for (let s = 0; s <= 10; s += 1) {
        if (s + c < MIN_CITED_EVIDENCE) continue
        const rating = rateEvidence(cite(s), cite(c)) as number
        if (previous >= 0) expect(rating, `S=${s} C=${c}`).toBeGreaterThanOrEqual(previous)
        previous = rating
      }
    }
  })
})
