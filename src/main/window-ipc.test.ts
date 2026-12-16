import { beforeEach, describe, expect, it, vi } from 'vitest'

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
import { handleWindowInvoke, type ScopedIpcLike } from './window-ipc'

type Listener = Parameters<ScopedIpcLike['handle']>[1]

const trustedUrl = 'file:///C:/app/out/renderer/index.html#capture'

function makeContents(): { contents: { ipc: ScopedIpcLike }; handle: ReturnType<typeof vi.fn>; listeners: Map<string, Listener> } {
  const listeners = new Map<string, Listener>()
  const handle = vi.fn((channel: string, listener: Listener) => {
    listeners.set(channel, listener)
  })
  return { contents: { ipc: { handle } }, handle, listeners }
}

beforeEach(() => {
  fakes.globalHandle.mockClear()
})

describe('handleWindowInvoke', () => {
  it("registers on the window's own ipc, never on ipcMain", () => {
    const { contents, handle } = makeContents()

    handleWindowInvoke(contents, 'capture:cancel', () => undefined)

    expect(handle).toHaveBeenCalledTimes(1)
    expect(handle).toHaveBeenCalledWith('capture:cancel', expect.any(Function))
    expect(fakes.globalHandle).not.toHaveBeenCalled()
  })

  it('gives a trusted sender the handler result', async () => {
    const { contents, listeners } = makeContents()
    const handler = vi.fn(() => ({ ok: false as const, reason: 'no-session' as const }))
    handleWindowInvoke(contents, 'capture:get-frame', handler)

    const result = await listeners.get('capture:get-frame')!({ senderFrame: { url: trustedUrl } })

    expect(result).toEqual({ ok: false, reason: 'no-session' })
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('passes the renderer arguments to the handler', async () => {
    const { contents, listeners } = makeContents()
    const handler = vi.fn(() => ({ ok: true as const }))
    handleWindowInvoke(contents, 'capture:submit-region', handler)
    const selection = { x: 1, y: 2, width: 3, height: 4, viewportWidth: 100, viewportHeight: 50 }

    await listeners.get('capture:submit-region')!({ senderFrame: { url: trustedUrl } }, selection)

    expect(handler).toHaveBeenCalledWith(selection)
  })

  it('awaits an async handler', async () => {
    const { contents, listeners } = makeContents()
    handleWindowInvoke(contents, 'capture:get-frame', async () => ({
      ok: false as const,
      reason: 'no-session' as const
    }))

    const result = await listeners.get('capture:get-frame')!({ senderFrame: { url: trustedUrl } })

    expect(result).toEqual({ ok: false, reason: 'no-session' })
  })

  it('rejects an untrusted sender with UNTRUSTED_SENDER_MESSAGE and does not call the handler', async () => {
    const { contents, listeners } = makeContents()
    const handler = vi.fn()
    handleWindowInvoke(contents, 'capture:cancel', handler)

    await expect(
      listeners.get('capture:cancel')!({ senderFrame: { url: 'https://example.com/' } })
    ).rejects.toThrow(UNTRUSTED_SENDER_MESSAGE)
    expect(handler).not.toHaveBeenCalled()
  })

  it('rejects a missing senderFrame', async () => {
    const { contents, listeners } = makeContents()
    const handler = vi.fn()
    handleWindowInvoke(contents, 'capture:cancel', handler)
    const listener = listeners.get('capture:cancel')!

    await expect(listener({ senderFrame: null })).rejects.toThrow(UNTRUSTED_SENDER_MESSAGE)
    await expect(listener({})).rejects.toThrow(UNTRUSTED_SENDER_MESSAGE)
    expect(handler).not.toHaveBeenCalled()
  })
})
