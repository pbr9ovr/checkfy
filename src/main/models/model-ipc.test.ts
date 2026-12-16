import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECKFY_DEFAULT_MODEL_ID } from '../../shared/check'
import { MODEL_OPTIONS, type ModelOptionId, type ModelSelectionState } from '../../shared/model-options'
import { SETTINGS_DEFAULTS } from '../settings-store'
import { INVALID_MODEL_ID_MESSAGE, createModelSelection, type ModelSelection } from './model-selection'

const fakes = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>()
}))

// A factory keeps the real '../ipc' (and so `electron`) from loading.
vi.mock('../ipc', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => {
    fakes.handlers.set(channel, handler)
  }
}))

import { registerModelIpc } from './model-ipc'

const STATE: ModelSelectionState = { options: MODEL_OPTIONS, selectedId: CHECKFY_DEFAULT_MODEL_ID }

let models: ModelSelection

beforeEach(() => {
  fakes.handlers.clear()
  models = {
    list: vi.fn(() => STATE),
    select: vi.fn(() => ({ ok: true as const, state: STATE })),
    selectedModelId: vi.fn((): ModelOptionId => CHECKFY_DEFAULT_MODEL_ID)
  }
})

describe('registerModelIpc', () => {
  it('registers model:list and model:select through handleInvoke', () => {
    registerModelIpc({ models })

    expect([...fakes.handlers.keys()].sort()).toEqual(['model:list', 'model:select'])
  })

  it('model:list returns models.list()', () => {
    registerModelIpc({ models })

    const result = fakes.handlers.get('model:list')!()

    expect(result).toBe(STATE)
    expect(models.list).toHaveBeenCalledTimes(1)
  })

  it('model:select passes the raw argument to models.select and returns its result', () => {
    const refused = { ok: false as const, reason: 'not-available' as const, state: STATE }
    vi.mocked(models.select).mockReturnValue(refused)
    registerModelIpc({ models })

    const raw = { id: 'paid-provider' }
    const result = fakes.handlers.get('model:select')!(raw)

    expect(models.select).toHaveBeenCalledTimes(1)
    expect(models.select).toHaveBeenCalledWith(raw)
    expect(result).toBe(refused)
  })

  it('model:select with a non-string rejects with INVALID_MODEL_ID_MESSAGE', async () => {
    const update = vi.fn()
    const real = createModelSelection({
      settings: { get: () => SETTINGS_DEFAULTS, update }
    })
    registerModelIpc({ models: real })
    const handler = fakes.handlers.get('model:select')!

    for (const arg of [42, null, undefined, { id: 'checkfy-default' }]) {
      await expect(Promise.resolve().then(() => handler(arg))).rejects.toThrow(
        INVALID_MODEL_ID_MESSAGE
      )
    }
    expect(update).not.toHaveBeenCalled()
  })
})
