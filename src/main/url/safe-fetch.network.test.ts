import * as http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UrlFetchError } from './fetch-error'
import { fetchPage, type FetchPageOptions } from './page-fetch'
import { createNodePageTransport } from './page-request'
import type { Resolver } from './pinned-lookup'

// The real transport and the page fetch against real `http.createServer` servers on 127.0.0.1, with injected
// resolvers (`page.test` and `other.test` are names, never looked up in DNS) and a policy that allows only the
// loopback address and refuses the rest. Real timers: nothing here reaches the internet.

const LOOPBACK = '127.0.0.1'
const PRIVATE = '10.9.9.9'
const allowLoopbackOnly = (ip: string): boolean => ip === LOOPBACK

interface TestServer {
  port: number
  /** Connections the server accepted. */
  connections: () => number
  /** Request paths the server answered, in order. */
  paths: string[]
  /** Request headers as received. */
  headers: http.IncomingHttpHeaders[]
  /** Settles when the first request's socket closes. */
  socketClosed: Promise<void>
}

const servers: http.Server[] = []

async function startServer(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<TestServer> {
  let connections = 0
  let onClosed: () => void = () => undefined
  const socketClosed = new Promise<void>((resolve) => {
    onClosed = resolve
  })
  const paths: string[] = []
  const headers: http.IncomingHttpHeaders[] = []
  const server = http.createServer((req, res) => {
    paths.push(req.url ?? '')
    headers.push(req.headers)
    req.socket.once('close', onClosed)
    handler(req, res)
  })
  server.on('connection', () => {
    connections += 1
  })
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve))
  servers.push(server)
  return { port: (server.address() as AddressInfo).port, connections: () => connections, paths, headers, socketClosed }
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

const html = (body: string | Uint8Array, contentType = 'text/html; charset=utf-8') =>
  (_req: http.IncomingMessage, res: http.ServerResponse) => {
    res.writeHead(200, { 'content-type': contentType })
    res.end(body)
  }

function redirectTo(location: string, headers: http.OutgoingHttpHeaders = {}) {
  return (_req: http.IncomingMessage, res: http.ServerResponse): void => {
    res.writeHead(302, { location, ...headers })
    res.end()
  }
}

/** Every name answers loopback, the way a public site would, unless `answers` says otherwise. */
function resolver(answers: Record<string, string[]> = {}): ReturnType<typeof vi.fn<Resolver>> {
  return vi.fn<Resolver>(async (hostname) =>
    (answers[hostname] ?? [LOOPBACK]).map((address) => ({ address, family: 4 }))
  )
}

function fetchWith(
  resolve: Resolver,
  url: string,
  options: Omit<FetchPageOptions, 'transport'> = {}
): Promise<{ finalUrl: string; html: string }> {
  const transport = createNodePageTransport({ resolve, isAllowedAddress: allowLoopbackOnly })
  return fetchPage(url, { transport, ...options })
}

async function reasonOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
  } catch (error) {
    return error instanceof UrlFetchError ? error.reason : `not a UrlFetchError: ${String(error)}`
  }
  return 'resolved'
}

