import { beforeEach, describe, expect, it, vi } from 'vitest'
import { COPY } from '../shared/copy'
import { PALETTE } from '../shared/palette'
import type { ShortcutStatus } from '../shared/shortcuts'

const fakes = vi.hoisted(() => {
  class FakeImage {
    representations: Array<{ scaleFactor: number; width: number; height: number; buffer: Buffer }> = []
    constructor(
      readonly bitmap: Buffer,
      readonly size: { width: number; height: number }
    ) {}

    addRepresentation(representation: {
      scaleFactor: number
      width: number
      height: number
      buffer: Buffer
    }) {
      this.representations.push(representation)
    }
  }

  class FakeTray {
    toolTip: string | null = null
    contextMenu: unknown = null
    handlers = new Map<string, () => void>()
    constructor(readonly image: FakeImage) {
      trays.push(this)
    }

    setToolTip(tip: string) {
      this.toolTip = tip
    }

    setContextMenu(menu: unknown) {
      this.contextMenu = menu
    }

    on(event: string, handler: () => void) {
      this.handlers.set(event, handler)
    }
  }

  const trays: FakeTray[] = []
  const nativeImage = {
    createFromBitmap: vi.fn(
      (bitmap: Buffer, size: { width: number; height: number }) => new FakeImage(bitmap, size)
    )
  }
  const Menu = {
    buildFromTemplate: vi.fn((template: unknown[]) => ({ template }))
  }

  return { FakeTray, trays, nativeImage, Menu }
})

vi.mock('electron', () => ({
  Tray: fakes.FakeTray,
  Menu: fakes.Menu,
  nativeImage: fakes.nativeImage
}))

import { createAppTray, keepRunningWithoutWindows, trayIconBitmap, trayTooltipFor } from './lifecycle'

const READY: ShortcutStatus = {
  primary: { key: 'primary', accelerator: 'Control+Shift+F9', requested: true, state: 'active', reason: null },
  printScreen: { key: 'print-screen', accelerator: 'PrintScreen', requested: false, state: 'off', reason: null }
}
const PRIMARY_FAILED: ShortcutStatus = {
  ...READY,
  primary: { ...READY.primary, state: 'failed', reason: 'in-use' }
}

const channel = (hex: string, from: number) => Number.parseInt(hex.slice(from, from + 2), 16)
const bgra = (hex: string) => [channel(hex, 5), channel(hex, 3), channel(hex, 1), 255]

beforeEach(() => {
  fakes.trays.length = 0
  fakes.nativeImage.createFromBitmap.mockClear()
  fakes.Menu.buildFromTemplate.mockClear()
})

describe('keepRunningWithoutWindows', () => {
  it('window-all-closed listener does not quit', () => {
    const on = vi.fn()
    const quit = vi.fn()

    keepRunningWithoutWindows({ on })

    expect(on).toHaveBeenCalledTimes(1)
    expect(on.mock.calls[0]![0]).toBe('window-all-closed')
    const listener = on.mock.calls[0]![1] as () => void
    expect(typeof listener).toBe('function')
    expect(() => listener()).not.toThrow()
    expect(quit).not.toHaveBeenCalled()
  })
})

describe('trayIconBitmap', () => {
  it.each([16, 32])(
    'trayIconBitmap(%i) has size×size×4 bytes, only charcoal and mint BGRA pixels with alpha 255, and both colours present',
    (size) => {
      const bitmap = trayIconBitmap(size)
      const charcoal = bgra(PALETTE.charcoal)
      const mint = bgra(PALETTE.mint)
      const inset = Math.round(size / 4)

      expect(bitmap.length).toBe(size * size * 4)

      const pixelAt = (x: number, y: number) => Array.from(bitmap.subarray((y * size + x) * 4, (y * size + x) * 4 + 4))
      let charcoalCount = 0
      let mintCount = 0
      for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
          const pixel = pixelAt(x, y)
          const insideMint = x >= inset && x < size - inset && y >= inset && y < size - inset
          expect(pixel).toEqual(insideMint ? mint : charcoal)
          if (insideMint) mintCount += 1
          else charcoalCount += 1
        }
      }

      expect(charcoalCount).toBeGreaterThan(0)
      expect(mintCount).toBe((size - 2 * inset) ** 2)
    }
  )
})

