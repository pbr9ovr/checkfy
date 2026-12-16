import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckResult } from '../../shared/check'
import type { ClaimSource } from '../../shared/claim'
import {
  summarizeHistoryEntry,
  type HistoryEntry,
  type HistoryGetResult,
  type HistoryImage,
  type HistoryPage
} from '../../shared/history'
import type { OpenLinkResult } from '../../shared/result'
import type { RecheckClaimInput } from '../claim/claim-flow'
import type { RecheckOpenResult } from '../review-sources'
import type { ScopedIpcLike } from '../window-ipc'

const fakes = vi.hoisted(() => ({
  globalHandle: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: fakes.globalHandle
  }
}))

vi.mock('../renderer-target', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../renderer-target')>()),
  getRendererTarget: () => ({ kind: 'file', path: 'C:/app/out/renderer/index.html' })
}))

import { UNTRUSTED_SENDER_MESSAGE } from '../ipc'
import { registerHistoryHandlers, type HistoryIpcDeps } from './history-ipc'

type Listener = Parameters<ScopedIpcLike['handle']>[1]

const trustedUrl = 'file:///C:/app/out/renderer/index.html#shell'

const TEXT_ID = '1765886400000-0a1b2c3d'
const SHOT_ID = '1765886300000-1a2b3c4d'
const URL_ID = '1765886200000-2a3b4c5d'
const MISSING_ID = '1765886100000-3a4b5c6d'

const IMAGE: HistoryImage = { png: Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), width: 2, height: 1 }

function resultFor(source: ClaimSource, tag: string): CheckResult {
  return {
    checkId: `check-${tag}`,
    claim: `Claim of the ${tag} check.`,
    source,
    status: 'rated',
    rating: 6,
    supporting: [
      { id: 'r1', url: `https://example.org/${tag}-for`, title: 'For', snippet: 'Supports the claim.' },
      { id: 'r2', url: `https://example.com/${tag}-also-for`, title: 'Also for', snippet: 'Supports it too.' }
    ],
    contradicting: [
      { id: 'r3', url: `https://example.net/${tag}-against`, title: 'Against', snippet: 'Disputes the claim.' }
    ],
    explanation: 'Two sources support the claim and one disputes it.',
    reasoning: 'Sources [r1] and [r2] support it. Source [r3] disputes it.',
    modelId: 'checkfy-default',
    finishedAt: '2026-01-01T00:00:00.000Z'
  }
}

function entryFor(id: string, source: ClaimSource, tag: string, hasScreenshot = false): HistoryEntry {
  return {
    version: 1,
    id,
    savedAt: '2026-01-01T00:00:01.000Z',
    category: 'leans-toward',
    result: resultFor(source, tag),
    screenshot: hasScreenshot ? { width: 2, height: 1 } : null
  }
}

const TEXT_ENTRY = entryFor(TEXT_ID, 'text', 'text')
const SHOT_ENTRY = entryFor(SHOT_ID, 'screenshot', 'shot', true)
const URL_ENTRY = entryFor(URL_ID, 'url', 'url')

function allowedFor(entry: HistoryEntry): string[] {
  return [...entry.result.supporting, ...entry.result.contradicting].map((citation) => citation.url)
}

/** The answers the fake store gives by id: a screenshot entry has its image, the others have none. */
function storeAnswer(id: string): HistoryGetResult {
  if (id === TEXT_ID) return { ok: true, entry: TEXT_ENTRY, image: null }
  if (id === SHOT_ID) return { ok: true, entry: SHOT_ENTRY, image: IMAGE }
  if (id === URL_ID) return { ok: true, entry: URL_ENTRY, image: null }
  return { ok: false, reason: 'not-found' }
}

const PAGE: HistoryPage = {
  entries: [summarizeHistoryEntry(SHOT_ENTRY), summarizeHistoryEntry(TEXT_ENTRY)],
  hasMore: false,
  recovered: false,
  lastSaveFailed: false
}

