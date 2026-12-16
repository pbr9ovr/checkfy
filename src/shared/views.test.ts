import { describe, expect, it } from 'vitest'
import { PLAIN_VIEWS, VIEW_IDS, viewLook } from './views'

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

  it('VIEW_IDS has analysis and check-status', () => {
    expect(VIEW_IDS).toContain('analysis')
    expect(VIEW_IDS).toContain('check-status')
  })

  it('VIEW_IDS has result-popup', () => {
    expect(VIEW_IDS).toContain('result-popup')
    expect(viewLook('result-popup')).toBe('glass')
  })
})

describe('viewLook', () => {
  it('viewLook: capture is plain, every other view is glass', () => {
    expect(PLAIN_VIEWS).toEqual(['capture'])
    for (const id of VIEW_IDS) {
      expect(viewLook(id), id).toBe(id === 'capture' ? 'plain' : 'glass')
    }
  })
})
