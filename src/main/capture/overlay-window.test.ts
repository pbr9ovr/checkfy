import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaptureFrameResult, RegionSelection, SubmitRegionResult } from '../../shared/capture'
import type { DisplayLike } from './frames'

const fakes = vi.hoisted(() => {
  type Bounds = { x: number; y: number; width: number; height: number }

  const state = {
    created: [] as FakeWindow[],
    options: [] as Record<string, unknown>[],
    handlers: new Map<string, (...args: unknown[]) => unknown>(),
    handledContents: [] as unknown[],
    // What `getBounds()` reports for the next window; defaults to the requested bounds.
    actualBounds: undefined as Bounds | undefined
  }

  class FakeWindow {
    calls: string[] = []
    destroyed = false
    destroy = vi.fn(() => {
      this.calls.push('destroy')
      this.destroyed = true
    })
    isDestroyed = vi.fn(() => this.destroyed)
    setAlwaysOnTop = vi.fn((flag: boolean, level?: string) => {
      this.calls.push(`setAlwaysOnTop:${flag}:${level}`)
    })
    setBounds = vi.fn((bounds: Bounds) => {
      this.calls.push(`setBounds:${bounds.x},${bounds.y},${bounds.width},${bounds.height}`)
    })
    show = vi.fn(() => {
      this.calls.push('show')
    })
    focus = vi.fn(() => {
      this.calls.push('focus')
    })
    private contentsListeners = new Map<string, Array<(...args: unknown[]) => void>>()
    webContents = {
      ipc: { handle: vi.fn() },
      on: (event: string, listener: (...args: unknown[]) => void) => {
        this.contentsListeners.set(event, [...(this.contentsListeners.get(event) ?? []), listener])
      }
    }
    private listeners = new Map<string, Array<() => void>>()

    constructor(readonly requested: Bounds) {}

    getBounds(): Bounds {
      return state.actualBounds ?? this.requested
    }

    once(event: string, listener: () => void) {
      this.on(event, listener)
    }

    on(event: string, listener: () => void) {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
    }

    emit(event: string) {
      for (const listener of this.listeners.get(event) ?? []) listener()
    }

    emitContents(event: string, ...args: unknown[]) {
      for (const listener of this.contentsListeners.get(event) ?? []) listener(...args)
    }
  }

  return { state, FakeWindow }
})

