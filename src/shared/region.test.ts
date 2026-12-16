import { describe, expect, it } from 'vitest'
import { MIN_SELECTION_CSS_PX, normalizeDrag, toImageRect } from './region'

describe('MIN_SELECTION_CSS_PX', () => {
  it('is 8', () => {
    expect(MIN_SELECTION_CSS_PX).toBe(8)
  })
})

describe('normalizeDrag', () => {
  const viewport = { width: 1024, height: 768 }

  it('orders any drag direction', () => {
    const expected = { x: 100, y: 120, width: 200, height: 100 }
    expect(normalizeDrag({ x: 300, y: 220 }, { x: 100, y: 120 }, viewport)).toEqual(expected)
    expect(normalizeDrag({ x: 100, y: 120 }, { x: 300, y: 220 }, viewport)).toEqual(expected)
    expect(normalizeDrag({ x: 100, y: 220 }, { x: 300, y: 120 }, viewport)).toEqual(expected)
    expect(normalizeDrag({ x: 300, y: 120 }, { x: 100, y: 220 }, viewport)).toEqual(expected)
  })

  it('clamps to the viewport', () => {
    expect(normalizeDrag({ x: -20, y: 900 }, { x: 50, y: 700 }, viewport)).toEqual({
      x: 0,
      y: 700,
      width: 50,
      height: 68
    })
    expect(normalizeDrag({ x: 1100, y: -5 }, { x: 1000, y: 10 }, viewport)).toEqual({
      x: 1000,
      y: 0,
      width: 24,
      height: 10
    })
  })

  it('returns a zero-size rect for a drag that stays outside one edge', () => {
    const rect = normalizeDrag({ x: -50, y: 10 }, { x: -10, y: 30 }, viewport)
    expect(rect.width).toBe(0)
    expect(rect.height).toBe(20)
    expect(rect.x).toBe(0)
  })
})

describe('toImageRect', () => {
  it('is identity at 1:1', () => {
    const viewport = { width: 1920, height: 1080 }
    const selection = { x: 100, y: 200, width: 300, height: 150 }
    expect(toImageRect(selection, viewport, viewport)).toEqual(selection)
  })

  it('scales by 1.5 at 150%', () => {
    expect(
      toImageRect(
        { x: 10, y: 20, width: 100, height: 50 },
        { width: 1280, height: 720 },
        { width: 1920, height: 1080 }
      )
    ).toEqual({ x: 15, y: 30, width: 150, height: 75 })
  })

  it('rounds outwards at 125%', () => {
    expect(
      toImageRect(
        { x: 1, y: 1, width: 3, height: 3 },
        { width: 1536, height: 864 },
        { width: 1920, height: 1080 }
      )
    ).toEqual({ x: 1, y: 1, width: 4, height: 4 })
  })

  it('uses the image/viewport ratio, not the scale factor', () => {
    const viewport = { width: 1396, height: 785 }
    const image = { width: 1920, height: 1080 }
    const sel = { x: 13, y: 29, width: 101, height: 57 }
    const sx = image.width / viewport.width
    const sy = image.height / viewport.height
    const x0 = Math.floor(sel.x * sx)
    const y0 = Math.floor(sel.y * sy)
    const x1 = Math.ceil((sel.x + sel.width) * sx)
    const y1 = Math.ceil((sel.y + sel.height) * sy)
    expect(toImageRect(sel, viewport, image)).toEqual({
      x: x0,
      y: y0,
      width: x1 - x0,
      height: y1 - y0
    })
  })

  it('handles different x and y ratios', () => {
    const viewport = { width: 1000, height: 751 }
    const image = { width: 1920, height: 1080 }
    const sel = { x: 7, y: 11, width: 333, height: 222 }
    const sx = 1920 / 1000
    const sy = 1080 / 751
    const x0 = Math.floor(sel.x * sx)
    const y0 = Math.floor(sel.y * sy)
    const x1 = Math.ceil((sel.x + sel.width) * sx)
    const y1 = Math.ceil((sel.y + sel.height) * sy)
    const rect = toImageRect(sel, viewport, image)
    expect(rect).toEqual({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 })
    expect(sx).not.toBeCloseTo(sy, 2)
  })

  it('never exceeds the image', () => {
    const viewport = { width: 1396, height: 785 }
    const image = { width: 1920, height: 1080 }
    const rect = toImageRect({ x: 1000, y: 600, width: 396, height: 185 }, viewport, image)
    expect(rect).not.toBeNull()
    expect(rect!.x + rect!.width).toBe(image.width)
    expect(rect!.y + rect!.height).toBe(image.height)
    // A selection that overshoots the viewport is clamped to the image too.
    const over = toImageRect({ x: 1000, y: 600, width: 900, height: 900 }, viewport, image)
    expect(over!.x + over!.width).toBe(image.width)
    expect(over!.y + over!.height).toBe(image.height)
  })

  it('returns null for zero area, NaN, Infinity, or a non-positive viewport or image', () => {
    const viewport = { width: 1000, height: 800 }
    const image = { width: 2000, height: 1600 }
    const sel = { x: 10, y: 10, width: 100, height: 100 }
    expect(toImageRect({ ...sel, width: 0 }, viewport, image)).toBeNull()
    expect(toImageRect({ ...sel, height: 0 }, viewport, image)).toBeNull()
    expect(toImageRect({ ...sel, x: Number.NaN }, viewport, image)).toBeNull()
    expect(toImageRect({ ...sel, width: Number.POSITIVE_INFINITY }, viewport, image)).toBeNull()
    expect(toImageRect(sel, { width: 0, height: 800 }, image)).toBeNull()
    expect(toImageRect(sel, { width: 1000, height: -1 }, image)).toBeNull()
    expect(toImageRect(sel, { width: Number.NaN, height: 800 }, image)).toBeNull()
    expect(toImageRect(sel, viewport, { width: 0, height: 1600 })).toBeNull()
    expect(toImageRect(sel, viewport, { width: 2000, height: Number.NEGATIVE_INFINITY })).toBeNull()
    // Entirely outside the viewport: clamped to nothing.
    expect(toImageRect({ x: 1100, y: 10, width: 50, height: 50 }, viewport, image)).toBeNull()
  })
})
