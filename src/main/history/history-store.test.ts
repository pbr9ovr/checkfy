import * as fsPromises from 'node:fs/promises'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { categoryOf } from '../../shared/category'
import type { CheckResult } from '../../shared/check'
import {
  HISTORY_ID_PATTERN,
  HISTORY_PAGE_MAX,
  findHistorySummaryProblems,
  summarizeHistoryEntry,
  type HistoryChanged,
  type HistoryEntry,
  type HistoryScreenshot,
  type HistorySummary
} from '../../shared/history'
import { makeCheckResult } from '../result/result-fixtures'
import {
  HISTORY_ENTRY_MAX_BYTES,
  HISTORY_IMAGE_MAX_BYTES,
  createHistoryStore,
  historyDirPath,
  type HistoryFs,
  type HistoryStoreOptions
} from './history-store'

const NOW = 1_765_886_400_000
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const PNG = Uint8Array.from([...SIGNATURE, ...Array.from({ length: 200 }, (_, i) => (i * 7) % 256)])
const FIXED_LINE = /^CHECKFY: History [a-z ]+( \([A-Z]+\))?$/

let root: string
let hist: string
let hexCounter: number

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'checkfy-history-'))
  hist = join(root, 'history')
  hexCounter = 0
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

// ---- fixtures ------------------------------------------------------------------------------

const NOT_ENOUGH: Partial<CheckResult> = { status: 'not-enough-evidence', rating: null }

const NO_RESULTS: Partial<CheckResult> = {
  status: 'no-results',
  rating: null,
  supporting: [],
  contradicting: [],
  reasoning: '',
  explanation: 'The search found no sources for this claim, so there is no rating.'
}

const OFFLINE: Partial<CheckResult> = {
  status: 'offline',
  rating: null,
  supporting: [],
  contradicting: [],
  reasoning: '',
  explanation: 'CHECKFY could not reach the network, so nothing was rated.'
}

function idAt(n: number): string {
  return `${String(NOW + n).padStart(13, '0')}-${n.toString(16).padStart(8, '0')}`
}

function entryFor(
  id: string,
  overrides: Partial<CheckResult> = {},
  screenshot: HistoryScreenshot | null = null
): HistoryEntry {
  const result = makeCheckResult(overrides)
  const category = categoryOf(result)
  if (category === null) throw new Error('fixture is a failure')
  return {
    version: 1,
    id,
    savedAt: new Date(Number(id.slice(0, 13))).toISOString(),
    category,
    result,
    screenshot
  }
}

function codeError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`failed: ${code}`), { code })
}

function entryPath(id: string): string {
  return join(hist, 'entries', `${id}.json`)
}

function imagePath(id: string): string {
  return join(hist, 'images', `${id}.png`)
}

function seedEntry(entry: HistoryEntry, text = JSON.stringify(entry, null, 2)): void {
  mkdirSync(join(hist, 'entries'), { recursive: true })
  writeFileSync(entryPath(entry.id), text, 'utf8')
}

function seedImage(id: string, bytes: Uint8Array = PNG): void {
  mkdirSync(join(hist, 'images'), { recursive: true })
  writeFileSync(imagePath(id), bytes)
}

function seedIndex(content: unknown): void {
  mkdirSync(hist, { recursive: true })
  writeFileSync(
    join(hist, 'index.json'),
    typeof content === 'string' ? content : JSON.stringify(content),
    'utf8'
  )
}

/** Entry files plus the index that names them, newest first. */
function seedChecks(entries: HistoryEntry[]): HistorySummary[] {
  const summaries = entries.map(summarizeHistoryEntry).sort((a, b) => (a.id < b.id ? 1 : -1))
  for (const entry of entries) seedEntry(entry)
  seedIndex({ version: 1, entries: summaries })
  return summaries
}

function readIndex(): { version: number; entries: HistorySummary[] } {
  return JSON.parse(readFileSync(join(hist, 'index.json'), 'utf8')) as {
    version: number
    entries: HistorySummary[]
  }
}

function namesIn(...parts: string[]): string[] {
  const path = join(hist, ...parts)
  return existsSync(path) ? readdirSync(path).sort() : []
}

function makeFs(overrides: Record<string, unknown> = {}): HistoryFs {
  return { ...fsPromises, ...overrides } as unknown as HistoryFs
}

/** A file system that records `<operation> <first argument>` for every call. */
function spyingFs(overrides: Record<string, unknown> = {}): { fs: HistoryFs; calls: string[] } {
  const calls: string[] = []
  const spy = (name: keyof HistoryFs) => (...args: unknown[]) => {
    calls.push(`${name} ${String(args[0])}`)
    const replacement = overrides[name]
    const target = (replacement ?? fsPromises[name]) as (...a: unknown[]) => unknown
    return target(...args)
  }
  const fs = {
    open: spy('open'),
    rename: spy('rename'),
    rm: spy('rm'),
    readFile: spy('readFile'),
    readdir: spy('readdir'),
    mkdir: spy('mkdir'),
    stat: spy('stat')
  } as unknown as HistoryFs
  return { fs, calls }
}

/** Refuses every rename of the index file, with an error that is not retried. */
function failIndexRename(): { fs: HistoryFs; heal: () => void } {
  let failing = true
  const fs = makeFs({
    rename: (from: string, to: string) =>
      failing && String(to).endsWith('index.json')
        ? Promise.reject(codeError('ENOSPC'))
        : fsPromises.rename(from, to)
  })
  return {
    fs,
    heal: () => {
      failing = false
    }
  }
}

/** Refuses the first `times` renames into `damaged/` with `EPERM`, the error Windows gives while another program holds a file. */
function failDamagedRename(times: number): HistoryFs {
  let left = times
  return makeFs({
    rename: (from: string, to: string) => {
      if (String(to).includes('damaged') && left > 0) {
        left -= 1
        return Promise.reject(codeError('EPERM'))
      }
      return fsPromises.rename(from, to)
    }
  })
}

/** Refuses to read one entry file, as another program holding it open does, until `release` is called. */
function lockEntryFile(id: string): { fs: HistoryFs; release: () => void } {
  let locked = true
  const fs = makeFs({
    readFile: (path: string, ...rest: unknown[]) =>
      locked && String(path).endsWith(`${id}.json`)
        ? Promise.reject(codeError('EBUSY'))
        : (fsPromises.readFile as (...a: unknown[]) => unknown)(path, ...rest)
  })
  return {
    fs,
    release: () => {
      locked = false
    }
  }
}

