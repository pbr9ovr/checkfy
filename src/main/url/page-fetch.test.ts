import { getEventListeners } from 'node:events'
import { brotliCompressSync, deflateRawSync, deflateSync, gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UrlClaimFailure } from '../../shared/url-claim'
import { UrlFetchError } from './fetch-error'
import {
  fetchPage,
  PAGE_FETCH_TIMEOUT_MS,
  PAGE_MAX_BYTES,
  PAGE_MAX_REDIRECTS,
  REDIRECT_STATUSES
} from './page-fetch'
import type { HopResponse, PageHop, PageTransport } from './page-transport'

// A fake transport that records every hop it is given. The real transport and real servers are in
// safe-fetch.network.test.ts; nothing here opens a socket.

const START = 'https://news.example/a/b?q=1#frag'
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)

const PAGE_HTML = '<!doctype html><title>Hello</title>'

function answer(overrides: Partial<HopResponse> = {}): HopResponse {
  return {
    status: 200,
    contentType: 'text/html; charset=utf-8',
    location: null,
    contentEncoding: null,
    body: utf8(PAGE_HTML),
    ...overrides
  }
}

const redirect = (location: string | null, status = 302): HopResponse =>
  answer({ status, location, contentType: null, body: new Uint8Array(0) })

type Step = HopResponse | Error | ((hop: PageHop) => HopResponse | Promise<HopResponse>)

/** A transport that plays `steps` in order (the last one repeats) and keeps the hops it saw. */
function scripted(...steps: Step[]): { transport: ReturnType<typeof vi.fn<PageTransport>>; hops: PageHop[] } {
  const hops: PageHop[] = []
  const transport = vi.fn<PageTransport>(async (hop) => {
    hops.push(hop)
    const step = steps[Math.min(hops.length, steps.length) - 1]!
    if (step instanceof Error) throw step
    return typeof step === 'function' ? step(hop) : step
  })
  return { transport, hops }
}

/** Never settles and never looks at the signal. */
const hangs = (): PageTransport => vi.fn<PageTransport>(() => new Promise<HopResponse>(() => undefined))

async function failureOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
  } catch (error) {
    return error
  }
  return undefined
}

async function reasonOf(run: () => Promise<unknown>): Promise<UrlClaimFailure | string> {
  const error = await failureOf(run)
  return error instanceof UrlFetchError ? error.reason : `not a UrlFetchError: ${String(error)}`
}

afterEach(() => {
  vi.useRealTimers()
})

describe('the constants', () => {
  it('are 15 s, 4 MiB, 5 redirects and the five redirect statuses', () => {
    expect(PAGE_FETCH_TIMEOUT_MS).toBe(15_000)
    expect(PAGE_MAX_BYTES).toBe(4 * 1024 * 1024)
    expect(PAGE_MAX_REDIRECTS).toBe(5)
    expect([...REDIRECT_STATUSES]).toEqual([301, 302, 303, 307, 308])
  })
})

