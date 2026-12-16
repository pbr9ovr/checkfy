import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLAIM_MAX_LENGTH } from '../../../shared/claim'
import { COPY, fillCopy } from '../../../shared/copy'
import {
  HISTORY_PAGE_SIZE,
  summarizeHistoryEntry,
  type HistoryActionResult,
  type HistoryChanged,
  type HistoryEntry,
  type HistoryGetResult,
  type HistoryListResult,
  type HistoryPage as HistoryPageData,
  type HistoryRecheckResult
} from '../../../shared/history'
import type { CheckfyBridge } from '../../../shared/ipc'
import { expectNoBannedWording } from '../../test/assertions'
import {
  FAKE_EDITABLE_SETTINGS,
  FAKE_EMPTY_HISTORY_PAGE,
  FAKE_HISTORY_ENTRY,
  FAKE_HISTORY_IMAGE,
  FAKE_HISTORY_SCREENSHOT_ENTRY,
  installFakeBridge
} from '../../test/fake-bridge'
import { formatSavedAt } from './history-format'
import { HistoryPage } from './HistoryPage'

// jsdom has no URL.createObjectURL / revokeObjectURL: put stubs on the URL class and restore it after.
type UrlStatics = { createObjectURL?: unknown; revokeObjectURL?: unknown }
const urlStatics = URL as unknown as UrlStatics
const originalCreate = urlStatics.createObjectURL
const originalRevoke = urlStatics.revokeObjectURL
let createObjectURL: ReturnType<typeof vi.fn>
let revokeObjectURL: ReturnType<typeof vi.fn>

beforeEach(() => {
  let count = 0
  createObjectURL = vi.fn(() => `blob:history-${++count}`)
  revokeObjectURL = vi.fn()
  urlStatics.createObjectURL = createObjectURL
  urlStatics.revokeObjectURL = revokeObjectURL
})

afterEach(() => {
  urlStatics.createObjectURL = originalCreate
  urlStatics.revokeObjectURL = originalRevoke
})

/** The text check, newest, and the screenshot check, one older. */
const A = FAKE_HISTORY_ENTRY
const B = FAKE_HISTORY_SCREENSHOT_ENTRY
/** The oldest check: a third row, for lists that "Show more" has grown. */
const C: HistoryEntry = { ...A, id: '1765886200000-2a3b4c5d' }

function pageOf(entries: readonly HistoryEntry[], extra: Partial<HistoryPageData> = {}): HistoryPageData {
  return {
    entries: entries.map(summarizeHistoryEntry),
    hasMore: false,
    recovered: false,
    lastSaveFailed: false,
    ...extra
  }
}

const listOf =
  (page: HistoryPageData) =>
  (): Promise<HistoryListResult> =>
    Promise.resolve({ ok: true, page })

function getEntryOf(id: string): Promise<HistoryGetResult> {
  return Promise.resolve(
    id === B.id
      ? { ok: true, entry: B, image: FAKE_HISTORY_IMAGE }
      : { ok: true, entry: A, image: null }
  )
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Lets the bridge calls the page makes answer, so it is in its settled state. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

async function renderPage(overrides: Partial<CheckfyBridge> = {}, navigate = vi.fn()) {
  const bridge = installFakeBridge({
    listHistory: listOf(pageOf([A, B])),
    getHistoryEntry: getEntryOf,
    ...overrides
  })
  const view = render(<HistoryPage navigate={navigate} />)
  await settle()
  return { bridge, navigate, ...view }
}

function row(id: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`li.history-item[data-history-id="${id}"]`)
  if (found === null) throw new Error(`no row for ${id}`)
  return found
}

function rows(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('li.history-item'), (li) => li.dataset.historyId ?? '')
}

function openButton(id: string): HTMLButtonElement {
  return row(id).querySelector('button.history-open') as HTMLButtonElement
}

async function openEntry(id: string): Promise<void> {
  fireEvent.click(openButton(id))
  await settle()
}

function entryHeading(): HTMLElement {
  return screen.getByRole('heading', { level: 2, name: COPY.history.entryTitle })
}

function backButton(): HTMLElement {
  return screen.getByRole('button', { name: COPY.history.back })
}

function pageHeading(): HTMLElement {
  return screen.getByRole('heading', { level: 1, name: COPY.nav.labels.history })
}

