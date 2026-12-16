// Region maths shared by the overlay (which draws the drag) and main (which
// crops the frozen screen). Pure functions: no Node or DOM APIs, because
// `src/shared` is compiled by both the node and the web projects.

export interface Point {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** A drag narrower or shorter than this many CSS pixels is a click, not a selection. */
export const MIN_SELECTION_CSS_PX = 8

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/**
 * Turns the two corners of a drag into a rectangle inside the viewport. The
 * corners may come in any order; both are clamped to the viewport first, so
 * the rectangle never has a negative size.
 */
export function normalizeDrag(a: Point, b: Point, viewport: Size): Rect {
  const ax = clamp(a.x, 0, viewport.width)
  const ay = clamp(a.y, 0, viewport.height)
  const bx = clamp(b.x, 0, viewport.width)
  const by = clamp(b.y, 0, viewport.height)
  const x = Math.min(ax, bx)
  const y = Math.min(ay, by)
  return { x, y, width: Math.max(ax, bx) - x, height: Math.max(ay, by) - y }
}

function isFinitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

/**
 * Maps a selection in CSS pixels of the overlay viewport onto the captured
 * image. The scale per axis is `image / viewport`, never `display.scaleFactor`:
 * that stays correct when the Windows text-size setting multiplies the factor,
 * when a window lands at a slightly wrong size after a DPI change, or when the
 * capture came back at another size than requested. Rounding goes outwards so
 * every pixel the user covered is kept. Returns null for input that is not
 * finite, a viewport or image side that is not positive, or a crop with less
 * than one pixel on either axis.
 */
export function toImageRect(selection: Rect, viewport: Size, image: Size): Rect | null {
  const numbers = [
    selection.x,
    selection.y,
    selection.width,
    selection.height,
    viewport.width,
    viewport.height,
    image.width,
    image.height
  ]
  if (!numbers.every(Number.isFinite)) return null
  if (
    !isFinitePositive(viewport.width) ||
    !isFinitePositive(viewport.height) ||
    !isFinitePositive(image.width) ||
    !isFinitePositive(image.height)
  ) {
    return null
  }

  const sx = image.width / viewport.width
  const sy = image.height / viewport.height
  const x0 = clamp(Math.floor(selection.x * sx), 0, image.width)
  const y0 = clamp(Math.floor(selection.y * sy), 0, image.height)
  const x1 = clamp(Math.ceil((selection.x + selection.width) * sx), 0, image.width)
  const y1 = clamp(Math.ceil((selection.y + selection.height) * sy), 0, image.height)

  const width = x1 - x0
  const height = y1 - y0
  if (width < 1 || height < 1) return null
  return { x: x0, y: y0, width, height }
}
