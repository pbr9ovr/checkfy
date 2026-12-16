import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RegionSelection } from '../../shared/capture'
import type { Rect, Size } from '../../shared/region'

const electron = vi.hoisted(() => ({
  desktopCapturer: { getSources: vi.fn() },
  screen: {
    getAllDisplays: vi.fn(),
    getCursorScreenPoint: vi.fn(),
    getDisplayNearestPoint: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn()
  }
}))

vi.mock('electron', () => electron)

import {
  CaptureError,
  captureDisplayFrames,
  cropFrame,
  electronCaptureDeps,
  matchSourcesToDisplays,
  thumbnailSizeFor,
  watchDisplayChanges,
  type CaptureDeps,
  type DisplayLike,
  type NativeImageLike,
  type ScreenSourceLike
} from './frames'

interface FakeImage extends NativeImageLike {
  crops: Rect[]
}

function fakeImage(size: Size, options: { empty?: boolean } = {}): FakeImage {
  const crops: Rect[] = []
  const image: FakeImage = {
    crops,
    isEmpty: () => options.empty === true,
    getSize: () => size,
    crop(rect) {
      crops.push(rect)
      return fakeImage({ width: rect.width, height: rect.height })
    },
    toPNG: () => new Uint8Array([0x89, size.width % 256, size.height % 256]),
    toJPEG: () => new Uint8Array([0xff])
  }
  return image
}

function display(id: number, width: number, height: number, scaleFactor = 1): DisplayLike {
  return { id, bounds: { x: 0, y: 0, width, height }, scaleFactor }
}

function source(
  id: string,
  displayId: string,
  size: Size = { width: 1920, height: 1080 },
  options: { empty?: boolean } = {}
): ScreenSourceLike {
  return { id, display_id: displayId, thumbnail: fakeImage(size, options) }
}

function codeOf(run: () => unknown): string | undefined {
  try {
    run()
  } catch (error) {
    return error instanceof CaptureError ? error.reason : `not a CaptureError: ${String(error)}`
  }
  return undefined
}

describe('thumbnailSizeFor', () => {
  it('gives 2880×1620 for 1920×1080 at 1.5', () => {
    expect(thumbnailSizeFor(display(1, 1920, 1080, 1.5))).toEqual({ width: 2880, height: 1620 })
  })

  it('is the display’s own native size, not that of the largest display', () => {
    expect(thumbnailSizeFor(display(1, 1920, 1080, 1))).toEqual({ width: 1920, height: 1080 })
    expect(thumbnailSizeFor(display(2, 1280, 1440, 2))).toEqual({ width: 2560, height: 2880 })
  })

  it('floors fractional products (1.375)', () => {
    const size = thumbnailSizeFor(display(1, 1365, 767, 1.375))
    expect(size).toEqual({ width: Math.floor(1365 * 1.375), height: Math.floor(767 * 1.375) })
    expect(Number.isInteger(size.width)).toBe(true)
    expect(Number.isInteger(size.height)).toBe(true)
  })
})

