import type {
  CaptureFrameResult,
  CroppedCapture,
  RegionSelection,
  SubmitRegionResult
} from '../../shared/capture'
import { cropFrame, type DisplayFrame, type DisplayLike } from './frames'
import type { OverlayHandle, OverlaySession } from './overlay-window'

// Runs one capture from the shortcut to the hand-off. The frozen frames live
// only in this module's memory while a session lasts; a confirmed selection
// leaves as one `CroppedCapture` passed to `onRegionCaptured`, and a cancelled
// session leaves nothing. Every collaborator comes through `deps`.

/** What receives a confirmed capture. It is called once per capture, never on cancel. */
export type RegionCapturedHandler = (capture: CroppedCapture) => void | Promise<void>

export interface CaptureControllerDeps {
  captureFrames(): Promise<{ frames: DisplayFrame[]; focusDisplayId: number }>
  openOverlay(display: DisplayLike, session: OverlaySession, options: { focus: boolean }): OverlayHandle
  onRegionCaptured: RegionCapturedHandler
  showCaptureError(): void
  /** Calls `onChange` when the display layout changes. Returns the unsubscribe. */
  watchDisplays(onChange: () => void): () => void
  /**
   * Called once when a session ends, however it ends (a hand-off, a cancel, a closed overlay, a display
   * change or a failure), before `onRegionCaptured`. The controller is idle by then.
   */
  onSessionEnd?(): void
}

export interface CaptureController {
  /** Freezes the screens and opens the overlays. Returns at once while a session exists. */
  start(): Promise<void>
  cancel(): void
  isActive(): boolean
}

/** Quality of the JPEG the overlay shows. The crop is cut from the original image, not from this. */
const PREVIEW_JPEG_QUALITY = 90

interface DisplayEntry {
  frame: DisplayFrame
  jpeg: Uint8Array | null
}

/**
 * One capture. Each session is its own object, and every callback it hands out
 * checks `ended` on that object, so a late callback from an old session cannot
 * touch a newer one.
 */
interface Session {
  /** True once the session has its outcome: a hand-off is committed, or it was cancelled or failed. */
  ended: boolean
  entries: Map<number, DisplayEntry>
  overlays: OverlayHandle[]
  unwatch: (() => void) | null
}

export function createCaptureController(deps: CaptureControllerDeps): CaptureController {
  let current: Session | null = null

  /**
   * Ends a session: marks it ended first so the `closed` events of its own
   * overlays are ignored, then closes the overlays, stops watching the displays
   * and drops every frame and JPEG. The controller is idle afterwards. Every way a session ends
   * goes through here, once, so the end hook runs last: a throw from it is logged and goes no further.
   */
  function release(session: Session): void {
    session.ended = true
    if (current === session) current = null
    const { overlays, unwatch } = session
    session.overlays = []
    session.unwatch = null
    session.entries.clear()
    unwatch?.()
    for (const overlay of overlays) overlay.close()
    try {
      deps.onSessionEnd?.()
    } catch (error) {
      console.error('CHECKFY: capture end hook failed', error)
    }
  }

  /** A session that already has its outcome (a committed hand-off included) is left alone. */
  function cancelSession(session: Session): void {
    if (!session.ended) release(session)
  }

  async function handOff(capture: CroppedCapture): Promise<void> {
    try {
      await deps.onRegionCaptured(capture)
    } catch (error) {
      console.error('The region hand-off failed', error)
    }
  }

  /** The controller is idle before the hand-off starts, so a slow hand-off never blocks the next capture. */
  function finish(session: Session, capture: CroppedCapture): void {
    release(session)
    void handOff(capture)
  }

  function overlaySessionFor(session: Session, displayId: number): OverlaySession {
    function liveEntry(): DisplayEntry | undefined {
      return session.ended ? undefined : session.entries.get(displayId)
    }

    return {
      getFrame(): CaptureFrameResult {
        const entry = liveEntry()
        if (entry === undefined) return { ok: false, reason: 'no-session' }
        entry.jpeg ??= entry.frame.image.toJPEG(PREVIEW_JPEG_QUALITY)
        return { ok: true, frame: { jpeg: entry.jpeg } }
      },
      submit(selection: RegionSelection): SubmitRegionResult {
        const entry = liveEntry()
        if (entry === undefined) return { ok: false, reason: 'no-session' }
        const capture = cropFrame(entry.frame.image, selection)
        if (capture === null) return { ok: false, reason: 'too-small' }
        // Committed: later requests answer no-session. The overlays are closed on
        // the next turn so this reply reaches the overlay before it is destroyed.
        session.ended = true
        setImmediate(() => finish(session, capture))
        return { ok: true }
      },
      cancel() {
        cancelSession(session)
      }
    }
  }

  async function start(): Promise<void> {
    if (current !== null) return
    const session: Session = { ended: false, entries: new Map(), overlays: [], unwatch: null }
    current = session

    let captured: Awaited<ReturnType<CaptureControllerDeps['captureFrames']>>
    try {
      captured = await deps.captureFrames()
    } catch (error) {
      console.error('Screen capture failed', error)
      // A session cancelled while starting has no one waiting for the error.
      if (!session.ended) {
        release(session)
        deps.showCaptureError()
      }
      return
    }
    if (session.ended) return

    try {
      for (const frame of captured.frames) session.entries.set(frame.display.id, { frame, jpeg: null })
      for (const { display } of captured.frames) {
        const overlay = deps.openOverlay(display, overlaySessionFor(session, display.id), {
          focus: display.id === captured.focusDisplayId
        })
        session.overlays.push(overlay)
        overlay.onClosed(() => cancelSession(session))
      }
      session.unwatch = deps.watchDisplays(() => cancelSession(session))
    } catch (error) {
      console.error('Opening the capture overlays failed', error)
      release(session)
      deps.showCaptureError()
    }
  }

  return {
    start,
    cancel() {
      if (current !== null) cancelSession(current)
    },
    isActive() {
      return current !== null
    }
  }
}
