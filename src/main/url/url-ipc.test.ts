import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UrlClaimResult } from '../../shared/url-claim'

const fakes = vi.hoisted(() => ({
  globalHandle: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: fakes.globalHandle
  }
}))

vi.mock('../renderer-target', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../renderer-target')>()),
  getRendererTarget: () => ({ kind: 'file', path: 'C:/app/out/renderer/index.html' })
}))

import { UNTRUSTED_SENDER_MESSAGE } from '../ipc'
import type { ScopedIpcLike } from '../window-ipc'
import { registerUrlHandlers, type UrlIpcDeps } from './url-ipc'

type Listener = Parameters<ScopedIpcLike['handle']>[1]

const trustedUrl = 'file:///C:/app/out/renderer/index.html#shell'

function makeWindow() {
  const listeners = new Map<string, Listener>()
  const handle = vi.fn((channel: string, listener: Listener) => {
    listeners.set(channel, listener)
  })
  const contents = { ipc: { handle } }

  const answer: UrlClaimResult = { ok: true, headline: 'City council approves new bike lanes', cut: false }
  const fetchClaim = vi.fn((_url: string): Promise<UrlClaimResult> => Promise.resolve(answer))
  const deps: UrlIpcDeps = { fetchClaim }

  registerUrlHandlers(contents, deps)

  /** Calls the channel the way Electron does, from the app's own page. */
  function call(...args: unknown[]): Promise<unknown> {
    const listener = listeners.get('url:fetch-claim')
    if (listener === undefined) throw new Error("No handler registered for 'url:fetch-claim'")
    return Promise.resolve(listener({ senderFrame: { url: trustedUrl } }, ...args))
  }

  return { handle, listeners, call, fetchClaim, answer }
}

beforeEach(() => {
  fakes.globalHandle.mockClear()
})

describe('URL handlers', () => {
  it('registers exactly url:fetch-claim on the window, and nothing globally', () => {
    const window = makeWindow()

    expect([...window.listeners.keys()]).toEqual(['url:fetch-claim'])
    expect(window.handle).toHaveBeenCalledTimes(1)
    expect(fakes.globalHandle).not.toHaveBeenCalled()
  })

  it("a string is passed to fetchClaim as it is and its answer returned", async () => {
    const window = makeWindow()

    await expect(window.call('  https://news.example/article  ')).resolves.toBe(window.answer)

    expect(window.fetchClaim).toHaveBeenCalledTimes(1)
    expect(window.fetchClaim).toHaveBeenCalledWith('  https://news.example/article  ')
  })

  it('passes a typed failure on as the answer', async () => {
    const window = makeWindow()
    const refused: UrlClaimResult = { ok: false, reason: 'blocked-address' }
    window.fetchClaim.mockResolvedValueOnce(refused)

    await expect(window.call('http://10.0.0.1/')).resolves.toBe(refused)
  })

  it.each([undefined, null, 1, {}, ['x']])(
    "%o throws 'url:fetch-claim: invalid url' and calls nothing",
    async (bad) => {
      const window = makeWindow()

      await expect(window.call(bad)).rejects.toThrow('url:fetch-claim: invalid url')

      expect(window.fetchClaim).not.toHaveBeenCalled()
    }
  )

  it('a call with no argument at all throws and calls nothing', async () => {
    const window = makeWindow()

    await expect(window.call()).rejects.toThrow('url:fetch-claim: invalid url')

    expect(window.fetchClaim).not.toHaveBeenCalled()
  })

  it('a sender that is not the app page is refused', async () => {
    const window = makeWindow()
    const listener = window.listeners.get('url:fetch-claim')!

    await expect(listener({ senderFrame: { url: 'https://example.com/' } }, 'https://news.example/')).rejects.toThrow(
      UNTRUSTED_SENDER_MESSAGE
    )
    await expect(listener({ senderFrame: null }, 'https://news.example/')).rejects.toThrow(UNTRUSTED_SENDER_MESSAGE)
    await expect(listener({}, 'https://news.example/')).rejects.toThrow(UNTRUSTED_SENDER_MESSAGE)

    expect(window.fetchClaim).not.toHaveBeenCalled()
  })

  it('a failure from fetchClaim is passed on to the caller', async () => {
    const window = makeWindow()
    const failure = new Error('service failed')
    window.fetchClaim.mockRejectedValueOnce(failure)

    await expect(window.call('https://news.example/')).rejects.toBe(failure)
  })
})
