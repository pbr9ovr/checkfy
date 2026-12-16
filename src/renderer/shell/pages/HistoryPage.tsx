import { useCallback, useEffect, useRef, useState } from 'react'
import { CLAIM_MAX_LENGTH } from '../../../shared/claim'
import { COPY, fillCopy } from '../../../shared/copy'
import {
  HISTORY_PAGE_SIZE,
  type HistoryChanged,
  type HistoryEntry,
  type HistoryImage,
  type HistoryPage as HistoryPageData,
  type HistoryRecheckResult,
  type HistorySummary
} from '../../../shared/history'
import type { CheckfyBridge } from '../../../shared/ipc'
import { getBridge } from '../../bridge'
import { CategoryLabel } from '../../category/CategoryLabel'
import { AnalysisContent } from '../../result/AnalysisContent'
import type { ShellPageProps } from '../pages'
import { ShellPage } from '../ShellPage'
import { formatSavedAt } from './history-format'
import './history.css'

type ListState =
  | { readonly phase: 'loading' }
  | { readonly phase: 'error' }
  | ({ readonly phase: 'ready' } & Omit<HistoryPageData, 'entries'> & {
        readonly entries: readonly HistorySummary[]
      })

type ViewState =
  | { readonly kind: 'list' }
  | { readonly kind: 'entry'; readonly entry: HistoryEntry; readonly imageUrl: string | null }

/** Where the focus goes once the next render has put the element on the page. */
type FocusTarget =
  | { readonly kind: 'open'; readonly id: string }
  | { readonly kind: 'entry-title' }
  | { readonly kind: 'page-title' }

const PAGE_TITLE_ID = 'shell-page-title'
const ENTRY_TITLE_ID = 'history-entry-title'

/** Runs a bridge call at once; a missing bridge, which throws, is a rejection like any other failure. */
function callBridge<T>(run: (bridge: CheckfyBridge) => Promise<T>): Promise<T> {
  try {
    return run(getBridge())
  } catch (error) {
    return Promise.reject(error)
  }
}

function recheckMessage(reason: Exclude<HistoryRecheckResult, { ok: true }>['reason']): string {
  switch (reason) {
    case 'empty':
      return COPY.claim.emptyError
    case 'too-long':
      return fillCopy(COPY.claim.tooLongError, { max: CLAIM_MAX_LENGTH })
    case 'not-found':
      return COPY.history.notFound
    case 'damaged':
      return COPY.history.damaged
    case 'unreadable':
      return COPY.history.unreadable
    case 'superseded':
      return COPY.history.recheckFailed
  }
}

/**
 * History: the saved checks, newest first. A row opens its saved Full analysis (and screenshot) in
 * place of the list; Re-check hands the saved claim back to the review step, and nothing is sent until
 * the person confirms it there. The list holds summaries only. A full check and its image are loaded
 * when one is opened, and the page keeps at most one image, as a blob URL it revokes when the entry
 * changes, closes or the page goes. The page shows labels, never a score.
 */
