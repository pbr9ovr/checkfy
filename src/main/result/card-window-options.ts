import type { SecureWindowOptions } from '../window'

// The window options the result popup and the check status window share: a small frameless card (no OS
// frame, title bar or buttons) that stays on top of other windows, keeps out of the taskbar and is shown
// without taking keyboard focus. Each window adds its own view and bounds. `focusable` keeps its default, so
// a keyboard user can reach the card with Alt+Tab.
export const CARD_WINDOW_OPTIONS = {
  frame: false,
  resizable: false,
  movable: false,
  minimizable: false,
  maximizable: false,
  fullscreenable: false,
  skipTaskbar: true,
  alwaysOnTop: true,
  showWhenReady: false
} as const satisfies Omit<SecureWindowOptions, 'view'>
