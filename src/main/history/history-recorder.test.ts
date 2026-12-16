import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CroppedCapture } from '../../shared/capture'
import type { CheckResult } from '../../shared/check'
import type { HistorySummary } from '../../shared/history'
import { confirmClaimText, type ConfirmedClaim } from '../claim/confirmed-claim'
import { makeCheckResult } from '../result/result-fixtures'
import { createCheckAndRecord, createHistoryRecorder } from './history-recorder'
import { createHistoryStore, historyDirPath, type HistoryStore } from './history-store'

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const IMAGE: CroppedCapture = {
  png: Uint8Array.from([...SIGNATURE, 1, 2, 3, 4]),
  width: 20,
  height: 10
}

const SUMMARY: HistorySummary = {
  id: '0001765886400000-00000000',
  savedAt: '2025-12-16T12:00:00.000Z',
  source: 'screenshot',
  category: 'leans-toward',
  claim: 'A claim',
  supportingCount: 0,
  contradictingCount: 0,
  hasScreenshot: false
}

function mintClaim(text: string): ConfirmedClaim {
  const minted = confirmClaimText(text, 'screenshot')
  if (!minted.ok) throw new Error('the test claim must be valid')
  return minted.claim
}

type AddFn = HistoryStore['add']

function makeRecorder(options: { enabled?: () => boolean; add?: AddFn } = {}) {
  const add = vi.fn<AddFn>(options.add ?? (() => Promise.resolve(SUMMARY)))
  const log = vi.fn<(message: string) => void>()
  const recorder = createHistoryRecorder({
    store: { add },
    enabled: options.enabled ?? (() => true),
    log
  })
  return { recorder, add, log }
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'checkfy-recorder-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('createHistoryRecorder: what is saved', () => {
  it('saves a rated result with its image', () => {
    const { recorder, add } = makeRecorder()
    const result = makeCheckResult()

    recorder.record(result, IMAGE)

    expect(add).toHaveBeenCalledTimes(1)
    expect(add).toHaveBeenCalledWith({ result, image: IMAGE })
  })

  it('saves a result that has no image with image null', () => {
    const { recorder, add } = makeRecorder()
    const result = makeCheckResult({ source: 'text' })

    recorder.record(result, null)

    expect(add).toHaveBeenCalledWith({ result, image: null })
  })

  it.each<Partial<CheckResult>>([
    { status: 'not-enough-evidence', rating: null },
    {
      status: 'no-results',
      rating: null,
      supporting: [],
      contradicting: [],
      reasoning: '',
      explanation: 'The search found no sources for this claim, so there is no rating.'
    }
  ])('saves %o', (overrides) => {
    const { recorder, add } = makeRecorder()
    const result = makeCheckResult(overrides)

    recorder.record(result, null)

    expect(add).toHaveBeenCalledTimes(1)
    expect(add).toHaveBeenCalledWith({ result, image: null })
  })

  it.each(['offline', 'timeout', 'search-failed', 'model-failed', 'not-configured', 'cancelled', 'error'] as const)(
    'never saves a %s check',
    (status) => {
      const { recorder, add } = makeRecorder()

      recorder.record(
        makeCheckResult({ status, rating: null, supporting: [], contradicting: [], reasoning: '' }),
        IMAGE
      )

      expect(add).not.toHaveBeenCalled()
    }
  )

  it('with History off, nothing is saved: a real store leaves no history folder', async () => {
    const dir = historyDirPath(root)
    const store = createHistoryStore({ dir })
    const recorder = createHistoryRecorder({ store, enabled: () => false, log: vi.fn() })

    recorder.record(makeCheckResult(), IMAGE)
    await flush()

    expect(existsSync(dir)).toBe(false)
  })

  it('with History on, the same real store saves the check', async () => {
    const dir = historyDirPath(root)
    const store = createHistoryStore({ dir })
    const recorder = createHistoryRecorder({ store, enabled: () => true, log: vi.fn() })

    recorder.record(makeCheckResult(), IMAGE)
    // The store runs its operations in order, so the list answers after the save.
    const page = await store.list({ before: null, limit: 10 })

    expect(existsSync(dir)).toBe(true)
    expect(page.entries).toHaveLength(1)
    expect(page.entries[0]).toMatchObject({ hasScreenshot: true, category: 'leans-toward' })
  })

  it('reads the setting each time a result arrives', () => {
    let on = false
    const { recorder, add } = makeRecorder({ enabled: () => on })

    recorder.record(makeCheckResult(), null)
    on = true
    recorder.record(makeCheckResult(), null)

    expect(add).toHaveBeenCalledTimes(1)
  })

  it('a throwing enabled() saves nothing and logs one fixed line', () => {
    const { recorder, add, log } = makeRecorder({
      enabled: () => {
        throw new Error('settings unreadable: secret claim text')
      }
    })

    expect(() => recorder.record(makeCheckResult(), IMAGE)).not.toThrow()

    expect(add).not.toHaveBeenCalled()
    expect(log.mock.calls).toEqual([['CHECKFY: History setting could not be read']])
  })
})

