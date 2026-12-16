import { describe, expect, it } from 'vitest'
import { NAV_ITEMS } from '../../shared/nav'
import { SHELL_PAGES } from './pages'

describe('SHELL_PAGES', () => {
  it('every NAV_ITEMS entry has a page in SHELL_PAGES, and every page has an entry', () => {
    const entries = NAV_ITEMS.map((item) => item.id).sort()
    const pages = Object.keys(SHELL_PAGES).sort()
    expect(pages).toEqual(entries)
    for (const id of entries) {
      expect(typeof SHELL_PAGES[id as keyof typeof SHELL_PAGES], id).toBe('function')
    }
    expect(entries).toContain('history')
  })
})
