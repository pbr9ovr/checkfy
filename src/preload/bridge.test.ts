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
