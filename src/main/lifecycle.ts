import { Menu, nativeImage, Tray } from 'electron'
import { COPY } from '../shared/copy'
import { PALETTE } from '../shared/palette'
import type { ShortcutStatus } from '../shared/shortcuts'

/**
 * Subscribing to `window-all-closed` stops Electron's default quit, so closing
 * the shell leaves the app running with its tray and shortcut.
 */
export function keepRunningWithoutWindows(app: {
  on(event: 'window-all-closed', listener: () => void): unknown
}): void {
  app.on('window-all-closed', () => {})
}

/** One 8-bit channel of a palette colour; `from` is the index of its first hex digit. */
function channel(colour: string, from: number): number {
  return Number.parseInt(colour.slice(from, from + 2), 16)
}

/** The BGRA bytes of a palette colour, fully opaque. This is the native order on Windows. */
function bgra(colour: string): readonly [number, number, number, number] {
  return [channel(colour, 5), channel(colour, 3), channel(colour, 1), 255]
}

/** A charcoal square with a mint square inset on every side, as `size × size × 4` BGRA bytes. */
export function trayIconBitmap(size: number): Buffer {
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

/**
 * The tray is the only surface left once the shell is closed, so its tooltip
 * promises Ctrl+Shift+F9 only while that shortcut is registered and working.
 */
export function trayTooltipFor(status: ShortcutStatus): string {
  return status.primary.state === 'active' ? COPY.tray.tooltip : COPY.tray.tooltipInactive
}

export function createAppTray(deps: {
  status: ShortcutStatus
  onOpen: () => void
  onQuit: () => void
}): Tray {
  const { status, onOpen, onQuit } = deps

  const image = nativeImage.createFromBitmap(trayIconBitmap(16), { width: 16, height: 16 })
  image.addRepresentation({ scaleFactor: 2, width: 32, height: 32, buffer: trayIconBitmap(32) })

  const tray = new Tray(image)
  tray.setToolTip(trayTooltipFor(status))
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: COPY.tray.open, click: onOpen },
      { type: 'separator' },
      { label: COPY.tray.quit, click: onQuit }
    ])
  )
  tray.on('click', onOpen)
  return tray
}