describe('trayTooltipFor', () => {
  it('promises Ctrl+Shift+F9 only while the primary shortcut is active', () => {
    expect(trayTooltipFor(READY)).toBe(COPY.tray.tooltip)
    expect(trayTooltipFor(PRIMARY_FAILED)).toBe(COPY.tray.tooltipInactive)
    expect(trayTooltipFor({ ...READY, primary: { ...READY.primary, state: 'off' } })).toBe(COPY.tray.tooltipInactive)
  })

  it('ignores the Print Screen binding', () => {
    const printScreenFailed: ShortcutStatus = {
      ...READY,
      printScreen: { ...READY.printScreen, requested: true, state: 'failed', reason: 'windows-setting' }
    }
    expect(trayTooltipFor(printScreenFailed)).toBe(COPY.tray.tooltip)
  })
})

describe('createAppTray', () => {
  it('createAppTray sets the COPY tooltip and an Open/separator/Quit menu', () => {
    const tray = createAppTray({ status: READY, onOpen: vi.fn(), onQuit: vi.fn() })

    const fake = fakes.trays[0]!
    expect(tray).toBe(fake)
    expect(fake.toolTip).toBe(COPY.tray.tooltip)
    const template = fakes.Menu.buildFromTemplate.mock.calls[0]![0] as Array<Record<string, unknown>>
    expect(template.map((item) => item.label ?? item.type)).toEqual([COPY.tray.open, 'separator', COPY.tray.quit])
    expect(fake.contextMenu).toEqual({ template })
  })

  it('createAppTray sets the inactive tooltip when Ctrl+Shift+F9 failed', () => {
    createAppTray({ status: PRIMARY_FAILED, onOpen: vi.fn(), onQuit: vi.fn() })

    expect(fakes.trays[0]!.toolTip).toBe(COPY.tray.tooltipInactive)
  })

  it('builds the icon from 16 and 32 px BGRA bitmaps', () => {
    createAppTray({ status: READY, onOpen: vi.fn(), onQuit: vi.fn() })

    expect(fakes.nativeImage.createFromBitmap).toHaveBeenCalledTimes(1)
    const [bitmap, size] = fakes.nativeImage.createFromBitmap.mock.calls[0]!
    expect(size).toEqual({ width: 16, height: 16 })
    expect(bitmap.equals(trayIconBitmap(16))).toBe(true)

    const image = fakes.trays[0]!.image
    expect(image.representations).toHaveLength(1)
    const representation = image.representations[0]!
    expect(representation.scaleFactor).toBe(2)
    expect(representation.width).toBe(32)
    expect(representation.height).toBe(32)
    expect(representation.buffer.equals(trayIconBitmap(32))).toBe(true)
  })

  it('tray click and Open call onOpen; Quit calls onQuit', () => {
    const onOpen = vi.fn()
    const onQuit = vi.fn()
    createAppTray({ status: READY, onOpen, onQuit })

    fakes.trays[0]!.handlers.get('click')!()
    expect(onOpen).toHaveBeenCalledTimes(1)

    const template = fakes.Menu.buildFromTemplate.mock.calls[0]![0] as Array<{ label?: string; click?: () => void }>
    template.find((item) => item.label === COPY.tray.open)!.click!()
    expect(onOpen).toHaveBeenCalledTimes(2)
    expect(onQuit).not.toHaveBeenCalled()

    template.find((item) => item.label === COPY.tray.quit)!.click!()
    expect(onQuit).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledTimes(2)
  })
})