describe('createHistoryRecorder: best effort', () => {
  it('record queues the add before it returns, returns at once, and never throws when add rejects', async () => {
    const never = new Promise<HistorySummary>(() => {})
    const slow = makeRecorder({ add: () => never })

    const returned = slow.recorder.record(makeCheckResult(), IMAGE)
    expect(returned).toBeUndefined()
    expect(slow.add).toHaveBeenCalledTimes(1)

    const failing = makeRecorder({ add: () => Promise.reject(new Error('disk full')) })
    expect(() => failing.recorder.record(makeCheckResult(), IMAGE)).not.toThrow()
    expect(failing.add).toHaveBeenCalledTimes(1)
    await flush()
  })

  it('a store whose add throws at once does not make record throw', () => {
    const { recorder, log } = makeRecorder({
      add: () => {
        throw new Error('add exploded')
      }
    })

    expect(() => recorder.record(makeCheckResult(), IMAGE)).not.toThrow()
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('a failed save logs one line with the error code and no claim text', async () => {
    const claim = 'A very particular claim about moons'
    const error = Object.assign(new Error(`could not write ${claim}`), { code: 'ENOSPC' })
    const { recorder, log } = makeRecorder({ add: () => Promise.reject(error) })

    recorder.record(makeCheckResult({ claim }), IMAGE)
    await flush()

    expect(log.mock.calls).toEqual([['CHECKFY: History could not save a check (ENOSPC)']])
    expect(JSON.stringify(log.mock.calls)).not.toContain('particular')
  })

  it.each([
    ['a plain error', new Error('boom')],
    ['a non-string code', Object.assign(new Error('boom'), { code: 5 })],
    ['a code that is free text', Object.assign(new Error('boom'), { code: 'cannot save: A claim' })],
    ['a thrown string', 'boom']
  ])('a failed save with %s logs the code unknown', async (_name, error) => {
    const { recorder, log } = makeRecorder({ add: () => Promise.reject(error) })

    recorder.record(makeCheckResult(), null)
    await flush()

    expect(log.mock.calls).toEqual([['CHECKFY: History could not save a check (unknown)']])
  })
})

describe('createCheckAndRecord', () => {
  it('runs the check with the claim only and records its result with the image', async () => {
    const result = makeCheckResult()
    const run = vi.fn((_claim: ConfirmedClaim) => Promise.resolve(result))
    const record = vi.fn()
    const handler = createCheckAndRecord({ run, recorder: { record } })
    const claim = mintClaim('Water boils at 100 degrees Celsius at sea level.')

    await handler(claim, { image: IMAGE })

    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]).toHaveLength(1)
    expect(run.mock.calls[0]![0]).toBe(claim)
    expect(record).toHaveBeenCalledTimes(1)
    expect(record).toHaveBeenCalledWith(result, IMAGE)
  })

  it('passes image null for a claim that has no image', async () => {
    const result = makeCheckResult({ source: 'text' })
    const record = vi.fn()
    const handler = createCheckAndRecord({ run: () => Promise.resolve(result), recorder: { record } })

    await handler(mintClaim('A typed claim'), { image: null })

    expect(record).toHaveBeenCalledWith(result, null)
  })

  it('records after the check has finished, not before', async () => {
    const order: string[] = []
    const result = makeCheckResult()
    const handler = createCheckAndRecord({
      run: async () => {
        order.push('run')
        await flush()
        order.push('finished')
        return result
      },
      recorder: { record: () => order.push('record') }
    })

    await handler(mintClaim('A claim'), { image: null })

    expect(order).toEqual(['run', 'finished', 'record'])
  })

  it('resolves without waiting for the save', async () => {
    const { recorder, add } = makeRecorder({ add: () => new Promise<HistorySummary>(() => {}) })
    const handler = createCheckAndRecord({
      run: () => Promise.resolve(makeCheckResult()),
      recorder
    })

    await expect(handler(mintClaim('A claim'), { image: IMAGE })).resolves.toBeUndefined()

    expect(add).toHaveBeenCalledTimes(1)
  })

  it('a rejecting store never changes the result the check returned or published', async () => {
    const result = makeCheckResult()
    const published: CheckResult[] = []
    const { recorder, log } = makeRecorder({
      add: () => Promise.reject(Object.assign(new Error('no space'), { code: 'ENOSPC' }))
    })
    const snapshot = JSON.stringify(result)
    const handler = createCheckAndRecord({
      run: async () => {
        // The check service publishes `finished` before it resolves.
        published.push(result)
        return result
      },
      recorder
    })

    await expect(handler(mintClaim('A claim'), { image: IMAGE })).resolves.toBeUndefined()
    await flush()

    expect(published).toEqual([result])
    expect(JSON.stringify(result)).toBe(snapshot)
    expect(log).toHaveBeenCalledWith('CHECKFY: History could not save a check (ENOSPC)')
  })

  it('a run that rejects records nothing', async () => {
    const failure = new Error('check failed')
    const record = vi.fn()
    const handler = createCheckAndRecord({ run: () => Promise.reject(failure), recorder: { record } })

    await expect(handler(mintClaim('A claim'), { image: IMAGE })).rejects.toBe(failure)

    expect(record).not.toHaveBeenCalled()
  })

  it('a run that throws at once becomes a rejection and records nothing', async () => {
    const failure = new Error('not a confirmed claim')
    const record = vi.fn()
    const handler = createCheckAndRecord({
      run: () => {
        throw failure
      },
      recorder: { record }
    })

    await expect(handler(mintClaim('A claim'), { image: null })).rejects.toBe(failure)

    expect(record).not.toHaveBeenCalled()
  })
})
