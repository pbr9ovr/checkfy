import { describe, expect, it, vi } from 'vitest'
import { PALETTE } from '../shared/palette'
import { PLAIN_VIEWS, VIEW_IDS } from '../shared/views'
import {
  ACRYLIC_FIRST_BUILD,
  currentWindowMaterial,
  windowLookOptions,
  windowMaterialFor
} from './window-material'

describe('windowMaterialFor', () => {
  it('acrylic from build 22621', () => {
    expect(ACRYLIC_FIRST_BUILD).toBe(22621)
    expect(windowMaterialFor('10.0.22621')).toBe('acrylic')
    expect(windowMaterialFor('10.0.26200')).toBe('acrylic')
    expect(windowMaterialFor('10.0.22000')).toBe('none')
    expect(windowMaterialFor('10.0.19045')).toBe('none')
    expect(windowMaterialFor('garbage')).toBe('none')
    expect(windowMaterialFor('')).toBe('none')
    expect(windowMaterialFor('10.0.22631x')).toBe('none')
  })
})

describe('windowLookOptions', () => {
  it('glass with acrylic sets the material and no background colour', () => {
    const options = windowLookOptions('glass', 'acrylic')

    expect(options).toEqual({ backgroundMaterial: 'acrylic' })
    expect(options).not.toHaveProperty('backgroundColor')
  })

  it('glass without the material, and every plain view, gets the charcoal background', () => {
    expect(windowLookOptions('glass', 'none')).toEqual({ backgroundColor: PALETTE.charcoal })
    expect(windowLookOptions('plain', 'none')).toEqual({ backgroundColor: PALETTE.charcoal })
    expect(windowLookOptions('plain', 'acrylic')).toEqual({ backgroundColor: PALETTE.charcoal })
    expect(PLAIN_VIEWS.length).toBeGreaterThan(0)
    expect(VIEW_IDS).toEqual(expect.arrayContaining([...PLAIN_VIEWS]))
  })
})

describe('currentWindowMaterial', () => {
  it('reads the release once', () => {
    const release = vi.fn(() => '10.0.26200')

    expect(currentWindowMaterial(release)).toBe('acrylic')
    expect(currentWindowMaterial(release)).toBe('acrylic')
    expect(release).toHaveBeenCalledTimes(1)
  })
})
