import { describe, expect, it, vi } from 'vitest'

const fakes = vi.hoisted(() => ({ handleInvoke: vi.fn() }))

vi.mock('electron', () => ({ app: { getVersion: () => '9.8.7' } }))
vi.mock('./ipc', () => ({ handleInvoke: fakes.handleInvoke }))

import { registerAppIpc } from './app-info'

describe('registerAppIpc', () => {
  it('app:get-info returns name and version', () => {
    registerAppIpc()

    expect(fakes.handleInvoke).toHaveBeenCalledTimes(1)
    const [channel, handler] = fakes.handleInvoke.mock.calls[0] as [string, () => unknown]

    expect(channel).toBe('app:get-info')
    expect(handler()).toEqual({ name: 'CHECKIFY', version: '9.8.7' })
  })
})
