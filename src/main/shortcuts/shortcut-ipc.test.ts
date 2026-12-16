import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECKFY_DEFAULT_MODEL_ID } from '../../shared/check'
import type { ShortcutStatus } from '../../shared/shortcuts'
import type { Settings, SettingsStore } from '../settings-store'
import type { ShortcutManager } from './shortcut-manager'

const fakes = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>()
}))

// A factory keeps the real '../ipc' (and so `electron`) from loading.
vi.mock('../ipc', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => unknown) => {
    fakes.handlers.set(channel, handler)
  }
}))

import { registerShortcutIpc } from './shortcut-ipc'

const STATUS: ShortcutStatus = {
  primary: {
    key: 'primary',
    accelerator: 'Control+Shift+F9',
    requested: true,
    state: 'active',
    reason: null
  },
  printScreen: {
    key: 'print-screen',
    accelerator: 'PrintScreen',
    requested: true,
    state: 'failed',
    reason: 'windows-setting'
  }
}

let calls: string[]
let manager: ShortcutManager
let settings: SettingsStore

beforeEach(() => {
  fakes.handlers.clear()
  calls = []
  manager = {
    apply: vi.fn(async () => {
      calls.push('manager.apply')
      return STATUS
    }),
    getStatus: vi.fn(() => STATUS),
    dispose: vi.fn()
  }
  settings = {
    get: vi.fn((): Readonly<Settings> => ({
      reviewCaptureBeforeSending: true,
      historyEnabled: true,
      printScreenShortcut: false,
      modelId: CHECKFY_DEFAULT_MODEL_ID
    })),
    update: vi.fn((patch) => {
      calls.push('settings.update')
      return {
        reviewCaptureBeforeSending: true,
        historyEnabled: true,
        printScreenShortcut: false,
        modelId: CHECKFY_DEFAULT_MODEL_ID,
        ...patch
      }
    })
  }
  registerShortcutIpc({ manager, settings })
})

describe('registerShortcutIpc', () => {
  it('registers exactly the two shortcut channels', () => {
    expect([...fakes.handlers.keys()].sort()).toEqual(['shortcut:apply', 'shortcut:get-status'])
  })

  it("shortcut:get-status returns the manager's status", () => {
    const result = fakes.handlers.get('shortcut:get-status')!()

    expect(result).toBe(STATUS)
    expect(manager.getStatus).toHaveBeenCalledTimes(1)
  })

  it('shortcut:apply saves the preference, then applies it', async () => {
    const result = await fakes.handlers.get('shortcut:apply')!({ printScreen: true })

    expect(calls).toEqual(['settings.update', 'manager.apply'])
    expect(settings.update).toHaveBeenCalledWith({ printScreenShortcut: true })
    expect(manager.apply).toHaveBeenCalledWith({ printScreen: true })
    expect(result).toBe(STATUS)
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'on'],
    ['an array', [true]],
    ['an empty object', {}],
    ['a non-boolean printScreen', { printScreen: 'yes' }]
  ])('shortcut:apply with invalid preferences (%s) throws and saves nothing', async (_name, arg) => {
    const handler = fakes.handlers.get('shortcut:apply')!

    await expect(Promise.resolve().then(() => handler(arg))).rejects.toThrow(
      'shortcut:apply: invalid preferences'
    )
    expect(settings.update).not.toHaveBeenCalled()
    expect(manager.apply).not.toHaveBeenCalled()
  })

  it('shortcut:apply passes only printScreen on, so extra renderer fields never reach the store', async () => {
    await fakes.handlers.get('shortcut:apply')!({ printScreen: false, printScreenShortcut: true })

    expect(settings.update).toHaveBeenCalledWith({ printScreenShortcut: false })
    expect(manager.apply).toHaveBeenCalledWith({ printScreen: false })
  })
})
