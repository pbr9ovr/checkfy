import { useEffect, useRef, useState } from 'react'
import { COPY } from '../../shared/copy'
import { MIN_SELECTION_CSS_PX, normalizeDrag, type Point, type Rect } from '../../shared/region'
import { getBridge } from '../bridge'
import './capture.css'

interface Drag {
  start: Point
  end: Point
}

function viewportSize(): { width: number; height: number } {
  return { width: window.innerWidth, height: window.innerHeight }
}

/**
 * The full-screen overlay of one display: the frozen frame under a dim layer, a rectangle the user
 * drags, and the selection sent to main. The frame is shown from a blob URL and never leaves this
 * window; this component makes no network request.
 */
export function CaptureOverlay(): React.JSX.Element {
  const [frameUrl, setFrameUrl] = useState<string | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  // Refs carry what a handler must read at once, before React has re-rendered: the corners of the
  // drag in progress and whether a submit is pending (which ignores all further mouse input).
  const dragRef = useRef<Drag | null>(null)
  const submittingRef = useRef(false)

  useEffect(() => {
    let mounted = true
    let url: string | null = null
    // Promise.resolve().then also catches a synchronous throw from getBridge().
    Promise.resolve()
      .then(() => getBridge().getCaptureFrame())
      .then((result) => {
        if (!mounted || !result.ok) return
        // The bytes arrive by IPC structured clone, so they sit in a plain ArrayBuffer, never a shared one;
        // the cast lets Blob take them without a copy of the whole frame.
        const jpeg = result.frame.jpeg as Uint8Array<ArrayBuffer>
        url = URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' }))
        setFrameUrl(url)
      })
      .catch(() => {
        // No frame: the dim layer stays and Esc still closes the overlay.
      })
    return () => {
      mounted = false
      if (url !== null) URL.revokeObjectURL(url)
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      // Called at once, not in a promise callback; the try also catches a missing bridge.
      try {
        getBridge()
          .cancelCapture()
          .catch(() => {
            // Main closes the overlay on its own when it cannot be reached from here.
          })
      } catch {
        // No bridge outside Electron: nothing to cancel.
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const setCurrentDrag = (next: Drag | null): void => {
    dragRef.current = next
    setDrag(next)
  }

  const onMouseDown = (event: React.MouseEvent): void => {
    if (event.button !== 0 || submittingRef.current) return
    const start = { x: event.clientX, y: event.clientY }
    setCurrentDrag({ start, end: start })
  }

  const onMouseMove = (event: React.MouseEvent): void => {
    const current = dragRef.current
    if (current === null || submittingRef.current) return
    setCurrentDrag({ start: current.start, end: { x: event.clientX, y: event.clientY } })
  }

  const onMouseUp = (event: React.MouseEvent): void => {
    const current = dragRef.current
    if (event.button !== 0 || current === null || submittingRef.current) return
    const viewport = viewportSize()
    const rect = normalizeDrag(current.start, current.end, viewport)
    if (rect.width < MIN_SELECTION_CSS_PX || rect.height < MIN_SELECTION_CSS_PX) {
      setCurrentDrag(null)
      return
    }

    submittingRef.current = true
    const reset = (): void => {
      submittingRef.current = false
      setCurrentDrag(null)
    }
    // Called at once, not in a promise callback; a missing bridge or a rejection resets like a refusal.
    try {
      getBridge()
        .submitRegion({
          ...rect,
          viewportWidth: viewport.width,
          viewportHeight: viewport.height
        })
        .then(
          (result) => {
            // On ok, main closes this window; the selection stays on screen until then.
            if (!result.ok) reset()
          },
          reset
        )
    } catch {
      reset()
    }
  }

  const selection: Rect | null =
    drag === null ? null : normalizeDrag(drag.start, drag.end, viewportSize())

  return (
    <div
      className="capture"
      role="application"
      aria-label={COPY.capture.overlayLabel}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onContextMenu={(event) => event.preventDefault()}
    >
      {frameUrl === null ? null : (
        <img className="capture-frame" src={frameUrl} alt="" draggable={false} />
      )}
      <div className="capture-dim" />
      {selection === null ? null : (
        <div
          className="capture-selection"
          data-testid="capture-selection"
          style={{
            left: selection.x,
            top: selection.y,
            width: selection.width,
            height: selection.height,
            ...(frameUrl === null
              ? {}
              : {
                  backgroundImage: `url("${frameUrl}")`,
                  backgroundSize: `${window.innerWidth}px ${window.innerHeight}px`,
                  backgroundPosition: `-${selection.x}px -${selection.y}px`
                })
          }}
        />
      )}
      <p className="capture-hint">{COPY.capture.overlayHint}</p>
    </div>
  )
}
