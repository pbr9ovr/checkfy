// The saved checks, on disk under `<userData>/history/`: an index of summaries, one JSON file per
// check and one PNG per screenshot. Nothing here reaches a network; the store only reads and
// writes its own folder.

import { randomBytes } from 'node:crypto'
import * as nodeFs from 'node:fs/promises'
import { join } from 'node:path'
import type { CroppedCapture } from '../../shared/capture'
import { categoryOf } from '../../shared/category'
import type { Citation, CheckResult } from '../../shared/check'
import {
  HISTORY_FORMAT_VERSION,
  HISTORY_PAGE_MAX,
  findHistoryEntryProblems,
  findHistorySummaryProblems,
  isHistoryId,
  summarizeHistoryEntry,
  type HistoryChanged,
  type HistoryEntry,
  type HistoryGetResult,
  type HistoryImage,
  type HistoryListRequest,
  type HistoryPage,
  type HistoryScreenshot,
  type HistorySummary
} from '../../shared/history'
import { errorCode, renameWithRetry, writeFileAtomic, type AtomicFs } from './atomic-file'

export const HISTORY_DIR_NAME = 'history'
export const HISTORY_INDEX_FILE = 'index.json'
export const HISTORY_ENTRIES_DIR = 'entries'
export const HISTORY_IMAGES_DIR = 'images'
export const HISTORY_DAMAGED_DIR = 'damaged'
/** A saved check larger than this is damaged. */
export const HISTORY_ENTRY_MAX_BYTES = 1_048_576
/** A screenshot larger than this is neither saved nor read back. */
export const HISTORY_IMAGE_MAX_BYTES = 67_108_864

const PNG_SIGNATURE: readonly number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

export function historyDirPath(userDataDir: string): string {
  return join(userDataDir, HISTORY_DIR_NAME)
}

/** The members of `node:fs/promises` the store uses, so a test can swap them. */
export type HistoryFs = AtomicFs &
  Pick<typeof import('node:fs/promises'), 'readFile' | 'readdir' | 'mkdir' | 'stat'>

export interface HistoryStoreOptions {
  /** The history folder itself, for example `historyDirPath(userDataDir)`. */
  dir: string
  fs?: HistoryFs
  now?: () => number
  /** 8 lowercase hex characters. */
  randomHex?: () => string
  /** Gets fixed text only: never a claim, a URL, a path or a result. */
  log?: (message: string) => void
}

export interface HistoryStore {
  add(input: { result: CheckResult; image: CroppedCapture | null }): Promise<HistorySummary>
  list(request: HistoryListRequest): Promise<HistoryPage>
  get(id: string): Promise<HistoryGetResult>
  delete(id: string): Promise<void>
  clear(): Promise<void>
  subscribe(listener: (change: HistoryChanged) => void): () => void
}

type EntryRead =
  | { readonly kind: 'ok'; readonly entry: HistoryEntry }
  | { readonly kind: 'missing' }
  | { readonly kind: 'damaged' }

/** An entry read that could fail for a reason that is not the file's content: a lock, an ACL, a folder. */
type EntryReadOutcome = EntryRead | { readonly kind: 'unreadable' }

const NOT_FOUND = { ok: false, reason: 'not-found' } as const
const DAMAGED = { ok: false, reason: 'damaged' } as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function startsWithPngSignature(bytes: Uint8Array): boolean {
  return bytes.byteLength >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b)
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

/** The bytes as a plain `Uint8Array` over a buffer of their own, so a clone of them holds nothing else. */
function toPlainBytes(bytes: Uint8Array): Uint8Array {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? new Uint8Array(bytes.buffer, 0, bytes.byteLength)
    : Uint8Array.from(bytes)
}

function newestFirst(a: HistorySummary, b: HistorySummary): number {
  if (a.id === b.id) return 0
  return a.id < b.id ? 1 : -1
}

function idFromFileName(name: string, extension: '.json' | '.png'): string | null {
  if (!name.endsWith(extension)) return null
  const id = name.slice(0, -extension.length)
  return isHistoryId(id) ? id : null
}

