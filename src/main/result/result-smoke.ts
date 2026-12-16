// A test-only seam for the result smoke test. It is live only when the smoke hooks are on (an
// unpackaged build started with CHECKFY_SMOKE_HOOKS=1): `index.ts` then swaps the real link opener for
// this recorder, so no browser opens during a smoke run.
// Every method is a closure, because `index.ts` hands them over unbound.

export const RESULT_SMOKE_HOOKS_KEY = '__checkfyResultSmoke'

export interface ResultSmokeHooks {
  openedLinks(): string[]
}

export function createSmokeLinkRecorder(): {
  openExternal(url: string): Promise<void>
  opened(): string[]
} {
  const urls: string[] = []

  return {
    openExternal(url) {
      urls.push(url)
      return Promise.resolve()
    },
    opened() {
      return [...urls]
    }
  }
}

export function installResultSmokeHooks(
  target: Record<string, unknown>,
  hooks: ResultSmokeHooks
): void {
  target[RESULT_SMOKE_HOOKS_KEY] = Object.freeze({ ...hooks })
}
