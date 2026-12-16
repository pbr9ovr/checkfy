import { beforeEach, describe, expect, it, vi } from 'vitest'

const fakes = vi.hoisted(() => {
  class FakeWindow {
    destroyed = false
    minimized = false
    restore = vi.fn(() => {
      this.minimized = false
    })
    show = vi.fn()
    focus = vi.fn()
    webContents = { ipc: { handle: vi.fn() } }
    listeners = new Map<string, () => void>()

    isDestroyed() {
      return this.destroyed
    }

    isMinimized() {
      return this.minimized
    }

    once(event: string, listener: () => void) {
      this.listeners.set(event, listener)
    }

    on(event: string, listener: () => void) {
      this.listeners.set(event, listener)
    }

    emit(event: string) {
      this.listeners.get(event)?.()
    }
  }

  const created: FakeWindow[] = []
  const createSecureWindow = vi.fn((_options: unknown) => {
    const window = new FakeWindow()
    created.push(window)
    return window
  })

  return { FakeWindow, created, createSecureWindow }
})

vi.mock('./window', () => ({ createSecureWindow: fakes.createSecureWindow }))
vi.mock('./window-ipc', () => ({ handleWindowInvoke: vi.fn() }))

type FakeWindow = InstanceType<typeof fakes.FakeWindow>

async function loadShellWindow() {
  vi.resetModules()
  return import('./shell-window')
}

beforeEach(() => {
  fakes.created.length = 0
  fakes.createSecureWindow.mockClear()
})

describe('shell window', () => {
  it('creates one window with SHELL_WINDOW_OPTIONS and calls each registrar once with its webContents', async () => {
    const { createShellWindow, SHELL_WINDOW_OPTIONS } = await loadShellWindow()
    const first = vi.fn()
    const second = vi.fn()
    const shell = createShellWindow({ registerHandlers: [first, second] })

    const opened = shell.show()
    const again = shell.show()

    expect(fakes.createSecureWindow).toHaveBeenCalledTimes(1)
    expect(fakes.createSecureWindow).toHaveBeenCalledWith(SHELL_WINDOW_OPTIONS)
    expect(SHELL_WINDOW_OPTIONS).toEqual({
      view: 'shell',
      width: 960,
      height: 640,
      minWidth: 760,
      minHeight: 520,
      frame: false
    })
    expect(again).toBe(opened)
    expect(first).toHaveBeenCalledTimes(1)
    expect(first).toHaveBeenCalledWith(fakes.created[0]!.webContents)
    expect(second).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledWith(fakes.created[0]!.webContents)
  })

  it('show on an open window restores, shows and focuses it and registers nothing again', async () => {
    const { createShellWindow } = await loadShellWindow()
    const registrar = vi.fn()
    const shell = createShellWindow({ registerHandlers: [registrar] })
    shell.show()
    const existing = fakes.created[0]!
    existing.minimized = true

    const shown = shell.show()

    expect(shown).toBe(existing)
    expect(fakes.createSecureWindow).toHaveBeenCalledTimes(1)
    expect(existing.restore).toHaveBeenCalledTimes(1)
    expect(existing.show).toHaveBeenCalledTimes(1)
    expect(existing.focus).toHaveBeenCalledTimes(1)
    expect(registrar).toHaveBeenCalledTimes(1)
  })

  it('does not restore a window that is not minimized', async () => {
    const { createShellWindow } = await loadShellWindow()
    const shell = createShellWindow({ registerHandlers: [] })
    shell.show()
    const existing = fakes.created[0]!

    shell.show()

    expect(existing.restore).not.toHaveBeenCalled()
    expect(existing.show).toHaveBeenCalledTimes(1)
    expect(existing.focus).toHaveBeenCalledTimes(1)
  })

  it('current is null before the first show and after the window closes, and never creates a window', async () => {
    const { createShellWindow } = await loadShellWindow()
    const shell = createShellWindow({ registerHandlers: [] })

    expect(shell.current()).toBeNull()
    expect(fakes.createSecureWindow).not.toHaveBeenCalled()

    const opened = shell.show()
    expect(shell.current()).toBe(opened)

    const window = fakes.created[0]!
    window.destroyed = true
    window.emit('closed')

    expect(shell.current()).toBeNull()
    expect(fakes.createSecureWindow).toHaveBeenCalledTimes(1)
  })

  it('current is null for a window destroyed without a closed event', async () => {
    const { createShellWindow } = await loadShellWindow()
    const shell = createShellWindow({ registerHandlers: [] })
    shell.show()

    fakes.created[0]!.destroyed = true

    expect(shell.current()).toBeNull()
  })

  it('a new window after close registers the handlers again', async () => {
    const { createShellWindow } = await loadShellWindow()
    const registrar = vi.fn()
    const shell = createShellWindow({ registerHandlers: [registrar] })
    const first = shell.show() as unknown as FakeWindow
    first.destroyed = true
    first.emit('closed')

    const second = shell.show() as unknown as FakeWindow

    expect(second).not.toBe(first)
    expect(fakes.createSecureWindow).toHaveBeenCalledTimes(2)
    expect(registrar).toHaveBeenCalledTimes(2)
    expect(registrar).toHaveBeenLastCalledWith(second.webContents)
  })

  it('creates a new window when the remembered one is destroyed without a closed event', async () => {
    const { createShellWindow } = await loadShellWindow()
    const registrar = vi.fn()
    const shell = createShellWindow({ registerHandlers: [registrar] })
    const first = shell.show() as unknown as FakeWindow
    first.destroyed = true

    const second = shell.show()

    expect(fakes.createSecureWindow).toHaveBeenCalledTimes(2)
    expect(second).not.toBe(first)
    expect(registrar).toHaveBeenCalledTimes(2)
  })

  it('a late closed event of an old window does not forget a newer one', async () => {
    const { createShellWindow } = await loadShellWindow()
    const shell = createShellWindow({ registerHandlers: [] })
    const first = shell.show() as unknown as FakeWindow
    first.destroyed = true
    const second = shell.show()

    first.emit('closed')

    expect(shell.current()).toBe(second)
  })

  it('two shells made from the same module keep their own window', async () => {
    const { createShellWindow } = await loadShellWindow()
    const one = createShellWindow({ registerHandlers: [] })
    const other = createShellWindow({ registerHandlers: [] })

    one.show()

    expect(other.current()).toBeNull()
  })
})