/** The lines of the index file as stored, including any that are not summaries. */
function indexLines(): unknown[] {
  return readIndex().entries as unknown[]
}

function makeStore(options: Partial<HistoryStoreOptions> = {}) {
  const log = vi.fn<(message: string) => void>()
  const store = createHistoryStore({
    dir: hist,
    now: () => NOW,
    randomHex: () => (hexCounter++).toString(16).padStart(8, '0'),
    log,
    ...options
  })
  return { store, log }
}

const FIRST_PAGE = { before: null, limit: 50 }

// ---- tests ---------------------------------------------------------------------------------

describe('historyDirPath', () => {
  it('is the history folder inside the user data folder', () => {
    expect(historyDirPath(root)).toBe(join(root, 'history'))
  })
})

describe('an empty store', () => {
  it('starts empty when the folder does not exist, and creates nothing on disk for list and get', async () => {
    const { store } = makeStore()

    const page = await store.list(FIRST_PAGE)
    const found = await store.get(idAt(1))

    expect(page).toEqual({ entries: [], hasMore: false, recovered: false, lastSaveFailed: false })
    expect(found).toEqual({ ok: false, reason: 'not-found' })
    expect(readdirSync(root)).toEqual([])
  })

  it('starts empty when the folder exists but holds no entry files', async () => {
    mkdirSync(join(hist, 'entries'), { recursive: true })
    const { store } = makeStore()

    expect((await store.list(FIRST_PAGE)).entries).toEqual([])
    expect(existsSync(join(hist, 'index.json'))).toBe(false)
  })
})

