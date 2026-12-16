import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CroppedCapture, RegionSelection } from '../../shared/capture'
import { createCaptureController, type CaptureControllerDeps } from './capture-controller'
import { cropFrame, type DisplayFrame, type DisplayLike, type NativeImageLike } from './frames'
import type { OverlayHandle, OverlaySession } from './overlay-window'

// The controller crops through `cropFrame`; mocking the module keeps `electron` unloaded.
vi.mock('./frames', () => ({ cropFrame: vi.fn() }))

const selection: RegionSelection = {
  x: 10,
  y: 20,
  width: 100,
  height: 50,
  viewportWidth: 1920,
  viewportHeight: 1080
}

const capture: CroppedCapture = { png: Uint8Array.of(1, 2, 3), width: 100, height: 50 }

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

interface FakeFrame extends DisplayFrame {
  toJPEG: ReturnType<typeof vi.fn<(quality: number) => Uint8Array>>
}

function fakeFrame(id: number): FakeFrame {
  const toJPEG = vi.fn<(quality: number) => Uint8Array>(() => Uint8Array.of(id, id))
  const image: NativeImageLike = {
    isEmpty: () => false,
    getSize: () => ({ width: 1920, height: 1080 }),
    crop() {
      throw new Error('the controller crops through cropFrame')
    },
    toPNG: () => Uint8Array.of(),
    toJPEG
  }
  const display: DisplayLike = { id, bounds: { x: (id - 1) * 1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }
  return { display, image, toJPEG }
}

interface FakeOverlay extends OverlayHandle {
  session: OverlaySession
  focus: boolean
  closeCalls: number
  fireClosed(): void
}

interface Harness {
  controller: ReturnType<typeof createCaptureController>
  deps: CaptureControllerDeps
  frames: FakeFrame[]
  overlays: FakeOverlay[]
  watchers: Array<() => void>
  unwatch: ReturnType<typeof vi.fn>
  captureFrames: ReturnType<typeof vi.fn<CaptureControllerDeps['captureFrames']>>
  openOverlay: ReturnType<typeof vi.fn<CaptureControllerDeps['openOverlay']>>
  onRegionCaptured: ReturnType<typeof vi.fn<CaptureControllerDeps['onRegionCaptured']>>
  showCaptureError: ReturnType<typeof vi.fn<CaptureControllerDeps['showCaptureError']>>
}

function makeHarness(options: { focusDisplayId?: number; onSessionEnd?: () => void } = {}): Harness {
  const frames = [fakeFrame(1), fakeFrame(2)]
  const overlays: FakeOverlay[] = []
  const watchers: Array<() => void> = []
  const unwatch = vi.fn()

  const captureFrames = vi.fn<CaptureControllerDeps['captureFrames']>(async () => ({
    frames,
    focusDisplayId: options.focusDisplayId ?? 2
  }))
  const openOverlay = vi.fn<CaptureControllerDeps['openOverlay']>((display, session, openOptions) => {
    const listeners: Array<() => void> = []
    const overlay: FakeOverlay = {
      displayId: display.id,
      session,
      focus: openOptions.focus,
      closeCalls: 0,
      close() {
        overlay.closeCalls += 1
      },
      onClosed(listener) {
        listeners.push(listener)
      },
      fireClosed() {
        for (const listener of listeners) listener()
      }
    }
    overlays.push(overlay)
    return overlay
  })
  const onRegionCaptured = vi.fn<CaptureControllerDeps['onRegionCaptured']>()
  const showCaptureError = vi.fn<CaptureControllerDeps['showCaptureError']>()
  const deps: CaptureControllerDeps = {
    captureFrames,
    openOverlay,
    onRegionCaptured,
    showCaptureError,
    watchDisplays(onChange) {
      watchers.push(onChange)
      return unwatch
    },
    // Left out unless asked for, so every other case runs without the hook.
    ...(options.onSessionEnd ? { onSessionEnd: options.onSessionEnd } : {})
  }

  return {
    controller: createCaptureController(deps),
    deps,
    frames,
    overlays,
    watchers,
    unwatch,
    captureFrames,
    openOverlay,
    onRegionCaptured,
    showCaptureError
  }
}

let consoleError: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.mocked(cropFrame).mockReset()
  vi.mocked(cropFrame).mockReturnValue(capture)
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  consoleError.mockRestore()
})

