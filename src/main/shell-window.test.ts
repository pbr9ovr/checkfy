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

async function loadShellWindow() {
  vi.resetModules()
  return import('./shell-window')
}

beforeEach(() => {
  fakes.created.length = 0
  fakes.createSecureWindow.mockClear()
})

describe('shell window', () => {
  it('creates the shell once with SHELL_WINDOW_OPTIONS and reuses it', async () => {
    const { showShellWindow, SHELL_WINDOW_OPTIONS } = await loadShellWindow()

    const first = showShellWindow()
    const second = showShellWindow()

    expect(fakes.createSecureWindow).toHaveBeenCalledTimes(1)
    expect(fakes.createSecureWindow).toHaveBeenCalledWith(SHELL_WINDOW_OPTIONS)
    expect(SHELL_WINDOW_OPTIONS).toEqual({
      view: 'shell',
      width: 720,
      height: 480,
      minWidth: 480,
      minHeight: 320
    })
    expect(second).toBe(first)
  })

  it('restores, shows and focuses an existing shell', async () => {
    const { showShellWindow } = await loadShellWindow()
    showShellWindow()
    const existing = fakes.created[0]!
    existing.minimized = true

    const shown = showShellWindow()

    expect(shown).toBe(existing)
    expect(existing.restore).toHaveBeenCalledTimes(1)
    expect(existing.show).toHaveBeenCalledTimes(1)
    expect(existing.focus).toHaveBeenCalledTimes(1)
  })

  it('does not restore a shell that is not minimized', async () => {
    const { showShellWindow } = await loadShellWindow()
    showShellWindow()
    const existing = fakes.created[0]!

    showShellWindow()

    expect(existing.restore).not.toHaveBeenCalled()
    expect(existing.show).toHaveBeenCalledTimes(1)
    expect(existing.focus).toHaveBeenCalledTimes(1)
  })

  it('creates a new shell after the old one closed', async () => {
    const { showShellWindow } = await loadShellWindow()
    const first = showShellWindow() as unknown as InstanceType<typeof fakes.FakeWindow>
    first.destroyed = true
    first.emit('closed')

    const second = showShellWindow()

    expect(fakes.createSecureWindow).toHaveBeenCalledTimes(2)
    expect(second).not.toBe(first)
  })

  it('creates a new shell when the remembered one is destroyed without a closed event', async () => {
    const { showShellWindow } = await loadShellWindow()
    const first = showShellWindow() as unknown as InstanceType<typeof fakes.FakeWindow>
    first.destroyed = true

    const second = showShellWindow()

    expect(fakes.createSecureWindow).toHaveBeenCalledTimes(2)
    expect(second).not.toBe(first)
  })
})
