// Makes a captured region readable for Tesseract. Tesseract 4 and later read
// dark text on a light background and need larger glyphs than a 96-DPI screen
// gives, so a small capture is doubled and a dark one is inverted. Everything
// here is pure except `electronImageFactory`, and nothing is written to disk.

import { nativeImage } from 'electron'
import type { CroppedCapture } from '../../shared/capture'
import type { Size } from '../../shared/region'

/** A capture whose longer side is at most this many pixels is doubled before reading. */
export const OCR_UPSCALE_LIMIT_PX = 2000

/** A mean brightness below this (0 to 255) means light text on a dark background. */
export const DARK_BACKGROUND_THRESHOLD = 128

/** How much to enlarge a capture of this size before reading it. */
export function ocrScaleFor(size: Size): 1 | 2 {
  return Math.max(size.width, size.height) <= OCR_UPSCALE_LIMIT_PX ? 2 : 1
}

/**
 * The mean of the first three bytes of every 4-byte pixel, from 0 to 255. The
 * weights are equal, so BGRA and RGBA byte order give the same answer and the
 * alpha byte is ignored. An empty buffer counts as white.
 */
export function meanBrightness(pixels: Uint8Array): number {
  const count = Math.floor(pixels.length / 4)
  if (count === 0) return 255
  let sum = 0
  for (let i = 0; i < count; i += 1) {
    const at = i * 4
    sum += pixels[at] + pixels[at + 1] + pixels[at + 2]
  }
  return sum / (count * 3)
}

/** A copy of the pixels with every colour byte flipped and the alpha byte kept. */
export function invertColours(pixels: Uint8Array): Uint8Array {
  const inverted = new Uint8Array(pixels)
  for (let at = 0; at + 3 < inverted.length; at += 4) {
    inverted[at] = 255 - inverted[at]
    inverted[at + 1] = 255 - inverted[at + 1]
    inverted[at + 2] = 255 - inverted[at + 2]
  }
  return inverted
}

/** The slice of Electron's `NativeImage` this file uses. */
export interface BitmapImageLike {
  getSize(): Size
  resize(options: { width: number; height: number; quality: 'best' }): BitmapImageLike
  toBitmap(): Uint8Array
  toPNG(): Uint8Array
}

export interface ImageFactoryLike {
  fromPng(png: Uint8Array): BitmapImageLike
  fromBitmap(pixels: Uint8Array, size: Size): BitmapImageLike
}

/**
 * Builds the step that turns a cropped capture into the PNG bytes handed to
 * the OCR engine: doubled when it is small, inverted when it is mostly dark.
 * A failure propagates, so the engine rejects and the review says the image
 * could not be read.
 */
export function createOcrPreprocessor(
  images: ImageFactoryLike
): (image: CroppedCapture) => Uint8Array {
  return (image) => {
    let prepared = images.fromPng(image.png)
    const { width, height } = prepared.getSize()
    if (ocrScaleFor({ width, height }) === 2) {
      prepared = prepared.resize({ width: width * 2, height: height * 2, quality: 'best' })
    }
    const pixels = prepared.toBitmap()
    if (meanBrightness(pixels) < DARK_BACKGROUND_THRESHOLD) {
      return images.fromBitmap(invertColours(pixels), prepared.getSize()).toPNG()
    }
    return prepared.toPNG()
  }
}

/** The only Electron-bound part: decodes and encodes through `nativeImage`. */
export function electronImageFactory(): ImageFactoryLike {
  return {
    fromPng: (png) => nativeImage.createFromBuffer(Buffer.from(png)),
    fromBitmap: (pixels, size) => nativeImage.createFromBitmap(Buffer.from(pixels), size)
  }
}
