import { describe, expect, it } from 'vitest'
import { parseRegionSelection } from './capture'

const valid = {
  x: 10,
  y: 20,
  width: 300,
  height: 200,
  viewportWidth: 1280,
  viewportHeight: 720
}

describe('parseRegionSelection', () => {
  it('accepts a valid selection and strips extra fields', () => {
    const parsed = parseRegionSelection({ ...valid, extra: 'ignored', display: 3 })
    expect(parsed).toEqual(valid)
    expect(parsed).not.toBe(valid)
    expect(Object.keys(parsed!).sort()).toEqual(Object.keys(valid).sort())
  })

  it('accepts x and y of zero and the upper bound of 1 000 000', () => {
    expect(parseRegionSelection({ ...valid, x: 0, y: 0 })).toEqual({ ...valid, x: 0, y: 0 })
    expect(parseRegionSelection({ ...valid, viewportWidth: 1_000_000 })).not.toBeNull()
  })

  it('rejects non-objects, arrays, missing fields, strings, NaN, Infinity, negative x/y, zero width/height/viewport and values above 1 000 000', () => {
    for (const bad of [null, undefined, 42, 'x', true, [], [valid], () => valid]) {
      expect(parseRegionSelection(bad)).toBeNull()
    }
    for (const key of Object.keys(valid)) {
      const missing: Record<string, unknown> = { ...valid }
      delete missing[key]
      expect(parseRegionSelection(missing)).toBeNull()
    }
    expect(parseRegionSelection({ ...valid, width: '300' })).toBeNull()
    expect(parseRegionSelection({ ...valid, x: Number.NaN })).toBeNull()
    expect(parseRegionSelection({ ...valid, height: Number.POSITIVE_INFINITY })).toBeNull()
    expect(parseRegionSelection({ ...valid, viewportHeight: Number.NEGATIVE_INFINITY })).toBeNull()
    expect(parseRegionSelection({ ...valid, x: -1 })).toBeNull()
    expect(parseRegionSelection({ ...valid, y: -0.5 })).toBeNull()
    for (const key of ['width', 'height', 'viewportWidth', 'viewportHeight']) {
      expect(parseRegionSelection({ ...valid, [key]: 0 })).toBeNull()
      expect(parseRegionSelection({ ...valid, [key]: -5 })).toBeNull()
    }
    for (const key of Object.keys(valid)) {
      expect(parseRegionSelection({ ...valid, [key]: 1_000_001 })).toBeNull()
    }
  })
})
