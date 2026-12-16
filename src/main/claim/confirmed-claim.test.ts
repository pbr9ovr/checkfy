import { describe, expect, it } from 'vitest'
import { CLAIM_MAX_LENGTH, CLAIM_SOURCES } from '../../shared/claim'
import {
  UNCONFIRMED_CLAIM_MESSAGE,
  assertConfirmedClaim,
  confirmClaimText,
  isConfirmedClaim
} from './confirmed-claim'

function mint(text: string) {
  const result = confirmClaimText(text, 'screenshot')
  if (!result.ok) throw new Error(`expected a minted claim, got ${result.reason}`)
  return result.claim
}

describe('confirmClaimText', () => {
  it('returns a frozen claim with the trimmed text, and isConfirmedClaim is true for it', () => {
    const result = confirmClaimText('  The moon is made of cheese.\n', 'screenshot')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.claim.text).toBe('The moon is made of cheese.')
    expect(Object.isFrozen(result.claim)).toBe(true)
    expect(isConfirmedClaim(result.claim)).toBe(true)
  })

  it('a minted claim carries its source and is frozen', () => {
    for (const source of CLAIM_SOURCES) {
      const result = confirmClaimText('Water boils at 100 degrees.', source)
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.claim.source).toBe(source)
      expect(result.claim.text).toBe('Water boils at 100 degrees.')
      expect(Object.isFrozen(result.claim)).toBe(true)
    }
  })

  it('accepts a claim of exactly the longest allowed length', () => {
    const claim = mint('a'.repeat(CLAIM_MAX_LENGTH))
    expect(claim.text).toHaveLength(CLAIM_MAX_LENGTH)
  })

  it('empty and too-long text mint nothing', () => {
    const empty = confirmClaimText(' \n\t ', 'screenshot')
    expect(empty).toEqual({ ok: false, reason: 'empty' })
    const tooLong = confirmClaimText('a'.repeat(CLAIM_MAX_LENGTH + 1), 'screenshot')
    expect(tooLong).toEqual({ ok: false, reason: 'too-long' })
    for (const result of [empty, tooLong]) {
      expect(result).not.toHaveProperty('claim')
      expect(isConfirmedClaim(result)).toBe(false)
    }
  })
})

describe('isConfirmedClaim', () => {
  it('look-alikes are not confirmed claims', () => {
    const claim = mint('Water boils at 100 degrees.')
    const lookAlikes: unknown[] = [
      { text: 'x' },
      { text: claim.text },
      { ...claim },
      Object.freeze({ text: claim.text }),
      structuredClone(claim),
      JSON.parse(JSON.stringify(claim)),
      null,
      undefined,
      'Water boils at 100 degrees.'
    ]
    for (const value of lookAlikes) {
      expect(isConfirmedClaim(value), JSON.stringify(value) ?? String(value)).toBe(false)
    }
  })

  it('a look-alike with a source is still refused by assertConfirmedClaim', () => {
    const claim = mint('Water boils at 100 degrees.')
    const lookAlike = { text: claim.text, source: claim.source }
    expect(isConfirmedClaim(lookAlike)).toBe(false)
    expect(() => assertConfirmedClaim(lookAlike)).toThrow(new Error(UNCONFIRMED_CLAIM_MESSAGE))
    expect(isConfirmedClaim(Object.freeze({ ...claim }))).toBe(false)
  })

  it('stays true for the minted object itself', () => {
    const claim = mint('One claim')
    expect(isConfirmedClaim(claim)).toBe(true)
    expect(isConfirmedClaim(mint('One claim'))).toBe(true)
  })
})

describe('assertConfirmedClaim', () => {
  it('throws UNCONFIRMED_CLAIM_MESSAGE for a look-alike and passes a minted claim', () => {
    const claim = mint('A real claim')
    expect(() => assertConfirmedClaim(claim)).not.toThrow()
    for (const value of [{ text: claim.text }, { ...claim }, null, 'A real claim']) {
      expect(() => assertConfirmedClaim(value)).toThrow(new Error(UNCONFIRMED_CLAIM_MESSAGE))
    }
  })

  it('says plainly that the claim was not confirmed', () => {
    expect(UNCONFIRMED_CLAIM_MESSAGE).toBe('Refused: the claim was not confirmed by the user')
  })
})