function makeIpc() {
  const listeners = new Map<string, Listener>()
  const handle = vi.fn((channel: string, listener: Listener) => {
    listeners.set(channel, listener)
  })
  const contents = { ipc: { handle } }

  const list = vi.fn<HistoryIpcDeps['store']['list']>(() => Promise.resolve(PAGE))
  const get = vi.fn<HistoryIpcDeps['store']['get']>((id) => Promise.resolve(storeAnswer(id)))
  const remove = vi.fn<HistoryIpcDeps['store']['delete']>(() => Promise.resolve())
  const clear = vi.fn<HistoryIpcDeps['store']['clear']>(() => Promise.resolve())
  // The function `beginRecheck` hands out opens the review; `beginRecheck` itself is the token taken first.
  const recheck = vi.fn<(input: RecheckClaimInput) => RecheckOpenResult>(() => ({ ok: true }))
  const beginRecheck = vi.fn<HistoryIpcDeps['beginRecheck']>(() => recheck)
  const openCitation = vi.fn<HistoryIpcDeps['openCitation']>(
    (): Promise<OpenLinkResult> => Promise.resolve({ ok: true })
  )

  registerHistoryHandlers(contents, {
    store: { list, get, delete: remove, clear },
    beginRecheck,
    openCitation
  })

  /** Calls a registered channel the way Electron does, from the app's own page. */
  function call(channel: string, ...args: unknown[]): Promise<unknown> {
    const listener = listeners.get(channel)
    if (listener === undefined) throw new Error(`No handler registered for '${channel}'`)
    return Promise.resolve(listener({ senderFrame: { url: trustedUrl } }, ...args))
  }

  return { handle, listeners, call, list, get, remove, clear, recheck, beginRecheck, openCitation }
}

const INVALID_IDS: readonly unknown[] = [
  undefined,
  null,
  7,
  '',
  '../1765886400000-0a1b2c3d',
  '1765886400000-0A1B2C3D',
  '1765886400000-0a1b2c3d.json',
  { id: TEXT_ID },
  [TEXT_ID]
]

beforeEach(() => {
  fakes.globalHandle.mockClear()
})

describe('history handlers', () => {
  it('registers exactly history:list, history:get, history:delete, history:clear, history:recheck and result:open-link on the window, and nothing globally', () => {
    const ipc = makeIpc()

    expect([...ipc.listeners.keys()].sort()).toEqual([
      'history:clear',
      'history:delete',
      'history:get',
      'history:list',
      'history:recheck',
      'result:open-link'
    ])
    expect(ipc.handle).toHaveBeenCalledTimes(6)
    expect(fakes.globalHandle).not.toHaveBeenCalled()
    // A window that could confirm or start a check from here could send a saved claim without the person.
    expect(ipc.listeners.has('claim:confirm')).toBe(false)
    expect(ipc.listeners.has('check:cancel')).toBe(false)
  })

  it('refuses a sender that is not the app page, without calling anything', async () => {
    const ipc = makeIpc()

    for (const channel of ['history:list', 'history:get', 'history:delete', 'history:clear', 'history:recheck']) {
      await expect(
        ipc.listeners.get(channel)!({ senderFrame: { url: 'https://example.com/' } }, TEXT_ID)
      ).rejects.toThrow(UNTRUSTED_SENDER_MESSAGE)
    }
    await expect(
      ipc.listeners.get('result:open-link')!({ senderFrame: null }, 'https://example.org/text-for')
    ).rejects.toThrow(UNTRUSTED_SENDER_MESSAGE)

    expect(ipc.list).not.toHaveBeenCalled()
    expect(ipc.get).not.toHaveBeenCalled()
    expect(ipc.remove).not.toHaveBeenCalled()
    expect(ipc.clear).not.toHaveBeenCalled()
    expect(ipc.recheck).not.toHaveBeenCalled()
    expect(ipc.openCitation).not.toHaveBeenCalled()
  })
})

