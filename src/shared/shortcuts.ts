// Shortcut keys, their Electron accelerators and the status shapes the main
// process reports. No Node or DOM APIs: `src/shared` is compiled by both the
// node and the web projects.

export type ShortcutKey = 'primary' | 'print-screen'

/** Electron accelerator strings. `primary` is fixed by the product request. */
export const SHORTCUT_ACCELERATORS = {
  primary: 'Control+Shift+F9',
  'print-screen': 'PrintScreen'
} as const satisfies Record<ShortcutKey, string>

/** `active`: registered and working. `off`: not requested. `failed`: requested but not working. */
export type ShortcutState = 'active' | 'off' | 'failed'

/**
 * Why a requested shortcut is not working:
 * - `in-use`: `register()` returned false, or returned true but `isRegistered()`
 *   said no. Windows refused the key, normally because another app holds it.
 * - `windows-setting`: the Windows option "Use the Print screen key to open
 *   screen capture" is on, so Print Screen never reaches CHECKFY even when
 *   registration returns true.
 * - `error`: `register()` threw.
 */
export type ShortcutFailureReason = 'in-use' | 'windows-setting' | 'error'

export interface ShortcutBindingStatus {
  key: ShortcutKey
  accelerator: string
  /** The user's choice. Always true for `primary`. */
  requested: boolean
  /** What actually happened. */
  state: ShortcutState
  /** Non-null exactly when `state` is `failed`. */
  reason: ShortcutFailureReason | null
}

export interface ShortcutStatus {
  primary: ShortcutBindingStatus
  printScreen: ShortcutBindingStatus
}

export interface ShortcutPreferences {
  printScreen: boolean
}

/**
 * Validates preferences read from disk or sent by the renderer. Returns a
 * fresh object with only `printScreen`, or null.
 */
export function parseShortcutPreferences(value: unknown): ShortcutPreferences | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { printScreen } = value as Record<string, unknown>
  if (typeof printScreen !== 'boolean') return null
  return { printScreen }
}
