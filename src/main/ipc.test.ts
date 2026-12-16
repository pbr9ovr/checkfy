import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'

const fakes = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
  handle: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => Promise<unknown>) => {
      fakes.handle(channel)
      fakes.handlers.set(channel, listener)
    }
  }
}))

vi.mock('./renderer-target', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./renderer-target')>()),
  getRendererTarget: () => ({ kind: 'file', path: 'C:/app/out/renderer/index.html' })
}))

import { handleInvoke, sendEvent, UNTRUSTED_SENDER_MESSAGE } from './ipc'

const trustedUrl = 'file:///C:/app/out/renderer/index.html#shell'

beforeEach(() => {
  fakes.handlers.clear()
  fakes.handle.mockClear()
})

describe('handleInvoke', () => {
  it('gives a trusted sender the handler result', async () => {
    const handler = vi.fn(() => ({ name: 'CHECKFY', version: '1.2.3' }))
    handleInvoke('app:get-info', handler)

    const listener = fakes.handlers.get('app:get-info')!
    const result = await listener({ senderFrame: { url: trustedUrl } })

    expect(fakes.handle).toHaveBeenCalledWith('app:get-info')
    expect(result).toEqual({ name: 'CHECKFY', version: '1.2.3' })
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('awaits an async handler', async () => {
    handleInvoke('app:get-info', async () => ({ name: 'CHECKFY', version: '2.0.0' }))

    const result = await fakes.handlers.get('app:get-info')!({ senderFrame: { url: trustedUrl } })

    expect(result).toEqual({ name: 'CHECKFY', version: '2.0.0' })
  })

  it('rejects an untrusted sender and does not call the handler', async () => {
    const handler = vi.fn()
    handleInvoke('app:get-info', handler)

    const listener = fakes.handlers.get('app:get-info')!

    await expect(listener({ senderFrame: { url: 'https://example.com/' } })).rejects.toThrow(
      UNTRUSTED_SENDER_MESSAGE
    )
    expect(handler).not.toHaveBeenCalled()
  })

  it('rejects a missing senderFrame', async () => {
    const handler = vi.fn()
    handleInvoke('app:get-info', handler)

    const listener = fakes.handlers.get('app:get-info')!

    await expect(listener({ senderFrame: null })).rejects.toThrow(UNTRUSTED_SENDER_MESSAGE)
    await expect(listener({})).rejects.toThrow(UNTRUSTED_SENDER_MESSAGE)
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('sendEvent', () => {
  // The test uses a made-up channel, so the channel and payload types are cast.
  const send = sendEvent as unknown as (
    contents: WebContents,
    channel: string,
    payload: unknown
  ) => void

  it('forwards the channel and payload', () => {
    const contents = { isDestroyed: () => false, send: vi.fn() }

    send(contents as unknown as WebContents, 'demo:event', { n: 1 })

    expect(contents.send).toHaveBeenCalledWith('demo:event', { n: 1 })
  })

  it('skips destroyed contents', () => {
    const contents = { isDestroyed: () => true, send: vi.fn() }

    send(contents as unknown as WebContents, 'demo:event', { n: 1 })

    expect(contents.send).not.toHaveBeenCalled()
  })
})