describe('history:list', () => {
  it('passes a valid request to the store and wraps the page', async () => {
    const ipc = makeIpc()
    const request = { before: SHOT_ID, limit: 50 }

    await expect(ipc.call('history:list', request)).resolves.toEqual({ ok: true, page: PAGE })

    expect(ipc.list).toHaveBeenCalledTimes(1)
    expect(ipc.list).toHaveBeenCalledWith({ before: SHOT_ID, limit: 50 })
    // The store gets the validated copy, not the object the renderer sent.
    expect(ipc.list.mock.calls[0]![0]).not.toBe(request)
  })

  it.each([
    null,
    [],
    'x',
    {},
    { limit: 0 },
    { before: null, limit: 0 },
    { before: null, limit: 101 },
    { before: null, limit: 1.5 },
    { before: null, limit: '10' },
    { before: '../x', limit: 10 },
    { before: undefined, limit: 10 },
    { before: null, limit: 10, extra: 1 },
    JSON.parse('{"__proto__":{},"before":null,"limit":5}')
  ])("refuses %o with 'history:list: invalid request' and never calls the store", async (request) => {
    const ipc = makeIpc()

    await expect(ipc.call('history:list', request)).rejects.toThrow('history:list: invalid request')
    await expect(ipc.call('history:list')).rejects.toThrow('history:list: invalid request')

    expect(ipc.list).not.toHaveBeenCalled()
  })

  it('answers unreadable when the store rejects', async () => {
    const ipc = makeIpc()
    ipc.list.mockRejectedValueOnce(new Error('disk gone'))

    await expect(ipc.call('history:list', { before: null, limit: 50 })).resolves.toEqual({
      ok: false,
      reason: 'unreadable'
    })
  })

  it('a list answer never holds image bytes', async () => {
    const ipc = makeIpc()

    const answer = await ipc.call('history:list', { before: null, limit: 50 })

    expect(JSON.stringify(answer)).not.toContain('png')
    expect(JSON.stringify(answer)).toContain('"hasScreenshot":true')
  })
})

describe('history:get', () => {
  it('returns the store answer: an entry with its image, an entry without one, and a failure as it is', async () => {
    const ipc = makeIpc()

    await expect(ipc.call('history:get', SHOT_ID)).resolves.toEqual({ ok: true, entry: SHOT_ENTRY, image: IMAGE })
    await expect(ipc.call('history:get', TEXT_ID)).resolves.toEqual({ ok: true, entry: TEXT_ENTRY, image: null })
    ipc.get.mockResolvedValueOnce({ ok: false, reason: 'damaged' })
    await expect(ipc.call('history:get', URL_ID)).resolves.toEqual({ ok: false, reason: 'damaged' })

    expect(ipc.get).toHaveBeenCalledTimes(3)
    expect(ipc.get).toHaveBeenNthCalledWith(1, SHOT_ID)
  })

  it.each(INVALID_IDS)("refuses %o with 'history:get: invalid id' and never calls the store", async (id) => {
    const ipc = makeIpc()

    await expect(ipc.call('history:get', id)).rejects.toThrow('history:get: invalid id')

    expect(ipc.get).not.toHaveBeenCalled()
  })

  it('answers unreadable when the store rejects', async () => {
    const ipc = makeIpc()
    ipc.get.mockRejectedValueOnce(new Error('disk gone'))

    await expect(ipc.call('history:get', TEXT_ID)).resolves.toEqual({ ok: false, reason: 'unreadable' })
  })
})