describe('add', () => {
  it('writes the image, the entry and the index, and list returns its summary', async () => {
    const { store } = makeStore()

    const summary = await store.add({
      result: makeCheckResult({ source: 'screenshot' }),
      image: { png: PNG, width: 64, height: 48 }
    })

    expect(summary.id).toMatch(HISTORY_ID_PATTERN)
    expect(summary).toMatchObject({
      source: 'screenshot',
      category: 'leans-toward',
      supportingCount: 2,
      contradictingCount: 1,
      hasScreenshot: true
    })
    expect(namesIn('entries')).toEqual([`${summary.id}.json`])
    expect(namesIn('images')).toEqual([`${summary.id}.png`])
    expect(readIndex()).toEqual({ version: 1, entries: [summary] })
    const page = await store.list(FIRST_PAGE)
    expect(page.entries).toEqual([summary])
    const saved = JSON.parse(readFileSync(entryPath(summary.id), 'utf8')) as HistoryEntry
    expect(saved).toMatchObject({
      version: 1,
      id: summary.id,
      category: 'leans-toward',
      screenshot: { width: 64, height: 48 }
    })
    expect(saved.result).toEqual(makeCheckResult({ source: 'screenshot' }))
  })

  it('a text or URL result saves no image, even when an image is passed; a screenshot result saves one PNG named after the entry id', async () => {
    const { store, log } = makeStore()
    const image = { png: PNG, width: 64, height: 48 }

    const text = await store.add({ result: makeCheckResult({ source: 'text' }), image })
    const url = await store.add({ result: makeCheckResult({ source: 'url' }), image })
    const shot = await store.add({ result: makeCheckResult({ source: 'screenshot' }), image })

    expect(text.hasScreenshot).toBe(false)
    expect(url.hasScreenshot).toBe(false)
    expect(shot.hasScreenshot).toBe(true)
    expect(namesIn('images')).toEqual([`${shot.id}.png`])
    expect(log).not.toHaveBeenCalled()
  })

  it('a screenshot result with no image is saved without one, and nothing is logged', async () => {
    const { store, log } = makeStore()

    const summary = await store.add({ result: makeCheckResult({ source: 'screenshot' }), image: null })

    expect(summary.hasScreenshot).toBe(false)
    expect(namesIn('images')).toEqual([])
    expect(log).not.toHaveBeenCalled()
  })

  it('the image is a file, never inline JSON', async () => {
    const { store } = makeStore()

    const summary = await store.add({
      result: makeCheckResult({ source: 'screenshot' }),
      image: { png: PNG, width: 64, height: 48 }
    })

    for (const text of [
      readFileSync(entryPath(summary.id), 'utf8'),
      readFileSync(join(hist, 'index.json'), 'utf8')
    ]) {
      expect(text).not.toMatch(/"png"/)
      expect(text).not.toMatch(/[A-Za-z0-9+/=]{100,}/)
    }
    expect(readFileSync(imagePath(summary.id))).toEqual(Buffer.from(PNG))
  })

  it.each([
    ['a non-PNG', { png: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9]), width: 64, height: 48 }],
    ['a too short', { png: Uint8Array.from(SIGNATURE.slice(0, 4)), width: 64, height: 48 }],
    [
      'an oversized',
      {
        png: (() => {
          const big = new Uint8Array(HISTORY_IMAGE_MAX_BYTES + 1)
          big.set(SIGNATURE)
          return big
        })(),
        width: 64,
        height: 48
      }
    ],
    ['a zero-width', { png: PNG, width: 0, height: 48 }],
    ['a fractional-height', { png: PNG, width: 64, height: 48.5 }]
  ])('%s screenshot is saved without its image, and the check is still saved', async (_name, image) => {
    const { store, log } = makeStore()

    const summary = await store.add({ result: makeCheckResult({ source: 'screenshot' }), image })

    expect(summary.hasScreenshot).toBe(false)
    expect(namesIn('images')).toEqual([])
    expect(namesIn('entries')).toEqual([`${summary.id}.json`])
    expect(log.mock.calls).toEqual([['CHECKFY: History saved a check without its screenshot']])
    const got = await store.get(summary.id)
    expect(got).toMatchObject({ ok: true, image: null })
  })

  it.each([
    ['a failure result', OFFLINE],
    ['a result that fails validation', { rating: 11 }]
  ])('refuses %s and writes nothing', async (_name, overrides) => {
    const { store } = makeStore()

    await expect(
      store.add({ result: makeCheckResult(overrides), image: null })
    ).rejects.toThrow()

    expect(readdirSync(root)).toEqual([])
    expect((await store.list(FIRST_PAGE)).entries).toEqual([])
  })

  it('refuses a result that is not a saved check with a fixed message', async () => {
    const { store } = makeStore()

    await expect(
      store.add({ result: makeCheckResult(OFFLINE), image: null })
    ).rejects.toThrow('HistoryStore: not a result to save')
    expect((await store.list(FIRST_PAGE)).lastSaveFailed).toBe(true)
  })

  it('writes the image, then the entry, then the index, so the index never names a file that is not there', async () => {
    const renamed: string[] = []
    const { store } = makeStore({
      fs: makeFs({
        rename: (from: string, to: string) => {
          renamed.push(relative(hist, String(to)).split(sep).join('/'))
          return fsPromises.rename(from, to)
        }
      })
    })

    const summary = await store.add({
      result: makeCheckResult({ source: 'screenshot' }),
      image: { png: PNG, width: 64, height: 48 }
    })

    expect(renamed).toEqual([`images/${summary.id}.png`, `entries/${summary.id}.json`, 'index.json'])
  })

  it.each([
    ['the image', 'images'],
    ['the entry', 'entries']
  ])('a failed write of %s leaves the index and the list as they were, and sets lastSaveFailed', async (_name, folder) => {
    const first = await makeStore().store.add({ result: makeCheckResult({ claim: 'First' }), image: null })
    const indexBefore = readFileSync(join(hist, 'index.json'), 'utf8')
    const { store } = makeStore({
      fs: makeFs({
        rename: (from: string, to: string) =>
          String(to).includes(`${sep}${folder}${sep}`)
            ? Promise.reject(codeError('ENOSPC'))
            : fsPromises.rename(from, to)
      })
    })

    await expect(
      store.add({
        result: makeCheckResult({ source: 'screenshot' }),
        image: { png: PNG, width: 64, height: 48 }
      })
    ).rejects.toThrow()

    expect(readFileSync(join(hist, 'index.json'), 'utf8')).toBe(indexBefore)
    expect(namesIn('entries')).toEqual([`${first.id}.json`])
    const page = await store.list(FIRST_PAGE)
    expect(page.entries.map((e) => e.id)).toEqual([first.id])
    expect(page.lastSaveFailed).toBe(true)
  })

  it('refuses a check that would be over HISTORY_ENTRY_MAX_BYTES on disk, which a read would call damaged', async () => {
    const { store } = makeStore()
    const url = `https://example.org/${'a'.repeat(HISTORY_ENTRY_MAX_BYTES)}`
    const result = makeCheckResult({
      supporting: [{ id: 'r1', url, title: 'Title', snippet: 'Snippet' }],
      contradicting: [],
      reasoning: 'One source was read.'
    })

    await expect(store.add({ result, image: null })).rejects.toThrow(
      'HistoryStore: the check is too large to save'
    )

    expect(namesIn('entries')).toEqual([])
    expect(existsSync(join(hist, 'index.json'))).toBe(false)
    expect((await store.list(FIRST_PAGE)).lastSaveFailed).toBe(true)
  })

  it('refuses a check with more than 100 citations a side, which an index summary could not hold', async () => {
    const { store } = makeStore()
    const many = Array.from({ length: 101 }, (_, i) => ({
      id: `s${i}`,
      url: `https://example.org/s${i}`,
      title: `Title ${i}`,
      snippet: `Snippet ${i}`
    }))

    await expect(
      store.add({
        result: makeCheckResult({ supporting: many, contradicting: [], reasoning: 'Many sources.' }),
        image: null
      })
    ).rejects.toThrow('HistoryStore: the check does not pass validation')

    expect(namesIn('entries')).toEqual([])
  })

  it('does not keep fields the format does not name', async () => {
    const { store } = makeStore()
    const result = { ...makeCheckResult(), rawModelReply: 'secret text' } as CheckResult

    const summary = await store.add({ result, image: null })

    expect(readFileSync(entryPath(summary.id), 'utf8')).not.toContain('rawModelReply')
  })

  it('a summary stays small', async () => {
    const { store } = makeStore()
    const claim = 'word '.repeat(200).trim()

    const summary = await store.add({ result: makeCheckResult({ claim }), image: null })

    expect(summary.claim.length).toBeLessThanOrEqual(160)
    expect(JSON.stringify(summary).length).toBeLessThan(1024)
  })

  it('ids keep rising within one millisecond and with a clock that goes back, and match HISTORY_ID_PATTERN', async () => {
    const times = [5000, 5000, 5000, 3000, 9000]
    const { store } = makeStore({ now: () => times.shift() ?? 9000 })

    const ids: string[] = []
    for (let i = 0; i < 5; i += 1) {
      ids.push((await store.add({ result: makeCheckResult(), image: null })).id)
    }

    expect(ids.map((id) => id.slice(0, 13))).toEqual([
      '0000000005000',
      '0000000005001',
      '0000000005002',
      '0000000005003',
      '0000000009000'
    ])
    for (const id of ids) expect(id).toMatch(HISTORY_ID_PATTERN)
    expect([...ids].sort()).toEqual(ids)
  })

  it('a failed save leaves the list unchanged and sets lastSaveFailed until the next good save', async () => {
    const first = await makeStore().store.add({ result: makeCheckResult(), image: null })
    const failing = failIndexRename()
    const { store } = makeStore({ fs: failing.fs })

    await expect(store.add({ result: makeCheckResult(), image: null })).rejects.toThrow()

    const afterFailure = await store.list(FIRST_PAGE)
    expect(afterFailure.entries.map((e) => e.id)).toEqual([first.id])
    expect(afterFailure.lastSaveFailed).toBe(true)

    failing.heal()
    const saved = await store.add({ result: makeCheckResult(), image: null })
    const afterSuccess = await store.list(FIRST_PAGE)
    expect(afterSuccess.entries.map((e) => e.id)).toEqual([saved.id, first.id])
    expect(afterSuccess.lastSaveFailed).toBe(false)
  })

  it('notifies added after the write', async () => {
    const { store } = makeStore()
    const seen: string[][] = []
    store.subscribe(() => {
      seen.push(namesIn('entries'))
    })

    const summary = await store.add({ result: makeCheckResult(), image: null })

    expect(seen).toEqual([[`${summary.id}.json`]])
  })
})

