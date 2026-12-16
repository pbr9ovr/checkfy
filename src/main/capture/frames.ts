import { desktopCapturer, screen } from 'electron'
import type { CroppedCapture, RegionSelection } from '../../shared/capture'
import { toImageRect, type Rect, type Size } from '../../shared/region'

// Takes the frozen frame of every display in the main process and crops a
// selection out of the original full-resolution image. Nothing here sends an
// image anywhere: frames stay in memory and the crop is returned to the caller.

/** The DIP bounds of a display, as `screen.getAllDisplays()` returns them. */
export interface DisplayLike {
  id: number
  bounds: Rect
  scaleFactor: number
}

/** The part of Electron's `NativeImage` this module uses. */
export interface NativeImageLike {
  isEmpty(): boolean
  getSize(): Size
  crop(rect: Rect): NativeImageLike
  toPNG(): Uint8Array
  toJPEG(quality: number): Uint8Array
}

/** The part of Electron's `DesktopCapturerSource` this module uses. */
export interface ScreenSourceLike {
  id: string
  display_id: string
  thumbnail: NativeImageLike
}

export interface DisplayFrame {
  display: DisplayLike
  image: NativeImageLike
}

export type CaptureErrorReason = 'no-displays' | 'capture-failed' | 'unmatched-source' | 'empty-image'

export class CaptureError extends Error {
  constructor(
    readonly reason: CaptureErrorReason,
    message?: string
  ) {
    super(message ?? `Screen capture failed: ${reason}`)
    this.name = 'CaptureError'
  }
}

/**
 * The size to ask `desktopCapturer` for so that this display comes back at its
 * native resolution. `desktopCapturer` takes one size for all sources and scales
 * each screen to fit it with its aspect ratio kept, up as well as down, so a
 * request larger than a display's native size returns that display upscaled.
 * Both sides are whole numbers: a fractional size makes the capture throw.
 */
export function thumbnailSizeFor(display: DisplayLike): Size {
  return {
    width: Math.floor(display.bounds.width * display.scaleFactor),
    height: Math.floor(display.bounds.height * display.scaleFactor)
  }
}

/** The displays that share one native size, so one `getSources` call serves them all. */
interface SizeGroup {
  size: Size
  displays: DisplayLike[]
}

/** Groups displays by `thumbnailSizeFor`, in the order each size first appears. */
function groupByThumbnailSize(displays: readonly DisplayLike[]): SizeGroup[] {
  const groups: SizeGroup[] = []
  for (const display of displays) {
    const size = thumbnailSizeFor(display)
    const group = groups.find((it) => it.size.width === size.width && it.size.height === size.height)
    if (group === undefined) groups.push({ size, displays: [display] })
    else group.displays.push(display)
  }
  return groups
}

/** Two shapes agree when their width-to-height ratios differ by at most 1%. */
const ASPECT_TOLERANCE = 0.01

function aspectsAgree(image: Size, bounds: Size): boolean {
  const imageRatio = image.width / image.height
  const boundsRatio = bounds.width / bounds.height
  if (!Number.isFinite(imageRatio) || !Number.isFinite(boundsRatio) || boundsRatio <= 0) return false
  return Math.abs(imageRatio - boundsRatio) / boundsRatio <= ASPECT_TOLERANCE
}

/**
 * Pairs each display with the source that shows it, returned in display order.
 * On Windows `display_id` can be empty, so the order is: `display_id` equals the
 * display id; the source id starts with `screen:<id>:`; the only display and
 * source left; the rest in order, if every pair has the same shape. A source is
 * used once and extra sources are ignored. A wrong pairing in the last step
 * costs nothing: each overlay shows its own frame and crops from that frame.
 */
