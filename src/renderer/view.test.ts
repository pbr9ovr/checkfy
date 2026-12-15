import { describe, expect, it } from 'vitest'
import { readViewId } from './view'

describe('readViewId', () => {
  it('reads a known view', () => {
    expect(readViewId('#shell')).toBe('shell')
  })

  it('falls back to shell', () => {
    for (const hash of ['', '#', '#nope']) {
      expect(readViewId(hash)).toBe('shell')
    }
  })
})
