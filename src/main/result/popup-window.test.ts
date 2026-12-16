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
  POPUP_WINDOW_MARGIN,
  POPUP_WINDOW_SIZE,
  bottomRightBounds,
  createPopupWindow
} from './popup-window'

const workArea = { x: 0, y: 0, width: 1920, height: 1040 }
const idleState: ResultState = { phase: 'idle' }

function makeController() {
  const getState = vi.fn((): ResultState => idleState)
  const openAnalysis = vi.fn((): OpenAnalysisResult => ({ ok: true }))
  const getWorkArea = vi.fn(() => workArea)
  const controller = createPopupWindow({ getState, openAnalysis, workArea: getWorkArea })
  return { controller, getState, openAnalysis, getWorkArea }
}

const lastWindow = () => fakes.state.created[fakes.state.created.length - 1]!
const nextTick = () => new Promise<void>((resolve) => setImmediate(resolve))

beforeEach(() => {
  fakes.state.created.length = 0
  fakes.state.options.length = 0
  fakes.state.handlers.clear()
  fakes.state.handledContents.length = 0
})

describe('bottomRightBounds', () => {
  it('puts the window at the bottom right of the work area with the margin', () => {
    expect(POPUP_WINDOW_SIZE).toEqual({ width: 380, height: 300 })
    expect(POPUP_WINDOW_MARGIN).toBe(16)

    expect(bottomRightBounds(workArea, POPUP_WINDOW_SIZE, POPUP_WINDOW_MARGIN)).toEqual({
      x: 1524,
      y: 724,
      width: 380,
      height: 300
    })
  })

  it('works on a second display with a negative origin and clamps to a small work area', () => {
    expect(
      bottomRightBounds({ x: -1920, y: -200, width: 1920, height: 1040 }, POPUP_WINDOW_SIZE, POPUP_WINDOW_MARGIN)
    ).toEqual({ x: -396, y: 524, width: 380, height: 300 })

    expect(
      bottomRightBounds({ x: 100, y: 50, width: 300, height: 200 }, POPUP_WINDOW_SIZE, POPUP_WINDOW_MARGIN)
    ).toEqual({ x: 100, y: 50, width: 300, height: 200 })

    // A work area barely larger than the window: the margin may not push it past the work area's top left.
    expect(
      bottomRightBounds({ x: 10, y: 20, width: 385, height: 310 }, POPUP_WINDOW_SIZE, POPUP_WINDOW_MARGIN)
    ).toEqual({ x: 10, y: 20, width: 380, height: 300 })
  })
})

describe('createPopupWindow', () => {
  it('show creates a hidden frameless always-on-top result-popup window with the fixed options and calls showInactive on ready-to-show', () => {
    const { controller, getWorkArea } = makeController()

    controller.show()

    expect(getWorkArea).toHaveBeenCalledTimes(1)
    expect(fakes.state.options).toHaveLength(1)
    expect(fakes.state.options[0]).toEqual({
      view: 'result-popup',
      ...bottomRightBounds(workArea, POPUP_WINDOW_SIZE, POPUP_WINDOW_MARGIN),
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
    // The popup stays focusable, so a keyboard user can reach it.
    expect(fakes.state.options[0]).not.toHaveProperty('focusable')

    const window = lastWindow()
    expect(window.showInactive).not.toHaveBeenCalled()
    expect(controller.isOpen()).toBe(true)
    window.emit('ready-to-show')

    expect(window.showInactive).toHaveBeenCalledTimes(1)
    expect(window.show).not.toHaveBeenCalled()
    expect(window.focus).not.toHaveBeenCalled()
  })

  it('excludes the popup from screen capture before it is shown', () => {
    const { controller } = makeController()

    controller.show()
    const window = lastWindow()
    window.emit('ready-to-show')

    expect(window.setContentProtection).toHaveBeenCalledTimes(1)
    expect(window.calls).toEqual(['setContentProtection(true)', 'showInactive'])
  })

  it('registers result:get-state and result:open-analysis on its own webContents, returning the deps answers', () => {
    const { controller, getState, openAnalysis } = makeController()
    controller.show()

    expect([...fakes.state.handlers.keys()].sort()).toEqual(['result:get-state', 'result:open-analysis'])
    expect(fakes.state.handledContents).toHaveLength(2)
    expect(fakes.state.handledContents.every((contents) => contents === lastWindow().webContents)).toBe(true)

    expect(fakes.state.handlers.get('result:get-state')!()).toBe(idleState)
    expect(getState).toHaveBeenCalledTimes(1)

    const noResult: OpenAnalysisResult = { ok: false, reason: 'no-result' }
    openAnalysis.mockReturnValueOnce(noResult)
    expect(fakes.state.handlers.get('result:open-analysis')!()).toBe(noResult)
    expect(openAnalysis).toHaveBeenCalledTimes(1)
  })

  it('show while a popup is open replaces it', async () => {
    const { controller } = makeController()
    controller.show()
    const first = lastWindow()
    first.emit('ready-to-show')

    controller.show()
    const second = lastWindow()

    expect(second).not.toBe(first)
    expect(fakes.state.created).toHaveLength(2)
    expect(controller.isOpen()).toBe(true)
    // The old window is destroyed a tick later; the new one stays.
    expect(first.destroy).not.toHaveBeenCalled()
    await nextTick()
    expect(first.destroy).toHaveBeenCalledTimes(1)
    expect(second.destroy).not.toHaveBeenCalled()
    expect(controller.isOpen()).toBe(true)
  })

  it('reads the work area on each show', () => {
    const { controller, getWorkArea } = makeController()
    const otherDisplay = { x: 1920, y: 0, width: 1280, height: 720 }

    controller.show()
    getWorkArea.mockReturnValueOnce(otherDisplay)
    controller.show()

    expect(getWorkArea).toHaveBeenCalledTimes(2)
    expect(fakes.state.options[1]).toMatchObject(
      bottomRightBounds(otherDisplay, POPUP_WINDOW_SIZE, POPUP_WINDOW_MARGIN)
    )
    expect(fakes.state.options[1]).toMatchObject({ x: 2804, y: 404 })
  })

  it('close forgets at once and destroys on setImmediate; a user-closed popup is forgotten; a stale closed event leaves the new one', async () => {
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
    await nextTick()
    expect(first.destroy).toHaveBeenCalledTimes(1)
    expect(second.destroy).not.toHaveBeenCalled()

    // The window closes itself (the user, or the renderer's own close): it is forgotten.
    second.emit('closed')
    expect(controller.isOpen()).toBe(false)

    // An old window's late closed event does not forget the current one.
    controller.show()
    const third = lastWindow()
    controller.show()
    const fourth = lastWindow()
    third.emit('closed')
    expect(controller.isOpen()).toBe(true)
    await nextTick()
    expect(fourth.destroy).not.toHaveBeenCalled()
  })

  it('close does nothing with no window and skips an already destroyed window', async () => {
    const { controller } = makeController()
    controller.close()
    expect(controller.isOpen()).toBe(false)

    controller.show()
    const window = lastWindow()
    controller.close()
    window.destroyed = true
    await nextTick()

    expect(window.destroy).not.toHaveBeenCalled()
  })

  it('isOpen is false once the window is destroyed under it', () => {
    const { controller } = makeController()
    controller.show()
    lastWindow().destroyed = true

    expect(controller.isOpen()).toBe(false)
  })
})