describe('matchSourcesToDisplays', () => {
  it('matches sources by display_id', () => {
    const displays = [display(11, 1920, 1080), display(22, 1920, 1080)]
    const first = source('screen:0:0', '22')
    const second = source('screen:1:0', '11')
    const frames = matchSourcesToDisplays([first, second], displays)
    expect(frames.map((frame) => frame.display.id)).toEqual([11, 22])
    expect(frames[0].image).toBe(second.thumbnail)
    expect(frames[1].image).toBe(first.thumbnail)
  })

  it('falls back to the screen:<id>: source id', () => {
    const displays = [display(11, 1920, 1080), display(22, 1920, 1080)]
    const first = source('screen:22:0', '')
    const second = source('screen:11:0', '')
    const frames = matchSourcesToDisplays([first, second], displays)
    expect(frames[0].image).toBe(second.thumbnail)
    expect(frames[1].image).toBe(first.thumbnail)
  })

  it('does not take a source by id prefix when another display already owns it by display_id', () => {
    const displays = [display(1, 1920, 1080), display(2, 1920, 1080)]
    const owned = source('screen:1:0', '2')
    const other = source('screen:9:0', '1')
    const frames = matchSourcesToDisplays([owned, other], displays)
    expect(frames[0].image).toBe(other.thumbnail)
    expect(frames[1].image).toBe(owned.thumbnail)
  })

  it('pairs one source with one display when display_id is empty', () => {
    const only = source('screen:0:0', '', { width: 800, height: 600 })
    const frames = matchSourcesToDisplays([only], [display(7, 1920, 1080)])
    expect(frames).toHaveLength(1)
    expect(frames[0].display.id).toBe(7)
    expect(frames[0].image).toBe(only.thumbnail)
  })

  it('pairs the rest in order when aspect ratios agree', () => {
    const displays = [display(1, 1920, 1080), display(2, 1280, 1024)]
    const wide = source('window-a', '', { width: 3840, height: 2160 })
    const tall = source('window-b', '', { width: 2560, height: 2048 })
    const frames = matchSourcesToDisplays([wide, tall], displays)
    expect(frames[0].image).toBe(wide.thumbnail)
    expect(frames[1].image).toBe(tall.thumbnail)
  })

  it('pairs the leftovers after the display_id matches took theirs', () => {
    const displays = [display(1, 1920, 1080), display(2, 1920, 1080), display(3, 1280, 1024)]
    const matched = source('a', '2', { width: 1920, height: 1080 })
    const wide = source('b', '', { width: 1920, height: 1080 })
    const tall = source('c', '', { width: 1280, height: 1024 })
    const frames = matchSourcesToDisplays([wide, tall, matched], displays)
    expect(frames[0].image).toBe(wide.thumbnail)
    expect(frames[1].image).toBe(matched.thumbnail)
    expect(frames[2].image).toBe(tall.thumbnail)
  })

  it('pairs a single leftover display with a single leftover source whatever their shape', () => {
    const displays = [display(1, 1920, 1080), display(2, 1280, 1024)]
    const matched = source('a', '1')
    const left = source('b', '', { width: 100, height: 100 })
    const frames = matchSourcesToDisplays([matched, left], displays)
    expect(frames[1].image).toBe(left.thumbnail)
  })

  it('checks the shape when one display is left but extra sources are too', () => {
    const displays = [display(1, 1920, 1080)]
    const sources = [source('a', '', { width: 1280, height: 1024 }), source('b', '', { width: 1920, height: 1080 })]
    expect(codeOf(() => matchSourcesToDisplays(sources, displays))).toBe('unmatched-source')
  })

  it('accepts aspect ratios that differ by less than 1%', () => {
    const displays = [display(1, 1920, 1080), display(2, 1280, 1024)]
    const frames = matchSourcesToDisplays(
      [source('a', '', { width: 1915, height: 1080 }), source('b', '', { width: 1280, height: 1024 })],
      displays
    )
    expect(frames).toHaveLength(2)
  })

  it('throws unmatched-source when aspect ratios disagree', () => {
    const displays = [display(1, 1920, 1080), display(2, 1280, 1024)]
    const sources = [source('a', '', { width: 1280, height: 1024 }), source('b', '', { width: 1920, height: 1080 })]
    expect(codeOf(() => matchSourcesToDisplays(sources, displays))).toBe('unmatched-source')
  })

  it('throws unmatched-source when fewer sources than displays are left', () => {
    const displays = [display(1, 1920, 1080), display(2, 1920, 1080)]
    expect(codeOf(() => matchSourcesToDisplays([source('a', '1')], displays))).toBe('unmatched-source')
    expect(codeOf(() => matchSourcesToDisplays([], displays))).toBe('unmatched-source')
  })

  it('uses a source only once', () => {
    const displays = [display(1, 1920, 1080), display(1, 1920, 1080)]
    expect(codeOf(() => matchSourcesToDisplays([source('screen:1:0', '1')], displays))).toBe('unmatched-source')
  })

  it('throws empty-image for an empty thumbnail', () => {
    const displays = [display(1, 1920, 1080)]
    const empty = source('screen:1:0', '1', { width: 0, height: 0 }, { empty: true })
    expect(codeOf(() => matchSourcesToDisplays([empty], displays))).toBe('empty-image')
  })

  it('throws empty-image for an empty thumbnail that was paired in order', () => {
    const displays = [display(1, 1920, 1080), display(2, 1280, 1024)]
    const sources = [source('a', '', { width: 1920, height: 1080 }), source('b', '', { width: 0, height: 0 }, { empty: true })]
    expect(codeOf(() => matchSourcesToDisplays(sources, displays))).toBe('empty-image')
  })

  it('ignores extra sources', () => {
    const displays = [display(1, 1920, 1080)]
    const wanted = source('screen:1:0', '1')
    const extra = source('screen:9:0', '9', { width: 10, height: 10 }, { empty: true })
    const frames = matchSourcesToDisplays([extra, wanted], displays)
    expect(frames).toHaveLength(1)
    expect(frames[0].image).toBe(wanted.thumbnail)
  })
})

