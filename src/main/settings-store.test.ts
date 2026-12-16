import * as nodeFs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SECRET_LIKE_SETTING_NAME,
  SETTINGS_DEFAULTS,
  SETTINGS_VALIDATORS,
  createSettingsStore,
  settingsFilePath,
  type SettingsFs
} from './settings-store'

let dir: string
let filePath: string

beforeEach(() => {
  dir = nodeFs.mkdtempSync(join(tmpdir(), 'checkfy-settings-'))
  filePath = join(dir, 'settings.json')
})

afterEach(() => {
  vi.restoreAllMocks()
  nodeFs.rmSync(dir, { recursive: true, force: true })
})

describe('createSettingsStore load', () => {
  it('returns defaults when the file is missing', () => {
    const store = createSettingsStore({ filePath })

    expect(store.get()).toEqual(SETTINGS_DEFAULTS)
  })

  it('returns defaults for invalid JSON or a non-object', () => {
    for (const text of ['{ not json', 'null', '[]', '[true]', '42', '"text"', 'true']) {
      nodeFs.writeFileSync(filePath, text, 'utf8')

      expect(createSettingsStore({ filePath }).get()).toEqual(SETTINGS_DEFAULTS)
    }
  })

  it('keeps valid values and replaces invalid ones with defaults', () => {
    nodeFs.writeFileSync(filePath, JSON.stringify({ printScreenShortcut: true }), 'utf8')
    expect(createSettingsStore({ filePath }).get().printScreenShortcut).toBe(true)

    nodeFs.writeFileSync(filePath, JSON.stringify({ printScreenShortcut: 'yes' }), 'utf8')
    expect(createSettingsStore({ filePath }).get().printScreenShortcut).toBe(
      SETTINGS_DEFAULTS.printScreenShortcut
    )
  })

  it('drops unknown keys on load', () => {
    nodeFs.writeFileSync(
      filePath,
      '{"apiKey":"secret","printScreenShortcut":true,"__proto__":{"printScreenShortcut":false},"constructor":1}',
      'utf8'
    )

    const settings = createSettingsStore({ filePath }).get()

    expect(settings).toEqual({ printScreenShortcut: true })
    expect(Object.keys(settings)).toEqual(['printScreenShortcut'])
    expect('apiKey' in settings).toBe(false)
  })

  it('loads lazily and caches the result', () => {
    const readFileSync = vi.fn(nodeFs.readFileSync) as unknown as SettingsFs['readFileSync']
    const store = createSettingsStore({ filePath, fs: { ...nodeFs, readFileSync } })
    expect(readFileSync).not.toHaveBeenCalled()

    store.get()
    store.get()

    expect(readFileSync).toHaveBeenCalledTimes(1)
  })

  it('returns a read-only snapshot', () => {
    const store = createSettingsStore({ filePath })
    const settings = store.get() as { printScreenShortcut: boolean }

    expect(Object.isFrozen(settings)).toBe(true)
    expect(() => {
      settings.printScreenShortcut = true
    }).toThrow(TypeError)
    expect(store.get().printScreenShortcut).toBe(false)
  })
})