describe('fetchPage with the real transport', () => {
  it('fetches a page by name through the resolver', async () => {
    const server = await startServer(html('<!doctype html><title>Hello</title>'))
    const resolve = resolver()
    const page = await fetchWith(resolve, `http://page.test:${server.port}/story?id=7#top`)
    expect(page).toEqual({
      finalUrl: `http://page.test:${server.port}/story?id=7`,
      html: '<!doctype html><title>Hello</title>'
    })
    expect(server.paths).toEqual(['/story?id=7'])
  })

  it('DNS rebinding: a name that answers 127.0.0.1 first and 10.9.9.9 afterwards fetches once, with one resolver call, and the server gets one request', async () => {
    const server = await startServer(html('<title>Once</title>'))
    let calls = 0
    const resolve = vi.fn<Resolver>(async () => [{ address: (calls += 1) === 1 ? LOOPBACK : PRIVATE, family: 4 }])
    const page = await fetchWith(resolve, `http://page.test:${server.port}/`)
    expect(page.html).toBe('<title>Once</title>')
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(server.paths).toHaveLength(1)
    expect(server.connections()).toBe(1)
  })

  it('DNS rebinding across a redirect: the same name on the second hop resolves again, answers 10.9.9.9, and is blocked-address with the server still at one request', async () => {
    const server = await startServer((req, res) => redirectTo('/second')(req, res))
    let calls = 0
    const resolve = vi.fn<Resolver>(async () => [{ address: (calls += 1) === 1 ? LOOPBACK : PRIVATE, family: 4 }])
    expect(await reasonOf(() => fetchWith(resolve, `http://page.test:${server.port}/first`))).toBe('blocked-address')
    expect(resolve).toHaveBeenCalledTimes(2)
    expect(server.paths).toEqual(['/first'])
    expect(server.connections()).toBe(1)
  })

  it('a public page redirecting to http://169.254.169.254/ is blocked-address with no second request', async () => {
    const server = await startServer(redirectTo('http://169.254.169.254/latest/meta-data'))
    const resolve = resolver()
    expect(await reasonOf(() => fetchWith(resolve, `http://page.test:${server.port}/`))).toBe('blocked-address')
    expect(server.paths).toHaveLength(1)
    expect(server.connections()).toBe(1)
    // Only the first hop reached the resolver: the address literal was refused before any lookup.
    expect(resolve).toHaveBeenCalledTimes(1)
  })

  it('a public page redirecting to a name that resolves to 10.1.2.3 is blocked-address, after one resolver call for that name and no connection', async () => {
    const server = await startServer(redirectTo('http://other.test/inside'))
    const resolve = resolver({ 'other.test': ['10.1.2.3'] })
    expect(await reasonOf(() => fetchWith(resolve, `http://page.test:${server.port}/`))).toBe('blocked-address')
    expect(resolve.mock.calls.map(([hostname]) => hostname)).toEqual(['page.test', 'other.test'])
    expect(server.paths).toHaveLength(1)
    expect(server.connections()).toBe(1)
  })

  it('a name that answers both a public-looking and a private address is refused whole', async () => {
    const server = await startServer(html('<title>Mixed</title>'))
    const resolve = resolver({ 'page.test': [LOOPBACK, PRIVATE] })
    expect(await reasonOf(() => fetchWith(resolve, `http://page.test:${server.port}/`))).toBe('blocked-address')
    expect(server.connections()).toBe(0)
  })

  it('a URL with user info is has-credentials before any lookup or request', async () => {
    const server = await startServer(html('<title>Never</title>'))
    const resolve = resolver()
    expect(await reasonOf(() => fetchWith(resolve, `http://reader:secret@page.test:${server.port}/`))).toBe(
      'has-credentials'
    )
    expect(resolve).not.toHaveBeenCalled()
    expect(server.connections()).toBe(0)
  })

  it('no Cookie header is sent, and a Set-Cookie on a redirect is ignored on the next hop', async () => {
    const server = await startServer((req, res) => {
      if (req.url === '/start') {
        redirectTo('/next', { 'set-cookie': ['session=abc; Path=/', 'tracker=1; Path=/; HttpOnly'] })(req, res)
      } else {
        html('<title>Landed</title>')(req, res)
      }
    })
    const page = await fetchWith(resolver(), `http://page.test:${server.port}/start`)
    expect(page.html).toBe('<title>Landed</title>')
    expect(server.paths).toEqual(['/start', '/next'])
    for (const headers of server.headers) {
      expect(headers.cookie).toBeUndefined()
      expect(headers.authorization).toBeUndefined()
      expect(headers.referer).toBeUndefined()
    }
  })

  it('a slow page dripping one byte every 100 ms with timeoutMs 500 is timeout, and the server sees the socket close', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      const drip = setInterval(() => res.write('x'), 100)
      res.on('close', () => clearInterval(drip))
    })
    const started = Date.now()
    expect(await reasonOf(() => fetchWith(resolver(), `http://page.test:${server.port}/`, { timeoutMs: 500 }))).toBe(
      'timeout'
    )
    expect(Date.now() - started).toBeLessThan(2500)
    await server.socketClosed
  })

  it('a server that never answers is timeout', async () => {
    const server = await startServer(() => undefined)
    expect(await reasonOf(() => fetchWith(resolver(), `http://page.test:${server.port}/`, { timeoutMs: 300 }))).toBe(
      'timeout'
    )
    await server.socketClosed
  })

  it('an external abort while the server is silent is cancelled', async () => {
    const server = await startServer(() => undefined)
    const controller = new AbortController()
    const run = fetchWith(resolver(), `http://page.test:${server.port}/`, { signal: controller.signal })
    const assertion = expect(run).rejects.toMatchObject({ reason: 'cancelled' })
    await vi.waitFor(() => expect(server.connections()).toBe(1))
    controller.abort()
    await assertion
    await server.socketClosed
  })

  it('a page larger than maxBytes is too-large', async () => {
    const big = 'a'.repeat(100_000)
    const declared = await startServer(html(`<title>${big}</title>`))
    expect(
      await reasonOf(() => fetchWith(resolver(), `http://page.test:${declared.port}/`, { maxBytes: 10_000 }))
    ).toBe('too-large')

    const chunked = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.write('<title>')
      res.write(big)
      res.end('</title>')
    })
    expect(
      await reasonOf(() => fetchWith(resolver(), `http://page.test:${chunked.port}/`, { maxBytes: 10_000 }))
    ).toBe('too-large')
  })

  it('a windows-1252 page with an og:title decodes to the right text', async () => {
    const page = Uint8Array.from(
      '<html><head><meta property="og:title" content="Caf\xE9 \x93Open\x94"></head><body>Caf\xE9</body></html>',
      (char) => char.charCodeAt(0)
    )
    const server = await startServer(html(page, 'text/html; charset=windows-1252'))
    const fetched = await fetchWith(resolver(), `http://page.test:${server.port}/`)
    expect(fetched.html).toContain('content="Café “Open”"')
    expect(fetched.html).toContain('<body>Café</body>')
  })

  it('a windows-1252 page that names its charset only in a meta decodes to the right text', async () => {
    const page = Uint8Array.from(
      '<!doctype html><meta http-equiv="Content-Type" content="text/html; charset=windows-1252"><title>Caf\xE9</title>',
      (char) => char.charCodeAt(0)
    )
    const server = await startServer(html(page, 'text/html'))
    expect((await fetchWith(resolver(), `http://page.test:${server.port}/`)).html).toContain('<title>Café</title>')
  })

  it('a redirect loop is too-many-redirects', async () => {
    const server = await startServer(redirectTo('/loop'))
    expect(await reasonOf(() => fetchWith(resolver(), `http://page.test:${server.port}/loop`))).toBe(
      'too-many-redirects'
    )
    expect(server.paths).toHaveLength(6)
  })

  it('a JSON answer is not-a-page and a 404 is http-error', async () => {
    const json = await startServer(html('{"a":1}', 'application/json'))
    expect(await reasonOf(() => fetchWith(resolver(), `http://page.test:${json.port}/`))).toBe('not-a-page')

    const missing = await startServer((_req, res) => {
      res.writeHead(404, { 'content-type': 'text/html' })
      res.end('<title>Gone</title>')
    })
    expect(await reasonOf(() => fetchWith(resolver(), `http://page.test:${missing.port}/`))).toBe('http-error')
  })
})