describe('list', () => {
  it('pages newest first with before and limit, and reports hasMore', async () => {
    const { store } = makeStore()
    const ids: string[] = []
    for (let i = 0; i < 7; i += 1) {
      ids.push((await store.add({ result: makeCheckResult({ claim: `Claim ${i}` }), image: null })).id)
    }
    const newestFirst = [...ids].reverse()

    const one = await store.list({ before: null, limit: 3 })
    const two = await store.list({ before: one.entries[2].id, limit: 3 })
    const three = await store.list({ before: two.entries[2].id, limit: 3 })

    expect(one.entries.map((e) => e.id)).toEqual(newestFirst.slice(0, 3))
    expect(one.hasMore).toBe(true)
    expect(two.entries.map((e) => e.id)).toEqual(newestFirst.slice(3, 6))
    expect(two.hasMore).toBe(true)
    expect(three.entries.map((e) => e.id)).toEqual(newestFirst.slice(6))
    expect(three.hasMore).toBe(false)
  })

  it('returns at most HISTORY_PAGE_MAX summaries from 500 saved checks', async () => {
    const entries: HistorySummary[] = Array.from({ length: 500 }, (_, i) =>
      summarizeHistoryEntry(entryFor(idAt(i)))
    ).reverse()
    seedIndex({ version: 1, entries })
    const { store } = makeStore()

    const page = await store.list({ before: null, limit: 100 })
    const greedy = await store.list({ before: null, limit: 500 })

    expect(page.entries).toHaveLength(100)
    expect(page.hasMore).toBe(true)
    expect(page.entries[0].id).toBe(idAt(499))
    expect(greedy.entries).toHaveLength(HISTORY_PAGE_MAX)
  })

  it('reads only the index', async () => {
    seedChecks([entryFor(idAt(1)), entryFor(idAt(2), {}, { width: 10, height: 10 })])
    seedImage(idAt(2))
    const { fs, calls } = spyingFs()
    const { store } = makeStore({ fs })

    const page = await store.list(FIRST_PAGE)

    expect(page.entries).toHaveLength(2)
    const opened = calls.filter((call) => /^(readFile|open) /.test(call))
    expect(opened.some((call) => call.endsWith('index.json'))).toBe(true)
    expect(opened.filter((call) => /[\\/](entries|images)[\\/]/.test(call))).toEqual([])
  })
})

describe('get', () => {
  it('returns the full entry and its image', async () => {
    const { store } = makeStore()
    const summary = await store.add({
      result: makeCheckResult({ source: 'screenshot' }),
      image: { png: PNG, width: 64, height: 48 }
    })

    const got = await store.get(summary.id)

    expect(got.ok).toBe(true)
    if (!got.ok) return
    expect(got.entry.id).toBe(summary.id)
    expect(got.entry.result).toEqual(makeCheckResult({ source: 'screenshot' }))
    expect(got.image).toEqual({ png: PNG, width: 64, height: 48 })
  })

  it('returns an entry with no screenshot as image null', async () => {
    const { store } = makeStore()
    const summary = await store.add({ result: makeCheckResult({ source: 'text' }), image: null })

    expect(await store.get(summary.id)).toMatchObject({ ok: true, image: null })
  })

  it('an unknown id, or a path-like id, is not-found and touches no file', async () => {
    const { fs, calls } = spyingFs()
    const { store } = makeStore({ fs })

    for (const id of ['../x', '..\\1765886400000-0a1b2c3d', '1765886400000-0a1b2c3d.json', '']) {
      expect(await store.get(id)).toEqual({ ok: false, reason: 'not-found' })
    }
    expect(calls).toEqual([])

    await store.list(FIRST_PAGE)
    calls.length = 0
    expect(await store.get(idAt(9))).toEqual({ ok: false, reason: 'not-found' })
    expect(calls).toEqual([])
  })

  it('a missing image gives the entry with image null', async () => {
    const entry = entryFor(idAt(1), {}, { width: 10, height: 10 })
    seedChecks([entry])

    const { store } = makeStore()

    expect(await store.get(entry.id)).toMatchObject({ ok: true, image: null })
  })

  it('an image file that is not a PNG is treated as missing', async () => {
    const entry = entryFor(idAt(1), {}, { width: 10, height: 10 })
    seedChecks([entry])
    seedImage(entry.id, Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]))
    const { store } = makeStore()

    expect(await store.get(entry.id)).toMatchObject({ ok: true, image: null })
  })

  it('an image file over HISTORY_IMAGE_MAX_BYTES is treated as missing and is never read', async () => {
    const entry = entryFor(idAt(1), {}, { width: 10, height: 10 })
    seedChecks([entry])
    seedImage(entry.id)
    const { fs, calls } = spyingFs({
      stat: (path: string, ...rest: unknown[]) =>
        String(path).endsWith('.png')
          ? Promise.resolve({ size: HISTORY_IMAGE_MAX_BYTES + 1 })
          : (fsPromises.stat as (...a: unknown[]) => unknown)(path, ...rest)
    })
    const { store } = makeStore({ fs })

    expect(await store.get(entry.id)).toMatchObject({ ok: true, image: null })
    expect(calls.filter((call) => call.startsWith('readFile') && call.endsWith('.png'))).toEqual([])
  })

  it('an image the file system cannot read is never an error', async () => {
    const entry = entryFor(idAt(1), {}, { width: 10, height: 10 })
    seedChecks([entry])
    seedImage(entry.id)
    const { store } = makeStore({
      fs: makeFs({
        stat: (path: string, ...rest: unknown[]) =>
          String(path).endsWith('.png')
            ? Promise.reject(codeError('EACCES'))
            : (fsPromises.stat as (...a: unknown[]) => unknown)(path, ...rest)
      })
    })

    expect(await store.get(entry.id)).toMatchObject({ ok: true, image: null })
  })

  it.each<[string, (entry: HistoryEntry) => string]>([
    ['an unparseable', () => '{not json'],
    ['a rating 11', (entry) => JSON.stringify({ ...entry, result: { ...entry.result, rating: 11 } })],
    [
      'a failure status',
      (entry) =>
        JSON.stringify({ ...entry, result: { ...entry.result, ...OFFLINE } })
    ],
    ['a category mismatch', (entry) => JSON.stringify({ ...entry, category: 'strongly-supported' })],
    ['an id that differs from the file name', (entry) => JSON.stringify({ ...entry, id: idAt(99) })],
    [
      'a valid file padded over HISTORY_ENTRY_MAX_BYTES',
      (entry) => JSON.stringify(entry) + ' '.repeat(HISTORY_ENTRY_MAX_BYTES + 1)
    ]
  ])('%s entry file is moved to damaged/, dropped from the list and reported as damaged', async (_name, damage) => {
    const keep = entryFor(idAt(1))
    const broken = entryFor(idAt(2))
    seedChecks([keep, broken])
    const text = damage(broken)
    writeFileSync(entryPath(broken.id), text, 'utf8')
    const { store } = makeStore()
    const changes: HistoryChanged[] = []
    store.subscribe((change) => changes.push(change))

    const got = await store.get(broken.id)

    expect(got).toEqual({ ok: false, reason: 'damaged' })
    expect(existsSync(entryPath(broken.id))).toBe(false)
    expect(namesIn('damaged')).toEqual([`${broken.id}-${NOW}.json`])
    expect(readFileSync(join(hist, 'damaged', `${broken.id}-${NOW}.json`), 'utf8')).toBe(text)
    expect((await store.list(FIRST_PAGE)).entries.map((e) => e.id)).toEqual([keep.id])
    expect(readIndex().entries.map((e) => e.id)).toEqual([keep.id])
    expect(changes).toEqual([{ kind: 'deleted' }])
    expect(await store.get(broken.id)).toEqual({ ok: false, reason: 'not-found' })
  })

  it('a missing entry file is dropped from the index and reported as not-found', async () => {
    const keep = entryFor(idAt(1))
    const gone = entryFor(idAt(2))
    seedChecks([keep, gone])
    const { store } = makeStore()
    const changes: HistoryChanged[] = []
    store.subscribe((change) => changes.push(change))
    await store.list(FIRST_PAGE)
    rmSync(entryPath(gone.id))

    expect(await store.get(gone.id)).toEqual({ ok: false, reason: 'not-found' })

    expect((await store.list(FIRST_PAGE)).entries.map((e) => e.id)).toEqual([keep.id])
    expect(readIndex().entries.map((e) => e.id)).toEqual([keep.id])
    expect(changes).toEqual([{ kind: 'deleted' }])
    expect(namesIn('damaged')).toEqual([])
  })

  it('a damaged entry file is still moved to damaged/ when the first renames are refused, as a write retries them', async () => {
    const keep = entryFor(idAt(1))
    const broken = entryFor(idAt(2))
    seedChecks([keep, broken])
    writeFileSync(entryPath(broken.id), '{not json', 'utf8')
    const { store } = makeStore({ fs: failDamagedRename(2) })

    expect(await store.get(broken.id)).toEqual({ ok: false, reason: 'damaged' })

    expect(namesIn('damaged')).toEqual([`${broken.id}-${NOW}.json`])
    expect(existsSync(entryPath(broken.id))).toBe(false)
    expect(indexLines()).toEqual([summarizeHistoryEntry(keep)])
  })

  it('a damaged entry file that cannot be moved is never removed: it is hidden, held in the index, and set aside at the next start', async () => {
    const keep = entryFor(idAt(1))
    const broken = entryFor(idAt(2))
    seedChecks([keep, broken])
    writeFileSync(entryPath(broken.id), '{not json', 'utf8')
    const { store, log } = makeStore({ fs: failDamagedRename(Number.POSITIVE_INFINITY) })

    expect(await store.get(broken.id)).toEqual({ ok: false, reason: 'damaged' })

    expect(readFileSync(entryPath(broken.id), 'utf8')).toBe('{not json')
    expect(namesIn('damaged')).toEqual([])
    expect(log).toHaveBeenCalledWith('CHECKFY: History could not set a damaged file aside (EPERM)')
    expect((await store.list(FIRST_PAGE)).entries.map((e) => e.id)).toEqual([keep.id])
    expect(indexLines()).toEqual([summarizeHistoryEntry(keep), { id: broken.id }])

    const next = makeStore().store
    expect((await next.list(FIRST_PAGE)).entries.map((e) => e.id)).toEqual([keep.id])
    expect(namesIn('damaged')).toEqual([`${broken.id}-${NOW}.json`])
    expect(existsSync(entryPath(broken.id))).toBe(false)
    expect(indexLines()).toEqual([summarizeHistoryEntry(keep)])
  })

  it('an entry file that cannot be read for another reason rejects and keeps the entry listed', async () => {
    const entry = entryFor(idAt(1))
    seedChecks([entry])
    const { store } = makeStore({
      fs: makeFs({ readFile: (path: string, ...rest: unknown[]) =>
        String(path).includes('entries')
          ? Promise.reject(codeError('EACCES'))
          : (fsPromises.readFile as (...a: unknown[]) => unknown)(path, ...rest) })
    })

    await expect(store.get(entry.id)).rejects.toThrow()

    expect((await store.list(FIRST_PAGE)).entries.map((e) => e.id)).toEqual([entry.id])
  })
})