describe('createSettingsStore update', () => {
  it('writes via a .tmp file and rename, and a new store reads it back', () => {
    const writeFileSync = vi.fn(nodeFs.writeFileSync) as unknown as SettingsFs['writeFileSync']
    const renameSync = vi.fn(nodeFs.renameSync) as unknown as SettingsFs['renameSync']
    const store = createSettingsStore({
      filePath: join(dir, 'nested', 'settings.json'),
      fs: { ...nodeFs, writeFileSync, renameSync }
    })

    const updated = store.update({ printScreenShortcut: true })

    expect(updated.printScreenShortcut).toBe(true)
    expect(store.get().printScreenShortcut).toBe(true)
    expect(writeFileSync).toHaveBeenCalledWith(
      join(dir, 'nested', 'settings.json.tmp'),
      JSON.stringify({ printScreenShortcut: true }, null, 2),
      'utf8'
    )
    expect(renameSync).toHaveBeenCalledWith(
      join(dir, 'nested', 'settings.json.tmp'),
      join(dir, 'nested', 'settings.json')
    )
    expect(nodeFs.existsSync(join(dir, 'nested', 'settings.json.tmp'))).toBe(false)
    expect(
      createSettingsStore({ filePath: join(dir, 'nested', 'settings.json') }).get()
    ).toEqual({ printScreenShortcut: true })
  })

  it('returns a frozen result', () => {
    const updated = createSettingsStore({ filePath }).update({ printScreenShortcut: true })

    expect(Object.isFrozen(updated)).toBe(true)
  })

  it('rejects an unknown setting without changing or writing anything', () => {
    const store = createSettingsStore({ filePath })

    expect(() => store.update({ apiKey: 'x' } as never)).toThrow(
      'SettingsStore: unknown setting apiKey'
    )
    expect(() => store.update({ printScreenShortcut: true, apiKey: 'x' } as never)).toThrow(
      'SettingsStore: unknown setting apiKey'
    )
    expect(() => store.update(JSON.parse('{"__proto__":{"x":1}}'))).toThrow(
      'SettingsStore: unknown setting __proto__'
    )
    expect(store.get().printScreenShortcut).toBe(false)
    expect(nodeFs.existsSync(filePath)).toBe(false)
  })

  it('rejects a wrong type, including an explicit undefined', () => {
    const store = createSettingsStore({ filePath })

    expect(() => store.update({ printScreenShortcut: 'yes' } as never)).toThrow(
      'SettingsStore: invalid value for printScreenShortcut'
    )
    expect(() => store.update({ printScreenShortcut: undefined })).toThrow(
      'SettingsStore: invalid value for printScreenShortcut'
    )
    expect(store.get().printScreenShortcut).toBe(false)
    expect(nodeFs.existsSync(filePath)).toBe(false)
  })

  it('a failed write keeps the value in memory and warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failure = new Error('disk full')
    const fs: SettingsFs = {
      ...nodeFs,
      writeFileSync: () => {
        throw failure
      }
    }
    const store = createSettingsStore({ filePath, fs })

    const updated = store.update({ printScreenShortcut: true })

    expect(updated.printScreenShortcut).toBe(true)
    expect(store.get().printScreenShortcut).toBe(true)
    expect(warn).toHaveBeenCalledWith('SettingsStore: could not save settings', failure)
  })

  it('warns instead of throwing when the folder cannot be created or the rename fails', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mkdirFails = createSettingsStore({
      filePath,
      fs: {
        ...nodeFs,
        mkdirSync: () => {
          throw new Error('denied')
        }
      }
    })
    const renameFails = createSettingsStore({
      filePath,
      fs: {
        ...nodeFs,
        renameSync: () => {
          throw new Error('locked')
        }
      }
    })

    expect(mkdirFails.update({ printScreenShortcut: true }).printScreenShortcut).toBe(true)
    expect(renameFails.update({ printScreenShortcut: true }).printScreenShortcut).toBe(true)
    expect(warn).toHaveBeenCalledTimes(2)
  })
})

describe('settings names and validators', () => {
  it('no setting name looks like a secret', () => {
    expect('apiKey').toMatch(SECRET_LIKE_SETTING_NAME)
    expect('authToken').toMatch(SECRET_LIKE_SETTING_NAME)
    expect('password').toMatch(SECRET_LIKE_SETTING_NAME)

    for (const name of Object.keys(SETTINGS_DEFAULTS)) {
      expect(name).not.toMatch(SECRET_LIKE_SETTING_NAME)
    }
  })

  it('every default passes its own validator', () => {
    for (const name of Object.keys(SETTINGS_DEFAULTS) as (keyof typeof SETTINGS_DEFAULTS)[]) {
      expect(SETTINGS_VALIDATORS[name](SETTINGS_DEFAULTS[name])).toBe(true)
    }
  })
})

describe('settingsFilePath', () => {
  it('is <userData>/settings.json', () => {
    expect(settingsFilePath(dir)).toBe(join(dir, 'settings.json'))
  })
})