describe('HistoryPage list', () => {
  it('loads the first page with before null and the page size, and lists each check with its claim, label, source, counts and date', async () => {
    const listHistory = vi.fn(listOf(pageOf([A, B])))
    const getSettings = vi.fn(() => Promise.resolve(FAKE_EDITABLE_SETTINGS))
    const { container } = await renderPage({ listHistory, getSettings })

    expect(listHistory).toHaveBeenCalledTimes(1)
    expect(listHistory).toHaveBeenCalledWith({ before: null, limit: HISTORY_PAGE_SIZE })
    expect(getSettings).toHaveBeenCalledTimes(1)

    expect(container.querySelectorAll('section.shell-page.shell-page-history')).toHaveLength(1)
    expect(pageHeading()).toBeInTheDocument()
    expect(screen.getByText(COPY.history.intro)).toHaveClass('history-intro')

    const list = screen.getByRole('list', { name: COPY.history.listLabel })
    expect(list).toHaveClass('history-list')
    expect(list.tagName).toBe('OL')
    expect(rows()).toEqual([A.id, B.id])

    const first = row(A.id)
    const open = openButton(A.id)
    const summary = summarizeHistoryEntry(A)
    expect(open.querySelector('.history-claim')).toHaveTextContent(summary.claim)
    expect(open.querySelector('.history-claim')).toHaveAttribute('id', `history-claim-${A.id}`)
    expect(open.querySelector('.category-label')).toHaveAttribute('data-category', 'leans-toward')
    expect(open.querySelector('.category-label')).toHaveClass('category-size-small')
    expect(open.querySelector('.history-source')).toHaveTextContent(COPY.history.sources.text)
    expect(open.querySelector('.history-counts')).toHaveTextContent('++2 supporting · --1 contradicting')
    const date = open.querySelector('time.history-date') as HTMLTimeElement
    expect(date).toHaveAttribute('datetime', A.savedAt)
    expect(date.textContent).toBe(formatSavedAt(A.savedAt))
    expect(date.textContent).not.toBe('')
    expect(row(B.id).querySelector('.history-source')).toHaveTextContent(COPY.history.sources.screenshot)

    for (const [name, className] of [
      [COPY.history.recheck, 'history-recheck'],
      [COPY.history.delete, 'history-delete']
    ] as const) {
      const button = within(first).getByRole('button', { name })
      expect(button).toHaveClass('page-secondary', className)
      expect(button).toHaveAttribute('aria-describedby', `history-claim-${A.id}`)
    }
    expect(screen.queryByRole('button', { name: COPY.history.more })).not.toBeInTheDocument()
    expect(screen.queryByText(COPY.history.loading)).not.toBeInTheDocument()
  })

  it('says the caption once above the list', async () => {
    await renderPage()
    const captions = screen.getAllByText(COPY.category.caption)
    expect(captions).toHaveLength(1)
    expect(captions[0]).toHaveClass('category-caption')
    const list = screen.getByRole('list', { name: COPY.history.listLabel })
    expect(captions[0]!.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows the loading message until the first page answers', async () => {
    const answer = deferred<HistoryListResult>()
    installFakeBridge({ listHistory: () => answer.promise })
    render(<HistoryPage navigate={vi.fn()} />)
    expect(screen.getByText(COPY.history.loading)).toBeInTheDocument()
    await act(async () => answer.resolve({ ok: true, page: pageOf([A]) }))
    expect(screen.queryByText(COPY.history.loading)).not.toBeInTheDocument()
    expect(rows()).toEqual([A.id])
  })

  it('an empty History says there are no saved checks', async () => {
    const { container } = await renderPage({ listHistory: listOf(FAKE_EMPTY_HISTORY_PAGE) })
    expect(screen.getByText(COPY.history.empty)).toHaveClass('history-empty')
    expect(container.querySelector('ol.history-list')).toBeNull()
    expect(container.querySelector('.category-label')).toBeNull()
  })

  it('History off shows the off note and Open Settings, which navigates to settings', async () => {
    const { navigate } = await renderPage({
      getSettings: () => Promise.resolve({ ...FAKE_EDITABLE_SETTINGS, historyEnabled: false })
    })
    const note = screen.getByText(COPY.history.offNote)
    expect(note).toHaveClass('history-off')
    expect(note).toHaveAttribute('role', 'status')
    const open = screen.getByRole('button', { name: COPY.home.openSettings })
    expect(open).toHaveClass('page-secondary', 'history-open-settings')
    expect(navigate).not.toHaveBeenCalled()
    fireEvent.click(open)
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('settings')
  })

  it('History on, or settings that could not be read, show no off note', async () => {
    const on = await renderPage()
    expect(screen.queryByText(COPY.history.offNote)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: COPY.home.openSettings })).not.toBeInTheDocument()
    on.unmount()

    await renderPage({ getSettings: () => Promise.reject(new Error('no settings')) })
    expect(screen.queryByText(COPY.history.offNote)).not.toBeInTheDocument()
    expect(rows()).toEqual([A.id, B.id])
  })

  it('the recovered and save-failed notices show when the page says so', async () => {
    const quiet = await renderPage()
    expect(screen.queryByText(COPY.history.recovered)).not.toBeInTheDocument()
    expect(screen.queryByText(COPY.history.saveFailed)).not.toBeInTheDocument()
    quiet.unmount()

    await renderPage({ listHistory: listOf(pageOf([A], { recovered: true, lastSaveFailed: true })) })
    for (const text of [COPY.history.recovered, COPY.history.saveFailed]) {
      const notice = screen.getByText(text)
      expect(notice).toHaveClass('history-notice')
      expect(notice).toHaveAttribute('role', 'status')
    }
  })

  describe.each<[string, () => Partial<CheckfyBridge>]>([
    ['an unreadable answer', () => ({ listHistory: () => Promise.resolve({ ok: false, reason: 'unreadable' }) })],
    ['a rejection', () => ({ listHistory: () => Promise.reject(new Error('gone')) })]
  ])('%s', (_name, failing) => {
    it('shows the plain message and Try again, which loads again', async () => {
      const listHistory = vi
        .fn<CheckfyBridge['listHistory']>()
        .mockImplementationOnce(failing().listHistory as CheckfyBridge['listHistory'])
        .mockImplementation(listOf(pageOf([A])))
      const { container } = await renderPage({ listHistory })

      const message = screen.getByText(COPY.history.unreadable)
      expect(message).toHaveClass('history-error')
      expect(message).toHaveAttribute('role', 'alert')
      expect(container.querySelector('ol.history-list')).toBeNull()
      expect(container.querySelector('.category-label')).toBeNull()
      expect(screen.queryByText(COPY.history.empty)).not.toBeInTheDocument()
      const retry = screen.getByRole('button', { name: COPY.history.retry })
      expect(retry).toHaveClass('page-secondary', 'history-retry')

      fireEvent.click(retry)
      expect(listHistory).toHaveBeenCalledTimes(2)
      await settle()
      expect(screen.queryByText(COPY.history.unreadable)).not.toBeInTheDocument()
      expect(rows()).toEqual([A.id])
    })
  })

  it('a missing bridge shows the plain message and Try again, and it keeps asking for it', async () => {
    const { container } = render(<HistoryPage navigate={vi.fn()} />)
    await settle()
    expect(screen.getByText(COPY.history.unreadable)).toHaveAttribute('role', 'alert')
    expect(container.querySelector('.category-label')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: COPY.history.retry }))
    await settle()
    expect(screen.getByText(COPY.history.unreadable)).toBeInTheDocument()

    installFakeBridge({ listHistory: listOf(pageOf([B])) })
    fireEvent.click(screen.getByRole('button', { name: COPY.history.retry }))
    await settle()
    expect(rows()).toEqual([B.id])
  })

  it('Show more asks for the page before the last id and appends without duplicates', async () => {
    const listHistory = vi
      .fn<CheckfyBridge['listHistory']>()
      .mockImplementationOnce(listOf(pageOf([A], { hasMore: true })))
      .mockImplementationOnce(listOf(pageOf([A, B], { hasMore: false })))
    await renderPage({ listHistory })
    expect(rows()).toEqual([A.id])

    const more = screen.getByRole('button', { name: COPY.history.more })
    expect(more).toHaveClass('page-secondary', 'history-more')
    fireEvent.click(more)
    expect(listHistory).toHaveBeenCalledTimes(2)
    expect(listHistory).toHaveBeenLastCalledWith({ before: A.id, limit: HISTORY_PAGE_SIZE })
    await settle()

    expect(rows()).toEqual([A.id, B.id])
    expect(screen.queryByRole('button', { name: COPY.history.more })).not.toBeInTheDocument()
  })

  it('Show more is disabled while it runs, and a failure keeps the list and says so', async () => {
    const answer = deferred<HistoryListResult>()
    const listHistory = vi
      .fn<CheckfyBridge['listHistory']>()
      .mockImplementationOnce(listOf(pageOf([A], { hasMore: true })))
      .mockImplementationOnce(() => answer.promise)
    await renderPage({ listHistory })

    fireEvent.click(screen.getByRole('button', { name: COPY.history.more }))
    expect(screen.getByRole('button', { name: COPY.history.more })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: COPY.history.more }))
    expect(listHistory).toHaveBeenCalledTimes(2)

    await act(async () => answer.reject(new Error('gone')))
    expect(screen.getByText(COPY.history.unreadable)).toHaveAttribute('role', 'alert')
    expect(rows()).toEqual([A.id])
    expect(screen.getByRole('button', { name: COPY.history.more })).toBeEnabled()
  })

  it('an older list answer is ignored', async () => {
    const first = deferred<HistoryListResult>()
    const second = deferred<HistoryListResult>()
    let change: (event: HistoryChanged) => void = () => undefined
    const listHistory = vi
      .fn<CheckfyBridge['listHistory']>()
      .mockImplementationOnce(listOf(pageOf([A])))
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
    await renderPage({
      listHistory,
      onHistoryChanged: (listener) => {
        change = listener
        return () => undefined
      }
    })

    act(() => change({ kind: 'added' }))
    act(() => change({ kind: 'added' }))
    expect(listHistory).toHaveBeenCalledTimes(3)
    await act(async () => second.resolve({ ok: true, page: pageOf([B, A]) }))
    await act(async () => first.resolve({ ok: true, page: pageOf([A]) }))
    expect(rows()).toEqual([B.id, A.id])
  })
})

