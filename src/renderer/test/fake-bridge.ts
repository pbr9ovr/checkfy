import { BRIDGE_METHODS, type CheckfyBridge } from '../../shared/ipc'
import { SHORTCUT_ACCELERATORS, type ShortcutPreferences, type ShortcutStatus } from '../../shared/shortcuts'

/** The status the fake bridge reports: Ctrl+Shift+F9 active, Print Screen not requested. */
export const FAKE_SHORTCUT_STATUS: ShortcutStatus = {
  primary: {
    key: 'primary',
    accelerator: SHORTCUT_ACCELERATORS.primary,
    requested: true,
    state: 'active',
    reason: null
  },
  printScreen: {
    key: 'print-screen',
    accelerator: SHORTCUT_ACCELERATORS['print-screen'],
    requested: false,
    state: 'off',
    reason: null
  }
}

function appliedStatus(prefs: ShortcutPreferences): ShortcutStatus {
  return {
    primary: FAKE_SHORTCUT_STATUS.primary,
    printScreen: {
      ...FAKE_SHORTCUT_STATUS.printScreen,
      requested: prefs.printScreen,
      state: prefs.printScreen ? 'active' : 'off'
    }
  }
}

const DEFAULTS: CheckfyBridge = {
  getAppInfo: () => Promise.resolve({ name: 'CHECKFY', version: '0.0.0-test' }),
  getShortcutStatus: () => Promise.resolve(FAKE_SHORTCUT_STATUS),
  applyShortcuts: (prefs) => Promise.resolve(appliedStatus(prefs)),
  getCaptureFrame: () => Promise.resolve({ ok: false, reason: 'no-session' }),
  submitRegion: () => Promise.resolve({ ok: true }),
  cancelCapture: () => Promise.resolve(undefined)
}

/**
 * Installs `window.checkfy` with a default for every bridge method; `overrides` replace the
 * defaults. Returns the installed object. `setup.ts` deletes it after each test.
 */
export function installFakeBridge(overrides: Partial<CheckfyBridge> = {}): CheckfyBridge {
  const bridge = { ...DEFAULTS, ...overrides }
  for (const method of BRIDGE_METHODS) {
    if (typeof bridge[method] !== 'function') {
      throw new Error(`installFakeBridge: no default for ${method}`)
    }
  }
  window.checkfy = bridge
  return bridge
}