describe('loading a damaged folder', () => {
  const valid = () => [entryFor(idAt(1)), entryFor(idAt(3), { source: 'text' }), entryFor(idAt(2))]

  it.each(['{not json', '[]', '{"version":2,"entries":[]}', '{"version":1,"entries":"x"}'])(
    'a corrupt index %s is set aside in damaged/ and the list is rebuilt from the entry files',
    async (content) => {
      for (const entry of valid()) seedEntry(entry)
      seedIndex(content)
      const { store } = makeStore()

      const page = await store.list(FIRST_PAGE)

      expect(page.entries.map((e) => e.id)).toEqual([idAt(3), idAt(2), idAt(1)])
      expect(page.recovered).toBe(true)
      expect(namesIn('damaged')).toEqual([`index-${NOW}.json`])
      expect(readFileSync(join(hist, 'damaged', `index-${NOW}.json`), 'utf8')).toBe(content)
      expect(readIndex().entries.map((e) => e.id)).toEqual([idAt(3), idAt(2), idAt(1)])
    }
  )

  it('a missing index with entry files rebuilds the list', async () => {
    for (const entry of valid()) seedEntry(entry)
    const { store } = makeStore()

    const page = await store.list(FIRST_PAGE)

    expect(page.entries.map((e) => e.id)).toEqual([idAt(3), idAt(2), idAt(1)])
    expect(page.recovered).toBe(true)
    expect(namesIn('damaged')).toEqual([])
    expect(readIndex().entries).toHaveLength(3)
  })

  it('rebuild sets aside entry files that fail validation and lists the rest', async () => {
    const [good, other] = [entryFor(idAt(1)), entryFor(idAt(2))]
    seedEntry(good)
    seedEntry(other)
    seedEntry(entryFor(idAt(3)), '{not json')
    seedEntry(entryFor(idAt(4), { rating: 11 }))
    seedEntry(entryFor(idAt(5)), JSON.stringify(entryFor(idAt(6))))
    writeFileSync(join(hist, 'entries', 'notes.txt'), 'keep me', 'utf8')
    writeFileSync(join(hist, 'entries', 'x.json'), '{}', 'utf8')
    const { store } = makeStore()

    const page = await store.list(FIRST_PAGE)

    expect(page.entries.map((e) => e.id)).toEqual([good.id, other.id].sort().reverse())
    expect(page.recovered).toBe(true)
    expect(namesIn('damaged')).toEqual(
      [idAt(3), idAt(4), idAt(5)].map((id) => `${id}-${NOW}.json`).sort()
    )
    expect(namesIn('entries')).toEqual(
      [`${good.id}.json`, `${other.id}.json`, 'notes.txt', 'x.json'].sort()
    )
  })

  it('an index line that fails its rules is made again from its intact entry file, which is never swept with its image', async () => {
    const shot = entryFor(idAt(2), {}, { width: 10, height: 10 })
    const entries = [entryFor(idAt(1)), shot, entryFor(idAt(3)), entryFor(idAt(4))]
    const summaries = seedChecks(entries)
    seedImage(shot.id)
    seedIndex({
      version: 1,
      entries: [
        { ...summaries[0], extra: 'dropped key' },
        summaries[1],
        { ...summaries[2], claim: '' },
        { ...summaries[3], source: 'a later version' },
        'not an object'
      ]
    })
    const { store } = makeStore()

    const page = await store.list(FIRST_PAGE)

    expect(page.entries.map((e) => e.id)).toEqual([idAt(4), idAt(3), idAt(2), idAt(1)])
    expect(page.entries[0]).not.toHaveProperty('extra')
    expect(page.recovered).toBe(true)
    expect(namesIn('entries')).toEqual(entries.map((e) => `${e.id}.json`))
    expect(namesIn('images')).toEqual([`${shot.id}.png`])
    expect(namesIn('damaged')).toEqual([])
    for (const line of indexLines()) expect(findHistorySummaryProblems(line)).toEqual([])
    expect(readIndex().entries.map((e) => e.id)).toEqual([idAt(4), idAt(3), idAt(2), idAt(1)])
    const again = await makeStore().store.list(FIRST_PAGE)
    expect(again.entries.map((e) => e.id)).toEqual([idAt(4), idAt(3), idAt(2), idAt(1)])
    expect(again.recovered).toBe(false)
  })

  it('an index line whose entry file is damaged sets that file aside, and one whose file is missing is dropped', async () => {
    const entries = [entryFor(idAt(1)), entryFor(idAt(2)), entryFor(idAt(3))]
    const summaries = seedChecks(entries)
    writeFileSync(entryPath(idAt(2)), '{not json', 'utf8')
    rmSync(entryPath(idAt(3)))
    seedIndex({
      version: 1,
      entries: [{ ...summaries[0], claim: '' }, { ...summaries[1], claim: '' }, summaries[2]]
    })
    const { store } = makeStore()

    const page = await store.list(FIRST_PAGE)

    expect(page.entries.map((e) => e.id)).toEqual([idAt(1)])
    expect(page.recovered).toBe(true)
    expect(namesIn('damaged')).toEqual([`${idAt(2)}-${NOW}.json`])
    expect(namesIn('entries')).toEqual([`${idAt(1)}.json`])
    expect(readIndex().entries.map((e) => e.id)).toEqual([idAt(1)])
  })

  it('an index line whose entry file cannot be read now keeps the file and a line for it, so the next start lists the check', async () => {
    const summaries = seedChecks([entryFor(idAt(1)), entryFor(idAt(2)), entryFor(idAt(3))])
    seedIndex({
      version: 1,
      entries: summaries.map((summary) => (summary.id === idAt(2) ? { ...summary, claim: '' } : summary))
    })
    const locked = lockEntryFile(idAt(2))
    const { store, log } = makeStore({ fs: locked.fs })

    const page = await store.list(FIRST_PAGE)
    const added = await store.add({ result: makeCheckResult({ claim: 'Saved meanwhile' }), image: null })

    expect(page.entries.map((e) => e.id)).toEqual([idAt(3), idAt(1)])
    expect(namesIn('entries')).toContain(`${idAt(2)}.json`)
    expect(log).toHaveBeenCalledWith('CHECKFY: History could not read a saved check (EBUSY)')
    expect((await store.list(FIRST_PAGE)).lastSaveFailed).toBe(false)
    expect(indexLines()).toContainEqual({ id: idAt(2) })

    locked.release()
    const next = await makeStore().store.list(FIRST_PAGE)
    expect(next.entries.map((e) => e.id).sort()).toEqual([idAt(1), idAt(2), idAt(3), added.id].sort())
    expect(namesIn('entries')).toContain(`${idAt(2)}.json`)
    expect(indexLines().every((line) => findHistorySummaryProblems(line).length === 0)).toBe(true)
  })

  it('an entry file that cannot be read during a rebuild is held and left in place: the rest is listed and saves keep working', async () => {
    const [a, b] = [entryFor(idAt(1)), entryFor(idAt(2))]
    seedEntry(a)
    seedEntry(b)
    mkdirSync(join(hist, 'entries', `${idAt(3)}.json`), { recursive: true })
    seedIndex('{not json')
    const { store, log } = makeStore()

    const page = await store.list(FIRST_PAGE)
    const saved = await store.add({ result: makeCheckResult({ claim: 'Saved after' }), image: null })

    expect(page.entries.map((e) => e.id)).toEqual([idAt(2), idAt(1)])
    expect(page.recovered).toBe(true)
    expect(log).toHaveBeenCalledWith('CHECKFY: History could not read a saved check (EISDIR)')
    expect(statSync(join(hist, 'entries', `${idAt(3)}.json`)).isDirectory()).toBe(true)
    const after = await store.list(FIRST_PAGE)
    expect(after.entries.map((e) => e.id)).toEqual([idAt(2), idAt(1), saved.id])
    expect(after.lastSaveFailed).toBe(false)
    expect(indexLines()).toContainEqual({ id: idAt(3) })

    const next = await makeStore().store.list(FIRST_PAGE)
    expect(next.entries.map((e) => e.id)).toEqual([idAt(2), idAt(1), saved.id])
    expect(statSync(join(hist, 'entries', `${idAt(3)}.json`)).isDirectory()).toBe(true)
  })

  it('a rebuild that cannot move a damaged entry file leaves it in place and held, and the next start sets it aside', async () => {
    const good = entryFor(idAt(1))
    seedEntry(good)
    seedEntry(entryFor(idAt(2)), '{not json')
    const { store } = makeStore({ fs: failDamagedRename(Number.POSITIVE_INFINITY) })

    const page = await store.list(FIRST_PAGE)

    expect(page.entries.map((e) => e.id)).toEqual([good.id])
    expect(readFileSync(entryPath(idAt(2)), 'utf8')).toBe('{not json')
    expect(indexLines()).toEqual([summarizeHistoryEntry(good), { id: idAt(2) }])

    const next = makeStore().store
    expect((await next.list(FIRST_PAGE)).entries.map((e) => e.id)).toEqual([good.id])
    expect(namesIn('damaged')).toEqual([`${idAt(2)}-${NOW}.json`])
  })

  it('clear forgets held files, so the empty index names nothing', async () => {
    seedEntry(entryFor(idAt(1)))
    mkdirSync(join(hist, 'entries', `${idAt(3)}.json`), { recursive: true })
    seedIndex('{not json')
    const { store } = makeStore()
    await store.list(FIRST_PAGE)

    await store.clear()

    expect(readIndex()).toEqual({ version: 1, entries: [] })
  })

  it('rebuild sets aside a valid entry file that is over HISTORY_ENTRY_MAX_BYTES', async () => {
    const [good, big] = [entryFor(idAt(1)), entryFor(idAt(2))]
    seedEntry(good)
    seedEntry(big, JSON.stringify(big) + ' '.repeat(HISTORY_ENTRY_MAX_BYTES + 1))
    const { store } = makeStore()

    const page = await store.list(FIRST_PAGE)

    expect(page.entries.map((e) => e.id)).toEqual([good.id])
    expect(namesIn('damaged')).toEqual([`${big.id}-${NOW}.json`])
  })

  it('a file that cannot be removed does not stop the sweep of the others', async () => {
    const kept = entryFor(idAt(1))
    seedChecks([kept])
    for (const n of [2, 3, 4]) seedEntry(entryFor(idAt(n)))
    const { store } = makeStore({
      fs: makeFs({
        rm: (path: string, ...rest: unknown[]) =>
          String(path).endsWith(`${idAt(2)}.json`)
            ? Promise.reject(codeError('EPERM'))
            : (fsPromises.rm as (...a: unknown[]) => unknown)(path, ...rest)
      })
    })

    await store.list(FIRST_PAGE)

    expect(namesIn('entries')).toEqual([`${kept.id}.json`, `${idAt(2)}.json`])
  })

  it('an index that is out of order, or repeats an id, lists each check once, newest first', async () => {
    const entries = [entryFor(idAt(1)), entryFor(idAt(2))]
    const summaries = seedChecks(entries)
    seedIndex({ version: 1, entries: [summaries[1], summaries[0], summaries[1]] })
    const { store } = makeStore()

    const page = await store.list(FIRST_PAGE)

    expect(page.entries.map((e) => e.id)).toEqual([idAt(2), idAt(1)])
  })

  it('an index that cannot be read for another reason (EACCES) rejects, caches nothing, and the next call tries again', async () => {
    seedChecks([entryFor(idAt(1))])
    let failures = 1
    const { store } = makeStore({
      fs: makeFs({
        readFile: (path: string, ...rest: unknown[]) => {
          if (String(path).endsWith('index.json') && failures > 0) {
            failures -= 1
            return Promise.reject(codeError('EACCES'))
          }
          return (fsPromises.readFile as (...a: unknown[]) => unknown)(path, ...rest)
        }
      })
    })

    await expect(store.list(FIRST_PAGE)).rejects.toThrow()

    const page = await store.list(FIRST_PAGE)
    expect(page.entries.map((e) => e.id)).toEqual([idAt(1)])
    expect(page.recovered).toBe(false)
    expect(namesIn('damaged')).toEqual([])
  })

  it('a crash between write and rename leaves the old index intact, and the next start ignores and removes the .tmp file', async () => {
    const first = makeStore().store
    const a = await first.add({ result: makeCheckResult({ claim: 'Claim A' }), image: null })
    const crashing = makeStore({
      fs: makeFs({
        rename: (from: string, to: string) =>
          String(to).endsWith('index.json')
            ? Promise.reject(codeError('EIO'))
            : fsPromises.rename(from, to),
        rm: () => Promise.resolve()
      })
    }).store

    await expect(
      crashing.add({ result: makeCheckResult({ claim: 'Claim B' }), image: null })
    ).rejects.toThrow()

    const tmp = join(hist, 'index.json.tmp')
    expect(existsSync(tmp)).toBe(true)
    expect(readFileSync(tmp, 'utf8')).toContain('Claim B')
    const third = makeStore().store
    const page = await third.list(FIRST_PAGE)
    expect(page.entries.map((e) => e.id)).toEqual([a.id])
    expect(page.recovered).toBe(false)
    expect(readdirSync(hist).filter((name) => name.endsWith('.tmp'))).toEqual([])
    expect(namesIn('entries')).toEqual([`${a.id}.json`])
  })

  it('files left by a cut-off save or delete are removed at the next start', async () => {
    const kept = entryFor(idAt(1), {}, { width: 10, height: 10 })
    seedChecks([kept])
    seedImage(kept.id)
    seedEntry(entryFor(idAt(2)))
    seedImage(idAt(3))
    writeFileSync(join(hist, 'entries', `${idAt(4)}.json.tmp`), '{}', 'utf8')
    writeFileSync(join(hist, 'images', `${idAt(4)}.png.tmp`), 'x', 'utf8')
    writeFileSync(join(hist, 'entries', 'notes.txt'), 'not ours', 'utf8')
    const { store } = makeStore()

    const page = await store.list(FIRST_PAGE)

    expect(page.entries.map((e) => e.id)).toEqual([kept.id])
    expect(page.recovered).toBe(false)
    expect(namesIn('entries')).toEqual([`${kept.id}.json`, 'notes.txt'])
    expect(namesIn('images')).toEqual([`${kept.id}.png`])
  })
})

