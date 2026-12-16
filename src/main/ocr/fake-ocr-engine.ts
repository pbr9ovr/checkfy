// An `OcrEngine` for tests that records what it was asked to read and answers
// with a fixed text, a fixed error, or never. It is test support: the real app
// wiring in `src/main/index.ts` must not import it.

import type { CroppedCapture } from '../../shared/capture'
import type { OcrEngine } from './ocr-engine'

export type FakeOcrBehaviour = { text: string } | { error: Error } | { pending: true }

export type FakeOcrEngine = OcrEngine & {
  /** Every image passed to `recognize`, in order. */
  readonly calls: CroppedCapture[]
  /** How many times `dispose` was called. */
  readonly disposeCount: number
}

export function createFakeOcrEngine(behaviour: FakeOcrBehaviour): FakeOcrEngine {
  const calls: CroppedCapture[] = []
  let disposeCount = 0
  return {
    calls,
    get disposeCount() {
      return disposeCount
    },
    recognize(image) {
      calls.push(image)
      if ('text' in behaviour) return Promise.resolve(behaviour.text)
      if ('error' in behaviour) return Promise.reject(behaviour.error)
      return new Promise<string>(() => undefined)
    },
    dispose() {
      disposeCount += 1
    }
  }
}
