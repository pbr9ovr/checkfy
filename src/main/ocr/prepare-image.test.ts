import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { Size } from '../../shared/region'

const electron = vi.hoisted(() => ({
  nativeImage: { createFromBuffer: vi.fn(), createFromBitmap: vi.fn() }
}))

vi.mock('electron', () => electron)

import {
  DARK_BACKGROUND_THRESHOLD,
  OCR_UPSCALE_LIMIT_PX,
  createOcrPreprocessor,
  electronImageFactory,
  invertColours,
  meanBrightness,
  ocrScaleFor,
  type BitmapImageLike,
  type ImageFactoryLike
} from './prepare-image'

interface FakeImage extends BitmapImageLike {
  resized?: FakeImage
  readonly resize: Mock<BitmapImageLike['resize']>
  readonly toPNG: Mock<BitmapImageLike['toPNG']>
}

function fakeImage(size: Size, pixels: Uint8Array, png: Uint8Array): FakeImage {
  const image: FakeImage = {
    getSize: () => size,
    resize: vi.fn<BitmapImageLike['resize']>((options) => {
      image.resized = fakeImage({ width: options.width, height: options.height }, pixels, png)
      return image.resized
    }),
    toBitmap: () => pixels,
    toPNG: vi.fn<BitmapImageLike['toPNG']>(() => png)
  }
  return image
}

function fakeFactory(source: BitmapImageLike, inverted: BitmapImageLike): ImageFactoryLike & {
  fromPng: ReturnType<typeof vi.fn>
  fromBitmap: ReturnType<typeof vi.fn>
} {
  return {
    fromPng: vi.fn(() => source),
    fromBitmap: vi.fn(() => inverted)
  }
}

const LIGHT = new Uint8Array([240, 240, 240, 255, 250, 250, 250, 255])
const DARK = new Uint8Array([10, 20, 30, 255, 0, 0, 0, 255])
const input = (width: number, height: number) => ({
  png: new Uint8Array([1, 2, 3]),
  width,
  height
})

describe('ocrScaleFor', () => {
  it('doubles up to 2000 px and keeps larger images', () => {
    expect(OCR_UPSCALE_LIMIT_PX).toBe(2000)
    expect(ocrScaleFor({ width: 720, height: 480 })).toBe(2)
    expect(ocrScaleFor({ width: 2000, height: 10 })).toBe(2)
    expect(ocrScaleFor({ width: 10, height: 2000 })).toBe(2)
    expect(ocrScaleFor({ width: 2001, height: 10 })).toBe(1)
  })
})

describe('meanBrightness', () => {
  it('averages colour bytes and ignores alpha', () => {
    expect(meanBrightness(new Uint8Array([10, 20, 30, 0]))).toBe(20)
    expect(meanBrightness(new Uint8Array([0, 0, 0, 255, 90, 90, 90, 255]))).toBe(45)
    expect(meanBrightness(new Uint8Array(0))).toBe(255)
  })

  it('ignores trailing bytes that do not make a whole pixel', () => {
    expect(meanBrightness(new Uint8Array([30, 30, 30, 255, 200, 200]))).toBe(30)
  })
})

describe('invertColours', () => {
  it('inverts colour bytes, keeps alpha and does not mutate the input', () => {
    const source = new Uint8Array([10, 20, 30, 77, 255, 0, 128, 255])
    const result = invertColours(source)
    expect(Array.from(result)).toEqual([245, 235, 225, 77, 0, 255, 127, 255])
    expect(Array.from(source)).toEqual([10, 20, 30, 77, 255, 0, 128, 255])
    expect(result).not.toBe(source)
  })
})

describe('createOcrPreprocessor', () => {
  let png: Uint8Array

  beforeEach(() => {
    png = new Uint8Array([9, 9, 9])
  })

  it('upscales a small light image and returns it as PNG without inverting', () => {
    expect(DARK_BACKGROUND_THRESHOLD).toBe(128)
    const source = fakeImage({ width: 720, height: 480 }, LIGHT, png)
    const factory = fakeFactory(source, fakeImage({ width: 1, height: 1 }, LIGHT, png))
    const prepared = createOcrPreprocessor(factory)(input(720, 480))

    expect(factory.fromPng).toHaveBeenCalledWith(new Uint8Array([1, 2, 3]))
    expect(source.resize).toHaveBeenCalledWith({ width: 1440, height: 960, quality: 'best' })
    expect(factory.fromBitmap).not.toHaveBeenCalled()
    expect(prepared).toBe(png)
    expect(source.resized?.toPNG).toHaveBeenCalledTimes(1)
    expect(source.toPNG).not.toHaveBeenCalled()
  })

  it('inverts a dark image after upscaling', () => {
    const invertedPng = new Uint8Array([7, 7])
    const source = fakeImage({ width: 400, height: 300 }, DARK, png)
    const inverted = fakeImage({ width: 800, height: 600 }, LIGHT, invertedPng)
    const factory = fakeFactory(source, inverted)
    const prepared = createOcrPreprocessor(factory)(input(400, 300))

    expect(factory.fromBitmap).toHaveBeenCalledTimes(1)
    const [pixels, size] = factory.fromBitmap.mock.calls[0] as [Uint8Array, Size]
    expect(Array.from(pixels)).toEqual([245, 235, 225, 255, 255, 255, 255, 255])
    expect(size).toEqual({ width: 800, height: 600 })
    expect(prepared).toBe(invertedPng)
  })

  it('keeps the size of a large image', () => {
    const source = fakeImage({ width: 2001, height: 900 }, LIGHT, png)
    const factory = fakeFactory(source, fakeImage({ width: 1, height: 1 }, LIGHT, png))
    const prepared = createOcrPreprocessor(factory)(input(2001, 900))

    expect(source.resize).not.toHaveBeenCalled()
    expect(prepared).toBe(png)
    expect(source.toPNG).toHaveBeenCalledTimes(1)
  })

  it('lets a failure propagate', () => {
    const factory: ImageFactoryLike = {
      fromPng: () => {
        throw new Error('bad png')
      },
      fromBitmap: vi.fn()
    }
    expect(() => createOcrPreprocessor(factory)(input(10, 10))).toThrow('bad png')
  })
})

describe('electronImageFactory', () => {
  it('uses nativeImage.createFromBuffer and createFromBitmap', () => {
    const decoded = { tag: 'decoded' }
    const built = { tag: 'built' }
    electron.nativeImage.createFromBuffer.mockReturnValue(decoded)
    electron.nativeImage.createFromBitmap.mockReturnValue(built)
    const factory = electronImageFactory()

    expect(factory.fromPng(new Uint8Array([1, 2, 3]))).toBe(decoded)
    const [buffer] = electron.nativeImage.createFromBuffer.mock.calls[0] as [Buffer]
    expect(Buffer.isBuffer(buffer)).toBe(true)
    expect(Array.from(buffer)).toEqual([1, 2, 3])

    const size = { width: 1, height: 2 }
    expect(factory.fromBitmap(new Uint8Array([4, 5, 6, 7]), size)).toBe(built)
    const [pixels, passedSize] = electron.nativeImage.createFromBitmap.mock.calls[0] as [
      Buffer,
      Size
    ]
    expect(Buffer.isBuffer(pixels)).toBe(true)
    expect(Array.from(pixels)).toEqual([4, 5, 6, 7])
    expect(passedSize).toEqual(size)
  })
})
