import { BRIDGE_METHODS, type CheckfyBridge } from '../../shared/ipc'

const DEFAULTS: CheckfyBridge = {
  getAppInfo: () => Promise.resolve({ name: 'CHECKFY', version: '0.0.0-test' })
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
