import {
  SHORTCUT_ACCELERATORS,
  type ShortcutBindingStatus,
  type ShortcutFailureReason,
  type ShortcutKey,
  type ShortcutPreferences,
  type ShortcutState,
  type ShortcutStatus
} from '../../shared/shortcuts'
import type { SnippingKeySetting } from './print-screen-setting'

/** Electron's `globalShortcut` satisfies this. */
export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean
  unregister(accelerator: string): void
  isRegistered(accelerator: string): boolean
}

export interface ShortcutManagerDeps {
  globalShortcut: GlobalShortcutLike
  readPrintScreenSetting: () => Promise<SnippingKeySetting>
  onTrigger: () => void
}

export interface ShortcutManager {
  apply(prefs: ShortcutPreferences): Promise<ShortcutStatus>
  getStatus(): ShortcutStatus
  dispose(): void
}

interface Binding {
  key: ShortcutKey
  accelerator: string
  /** True only after this manager's own confirmed registration. */
  held: boolean
  requested: boolean
  state: ShortcutState
  reason: ShortcutFailureReason | null
}

function createBinding(key: ShortcutKey, requested: boolean): Binding {
  return {
    key,
    accelerator: SHORTCUT_ACCELERATORS[key],
    held: false,
    requested,
    state: 'off',
    reason: null
  }
}

function toStatus(binding: Binding): ShortcutBindingStatus {
  return {
    key: binding.key,
    accelerator: binding.accelerator,
    requested: binding.requested,
    state: binding.state,
    reason: binding.state === 'failed' ? binding.reason : null
  }
}

export function createShortcutManager(deps: ShortcutManagerDeps): ShortcutManager {
  const { globalShortcut, readPrintScreenSetting, onTrigger } = deps
  const primary = createBinding('primary', true)
  const printScreen = createBinding('print-screen', false)

  function fail(binding: Binding, reason: ShortcutFailureReason): void {
    binding.held = false
    binding.state = 'failed'
    binding.reason = reason
  }

  /** A binding counts as held only when `register` and `isRegistered` both say so. */
  function tryRegister(binding: Binding): void {
    let registered: boolean
    try {
      registered = globalShortcut.register(binding.accelerator, onTrigger)
    } catch {
      fail(binding, 'error')
      return
    }
    if (!registered || !globalShortcut.isRegistered(binding.accelerator)) {
      fail(binding, 'in-use')
      return
    }
    binding.held = true
    binding.state = 'active'
    binding.reason = null
  }

  /** Only a binding this manager holds is ever unregistered. */
  function release(binding: Binding): void {
    if (!binding.held) return
    globalShortcut.unregister(binding.accelerator)
    binding.held = false
  }

  function getStatus(): ShortcutStatus {
    return { primary: toStatus(primary), printScreen: toStatus(printScreen) }
  }

  async function applyNow(prefs: ShortcutPreferences): Promise<ShortcutStatus> {
    if (!primary.held) tryRegister(primary)

    if (prefs.printScreen) {
      const setting = await readPrintScreenSetting().catch((): SnippingKeySetting => 'unknown')
      if (setting === 'on') {
        release(printScreen)
        fail(printScreen, 'windows-setting')
      } else if (!printScreen.held) {
        tryRegister(printScreen)
      }
    } else {
      release(printScreen)
      printScreen.state = 'off'
      printScreen.reason = null
    }

    printScreen.requested = prefs.printScreen
    return getStatus()
  }

  // `apply` awaits the Windows setting, so two calls could otherwise interleave
  // and leave the older choice registered. They run one after the other.
  let queue: Promise<unknown> = Promise.resolve()

  return {
    apply(prefs) {
      const run = queue.then(() => applyNow(prefs))
      queue = run.catch(() => undefined)
      return run
    },

    getStatus,

    dispose() {
      release(primary)
      release(printScreen)
    }
  }
}