function copySummary(summary: HistorySummary): HistorySummary {
  return Object.freeze({
    id: summary.id,
    savedAt: summary.savedAt,
    source: summary.source,
    category: summary.category,
    claim: summary.claim,
    supportingCount: summary.supportingCount,
    contradictingCount: summary.contradictingCount,
    hasScreenshot: summary.hasScreenshot
  })
}

function copyCitation(citation: Citation): Citation {
  return { id: citation.id, url: citation.url, title: citation.title, snippet: citation.snippet }
}

/** Only the fields of a `CheckResult`, so nothing else a caller attached is ever saved. */
function copyResult(result: CheckResult): CheckResult {
  return {
    checkId: result.checkId,
    claim: result.claim,
    source: result.source,
    status: result.status,
    rating: result.rating,
    supporting: result.supporting.map(copyCitation),
    contradicting: result.contradicting.map(copyCitation),
    explanation: result.explanation,
    reasoning: result.reasoning,
    modelId: result.modelId,
    finishedAt: result.finishedAt
  }
}

function copyEntry(entry: HistoryEntry): HistoryEntry {
  return {
    version: HISTORY_FORMAT_VERSION,
    id: entry.id,
    savedAt: entry.savedAt,
    category: entry.category,
    result: copyResult(entry.result),
    screenshot:
      entry.screenshot === null
        ? null
        : { width: entry.screenshot.width, height: entry.screenshot.height }
  }
}

/** The summaries an index file holds, or `null` when the file is not a usable index. */
function parseIndex(text: string): unknown[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(parsed) || parsed.version !== HISTORY_FORMAT_VERSION) return null
  return Array.isArray(parsed.entries) ? (parsed.entries as unknown[]) : null
}

