import type { Plugin } from 'vite'
import { PALETTE } from '../src/shared/palette'

/** The sizes stored in `icon.ico`: the Windows taskbar, Start Menu, toast header and installer pick from these. */
export const APP_ICON_SIZES = [16, 32, 48, 256] as const

/** One 8-bit channel of a palette colour; `from` is the index of its first hex digit. */
function channel(colour: string, from: number): number {
  return Number.parseInt(colour.slice(from, from + 2), 16)
}

/** The BGRA bytes of a palette colour, fully opaque. This is the native order on Windows. */
function bgra(colour: string): readonly [number, number, number, number] {
  return [channel(colour, 5), channel(colour, 3), channel(colour, 1), 255]
}

/**
 * A charcoal square with a mint square inset on every side, as `size × size × 4` BGRA bytes, top-down.
 * It is the same mark as `trayIconBitmap` in `src/main/lifecycle.ts`. That module imports Electron at
 * its top level, which cannot load inside the Vite config, so the mark is repeated here and a test
 * keeps the two equal.
 */
export function appIconBitmap(size: number): Buffer {
  const background = bgra(PALETTE.charcoal)
  const mark = bgra(PALETTE.mint)
  const inset = Math.round(size / 4)
  const bitmap = Buffer.alloc(size * size * 4)

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const inside = x >= inset && x < size - inset && y >= inset && y < size - inset
      bitmap.set(inside ? mark : background, (y * size + x) * 4)
    }
  }
  return bitmap
}

const ICON_DIR_BYTES = 6
const ICON_ENTRY_BYTES = 16
const BITMAP_HEADER_BYTES = 40

/**
 * An ICO with one 32 bpp image per entry. Each image is a `BITMAPINFOHEADER` whose height counts the
 * pixel rows and the mask rows (twice `size`), the pixel rows bottom-up, then an all-zero AND mask.
 */
export function buildIco(images: ReadonlyArray<{ size: number; bgra: Buffer }>): Buffer {
  const maskRowBytes = (size: number): number => Math.ceil(size / 32) * 4
  const imageBytes = (size: number): number =>
    BITMAP_HEADER_BYTES + size * size * 4 + maskRowBytes(size) * size

  const directoryBytes = ICON_DIR_BYTES + ICON_ENTRY_BYTES * images.length
  const total = images.reduce((sum, image) => sum + imageBytes(image.size), directoryBytes)
  const ico = Buffer.alloc(total)

  ico.writeUInt16LE(0, 0)
  ico.writeUInt16LE(1, 2)
  ico.writeUInt16LE(images.length, 4)

  let offset = directoryBytes
  images.forEach(({ size, bgra: pixels }, index) => {
    const entry = ICON_DIR_BYTES + ICON_ENTRY_BYTES * index
    const dimension = size >= 256 ? 0 : size
    ico.writeUInt8(dimension, entry)
    ico.writeUInt8(dimension, entry + 1)
    ico.writeUInt16LE(1, entry + 4)
    ico.writeUInt16LE(32, entry + 6)
    ico.writeUInt32LE(imageBytes(size), entry + 8)
    ico.writeUInt32LE(offset, entry + 12)

    ico.writeUInt32LE(BITMAP_HEADER_BYTES, offset)
    ico.writeInt32LE(size, offset + 4)
    ico.writeInt32LE(size * 2, offset + 8)
    ico.writeUInt16LE(1, offset + 12)
    ico.writeUInt16LE(32, offset + 14)

    const rowBytes = size * 4
    const pixelStart = offset + BITMAP_HEADER_BYTES
    for (let row = 0; row < size; row += 1) {
      const from = (size - 1 - row) * rowBytes
      pixels.copy(ico, pixelStart + row * rowBytes, from, from + rowBytes)
    }

    offset += imageBytes(size)
  })
  return ico
}

/**
 * Vite plugin that writes `icon.ico` into the build output (`out/main/icon.ico` for the main build).
 * The icon is generated from `PALETTE`, so it can never drift from the colours the app uses.
 */
export function appIconPlugin(): Plugin {
  return {
    name: 'checkfy-app-icon',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'icon.ico',
        source: buildIco(APP_ICON_SIZES.map((size) => ({ size, bgra: appIconBitmap(size) })))
      })
    }
  }
}