describe('delete', () => {
  it('removes the summary, the entry file and the image, and notifies deleted once', async () => {
    const { store } = makeStore()
    const keep = await store.add({ result: makeCheckResult(), image: null })
    const doomed = await store.add({
      result: makeCheckResult({ source: 'screenshot' }),
      image: { png: PNG, width: 64, height: 48 }
    })
    const changes: HistoryChanged[] = []
    store.subscribe((change) => changes.push(change))

    await store.delete(doomed.id)

    expect((await store.list(FIRST_PAGE)).entries.map((e) => e.id)).toEqual([keep.id])
    expect(readIndex().entries.map((e) => e.id)).toEqual([keep.id])
    expect(namesIn('entries')).toEqual([`${keep.id}.json`])
    expect(namesIn('images')).toEqual([])
    expect(changes).toEqual([{ kind: 'deleted' }])
    expect(await store.get(doomed.id)).toEqual({ ok: false, reason: 'not-found' })
  })

  it('of an unknown or malformed id changes nothing and notifies nothing', async () => {
    const { fs, calls } = spyingFs()
    const { store } = makeStore({ fs })
    const kept = await store.add({ result: makeCheckResult(), image: null })
    const changes: HistoryChanged[] = []
    store.subscribe((change) => changes.push(change))
    const before = readFileSync(join(hist, 'index.json'), 'utf8')
    calls.length = 0

    await store.delete(idAt(77))
    await store.delete('../index')
    await store.delete('')

    expect(changes).toEqual([])
    expect(calls).toEqual([])
    expect(readFileSync(join(hist, 'index.json'), 'utf8')).toBe(before)
    expect((await store.list(FIRST_PAGE)).entries.map((e) => e.id)).toEqual([kept.id])
  })

  it('still succeeds when a file cannot be removed, because the index no longer names it', async () => {
    const { store, log } = makeStore({
      fs: makeFs({
        rm: (path: string, ...rest: unknown[]) =>
          String(path).includes('entries')
            ? Promise.reject(codeError('EBUSY'))
            : (fsPromises.rm as (...a: unknown[]) => unknown)(path, ...rest)
      })
    })
    const added = await store.add({ result: makeCheckResult(), image: null })

    await store.delete(added.id)

    expect((await store.list(FIRST_PAGE)).entries).toEqual([])
    expect(log.mock.calls.every(([line]) => FIXED_LINE.test(line))).toBe(true)
  })
})

