import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenLinkResult, ResultState } from '../../shared/result'

const fakes = vi.hoisted(() => {
  const state = {
    created: [] as FakeWindow[],
    options: [] as Record<string, unknown>[],
    handlers: new Map<string, (...args: unknown[]) => unknown>(),
    handledContents: [] as unknown[]
  }

  class FakeWindow {
    calls: string[] = []
    destroyed = false
    destroy = vi.fn(() => {
      this.calls.push('destroy')
      this.destroyed = true
    })
    isDestroyed = vi.fn(() => this.destroyed)
    isMinimized = vi.fn(() => false)
    restore = vi.fn(() => {
      this.calls.push('restore')
    })
    show = vi.fn(() => {
      this.calls.push('show')
    })
    focus = vi.fn(() => {
      this.calls.push('focus')
    })
    webContents = { ipc: { handle: vi.fn() } }
    private listeners = new Map<string, Array<() => void>>()

    once(event: string, listener: () => void) {
      this.on(event, listener)
    }

    on(event: string, listener: () => void) {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
    }

    emit(event: string) {
      for (const listener of this.listeners.get(event) ?? []) listener()
    }
  }

  return { state, FakeWindow }
})

vi.mock('../window', () => ({
  createSecureWindow: (options: Record<string, unknown>) => {
    const window = new fakes.FakeWindow()
    fakes.state.created.push(window)
    fakes.state.options.push(options)
    return window
  }
}))

vi.mock('../window-ipc', () => ({
  handleWindowInvoke: (
    contents: unknown,
    channel: string,
    handler: (...args: unknown[]) => unknown
  ) => {
    fakes.state.handledContents.push(contents)
    fakes.state.handlers.set(channel, handler)
  }
}))

import { ANALYSIS_WINDOW_OPTIONS, createAnalysisWindow } from './analysis-window'
import { makeCheckResult } from './result-fixtures'

const finishedState: ResultState = { phase: 'finished', result: makeCheckResult() }

function makeController() {
  const getState = vi.fn((): ResultState => finishedState)
  const openLink = vi.fn(async (_url: string): Promise<OpenLinkResult> => ({ ok: true }))
  const controller = createAnalysisWindow({ getState, openLink })
  return { controller, getState, openLink }
}

const lastWindow = () => fakes.state.created[fakes.state.created.length - 1]!
const nextTick = () => new Promise<void>((resolve) => setImmediate(resolve))

beforeEach(() => {
  fakes.state.created.length = 0
  fakes.state.options.length = 0
  fakes.state.handlers.clear()
  fakes.state.handledContents.length = 0
})

describe('createAnalysisWindow', () => {
  it('open creates a window with ANALYSIS_WINDOW_OPTIONS', () => {
    const { controller } = makeController()

    expect(controller.isOpen()).toBe(false)
    controller.open()

    expect(ANALYSIS_WINDOW_OPTIONS).toEqual({
      view: 'analysis',
      width: 760,
      height: 680,
      minWidth: 520,
      minHeight: 420
    })
    expect(fakes.state.options).toHaveLength(1)
    expect(fakes.state.options[0]).toEqual(ANALYSIS_WINDOW_OPTIONS)
    expect(controller.isOpen()).toBe(true)
  })

  it('open restores, shows and focuses an open window instead of creating another', () => {
    const { controller } = makeController()
    controller.open()
    const window = lastWindow()

    controller.open()
    expect(fakes.state.created).toHaveLength(1)
    expect(window.calls).toEqual(['show', 'focus'])

    window.calls.length = 0
    window.isMinimized.mockReturnValue(true)
    controller.open()

    expect(fakes.state.created).toHaveLength(1)
    expect(window.calls).toEqual(['restore', 'show', 'focus'])
  })

  it('registers result:get-state, result:open-link and window:close on its own webContents', () => {
    const { controller, getState } = makeController()
    controller.open()

    expect([...fakes.state.handlers.keys()].sort()).toEqual([
      'result:get-state',
      'result:open-link',
      'window:close'
    ])
    expect(fakes.state.handledContents).toHaveLength(3)
    expect(fakes.state.handledContents.every((contents) => contents === lastWindow().webContents)).toBe(true)

    expect(fakes.state.handlers.get('result:get-state')!()).toBe(finishedState)
    expect(getState).toHaveBeenCalledTimes(1)
  })

  it("result:open-link passes a string to openLink and throws 'result:open-link: invalid url' otherwise", async () => {
    const { controller, openLink } = makeController()
    controller.open()
    const handler = fakes.state.handlers.get('result:open-link')!

    expect(() => handler(42)).toThrow('result:open-link: invalid url')
    expect(() => handler(undefined)).toThrow('result:open-link: invalid url')
    expect(() => handler({ url: 'https://example.org/r1' })).toThrow('result:open-link: invalid url')
    expect(openLink).not.toHaveBeenCalled()

    await expect(handler('https://example.org/r1')).resolves.toEqual({ ok: true })
    expect(openLink).toHaveBeenCalledTimes(1)
    expect(openLink).toHaveBeenCalledWith('https://example.org/r1')
  })

  it('close destroys on setImmediate; a window closed by the user is forgotten', async () => {
    const { controller } = makeController()
    controller.open()
    const first = lastWindow()

    controller.close()
    expect(controller.isOpen()).toBe(false)
    expect(first.destroy).not.toHaveBeenCalled()
    controller.close()

    await nextTick()
    expect(first.destroy).toHaveBeenCalledTimes(1)

    controller.open()
    const second = lastWindow()
    expect(second).not.toBe(first)
    expect(controller.isOpen()).toBe(true)

    second.emit('closed')
    expect(controller.isOpen()).toBe(false)
    controller.close()
    await nextTick()
    expect(second.destroy).not.toHaveBeenCalled()

    controller.open()
    expect(fakes.state.created).toHaveLength(3)
  })

  it('a stale closed event of an old window does not forget the new one', async () => {
    const { controller } = makeController()
    controller.open()
    const first = lastWindow()
    controller.close()
    controller.open()
    const second = lastWindow()

    first.emit('closed')

    expect(controller.isOpen()).toBe(true)
    controller.open()
    expect(fakes.state.created).toHaveLength(2)
    expect(second.calls).toEqual(['show', 'focus'])
    await nextTick()
  })

  it('close skips the destroy when the window is already destroyed', async () => {
    const { controller } = makeController()
    controller.open()
    const window = lastWindow()

    controller.close()
    window.destroyed = true
    await nextTick()

    expect(window.destroy).not.toHaveBeenCalled()
  })

  it('isOpen is false once the remembered window is destroyed', () => {
    const { controller } = makeController()
    controller.open()

    lastWindow().destroyed = true

    expect(controller.isOpen()).toBe(false)
  })
})