describe('captureDisplayFrames', () => {
  function depsFor(displays: DisplayLike[], sources: ScreenSourceLike[], cursorDisplayId = displays[0]?.id ?? 0) {
    const getSources = vi.fn(async (_options: { types: ['screen']; thumbnailSize: Size }) => sources)
    const deps: CaptureDeps = {
      getSources,
      getAllDisplays: () => displays,
      getCursorDisplayId: () => cursorDisplayId
    }
    return { deps, getSources }
  }

  it('asks once, at the native size, when the displays share one', async () => {
    const displays = [display(1, 1920, 1080, 1.5), display(2, 2880, 1620, 1)]
    const { deps, getSources } = depsFor(displays, [source('a', '1'), source('b', '2')])
    await captureDisplayFrames(deps)
    expect(getSources).toHaveBeenCalledTimes(1)
    expect(getSources).toHaveBeenCalledWith({ types: ['screen'], thumbnailSize: { width: 2880, height: 1620 } })
  })

  describe('displays with different native sizes', () => {
    // A stand-in for `desktopCapturer`: it returns every screen, each scaled
    // to fit the requested size with its aspect ratio kept, up as well as down.
    interface Screen {
      displayId: string
      native: Size
    }

    function scalingDeps(displays: DisplayLike[], screens: Screen[], cursorDisplayId = displays[0].id) {
      const getSources = vi.fn(async (options: { types: ['screen']; thumbnailSize: Size }) =>
        screens.map((screen, index) => {
          const scale = Math.min(
            options.thumbnailSize.width / screen.native.width,
            options.thumbnailSize.height / screen.native.height
          )
          const size = {
            width: Math.round(screen.native.width * scale),
            height: Math.round(screen.native.height * scale)
          }
          return source(`screen:${index}:0`, screen.displayId, size)
        })
      )
      const deps: CaptureDeps = { getSources, getAllDisplays: () => displays, getCursorDisplayId: () => cursorDisplayId }
      return { deps, getSources }
    }

    it('asks once per distinct native size and gives each display the frame from its own call', async () => {
      const displays = [display(1, 1920, 1080, 1), display(2, 2560, 1440, 1.5)]
      const screens: Screen[] = [
        { displayId: '1', native: { width: 1920, height: 1080 } },
        { displayId: '2', native: { width: 3840, height: 2160 } }
      ]
      const { deps, getSources } = scalingDeps(displays, screens)

      const { frames } = await captureDisplayFrames(deps)

      expect(getSources.mock.calls.map(([options]) => options)).toEqual([
        { types: ['screen'], thumbnailSize: { width: 1920, height: 1080 } },
        { types: ['screen'], thumbnailSize: { width: 3840, height: 2160 } }
      ])
      expect(frames.map((frame) => frame.display.id)).toEqual([1, 2])
      expect(frames.map((frame) => frame.image.getSize())).toEqual([
        { width: 1920, height: 1080 },
        { width: 3840, height: 2160 }
      ])
    })

    it('crops the smaller display at its native resolution', async () => {
      const displays = [display(1, 1920, 1080, 1), display(2, 2560, 1440, 1.5)]
      const screens: Screen[] = [
        { displayId: '1', native: { width: 1920, height: 1080 } },
        { displayId: '2', native: { width: 3840, height: 2160 } }
      ]
      const { frames } = await captureDisplayFrames(scalingDeps(displays, screens).deps)

      // A 200×100 drag on a 1920×1080 display at 100%: exactly 200×100 pixels.
      const drag: RegionSelection = { x: 300, y: 200, width: 200, height: 100, viewportWidth: 1920, viewportHeight: 1080 }
      const crop = cropFrame(frames[0].image, drag)
      expect(crop).toMatchObject({ width: 200, height: 100 })
    })

    it('calls once per size, not once per display, for three displays on two sizes', async () => {
      const displays = [display(1, 1920, 1080, 1), display(2, 2560, 1440, 1.5), display(3, 1920, 1080, 1)]
      const screens: Screen[] = [
        { displayId: '1', native: { width: 1920, height: 1080 } },
        { displayId: '2', native: { width: 3840, height: 2160 } },
        { displayId: '3', native: { width: 1920, height: 1080 } }
      ]
      const { deps, getSources } = scalingDeps(displays, screens)

      const { frames } = await captureDisplayFrames(deps)

      expect(getSources).toHaveBeenCalledTimes(2)
      expect(frames.map((frame) => frame.image.getSize())).toEqual([
        { width: 1920, height: 1080 },
        { width: 3840, height: 2160 },
        { width: 1920, height: 1080 }
      ])
    })

    it('pairs sources by order when display_id is empty and the sizes differ', async () => {
      const displays = [display(11, 1920, 1080, 1), display(22, 1280, 1024, 2)]
      const screens: Screen[] = [
        { displayId: '', native: { width: 1920, height: 1080 } },
        { displayId: '', native: { width: 2560, height: 2048 } }
      ]
      const { frames } = await captureDisplayFrames(scalingDeps(displays, screens).deps)

      expect(frames.map((frame) => frame.image.getSize())).toEqual([
        { width: 1920, height: 1080 },
        { width: 2560, height: 2048 }
      ])
    })

    it('wraps a failure of a later call as capture-failed', async () => {
      const displays = [display(1, 1920, 1080, 1), display(2, 2560, 1440, 1.5)]
      let calls = 0
      const deps: CaptureDeps = {
        getSources: async () => {
          calls += 1
          if (calls === 2) throw new Error('conversion failure')
          return [source('screen:1:0', '1'), source('screen:2:0', '2')]
        },
        getAllDisplays: () => displays,
        getCursorDisplayId: () => 1
      }

      const error = await captureDisplayFrames(deps).catch((caught: unknown) => caught)
      expect((error as CaptureError).reason).toBe('capture-failed')
    })
  })

  it('returns one frame per display and the cursor display id', async () => {
    const displays = [display(1, 1920, 1080), display(2, 1280, 1024)]
    const first = source('a', '1')
    const second = source('b', '2')
    const { deps } = depsFor(displays, [second, first], 2)
    const result = await captureDisplayFrames(deps)
    expect(result.focusDisplayId).toBe(2)
    expect(result.frames.map((frame) => frame.display.id)).toEqual([1, 2])
    expect(result.frames[0].image).toBe(first.thumbnail)
    expect(result.frames[1].image).toBe(second.thumbnail)
  })

  it('wraps a getSources failure as capture-failed', async () => {
    const deps: CaptureDeps = {
      getSources: async () => {
        throw new Error('conversion failure')
      },
      getAllDisplays: () => [display(1, 1920, 1080)],
      getCursorDisplayId: () => 1
    }
    const error = await captureDisplayFrames(deps).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(CaptureError)
    expect((error as CaptureError).reason).toBe('capture-failed')
  })

  it('throws no-displays for an empty display list', async () => {
    const { deps, getSources } = depsFor([], [])
    const error = await captureDisplayFrames(deps).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(CaptureError)
    expect((error as CaptureError).reason).toBe('no-displays')
    expect(getSources).not.toHaveBeenCalled()
  })

  it('lets a pairing error through unchanged', async () => {
    const { deps } = depsFor([display(1, 1920, 1080)], [source('a', '1', { width: 0, height: 0 }, { empty: true })])
    const error = await captureDisplayFrames(deps).catch((caught: unknown) => caught)
    expect((error as CaptureError).reason).toBe('empty-image')
  })
})

