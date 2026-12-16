import * as nodeFs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECKFY_DEFAULT_MODEL_ID } from '../shared/check'
import { EDITABLE_SETTINGS_DEFAULTS } from '../shared/settings'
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

    expect(settings).toEqual({
      reviewCaptureBeforeSending: true,
      historyEnabled: true,
      printScreenShortcut: true,
      modelId: CHECKFY_DEFAULT_MODEL_ID
    })
    expect(Object.keys(settings)).toEqual([
      'reviewCaptureBeforeSending',
      'historyEnabled',
      'printScreenShortcut',
      'modelId'
    ])
    expect('apiKey' in settings).toBe(false)
  })

  it('defaults include reviewCaptureBeforeSending true', () => {
    expect(SETTINGS_DEFAULTS.reviewCaptureBeforeSending).toBe(true)
    expect(createSettingsStore({ filePath }).get().reviewCaptureBeforeSending).toBe(true)
  })

  it('an old file without the field loads it as true', () => {
    nodeFs.writeFileSync(
      filePath,
      JSON.stringify({ printScreenShortcut: true, modelId: CHECKFY_DEFAULT_MODEL_ID }),
      'utf8'
    )

    expect(createSettingsStore({ filePath }).get()).toEqual({
      reviewCaptureBeforeSending: true,
      historyEnabled: true,
      printScreenShortcut: true,
      modelId: CHECKFY_DEFAULT_MODEL_ID
    })
  })

  it('an old file without historyEnabled loads it as true', () => {
    nodeFs.writeFileSync(
      filePath,
      JSON.stringify({ reviewCaptureBeforeSending: false, printScreenShortcut: true }),
      'utf8'
    )

    const settings = createSettingsStore({ filePath }).get()

    expect(settings.historyEnabled).toBe(true)
    expect(settings.reviewCaptureBeforeSending).toBe(false)
    expect(SETTINGS_DEFAULTS.historyEnabled).toBe(true)
  })

  it('a stored false historyEnabled is kept, and a non-boolean one loads as true', () => {
    nodeFs.writeFileSync(filePath, JSON.stringify({ historyEnabled: false }), 'utf8')
    expect(createSettingsStore({ filePath }).get().historyEnabled).toBe(false)

    for (const stored of ['no', 0, null, {}]) {
      nodeFs.writeFileSync(filePath, JSON.stringify({ historyEnabled: stored }), 'utf8')
      expect(createSettingsStore({ filePath }).get().historyEnabled).toBe(true)
    }
  })

  it('a stored false reviewCaptureBeforeSending is kept', () => {
    nodeFs.writeFileSync(filePath, JSON.stringify({ reviewCaptureBeforeSending: false }), 'utf8')

    expect(createSettingsStore({ filePath }).get().reviewCaptureBeforeSending).toBe(false)
  })

  it('a non-boolean stored value falls back to true and keeps the other fields', () => {
    for (const stored of ['no', 0, null, {}]) {
      nodeFs.writeFileSync(
        filePath,
        JSON.stringify({ reviewCaptureBeforeSending: stored, printScreenShortcut: true }),
        'utf8'
      )

      const settings = createSettingsStore({ filePath }).get()

      expect(settings.reviewCaptureBeforeSending).toBe(true)
      expect(settings.printScreenShortcut).toBe(true)
      expect(settings.modelId).toBe(CHECKFY_DEFAULT_MODEL_ID)
    }
  })

  it('modelId defaults to checkfy-default', () => {
    expect(SETTINGS_DEFAULTS.modelId).toBe(CHECKFY_DEFAULT_MODEL_ID)
    expect(createSettingsStore({ filePath }).get().modelId).toBe('checkfy-default')

    nodeFs.writeFileSync(filePath, JSON.stringify({ printScreenShortcut: true }), 'utf8')
    expect(createSettingsStore({ filePath }).get().modelId).toBe('checkfy-default')
  })

  it('a stored disabled or unknown modelId loads as checkfy-default', () => {
    for (const stored of ['paid-provider', 'byo-api-credentials', 'gpt-x']) {
      nodeFs.writeFileSync(
        filePath,
        JSON.stringify({ printScreenShortcut: true, modelId: stored }),
        'utf8'
      )

      const settings = createSettingsStore({ filePath }).get()

      expect(settings.modelId).toBe('checkfy-default')
      expect(settings.printScreenShortcut).toBe(true)
    }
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
      JSON.stringify(
        {
          reviewCaptureBeforeSending: true,
          historyEnabled: true,
          printScreenShortcut: true,
          modelId: CHECKFY_DEFAULT_MODEL_ID
        },
        null,
        2
      ),
      'utf8'
    )
    expect(renameSync).toHaveBeenCalledWith(
      join(dir, 'nested', 'settings.json.tmp'),
      join(dir, 'nested', 'settings.json')
    )
    expect(nodeFs.existsSync(join(dir, 'nested', 'settings.json.tmp'))).toBe(false)
    expect(
      createSettingsStore({ filePath: join(dir, 'nested', 'settings.json') }).get()
    ).toEqual({
      reviewCaptureBeforeSending: true,
      historyEnabled: true,
      printScreenShortcut: true,
      modelId: CHECKFY_DEFAULT_MODEL_ID
    })
  })

  it('update saves reviewCaptureBeforeSending false atomically, through tmp then rename', () => {
    const calls: string[] = []
    const writeFileSync = vi.fn((path: string, data: string, encoding: 'utf8') => {
      calls.push('write')
      nodeFs.writeFileSync(path, data, encoding)
    })
    const renameSync = vi.fn((from: string, to: string) => {
      calls.push('rename')
      nodeFs.renameSync(from, to)
    })
    const store = createSettingsStore({ filePath, fs: { ...nodeFs, writeFileSync, renameSync } })

    const updated = store.update({ reviewCaptureBeforeSending: false })

    expect(updated).toEqual({
      reviewCaptureBeforeSending: false,
      historyEnabled: true,
      printScreenShortcut: false,
      modelId: CHECKFY_DEFAULT_MODEL_ID
    })
    expect(calls).toEqual(['write', 'rename'])
    expect(writeFileSync).toHaveBeenCalledWith(`${filePath}.tmp`, expect.any(String), 'utf8')
    expect(renameSync).toHaveBeenCalledWith(`${filePath}.tmp`, filePath)
    expect(nodeFs.existsSync(`${filePath}.tmp`)).toBe(false)
    expect(JSON.parse(nodeFs.readFileSync(filePath, 'utf8'))).toEqual({
      reviewCaptureBeforeSending: false,
      historyEnabled: true,
      printScreenShortcut: false,
      modelId: CHECKFY_DEFAULT_MODEL_ID
    })
    expect(createSettingsStore({ filePath }).get().reviewCaptureBeforeSending).toBe(false)
  })

  it('update saves historyEnabled false, through tmp then rename', () => {
    const calls: string[] = []
    const writeFileSync = vi.fn((path: string, data: string, encoding: 'utf8') => {
      calls.push('write')
      nodeFs.writeFileSync(path, data, encoding)
    })
    const renameSync = vi.fn((from: string, to: string) => {
      calls.push('rename')
      nodeFs.renameSync(from, to)
    })
    const store = createSettingsStore({ filePath, fs: { ...nodeFs, writeFileSync, renameSync } })

    const updated = store.update({ historyEnabled: false })

    expect(updated).toEqual({
      reviewCaptureBeforeSending: true,
      historyEnabled: false,
      printScreenShortcut: false,
      modelId: CHECKFY_DEFAULT_MODEL_ID
    })
    expect(calls).toEqual(['write', 'rename'])
    expect(renameSync).toHaveBeenCalledWith(`${filePath}.tmp`, filePath)
    expect(nodeFs.existsSync(`${filePath}.tmp`)).toBe(false)
    expect(JSON.parse(nodeFs.readFileSync(filePath, 'utf8'))).toEqual({
      reviewCaptureBeforeSending: true,
      historyEnabled: false,
      printScreenShortcut: false,
      modelId: CHECKFY_DEFAULT_MODEL_ID
    })
    expect(createSettingsStore({ filePath }).get().historyEnabled).toBe(false)
  })

  it('update rejects a non-boolean historyEnabled and writes nothing', () => {
    const store = createSettingsStore({ filePath })

    expect(() => store.update({ historyEnabled: 'no' } as never)).toThrow(
      'SettingsStore: invalid value for historyEnabled'
    )
    expect(store.get().historyEnabled).toBe(true)
    expect(nodeFs.existsSync(filePath)).toBe(false)
  })

  it('update rejects a non-boolean reviewCaptureBeforeSending and writes nothing', () => {
    const store = createSettingsStore({ filePath })

    expect(() => store.update({ reviewCaptureBeforeSending: 'no' } as never)).toThrow(
      'SettingsStore: invalid value for reviewCaptureBeforeSending'
    )
    expect(store.get().reviewCaptureBeforeSending).toBe(true)
    expect(nodeFs.existsSync(filePath)).toBe(false)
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

  it('update rejects a disabled modelId and leaves the file unchanged', () => {
    nodeFs.writeFileSync(filePath, JSON.stringify({ printScreenShortcut: true }), 'utf8')
    const before = nodeFs.readFileSync(filePath, 'utf8')
    const store = createSettingsStore({ filePath })

    for (const modelId of ['paid-provider', 'byo-api-credentials', 'gpt-x', '']) {
      expect(() => store.update({ modelId } as never)).toThrow(
        'SettingsStore: invalid value for modelId'
      )
    }
    expect(() =>
      store.update({ printScreenShortcut: false, modelId: 'paid-provider' } as never)
    ).toThrow('SettingsStore: invalid value for modelId')
    expect(store.get()).toEqual({
      reviewCaptureBeforeSending: true,
      historyEnabled: true,
      printScreenShortcut: true,
      modelId: CHECKFY_DEFAULT_MODEL_ID
    })
    expect(nodeFs.readFileSync(filePath, 'utf8')).toBe(before)
    expect(nodeFs.existsSync(`${filePath}.tmp`)).toBe(false)
  })

  it('update accepts the enabled modelId', () => {
    const store = createSettingsStore({ filePath })

    expect(store.update({ modelId: CHECKFY_DEFAULT_MODEL_ID }).modelId).toBe('checkfy-default')
    expect(JSON.parse(nodeFs.readFileSync(filePath, 'utf8'))).toEqual({
      reviewCaptureBeforeSending: true,
      historyEnabled: true,
      printScreenShortcut: false,
      modelId: 'checkfy-default'
    })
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

  it('the editable names are a subset of the stored names', () => {
    const stored = Object.keys(SETTINGS_DEFAULTS)

    for (const name of Object.keys(EDITABLE_SETTINGS_DEFAULTS)) {
      expect(stored).toContain(name)
    }
    expect(stored).toContain('printScreenShortcut')
    expect(stored).toContain('modelId')
    expect(Object.keys(EDITABLE_SETTINGS_DEFAULTS)).not.toContain('printScreenShortcut')
    expect(Object.keys(EDITABLE_SETTINGS_DEFAULTS)).not.toContain('modelId')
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
