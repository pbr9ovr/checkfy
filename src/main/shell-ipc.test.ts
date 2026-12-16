import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReviewTextResult } from '../shared/claim'
import type { ResultState } from '../shared/result'
import type { Settings } from './settings-store'

const fakes = vi.hoisted(() => ({
  globalHandle: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: fakes.globalHandle
  }
}))

vi.mock('./renderer-target', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./renderer-target')>()),
  getRendererTarget: () => ({ kind: 'file', path: 'C:/app/out/renderer/index.html' })
}))

import { UNTRUSTED_SENDER_MESSAGE } from './ipc'
import { registerShellHandlers, type ShellIpcDeps } from './shell-ipc'
import type { ScopedIpcLike } from './window-ipc'

type Listener = Parameters<ScopedIpcLike['handle']>[1]

const trustedUrl = 'file:///C:/app/out/renderer/index.html#shell'

const FULL_SETTINGS: Settings = {
  reviewCaptureBeforeSending: false,
  historyEnabled: true,
  printScreenShortcut: true,
  modelId: 'checkfy-default'
}

function makeShell() {
  const listeners = new Map<string, Listener>()
  const handle = vi.fn((channel: string, listener: Listener) => {
    listeners.set(channel, listener)
  })
  const contents = { ipc: { handle } }

  const startCapture = vi.fn(async (): Promise<void> => undefined)
  const reviewText = vi.fn((_text: string): ReviewTextResult => ({ ok: true }))
  const get = vi.fn((): Readonly<Settings> => FULL_SETTINGS)
  const update = vi.fn((patch: Partial<Settings>): Readonly<Settings> => ({ ...FULL_SETTINGS, ...patch }))
  const resultState: ResultState = { phase: 'idle' }
  const getResultState = vi.fn((): ResultState => resultState)
  const cancelCheck = vi.fn((_checkId: string): void => undefined)
  const deps: ShellIpcDeps = {
    startCapture,
    reviewText,
    settings: { get, update },
    getResultState,
    cancelCheck
  }

  registerShellHandlers(contents, deps)

  /** Calls a registered channel the way Electron does, from the app's own page. */
  function call(channel: string, ...args: unknown[]): Promise<unknown> {
    const listener = listeners.get(channel)
    if (listener === undefined) throw new Error(`No handler registered for '${channel}'`)
    return Promise.resolve(listener({ senderFrame: { url: trustedUrl } }, ...args))
  }

  return {
    handle,
    listeners,
    call,
    startCapture,
    reviewText,
    get,
    update,
    getResultState,
    cancelCheck,
    resultState
  }
}

beforeEach(() => {
  fakes.globalHandle.mockClear()
})

