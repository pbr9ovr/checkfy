import { describe, expect, it } from 'vitest'
import { VIEW_IDS } from '../shared/views'
import { applyViewLook, readViewId } from './view'

describe('readViewId', () => {
  it('reads a known view', () => {
    expect(readViewId('#shell')).toBe('shell')
  })

  it('reads the claim review, and every other declared view, from its hash', () => {
    expect(readViewId('#claim-review')).toBe('claim-review')
    for (const id of VIEW_IDS) {
      expect(readViewId(`#${id}`)).toBe(id)
    }
  })

  it('falls back to shell', () => {
    for (const hash of ['', '#', '#nope']) {
      expect(readViewId(hash)).toBe('shell')
    }
  })
})

describe('applyViewLook', () => {
  it('applyViewLook sets data-look from the hash', () => {
    const root = document.createElement('html')

    expect(applyViewLook(root, '#capture')).toBe('plain')
    expect(root.dataset.look).toBe('plain')

    for (const hash of ['#analysis', '', '#nope']) {
      expect(applyViewLook(root, hash), hash).toBe('glass')
      expect(root.dataset.look, hash).toBe('glass')
    }
  })
})