describe('fetchPage', () => {
  it('returns the decoded page and the last hop address, with the fragment removed', async () => {
    const { transport, hops } = scripted(answer())
    const page = await fetchPage(START, { transport })
    expect(page).toEqual({ finalUrl: 'https://news.example/a/b?q=1', html: PAGE_HTML })
    expect(hops).toHaveLength(1)
    expect(hops[0]!.url.href).toBe('https://news.example/a/b?q=1')
  })

  it.each([301, 302, 303, 307, 308])('a %s redirect is followed with GET to the resolved Location', async (status) => {
    const { transport, hops } = scripted(redirect('https://other.example/moved?x=1#top', status), answer())
    const page = await fetchPage(START, { transport })
    expect(hops.map((hop) => hop.url.href)).toEqual([
      'https://news.example/a/b?q=1',
      'https://other.example/moved?x=1'
    ])
    // A hop carries no method and no body: the transport only ever sends a GET.
    expect(Object.keys(hops[1]!).sort()).toEqual(['maxBytes', 'signal', 'url'])
    expect(page.finalUrl).toBe('https://other.example/moved?x=1')
  })

  it('a relative Location resolves against the current URL', async () => {
    const { transport, hops } = scripted(
      redirect('/next?x=1'),
      redirect('deeper/page'),
      redirect('../up'),
      redirect('//cdn.example/protocol-relative'),
      answer()
    )
    const page = await fetchPage(START, { transport })
    expect(hops.map((hop) => hop.url.href)).toEqual([
      'https://news.example/a/b?q=1',
      'https://news.example/next?x=1',
      'https://news.example/deeper/page',
      'https://news.example/up',
      'https://cdn.example/protocol-relative'
    ])
    expect(page.finalUrl).toBe('https://cdn.example/protocol-relative')
  })

  it('a sixth redirect is too-many-redirects after six hops', async () => {
    let count = 0
    const { transport, hops } = scripted(() => redirect(`/hop-${(count += 1)}`))
    expect(await reasonOf(() => fetchPage(START, { transport }))).toBe('too-many-redirects')
    expect(hops).toHaveLength(6)
  })

  it('follows exactly maxRedirects redirects and refuses the next one', async () => {
    const five = scripted(redirect('/1'), redirect('/2'), redirect('/3'), redirect('/4'), redirect('/5'), answer())
    expect((await fetchPage(START, { transport: five.transport })).finalUrl).toBe('https://news.example/5')

    const none = scripted(redirect('/1'), answer())
    expect(await reasonOf(() => fetchPage(START, { transport: none.transport, maxRedirects: 0 }))).toBe(
      'too-many-redirects'
    )
    expect(none.hops).toHaveLength(1)

    const two = scripted(redirect('/1'), redirect('/2'), redirect('/3'))
    expect(await reasonOf(() => fetchPage(START, { transport: two.transport, maxRedirects: 2 }))).toBe(
      'too-many-redirects'
    )
    expect(two.hops).toHaveLength(3)
  })

  it('a redirect without Location, or with an unparseable one, is http-error', async () => {
    for (const location of [null, '', '   ', 'http://', 'https://[bad']) {
      const { transport, hops } = scripted(redirect(location), answer())
      expect(await reasonOf(() => fetchPage(START, { transport })), String(location)).toBe('http-error')
      expect(hops, String(location)).toHaveLength(1)
    }
  })

  it.each<[string, UrlClaimFailure]>([
    ['file:///etc/passwd', 'not-http'],
    ['javascript:alert(1)', 'not-http'],
    ['https://user:secret@news.example/', 'has-credentials'],
    ['http://localhost/', 'blocked-address'],
    ['http://0x7f.1/', 'blocked-address'],
    ['http://[::ffff:a00:1]/', 'blocked-address'],
    ['http://169.254.169.254/latest/meta-data', 'blocked-address'],
    ['http://printer/', 'blocked-address']
  ])('a redirect to %s is refused with its reason and the transport is not called for it', async (location, reason) => {
    const { transport, hops } = scripted(redirect(location), answer())
    expect(await reasonOf(() => fetchPage(START, { transport }))).toBe(reason)
    expect(hops).toHaveLength(1)
  })

  it('refuses the pasted address itself before the transport is called', async () => {
    const cases: Array<[string, UrlClaimFailure]> = [
      ['not an address', 'invalid-url'],
      ['', 'invalid-url'],
      ['ftp://news.example/', 'not-http'],
      ['https://user:pw@news.example/', 'has-credentials'],
      ['http://127.0.0.1/', 'blocked-address'],
      ['http://localhost:8080/', 'blocked-address']
    ]
    for (const [input, reason] of cases) {
      const { transport } = scripted(answer())
      expect(await reasonOf(() => fetchPage(input, { transport })), input).toBe(reason)
      expect(transport, input).not.toHaveBeenCalled()
    }
  })

  it.each([404, 500, 304, 199, 100])('status %s is http-error', async (status) => {
    const { transport } = scripted(answer({ status }))
    expect(await reasonOf(() => fetchPage(START, { transport }))).toBe('http-error')
  })

  it('application/json and application/pdf are not-a-page', async () => {
    for (const contentType of ['application/json', 'application/pdf', 'text/plain', 'image/png']) {
      const { transport } = scripted(answer({ contentType }))
      expect(await reasonOf(() => fetchPage(START, { transport })), contentType).toBe('not-a-page')
    }
  })

  it('no content type with an HTML start is read; with a binary start it is not-a-page', async () => {
    for (const contentType of [null, '']) {
      const html = scripted(answer({ contentType, body: utf8('\n  <!DOCTYPE html><title>Hi</title>') }))
      expect((await fetchPage(START, { transport: html.transport })).html).toContain('<title>Hi</title>')

      const png = scripted(answer({ contentType, body: Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) }))
      expect(await reasonOf(() => fetchPage(START, { transport: png.transport }))).toBe('not-a-page')

      const json = scripted(answer({ contentType, body: utf8('{"headline":"x"}') }))
      expect(await reasonOf(() => fetchPage(START, { transport: json.transport }))).toBe('not-a-page')
    }
  })

  it('a declared html type is read without the HTML-start check, and its charset is used', async () => {
    const body = Uint8Array.of(0x43, 0x61, 0x66, 0xe9)
    const { transport } = scripted(answer({ contentType: 'text/html; charset=windows-1252', body }))
    expect((await fetchPage(START, { transport })).html).toBe('Café')
  })

  it('gzip, deflate and br bodies are decoded; an unknown encoding or a corrupt stream is not-a-page; an expansion past maxBytes is too-large', async () => {
    const body = utf8(PAGE_HTML)
    const decoded: Array<[string, Uint8Array]> = [
      ['gzip', gzipSync(body)],
      ['x-gzip', gzipSync(body)],
      ['deflate', deflateSync(body)],
      ['deflate', deflateRawSync(body)],
      ['br', brotliCompressSync(body)]
    ]
    for (const [contentEncoding, compressed] of decoded) {
      const { transport } = scripted(answer({ contentEncoding, body: compressed }))
      expect((await fetchPage(START, { transport })).html, contentEncoding).toBe(PAGE_HTML)
    }

    // Content is classified after decoding: a gzipped page with no content type is still an HTML page.
    const bare = scripted(answer({ contentType: null, contentEncoding: 'gzip', body: gzipSync(body) }))
    expect((await fetchPage(START, { transport: bare.transport })).html).toBe(PAGE_HTML)

    const refused: Array<[string, Uint8Array, UrlClaimFailure]> = [
      ['zstd', body, 'not-a-page'],
      ['gzip', utf8('this is not gzip'), 'not-a-page'],
      ['br', utf8('this is not brotli'), 'not-a-page'],
      ['gzip', gzipSync(new Uint8Array(50_000).fill(0x61)), 'too-large'],
      ['br', brotliCompressSync(new Uint8Array(50_000).fill(0x61)), 'too-large']
    ]
    for (const [contentEncoding, compressed, reason] of refused) {
      const { transport } = scripted(answer({ contentEncoding, body: compressed }))
      expect(await reasonOf(() => fetchPage(START, { transport, maxBytes: 1000 })), contentEncoding).toBe(reason)
    }
  })

  it('the transport gets maxBytes and an AbortSignal', async () => {
    const seen = scripted(answer())
    await fetchPage(START, { transport: seen.transport })
    const [hop] = seen.hops
    expect(hop!.maxBytes).toBe(PAGE_MAX_BYTES)
    expect(hop!.signal).toBeInstanceOf(AbortSignal)
    expect(hop!.url).toBeInstanceOf(URL)

    const custom = scripted(redirect('/next'), answer())
    await fetchPage(START, { transport: custom.transport, maxBytes: 1234 })
    expect(custom.hops.map((each) => each.maxBytes)).toEqual([1234, 1234])
    // One controller covers every hop.
    expect(custom.hops[0]!.signal).toBe(custom.hops[1]!.signal)
  })

  it('the overall timer gives timeout even while the transport keeps going', async () => {
    vi.useFakeTimers()
    const transport = hangs()
    let outcome: unknown = 'pending'
    const run = fetchPage(START, { transport }).then(
      () => (outcome = 'resolved'),
      (error: unknown) => (outcome = error)
    )

    await vi.advanceTimersByTimeAsync(PAGE_FETCH_TIMEOUT_MS - 1)
    expect(outcome).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    await run
    expect(outcome).toBeInstanceOf(UrlFetchError)
    expect((outcome as UrlFetchError).reason).toBe('timeout')

    const hop = vi.mocked(transport).mock.calls[0]![0]
    expect(hop.signal.aborted).toBe(true)
    expect(hop.signal.reason).toBeInstanceOf(UrlFetchError)
  })

  it('one timer covers all hops, and timeoutMs replaces the default', async () => {
    vi.useFakeTimers()
    let calls = 0
    const transport = vi.fn<PageTransport>(async () => {
      calls += 1
      if (calls < 3) {
        await new Promise((resolve) => setTimeout(resolve, 40))
        return redirect(`/hop-${calls}`)
      }
      return new Promise<HopResponse>(() => undefined)
    })
    let outcome: unknown = 'pending'
    const run = fetchPage(START, { transport, timeoutMs: 100 }).catch((error: unknown) => (outcome = error))

    // Two hops of 40 ms each, then a third that hangs: the deadline is 100 ms from the start, not per hop.
    await vi.advanceTimersByTimeAsync(40)
    await vi.advanceTimersByTimeAsync(40)
    await vi.advanceTimersByTimeAsync(19)
    expect(calls).toBe(3)
    expect(outcome).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    await run
    expect((outcome as UrlFetchError).reason).toBe('timeout')
  })

  it('an external abort gives cancelled', async () => {
    const controller = new AbortController()
    const transport = hangs()
    const run = fetchPage(START, { transport, signal: controller.signal })
    const assertion = expect(run).rejects.toMatchObject({ name: 'UrlFetchError', reason: 'cancelled' })
    controller.abort()
    await assertion
    expect(vi.mocked(transport).mock.calls[0]![0].signal.aborted).toBe(true)
  })

  it('an external signal that is already aborted gives cancelled and the transport is not called', async () => {
    const { transport } = scripted(answer())
    const controller = new AbortController()
    controller.abort()
    expect(await reasonOf(() => fetchPage(START, { transport, signal: controller.signal }))).toBe('cancelled')
    expect(transport).not.toHaveBeenCalled()
  })

  it('an abort between two hops stops before the next hop', async () => {
    const controller = new AbortController()
    const { transport, hops } = scripted(() => {
      controller.abort()
      return redirect('/next')
    }, answer())
    expect(await reasonOf(() => fetchPage(START, { transport, signal: controller.signal }))).toBe('cancelled')
    expect(hops).toHaveLength(1)
  })

  it('a transport that rejects with the abort reason or an AbortError still gives timeout or cancelled', async () => {
    const controller = new AbortController()
    const rejectsOnAbort: PageTransport = (hop) =>
      new Promise<HopResponse>((_resolve, reject) => {
        hop.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    const run = fetchPage(START, { transport: rejectsOnAbort, signal: controller.signal })
    const assertion = expect(run).rejects.toMatchObject({ reason: 'cancelled' })
    controller.abort()
    await assertion

    vi.useFakeTimers()
    const timed = fetchPage(START, { transport: rejectsOnAbort })
    const timedAssertion = expect(timed).rejects.toMatchObject({ reason: 'timeout' })
    await vi.advanceTimersByTimeAsync(PAGE_FETCH_TIMEOUT_MS)
    await timedAssertion
  })

  it('a UrlFetchError from the transport passes through; any other throw is network', async () => {
    const own = new UrlFetchError('blocked-address')
    expect(await failureOf(() => fetchPage(START, { transport: scripted(own).transport }))).toBe(own)

    for (const thrown of [new Error('boom'), new TypeError('bad'), Object.assign(new Error('x'), { code: 'ENOTFOUND' })]) {
      const error = await failureOf(() => fetchPage(START, { transport: scripted(thrown).transport }))
      expect(error).toBeInstanceOf(UrlFetchError)
      expect((error as UrlFetchError).reason).toBe('network')
    }

    const nonError = vi.fn<PageTransport>(() => Promise.reject('just a string'))
    expect(await reasonOf(() => fetchPage(START, { transport: nonError }))).toBe('network')

    const throwsAtOnce = vi.fn<PageTransport>(() => {
      throw new Error('sync failure')
    })
    expect(await reasonOf(() => fetchPage(START, { transport: throwsAtOnce }))).toBe('network')
  })

  it('the timer is cleared on success and on failure', async () => {
    vi.useFakeTimers()

    await fetchPage(START, { transport: scripted(answer()).transport })
    expect(vi.getTimerCount()).toBe(0)

    await failureOf(() => fetchPage(START, { transport: scripted(answer({ status: 404 })).transport }))
    expect(vi.getTimerCount()).toBe(0)

    await failureOf(() => fetchPage(START, { transport: scripted(new Error('boom')).transport }))
    expect(vi.getTimerCount()).toBe(0)

    await failureOf(() => fetchPage('ftp://news.example/', { transport: scripted(answer()).transport }))
    expect(vi.getTimerCount()).toBe(0)

    const controller = new AbortController()
    const run = fetchPage(START, { transport: hangs(), signal: controller.signal })
    const assertion = expect(run).rejects.toMatchObject({ reason: 'cancelled' })
    expect(vi.getTimerCount()).toBe(1)
    controller.abort()
    await assertion
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not leave a listener on the caller signal', async () => {
    const controller = new AbortController()
    await fetchPage(START, { transport: scripted(answer()).transport, signal: controller.signal })
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)

    await failureOf(() => fetchPage(START, { transport: scripted(answer({ status: 500 })).transport, signal: controller.signal }))
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
  })
})