describe('shell handlers', () => {
  it('registers exactly capture:start, claim:review-text, settings:get, settings:update, result:get-state and check:cancel on the window, and nothing globally', () => {
    const shell = makeShell()

    expect([...shell.listeners.keys()].sort()).toEqual([
      'capture:start',
      'check:cancel',
      'claim:review-text',
      'result:get-state',
      'settings:get',
      'settings:update'
    ])
    expect(shell.handle).toHaveBeenCalledTimes(6)
    expect(fakes.globalHandle).not.toHaveBeenCalled()
    // The review window's channels stay with that window: a shell that could confirm could start a check.
    expect(shell.listeners.has('claim:confirm')).toBe(false)
    expect(shell.listeners.has('claim:get-draft')).toBe(false)
    expect(shell.listeners.has('claim:cancel')).toBe(false)
  })

  it('refuses a sender that is not the app page, without calling anything', async () => {
    const shell = makeShell()

    await expect(
      shell.listeners.get('capture:start')!({ senderFrame: { url: 'https://example.com/' } })
    ).rejects.toThrow(UNTRUSTED_SENDER_MESSAGE)
    await expect(
      shell.listeners.get('claim:review-text')!({ senderFrame: null }, 'Water boils.')
    ).rejects.toThrow(UNTRUSTED_SENDER_MESSAGE)

    expect(shell.startCapture).not.toHaveBeenCalled()
    expect(shell.reviewText).not.toHaveBeenCalled()
  })

  it('capture:start calls startCapture once and ignores arguments', async () => {
    const shell = makeShell()

    await expect(shell.call('capture:start', 'ignored', { x: 1 })).resolves.toBeUndefined()

    expect(shell.startCapture).toHaveBeenCalledTimes(1)
    expect(shell.startCapture).toHaveBeenCalledWith()
  })

  it('capture:start waits for startCapture and passes its failure on', async () => {
    const shell = makeShell()
    const failure = new Error('capture failed')
    shell.startCapture.mockRejectedValueOnce(failure)

    await expect(shell.call('capture:start')).rejects.toBe(failure)
  })

  it("claim:review-text passes a string and returns the flow's answer; a non-string throws 'claim:review-text: invalid text' and calls nothing", async () => {
    const shell = makeShell()
    const refused: ReviewTextResult = { ok: false, reason: 'empty' }
    shell.reviewText.mockReturnValueOnce(refused)

    await expect(shell.call('claim:review-text', '  untrimmed claim  ')).resolves.toBe(refused)
    expect(shell.reviewText).toHaveBeenCalledTimes(1)
    expect(shell.reviewText).toHaveBeenCalledWith('  untrimmed claim  ')

    await expect(shell.call('claim:review-text', 'Water boils.')).resolves.toEqual({ ok: true })

    shell.reviewText.mockClear()
    for (const bad of [undefined, null, 42, { text: 'x' }, ['x']]) {
      await expect(shell.call('claim:review-text', bad)).rejects.toThrow('claim:review-text: invalid text')
    }
    expect(shell.reviewText).not.toHaveBeenCalled()
  })

  it('settings:get returns only the editable settings', async () => {
    const shell = makeShell()

    const result = await shell.call('settings:get')

    expect(result).toEqual({ reviewCaptureBeforeSending: false, historyEnabled: true })
    expect(Object.keys(result as object)).toEqual(['reviewCaptureBeforeSending', 'historyEnabled'])
    expect(shell.get).toHaveBeenCalledTimes(1)
  })

  it('settings:update applies a valid patch and returns the editable settings', async () => {
    const shell = makeShell()

    const result = await shell.call('settings:update', { reviewCaptureBeforeSending: true })

    expect(shell.update).toHaveBeenCalledTimes(1)
    expect(shell.update).toHaveBeenCalledWith({ reviewCaptureBeforeSending: true })
    // The store's answer carries the main-only settings too; none of them reach the renderer.
    expect(result).toEqual({ reviewCaptureBeforeSending: true, historyEnabled: true })
    expect(Object.keys(result as object)).toEqual(['reviewCaptureBeforeSending', 'historyEnabled'])
  })

  it('settings:update applies { historyEnabled: false } and returns it with the other editable setting', async () => {
    const shell = makeShell()

    const result = await shell.call('settings:update', { historyEnabled: false })

    expect(shell.update).toHaveBeenCalledWith({ historyEnabled: false })
    expect(result).toEqual({ reviewCaptureBeforeSending: false, historyEnabled: false })
    expect(Object.keys(result as object)).toEqual(['reviewCaptureBeforeSending', 'historyEnabled'])
  })

  it.each([
    ['a missing patch', undefined],
    ['null', null],
    ['a string', 'reviewCaptureBeforeSending'],
    ['an array', [{ reviewCaptureBeforeSending: true }]],
    ['an empty patch', {}],
    ['a non-boolean value', { reviewCaptureBeforeSending: 'yes' }],
    ['an unknown key', { theme: 'dark' }],
    ['the model id', { modelId: 'checkfy-default' }],
    ['the Print Screen shortcut', { printScreenShortcut: true }],
    ['an editable key next to a main-only one', { reviewCaptureBeforeSending: true, modelId: 'x' }],
    ['an inherited key', Object.create({ reviewCaptureBeforeSending: true })]
  ])("settings:update refuses %s with 'settings:update: invalid settings' and never calls update", async (_name, patch) => {
    const shell = makeShell()

    await expect(shell.call('settings:update', patch)).rejects.toThrow('settings:update: invalid settings')

    expect(shell.update).not.toHaveBeenCalled()
  })

  it('result:get-state returns the latest state', async () => {
    const shell = makeShell()

    await expect(shell.call('result:get-state')).resolves.toBe(shell.resultState)

    expect(shell.getResultState).toHaveBeenCalledTimes(1)
  })

  it('check:cancel passes the id to cancelCheck once and returns undefined; a non-string id throws and calls nothing', async () => {
    const shell = makeShell()

    await expect(shell.call('check:cancel', 'check-7')).resolves.toBeUndefined()
    expect(shell.cancelCheck).toHaveBeenCalledTimes(1)
    expect(shell.cancelCheck).toHaveBeenCalledWith('check-7')

    shell.cancelCheck.mockClear()
    for (const bad of [undefined, null, 7, { checkId: 'check-7' }]) {
      await expect(shell.call('check:cancel', bad)).rejects.toThrow('check:cancel: invalid check id')
    }
    expect(shell.cancelCheck).not.toHaveBeenCalled()
  })
})
