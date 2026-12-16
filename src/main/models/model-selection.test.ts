import * as nodeFs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECKFY_DEFAULT_MODEL_ID } from '../../shared/check'
import { MODEL_OPTIONS } from '../../shared/model-options'
import { loadProvidersConfig } from '../providers/config'
import { createSettingsStore, type Settings, type SettingsStore } from '../settings-store'
import { INVALID_MODEL_ID_MESSAGE, createModelSelection } from './model-selection'

let dir: string
let filePath: string

beforeEach(() => {
  dir = nodeFs.mkdtempSync(join(tmpdir(), 'checkfy-models-'))
  filePath = join(dir, 'settings.json')
})

afterEach(() => {
  vi.restoreAllMocks()
  nodeFs.rmSync(dir, { recursive: true, force: true })
})

describe('createModelSelection', () => {
  it('list returns MODEL_OPTIONS with checkfy-default selected on a fresh store', () => {
    const models = createModelSelection({ settings: createSettingsStore({ filePath }) })

    expect(models.list()).toEqual({ options: MODEL_OPTIONS, selectedId: CHECKFY_DEFAULT_MODEL_ID })
  })

  it('selecting checkfy-default returns ok and writes modelId', () => {
    const models = createModelSelection({ settings: createSettingsStore({ filePath }) })

    const result = models.select(CHECKFY_DEFAULT_MODEL_ID)

    expect(result).toEqual({
      ok: true,
      state: { options: MODEL_OPTIONS, selectedId: CHECKFY_DEFAULT_MODEL_ID }
    })
    expect(JSON.parse(nodeFs.readFileSync(filePath, 'utf8'))).toMatchObject({
      modelId: 'checkfy-default'
    })
  })

  it.each(['paid-provider', 'byo-api-credentials'])(
    '%s is refused and nothing is saved',
    (id) => {
      const settings = createSettingsStore({ filePath })
      const update = vi.spyOn(settings, 'update')
      const models = createModelSelection({ settings })

      const result = models.select(id)

      expect(result).toEqual({
        ok: false,
        reason: 'not-available',
        state: { options: MODEL_OPTIONS, selectedId: CHECKFY_DEFAULT_MODEL_ID }
      })
      expect(update).not.toHaveBeenCalled()
      expect(nodeFs.existsSync(filePath)).toBe(false)
      expect(models.selectedModelId()).toBe(CHECKFY_DEFAULT_MODEL_ID)
    }
  )

  it('a refused id leaves an existing settings file unchanged', () => {
    const before = JSON.stringify({ printScreenShortcut: true, modelId: 'checkfy-default' }, null, 2)
    nodeFs.writeFileSync(filePath, before, 'utf8')
    const models = createModelSelection({ settings: createSettingsStore({ filePath }) })

    models.select('paid-provider')
    models.select('byo-api-credentials')

    expect(nodeFs.readFileSync(filePath, 'utf8')).toBe(before)
  })

  it.each([
    ['an unknown string', 'nope'],
    ['an empty string', ''],
    ['null', null],
    ['a number', 42],
    ['an object', { id: 'checkfy-default' }]
  ])('%s throws INVALID_MODEL_ID_MESSAGE and saves nothing', (_name, id) => {
    const settings = createSettingsStore({ filePath })
    const update = vi.spyOn(settings, 'update')
    const models = createModelSelection({ settings })

    expect(() => models.select(id)).toThrow(INVALID_MODEL_ID_MESSAGE)
    expect(update).not.toHaveBeenCalled()
    expect(nodeFs.existsSync(filePath)).toBe(false)
  })

  it('INVALID_MODEL_ID_MESSAGE names the channel', () => {
    expect(INVALID_MODEL_ID_MESSAGE).toBe('model:select: invalid model id')
  })

  it('selectedModelId falls back to checkfy-default when the store holds something not selectable', () => {
    const settings = {
      get: () => ({ printScreenShortcut: false, modelId: 'paid-provider' }) as Readonly<Settings>,
      update: vi.fn()
    } satisfies Pick<SettingsStore, 'get' | 'update'>
    const models = createModelSelection({ settings })

    expect(models.selectedModelId()).toBe(CHECKFY_DEFAULT_MODEL_ID)
    expect(models.list().selectedId).toBe(CHECKFY_DEFAULT_MODEL_ID)
  })
})

describe('the model options and providers.json', () => {
  it('the Default option is the providers.json default entry', () => {
    const config = loadProvidersConfig()

    expect(config).not.toBeNull()
    expect(config!.models.map((model) => model.id)).toContain(CHECKFY_DEFAULT_MODEL_ID)
  })

  it('no disabled option has a providers.json entry', () => {
    const config = loadProvidersConfig()

    expect(config).not.toBeNull()
    const configured = config!.models.map((model) => model.id)
    for (const option of MODEL_OPTIONS.filter((candidate) => !candidate.enabled)) {
      expect(configured).not.toContain(option.id)
    }
    expect(configured).not.toContain('paid-provider')
    expect(configured).not.toContain('byo-api-credentials')
  })
})
