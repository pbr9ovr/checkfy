import { describe, expect, it } from 'vitest'
import { APP_ID } from './app-id'
import { PALETTE, PALETTE_TOKENS } from './palette'

describe('APP_ID', () => {
  it('is a reverse-DNS id', () => {
    expect(APP_ID).toBe('com.checkfy.app')
    expect(APP_ID).toMatch(/^[a-z0-9]+(\.[a-z0-9-]+)+$/)
  })
})

describe('PALETTE', () => {
  it('has exactly the four colours', () => {
    expect(Object.keys(PALETTE).sort()).toEqual(['charcoal', 'gray', 'mint', 'offwhite'])
    for (const value of Object.values(PALETTE)) {
      expect(value).toMatch(/^#[0-9A-Fa-f]{6}$/)
    }
    expect(PALETTE.charcoal).toBe('#14191D')
    expect(PALETTE.offwhite).toBe('#F5F5F2')
    expect(PALETTE.mint).toBe('#43D7B4')
  })

  it('gray is neutral', () => {
    const r = PALETTE.gray.slice(1, 3)
    const g = PALETTE.gray.slice(3, 5)
    const b = PALETTE.gray.slice(5, 7)
    expect(r).toBe(g)
    expect(g).toBe(b)
  })

  it('has a CSS custom property for every colour', () => {
    expect(Object.keys(PALETTE_TOKENS).sort()).toEqual(Object.keys(PALETTE).sort())
    for (const token of Object.values(PALETTE_TOKENS)) {
      expect(token).toMatch(/^--color-[a-z]+$/)
    }
  })
})