describe('HistoryPage entry', () => {
  it('opening an entry shows Saved check with the meta line, the saved analysis and its category headline, and moves focus to the heading', async () => {
    const getHistoryEntry = vi.fn(getEntryOf)
    const { container } = await renderPage({ getHistoryEntry })

    const answer = deferred<HistoryGetResult>()
    getHistoryEntry.mockImplementationOnce(() => answer.promise)
    fireEvent.click(openButton(A.id))
    expect(getHistoryEntry).toHaveBeenCalledTimes(1)
    expect(getHistoryEntry).toHaveBeenCalledWith(A.id)
    expect(openButton(A.id)).toBeDisabled()
    expect(screen.getByText(COPY.history.opening)).toHaveAttribute('role', 'status')
    fireEvent.click(openButton(A.id))
    expect(getHistoryEntry).toHaveBeenCalledTimes(1)

    await act(async () => answer.resolve({ ok: true, entry: A, image: null }))

    const section = container.querySelector('section.history-entry') as HTMLElement
    expect(section).toHaveAttribute('aria-labelledby', 'history-entry-title')
    expect(screen.getByRole('region', { name: COPY.history.entryTitle })).toBe(section)
    const heading = entryHeading()
    expect(heading).toHaveAttribute('id', 'history-entry-title')
    expect(heading).toHaveAttribute('tabindex', '-1')
    expect(heading).toHaveFocus()
    expect(within(section).getByText(fillCopy(COPY.history.entryMeta, {
      date: formatSavedAt(A.savedAt),
      source: COPY.history.sources.text
    }))).toHaveClass('history-entry-meta')

    // The same body the Full analysis window shows, one heading level down.
    expect(within(section).getByRole('heading', { level: 3, name: COPY.result.claimHeading })).toBeInTheDocument()
    expect(within(section).getByText(A.result.claim).tagName).toBe('BLOCKQUOTE')
    expect(within(section).getByRole('heading', { level: 3, name: COPY.category.label['leans-toward'] })).toBeInTheDocument()
    expect(within(section).getByText(COPY.category.caption)).toBeInTheDocument()
    expect(within(section).getByText('++2 supporting · --1 contradicting')).toBeInTheDocument()
    expect(within(section).getByText(COPY.result.legend)).toBeInTheDocument()
    expect(within(section).getByText(A.result.explanation)).toBeInTheDocument()
    expect(section.querySelectorAll('.analysis-side')).toHaveLength(2)
    expect(section.querySelector('.analysis-supporting')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)

    // The list is replaced; the entry carries Re-check and Delete.
    expect(container.querySelector('ol.history-list')).toBeNull()
    expect(screen.queryByText(COPY.history.intro)).not.toBeInTheDocument()
    const actions = container.querySelector('div.history-entry-actions') as HTMLElement
    expect(within(actions).getByRole('button', { name: COPY.history.recheck })).toBeInTheDocument()
    expect(within(actions).getByRole('button', { name: COPY.history.delete })).toBeInTheDocument()
    expect(backButton()).toHaveClass('page-secondary', 'history-back')
    expect(screen.queryByText(COPY.history.opening)).not.toBeInTheDocument()
  })

  it('a screenshot entry shows one image from a blob URL; a missing image shows the not-available line', async () => {
    const { container, unmount } = await renderPage()

    await openEntry(B.id)
    const image = container.querySelector('img.history-image') as HTMLImageElement
    expect(image).toHaveAttribute('src', 'blob:history-1')
    expect(image).toHaveAttribute('alt', COPY.history.imageAlt)
    expect(container.querySelectorAll('img')).toHaveLength(1)
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob
    expect(blob).toBeInstanceOf(Blob)
    expect(blob.type).toBe('image/png')
    expect(blob.size).toBe(FAKE_HISTORY_IMAGE.png.byteLength)
    expect(container.querySelector('.history-image-missing')).toBeNull()
    unmount()

    const missing = await renderPage({
      getHistoryEntry: () => Promise.resolve({ ok: true, entry: B, image: null })
    })
    await openEntry(B.id)
    expect(screen.getByText(COPY.history.imageMissing)).toHaveClass('history-image-missing')
    expect(missing.container.querySelector('img')).toBeNull()
    expect(createObjectURL).toHaveBeenCalledTimes(1)
  })

  it('a text entry shows no image area', async () => {
    const { container } = await renderPage()
    await openEntry(A.id)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('.history-image-missing')).toBeNull()
    expect(createObjectURL).not.toHaveBeenCalled()
  })

  it('only one image is held: opening another entry, going back, and unmounting each revoke the previous URL, and there is never more than one img', async () => {
    const { container, unmount } = await renderPage()

    await openEntry(B.id)
    expect(container.querySelectorAll('img')).toHaveLength(1)
    expect(revokeObjectURL).not.toHaveBeenCalled()

    fireEvent.click(backButton())
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenLastCalledWith('blob:history-1')
    expect(container.querySelectorAll('img')).toHaveLength(0)

    await openEntry(B.id)
    expect(createObjectURL).toHaveBeenCalledTimes(2)
    expect(container.querySelectorAll('img')).toHaveLength(1)
    expect(container.querySelector('img')).toHaveAttribute('src', 'blob:history-2')

    unmount()
    expect(revokeObjectURL).toHaveBeenCalledTimes(2)
    expect(revokeObjectURL).toHaveBeenLastCalledWith('blob:history-2')
  })

  it('Back and Escape return to the list with focus on that entry', async () => {
    const { container } = await renderPage()

    await openEntry(B.id)
    fireEvent.click(backButton())
    expect(container.querySelector('section.history-entry')).toBeNull()
    expect(rows()).toEqual([A.id, B.id])
    expect(openButton(B.id)).toHaveFocus()

    await openEntry(A.id)
    fireEvent.keyDown(entryHeading(), { key: 'Escape' })
    expect(container.querySelector('section.history-entry')).toBeNull()
    expect(openButton(A.id)).toHaveFocus()
  })

  it('Escape returns to the list when the focus is on the page body, and stops listening once the list is back', async () => {
    const { container } = await renderPage()
    await openEntry(B.id)
    ;(document.activeElement as HTMLElement).blur()
    expect(document.body).toHaveFocus()

    fireEvent.keyDown(document.body, { key: 'Escape' })

    expect(container.querySelector('section.history-entry')).toBeNull()
    expect(openButton(B.id)).toHaveFocus()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(rows()).toEqual([A.id, B.id])
    expect(openButton(B.id)).toHaveFocus()
  })

  it('a key other than Escape stays in the entry', async () => {
    const { container } = await renderPage()
    await openEntry(A.id)
    fireEvent.keyDown(entryHeading(), { key: 'Enter' })
    expect(container.querySelector('section.history-entry')).not.toBeNull()
  })

  it.each<[string, HistoryGetResult, string]>([
    ['not-found', { ok: false, reason: 'not-found' }, COPY.history.notFound],
    ['damaged', { ok: false, reason: 'damaged' }, COPY.history.damaged]
  ])('a %s answer shows its message and reloads the list', async (_name, answer, message) => {
    const listHistory = vi.fn(listOf(pageOf([A, B])))
    const { container } = await renderPage({ listHistory, getHistoryEntry: () => Promise.resolve(answer) })

    await openEntry(A.id)
    const alert = screen.getByText(message)
    expect(alert).toHaveClass('history-alert')
    expect(alert).toHaveAttribute('role', 'alert')
    expect(listHistory).toHaveBeenCalledTimes(2)
    expect(listHistory).toHaveBeenLastCalledWith({ before: null, limit: HISTORY_PAGE_SIZE })
    expect(container.querySelector('section.history-entry')).toBeNull()
    expect(rows()).toEqual([A.id, B.id])
    expect(openButton(A.id)).toBeEnabled()
  })

  it.each<[string, () => Promise<HistoryGetResult>]>([
    ['an unreadable answer', () => Promise.resolve({ ok: false, reason: 'unreadable' })],
    ['a rejection', () => Promise.reject(new Error('gone'))]
  ])('%s shows the unreadable message and keeps the list', async (_name, getHistoryEntry) => {
    const listHistory = vi.fn(listOf(pageOf([A, B])))
    await renderPage({ listHistory, getHistoryEntry })
    await openEntry(A.id)
    expect(screen.getByText(COPY.history.unreadable)).toHaveAttribute('role', 'alert')
    expect(listHistory).toHaveBeenCalledTimes(1)
    expect(rows()).toEqual([A.id, B.id])
  })

  it('a missing bridge when opening shows the unreadable message', async () => {
    await renderPage()
    delete (window as unknown as { checkfy?: unknown }).checkfy
    await openEntry(A.id)
    expect(screen.getByText(COPY.history.unreadable)).toHaveAttribute('role', 'alert')
    expect(rows()).toEqual([A.id, B.id])
  })

  it('a citation in the saved analysis opens through openLink', async () => {
    const openLink = vi.fn((_url: string) => Promise.resolve({ ok: true } as const))
    await renderPage({ openLink })
    await openEntry(A.id)

    expect(fireEvent.click(screen.getByRole('link', { name: 'Boiling point of water' }))).toBe(false)
    await waitFor(() => expect(openLink).toHaveBeenCalledTimes(1))
    expect(openLink).toHaveBeenCalledWith('https://example.org/boiling')
  })

  it('a link that could not be opened shows the link message, and a new entry starts without it', async () => {
    await renderPage({ openLink: () => Promise.resolve({ ok: false, reason: 'failed' }) })
    await openEntry(A.id)
    fireEvent.click(screen.getByRole('link', { name: 'Boiling point of water' }))
    expect(await screen.findByText(COPY.result.linkFailed)).toHaveClass('analysis-link-error')

    fireEvent.click(backButton())
    await openEntry(A.id)
    expect(screen.queryByText(COPY.result.linkFailed)).not.toBeInTheDocument()
  })
})

