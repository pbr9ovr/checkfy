import type { RegionCapturedHandler } from './capture/capture-controller'

// A test-only seam for the smoke test. It is live only in an unpackaged build
// started with CHECKFY_SMOKE_HOOKS=1, and it keeps sizes, never pixels.

export const SMOKE_HOOKS_KEY = '__checkfySmoke'

export interface SmokeHooks {
  startCapture(): Promise<void>
  captures(): Array<{ width: number; height: number }>
}

export function smokeHooksEnabled(
  env: Readonly<Record<string, string | undefined>>,
  isPackaged: boolean
): boolean {
  return !isPackaged && env.CHECKFY_SMOKE_HOOKS === '1'
}

export function createSmokeRecorder(): {
  wrap(handler: RegionCapturedHandler): RegionCapturedHandler
  captures(): Array<{ width: number; height: number }>
} {
  const sizes: Array<{ width: number; height: number }> = []

  return {
    wrap(handler) {
      return (capture) => {
        sizes.push({ width: capture.width, height: capture.height })
        return handler(capture)
      }
    },
    captures() {
      return sizes.map((size) => ({ ...size }))
    }
  }
}

export function installSmokeHooks(target: Record<string, unknown>, hooks: SmokeHooks): void {
  target[SMOKE_HOOKS_KEY] = Object.freeze({ ...hooks })
}