export function HistoryPage({ navigate }: ShellPageProps): React.JSX.Element {
  const [historyEnabled, setHistoryEnabled] = useState<boolean | null>(null)
  const [list, setList] = useState<ListState>({ phase: 'loading' })
  const [view, setView] = useState<ViewState>({ kind: 'list' })
  const [moreLoading, setMoreLoading] = useState(false)
  const [opening, setOpening] = useState(false)
  const [acting, setActing] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [alert, setAlert] = useState<string | null>(null)

  const mountedRef = useRef(true)
  // Each first-page load, "Show more" and open counts its requests: only the latest answer is used.
  const reloadRef = useRef(0)
  const moreRef = useRef(0)
  const openRef = useRef(0)
  const openingRef = useRef(false)
  const actingRef = useRef(false)
  const entryOpenRef = useRef(false)
  const imageUrlRef = useRef<string | null>(null)
  const focusRef = useRef<FocusTarget | null>(null)
  const openButtonsRef = useRef(new Map<string, HTMLButtonElement>())

  const holdImage = useCallback((next: string | null): void => {
    if (imageUrlRef.current !== null) URL.revokeObjectURL(imageUrlRef.current)
    imageUrlRef.current = next
  }, [])

  const closeEntry = useCallback(
    (focus: FocusTarget): void => {
      holdImage(null)
      entryOpenRef.current = false
      focusRef.current = focus
      setView({ kind: 'list' })
    },
    [holdImage]
  )

  /**
   * A reload that comes after the person moved on, for example after a Delete in a list that "Show more"
   * had grown, replaces rows the focus may be on. When the focused row is not in the rows that replace
   * it, the focus goes to the page heading once they are shown, never to the page body.
   */
  const keepFocusOnPage = useCallback((shown: readonly HistorySummary[]): void => {
    const focused = document.activeElement
    const id =
      focused instanceof Element ? focused.closest<HTMLElement>('li.history-item')?.dataset.historyId : undefined
    if (id !== undefined && !shown.some((summary) => summary.id === id)) {
      focusRef.current = { kind: 'page-title' }
    }
  }, [])

  const loadFirstPage = useCallback(
    (showLoading: boolean): void => {
      const request = ++reloadRef.current
      // A "Show more" that is still running would append to a list that is being replaced.
      ++moreRef.current
      setMoreLoading(false)
      if (showLoading) setList({ phase: 'loading' })
      callBridge((bridge) => bridge.listHistory({ before: null, limit: HISTORY_PAGE_SIZE })).then(
        (result) => {
          if (!mountedRef.current || reloadRef.current !== request) return
          keepFocusOnPage(result.ok ? result.page.entries : [])
          setList(result.ok ? { phase: 'ready', ...result.page } : { phase: 'error' })
        },
        () => {
          if (!mountedRef.current || reloadRef.current !== request) return
          keepFocusOnPage([])
          setList({ phase: 'error' })
        }
      )
    },
    [keepFocusOnPage]
  )

  const onChanged = useCallback(
    (change: HistoryChanged): void => {
      if (!mountedRef.current) return
      if (change.kind === 'cleared') {
        // Nothing is left to open: an answer for an entry that was being opened is dropped too.
        ++openRef.current
        openingRef.current = false
        setOpening(false)
        if (entryOpenRef.current) closeEntry({ kind: 'page-title' })
      }
      loadFirstPage(false)
    },
    [closeEntry, loadFirstPage]
  )

  useEffect(() => {
    mountedRef.current = true
    callBridge((bridge) => bridge.getSettings()).then(
      (settings) => {
        if (mountedRef.current) setHistoryEnabled(settings.historyEnabled)
      },
      () => undefined
    )
    loadFirstPage(false)
    let unsubscribe: (() => void) | null = null
    try {
      unsubscribe = getBridge().onHistoryChanged(onChanged)
    } catch {
      unsubscribe = null
    }
    return () => {
      mountedRef.current = false
      unsubscribe?.()
      holdImage(null)
    }
  }, [holdImage, loadFirstPage, onChanged])

  // Moves the focus the last action asked for, once the render has put the element on the page.
  useEffect(() => {
    const target = focusRef.current
    if (target === null) return
    focusRef.current = null
    const pageTitle = document.getElementById(PAGE_TITLE_ID)
    if (target.kind === 'entry-title') {
      document.getElementById(ENTRY_TITLE_ID)?.focus()
    } else if (target.kind === 'open') {
      const button = openButtonsRef.current.get(target.id)
      if (button !== undefined) button.focus()
      else pageTitle?.focus()
    } else {
      pageTitle?.focus()
    }
  })

  const showEntry = (entry: HistoryEntry, image: HistoryImage | null): void => {
    let url: string | null = null
    if (entry.screenshot !== null && image !== null) {
      // The bytes arrive by IPC structured clone, so they sit in a plain ArrayBuffer, never a shared one;
      // the cast lets Blob take them without a copy of the whole image.
      const png = image.png as Uint8Array<ArrayBuffer>
      url = URL.createObjectURL(new Blob([png], { type: 'image/png' }))
    }
    holdImage(url)
    entryOpenRef.current = true
    focusRef.current = { kind: 'entry-title' }
    setView({ kind: 'entry', entry, imageUrl: url })
  }

  const open = (id: string): void => {
    if (openingRef.current) return
    openingRef.current = true
    const request = ++openRef.current
    setOpening(true)
    setStatus(null)
    setAlert(null)
    const settled = (): boolean => {
      if (!mountedRef.current || openRef.current !== request) return false
      openingRef.current = false
      setOpening(false)
      return true
    }
    callBridge((bridge) => bridge.getHistoryEntry(id)).then(
      (result) => {
        if (!settled()) return
        if (result.ok) {
          showEntry(result.entry, result.image)
        } else if (result.reason === 'not-found' || result.reason === 'damaged') {
          setAlert(result.reason === 'not-found' ? COPY.history.notFound : COPY.history.damaged)
          loadFirstPage(false)
        } else {
          setAlert(COPY.history.unreadable)
        }
      },
      () => {
        if (settled()) setAlert(COPY.history.unreadable)
      }
    )
  }

  const back = useCallback(
    (entryId: string): void => {
      setStatus(null)
      setAlert(null)
      closeEntry({ kind: 'open', id: entryId })
    },
    [closeEntry]
  )

  // Escape leaves the entry wherever the focus is: after a click on the analysis text it is on the page body.
  const openEntryId = view.kind === 'entry' ? view.entry.id : null
  useEffect(() => {
    if (openEntryId === null) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') back(openEntryId)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [openEntryId, back])

  const showMore = (): void => {
    if (list.phase !== 'ready' || moreLoading) return
    const last = list.entries[list.entries.length - 1]
    if (last === undefined) return
    const request = ++moreRef.current
    setMoreLoading(true)
    callBridge((bridge) => bridge.listHistory({ before: last.id, limit: HISTORY_PAGE_SIZE })).then(
      (result) => {
        if (!mountedRef.current || moreRef.current !== request) return
        setMoreLoading(false)
        if (!result.ok) {
          setAlert(COPY.history.unreadable)
          return
        }
        setList((current) => {
          // Rows that were replaced since this page was asked for have another last row: the page follows
          // the old one, so adding it would leave a gap.
          if (current.phase !== 'ready' || current.entries[current.entries.length - 1]?.id !== last.id) {
            return current
          }
          const known = new Set(current.entries.map((entry) => entry.id))
          return {
            ...current,
            entries: [...current.entries, ...result.page.entries.filter((entry) => !known.has(entry.id))],
            hasMore: result.page.hasMore
          }
        })
      },
      () => {
        if (!mountedRef.current || moreRef.current !== request) return
        setMoreLoading(false)
        setAlert(COPY.history.unreadable)
      }
    )
  }

  const recheck = (id: string): void => {
    if (actingRef.current) return
    actingRef.current = true
    setActing(true)
    setStatus(null)
    setAlert(null)
    callBridge((bridge) => bridge.recheckHistoryEntry(id)).then(
      (result) => {
        if (!mountedRef.current) return
        actingRef.current = false
        setActing(false)
        if (result.ok) setStatus(COPY.history.recheckOpened)
        else setAlert(recheckMessage(result.reason))
      },
      () => {
        if (!mountedRef.current) return
        actingRef.current = false
        setActing(false)
        setAlert(COPY.history.recheckFailed)
      }
    )
  }

  const remove = (id: string): void => {
    if (actingRef.current) return
    actingRef.current = true
    setActing(true)
    setStatus(null)
    setAlert(null)
    // The focus goes to the row after this one, or to the page heading when there is none.
    const rows = list.phase === 'ready' ? list.entries : []
    const at = rows.findIndex((entry) => entry.id === id)
    const next = at === -1 ? undefined : rows[at + 1]
    const failed = (): void => {
      if (!mountedRef.current) return
      actingRef.current = false
      setActing(false)
      setAlert(COPY.history.deleteFailed)
    }
    callBridge((bridge) => bridge.deleteHistoryEntry(id)).then((result) => {
      if (!result.ok) {
        failed()
        return
      }
      if (!mountedRef.current) return
      actingRef.current = false
      setActing(false)
      setList((current) =>
        current.phase === 'ready'
          ? { ...current, entries: current.entries.filter((entry) => entry.id !== id) }
          : current
      )
      setStatus(COPY.history.deleted)
      const focus: FocusTarget = next === undefined ? { kind: 'page-title' } : { kind: 'open', id: next.id }
      if (entryOpenRef.current) closeEntry(focus)
      else focusRef.current = focus
    }, failed)
  }

  const shownStatus = opening ? COPY.history.opening : status
  const messages = (
    <>
      {shownStatus === null ? null : (
        <p className="history-status" role="status">
          {shownStatus}
        </p>
      )}
      {alert === null ? null : (
        <p className="history-alert" role="alert">
          {alert}
        </p>
      )}
    </>
  )

  if (view.kind === 'entry') {
    const { entry, imageUrl } = view
    return (
      <ShellPage id="history">
        <div className="history-entry-view">
          <button type="button" className="page-secondary history-back" onClick={() => back(entry.id)}>
            {COPY.history.back}
          </button>
          <section className="history-entry" aria-labelledby={ENTRY_TITLE_ID}>
            <h2 id={ENTRY_TITLE_ID} tabIndex={-1}>
              {COPY.history.entryTitle}
            </h2>
            <p className="history-entry-meta">
              {fillCopy(COPY.history.entryMeta, {
                date: formatSavedAt(entry.savedAt),
                source: COPY.history.sources[entry.result.source]
              })}
            </p>
            {entry.screenshot === null ? null : imageUrl === null ? (
              <p className="history-image-missing">{COPY.history.imageMissing}</p>
            ) : (
              <img className="history-image" src={imageUrl} alt={COPY.history.imageAlt} />
            )}
            <AnalysisContent key={entry.id} result={entry.result} category={entry.category} headingLevel={3} />
            <div className="history-entry-actions">
              <button
                type="button"
                className="page-secondary history-recheck"
                disabled={acting}
                onClick={() => recheck(entry.id)}
              >
                {COPY.history.recheck}
              </button>
              <button
                type="button"
                className="page-secondary history-delete"
                disabled={acting}
                onClick={() => remove(entry.id)}
              >
                {COPY.history.delete}
              </button>
            </div>
          </section>
          {messages}
        </div>
      </ShellPage>
    )
  }

  let body: React.JSX.Element
  if (list.phase === 'loading') {
    body = <p role="status">{COPY.history.loading}</p>
  } else if (list.phase === 'error') {
    body = (
      <>
        <p className="history-error" role="alert">
          {COPY.history.unreadable}
        </p>
        <button type="button" className="page-secondary history-retry" onClick={() => loadFirstPage(true)}>
          {COPY.history.retry}
        </button>
      </>
    )
  } else if (list.entries.length === 0) {
    body = <p className="history-empty">{COPY.history.empty}</p>
  } else {
    body = (
      <ol className="history-list" aria-label={COPY.history.listLabel}>
        {list.entries.map((summary) => {
          const claimId = `history-claim-${summary.id}`
          return (
            <li key={summary.id} className="history-item" data-history-id={summary.id}>
              <button
                type="button"
                className="history-open"
                disabled={opening || acting}
                ref={(button) => {
                  if (button === null) openButtonsRef.current.delete(summary.id)
                  else openButtonsRef.current.set(summary.id, button)
                }}
                onClick={() => open(summary.id)}
              >
                <span className="history-claim" id={claimId}>
                  {summary.claim}
                </span>
                <CategoryLabel category={summary.category} size="small" />
                <span className="history-source">{COPY.history.sources[summary.source]}</span>
                <span className="history-counts">
                  {fillCopy(COPY.result.counts, {
                    supporting: summary.supportingCount,
                    contradicting: summary.contradictingCount
                  })}
                </span>
                <time className="history-date" dateTime={summary.savedAt}>
                  {formatSavedAt(summary.savedAt)}
                </time>
              </button>
              <button
                type="button"
                className="page-secondary history-recheck"
                disabled={acting}
                aria-describedby={claimId}
                onClick={() => recheck(summary.id)}
              >
                {COPY.history.recheck}
              </button>
              <button
                type="button"
                className="page-secondary history-delete"
                disabled={acting}
                aria-describedby={claimId}
                onClick={() => remove(summary.id)}
              >
                {COPY.history.delete}
              </button>
            </li>
          )
        })}
      </ol>
    )
  }

  return (
    <ShellPage id="history">
      <p className="history-intro">{COPY.history.intro}</p>
      <p className="category-caption">{COPY.category.caption}</p>
      {historyEnabled === false ? (
        <>
          <p className="history-off" role="status">
            {COPY.history.offNote}
          </p>
          <button
            type="button"
            className="page-secondary history-open-settings"
            onClick={() => navigate('settings')}
          >
            {COPY.home.openSettings}
          </button>
        </>
      ) : null}
      {list.phase === 'ready' && list.recovered ? (
        <p className="history-notice" role="status">
          {COPY.history.recovered}
        </p>
      ) : null}
      {list.phase === 'ready' && list.lastSaveFailed ? (
        <p className="history-notice" role="status">
          {COPY.history.saveFailed}
        </p>
      ) : null}
      {body}
      {list.phase === 'ready' && list.hasMore ? (
        <button
          type="button"
          className="page-secondary history-more"
          disabled={moreLoading}
          onClick={showMore}
        >
          {COPY.history.more}
        </button>
      ) : null}
      {messages}
    </ShellPage>
  )
}
