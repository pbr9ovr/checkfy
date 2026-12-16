import { describe, expect, it } from 'vitest'
import {
  EDITABLE_SETTINGS_DEFAULTS,
  EDITABLE_SETTING_VALIDATORS,
  parseEditableSettingsPatch,
  pickEditableSettings
} from './settings'

describe('the editable settings', () => {
  it('are exactly reviewCaptureBeforeSending and historyEnabled, both default true', () => {
    expect(EDITABLE_SETTINGS_DEFAULTS).toEqual({
      reviewCaptureBeforeSending: true,
      historyEnabled: true
    })
    expect(Object.keys(EDITABLE_SETTINGS_DEFAULTS)).toEqual([
      'reviewCaptureBeforeSending',
      'historyEnabled'
    ])
    expect(Object.keys(EDITABLE_SETTING_VALIDATORS)).toEqual([
      'reviewCaptureBeforeSending',
      'historyEnabled'
    ])
  })

  it('every default passes its own validator, and only a boolean does', () => {
    expect(
      EDITABLE_SETTING_VALIDATORS.reviewCaptureBeforeSending(
        EDITABLE_SETTINGS_DEFAULTS.reviewCaptureBeforeSending
      )
    ).toBe(true)
    expect(EDITABLE_SETTING_VALIDATORS.reviewCaptureBeforeSending(false)).toBe(true)
    for (const bad of ['no', 0, 1, null, undefined, {}, []]) {
      expect(EDITABLE_SETTING_VALIDATORS.reviewCaptureBeforeSending(bad)).toBe(false)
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
      reviewCaptureBeforeSending: false,
      historyEnabled: false,
      modelId: 'x',
      printScreenShortcut: true
    }

    expect(pickEditableSettings(full)).toEqual({
      reviewCaptureBeforeSending: false,
      historyEnabled: false
    })
    expect(Object.keys(pickEditableSettings(full))).toEqual([
      'reviewCaptureBeforeSending',
      'historyEnabled'
    ])
  })

  it('returns a new object', () => {
    const settings = { reviewCaptureBeforeSending: true, historyEnabled: true }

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
    { reviewCaptureBeforeSending: 'no' },
    { historyEnabled: 'no' },
    { historyEnabled: true, modelId: 'checkfy-default' },
    { reviewCaptureBeforeSending: true, modelId: 'checkfy-default' },
    JSON.parse('{"__proto__":{"a":1}}'),
    Object.create({ reviewCaptureBeforeSending: true })
  ])('refuses %o', (value) => {
    expect(parseEditableSettingsPatch(value)).toBeNull()
  })

  it('keeps a valid patch and copies it', () => {
    const patch = { reviewCaptureBeforeSending: false }

    const parsed = parseEditableSettingsPatch(patch)

    expect(parsed).toEqual({ reviewCaptureBeforeSending: false })
    expect(parsed).not.toBe(patch)
  })

  it('parseEditableSettingsPatch keeps { historyEnabled: false } and refuses { historyEnabled: \'no\' }', () => {
    expect(parseEditableSettingsPatch({ historyEnabled: false })).toEqual({ historyEnabled: false })
    expect(parseEditableSettingsPatch({ historyEnabled: true })).toEqual({ historyEnabled: true })
    expect(parseEditableSettingsPatch({ historyEnabled: 'no' })).toBeNull()
    expect(
      parseEditableSettingsPatch({ reviewCaptureBeforeSending: false, historyEnabled: false })
    ).toEqual({ reviewCaptureBeforeSending: false, historyEnabled: false })
  })
})