describe('history:delete and history:clear', () => {
  it('delete answers ok and passes the id to the store', async () => {
    const ipc = makeIpc()

    await expect(ipc.call('history:delete', TEXT_ID)).resolves.toEqual({ ok: true })

    expect(ipc.remove).toHaveBeenCalledTimes(1)
    expect(ipc.remove).toHaveBeenCalledWith(TEXT_ID)
  })

  it('delete answers failed when the store rejects', async () => {
    const ipc = makeIpc()
    ipc.remove.mockRejectedValueOnce(new Error('disk gone'))

    await expect(ipc.call('history:delete', TEXT_ID)).resolves.toEqual({ ok: false, reason: 'failed' })
  })

  it('a delete or a clear that failed keeps the open entry, and one that worked ends it', async () => {
    const ipc = makeIpc()
    const link = 'https://example.org/text-for'
    const allowedNow = async (): Promise<unknown> => {
      await ipc.call('result:open-link', link)
      return ipc.openCitation.mock.lastCall![1]
    }
    await ipc.call('history:get', TEXT_ID)

    ipc.remove.mockRejectedValueOnce(new Error('disk gone'))
    await ipc.call('history:delete', TEXT_ID)
    expect(await allowedNow()).toEqual(allowedFor(TEXT_ENTRY))

    ipc.clear.mockRejectedValueOnce(new Error('disk gone'))
    await ipc.call('history:clear')
    expect(await allowedNow()).toEqual(allowedFor(TEXT_ENTRY))

    await ipc.call('history:delete', SHOT_ID)
    expect(await allowedNow()).toEqual(allowedFor(TEXT_ENTRY))

    await ipc.call('history:delete', TEXT_ID)
    expect(await allowedNow()).toEqual([])

    await ipc.call('history:get', TEXT_ID)
    await ipc.call('history:clear')
    expect(await allowedNow()).toEqual([])
  })

  it.each(INVALID_IDS)("delete refuses %o with 'history:delete: invalid id' and never calls the store", async (id) => {
    const ipc = makeIpc()

    await expect(ipc.call('history:delete', id)).rejects.toThrow('history:delete: invalid id')

    expect(ipc.remove).not.toHaveBeenCalled()
  })

  it('clear answers ok, ignores its arguments, and answers failed when the store rejects', async () => {
    const ipc = makeIpc()

    await expect(ipc.call('history:clear', 'ignored', { x: 1 })).resolves.toEqual({ ok: true })
    expect(ipc.clear).toHaveBeenCalledTimes(1)
    expect(ipc.clear).toHaveBeenCalledWith()

    ipc.clear.mockRejectedValueOnce(new Error('disk gone'))
    await expect(ipc.call('history:clear')).resolves.toEqual({ ok: false, reason: 'failed' })
  })
})