describe('CaptureError', () => {
  it('carries its reason and is an Error', () => {
    const error = new CaptureError('empty-image', 'nothing there')
    expect(error).toBeInstanceOf(Error)
    expect(error.reason).toBe('empty-image')
    expect(error.message).toBe('nothing there')
  })

  it('has a readable message when none is given', () => {
    expect(new CaptureError('no-displays').message).not.toBe('')
  })
})

describe('cropFrame', () => {
  const selection: RegionSelection = { x: 10, y: 20, width: 100, height: 50, viewportWidth: 1280, viewportHeight: 720 }

  it('crops the original image with toImageRect and returns PNG bytes and the cropped size', () => {
    const image = fakeImage({ width: 1920, height: 1080 })
    const result = cropFrame(image, selection)
    expect(image.crops).toEqual([{ x: 15, y: 30, width: 150, height: 75 }])
    expect(result).toEqual({ png: new Uint8Array([0x89, 150, 75]), width: 150, height: 75 })
  })

  it('returns null for a zero-area selection and does not crop', () => {
    const image = fakeImage({ width: 1920, height: 1080 })
    expect(cropFrame(image, { ...selection, width: 0 })).toBeNull()
    expect(image.crops).toEqual([])
  })

  it('returns null when the image has no size and does not crop', () => {
    const image = fakeImage({ width: 0, height: 0 })
    expect(cropFrame(image, selection)).toBeNull()
    expect(image.crops).toEqual([])
  })
})