describe('HistoryPage actions', () => {
  it('Re-check calls recheckHistoryEntry once and shows the review message; it never calls confirmClaim', async () => {
    const answer = deferred<HistoryRecheckResult>()
    const recheckHistoryEntry = vi.fn((_id: string) => answer.promise)
    const confirmClaim = vi.fn(() => Promise.resolve({ ok: true } as const))
    await renderPage({ recheckHistoryEntry, confirmClaim })

    const recheck = within(row(B.id)).getByRole('button', { name: COPY.history.recheck })
    fireEvent.click(recheck)
    expect(recheckHistoryEntry).toHaveBeenCalledTimes(1)
    expect(recheckHistoryEntry).toHaveBeenCalledWith(B.id)
    expect(recheck).toBeDisabled()
    fireEvent.click(recheck)
    expect(recheckHistoryEntry).toHaveBeenCalledTimes(1)

    await act(async () => answer.resolve({ ok: true }))
    const status = screen.getByText(COPY.history.recheckOpened)
    expect(status).toHaveClass('history-status')
    expect(status).toHaveAttribute('role', 'status')
    expect(recheck).toBeEnabled()
    expect(confirmClaim).not.toHaveBeenCalled()
    expect(screen.queryByText(COPY.history.recheckFailed)).not.toBeInTheDocument()
  })

  it.each<[string, HistoryRecheckResult, string]>([
    ['empty', { ok: false, reason: 'empty' }, COPY.claim.emptyError],
    ['too-long', { ok: false, reason: 'too-long' }, fillCopy(COPY.claim.tooLongError, { max: CLAIM_MAX_LENGTH })],
    ['not-found', { ok: false, reason: 'not-found' }, COPY.history.notFound],
    ['damaged', { ok: false, reason: 'damaged' }, COPY.history.damaged],
    ['unreadable', { ok: false, reason: 'unreadable' }, COPY.history.unreadable],
    ['superseded', { ok: false, reason: 'superseded' }, COPY.history.recheckFailed]
  ])('a %s refusal of Re-check shows its own message', async (_name, result, message) => {
    const confirmClaim = vi.fn(() => Promise.resolve({ ok: true } as const))
    await renderPage({ recheckHistoryEntry: () => Promise.resolve(result), confirmClaim })
    fireEvent.click(within(row(A.id)).getByRole('button', { name: COPY.history.recheck }))
    await settle()
    const alert = screen.getByText(message)
    expect(alert).toHaveClass('history-alert')
    expect(alert).toHaveAttribute('role', 'alert')
    expect(screen.queryByText(COPY.history.recheckOpened)).not.toBeInTheDocument()
    expect(confirmClaim).not.toHaveBeenCalled()
  })

  it('a rejected or missing-bridge Re-check says the review could not be opened', async () => {
    await renderPage({ recheckHistoryEntry: () => Promise.reject(new Error('gone')) })
    fireEvent.click(within(row(A.id)).getByRole('button', { name: COPY.history.recheck }))
    await settle()
    expect(screen.getByText(COPY.history.recheckFailed)).toHaveAttribute('role', 'alert')

    delete (window as unknown as { checkfy?: unknown }).checkfy
    fireEvent.click(within(row(B.id)).getByRole('button', { name: COPY.history.recheck }))
    await settle()
    expect(screen.getByText(COPY.history.recheckFailed)).toBeInTheDocument()
  })

  it('Re-check in the entry view asks for that entry and stays in it', async () => {
    const recheckHistoryEntry = vi.fn((_id: string) => Promise.resolve<HistoryRecheckResult>({ ok: true }))
    await renderPage({ recheckHistoryEntry })
    await openEntry(B.id)
    fireEvent.click(screen.getByRole('button', { name: COPY.history.recheck }))
    await settle()
    expect(recheckHistoryEntry).toHaveBeenCalledTimes(1)
    expect(recheckHistoryEntry).toHaveBeenCalledWith(B.id)
    expect(screen.getByText(COPY.history.recheckOpened)).toBeInTheDocument()
    expect(entryHeading()).toBeInTheDocument()
  })

  it('Delete removes the row, shows the deleted message and moves focus to the next row', async () => {
    const answer = deferred<HistoryActionResult>()
    const deleteHistoryEntry = vi.fn((_id: string) => answer.promise)
    await renderPage({ deleteHistoryEntry })

    const button = within(row(A.id)).getByRole('button', { name: COPY.history.delete })
    fireEvent.click(button)
    expect(deleteHistoryEntry).toHaveBeenCalledTimes(1)
    expect(deleteHistoryEntry).toHaveBeenCalledWith(A.id)
    expect(button).toBeDisabled()
    expect(rows()).toEqual([A.id, B.id])

    await act(async () => answer.resolve({ ok: true }))
    expect(rows()).toEqual([B.id])
    expect(screen.getByText(COPY.history.deleted)).toHaveAttribute('role', 'status')
    expect(openButton(B.id)).toHaveFocus()
  })

  it('no row can be opened while a Delete or a Re-check runs', async () => {
    const answer = deferred<HistoryActionResult>()
    await renderPage({ deleteHistoryEntry: () => answer.promise })

    fireEvent.click(within(row(A.id)).getByRole('button', { name: COPY.history.delete }))
    expect(openButton(A.id)).toBeDisabled()
    expect(openButton(B.id)).toBeDisabled()

    await act(async () => answer.resolve({ ok: false, reason: 'failed' }))
    expect(openButton(A.id)).toBeEnabled()
    expect(openButton(B.id)).toBeEnabled()
  })

  it('deleting the last row moves focus to the page heading and shows the empty message', async () => {
    await renderPage({ listHistory: listOf(pageOf([A])) })
    fireEvent.click(within(row(A.id)).getByRole('button', { name: COPY.history.delete }))
    await settle()
    expect(rows()).toEqual([])
    expect(screen.getByText(COPY.history.empty)).toBeInTheDocument()
    expect(screen.getByText(COPY.history.deleted)).toBeInTheDocument()
    expect(pageHeading()).toHaveFocus()
  })

  it.each<[string, () => Promise<HistoryActionResult>]>([
    ['a refusal', () => Promise.resolve({ ok: false, reason: 'failed' })],
    ['a rejection', () => Promise.reject(new Error('gone'))]
  ])('Delete: %s keeps the row and shows the failure', async (_name, deleteHistoryEntry) => {
    await renderPage({ deleteHistoryEntry })
    fireEvent.click(within(row(A.id)).getByRole('button', { name: COPY.history.delete }))
    await settle()
    expect(rows()).toEqual([A.id, B.id])
    expect(screen.getByText(COPY.history.deleteFailed)).toHaveAttribute('role', 'alert')
    expect(screen.queryByText(COPY.history.deleted)).not.toBeInTheDocument()
    expect(within(row(A.id)).getByRole('button', { name: COPY.history.delete })).toBeEnabled()
  })

  it('Delete with a missing bridge keeps the row and shows the failure', async () => {
    await renderPage()
    delete (window as unknown as { checkfy?: unknown }).checkfy
    fireEvent.click(within(row(A.id)).getByRole('button', { name: COPY.history.delete }))
    await settle()
    expect(rows()).toEqual([A.id, B.id])
    expect(screen.getByText(COPY.history.deleteFailed)).toBeInTheDocument()
  })

  it('Delete in the entry view returns to the list', async () => {
    const deleteHistoryEntry = vi.fn((_id: string) => Promise.resolve<HistoryActionResult>({ ok: true }))
    const { container } = await renderPage({ deleteHistoryEntry })
    await openEntry(B.id)

    fireEvent.click(screen.getByRole('button', { name: COPY.history.delete }))
    await settle()
    expect(deleteHistoryEntry).toHaveBeenCalledWith(B.id)
    expect(container.querySelector('section.history-entry')).toBeNull()
    expect(rows()).toEqual([A.id])
    expect(screen.getByText(COPY.history.deleted)).toBeInTheDocument()
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(pageHeading()).toHaveFocus()
  })

  it('a failed Delete in the entry view stays in the entry', async () => {
    const { container } = await renderPage({
      deleteHistoryEntry: () => Promise.resolve({ ok: false, reason: 'failed' })
    })
    await openEntry(A.id)
    fireEvent.click(screen.getByRole('button', { name: COPY.history.delete }))
    await settle()
    expect(container.querySelector('section.history-entry')).not.toBeNull()
    expect(screen.getByText(COPY.history.deleteFailed)).toBeInTheDocument()
  })
})