describe('history:recheck', () => {
  it('of a screenshot entry with its image re-checks as a screenshot with that image', async () => {
    const ipc = makeIpc()

    await expect(ipc.call('history:recheck', SHOT_ID)).resolves.toEqual({ ok: true })

    expect(ipc.recheck).toHaveBeenCalledTimes(1)
    expect(ipc.recheck).toHaveBeenCalledWith({
      text: SHOT_ENTRY.result.claim,
      source: 'screenshot',
      image: IMAGE
    })
    expect(ipc.recheck.mock.calls[0]![0].image).toBe(IMAGE)
  })

  it('of a screenshot entry without its image re-checks as text', async () => {
    const ipc = makeIpc()
    ipc.get.mockResolvedValueOnce({ ok: true, entry: SHOT_ENTRY, image: null })

    await expect(ipc.call('history:recheck', SHOT_ID)).resolves.toEqual({ ok: true })

    expect(ipc.recheck).toHaveBeenCalledTimes(1)
    expect(ipc.recheck).toHaveBeenCalledWith({ text: SHOT_ENTRY.result.claim, source: 'text', image: null })
  })

  it('of a text or URL entry keeps its source with no image', async () => {
    const ipc = makeIpc()

    await ipc.call('history:recheck', TEXT_ID)
    await ipc.call('history:recheck', URL_ID)

    expect(ipc.recheck).toHaveBeenCalledTimes(2)
    expect(ipc.recheck).toHaveBeenNthCalledWith(1, { text: TEXT_ENTRY.result.claim, source: 'text', image: null })
    expect(ipc.recheck).toHaveBeenNthCalledWith(2, { text: URL_ENTRY.result.claim, source: 'url', image: null })
  })

  it("passes not-found, damaged and the flow's empty or too-long refusal through, and a rejection is unreadable", async () => {
    const ipc = makeIpc()

    await expect(ipc.call('history:recheck', MISSING_ID)).resolves.toEqual({ ok: false, reason: 'not-found' })
    ipc.get.mockResolvedValueOnce({ ok: false, reason: 'damaged' })
    await expect(ipc.call('history:recheck', TEXT_ID)).resolves.toEqual({ ok: false, reason: 'damaged' })
    ipc.get.mockRejectedValueOnce(new Error('disk gone'))
    await expect(ipc.call('history:recheck', TEXT_ID)).resolves.toEqual({ ok: false, reason: 'unreadable' })
    expect(ipc.recheck).not.toHaveBeenCalled()

    ipc.recheck.mockReturnValueOnce({ ok: false, reason: 'empty' })
    await expect(ipc.call('history:recheck', TEXT_ID)).resolves.toEqual({ ok: false, reason: 'empty' })
    ipc.recheck.mockReturnValueOnce({ ok: false, reason: 'too-long' })
    await expect(ipc.call('history:recheck', TEXT_ID)).resolves.toEqual({ ok: false, reason: 'too-long' })
  })

  it.each(INVALID_IDS)("refuses %o with 'history:recheck: invalid id' and calls nothing", async (id) => {
    const ipc = makeIpc()

    await expect(ipc.call('history:recheck', id)).rejects.toThrow('history:recheck: invalid id')

    expect(ipc.beginRecheck).not.toHaveBeenCalled()
    expect(ipc.get).not.toHaveBeenCalled()
    expect(ipc.recheck).not.toHaveBeenCalled()
  })

  it('takes its token before it waits for the saved check, and opens the review only after the check arrived', async () => {
    const ipc = makeIpc()
    let arrive: (answer: HistoryGetResult) => void = () => undefined
    ipc.get.mockImplementationOnce(
      () =>
        new Promise<HistoryGetResult>((resolve) => {
          arrive = resolve
        })
    )

    const answer = ipc.call('history:recheck', TEXT_ID)
    await vi.waitFor(() => expect(ipc.get).toHaveBeenCalledTimes(1))

    expect(ipc.beginRecheck).toHaveBeenCalledTimes(1)
    expect(ipc.recheck).not.toHaveBeenCalled()
    arrive(storeAnswer(TEXT_ID))
    await expect(answer).resolves.toEqual({ ok: true })
    expect(ipc.recheck).toHaveBeenCalledTimes(1)
  })

  it('passes on a refusal because another review opened while it waited, and opens nothing itself', async () => {
    const ipc = makeIpc()
    ipc.recheck.mockReturnValueOnce({ ok: false, reason: 'superseded' })

    await expect(ipc.call('history:recheck', TEXT_ID)).resolves.toEqual({ ok: false, reason: 'superseded' })

    expect(ipc.recheck).toHaveBeenCalledTimes(1)
  })

  it('forgets the open entry when the saved check it was asked for is gone, damaged or unreadable', async () => {
    const ipc = makeIpc()
    const link = 'https://example.org/text-for'
    const outcomes: HistoryGetResult[] = [
      { ok: false, reason: 'not-found' },
      { ok: false, reason: 'damaged' }
    ]
    for (const outcome of outcomes) {
      await ipc.call('history:get', TEXT_ID)
      ipc.get.mockResolvedValueOnce(outcome)
      await ipc.call('history:recheck', TEXT_ID)
      await ipc.call('result:open-link', link)
      expect(ipc.openCitation).toHaveBeenLastCalledWith(link, [])
    }

    await ipc.call('history:get', TEXT_ID)
    ipc.get.mockRejectedValueOnce(new Error('disk gone'))
    await ipc.call('history:recheck', TEXT_ID)
    await ipc.call('result:open-link', link)
    expect(ipc.openCitation).toHaveBeenLastCalledWith(link, [])
  })

  it('does not change which check the window has open', async () => {
    const ipc = makeIpc()
    await ipc.call('history:get', TEXT_ID)

    await ipc.call('history:recheck', SHOT_ID)
    await ipc.call('result:open-link', 'https://example.org/text-for')

    expect(ipc.openCitation).toHaveBeenLastCalledWith('https://example.org/text-for', allowedFor(TEXT_ENTRY))
  })
})

