import { describe, expect, it } from 'vitest'
import { findBannedWording } from '../../../scripts/checks/wording-rules'
import { findCheckResultProblems, type CheckResult } from '../../shared/check'
import { COPY } from '../../shared/copy'
import { findHistoryEntryProblems, summarizeHistoryEntry } from '../../shared/history'
import {
  FAKE_CHECK_RESULT,
  FAKE_CHECK_RESULT_NO_RESULTS,
  FAKE_EDITABLE_SETTINGS,
  FAKE_EMPTY_HISTORY_PAGE,
  FAKE_HISTORY_ENTRY,
  FAKE_HISTORY_IMAGE,
  FAKE_HISTORY_PAGE,
  FAKE_HISTORY_SCREENSHOT_ENTRY,
  FAKE_MODEL_STATE,
  FAKE_URL_CLAIM_RESULT,
  installFakeBridge
} from './fake-bridge'

function textsOf(result: CheckResult): string[] {
  return [
    result.claim,
    result.explanation,
    result.reasoning,
    ...[...result.supporting, ...result.contradicting].flatMap((c) => [c.title, c.snippet])
  ]
}

describe('FAKE_CHECK_RESULT', () => {
  it('passes findCheckResultProblems', () => {
    expect(findCheckResultProblems(FAKE_CHECK_RESULT)).toEqual([])
  })

  it('is rated 6 with two supporting and one contradicting citation, all marked in the reasoning', () => {
    expect(FAKE_CHECK_RESULT.status).toBe('rated')
    expect(FAKE_CHECK_RESULT.rating).toBe(6)
    expect(FAKE_CHECK_RESULT.supporting.map((c) => c.id)).toEqual(['r1', 'r2'])
    expect(FAKE_CHECK_RESULT.contradicting.map((c) => c.id)).toEqual(['r3'])
    for (const marker of ['[r1]', '[r2]', '[r3]']) {
      expect(FAKE_CHECK_RESULT.reasoning).toContain(marker)
    }
  })

  it('has the planned claim, urls, model and altitude snippet', () => {
    expect(FAKE_CHECK_RESULT.claim).toBe('Water boils at 100 degrees Celsius at sea level.')
    expect(FAKE_CHECK_RESULT.modelId).toBe('checkfy-default')
    expect(FAKE_CHECK_RESULT.supporting.map((c) => c.url)).toEqual([
      'https://example.org/boiling',
      'https://example.com/water'
    ])
    expect(FAKE_CHECK_RESULT.contradicting[0].url).toBe('https://example.net/altitude')
    expect(FAKE_CHECK_RESULT.contradicting[0].snippet).toBe(
      'At high altitude water boils below 100 degrees Celsius.'
    )
    expect(FAKE_CHECK_RESULT.explanation).toBe(
      'Two sources support the claim and one reports a lower boiling point at altitude.'
    )
  })
})

describe('FAKE_CHECK_RESULT_NO_RESULTS', () => {
  it('passes findCheckResultProblems', () => {
    expect(findCheckResultProblems(FAKE_CHECK_RESULT_NO_RESULTS)).toEqual([])
  })

  it('has no rating and the no-results copy as its explanation', () => {
    expect(FAKE_CHECK_RESULT_NO_RESULTS.status).toBe('no-results')
    expect(FAKE_CHECK_RESULT_NO_RESULTS.rating).toBeNull()
    expect(FAKE_CHECK_RESULT_NO_RESULTS.explanation).toBe(COPY.check.status.noResults)
    expect(FAKE_CHECK_RESULT_NO_RESULTS.claim).toBe(FAKE_CHECK_RESULT.claim)
  })
})

