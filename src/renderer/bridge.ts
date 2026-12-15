import type { CheckfyBridge } from '../shared/ipc'

/** The preload bridge. Its error is for developers: it is never rendered. */
export function getBridge(): CheckfyBridge {
  // The type says the bridge is always there; it is missing outside Electron and in tests.
  const bridge = window.checkfy as CheckfyBridge | undefined
  if (bridge === undefined) {
    throw new Error('CHECKFY bridge is not available')
  }
  return bridge
}