describe('clear', () => {
  it('removes every entry, image and set-aside file, leaves an empty index, resets the flags and notifies cleared', async () => {
    seedChecks([entryFor(idAt(1), {}, { width: 10, height: 10 }), entryFor(idAt(2))])
    seedImage(idAt(1))
    seedIndex('{not json')
    mkdirSync(join(hist, 'damaged'), { recursive: true })
    const { store } = makeStore()
    expect((await store.list(FIRST_PAGE)).recovered).toBe(true)
    const changes: HistoryChanged[] = []
    store.subscribe((change) => changes.push(change))

    await store.clear()

    expect(namesIn('entries')).toEqual([])
    expect(namesIn('images')).toEqual([])
    expect(existsSync(join(hist, 'damaged'))).toBe(false)
    expect(readIndex()).toEqual({ version: 1, entries: [] })
    expect(await store.list(FIRST_PAGE)).toEqual({
      entries: [],
      hasMore: false,
      recovered: false,
      lastSaveFailed: false
    })
    expect(changes).toEqual([{ kind: 'cleared' }])
  })

  it('clears lastSaveFailed', async () => {
    const failing = failIndexRename()
    const { store } = makeStore({ fs: failing.fs })
    await expect(store.add({ result: makeCheckResult(), image: null })).rejects.toThrow()
    expect((await store.list(FIRST_PAGE)).lastSaveFailed).toBe(true)
    failing.heal()

    await store.clear()

    expect((await store.list(FIRST_PAGE)).lastSaveFailed).toBe(false)
  })

  it('works on a folder that was never created, and a store started after it lists nothing', async () => {
    const { store } = makeStore()

    await store.clear()

    expect(readIndex()).toEqual({ version: 1, entries: [] })
    expect((await makeStore().store.list(FIRST_PAGE)).entries).toEqual([])
  })

  it.each(['delete', 'clear'] as const)(
    'a failed index write during %s rejects and keeps the list as it was',
    async (operation) => {
      const added = await makeStore().store.add({ result: makeCheckResult(), image: null })
      const broken = failIndexRename()
      const { store: second } = makeStore({ fs: broken.fs })
      const changes: HistoryChanged[] = []
      second.subscribe((change) => changes.push(change))

      await expect(operation === 'delete' ? second.delete(added.id) : second.clear()).rejects.toThrow()

      expect((await second.list(FIRST_PAGE)).entries.map((e) => e.id)).toEqual([added.id])
      expect(namesIn('entries')).toEqual([`${added.id}.json`])
      expect(changes).toEqual([])
    }
  )
})

