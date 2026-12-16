import { describe, expect, it, vi } from 'vitest'
import {
  SHELL_HIDE_SETTLE_MS,
  createShellCapture,
  type ShellCaptureDeps,
  type ShellCaptureWindow
} from './shell-capture'

interface FakeShell extends ShellCaptureWindow {
  destroyed: boolean
  visible: boolean
  minimized: boolean
  hide: ReturnType<typeof vi.fn<() => void>>
  show: ReturnType<typeof vi.fn<() => void>>
}

function makeShell(initial: { visible?: boolean; minimized?: boolean } = {}): FakeShell {
  const shell: FakeShell = {
    destroyed: false,
    visible: initial.visible ?? true,
    minimized: initial.minimized ?? false,
    isDestroyed: () => shell.destroyed,
    isVisible: () => shell.visible,
    isMinimized: () => shell.minimized,
    hide: vi.fn(() => {
      shell.visible = false
    }),
    show: vi.fn(() => {
      shell.visible = true
    })
  }
  return shell
}

interface Harness {
  capture: ReturnType<typeof createShellCapture>
  shell: FakeShell | null
  calls: string[]
  /** What `isCapturing()` answers. A start leaves it true, like a capture whose overlays are open. */
  state: { capturing: boolean }
  startCapture: ReturnType<typeof vi.fn<() => Promise<void>>>
  wait: ReturnType<typeof vi.fn<(ms: number) => Promise<void>>>
  /** Holds `wait` open until `release()` runs. */
  gate: { release(): void }
}

function makeHarness(
  options: {
    shell?: FakeShell | null
    startCapture?: () => Promise<void>
    holdWait?: boolean
    capturesOnStart?: boolean
  } = {}
): Harness {
  const shell = options.shell === undefined ? makeShell() : options.shell
  const calls: string[] = []
  const state = { capturing: false }
  let release: () => void = () => {}

  if (shell !== null) {
    const hide = shell.hide.getMockImplementation()!
    const show = shell.show.getMockImplementation()!
    shell.hide.mockImplementation(() => {
      calls.push('hide')
      hide()
    })
    shell.show.mockImplementation(() => {
      calls.push('show')
      show()
    })
  }

  const wait = vi.fn<(ms: number) => Promise<void>>((ms) => {
    calls.push(`wait(${ms})`)
    return options.holdWait ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve()
  })
  const startCapture = vi.fn<() => Promise<void>>(async () => {
    calls.push('startCapture')
    if (options.capturesOnStart ?? true) state.capturing = true
    await options.startCapture?.()
  })
  const deps: ShellCaptureDeps = {
    startCapture,
    isCapturing: () => state.capturing,
    shellWindow: () => shell,
    wait
  }

  return {
    capture: createShellCapture(deps),
    shell,
    calls,
    state,
    startCapture,
    wait,
    gate: { release: () => release() }
  }
}