describe('electronCaptureDeps', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('wraps desktopCapturer and screen, taking the cursor display from the cursor point', async () => {
    const sources = [source('screen:1:0', '1')]
    const displays = [display(1, 1920, 1080)]
    electron.desktopCapturer.getSources.mockResolvedValue(sources)
    electron.screen.getAllDisplays.mockReturnValue(displays)
    electron.screen.getCursorScreenPoint.mockReturnValue({ x: 5, y: 6 })
    electron.screen.getDisplayNearestPoint.mockReturnValue({ id: 42 })

    const deps = electronCaptureDeps()
    const options = { types: ['screen'] as ['screen'], thumbnailSize: { width: 1920, height: 1080 } }

    await expect(deps.getSources(options)).resolves.toBe(sources)
    expect(electron.desktopCapturer.getSources).toHaveBeenCalledWith(options)
    expect(deps.getAllDisplays()).toBe(displays)
    expect(deps.getCursorDisplayId()).toBe(42)
    expect(electron.screen.getDisplayNearestPoint).toHaveBeenCalledWith({ x: 5, y: 6 })
  })
})

describe('watchDisplayChanges', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('subscribes to the three display events and unsubscribes the same listeners', () => {
    const onChange = vi.fn()
    const stop = watchDisplayChanges(onChange)

    const events = electron.screen.on.mock.calls.map((call) => call[0])
    expect(events).toEqual(['display-added', 'display-removed', 'display-metrics-changed'])
    expect(electron.screen.removeListener).not.toHaveBeenCalled()

    const subscribed = electron.screen.on.mock.calls.map((call) => call[1] as (...args: unknown[]) => void)
    subscribed[1]({}, { id: 3 })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith()

    stop()
    const removed = electron.screen.removeListener.mock.calls
    expect(removed.map((call) => call[0])).toEqual(events)
    expect(removed.map((call) => call[1])).toEqual(subscribed)
  })
})