describe('ordering, notifications and logging', () => {
  it('runs operations one at a time in call order: a list called right after an add that was not awaited sees the entry', async () => {
    const { store } = makeStore()

    const added = store.add({ result: makeCheckResult(), image: null })
    const listed = store.list(FIRST_PAGE)

    const [summary, page] = await Promise.all([added, listed])
    expect(page.entries).toEqual([summary])
  })

  it('a failed operation does not stop the queue', async () => {
    const { store } = makeStore()

    const failed = store.add({ result: makeCheckResult(OFFLINE), image: null })
    const listed = store.list(FIRST_PAGE)

    await expect(failed).rejects.toThrow()
    expect((await listed).entries).toEqual([])
  })

  it('a throwing listener is logged and does not stop the store; unsubscribe stops the calls', async () => {
    const { store, log } = makeStore()
    const bad = vi.fn(() => {
      throw new Error('listener secret claim text')
    })
    const good = vi.fn()
    store.subscribe(bad)
    const stop = store.subscribe(good)

    await store.add({ result: makeCheckResult(), image: null })

    expect(bad).toHaveBeenCalledTimes(1)
    expect(good).toHaveBeenCalledWith({ kind: 'added' })
    expect(log.mock.calls).toEqual([['CHECKFY: History listener failed']])

    stop()
    await store.add({ result: makeCheckResult(), image: null })
    expect(good).toHaveBeenCalledTimes(1)
  })

  it('never logs claim text, a URL or a path', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const info = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const claim = 'A very private claim about my neighbour'
    const secret = entryFor(idAt(1), { claim })
    seedEntry(secret, '{not json')
    seedIndex('{not json')
    const failing = failIndexRename()
    const lines: string[] = []
    const store = createHistoryStore({
      dir: hist,
      fs: failing.fs,
      now: () => NOW,
      randomHex: () => '0000000a',
      log: (line) => lines.push(line)
    })
    store.subscribe(() => {
      throw new Error(claim)
    })

    await store.list(FIRST_PAGE).catch(() => undefined)
    failing.heal()
    await store.add({
      result: makeCheckResult({ claim, source: 'screenshot' }),
      image: { png: Uint8Array.from([1, 2, 3]), width: 1, height: 1 }
    })
    await store.get(idAt(1))

    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) {
      expect(line).toMatch(FIXED_LINE)
      expect(line).not.toContain(claim)
      expect(line).not.toContain('https://')
      expect(line).not.toContain(root)
    }
    for (const spy of [warn, error, info]) {
      for (const call of spy.mock.calls) {
        expect(JSON.stringify(call)).not.toContain(claim)
        expect(JSON.stringify(call)).not.toContain(root)
      }
    }
  })
})