describe('shell capture', () => {
  it('a visible shell is hidden, then the capture starts after the settle time', async () => {
    const h = makeHarness()

    await h.capture.start()

    expect(SHELL_HIDE_SETTLE_MS).toBe(300)
    expect(h.calls).toEqual(['hide', 'wait(300)', 'startCapture'])
    expect(h.shell!.show).not.toHaveBeenCalled()
  })

  it.each([
    ['minimized', () => makeShell({ minimized: true })],
    ['hidden', () => makeShell({ visible: false })],
    ['missing', () => null]
  ])('a %s shell is left alone and the capture starts at once', async (_name, shell) => {
    const h = makeHarness({ shell: shell() })

    await h.capture.start()

    expect(h.calls).toEqual(['startCapture'])
    expect(h.wait).not.toHaveBeenCalled()

    h.capture.sessionEnded()
    expect(h.calls).toEqual(['startCapture'])
  })

  it('a destroyed shell is left alone and the capture starts at once', async () => {
    const shell = makeShell()
    shell.destroyed = true
    const h = makeHarness({ shell })

    await h.capture.start()

    expect(h.calls).toEqual(['startCapture'])
  })

  it('sessionEnded shows the shell that start hid, once', async () => {
    const h = makeHarness()
    await h.capture.start()
    expect(h.shell!.show).not.toHaveBeenCalled()

    h.state.capturing = false
    h.capture.sessionEnded()
    h.capture.sessionEnded()

    expect(h.shell!.show).toHaveBeenCalledTimes(1)
    expect(h.calls).toEqual(['hide', 'wait(300)', 'startCapture', 'show'])
  })

  it('sessionEnded after a shortcut capture does nothing', () => {
    const h = makeHarness()

    h.capture.sessionEnded()

    expect(h.shell!.hide).not.toHaveBeenCalled()
    expect(h.shell!.show).not.toHaveBeenCalled()
  })

  it('a session that ends while start is still in startCapture shows the shell once', async () => {
    // A failed capture ends its session before `startCapture` returns.
    let capture!: ReturnType<typeof createShellCapture>
    const h = makeHarness({
      capturesOnStart: false,
      startCapture: async () => capture.sessionEnded()
    })
    capture = h.capture

    await h.capture.start()

    expect(h.shell!.show).toHaveBeenCalledTimes(1)
  })

  it('shows the shell again when startCapture returns without a capture running', async () => {
    const h = makeHarness({ capturesOnStart: false })

    await h.capture.start()

    expect(h.calls).toEqual(['hide', 'wait(300)', 'startCapture', 'show'])
    h.capture.sessionEnded()
    expect(h.shell!.show).toHaveBeenCalledTimes(1)
  })

  it('a start while capturing does nothing', async () => {
    const h = makeHarness()
    h.state.capturing = true

    await h.capture.start()

    expect(h.calls).toEqual([])
    expect(h.startCapture).not.toHaveBeenCalled()
  })

  it('a start while an earlier start settles does nothing', async () => {
    const h = makeHarness({ holdWait: true })

    const first = h.capture.start()
    await h.capture.start()
    expect(h.calls).toEqual(['hide', 'wait(300)'])

    h.gate.release()
    await first
    expect(h.startCapture).toHaveBeenCalledTimes(1)
    expect(h.shell!.hide).toHaveBeenCalledTimes(1)
  })

  it('can start again after a start finished', async () => {
    const h = makeHarness()
    await h.capture.start()
    h.state.capturing = false
    h.capture.sessionEnded()

    await h.capture.start()

    expect(h.startCapture).toHaveBeenCalledTimes(2)
    expect(h.shell!.hide).toHaveBeenCalledTimes(2)
    expect(h.shell!.show).toHaveBeenCalledTimes(1)
  })

  it('a throwing startCapture shows the shell again and rethrows', async () => {
    const failure = new Error('capture failed')
    const h = makeHarness({
      capturesOnStart: false,
      startCapture: async () => {
        throw failure
      }
    })

    await expect(h.capture.start()).rejects.toBe(failure)

    expect(h.calls).toEqual(['hide', 'wait(300)', 'startCapture', 'show'])
    h.capture.sessionEnded()
    expect(h.shell!.show).toHaveBeenCalledTimes(1)
    // The failed start does not block the next one.
    await expect(h.capture.start()).rejects.toBe(failure)
  })

  it('a shell destroyed while hidden is not touched', async () => {
    const h = makeHarness()
    await h.capture.start()
    h.shell!.destroyed = true

    h.capture.sessionEnded()

    expect(h.shell!.show).not.toHaveBeenCalled()
  })

  it('a shell that is gone while hidden is not touched', async () => {
    const shell = makeShell()
    const current: { shell: FakeShell | null } = { shell }
    const startCapture = vi.fn(async () => undefined)
    const capture = createShellCapture({
      startCapture,
      isCapturing: () => true,
      shellWindow: () => current.shell,
      wait: () => Promise.resolve()
    })
    await capture.start()
    current.shell = null

    expect(() => capture.sessionEnded()).not.toThrow()
    expect(shell.show).not.toHaveBeenCalled()
  })
})