describe('capture controller', () => {
  it('start opens one overlay per frame and focuses the cursor display only', async () => {
    const h = makeHarness({ focusDisplayId: 2 })

    await h.controller.start()

    expect(h.openOverlay).toHaveBeenCalledTimes(2)
    expect(h.openOverlay.mock.calls.map(([display]) => display)).toEqual(h.frames.map((f) => f.display))
    expect(h.overlays.map((overlay) => [overlay.displayId, overlay.focus])).toEqual([
      [1, false],
      [2, true]
    ])
    expect(h.watchers).toHaveLength(1)
    expect(h.controller.isActive()).toBe(true)
    expect(h.onRegionCaptured).not.toHaveBeenCalled()
  })

  it('start while starting or active opens nothing new', async () => {
    const h = makeHarness()

    const first = h.controller.start()
    expect(h.controller.isActive()).toBe(true)
    await h.controller.start()
    await first
    await h.controller.start()

    expect(h.captureFrames).toHaveBeenCalledTimes(1)
    expect(h.openOverlay).toHaveBeenCalledTimes(2)
    expect(h.watchers).toHaveLength(1)
  })

  it('getFrame returns that display\'s JPEG, encoded once', async () => {
    const h = makeHarness()
    await h.controller.start()

    const [first, second] = h.overlays
    expect(second.session.getFrame()).toEqual({ ok: true, frame: { jpeg: Uint8Array.of(2, 2) } })
    expect(second.session.getFrame()).toEqual({ ok: true, frame: { jpeg: Uint8Array.of(2, 2) } })
    expect(first.session.getFrame()).toEqual({ ok: true, frame: { jpeg: Uint8Array.of(1, 1) } })

    expect(h.frames[1].toJPEG).toHaveBeenCalledTimes(1)
    expect(h.frames[1].toJPEG).toHaveBeenCalledWith(90)
    expect(h.frames[0].toJPEG).toHaveBeenCalledTimes(1)
  })

  it('submit crops that display\'s frame, closes every overlay and hands off exactly once', async () => {
    const h = makeHarness()
    await h.controller.start()

    expect(h.overlays[1].session.submit(selection)).toEqual({ ok: true })

    expect(cropFrame).toHaveBeenCalledTimes(1)
    expect(cropFrame).toHaveBeenCalledWith(h.frames[1].image, selection)
    // The reply goes out first: nothing is closed or handed off until the next turn.
    expect(h.overlays.map((overlay) => overlay.closeCalls)).toEqual([0, 0])
    expect(h.onRegionCaptured).not.toHaveBeenCalled()

    await flush()

    expect(h.overlays.map((overlay) => overlay.closeCalls)).toEqual([1, 1])
    expect(h.unwatch).toHaveBeenCalledTimes(1)
    expect(h.onRegionCaptured).toHaveBeenCalledTimes(1)
    expect(h.controller.isActive()).toBe(false)

    expect(h.overlays[0].session.submit(selection)).toEqual({ ok: false, reason: 'no-session' })
    await flush()
    expect(h.onRegionCaptured).toHaveBeenCalledTimes(1)
  })

  it('a second submit before the deferred hand-off answers no-session and hands off once', async () => {
    const h = makeHarness()
    await h.controller.start()

    expect(h.overlays[0].session.submit(selection)).toEqual({ ok: true })
    expect(h.overlays[1].session.submit(selection)).toEqual({ ok: false, reason: 'no-session' })
    await flush()

    expect(h.onRegionCaptured).toHaveBeenCalledTimes(1)
  })

  it('the hand-off receives the CroppedCapture from cropFrame', async () => {
    const h = makeHarness()
    await h.controller.start()

    h.overlays[0].session.submit(selection)
    await flush()

    expect(h.onRegionCaptured.mock.calls[0][0]).toBe(capture)
  })

  it('too-small keeps the session open and hands off nothing', async () => {
    const h = makeHarness()
    await h.controller.start()
    vi.mocked(cropFrame).mockReturnValueOnce(null)

    expect(h.overlays[0].session.submit(selection)).toEqual({ ok: false, reason: 'too-small' })
    await flush()

    expect(h.overlays.map((overlay) => overlay.closeCalls)).toEqual([0, 0])
    expect(h.onRegionCaptured).not.toHaveBeenCalled()
    expect(h.controller.isActive()).toBe(true)

    expect(h.overlays[0].session.submit(selection)).toEqual({ ok: true })
    await flush()
    expect(h.onRegionCaptured).toHaveBeenCalledTimes(1)
  })

  it('cancel closes every overlay and never hands off', async () => {
    const h = makeHarness()
    await h.controller.start()

    h.controller.cancel()
    await flush()

    expect(h.overlays.map((overlay) => overlay.closeCalls)).toEqual([1, 1])
    expect(h.unwatch).toHaveBeenCalledTimes(1)
    expect(h.controller.isActive()).toBe(false)
    expect(h.onRegionCaptured).not.toHaveBeenCalled()
    expect(cropFrame).not.toHaveBeenCalled()
  })

  it('an overlay asking to cancel ends the session the same way', async () => {
    const h = makeHarness()
    await h.controller.start()

    h.overlays[1].session.cancel()
    await flush()

    expect(h.overlays.map((overlay) => overlay.closeCalls)).toEqual([1, 1])
    expect(h.controller.isActive()).toBe(false)
    expect(h.onRegionCaptured).not.toHaveBeenCalled()
  })

  it('cancel is a no-op when idle', async () => {
    const h = makeHarness()

    h.controller.cancel()

    expect(h.controller.isActive()).toBe(false)
    expect(h.unwatch).not.toHaveBeenCalled()
  })

  it('closing one overlay cancels the session', async () => {
    const h = makeHarness()
    await h.controller.start()

    h.overlays[0].fireClosed()
    // Windows reports the closes that the teardown itself caused; they change nothing.
    h.overlays[0].fireClosed()
    h.overlays[1].fireClosed()
    await flush()

    expect(h.overlays.map((overlay) => overlay.closeCalls)).toEqual([1, 1])
    expect(h.unwatch).toHaveBeenCalledTimes(1)
    expect(h.controller.isActive()).toBe(false)
    expect(h.onRegionCaptured).not.toHaveBeenCalled()
  })

  it('a stale closed event from an old session never cancels a newer one', async () => {
    const h = makeHarness()
    await h.controller.start()
    const oldOverlays = [...h.overlays]
    h.controller.cancel()

    await h.controller.start()
    expect(h.overlays).toHaveLength(4)
    for (const stale of oldOverlays) stale.fireClosed()
    await flush()

    expect(h.controller.isActive()).toBe(true)
    expect(h.overlays.slice(2).map((overlay) => overlay.closeCalls)).toEqual([0, 0])
    expect(h.overlays[2].session.getFrame().ok).toBe(true)
  })

  it('a display change cancels the session', async () => {
    const h = makeHarness()
    await h.controller.start()

    h.watchers[0]()
    await flush()

    expect(h.overlays.map((overlay) => overlay.closeCalls)).toEqual([1, 1])
    expect(h.unwatch).toHaveBeenCalledTimes(1)
    expect(h.controller.isActive()).toBe(false)
    expect(h.onRegionCaptured).not.toHaveBeenCalled()
  })

  it('a capture failure shows the error and opens no overlay', async () => {
    const h = makeHarness()
    const failure = new Error('capture failed')
    h.captureFrames.mockRejectedValueOnce(failure)

    await h.controller.start()

    expect(consoleError).toHaveBeenCalledWith(expect.any(String), failure)
    expect(h.showCaptureError).toHaveBeenCalledTimes(1)
    expect(h.openOverlay).not.toHaveBeenCalled()
    expect(h.watchers).toHaveLength(0)
    expect(h.controller.isActive()).toBe(false)

    await h.controller.start()
    expect(h.openOverlay).toHaveBeenCalledTimes(2)
  })

  it('cancel while starting opens no overlay and shows no error', async () => {
    const h = makeHarness()
    let resolveFrames: (value: Awaited<ReturnType<CaptureControllerDeps['captureFrames']>>) => void = () => {}
    h.captureFrames.mockReturnValueOnce(new Promise((resolve) => (resolveFrames = resolve)))

    const starting = h.controller.start()
    h.controller.cancel()
    expect(h.controller.isActive()).toBe(false)
    resolveFrames({ frames: h.frames, focusDisplayId: 1 })
    await starting

    expect(h.openOverlay).not.toHaveBeenCalled()
    expect(h.watchers).toHaveLength(0)
    expect(h.controller.isActive()).toBe(false)
  })

  it('an overlay that fails to open closes the ones already open and shows the error', async () => {
    const h = makeHarness()
    const failure = new Error('window failed')
    const open = h.openOverlay.getMockImplementation()
    h.openOverlay.mockImplementationOnce((...args) => (open as NonNullable<typeof open>)(...args))
    h.openOverlay.mockImplementationOnce(() => {
      throw failure
    })

    await h.controller.start()

    expect(consoleError).toHaveBeenCalledWith(expect.any(String), failure)
    expect(h.overlays.map((overlay) => overlay.closeCalls)).toEqual([1])
    expect(h.showCaptureError).toHaveBeenCalledTimes(1)
    expect(h.watchers).toHaveLength(0)
    expect(h.controller.isActive()).toBe(false)
  })

  it.each([
    [
      'throws',
      () => {
        throw new Error('hand-off failed')
      }
    ],
    ['rejects', () => Promise.reject(new Error('hand-off failed'))]
  ])('a hand-off that %s is logged and the controller can start again', async (_name, handOff) => {
    const h = makeHarness()
    h.onRegionCaptured.mockImplementationOnce(handOff)
    await h.controller.start()

    h.overlays[0].session.submit(selection)
    await flush()

    expect(h.onRegionCaptured).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ message: 'hand-off failed' }))
    expect(h.controller.isActive()).toBe(false)

    await h.controller.start()
    expect(h.controller.isActive()).toBe(true)
    expect(h.openOverlay).toHaveBeenCalledTimes(4)
  })

  it('a slow hand-off does not block the next capture', async () => {
    const h = makeHarness()
    h.onRegionCaptured.mockReturnValueOnce(new Promise(() => {}))
    await h.controller.start()

    h.overlays[0].session.submit(selection)
    await flush()

    expect(h.controller.isActive()).toBe(false)
    await h.controller.start()
    expect(h.openOverlay).toHaveBeenCalledTimes(4)
  })

  it('after the session getFrame and submit answer no-session', async () => {
    const h = makeHarness()
    await h.controller.start()
    const [first, second] = h.overlays

    first.session.submit(selection)
    await flush()

    for (const overlay of [first, second]) {
      expect(overlay.session.getFrame()).toEqual({ ok: false, reason: 'no-session' })
      expect(overlay.session.submit(selection)).toEqual({ ok: false, reason: 'no-session' })
    }
    expect(cropFrame).toHaveBeenCalledTimes(1)
    expect(h.onRegionCaptured).toHaveBeenCalledTimes(1)
  })

  it('after a cancel getFrame and submit answer no-session', async () => {
    const h = makeHarness()
    await h.controller.start()

    h.controller.cancel()

    expect(h.overlays[0].session.getFrame()).toEqual({ ok: false, reason: 'no-session' })
    expect(h.overlays[0].session.submit(selection)).toEqual({ ok: false, reason: 'no-session' })
    expect(cropFrame).not.toHaveBeenCalled()
  })
})

