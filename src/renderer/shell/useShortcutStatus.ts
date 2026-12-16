import { useEffect, useState } from 'react'
import type { ShortcutStatus } from '../../shared/shortcuts'
import { getBridge } from '../bridge'

/**
 * The shortcut status main reports, read once on mount. It is `null` until the answer arrives, and stays
 * `null` after a rejection or without a bridge: the caller shows nothing rather than guess a state.
 */
export function useShortcutStatus(): ShortcutStatus | null {
  const [status, setStatus] = useState<ShortcutStatus | null>(null)

  useEffect(() => {
    let mounted = true
    // Promise.resolve().then also catches a synchronous throw from getBridge().
    Promise.resolve()
      .then(() => getBridge().getShortcutStatus())
      .then(
        (next) => {
          if (mounted) setStatus(next)
        },
        () => {
          // The status stays null: it is not something to guess.
        }
      )
    return () => {
      mounted = false
    }
  }, [])

  return status
}
