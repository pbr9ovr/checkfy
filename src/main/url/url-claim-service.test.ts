import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReviewTextResult } from '../../shared/claim'
import type { UrlClaimFailure, UrlClaimResult } from '../../shared/url-claim'
import { UrlFetchError } from './fetch-error'
import type { FetchedPage } from './page-fetch'
import { createUrlClaimService, type UrlClaimServiceDeps } from './url-claim-service'

const URL_ONE = 'https://news.example/one'
const URL_TWO = 'https://news.example/two'

const HEADLINE = 'City council approves new bike lanes downtown'

function pageWith(headline: string, extra = ''): FetchedPage {
  return {
    finalUrl: URL_ONE,
    html: `<html><head><meta property="og:title" content="${headline}"></head><body>${extra}</body></html>`
  }
}

const GOOD_PAGE = pageWith(HEADLINE, '<p>SECRET PAGE BODY that must never leave</p>')
const PAGE_WITHOUT_HEADLINE: FetchedPage = { finalUrl: URL_ONE, html: '<html><body><p>Just a paragraph.</p></body></html>' }

type FetchPage = UrlClaimServiceDeps['fetchPage']
type OpenReview = UrlClaimServiceDeps['openReview']

function makeService(fetchPage: FetchPage = () => Promise.resolve(GOOD_PAGE), openReview?: OpenReview) {
  const fetchSpy = vi.fn<FetchPage>(fetchPage)
  const openSpy = vi.fn<OpenReview>(openReview ?? ((): ReviewTextResult => ({ ok: true })))
  const service = createUrlClaimService({ fetchPage: fetchSpy, openReview: openSpy })
  return { service, fetchSpy, openSpy }
}

/** A fetch that stays open until the test settles it, and records its signal. */
function pendingFetch() {
  const signals: AbortSignal[] = []
  const settle: Array<{ resolve(page: FetchedPage): void; reject(error: unknown): void }> = []
  const fetchPage: FetchPage = (_url, signal) => {
    signals.push(signal)
    return new Promise<FetchedPage>((resolve, reject) => {
      settle.push({ resolve, reject })
    })
  }
  return { fetchPage, signals, settle }
}

const consoleMethods = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const
let consoleSpies: Array<ReturnType<typeof vi.spyOn>>

beforeEach(() => {
  consoleSpies = consoleMethods.map((method) => vi.spyOn(console, method).mockImplementation(() => {}))
})

afterEach(() => {
  for (const spy of consoleSpies) spy.mockRestore()
})