export function createHistoryStore(options: HistoryStoreOptions): HistoryStore {
  const { dir } = options
  const fs: HistoryFs = options.fs ?? nodeFs
  const now = options.now ?? Date.now
  const randomHex = options.randomHex ?? (() => randomBytes(4).toString('hex'))
  const log = options.log ?? ((message: string) => console.warn(message))

  const indexPath = join(dir, HISTORY_INDEX_FILE)
  const entriesDir = join(dir, HISTORY_ENTRIES_DIR)
  const imagesDir = join(dir, HISTORY_IMAGES_DIR)
  const damagedDir = join(dir, HISTORY_DAMAGED_DIR)
  const entryPath = (id: string): string => join(entriesDir, `${id}.json`)
  const imagePath = (id: string): string => join(imagesDir, `${id}.png`)

  /** `null` until the first operation has loaded the index. */
  let summaries: readonly HistorySummary[] | null = null
  let recovered = false
  let lastSaveFailed = false
  let lastIdTime = 0
  /**
   * Ids of saved check files this process could not read, or could not move to `damaged/`. They stay
   * where they are. The index keeps a line `{ id }` for each, which is no summary: the next start reads
   * the file again, and the sweep leaves it alone.
   */
  const held = new Set<string>()
  const listeners = new Set<(change: HistoryChanged) => void>()

  /** Every public method runs here, one after the other. A failed operation does not stop it. */
  let tail: Promise<unknown> = Promise.resolve()
  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = tail.then(operation)
    tail = result.catch(() => undefined)
    return result
  }

  /** Logs fixed text and the system error code, nothing else about the error. */
  function logFailure(message: string, error: unknown): void {
    const code = errorCode(error)
    log(code !== undefined && /^[A-Z0-9_]{1,32}$/.test(code) ? `${message} (${code})` : message)
  }

  function notify(change: HistoryChanged): void {
    for (const listener of [...listeners]) {
      try {
        listener(change)
      } catch {
        log('CHECKFY: History listener failed')
      }
    }
  }

  /** The file names in a folder, or `null` when the folder does not exist. */
  async function readNames(folder: string): Promise<string[] | null> {
    try {
      return await fs.readdir(folder)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return null
      throw error
    }
  }

  function writeIndex(entries: readonly HistorySummary[]): Promise<void> {
    const heldLines = [...held].map((id) => ({ id }))
    return writeFileAtomic(
      fs,
      indexPath,
      JSON.stringify({ version: HISTORY_FORMAT_VERSION, entries: [...entries, ...heldLines] })
    )
  }

  /** Writes the index without failing the operation: the list in memory is right either way. */
  async function tryWriteIndex(entries: readonly HistorySummary[]): Promise<void> {
    try {
      await writeIndex(entries)
    } catch (error) {
      logFailure('CHECKFY: History could not write its index', error)
    }
  }

  async function removeFile(path: string): Promise<void> {
    try {
      await fs.rm(path, { force: true })
    } catch (error) {
      logFailure('CHECKFY: History could not remove a file', error)
    }
  }

  /**
   * Moves a damaged file to `damaged/`, retrying a refused rename the way a write does. When the file
   * cannot be moved it stays where it is, nothing is removed, and the answer is `false`.
   */
  async function setAside(from: string, name: string): Promise<boolean> {
    try {
      await fs.mkdir(damagedDir, { recursive: true })
      await renameWithRetry(fs, from, join(damagedDir, name))
      return true
    } catch (error) {
      logFailure('CHECKFY: History could not set a damaged file aside', error)
      return false
    }
  }

  /** Sets a damaged entry file aside. A file that cannot be moved is held, so it is neither lost nor listed. */
  async function settleDamaged(id: string): Promise<void> {
    if (!(await setAside(entryPath(id), `${id}-${now()}.json`))) held.add(id)
  }

  /**
   * Removes the files in `folder` that `shouldRemove` picks. A file that cannot be removed now does not
   * stop the others, and a later start tries it again.
   */
  async function removeMatching(folder: string, shouldRemove: (name: string) => boolean): Promise<void> {
    let names: string[]
    try {
      names = (await readNames(folder)) ?? []
    } catch {
      return
    }
    for (const name of names) {
      if (!shouldRemove(name)) continue
      try {
        await fs.rm(join(folder, name), { force: true })
      } catch {
        // Left for a later start.
      }
    }
  }

  async function removeTemporaryFiles(): Promise<void> {
    for (const folder of [dir, entriesDir, imagesDir]) {
      await removeMatching(folder, (name) => name.endsWith('.tmp'))
    }
  }

  /** Removes entry and image files the index does not name: a cut-off add or delete left them. */
  async function sweep(listed: ReadonlySet<string>): Promise<void> {
    await removeMatching(entriesDir, (name) => {
      const id = idFromFileName(name, '.json')
      return id !== null && !listed.has(id)
    })
    await removeMatching(imagesDir, (name) => {
      const id = idFromFileName(name, '.png')
      return id !== null && !listed.has(id)
    })
  }

  /** Reads one entry file. Any read error but a missing file is thrown. */
  async function readEntryFile(id: string): Promise<EntryRead> {
    const path = entryPath(id)
    let text: string
    try {
      const { size } = await fs.stat(path)
      if (size > HISTORY_ENTRY_MAX_BYTES) return { kind: 'damaged' }
      text = await fs.readFile(path, 'utf8')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return { kind: 'missing' }
      throw error
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return { kind: 'damaged' }
    }
    if (findHistoryEntryProblems(parsed).length > 0) return { kind: 'damaged' }
    const entry = parsed as HistoryEntry
    return entry.id === id ? { kind: 'ok', entry: copyEntry(entry) } : { kind: 'damaged' }
  }

  /** Like `readEntryFile`, but a file that cannot be read for another reason is a result, not a throw. */
  async function tryReadEntryFile(id: string): Promise<EntryReadOutcome> {
    try {
      return await readEntryFile(id)
    } catch (error) {
      logFailure('CHECKFY: History could not read a saved check', error)
      return { kind: 'unreadable' }
    }
  }

  /**
   * The index from the entry files alone. It holds one summary at a time, never an entry. A file that
   * cannot be read now is held, and the rest are listed.
   */
  async function rebuild(): Promise<HistorySummary[]> {
    const found: HistorySummary[] = []
    for (const name of (await readNames(entriesDir)) ?? []) {
      const id = idFromFileName(name, '.json')
      if (id === null) continue
      const read = await tryReadEntryFile(id)
      if (read.kind === 'ok') found.push(copySummary(summarizeHistoryEntry(read.entry)))
      else if (read.kind === 'damaged') await settleDamaged(id)
      else if (read.kind === 'unreadable') held.add(id)
    }
    found.sort(newestFirst)
    await tryWriteIndex(found)
    return found
  }

  async function load(): Promise<{ list: HistorySummary[]; recovered: boolean }> {
    if ((await readNames(dir)) === null) return { list: [], recovered: false }
    await removeTemporaryFiles()

    let text: string
    try {
      text = await fs.readFile(indexPath, 'utf8')
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error
      const names = (await readNames(entriesDir)) ?? []
      if (names.length === 0) return { list: [], recovered: false }
      return { list: await rebuild(), recovered: true }
    }

    const stored = parseIndex(text)
    if (stored === null) {
      await setAside(indexPath, `index-${now()}.json`)
      return { list: await rebuild(), recovered: true }
    }

    const listed = new Set<string>()
    const kept: HistorySummary[] = []
    let changed = false
    for (const item of stored) {
      if (findHistorySummaryProblems(item).length === 0) {
        const summary = copySummary(item as HistorySummary)
        if (listed.has(summary.id)) {
          changed = true
        } else {
          listed.add(summary.id)
          kept.push(summary)
        }
        continue
      }
      changed = true
      // A line that fails its rules says nothing about the check it names, which may be intact in its
      // own file: that file is the record, so the line is made again from it, and never swept away.
      if (!isRecord(item) || !isHistoryId(item.id) || listed.has(item.id)) continue
      const id = item.id
      const read = await tryReadEntryFile(id)
      if (read.kind === 'ok') {
        listed.add(id)
        kept.push(copySummary(summarizeHistoryEntry(read.entry)))
      } else if (read.kind === 'damaged') {
        await settleDamaged(id)
      } else if (read.kind === 'unreadable') {
        held.add(id)
      }
    }
    kept.sort(newestFirst)
    if (changed) await tryWriteIndex(kept)
    await sweep(new Set([...listed, ...held]))
    return { list: kept, recovered: changed }
  }

  async function ensureLoaded(): Promise<readonly HistorySummary[]> {
    if (summaries === null) {
      const loaded = await load()
      summaries = loaded.list
      recovered = loaded.recovered
    }
    return summaries
  }

  /** Drops an id the files no longer back. The list in memory changes only once the index is written. */
  async function dropFromIndex(id: string): Promise<void> {
    const next = (summaries ?? []).filter((summary) => summary.id !== id)
    try {
      await writeIndex(next)
    } catch (error) {
      logFailure('CHECKFY: History could not write its index', error)
      return
    }
    summaries = next
    notify({ kind: 'deleted' })
  }

  async function readImage(entry: HistoryEntry): Promise<HistoryImage | null> {
    if (entry.screenshot === null) return null
    const path = imagePath(entry.id)
    try {
      const { size } = await fs.stat(path)
      if (size > HISTORY_IMAGE_MAX_BYTES) return null
      const bytes = await fs.readFile(path)
      if (bytes.byteLength > HISTORY_IMAGE_MAX_BYTES || !startsWithPngSignature(bytes)) return null
      return {
        png: toPlainBytes(bytes),
        width: entry.screenshot.width,
        height: entry.screenshot.height
      }
    } catch {
      return null
    }
  }

  /**
   * The image to save with a check, or `null`: for a text or URL check, when no image came with
   * the check, or (with a log line) when the image that came with a screenshot check is unusable.
   */
  function imageToKeep(result: CheckResult, image: CroppedCapture | null): CroppedCapture | null {
    if (result.source !== 'screenshot' || image === null) return null
    if (
      image.png instanceof Uint8Array &&
      startsWithPngSignature(image.png) &&
      image.png.byteLength <= HISTORY_IMAGE_MAX_BYTES &&
      isPositiveInteger(image.width) &&
      isPositiveInteger(image.height)
    ) {
      return image
    }
    log('CHECKFY: History saved a check without its screenshot')
    return null
  }

  function mintId(): { id: string; time: number } {
    const time = Math.max(now(), lastIdTime + 1)
    lastIdTime = time
    return { id: `${String(time).padStart(13, '0')}-${randomHex()}`, time }
  }

  return {
    add({ result, image }) {
      return enqueue(async () => {
        try {
          const category = categoryOf(result)
          if (category === null) throw new Error('HistoryStore: not a result to save')
          const current = await ensureLoaded()
          const { id, time } = mintId()
          const kept = imageToKeep(result, image)
          const screenshot: HistoryScreenshot | null =
            kept === null ? null : { width: kept.width, height: kept.height }
          const entry: HistoryEntry = {
            version: HISTORY_FORMAT_VERSION,
            id,
            savedAt: new Date(time).toISOString(),
            category,
            result: copyResult(result),
            screenshot
          }
          if (findHistoryEntryProblems(entry).length > 0) {
            throw new Error('HistoryStore: the check does not pass validation')
          }

          // A file this large is read back as damaged, so nothing that large is written.
          const entryJson = JSON.stringify(entry, null, 2)
          if (Buffer.byteLength(entryJson) > HISTORY_ENTRY_MAX_BYTES) {
            throw new Error('HistoryStore: the check is too large to save')
          }

          // The order is the crash-safety rule: the index never names a file that is not there yet.
          await fs.mkdir(entriesDir, { recursive: true })
          if (kept !== null) {
            await fs.mkdir(imagesDir, { recursive: true })
            await writeFileAtomic(fs, imagePath(id), kept.png)
          }
          await writeFileAtomic(fs, entryPath(id), entryJson)
          const summary = copySummary(summarizeHistoryEntry(entry))
          const next = [summary, ...current].sort(newestFirst)
          await writeIndex(next)

          summaries = next
          lastSaveFailed = false
          notify({ kind: 'added' })
          return summary
        } catch (error) {
          lastSaveFailed = true
          throw error
        }
      })
    },

    list(request) {
      return enqueue(async () => {
        const all = await ensureLoaded()
        const start =
          request.before === null
            ? 0
            : all.findIndex((summary) => summary.id < (request.before as string))
        const first = start === -1 ? all.length : start
        const limit = Math.max(0, Math.min(request.limit, HISTORY_PAGE_MAX))
        return {
          entries: all.slice(first, first + limit),
          hasMore: first + limit < all.length,
          recovered,
          lastSaveFailed
        }
      })
    },

    get(id) {
      return enqueue(async (): Promise<HistoryGetResult> => {
        if (!isHistoryId(id)) return NOT_FOUND
        const current = await ensureLoaded()
        if (!current.some((summary) => summary.id === id)) return NOT_FOUND

        const read = await readEntryFile(id)
        if (read.kind === 'missing') {
          await dropFromIndex(id)
          return NOT_FOUND
        }
        if (read.kind === 'damaged') {
          await settleDamaged(id)
          await dropFromIndex(id)
          return DAMAGED
        }
        return { ok: true, entry: read.entry, image: await readImage(read.entry) }
      })
    },

    delete(id) {
      return enqueue(async () => {
        if (!isHistoryId(id)) return
        const current = await ensureLoaded()
        if (!current.some((summary) => summary.id === id)) return

        const next = current.filter((summary) => summary.id !== id)
        await writeIndex(next)
        summaries = next
        await removeFile(entryPath(id))
        await removeFile(imagePath(id))
        notify({ kind: 'deleted' })
      })
    },

    clear() {
      return enqueue(async () => {
        await fs.mkdir(dir, { recursive: true })
        // The empty index names nothing, so held files are not kept: a failed write puts them back.
        const heldBefore = [...held]
        held.clear()
        try {
          await writeIndex([])
        } catch (error) {
          for (const id of heldBefore) held.add(id)
          throw error
        }
        summaries = []
        for (const folder of [entriesDir, imagesDir, damagedDir]) {
          try {
            await fs.rm(folder, { recursive: true, force: true })
          } catch (error) {
            logFailure('CHECKFY: History could not remove a file', error)
          }
        }
        recovered = false
        lastSaveFailed = false
        notify({ kind: 'cleared' })
      })
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
