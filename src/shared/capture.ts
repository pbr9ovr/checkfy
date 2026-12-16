// Types and runtime validation for the capture hand-off between the overlay
// (renderer), the preload bridge and main. No Node or DOM APIs: `src/shared`
// is compiled by both the node and the web projects.

/**
 * The finished crop that leaves the capture flow. `png` is the PNG-encoded
 * crop and `width`/`height` are its size in pixels.
 */
export interface CroppedCapture {
  readonly png: Uint8Array
  readonly width: number
  readonly height: number
}

/** A selection in CSS pixels inside one overlay's viewport. */
export interface RegionSelection {
  x: number
  y: number
  width: number
  height: number
  viewportWidth: number
  viewportHeight: number
}

/** The frozen screen of one display, JPEG-encoded at full resolution, for display in the overlay only. */
export interface CaptureFrame {
  jpeg: Uint8Array
}

export type CaptureFrameResult = { ok: true; frame: CaptureFrame } | { ok: false; reason: 'no-session' }

export type SubmitRegionResult = { ok: true } | { ok: false; reason: 'too-small' | 'no-session' }

/** No real screen or selection is anywhere near this size; a larger value is a bad message. */
const MAX_VALUE = 1_000_000

function isNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_VALUE
}

function isPositive(value: unknown): value is number {
  return isNonNegative(value) && value > 0
}

/**
 * Validates a selection that came from the renderer, which is untrusted.
 * Returns a fresh object with only the six selection fields, or null.
 */
export function parseRegionSelection(value: unknown): RegionSelection | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { x, y, width, height, viewportWidth, viewportHeight } = value as Record<string, unknown>
  if (!isNonNegative(x) || !isNonNegative(y)) return null
  if (
    !isPositive(width) ||
    !isPositive(height) ||
    !isPositive(viewportWidth) ||
    !isPositive(viewportHeight)
  ) {
    return null
  }
  return { x, y, width, height, viewportWidth, viewportHeight }
}