describe('the URL claim service', () => {
  it('a fetched page opens the review once with the headline and returns exactly { ok, headline, cut }', async () => {
    const { service, fetchSpy, openSpy } = makeService()

    const result = await service.fetchClaim(URL_ONE)

    expect(result).toEqual({ ok: true, headline: HEADLINE, cut: false })
    expect(Object.keys(result).sort()).toEqual(['cut', 'headline', 'ok'])
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0]![0]).toBe(URL_ONE)
    expect(fetchSpy.mock.calls[0]![1]).toBeInstanceOf(AbortSignal)
    expect(openSpy).toHaveBeenCalledTimes(1)
    expect(openSpy).toHaveBeenCalledWith(HEADLINE)
    // The page text is not in the answer.
    expect(JSON.stringify(result)).not.toContain('SECRET PAGE BODY')
  })

  it('reports a headline that was cut to the claim length', async () => {
    const long = `${'Word '.repeat(400)}end`
    const { service, openSpy } = makeService(() => Promise.resolve(pageWith(long)))

    const result = await service.fetchClaim(URL_ONE)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.cut).toBe(true)
    expect(result.headline.endsWith('…')).toBe(true)
    expect(openSpy).toHaveBeenCalledWith(result.headline)
  })

  it.each<UrlClaimFailure>([
    'invalid-url',
    'not-http',
    'has-credentials',
    'blocked-address',
    'not-found',
    'network',
    'insecure',
    'timeout',
    'too-large',
    'too-many-redirects',
    'http-error',
    'not-a-page'
  ])('a %s fetch failure returns it and opens no review', async (reason) => {
    const { service, openSpy } = makeService(() => Promise.reject(new UrlFetchError(reason)))

    await expect(service.fetchClaim(URL_ONE)).resolves.toEqual({ ok: false, reason })

    expect(openSpy).not.toHaveBeenCalled()
  })

  it('an unexpected throw from fetchPage is failed', async () => {
    const { service, openSpy } = makeService(() => Promise.reject(new Error('boom: news.example')))

    await expect(service.fetchClaim(URL_ONE)).resolves.toEqual({ ok: false, reason: 'failed' })

    expect(openSpy).not.toHaveBeenCalled()
  })

  it('a synchronous throw from fetchPage is failed too', async () => {
    const { service, openSpy } = makeService(() => {
      throw new TypeError('not a promise')
    })

    await expect(service.fetchClaim(URL_ONE)).resolves.toEqual({ ok: false, reason: 'failed' })

    expect(openSpy).not.toHaveBeenCalled()
  })

  it('a page with no headline is no-headline and opens no review', async () => {
    const { service, openSpy } = makeService(() => Promise.resolve(PAGE_WITHOUT_HEADLINE))

    await expect(service.fetchClaim(URL_ONE)).resolves.toEqual({ ok: false, reason: 'no-headline' })

    expect(openSpy).not.toHaveBeenCalled()
  })

  it('openReview refusing empty is no-headline; too-long or a throw is review-failed', async () => {
    const empty = makeService(undefined, () => ({ ok: false, reason: 'empty' }))
    await expect(empty.service.fetchClaim(URL_ONE)).resolves.toEqual({ ok: false, reason: 'no-headline' })

    const tooLong = makeService(undefined, () => ({ ok: false, reason: 'too-long' }))
    await expect(tooLong.service.fetchClaim(URL_ONE)).resolves.toEqual({ ok: false, reason: 'review-failed' })

    const throws = makeService(undefined, () => {
      throw new Error('window failed')
    })
    await expect(throws.service.fetchClaim(URL_ONE)).resolves.toEqual({ ok: false, reason: 'review-failed' })

    for (const { openSpy } of [empty, tooLong, throws]) expect(openSpy).toHaveBeenCalledTimes(1)
  })

  it('a second call aborts the first: the first resolves cancelled and opens nothing', async () => {
    const pending = pendingFetch()
    const { service, openSpy } = makeService(pending.fetchPage)

    const first = service.fetchClaim(URL_ONE)
    const second = service.fetchClaim(URL_TWO)

    expect(pending.signals).toHaveLength(2)
    expect(pending.signals[0]!.aborted).toBe(true)
    expect(pending.signals[1]!.aborted).toBe(false)

    // The first fetch ignores its signal and still delivers a page: a stale answer must not open a review.
    pending.settle[0]!.resolve(GOOD_PAGE)
    await expect(first).resolves.toEqual({ ok: false, reason: 'cancelled' })
    expect(openSpy).not.toHaveBeenCalled()

    pending.settle[1]!.resolve(pageWith('Second headline'))
    await expect(second).resolves.toEqual({ ok: true, headline: 'Second headline', cut: false })
    expect(openSpy).toHaveBeenCalledTimes(1)
    expect(openSpy).toHaveBeenCalledWith('Second headline')
  })

  it('a superseded call that fails is still cancelled, whatever it fails with', async () => {
    const pending = pendingFetch()
    const { service, openSpy } = makeService(pending.fetchPage)

    const first = service.fetchClaim(URL_ONE)
    const second = service.fetchClaim(URL_TWO)

    pending.settle[0]!.reject(new Error('socket hang up'))
    await expect(first).resolves.toEqual({ ok: false, reason: 'cancelled' })

    pending.settle[1]!.reject(new UrlFetchError('timeout'))
    await expect(second).resolves.toEqual({ ok: false, reason: 'timeout' })
    expect(openSpy).not.toHaveBeenCalled()
  })

  it('a call that finishes does not abort the next one, and a finished fetch is not aborted later', async () => {
    const signals: AbortSignal[] = []
    const { service } = makeService((_url, signal) => {
      signals.push(signal)
      return Promise.resolve(GOOD_PAGE)
    })

    await service.fetchClaim(URL_ONE)
    await service.fetchClaim(URL_TWO)
    service.cancel()

    expect(signals).toHaveLength(2)
    expect(signals[0]!.aborted).toBe(false)
    expect(signals[1]!.aborted).toBe(false)
  })

  it('cancel() aborts the fetch in flight', async () => {
    const pending = pendingFetch()
    const { service, openSpy } = makeService(pending.fetchPage)

    const call = service.fetchClaim(URL_ONE)
    expect(pending.signals[0]!.aborted).toBe(false)
    service.cancel()

    expect(pending.signals[0]!.aborted).toBe(true)
    pending.settle[0]!.reject(new UrlFetchError('cancelled'))
    await expect(call).resolves.toEqual({ ok: false, reason: 'cancelled' })
    expect(openSpy).not.toHaveBeenCalled()
  })

  it('cancel() with nothing in flight does nothing, and a later call still works', async () => {
    const { service } = makeService()

    expect(() => service.cancel()).not.toThrow()

    await expect(service.fetchClaim(URL_ONE)).resolves.toEqual({ ok: true, headline: HEADLINE, cut: false })
  })

  it('a fetch that was cancelled and then delivers a page opens nothing', async () => {
    const pending = pendingFetch()
    const { service, openSpy } = makeService(pending.fetchPage)

    const call = service.fetchClaim(URL_ONE)
    service.cancel()
    pending.settle[0]!.resolve(GOOD_PAGE)

    await expect(call).resolves.toEqual({ ok: false, reason: 'cancelled' })
    expect(openSpy).not.toHaveBeenCalled()
  })

  it('never writes to the console', async () => {
    const pending = pendingFetch()
    const failing = makeService(() => Promise.reject(new Error('boom: news.example')))
    const noHeadline = makeService(() => Promise.resolve(PAGE_WITHOUT_HEADLINE))
    const throwsOnOpen = makeService(undefined, () => {
      throw new Error('window failed')
    })
    const racing = makeService(pending.fetchPage)

    await failing.service.fetchClaim(URL_ONE)
    await noHeadline.service.fetchClaim(URL_ONE)
    await throwsOnOpen.service.fetchClaim(URL_ONE)
    await makeService().service.fetchClaim(URL_ONE)
    const first = racing.service.fetchClaim(URL_ONE)
    void racing.service.fetchClaim(URL_TWO)
    pending.settle[0]!.reject(new Error('socket hang up'))
    await first
    racing.service.cancel()

    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled()
  })

  it('the answer is a plain UrlClaimResult for every outcome', async () => {
    const outcomes: UrlClaimResult[] = [
      await makeService().service.fetchClaim(URL_ONE),
      await makeService(() => Promise.reject(new UrlFetchError('network'))).service.fetchClaim(URL_ONE)
    ]
    expect(outcomes).toEqual([
      { ok: true, headline: HEADLINE, cut: false },
      { ok: false, reason: 'network' }
    ])
  })
})