describe('result:open-link', () => {
  const textLink = 'https://example.org/text-for'

  it('allows only the citations of the entry this window last opened', async () => {
    const ipc = makeIpc()

    // Before any get, nothing may open.
    await expect(ipc.call('result:open-link', textLink)).resolves.toEqual({ ok: true })
    expect(ipc.openCitation).toHaveBeenLastCalledWith(textLink, [])

    // After a get, the entry's supporting and then contradicting URLs.
    await ipc.call('history:get', TEXT_ID)
    await ipc.call('result:open-link', textLink)
    expect(ipc.openCitation).toHaveBeenLastCalledWith(textLink, [
      'https://example.org/text-for',
      'https://example.com/text-also-for',
      'https://example.net/text-against'
    ])

    // Opening another entry replaces the list.
    await ipc.call('history:get', SHOT_ID)
    await ipc.call('result:open-link', textLink)
    expect(ipc.openCitation).toHaveBeenLastCalledWith(textLink, allowedFor(SHOT_ENTRY))

    // Deleting another entry leaves it, deleting that entry ends it.
    await ipc.call('history:delete', TEXT_ID)
    await ipc.call('result:open-link', textLink)
    expect(ipc.openCitation).toHaveBeenLastCalledWith(textLink, allowedFor(SHOT_ENTRY))
    await ipc.call('history:delete', SHOT_ID)
    await ipc.call('result:open-link', textLink)
    expect(ipc.openCitation).toHaveBeenLastCalledWith(textLink, [])

    // A clear ends it too.
    await ipc.call('history:get', URL_ID)
    await ipc.call('history:clear')
    await ipc.call('result:open-link', textLink)
    expect(ipc.openCitation).toHaveBeenLastCalledWith(textLink, [])
  })

  it('a failed get of the open entry ends its list, and a failed get of another entry leaves it', async () => {
    const ipc = makeIpc()
    await ipc.call('history:get', TEXT_ID)

    await ipc.call('history:get', MISSING_ID)
    await ipc.call('result:open-link', textLink)
    expect(ipc.openCitation).toHaveBeenLastCalledWith(textLink, allowedFor(TEXT_ENTRY))

    ipc.get.mockResolvedValueOnce({ ok: false, reason: 'damaged' })
    await ipc.call('history:get', TEXT_ID)
    await ipc.call('result:open-link', textLink)
    expect(ipc.openCitation).toHaveBeenLastCalledWith(textLink, [])

    await ipc.call('history:get', TEXT_ID)
    ipc.get.mockRejectedValueOnce(new Error('disk gone'))
    await ipc.call('history:get', TEXT_ID)
    await ipc.call('result:open-link', textLink)
    expect(ipc.openCitation).toHaveBeenLastCalledWith(textLink, [])
  })

  it('answers what the opener answers', async () => {
    const ipc = makeIpc()
    ipc.openCitation.mockResolvedValueOnce({ ok: false, reason: 'not-allowed' })

    await expect(ipc.call('result:open-link', 'https://evil.example/')).resolves.toEqual({
      ok: false,
      reason: 'not-allowed'
    })
  })

  it("throws 'result:open-link: invalid url' for a non-string and calls nothing", async () => {
    const ipc = makeIpc()

    for (const bad of [undefined, null, 7, { url: textLink }, [textLink]]) {
      await expect(ipc.call('result:open-link', bad)).rejects.toThrow('result:open-link: invalid url')
    }

    expect(ipc.openCitation).not.toHaveBeenCalled()
  })

  it('keeps the open entry in the window, not in the module: a second window starts with no list', async () => {
    const first = makeIpc()
    const second = makeIpc()
    await first.call('history:get', TEXT_ID)

    await second.call('result:open-link', textLink)

    expect(second.openCitation).toHaveBeenLastCalledWith(textLink, [])
  })
})

describe('logging', () => {
  let spies: ReturnType<typeof vi.spyOn>[]

  beforeEach(() => {
    spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {})
    )
  })

  afterEach(() => {
    for (const spy of spies) spy.mockRestore()
  })

  it('logs nothing: no arguments and no results, on success or on failure', async () => {
    const ipc = makeIpc()
    ipc.list.mockRejectedValueOnce(new Error('disk gone'))
    ipc.remove.mockRejectedValueOnce(new Error('disk gone'))
    ipc.clear.mockRejectedValueOnce(new Error('disk gone'))

    await ipc.call('history:list', { before: null, limit: 50 })
    await ipc.call('history:list', { before: null, limit: 50 })
    await ipc.call('history:get', SHOT_ID)
    await ipc.call('history:get', MISSING_ID)
    await ipc.call('history:delete', TEXT_ID)
    await ipc.call('history:delete', TEXT_ID)
    await ipc.call('history:clear')
    await ipc.call('history:clear')
    await ipc.call('history:recheck', SHOT_ID)
    await ipc.call('result:open-link', 'https://example.org/shot-for')
    await expect(ipc.call('history:get', 'nope')).rejects.toThrow()

    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })
})
