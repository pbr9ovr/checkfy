import { describe, expect, it } from 'vitest'
import { CLAIM_MAX_LENGTH, CLAIM_SOURCES, checkClaimText, isClaimSource } from './claim'

describe('CLAIM_MAX_LENGTH', () => {
  it('is 1000', () => {
    expect(CLAIM_MAX_LENGTH).toBe(1000)
  })
})

describe('CLAIM_SOURCES', () => {
  it('is screenshot, text, url', () => {
    expect([...CLAIM_SOURCES]).toEqual(['screenshot', 'text', 'url'])
  })
})

describe('isClaimSource', () => {
  it('accepts the three and nothing else', () => {
    for (const source of CLAIM_SOURCES) expect(isClaimSource(source)).toBe(true)
    for (const value of ['URL', '', null, 1, undefined, {}, ['text']]) {
      expect(isClaimSource(value), String(value)).toBe(false)
    }
  })
})

describe('checkClaimText', () => {
  it('trims and returns the text', () => {
    expect(checkClaimText('  Water boils.  ')).toEqual({ ok: true, text: 'Water boils.' })
  })

  it('treats empty and whitespace-only text as empty', () => {
    for (const text of ['', '   ', '\n\t ']) {
      expect(checkClaimText(text)).toEqual({ ok: false, reason: 'empty' })
    }
  })

  it('applies the limit after trimming', () => {
    const atLimit = 'a'.repeat(CLAIM_MAX_LENGTH)
    expect(checkClaimText(' ' + atLimit + ' ')).toEqual({ ok: true, text: atLimit })
    expect(checkClaimText('a'.repeat(CLAIM_MAX_LENGTH + 1))).toEqual({
      ok: false,
      reason: 'too-long'
    })
  })
})
