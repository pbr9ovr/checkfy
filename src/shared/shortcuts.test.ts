import { describe, expect, it } from 'vitest'
import { parseShortcutPreferences, SHORTCUT_ACCELERATORS } from './shortcuts'

describe('SHORTCUT_ACCELERATORS', () => {
  it('are Control+Shift+F9 and PrintScreen', () => {
    expect(SHORTCUT_ACCELERATORS.primary).toBe('Control+Shift+F9')
    expect(SHORTCUT_ACCELERATORS['print-screen']).toBe('PrintScreen')
  })
})

describe('parseShortcutPreferences', () => {
  it('accepts { printScreen: boolean } only', () => {
    expect(parseShortcutPreferences({ printScreen: true })).toEqual({ printScreen: true })
    expect(parseShortcutPreferences({ printScreen: false })).toEqual({ printScreen: false })
    for (const bad of [null, undefined, {}, { printScreen: 'yes' }, { printScreen: 1 }, [], [true], 'true', 7]) {
      expect(parseShortcutPreferences(bad)).toBeNull()
    }
  })

  it('returns a fresh object with only printScreen', () => {
    const input = { printScreen: true, extra: 1 }
    const parsed = parseShortcutPreferences(input)
    expect(parsed).toEqual({ printScreen: true })
    expect(parsed).not.toBe(input)
  })
})
