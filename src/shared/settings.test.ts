import { describe, expect, it } from 'vitest'
import {
  EDITABLE_SETTINGS_DEFAULTS,
  EDITABLE_SETTING_VALIDATORS,
  parseEditableSettingsPatch,
  pickEditableSettings
} from './settings'

describe('the editable settings', () => {
  it('are exactly historyEnabled and historyEnabled, both default true', () => {
    expect(EDITABLE_SETTINGS_DEFAULTS).toEqual({
      historyEnabled: true
    })
    expect(Object.keys(EDITABLE_SETTINGS_DEFAULTS)).toEqual([
      'historyEnabled',
      'historyEnabled'
    ])
    expect(Object.keys(EDITABLE_SETTING_VALIDATORS)).toEqual([
      'historyEnabled',
      'historyEnabled'
    ])
  })

  it('every default passes its own validator, and only a boolean does', () => {
    expect(
      EDITABLE_SETTING_VALIDATORS.historyEnabled(
        EDITABLE_SETTINGS_DEFAULTS.historyEnabled
      )
    ).toBe(true)
    expect(EDITABLE_SETTING_VALIDATORS.historyEnabled(false)).toBe(true)
    for (const bad of ['no', 0, 1, null, undefined, {}, []]) {
      expect(EDITABLE_SETTING_VALIDATORS.historyEnabled(bad)).toBe(false)
      expect(EDITABLE_SETTING_VALIDATORS.historyEnabled(bad)).toBe(false)
    }
    expect(EDITABLE_SETTING_VALIDATORS.historyEnabled(EDITABLE_SETTINGS_DEFAULTS.historyEnabled)).toBe(
      true
    )
    expect(EDITABLE_SETTING_VALIDATORS.historyEnabled(false)).toBe(true)
  })
})

describe('pickEditableSettings', () => {
  it('drops every other key', () => {
    const full = {
      historyEnabled: false,
      modelId: 'x',
      printScreenShortcut: true
    }

    expect(pickEditableSettings(full)).toEqual({
      historyEnabled: false
    })
    expect(Object.keys(pickEditableSettings(full))).toEqual([
      'historyEnabled',
      'historyEnabled'
    ])
  })

  it('returns a new object', () => {
    const settings = { historyEnabled: true }

    expect(pickEditableSettings(settings)).not.toBe(settings)
  })
})

describe('parseEditableSettingsPatch', () => {
  it.each([
    null,
    [],
    'x',
    1,
    {},
    { modelId: 'checkfy-default' },
    { printScreenShortcut: true },
    { historyEnabled: 'no' },
    { historyEnabled: 'no' },
    { historyEnabled: true, modelId: 'checkfy-default' },
    { historyEnabled: true, modelId: 'checkfy-default' },
    JSON.parse('{"__proto__":{"a":1}}'),
    Object.create({ historyEnabled: true })
  ])('refuses %o', (value) => {
    expect(parseEditableSettingsPatch(value)).toBeNull()
  })

  it('keeps a valid patch and copies it', () => {
    const patch = { historyEnabled: false }

    const parsed = parseEditableSettingsPatch(patch)

    expect(parsed).toEqual({ historyEnabled: false })
    expect(parsed).not.toBe(patch)
  })

  it('parseEditableSettingsPatch keeps { historyEnabled: false } and refuses { historyEnabled: \'no\' }', () => {
    expect(parseEditableSettingsPatch({ historyEnabled: false })).toEqual({ historyEnabled: false })
    expect(parseEditableSettingsPatch({ historyEnabled: true })).toEqual({ historyEnabled: true })
    expect(parseEditableSettingsPatch({ historyEnabled: 'no' })).toBeNull()
    expect(
      parseEditableSettingsPatch({ historyEnabled: false })
    ).toEqual({ historyEnabled: false })
  })
})
