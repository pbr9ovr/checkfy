import { describe, expect, it, vi } from 'vitest'
import { BRIDGE_METHODS } from '../shared/ipc'
import { createBridge, subscribe } from './bridge'

function makeFakeIpc() {
  return { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() }
}

describe('createBridge', () => {
  it('exposes exactly BRIDGE_METHODS', () => {
    const bridge = createBridge(makeFakeIpc())
    expect(Object.keys(bridge).sort()).toEqual([...BRIDGE_METHODS].sort())
  })

  it('is frozen', () => {
    expect(Object.isFrozen(createBridge(makeFakeIpc()))).toBe(true)
  })

  it('does not expose raw IPC', () => {
    const ipc = makeFakeIpc()
    const bridge = createBridge(ipc)
    for (const key of ['invoke', 'send', 'on', 'ipcRenderer']) {
      expect(bridge).not.toHaveProperty(key)
    }
    expect(Object.values(bridge)).not.toContain(ipc)
  })

  it('getAppInfo invokes app:get-info with no arguments and returns its result', async () => {
    const ipc = makeFakeIpc()
    const info = { name: 'CHECKFY', version: '0.1.0' }
    ipc.invoke.mockResolvedValue(info)

    await expect(createBridge(ipc).getAppInfo()).resolves.toBe(info)
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('app:get-info')
  })

  it('getShortcutStatus invokes shortcut:get-status', async () => {
    const ipc = makeFakeIpc()
    const status = { primary: {}, printScreen: {} }
    ipc.invoke.mockResolvedValue(status)

    await expect(createBridge(ipc).getShortcutStatus()).resolves.toBe(status)
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('shortcut:get-status')
  })

  it('applyShortcuts invokes shortcut:apply with the preferences', async () => {
    const ipc = makeFakeIpc()
    const prefs = { printScreen: true }
    ipc.invoke.mockResolvedValue({ primary: {}, printScreen: {} })

    await createBridge(ipc).applyShortcuts(prefs)
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('shortcut:apply', prefs)
  })

  it('getCaptureFrame invokes capture:get-frame', async () => {
    const ipc = makeFakeIpc()
    ipc.invoke.mockResolvedValue({ ok: false, reason: 'no-session' })

    await expect(createBridge(ipc).getCaptureFrame()).resolves.toEqual({
      ok: false,
      reason: 'no-session'
    })
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('capture:get-frame')
  })

  it('submitRegion invokes capture:submit-region with the selection', async () => {
    const ipc = makeFakeIpc()
    const selection = { x: 1, y: 2, width: 30, height: 40, viewportWidth: 800, viewportHeight: 600 }
    ipc.invoke.mockResolvedValue({ ok: true })

    await expect(createBridge(ipc).submitRegion(selection)).resolves.toEqual({ ok: true })
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('capture:submit-region', selection)
  })

  it('cancelCapture invokes capture:cancel', async () => {
    const ipc = makeFakeIpc()
    ipc.invoke.mockResolvedValue(undefined)

    await expect(createBridge(ipc).cancelCapture()).resolves.toBeUndefined()
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('capture:cancel')
  })

  it('getClaimDraft invokes claim:get-draft', async () => {
    const ipc = makeFakeIpc()
    ipc.invoke.mockResolvedValue({ ok: false, reason: 'no-draft' })

    await expect(createBridge(ipc).getClaimDraft()).resolves.toEqual({
      ok: false,
      reason: 'no-draft'
    })
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('claim:get-draft')
  })

  it('confirmClaim invokes claim:confirm with the text', async () => {
    const ipc = makeFakeIpc()
    ipc.invoke.mockResolvedValue({ ok: true })

    await expect(createBridge(ipc).confirmClaim('Water boils.')).resolves.toEqual({ ok: true })
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('claim:confirm', 'Water boils.')
  })

  it('cancelClaim invokes claim:cancel', async () => {
    const ipc = makeFakeIpc()
    ipc.invoke.mockResolvedValue(undefined)

    await expect(createBridge(ipc).cancelClaim()).resolves.toBeUndefined()
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('claim:cancel')
  })

  it('getResultState invokes result:get-state with no arguments', async () => {
    const ipc = makeFakeIpc()
    ipc.invoke.mockResolvedValue({ phase: 'idle' })

    await expect(createBridge(ipc).getResultState()).resolves.toEqual({ phase: 'idle' })
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('result:get-state')
  })

  it('openAnalysis invokes result:open-analysis', async () => {
    const ipc = makeFakeIpc()
    ipc.invoke.mockResolvedValue({ ok: false, reason: 'no-result' })

    await expect(createBridge(ipc).openAnalysis()).resolves.toEqual({
      ok: false,
      reason: 'no-result'
    })
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('result:open-analysis')
  })

  it('openLink invokes result:open-link with the url only', async () => {
    const ipc = makeFakeIpc()
    const url = 'https://example.org/boiling'
    ipc.invoke.mockResolvedValue({ ok: true })

    await expect(createBridge(ipc).openLink(url)).resolves.toEqual({ ok: true })
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('result:open-link', url)
  })

  it('listModels invokes model:list with no arguments', async () => {
    const ipc = makeFakeIpc()
    const state = { options: [], selectedId: 'checkfy-default' }
    ipc.invoke.mockResolvedValue(state)

    await expect(createBridge(ipc).listModels()).resolves.toBe(state)
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('model:list')
  })

  it('selectModel invokes model:select with the id only', async () => {
    const ipc = makeFakeIpc()
    ipc.invoke.mockResolvedValue({ ok: true, state: { options: [], selectedId: 'checkfy-default' } })

    await createBridge(ipc).selectModel('checkfy-default')
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('model:select', 'checkfy-default')
  })

  it('startCapture invokes capture:start with no arguments', async () => {
    const ipc = makeFakeIpc()
    ipc.invoke.mockResolvedValue(undefined)

    await expect(createBridge(ipc).startCapture()).resolves.toBeUndefined()
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('capture:start')
  })

  it('reviewTextClaim invokes claim:review-text with the text and returns the answer', async () => {
    const ipc = makeFakeIpc()
    ipc.invoke.mockResolvedValue({ ok: false, reason: 'too-long' })

    await expect(createBridge(ipc).reviewTextClaim('Water boils.')).resolves.toEqual({
      ok: false,
      reason: 'too-long'
    })
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('claim:review-text', 'Water boils.')
  })

  it('fetchUrlClaim invokes url:fetch-claim with that string only and returns the answer', async () => {
    const ipc = makeFakeIpc()
    const answer = { ok: true, headline: 'City council approves new bike lanes', cut: false }
    ipc.invoke.mockResolvedValue(answer)

    await expect(createBridge(ipc).fetchUrlClaim('https://a.example/')).resolves.toBe(answer)
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('url:fetch-claim', 'https://a.example/')
  })

  it('getSettings invokes settings:get with no arguments', async () => {
    const ipc = makeFakeIpc()
    const settings = { reviewCaptureBeforeSending: true }
    ipc.invoke.mockResolvedValue(settings)

    await expect(createBridge(ipc).getSettings()).resolves.toBe(settings)
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('settings:get')
  })

  it('updateSettings invokes settings:update with the patch only', async () => {
    const ipc = makeFakeIpc()
    const patch = { reviewCaptureBeforeSending: false }
    ipc.invoke.mockResolvedValue(patch)

    await expect(createBridge(ipc).updateSettings(patch)).resolves.toBe(patch)
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('settings:update', patch)
  })

  it('listHistory invokes history:list with the request only and returns the answer', async () => {
    const ipc = makeFakeIpc()
    const request = { before: null, limit: 50 }
    const answer = { ok: true, page: { entries: [], hasMore: false, recovered: false, lastSaveFailed: false } }
    ipc.invoke.mockResolvedValue(answer)

    await expect(createBridge(ipc).listHistory(request)).resolves.toBe(answer)
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('history:list', request)
  })

  it.each([
    ['getHistoryEntry', 'history:get'],
    ['deleteHistoryEntry', 'history:delete'],
    ['recheckHistoryEntry', 'history:recheck']
  ] as const)('%s invokes %s with the id only', async (method, channel) => {
    const ipc = makeFakeIpc()
    const answer = { ok: true }
    ipc.invoke.mockResolvedValue(answer)

    await expect(createBridge(ipc)[method]('1765886400000-0a1b2c3d')).resolves.toBe(answer)
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith(channel, '1765886400000-0a1b2c3d')
  })

  it('clearHistory invokes history:clear with no arguments', async () => {
    const ipc = makeFakeIpc()
    ipc.invoke.mockResolvedValue({ ok: true })

    await expect(createBridge(ipc).clearHistory()).resolves.toEqual({ ok: true })
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('history:clear')
  })

  it('onHistoryChanged subscribes to history:changed and passes only the payload', () => {
    const ipc = makeFakeIpc()
    const listener = vi.fn()
    createBridge(ipc).onHistoryChanged(listener)

    expect(ipc.on).toHaveBeenCalledTimes(1)
    expect(ipc.on).toHaveBeenCalledWith('history:changed', expect.any(Function))
    const payload = { kind: 'added' }
    ipc.on.mock.calls[0][1]({ sender: 'electron-event' }, payload)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith(payload)
    expect(ipc.invoke).not.toHaveBeenCalled()
  })

  it('onCheckStarted subscribes to check:started and passes only the payload', () => {
    const ipc = makeFakeIpc()
    const listener = vi.fn()
    createBridge(ipc).onCheckStarted(listener)

    expect(ipc.on).toHaveBeenCalledTimes(1)
    expect(ipc.on).toHaveBeenCalledWith('check:started', expect.any(Function))
    const payload = { checkId: 'c1', claim: 'Water boils.', startedAt: '2026-01-01T00:00:00.000Z' }
    ipc.on.mock.calls[0][1]({ sender: 'electron-event' }, payload)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith(payload)
    expect(ipc.invoke).not.toHaveBeenCalled()
  })

  it('onCheckFinished subscribes to check:finished and passes only the payload', () => {
    const ipc = makeFakeIpc()
    const listener = vi.fn()
    createBridge(ipc).onCheckFinished(listener)

    expect(ipc.on).toHaveBeenCalledTimes(1)
    expect(ipc.on).toHaveBeenCalledWith('check:finished', expect.any(Function))
    const payload = { checkId: 'c1', status: 'no-results', rating: null }
    ipc.on.mock.calls[0][1]({ sender: 'electron-event' }, payload)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith(payload)
    expect(ipc.invoke).not.toHaveBeenCalled()
  })

  it('onCheckProgress subscribes to check:progress and passes only the payload', () => {
    const ipc = makeFakeIpc()
    const listener = vi.fn()
    createBridge(ipc).onCheckProgress(listener)

    expect(ipc.on).toHaveBeenCalledTimes(1)
    expect(ipc.on).toHaveBeenCalledWith('check:progress', expect.any(Function))
    const payload = { checkId: 'c1', stage: 'searching' }
    ipc.on.mock.calls[0][1]({ sender: 'electron-event' }, payload)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith(payload)
    expect(ipc.invoke).not.toHaveBeenCalled()
  })

  it('cancelCheck invokes check:cancel with the id of the check it was shown for', async () => {
    const ipc = makeFakeIpc()
    ipc.invoke.mockResolvedValue(undefined)

    await expect(createBridge(ipc).cancelCheck('check-7')).resolves.toBeUndefined()
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    expect(ipc.invoke).toHaveBeenCalledWith('check:cancel', 'check-7')
  })

  it.each([
    ['onCheckStarted', 'check:started'],
    ['onCheckProgress', 'check:progress'],
    ['onCheckFinished', 'check:finished'],
    ['onHistoryChanged', 'history:changed']
  ] as const)('the function %s returns removes the same wrapper', (method, channel) => {
    const ipc = makeFakeIpc()
    const unsubscribe = createBridge(ipc)[method](vi.fn())
    const wrapper = ipc.on.mock.calls[0][1]

    expect(ipc.removeListener).not.toHaveBeenCalled()
    unsubscribe()

    expect(ipc.removeListener).toHaveBeenCalledTimes(1)
    expect(ipc.removeListener).toHaveBeenCalledWith(channel, wrapper)
  })
})

describe('subscribe', () => {
  it('passes only the payload to the listener', () => {
    const ipc = makeFakeIpc()
    const listener = vi.fn()
    subscribe(ipc, 'demo:changed', listener)

    const wrapper = ipc.on.mock.calls[0][1]
    wrapper({ sender: 'electron-event' }, { value: 1 })

    expect(ipc.on).toHaveBeenCalledWith('demo:changed', expect.any(Function))
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith({ value: 1 })
  })

  it('unsubscribe removes the same wrapper', () => {
    const ipc = makeFakeIpc()
    const unsubscribe = subscribe(ipc, 'demo:changed', vi.fn())
    const wrapper = ipc.on.mock.calls[0][1]

    expect(ipc.removeListener).not.toHaveBeenCalled()
    unsubscribe()

    expect(ipc.removeListener).toHaveBeenCalledTimes(1)
    expect(ipc.removeListener).toHaveBeenCalledWith('demo:changed', wrapper)
  })
})