vi.mock('../window', () => ({
  createSecureWindow: (options: { x: number; y: number; width: number; height: number }) => {
    const window = new fakes.FakeWindow({
      x: options.x,
      y: options.y,
      width: options.width,
      height: options.height
    })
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

import { openOverlayWindow, type OverlaySession } from './overlay-window'

const display: DisplayLike = {
  id: 7,
  bounds: { x: -1920, y: 120, width: 1920, height: 1080 },
  scaleFactor: 1.5
}

const frameResult: CaptureFrameResult = { ok: true, frame: { jpeg: new Uint8Array([1, 2, 3]) } }

function makeSession() {
  return {
    getFrame: vi.fn((): CaptureFrameResult => frameResult),
    submit: vi.fn((_selection: RegionSelection): SubmitRegionResult => ({ ok: true })),
    cancel: vi.fn((): void => undefined)
  } satisfies OverlaySession
}

const lastWindow = () => fakes.state.created[fakes.state.created.length - 1]!

beforeEach(() => {
  fakes.state.created.length = 0
  fakes.state.options.length = 0
  fakes.state.handlers.clear()
  fakes.state.handledContents.length = 0
  fakes.state.actualBounds = undefined
})

describe('openOverlayWindow', () => {
  it('creates a frameless capture window on the display bounds', () => {
    const handle = openOverlayWindow(display, makeSession(), { focus: true })

    expect(handle.displayId).toBe(7)
    expect(fakes.state.options).toHaveLength(1)
    expect(fakes.state.options[0]).toMatchObject({
      view: 'capture',
      x: -1920,
      y: 120,
      width: 1920,
      height: 1080,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      thickFrame: false,
      showWhenReady: false
    })
  })

  it('registers capture:get-frame, capture:submit-region and capture:cancel on that window', () => {
    const session = makeSession()
    openOverlayWindow(display, session, { focus: true })

    expect([...fakes.state.handlers.keys()].sort()).toEqual([
      'capture:cancel',
      'capture:get-frame',
      'capture:submit-region'
    ])
    expect(fakes.state.handledContents.every((contents) => contents === lastWindow().webContents)).toBe(true)

    expect(fakes.state.handlers.get('capture:get-frame')!()).toBe(frameResult)
    expect(session.getFrame).toHaveBeenCalledTimes(1)

    fakes.state.handlers.get('capture:cancel')!()
    expect(session.cancel).toHaveBeenCalledTimes(1)
  })

  it('submits a valid selection to the session and returns its result', () => {
    const session = makeSession()
    openOverlayWindow(display, session, { focus: true })
    const selection = { x: 10, y: 20, width: 300, height: 200, viewportWidth: 1920, viewportHeight: 1080 }

    const result = fakes.state.handlers.get('capture:submit-region')!({ ...selection, extra: 'ignored' })

    expect(result).toEqual({ ok: true })
    expect(session.submit).toHaveBeenCalledWith(selection)
  })

  it('submit-region with an invalid selection throws and does not reach the session', () => {
    const session = makeSession()
    openOverlayWindow(display, session, { focus: true })
    const submit = fakes.state.handlers.get('capture:submit-region')!

    expect(() => submit(null)).toThrow('capture:submit-region: invalid selection')
    expect(() => submit({ x: 0, y: 0, width: -5, height: 10, viewportWidth: 100, viewportHeight: 100 })).toThrow(
      'capture:submit-region: invalid selection'
    )
    expect(() => submit('nope')).toThrow('capture:submit-region: invalid selection')
    expect(session.submit).not.toHaveBeenCalled()
  })

  it('ready-to-show sets the screen-saver level, re-applies differing bounds, shows, and focuses when asked', () => {
    fakes.state.actualBounds = { x: 0, y: 0, width: 1280, height: 720 }
    openOverlayWindow(display, makeSession(), { focus: true })
    const window = lastWindow()

    expect(window.calls).toEqual([])
    window.emit('ready-to-show')

    expect(window.calls).toEqual([
      'setAlwaysOnTop:true:screen-saver',
      'setBounds:-1920,120,1920,1080',
      'show',
      'focus'
    ])
    expect(window.setBounds).toHaveBeenCalledWith(display.bounds)
  })

  it('ready-to-show does not focus when focus is not asked, and skips setBounds when bounds match', () => {
    openOverlayWindow(display, makeSession(), { focus: false })
    const window = lastWindow()

    window.emit('ready-to-show')

    expect(window.calls).toEqual(['setAlwaysOnTop:true:screen-saver', 'show'])
    expect(window.setBounds).not.toHaveBeenCalled()
    expect(window.focus).not.toHaveBeenCalled()
  })

  it('compares every bounds field before skipping setBounds', () => {
    fakes.state.actualBounds = { ...display.bounds, height: display.bounds.height - 1 }
    openOverlayWindow(display, makeSession(), { focus: false })

    lastWindow().emit('ready-to-show')

    expect(lastWindow().setBounds).toHaveBeenCalledTimes(1)
  })

  it('close destroys once; onClosed fires on closed', () => {
    const handle = openOverlayWindow(display, makeSession(), { focus: true })
    const window = lastWindow()
    const first = vi.fn()
    const second = vi.fn()
    handle.onClosed(first)
    handle.onClosed(second)

    expect(first).not.toHaveBeenCalled()

    handle.close()
    handle.close()
    expect(window.destroy).toHaveBeenCalledTimes(1)

    window.emit('closed')
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('close does nothing when the window is already destroyed', () => {
    const handle = openOverlayWindow(display, makeSession(), { focus: true })
    const window = lastWindow()
    window.destroyed = true

    handle.close()

    expect(window.destroy).not.toHaveBeenCalled()
  })

  it('destroys the window when its renderer process is gone, so the session can end', () => {
    openOverlayWindow(display, makeSession(), { focus: true })
    const window = lastWindow()

    window.emitContents('render-process-gone', {}, { reason: 'crashed' })

    expect(window.destroy).toHaveBeenCalledTimes(1)
  })

  it('destroys the window when the main frame fails to load, but not for a subframe', () => {
    openOverlayWindow(display, makeSession(), { focus: true })
    const window = lastWindow()

    window.emitContents('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'file:///x', false)
    expect(window.destroy).not.toHaveBeenCalled()

    window.emitContents('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'file:///x', true)
    expect(window.destroy).toHaveBeenCalledTimes(1)
  })

  it('does not destroy a window that is already destroyed when its renderer goes', () => {
    openOverlayWindow(display, makeSession(), { focus: true })
    const window = lastWindow()
    window.destroyed = true

    window.emitContents('render-process-gone', {}, { reason: 'killed' })

    expect(window.destroy).not.toHaveBeenCalled()
  })
})