export function matchSourcesToDisplays(
  sources: readonly ScreenSourceLike[],
  displays: readonly DisplayLike[]
): DisplayFrame[] {
  const paired = new Map<DisplayLike, ScreenSourceLike>()
  const used = new Set<ScreenSourceLike>()

  function claim(display: DisplayLike, wanted: (source: ScreenSourceLike) => boolean): void {
    if (paired.has(display)) return
    const found = sources.find((source) => !used.has(source) && wanted(source))
    if (found === undefined) return
    paired.set(display, found)
    used.add(found)
  }

  for (const display of displays) claim(display, (source) => source.display_id === String(display.id))
  for (const display of displays) claim(display, (source) => source.id.startsWith(`screen:${display.id}:`))

  const leftDisplays = displays.filter((display) => !paired.has(display))
  const leftSources = sources.filter((source) => !used.has(source))
  if (leftSources.length < leftDisplays.length) {
    throw new CaptureError('unmatched-source', 'Fewer screen sources than displays')
  }

  if (leftDisplays.length === 1 && leftSources.length === 1) {
    paired.set(leftDisplays[0], leftSources[0])
  } else {
    leftDisplays.forEach((display, index) => {
      const source = leftSources[index]
      // An empty image has no shape; the empty check below names it.
      if (!source.thumbnail.isEmpty() && !aspectsAgree(source.thumbnail.getSize(), display.bounds)) {
        throw new CaptureError('unmatched-source', `No screen source matches display ${display.id}`)
      }
      paired.set(display, source)
    })
  }

  return displays.map((display) => {
    const source = paired.get(display) as ScreenSourceLike
    if (source.thumbnail.isEmpty()) {
      throw new CaptureError('empty-image', `The capture of display ${display.id} is empty`)
    }
    return { display, image: source.thumbnail }
  })
}

export interface CaptureDeps {
  getSources(options: { types: ['screen']; thumbnailSize: Size }): Promise<ScreenSourceLike[]>
  getAllDisplays(): DisplayLike[]
  getCursorDisplayId(): number
}

/**
 * Freezes every display at its own native resolution. `getSources` runs once
 * per distinct native size (once in the usual case of one display, or displays
 * of one size), and each display takes its frame from the call made at its own
 * size, so no frame is upscaled. Throws a `CaptureError`: `no-displays` for an
 * empty display list, `capture-failed` when `getSources` rejects, and the
 * pairing errors from `matchSourcesToDisplays`. `focusDisplayId` is the display
 * the cursor was on when the capture began.
 */
export async function captureDisplayFrames(
  deps: CaptureDeps
): Promise<{ frames: DisplayFrame[]; focusDisplayId: number }> {
  const displays = deps.getAllDisplays()
  if (displays.length === 0) throw new CaptureError('no-displays', 'No display to capture')

  const focusDisplayId = deps.getCursorDisplayId()

  const own = new Map<DisplayLike, DisplayFrame>()
  for (const group of groupByThumbnailSize(displays)) {
    let sources: ScreenSourceLike[]
    try {
      sources = await deps.getSources({ types: ['screen'], thumbnailSize: group.size })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new CaptureError('capture-failed', `Screen capture failed: ${reason}`)
    }

    // Every call returns every screen, so the pairing runs over all displays
    // and only this group's frames are kept: the other frames in this call are
    // not at their native size.
    for (const frame of matchSourcesToDisplays(sources, displays)) {
      if (group.displays.includes(frame.display)) own.set(frame.display, frame)
    }
  }

  return { frames: displays.map((display) => own.get(display) as DisplayFrame), focusDisplayId }
}

/**
 * The only part bound to Electron. `desktopCapturer` runs in the main process,
 * so no window needs a capture permission.
 */
export function electronCaptureDeps(): CaptureDeps {
  return {
    getSources: (options) => desktopCapturer.getSources(options),
    getAllDisplays: () => screen.getAllDisplays(),
    getCursorDisplayId: () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
  }
}

/** Calls `onChange` when a display is added, removed or changes size or scale. Returns the unsubscribe. */
export function watchDisplayChanges(onChange: () => void): () => void {
  const listener = (): void => onChange()
  screen.on('display-added', listener)
  screen.on('display-removed', listener)
  screen.on('display-metrics-changed', listener)
  return () => {
    screen.removeListener('display-added', listener)
    screen.removeListener('display-removed', listener)
    screen.removeListener('display-metrics-changed', listener)
  }
}

/**
 * Crops the selection out of the original capture, never the JPEG preview.
 * Returns null when the selection covers less than one pixel of the image.
 */
export function cropFrame(image: NativeImageLike, selection: RegionSelection): CroppedCapture | null {
  const rect = toImageRect(
    selection,
    { width: selection.viewportWidth, height: selection.viewportHeight },
    image.getSize()
  )
  if (rect === null) return null
  const cropped = image.crop(rect)
  const { width, height } = cropped.getSize()
  return { png: cropped.toPNG(), width, height }
}
