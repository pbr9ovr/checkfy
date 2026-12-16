import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenAnalysisResult, ResultState } from '../../shared/result'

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
    visible = false
    destroy = vi.fn(() => {
      this.calls.push('destroy')
      this.destroyed = true
    })
    isDestroyed = vi.fn(() => this.destroyed)
    isVisible = vi.fn(() => this.visible)
    show = vi.fn(() => {
      this.calls.push('show')
    })
    focus = vi.fn(() => {
      this.calls.push('focus')
    })
    showInactive = vi.fn(() => {
      this.calls.push('showInactive')
      this.visible = true
    })
    setContentProtection = vi.fn((enable: boolean) => {
      this.calls.push(`setContentProtection(${enable})`)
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

import {
  STATUS_WINDOW_MARGIN,
  STATUS_WINDOW_SIZE,
  createStatusWindow,
  topRightBounds
} from './status-window'

const workArea = { x: 0, y: 0, width: 1920, height: 1040 }
const idleState: ResultState = { phase: 'idle' }

function makeController() {
  const getState = vi.fn((): ResultState => idleState)
  const openAnalysis = vi.fn((): OpenAnalysisResult => ({ ok: true }))
  const cancelCheck = vi.fn()
  const getWorkArea = vi.fn(() => workArea)
  const controller = createStatusWindow({ getState, openAnalysis, cancelCheck, workArea: getWorkArea })
  return { controller, getState, openAnalysis, cancelCheck, getWorkArea }
}

const lastWindow = () => fakes.state.created[fakes.state.created.length - 1]!
const nextTick = () => new Promise<void>((resolve) => setImmediate(resolve))

beforeEach(() => {
  fakes.state.created.length = 0
  fakes.state.options.length = 0
  fakes.state.handlers.clear()
  fakes.state.handledContents.length = 0
})

describe('topRightBounds', () => {
  it('puts the window at the top right of the work area with the margin', () => {
    expect(STATUS_WINDOW_SIZE).toEqual({ width: 400, height: 300 })
    expect(STATUS_WINDOW_MARGIN).toBe(16)

    expect(topRightBounds(workArea, STATUS_WINDOW_SIZE, STATUS_WINDOW_MARGIN)).toEqual({
      x: 1504,
      y: 16,
      width: 400,
      height: 300
    })
  })

  it('works on a second display and clamps to a small work area', () => {
    expect(
      topRightBounds({ x: -1920, y: 0, width: 1920, height: 1040 }, STATUS_WINDOW_SIZE, STATUS_WINDOW_MARGIN)
    ).toEqual({ x: -416, y: 16, width: 400, height: 300 })

    expect(
      topRightBounds({ x: 100, y: 50, width: 300, height: 200 }, STATUS_WINDOW_SIZE, STATUS_WINDOW_MARGIN)
    ).toEqual({ x: 100, y: 50, width: 300, height: 200 })

    // A work area barely wider than the window: the margin may not push it left of the work area.
    expect(
      topRightBounds({ x: 10, y: 20, width: 405, height: 310 }, STATUS_WINDOW_SIZE, STATUS_WINDOW_MARGIN)
    ).toEqual({ x: 10, y: 30, width: 400, height: 300 })
  })
})

describe('createStatusWindow', () => {
  it('show creates a hidden check-status window with the fixed options and calls showInactive on ready-to-show', () => {
    const { controller, getWorkArea } = makeController()

    controller.show()

    expect(getWorkArea).toHaveBeenCalledTimes(1)
    expect(fakes.state.options).toHaveLength(1)
    expect(fakes.state.options[0]).toEqual({
      view: 'check-status',
      ...topRightBounds(workArea, STATUS_WINDOW_SIZE, STATUS_WINDOW_MARGIN),
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      showWhenReady: false
    })

    const window = lastWindow()
    expect(window.showInactive).not.toHaveBeenCalled()
    window.emit('ready-to-show')

    expect(window.showInactive).toHaveBeenCalledTimes(1)
    expect(window.show).not.toHaveBeenCalled()
    expect(window.focus).not.toHaveBeenCalled()
    expect(controller.isOpen()).toBe(true)
  })

  it('excludes the window from screen capture before it is ever shown, so a later capture never includes it', () => {
    const { controller } = makeController()

    controller.show()
    const window = lastWindow()
    window.emit('ready-to-show')

    expect(window.setContentProtection).toHaveBeenCalledTimes(1)
    expect(window.setContentProtection).toHaveBeenCalledWith(true)
    expect(window.calls).toEqual(['setContentProtection(true)', 'showInactive'])
  })

  it('show reuses an open window and creates no second one', () => {
    const { controller, getWorkArea } = makeController()
    controller.show()
    const window = lastWindow()
    window.emit('ready-to-show')
    window.showInactive.mockClear()

    controller.show()
    expect(fakes.state.created).toHaveLength(1)
    expect(getWorkArea).toHaveBeenCalledTimes(1)
    expect(window.showInactive).not.toHaveBeenCalled()

    window.visible = false
    controller.show()
    expect(fakes.state.created).toHaveLength(1)
    expect(window.showInactive).toHaveBeenCalledTimes(1)
    expect(window.show).not.toHaveBeenCalled()
    expect(window.focus).not.toHaveBeenCalled()
  })

  it('registers check:cancel, result:get-state and result:open-analysis on its own webContents, returning the deps answers', () => {
    const { controller, getState, openAnalysis } = makeController()
    controller.show()

    expect([...fakes.state.handlers.keys()].sort()).toEqual([
      'check:cancel',
      'result:get-state',
      'result:open-analysis'
    ])
    expect(fakes.state.handledContents).toHaveLength(3)
    expect(fakes.state.handledContents.every((contents) => contents === lastWindow().webContents)).toBe(true)

    expect(fakes.state.handlers.get('result:get-state')!()).toBe(idleState)
    expect(getState).toHaveBeenCalledTimes(1)

    const noResult: OpenAnalysisResult = { ok: false, reason: 'no-result' }
    openAnalysis.mockReturnValueOnce(noResult)
    expect(fakes.state.handlers.get('result:open-analysis')!()).toBe(noResult)
    expect(openAnalysis).toHaveBeenCalledTimes(1)
  })

  it('check:cancel is registered on the window own contents, passes the check id to cancelCheck once and answers undefined', () => {
    const { controller, cancelCheck } = makeController()
    controller.show()
    const handler = fakes.state.handlers.get('check:cancel')!

    expect(cancelCheck).not.toHaveBeenCalled()
    // Whatever else the renderer sends along is ignored.
    expect(handler('check-7', { claim: 'x' })).toBeUndefined()

    expect(cancelCheck).toHaveBeenCalledTimes(1)
    expect(cancelCheck).toHaveBeenCalledWith('check-7')
    expect(fakes.state.handledContents).toContain(lastWindow().webContents)
  })

  it.each([[undefined], [null], [7], [{ id: 'check-7' }], [['check-7']]])(
    'check:cancel rejects %j as a check id and cancels nothing',
    (checkId) => {
      const { controller, cancelCheck } = makeController()
      controller.show()
      const handler = fakes.state.handlers.get('check:cancel')!

      expect(() => handler(checkId)).toThrow('check:cancel: invalid check id')
      expect(cancelCheck).not.toHaveBeenCalled()
    }
  )

  it('close forgets at once and destroys on setImmediate; show right after close creates a new window', async () => {
    const { controller } = makeController()
    controller.show()
    const first = lastWindow()

    controller.close()
    expect(controller.isOpen()).toBe(false)
    expect(first.destroy).not.toHaveBeenCalled()
    controller.close()

    controller.show()
    const second = lastWindow()
    expect(second).not.toBe(first)
    expect(fakes.state.created).toHaveLength(2)

    await nextTick()
    expect(first.destroy).toHaveBeenCalledTimes(1)
    expect(second.destroy).not.toHaveBeenCalled()
    expect(controller.isOpen()).toBe(true)
  })

  it('a window closed by the user is forgotten, and an old window closing leaves the new one', async () => {
    const { controller } = makeController()
    controller.show()
    const first = lastWindow()

    first.emit('closed')
    expect(controller.isOpen()).toBe(false)

    controller.show()
    const second = lastWindow()
    controller.close()
    controller.show()
    const third = lastWindow()

    second.emit('closed')
    expect(controller.isOpen()).toBe(true)

    await nextTick()
    expect(third.destroy).not.toHaveBeenCalled()
    expect(second.destroy).toHaveBeenCalledTimes(1)
  })

  it('close skips the destroy when the window is already destroyed, and does nothing with no window', async () => {
    const { controller } = makeController()
    controller.close()

    controller.show()
    const window = lastWindow()
    controller.close()
    window.destroyed = true
    await nextTick()

    expect(window.destroy).not.toHaveBeenCalled()
  })
})
