import { parseShortcutPreferences } from '../../shared/shortcuts'
import { handleInvoke } from '../ipc'
import type { SettingsStore } from '../settings-store'
import type { ShortcutManager } from './shortcut-manager'

export function registerShortcutIpc(deps: {
  manager: ShortcutManager
  settings: SettingsStore
}): void {
  const { manager, settings } = deps

  handleInvoke('shortcut:get-status', () => manager.getStatus())

  // The contract types the argument as ShortcutPreferences, but the renderer is
  // untrusted, so it is validated here as `unknown`.
  handleInvoke('shortcut:apply', (arg: unknown) => {
    const prefs = parseShortcutPreferences(arg)
    if (prefs === null) throw new Error('shortcut:apply: invalid preferences')
    // The choice is stored even when registration fails: the status tells the
    // user whether the key works, and a later launch retries the stored choice.
    settings.update({ printScreenShortcut: prefs.printScreen })
    return manager.apply(prefs)
  })
}