describe('the history fixtures', () => {
  it('FAKE_HISTORY_ENTRY and FAKE_HISTORY_SCREENSHOT_ENTRY have no findHistoryEntryProblems', () => {
    expect(findHistoryEntryProblems(FAKE_HISTORY_ENTRY)).toEqual([])
    expect(findHistoryEntryProblems(FAKE_HISTORY_SCREENSHOT_ENTRY)).toEqual([])
  })

  it('the text entry has no screenshot, and the screenshot entry matches FAKE_HISTORY_IMAGE', () => {
    expect(FAKE_HISTORY_ENTRY.result.source).toBe('text')
    expect(FAKE_HISTORY_ENTRY.screenshot).toBeNull()
    expect(FAKE_HISTORY_ENTRY.result.claim).toBe(FAKE_CHECK_RESULT.claim)
    expect(FAKE_HISTORY_SCREENSHOT_ENTRY.result).toBe(FAKE_CHECK_RESULT)
    expect(FAKE_HISTORY_SCREENSHOT_ENTRY.result.source).toBe('screenshot')
    expect(FAKE_HISTORY_SCREENSHOT_ENTRY.screenshot).toEqual({ width: 2, height: 1 })
    expect(FAKE_HISTORY_IMAGE.width).toBe(2)
    expect(FAKE_HISTORY_IMAGE.height).toBe(1)
    expect(FAKE_HISTORY_ENTRY.id).not.toBe(FAKE_HISTORY_SCREENSHOT_ENTRY.id)
  })

  it('FAKE_HISTORY_IMAGE is a complete PNG: signature, IHDR, IDAT and IEND, with the 2 by 1 size inside', () => {
    const png = FAKE_HISTORY_IMAGE.png
    expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
    const types: string[] = []
    let offset = 8
    while (offset < png.length) {
      types.push(String.fromCharCode(...png.slice(offset + 4, offset + 8)))
      if (types.length === 1) {
        expect([view.getUint32(offset + 8), view.getUint32(offset + 12)]).toEqual([2, 1])
      }
      offset += 12 + view.getUint32(offset)
    }
    expect(types).toEqual(['IHDR', 'IDAT', 'IEND'])
    expect(offset).toBe(png.length)
  })

  it('FAKE_HISTORY_PAGE lists the text entry, and FAKE_EMPTY_HISTORY_PAGE lists nothing', () => {
    expect(FAKE_HISTORY_PAGE).toEqual({
      entries: [summarizeHistoryEntry(FAKE_HISTORY_ENTRY)],
      hasMore: false,
      recovered: false,
      lastSaveFailed: false
    })
    expect(FAKE_EMPTY_HISTORY_PAGE).toEqual({
      entries: [],
      hasMore: false,
      recovered: false,
      lastSaveFailed: false
    })
  })
})

describe('fixture wording', () => {
  it.each([
    ['FAKE_CHECK_RESULT', FAKE_CHECK_RESULT],
    ['FAKE_CHECK_RESULT_NO_RESULTS', FAKE_CHECK_RESULT_NO_RESULTS]
  ])('%s has no banned wording in any text field', (_name, result) => {
    for (const text of textsOf(result)) {
      expect(findBannedWording(text), text).toEqual([])
    }
  })
})

