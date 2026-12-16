import { describe, expect, it } from 'vitest'
import { formatSavedAt } from './history-format'

describe('formatSavedAt', () => {
  it('formats an ISO time as Intl.DateTimeFormat does with a medium date and a short time', () => {
    const iso = '2026-01-01T13:45:00.000Z'
    const expected = new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date(iso))
    expect(formatSavedAt(iso)).toBe(expected)
    expect(formatSavedAt(iso)).not.toBe('')
  })

  it('gives an empty string for a date that is not valid', () => {
    expect(formatSavedAt('')).toBe('')
    expect(formatSavedAt('not a date')).toBe('')
    expect(formatSavedAt('2026-13-45T99:99:99.000Z')).toBe('')
  })
})
