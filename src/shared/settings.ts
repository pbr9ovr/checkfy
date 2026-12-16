// The settings a renderer may read and change. Pure: no Node or DOM APIs, because this
// file is compiled by both projects. `printScreenShortcut` and `modelId` are not here on
// purpose: they change only through `shortcut:apply` (which also re-registers the key)
// and `model:select` (which refuses disabled options).

export interface EditableSettings {
  reviewCaptureBeforeSending: boolean
  historyEnabled: boolean
}

export const EDITABLE_SETTINGS_DEFAULTS: Readonly<EditableSettings> = {
  reviewCaptureBeforeSending: true,
  historyEnabled: true
}

export const EDITABLE_SETTING_VALIDATORS: {
  readonly [K in keyof EditableSettings]: (value: unknown) => value is EditableSettings[K]
} = {
  reviewCaptureBeforeSending: (value): value is boolean => typeof value === 'boolean',
  historyEnabled: (value): value is boolean => typeof value === 'boolean'
}

function isEditableName(name: string): name is keyof EditableSettings {
  return Object.hasOwn(EDITABLE_SETTINGS_DEFAULTS, name)
}

/** Copies only the editable keys, so a caller passing the full main settings leaks nothing else. */
export function pickEditableSettings(settings: Readonly<EditableSettings>): EditableSettings {
  const picked: EditableSettings = { ...EDITABLE_SETTINGS_DEFAULTS }
  for (const name of Object.keys(EDITABLE_SETTINGS_DEFAULTS) as (keyof EditableSettings)[]) {
    Object.assign(picked, { [name]: settings[name] })
  }
  return picked
}

/**
 * A new object holding exactly the patch's keys, or `null` when the patch is not a plain
 * object, has no own keys, names anything that is not editable, or holds a value its
 * validator refuses.
 */
export function parseEditableSettingsPatch(value: unknown): Partial<EditableSettings> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const names = Object.keys(value)
  if (names.length === 0) return null

  const patch: Partial<EditableSettings> = {}
  for (const name of names) {
    if (!isEditableName(name) || !Object.hasOwn(value, name)) return null
    const candidate = (value as Record<string, unknown>)[name]
    if (!EDITABLE_SETTING_VALIDATORS[name](candidate)) return null
    Object.assign(patch, { [name]: candidate })
  }
  return patch
}
