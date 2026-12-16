import { describe, expect, it } from 'vitest'
import { VIEW_IDS } from './views'

describe('VIEW_IDS', () => {
  it('contains shell and has no duplicates', () => {
    expect(VIEW_IDS).toContain('shell')
    expect(new Set(VIEW_IDS).size).toBe(VIEW_IDS.length)
  })

  it('contains capture', () => {
    expect(VIEW_IDS).toContain('capture')
  })

  it('contains claim-review', () => {
    expect(VIEW_IDS).toContain('claim-review')
  })
})
