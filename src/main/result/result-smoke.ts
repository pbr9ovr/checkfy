import type { NotificationLike } from './toast'

// A test-only seam for the result smoke test. It is live only when the smoke hooks are on (an
// unpackaged build started with CHECKFY_SMOKE_HOOKS=1): `index.ts` then swaps the real toast and the
// real link opener for these recorders, so no toast appears and no browser opens during a smoke run.
// Every method is a closure, because `index.ts` hands them over unbound.

export const RESULT_SMOKE_HOOKS_KEY = '__checkfyResultSmoke'

export interface SmokeToastRecord {
  title: string
  body: string
  closed: boolean
}

export interface ResultSmokeHooks {
  toasts(): SmokeToastRecord[]
  clickToast(): boolean
  openedLinks(): string[]
}

export function createSmokeToastFactory(): {
  create(options: { title: string; body: string }): NotificationLike
  records(): SmokeToastRecord[]
  clickLatest(): boolean
} {
  const records: SmokeToastRecord[] = []
  const clickListeners = new Map<SmokeToastRecord, () => void>()

  return {
    create(options) {
      const record: SmokeToastRecord = { title: options.title, body: options.body, closed: false }
      return {
        // A toast counts as announced once it is shown.
        show() {
          records.push(record)
        },
        close() {
          record.closed = true
        },
        // One signature for both overloads of `NotificationLike.on`; only a click is ever fired.
        on(event: 'click' | 'failed', listener: (...args: never[]) => void) {
          if (event === 'click') clickListeners.set(record, listener as () => void)
        }
      }
    },

    records() {
      return records.map((record) => ({ ...record }))
    },

    clickLatest() {
      for (let index = records.length - 1; index >= 0; index -= 1) {
        const record = records[index]
        if (record === undefined || record.closed) continue
        clickListeners.get(record)?.()
        return true
      }
      return false
    }
  }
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
