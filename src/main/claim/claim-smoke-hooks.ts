import type { ClaimTextReading } from '../ocr/ocr-engine'
import type { ClaimConfirmedHandler } from './claim-flow'

// A test-only seam for the claim smoke test. It is live only when the smoke hooks are on (an
// unpackaged build started with CHECKFY_SMOKE_HOOKS=1), and it keeps lengths, never text.

export const CLAIM_SMOKE_HOOKS_KEY = '__checkfyClaimSmoke'

export interface ClaimSmokeHooks {
  recognize(png: Uint8Array, width: number, height: number): Promise<ClaimTextReading>
  confirmed(): Array<{ length: number }>
}

export function createClaimSmokeRecorder(): {
  wrap(handler: ClaimConfirmedHandler): ClaimConfirmedHandler
  confirmed(): Array<{ length: number }>
} {
  const lengths: Array<{ length: number }> = []

  return {
    wrap(handler) {
      return (claim, context) => {
        lengths.push({ length: claim.text.length })
        return handler(claim, context)
      }
    },
    confirmed() {
      return lengths.map((entry) => ({ ...entry }))
    }
  }
}

export function installClaimSmokeHooks(
  target: Record<string, unknown>,
  hooks: ClaimSmokeHooks
): void {
  target[CLAIM_SMOKE_HOOKS_KEY] = Object.freeze({ ...hooks })
}