describe('HistoryPage changes', () => {
  function captureChanges(): {
    onHistoryChanged: CheckfyBridge['onHistoryChanged']
    unsubscribe: ReturnType<typeof vi.fn>
    emit: (change: HistoryChanged) => void
  } {
    let listener: (change: HistoryChanged) => void = () => undefined
    const unsubscribe = vi.fn()
    const onHistoryChanged = vi.fn((next: (change: HistoryChanged) => void) => {
      listener = next
      return unsubscribe
    })
    return { onHistoryChanged, unsubscribe, emit: (change) => act(() => listener(change)) }
  }

  it('a history change reloads the list and keeps an open entry', async () => {
    const changes = captureChanges()
    const listHistory = vi
      .fn<CheckfyBridge['listHistory']>()
      .mockImplementationOnce(listOf(pageOf([A])))
      .mockImplementation(listOf(pageOf([B, A])))
    const { container } = await renderPage({ listHistory, onHistoryChanged: changes.onHistoryChanged })
    expect(rows()).toEqual([A.id])

    changes.emit({ kind: 'added' })
    await settle()
    expect(listHistory).toHaveBeenCalledTimes(2)
    expect(listHistory).toHaveBeenLastCalledWith({ before: null, limit: HISTORY_PAGE_SIZE })
    expect(rows()).toEqual([B.id, A.id])

    await openEntry(A.id)
    changes.emit({ kind: 'deleted' })
    await settle()
    expect(listHistory).toHaveBeenCalledTimes(3)
    expect(container.querySelector('section.history-entry')).not.toBeNull()
    expect(entryHeading()).toBeInTheDocument()
  })

  it.each([
    ['from the list', false],
    ['in the entry view', true]
  ])(
    'Delete %s after Show more keeps the focus on the page when the reload answers after the delete: the list that replaces the rows has no next row',
    async (_name, inEntryView) => {
      const changes = captureChanges()
      const reload = deferred<HistoryListResult>()
      const answer = deferred<HistoryActionResult>()
      const listHistory = vi
        .fn<CheckfyBridge['listHistory']>()
        .mockImplementationOnce(listOf(pageOf([A], { hasMore: true })))
        .mockImplementationOnce(listOf(pageOf([B, C])))
        .mockImplementationOnce(() => reload.promise)
      await renderPage({
        listHistory,
        onHistoryChanged: changes.onHistoryChanged,
        deleteHistoryEntry: () => answer.promise
      })
      fireEvent.click(screen.getByRole('button', { name: COPY.history.more }))
      await settle()
      expect(rows()).toEqual([A.id, B.id, C.id])

      if (inEntryView) {
        await openEntry(B.id)
        fireEvent.click(screen.getByRole('button', { name: COPY.history.delete }))
      } else {
        fireEvent.click(within(row(B.id)).getByRole('button', { name: COPY.history.delete }))
      }
      // The store notifies inside the delete, so main sends the event before the invoke answer.
      changes.emit({ kind: 'deleted' })
      await act(async () => answer.resolve({ ok: true }))
      expect(openButton(C.id)).toHaveFocus()

      await act(async () => reload.resolve({ ok: true, page: pageOf([A], { hasMore: true }) }))
      expect(rows()).toEqual([A.id])
      expect(pageHeading()).toHaveFocus()
      expect(document.body).not.toHaveFocus()
    }
  )

  it('Show more asked while a reload runs is dropped when the reload replaced its last row, so no check is hidden', async () => {
    const changes = captureChanges()
    const reload = deferred<HistoryListResult>()
    const more = deferred<HistoryListResult>()
    const listHistory = vi
      .fn<CheckfyBridge['listHistory']>()
      .mockImplementationOnce(listOf(pageOf([A], { hasMore: true })))
      .mockImplementationOnce(() => reload.promise)
      .mockImplementationOnce(() => more.promise)
    await renderPage({ listHistory, onHistoryChanged: changes.onHistoryChanged })

    changes.emit({ kind: 'added' })
    fireEvent.click(screen.getByRole('button', { name: COPY.history.more }))
    expect(listHistory).toHaveBeenLastCalledWith({ before: A.id, limit: HISTORY_PAGE_SIZE })
    await act(async () => reload.resolve({ ok: true, page: pageOf([B], { hasMore: true }) }))
    await act(async () => more.resolve({ ok: true, page: pageOf([C]) }))

    expect(rows()).toEqual([B.id])
    expect(screen.getByRole('button', { name: COPY.history.more })).toBeEnabled()
  })

  it('Delete in the entry view of a check that is no longer in the list puts the focus on the page heading, not the first row', async () => {
    const changes = captureChanges()
    const listHistory = vi
      .fn<CheckfyBridge['listHistory']>()
      .mockImplementationOnce(listOf(pageOf([A, B])))
      .mockImplementationOnce(listOf(pageOf([A], { hasMore: true })))
    await renderPage({
      listHistory,
      onHistoryChanged: changes.onHistoryChanged,
      deleteHistoryEntry: () => Promise.resolve({ ok: true })
    })
    await openEntry(B.id)
    changes.emit({ kind: 'added' })
    await settle()

    fireEvent.click(screen.getByRole('button', { name: COPY.history.delete }))
    await settle()

    expect(rows()).toEqual([A.id])
    expect(pageHeading()).toHaveFocus()
    expect(openButton(A.id)).not.toHaveFocus()
  })

  it('a cleared change closes the open entry and reloads', async () => {
    const changes = captureChanges()
    const listHistory = vi
      .fn<CheckfyBridge['listHistory']>()
      .mockImplementationOnce(listOf(pageOf([B])))
      .mockImplementation(listOf(FAKE_EMPTY_HISTORY_PAGE))
    const { container } = await renderPage({ listHistory, onHistoryChanged: changes.onHistoryChanged })
    await openEntry(B.id)
    expect(container.querySelectorAll('img')).toHaveLength(1)

    changes.emit({ kind: 'cleared' })
    await settle()
    expect(container.querySelector('section.history-entry')).toBeNull()
    expect(container.querySelectorAll('img')).toHaveLength(0)
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(listHistory).toHaveBeenCalledTimes(2)
    expect(screen.getByText(COPY.history.empty)).toBeInTheDocument()
    expect(pageHeading()).toHaveFocus()
  })

  it('a cleared change while an entry is opening drops the answer', async () => {
    const changes = captureChanges()
    const answer = deferred<HistoryGetResult>()
    const { container } = await renderPage({
      getHistoryEntry: () => answer.promise,
      onHistoryChanged: changes.onHistoryChanged
    })
    fireEvent.click(openButton(A.id))
    changes.emit({ kind: 'cleared' })
    await act(async () => answer.resolve({ ok: true, entry: A, image: null }))
    expect(container.querySelector('section.history-entry')).toBeNull()
  })

  it('unmount unsubscribes once', async () => {
    const changes = captureChanges()
    const { unmount } = await renderPage({ onHistoryChanged: changes.onHistoryChanged })
    expect(changes.onHistoryChanged).toHaveBeenCalledTimes(1)
    expect(changes.unsubscribe).not.toHaveBeenCalled()
    unmount()
    expect(changes.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('answers that arrive after unmount do nothing', async () => {
    const list = deferred<HistoryListResult>()
    installFakeBridge({ listHistory: () => list.promise })
    const { unmount } = render(<HistoryPage navigate={vi.fn()} />)
    unmount()
    await act(async () => list.resolve({ ok: true, page: pageOf([A]) }))
    expect(rows()).toEqual([])
    expect(createObjectURL).not.toHaveBeenCalled()
  })

  it('a missing bridge does not stop the page from mounting or unmounting', async () => {
    const { unmount } = render(<HistoryPage navigate={vi.fn()} />)
    await settle()
    expect(() => unmount()).not.toThrow()
  })
})

describe('HistoryPage wording', () => {
  it('never shows a rating number', async () => {
    const { container } = await renderPage()
    expect(container.textContent).not.toMatch(/\d+\s*\/\s*10/)
    expect(container.textContent).not.toContain('N/A')

    await openEntry(B.id)
    expect(container.textContent).not.toMatch(/\d+\s*\/\s*10/)
    expect(container.textContent).not.toContain('N/A')
  })

  it('has no banned wording in every state', async () => {
    const states: Array<() => Promise<HTMLElement>> = [
      async () => (await renderPage()).container,
      async () => (await renderPage({ listHistory: listOf(FAKE_EMPTY_HISTORY_PAGE) })).container,
      async () =>
        (
          await renderPage({
            listHistory: listOf(pageOf([A], { recovered: true, lastSaveFailed: true })),
            getSettings: () => Promise.resolve({ ...FAKE_EDITABLE_SETTINGS, historyEnabled: false })
          })
        ).container,
      async () =>
        (await renderPage({ listHistory: () => Promise.resolve({ ok: false, reason: 'unreadable' }) })).container,
      async () => {
        const view = await renderPage()
        await openEntry(B.id)
        return view.container
      },
      async () => {
        const view = await renderPage({ recheckHistoryEntry: () => Promise.resolve({ ok: false, reason: 'too-long' }) })
        fireEvent.click(within(row(A.id)).getByRole('button', { name: COPY.history.recheck }))
        await settle()
        return view.container
      },
      async () => {
        const view = await renderPage({ deleteHistoryEntry: () => Promise.resolve({ ok: false, reason: 'failed' }) })
        fireEvent.click(within(row(A.id)).getByRole('button', { name: COPY.history.delete }))
        await settle()
        return view.container
      },
      async () => {
        const view = await renderPage({ getHistoryEntry: () => Promise.resolve({ ok: false, reason: 'damaged' }) })
        await openEntry(A.id)
        return view.container
      }
    ]
    for (const make of states) {
      const container = await make()
      expectNoBannedWording(container)
      cleanup()
    }
  })
})