describe('capture controller session end hook', () => {
  // Every way a session can end, each driven to its end. The hook must run exactly once for each.
  const endings: Array<[string, (h: Harness) => Promise<void>]> = [
    [
      'a hand-off',
      async (h) => {
        await h.controller.start()
        h.overlays[0].session.submit(selection)
        await flush()
      }
    ],
    [
      'an overlay cancel',
      async (h) => {
        await h.controller.start()
        h.overlays[1].session.cancel()
      }
    ],
    [
      'a closed overlay',
      async (h) => {
        await h.controller.start()
        h.overlays[0].fireClosed()
        h.overlays[0].fireClosed()
        h.overlays[1].fireClosed()
      }
    ],
    [
      'a display change',
      async (h) => {
        await h.controller.start()
        h.watchers[0]()
        h.watchers[0]()
      }
    ],
    [
      'a captureFrames failure',
      async (h) => {
        h.captureFrames.mockRejectedValueOnce(new Error('capture failed'))
        await h.controller.start()
      }
    ],
    [
      'an openOverlay failure',
      async (h) => {
        const open = h.openOverlay.getMockImplementation()
        h.openOverlay.mockImplementationOnce((...args) => (open as NonNullable<typeof open>)(...args))
        h.openOverlay.mockImplementationOnce(() => {
          throw new Error('window failed')
        })
        await h.controller.start()
      }
    ],
    [
      'cancel()',
      async (h) => {
        await h.controller.start()
        h.controller.cancel()
        h.controller.cancel()
      }
    ],
    [
      'cancel() while starting',
      async (h) => {
        let resolveFrames: (value: Awaited<ReturnType<CaptureControllerDeps['captureFrames']>>) => void =
          () => {}
        h.captureFrames.mockReturnValueOnce(new Promise((resolve) => (resolveFrames = resolve)))
        const starting = h.controller.start()
        h.controller.cancel()
        resolveFrames({ frames: h.frames, focusDisplayId: 1 })
        await starting
      }
    ]
  ]

  it.each(endings)('onSessionEnd runs once when a session ends by %s', async (_name, end) => {
    const onSessionEnd = vi.fn()
    const h = makeHarness({ onSessionEnd })

    await end(h)
    await flush()

    expect(onSessionEnd).toHaveBeenCalledTimes(1)
    expect(h.controller.isActive()).toBe(false)
  })

  it('onSessionEnd does not run while the session is open', async () => {
    const onSessionEnd = vi.fn()
    const h = makeHarness({ onSessionEnd })

    await h.controller.start()
    await flush()

    expect(onSessionEnd).not.toHaveBeenCalled()
  })

  it('the controller is idle when onSessionEnd runs, so the hook can start the next capture', async () => {
    let controller!: ReturnType<typeof createCaptureController>
    const onSessionEnd = vi.fn(() => void controller.start())
    const h = makeHarness({ onSessionEnd })
    controller = h.controller

    await h.controller.start()
    h.controller.cancel()
    await flush()

    expect(onSessionEnd).toHaveBeenCalledTimes(1)
    expect(h.captureFrames).toHaveBeenCalledTimes(2)
    expect(h.controller.isActive()).toBe(true)
  })

  it('onSessionEnd runs after the session is torn down and before onRegionCaptured', async () => {
    const order: string[] = []
    let h!: Harness
    h = makeHarness({
      onSessionEnd: () => {
        order.push(
          `end overlays=${h.overlays.map((overlay) => overlay.closeCalls).join(',')} ` +
            `unwatch=${h.unwatch.mock.calls.length} active=${h.controller.isActive()}`
        )
      }
    })
    h.onRegionCaptured.mockImplementation(() => {
      order.push('region')
    })
    await h.controller.start()

    h.overlays[0].session.submit(selection)
    await flush()

    expect(order).toEqual(['end overlays=1,1 unwatch=1 active=false', 'region'])
  })

  it('a throwing onSessionEnd is logged and the hand-off still happens', async () => {
    const failure = new Error('hook failed')
    const h = makeHarness({
      onSessionEnd: () => {
        throw failure
      }
    })
    await h.controller.start()

    h.overlays[0].session.submit(selection)
    await flush()

    expect(consoleError).toHaveBeenCalledWith('CHECKFY: capture end hook failed', failure)
    expect(h.onRegionCaptured).toHaveBeenCalledTimes(1)
    expect(h.controller.isActive()).toBe(false)
  })

  it('a throwing onSessionEnd after a cancel still leaves the controller idle', async () => {
    const h = makeHarness({
      onSessionEnd: () => {
        throw new Error('hook failed')
      }
    })
    await h.controller.start()

    expect(() => h.controller.cancel()).not.toThrow()

    expect(consoleError).toHaveBeenCalledWith('CHECKFY: capture end hook failed', expect.any(Error))
    expect(h.controller.isActive()).toBe(false)
  })
})
