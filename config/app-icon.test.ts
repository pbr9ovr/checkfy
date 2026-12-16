import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  Tray: class {},
  Menu: { buildFromTemplate: () => ({}) },
  nativeImage: { createFromBitmap: () => ({}) }
}))

import { trayIconBitmap } from '../src/main/lifecycle'
import { PALETTE } from '../src/shared/palette'
import { APP_ICON_SIZES, appIconBitmap, appIconPlugin, buildIco } from './app-icon'

/** The BGRA bytes of a palette colour, derived from its hex digits independently of the code under test. */
function bgraOf(colour: string): number[] {
  const [red, green, blue] = Buffer.from(colour.slice(1), 'hex')
  return [blue, green, red, 255]
}

function pixelAt(bitmap: Buffer, size: number, x: number, y: number): number[] {
  const at = (y * size + x) * 4
  return [...bitmap.subarray(at, at + 4)]
}

interface IcoEntry {
  width: number
  height: number
  planes: number
  bpp: number
  size: number
  offset: number
}

function readEntries(ico: Buffer): IcoEntry[] {
  const count = ico.readUInt16LE(4)
  return Array.from({ length: count }, (_, index) => {
    const at = 6 + index * 16
    return {
      width: ico.readUInt8(at),
      height: ico.readUInt8(at + 1),
      planes: ico.readUInt16LE(at + 4),
      bpp: ico.readUInt16LE(at + 6),
      size: ico.readUInt32LE(at + 8),
      offset: ico.readUInt32LE(at + 12)
    }
  })
}

function iconImages(): { size: number; bgra: Buffer }[] {
  return APP_ICON_SIZES.map((size) => ({ size, bgra: appIconBitmap(size) }))
}

describe('appIconBitmap', () => {
  it.each([16, 32])('matches the tray mark at %i px', (size) => {
    expect(appIconBitmap(size).equals(trayIconBitmap(size))).toBe(true)
  })

  it.each(APP_ICON_SIZES)('every %i px icon pixel is PALETTE charcoal or mint with alpha 255', (size) => {
    const bitmap = appIconBitmap(size)
    const charcoal = bgraOf(PALETTE.charcoal)
    const mint = bgraOf(PALETTE.mint)
    const inset = Math.round(size / 4)

    expect(bitmap.length).toBe(size * size * 4)
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const inside = x >= inset && x < size - inset && y >= inset && y < size - inset
        expect(pixelAt(bitmap, size, x, y)).toEqual(inside ? mint : charcoal)
      }
    }
  })
})

describe('buildIco', () => {
  it('writes a valid ICO', () => {
    const images = iconImages()
    const ico = buildIco(images)

    expect(ico.readUInt16LE(0)).toBe(0)
    expect(ico.readUInt16LE(2)).toBe(1)
    expect(ico.readUInt16LE(4)).toBe(images.length)
    expect(images.length).toBe(4)

    const entries = readEntries(ico)
    entries.forEach((entry, index) => {
      const size = images[index]?.size ?? 0
      const expectedByte = size === 256 ? 0 : size
      expect(entry.width).toBe(expectedByte)
      expect(entry.height).toBe(expectedByte)
      expect(entry.planes).toBe(1)
      expect(entry.bpp).toBe(32)
      expect(entry.size).toBe(40 + size * size * 4 + Math.ceil(size / 32) * 4 * size)

      expect(ico.readUInt32LE(entry.offset)).toBe(40)
      expect(ico.readInt32LE(entry.offset + 4)).toBe(size)
      expect(ico.readInt32LE(entry.offset + 8)).toBe(2 * size)
      expect(ico.readUInt16LE(entry.offset + 12)).toBe(1)
      expect(ico.readUInt16LE(entry.offset + 14)).toBe(32)
      expect(ico.readUInt32LE(entry.offset + 16)).toBe(0)
    })

    const ordered = [...entries].sort((a, b) => a.offset - b.offset)
    expect(ordered[0]?.offset).toBeGreaterThanOrEqual(6 + 16 * entries.length)
    ordered.forEach((entry, index) => {
      expect(entry.offset + entry.size).toBeLessThanOrEqual(ico.length)
      const next = ordered[index + 1]
      if (next !== undefined) {
        expect(next.offset).toBeGreaterThanOrEqual(entry.offset + entry.size)
      }
    })
  })

  it('stores the bottom row of the bitmap first, then an all-zero AND mask', () => {
    const top = [1, 2, 3, 255]
    const bottom = [4, 5, 6, 255]
    const bgra = Buffer.from([...top, ...top, ...bottom, ...bottom])
    const ico = buildIco([{ size: 2, bgra }])

    const [entry] = readEntries(ico)
    if (entry === undefined) {
      throw new Error('the ICO has no entry')
    }
    const pixels = entry.offset + 40
    expect([...ico.subarray(pixels, pixels + 8)]).toEqual([...bottom, ...bottom])
    expect([...ico.subarray(pixels + 8, pixels + 16)]).toEqual([...top, ...top])

    const mask = ico.subarray(pixels + 16, entry.offset + entry.size)
    expect(mask.length).toBe(Math.ceil(2 / 32) * 4 * 2)
    expect(mask.every((byte) => byte === 0)).toBe(true)
  })
})

describe('appIconPlugin', () => {
  it('emits icon.ico', () => {
    const plugin = appIconPlugin()
    expect(plugin.name).toBe('checkfy-app-icon')
    expect(plugin.apply).toBe('build')

    const hook = plugin.generateBundle
    if (typeof hook !== 'function') {
      throw new Error('generateBundle must be a plain function')
    }
    const emitted: { type: string; fileName: string; source: Buffer }[] = []
    const context = {
      emitFile(file: { type: string; fileName: string; source: Buffer }) {
        emitted.push(file)
        return 'reference'
      }
    }
    hook.call(context as never, {} as never, {} as never, false)

    expect(emitted).toHaveLength(1)
    expect(emitted[0]?.type).toBe('asset')
    expect(emitted[0]?.fileName).toBe('icon.ico')
    expect(emitted[0]?.source.equals(buildIco(iconImages()))).toBe(true)
  })
})