describe('installFakeBridge', () => {
  it('installs onCheckStarted and onCheckFinished that return an unsubscribe function', () => {
    const bridge = installFakeBridge()

    const stopStarted = bridge.onCheckStarted(() => undefined)
    const stopFinished = bridge.onCheckFinished(() => undefined)

    expect(typeof stopStarted).toBe('function')
    expect(typeof stopFinished).toBe('function')
    expect(() => {
      stopStarted()
      stopFinished()
    }).not.toThrow()
    expect(window.checkfy).toBe(bridge)
  })

  it('installs onCheckProgress that returns an unsubscribe function, and a cancelCheck that resolves', async () => {
    const bridge = installFakeBridge()

    const stopProgress = bridge.onCheckProgress(() => undefined)

    expect(typeof stopProgress).toBe('function')
    expect(() => stopProgress()).not.toThrow()
    await expect(bridge.cancelCheck('check-fake-1')).resolves.toBeUndefined()
  })

  it('has idle, ok and ok defaults for getResultState, openAnalysis and openLink', async () => {
    const bridge = installFakeBridge()

    await expect(bridge.getResultState()).resolves.toEqual({ phase: 'idle' })
    await expect(bridge.openAnalysis()).resolves.toEqual({ ok: true })
    await expect(bridge.openLink('https://example.org/boiling')).resolves.toEqual({ ok: true })
  })

  it('answers the shell defaults: capture starts, typed text opens a review, settings read and merge', async () => {
    const bridge = installFakeBridge()

    await expect(bridge.startCapture()).resolves.toBeUndefined()
    await expect(bridge.reviewTextClaim('Water boils.')).resolves.toEqual({ ok: true })
    await expect(bridge.getSettings()).resolves.toBe(FAKE_EDITABLE_SETTINGS)
    expect(FAKE_EDITABLE_SETTINGS).toEqual({ reviewCaptureBeforeSending: true, historyEnabled: true })
    await expect(bridge.updateSettings({ reviewCaptureBeforeSending: false })).resolves.toEqual({
      reviewCaptureBeforeSending: false,
      historyEnabled: true
    })
    await expect(bridge.updateSettings({ historyEnabled: false })).resolves.toEqual({
      reviewCaptureBeforeSending: true,
      historyEnabled: false
    })
    // The default does not store the patch: a later read still answers the fixture.
    await expect(bridge.getSettings()).resolves.toEqual({
      reviewCaptureBeforeSending: true,
      historyEnabled: true
    })
  })

  it('answers fetchUrlClaim with FAKE_URL_CLAIM_RESULT, and an override replaces it', async () => {
    const bridge = installFakeBridge()

    await expect(bridge.fetchUrlClaim('https://news.example/article')).resolves.toBe(FAKE_URL_CLAIM_RESULT)
    expect(FAKE_URL_CLAIM_RESULT).toEqual({
      ok: true,
      headline: 'City council approves new bike lanes downtown',
      cut: false
    })

    const refused = { ok: false, reason: 'blocked-address' } as const
    const overridden = installFakeBridge({ fetchUrlClaim: () => Promise.resolve(refused) })
    await expect(overridden.fetchUrlClaim('http://10.0.0.1/')).resolves.toBe(refused)
  })

  it('the history defaults answer an empty page, the fake entry and ok', async () => {
    const bridge = installFakeBridge()

    await expect(bridge.listHistory({ before: null, limit: 50 })).resolves.toEqual({
      ok: true,
      page: FAKE_EMPTY_HISTORY_PAGE
    })
    await expect(bridge.getHistoryEntry(FAKE_HISTORY_ENTRY.id)).resolves.toEqual({
      ok: true,
      entry: FAKE_HISTORY_ENTRY,
      image: null
    })
    await expect(bridge.deleteHistoryEntry(FAKE_HISTORY_ENTRY.id)).resolves.toEqual({ ok: true })
    await expect(bridge.clearHistory()).resolves.toEqual({ ok: true })
    await expect(bridge.recheckHistoryEntry(FAKE_HISTORY_ENTRY.id)).resolves.toEqual({ ok: true })
    const stop = bridge.onHistoryChanged(() => undefined)
    expect(typeof stop).toBe('function')
    expect(() => stop()).not.toThrow()
  })

  it('lists the model options and refuses every id but checkfy-default', async () => {
    const bridge = installFakeBridge()

    await expect(bridge.listModels()).resolves.toBe(FAKE_MODEL_STATE)
    await expect(bridge.selectModel('checkfy-default')).resolves.toEqual({
      ok: true,
      state: FAKE_MODEL_STATE
    })
    await expect(bridge.selectModel('paid-provider')).resolves.toEqual({
      ok: false,
      reason: 'not-available',
      state: FAKE_MODEL_STATE
    })
  })
})
