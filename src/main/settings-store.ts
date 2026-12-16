import * as nodeFs from 'node:fs'
import { dirname, join } from 'node:path'
import { CHECKFY_DEFAULT_MODEL_ID } from '../shared/check'
import { isSelectableModelId, type ModelOptionId } from '../shared/model-options'
import {
  EDITABLE_SETTINGS_DEFAULTS,
  EDITABLE_SETTING_VALIDATORS,
  type EditableSettings
} from '../shared/settings'

/** Non-secret preferences. A setting never holds a key, a credential or a past check. */
export interface Settings extends EditableSettings {
  printScreenShortcut: boolean
  modelId: ModelOptionId
}

export const SETTINGS_DEFAULTS: Readonly<Settings> = {
  ...EDITABLE_SETTINGS_DEFAULTS,
  printScreenShortcut: false,
  modelId: CHECKFY_DEFAULT_MODEL_ID
}

export const SETTINGS_VALIDATORS: {
  readonly [K in keyof Settings]: (value: unknown) => value is Settings[K]
} = {
  ...EDITABLE_SETTING_VALIDATORS,
  printScreenShortcut: (value): value is boolean => typeof value === 'boolean',
  modelId: isSelectableModelId
}

/** No setting name may ever match this. */
export const SECRET_LIKE_SETTING_NAME = /key|token|secret|password|passphrase|credential|auth/i

/** The members of `node:fs` the store uses, so a test can swap them. */
export interface SettingsFs {
  readFileSync(path: string, encoding: 'utf8'): string
  writeFileSync(path: string, data: string, encoding: 'utf8'): void
  renameSync(from: string, to: string): void
  mkdirSync(path: string, options: { recursive: true }): unknown
}

export interface SettingsStore {
  get(): Readonly<Settings>
  update(patch: Partial<Settings>): Readonly<Settings>
}

export function settingsFilePath(userDataDir: string): string {
  return join(userDataDir, 'settings.json')
}

function isKnownSetting(name: string): name is keyof Settings {
  return Object.hasOwn(SETTINGS_DEFAULTS, name)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function loadSettings(filePath: string, fs: SettingsFs): Settings {
  let parsed: unknown
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return { ...SETTINGS_DEFAULTS }
  }
  if (!isPlainObject(parsed)) return { ...SETTINGS_DEFAULTS }

  const loaded: Settings = { ...SETTINGS_DEFAULTS }
  for (const name of Object.keys(SETTINGS_DEFAULTS) as (keyof Settings)[]) {
    if (!Object.hasOwn(parsed, name)) continue
    const stored = parsed[name]
    if (SETTINGS_VALIDATORS[name](stored)) {
      Object.assign(loaded, { [name]: stored })
    }
  }
  return loaded
}

export function createSettingsStore(options: {
  filePath: string
  fs?: SettingsFs
}): SettingsStore {
  const { filePath } = options
  const fs: SettingsFs = options.fs ?? nodeFs
  let current: Readonly<Settings> | undefined

  function snapshot(): Readonly<Settings> {
    current ??= Object.freeze(loadSettings(filePath, fs))
    return current
  }

  function save(settings: Readonly<Settings>): void {
    try {
      const tmpPath = `${filePath}.tmp`
      fs.mkdirSync(dirname(filePath), { recursive: true })
      fs.writeFileSync(tmpPath, JSON.stringify(settings, null, 2), 'utf8')
      fs.renameSync(tmpPath, filePath)
    } catch (err) {
      console.warn('SettingsStore: could not save settings', err)
    }
  }

  return {
    get: snapshot,
    update(patch) {
      const base = snapshot()
      const entries = Object.entries(patch)
      for (const [name, value] of entries) {
        if (!isKnownSetting(name)) throw new Error(`SettingsStore: unknown setting ${name}`)
        if (!SETTINGS_VALIDATORS[name](value)) {
          throw new Error(`SettingsStore: invalid value for ${name}`)
        }
      }
      current = Object.freeze({ ...base, ...Object.fromEntries(entries) })
      save(current)
      return current
    }
  }
}
