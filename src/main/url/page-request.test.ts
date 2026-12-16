import * as http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createNodePageTransport, PAGE_REQUEST_HEADERS } from './page-request'
import type { PageHop } from './page-transport'
import type { Resolver } from './pinned-lookup'

// Real `http.createServer` servers on 127.0.0.1, a fake resolver (`page.test` is 127.0.0.1) and a policy that
// allows only that address. Nothing here reaches the internet.

const LOOPBACK = '127.0.0.1'
const allowLoopbackOnly = (ip: string): boolean => ip === LOOPBACK
const resolvesToLoopback = (): Resolver => vi.fn<Resolver>(async () => [{ address: LOOPBACK, family: 4 }])

interface TestServer {
  port: number
  /** Connections the server accepted. */
  connections: () => number
  /** Request paths the server answered, in order. */
  paths: string[]
  /** Request headers as received. */
  headers: http.IncomingHttpHeaders[]
  /** Settles when a request's socket closes. */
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

const html = (body: string) => (_req: http.IncomingMessage, res: http.ServerResponse) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end(body)
}

function hopTo(url: string, overrides: Partial<PageHop> = {}): PageHop {
  return { url: new URL(url), signal: new AbortController().signal, maxBytes: 1_000_000, ...overrides }
}

const text = (body: Uint8Array): string => new TextDecoder().decode(body)

describe('PAGE_REQUEST_HEADERS', () => {
  it('is frozen and carries no cookie, authorization, referer or language', () => {
    expect(Object.isFrozen(PAGE_REQUEST_HEADERS)).toBe(true)
    expect(Object.keys(PAGE_REQUEST_HEADERS).sort()).toEqual(['accept', 'accept-encoding', 'user-agent'])
    expect(PAGE_REQUEST_HEADERS['accept-encoding']).toBe('identity')
  })
})

describe('createNodePageTransport', () => {
  it('a request reaches the server through the pinned lookup, with exactly the headers host, user-agent, accept, accept-encoding and connection', async () => {
    const server = await startServer(html('<title>Hello</title>'))
    const resolve = resolvesToLoopback()
    const transport = createNodePageTransport({ resolve, isAllowedAddress: allowLoopbackOnly })

    const response = await transport(hopTo(`http://page.test:${server.port}/news?id=7#part`))

    expect(response.status).toBe(200)
    expect(response.contentType).toBe('text/html; charset=utf-8')
    expect(response.location).toBeNull()
    expect(response.contentEncoding).toBeNull()
    expect(text(response.body)).toBe('<title>Hello</title>')
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(resolve).toHaveBeenCalledWith('page.test')
    expect(server.paths).toEqual(['/news?id=7'])
    const received = server.headers[0]!
    expect(Object.keys(received).sort()).toEqual(['accept', 'accept-encoding', 'connection', 'host', 'user-agent'])
    expect(received.host).toBe(`page.test:${server.port}`)
    expect(received['user-agent']).toBe(PAGE_REQUEST_HEADERS['user-agent'])
    expect(received.accept).toBe(PAGE_REQUEST_HEADERS.accept)
    expect(received['accept-encoding']).toBe('identity')
    // The agent has a finite maxSockets, so Node writes `keep-alive`; the agent never reuses the socket anyway.
    expect(typeof received.connection).toBe('string')

    await transport(hopTo(`http://page.test:${server.port}/again`))
    expect(resolve).toHaveBeenCalledTimes(2)
  })

  it('the default transport refuses http://localhost:<port>/ and http://127.0.0.1:<port>/ and the server sees no connection', async () => {
    const server = await startServer(html('secret'))
    const transport = createNodePageTransport()
    await expect(transport(hopTo(`http://localhost:${server.port}/`))).rejects.toMatchObject({ reason: 'blocked-address' })
    await expect(transport(hopTo(`http://127.0.0.1:${server.port}/`))).rejects.toMatchObject({ reason: 'blocked-address' })
    expect(server.connections()).toBe(0)
  })

  it('an answer with a private address is refused before any connection', async () => {
    const server = await startServer(html('secret'))
    const resolve = vi.fn<Resolver>(async () => [
      { address: LOOPBACK, family: 4 },
      { address: '10.0.0.5', family: 4 }
    ])
    const transport = createNodePageTransport({ resolve, isAllowedAddress: allowLoopbackOnly })
    await expect(transport(hopTo(`http://page.test:${server.port}/`))).rejects.toMatchObject({ reason: 'blocked-address' })
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(server.connections()).toBe(0)
  })

  it('a host that keeps a dot after the one stripped is invalid-url: no lookup and no connection', async () => {
    const server = await startServer(html('secret'))
    const resolve = resolvesToLoopback()
    const transport = createNodePageTransport({ resolve, isAllowedAddress: allowLoopbackOnly })

    for (const host of ['page.test..', '127.0.0.1..', 'localhost..']) {
      await expect(transport(hopTo(`http://${host}:${server.port}/`)), host).rejects.toMatchObject({ reason: 'invalid-url' })
    }
    expect(resolve).not.toHaveBeenCalled()
    expect(server.connections()).toBe(0)
  })

  it('a literal host the policy refuses opens no socket, and the lookup is not called', async () => {
    const server = await startServer(html('secret'))
    const resolve = resolvesToLoopback()
    const isAllowedAddress = vi.fn((ip: string) => ip !== LOOPBACK && ip !== '::1')
    const transport = createNodePageTransport({ resolve, isAllowedAddress })

    await expect(transport(hopTo(`http://127.0.0.1:${server.port}/`))).rejects.toMatchObject({ reason: 'blocked-address' })
    await expect(transport(hopTo(`http://[::1]:${server.port}/`))).rejects.toMatchObject({ reason: 'blocked-address' })

    expect(isAllowedAddress).toHaveBeenCalledWith(LOOPBACK)
    expect(isAllowedAddress).toHaveBeenCalledWith('::1')
    expect(resolve).not.toHaveBeenCalled()
    expect(server.connections()).toBe(0)
  })

  it('a literal host the policy allows connects without a lookup', async () => {
    const server = await startServer(html('<h1>Literal</h1>'))
    const resolve = resolvesToLoopback()
    const transport = createNodePageTransport({ resolve, isAllowedAddress: allowLoopbackOnly })
    const response = await transport(hopTo(`http://127.0.0.1:${server.port}/`))
    expect(text(response.body)).toBe('<h1>Literal</h1>')
    expect(resolve).not.toHaveBeenCalled()
    expect(server.headers[0]!.host).toBe(`127.0.0.1:${server.port}`)
  })

  it('a socket whose address the policy refuses once the response arrives is blocked-address', async () => {
    const server = await startServer(html('<h1>Late</h1>'))
    // Allowed when the lookup checks the answer, refused when the connected address is checked again.
    let calls = 0
    const transport = createNodePageTransport({ resolve: resolvesToLoopback(), isAllowedAddress: () => (calls += 1) === 1 })
    await expect(transport(hopTo(`http://page.test:${server.port}/`))).rejects.toMatchObject({ reason: 'blocked-address' })
    expect(calls).toBe(2)
  })

  it('HTTP_PROXY and HTTPS_PROXY set to a dead port do not change where the request goes', async () => {
    const names = ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'NODE_USE_ENV_PROXY']
    const saved = names.map((name) => [name, process.env[name]] as const)
    try {
      for (const name of names) process.env[name] = name === 'NODE_USE_ENV_PROXY' ? '1' : 'http://127.0.0.1:1'
      const server = await startServer(html('<title>Direct</title>'))
      const transport = createNodePageTransport({ resolve: resolvesToLoopback(), isAllowedAddress: allowLoopbackOnly })
      const response = await transport(hopTo(`http://page.test:${server.port}/`))
      expect(text(response.body)).toBe('<title>Direct</title>')
      expect(server.connections()).toBe(1)
      expect(server.headers[0]!.host).toBe(`page.test:${server.port}`)
    } finally {
      for (const [name, value] of saved) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
  })

  it('a declared content-length over maxBytes is too-large and the body is not read', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html', 'content-length': '5000' })
      res.flushHeaders()
    })
    const transport = createNodePageTransport({ resolve: resolvesToLoopback(), isAllowedAddress: allowLoopbackOnly })
    await expect(transport(hopTo(`http://page.test:${server.port}/`, { maxBytes: 1000 }))).rejects.toMatchObject({
      reason: 'too-large'
    })
    await server.socketClosed
  })

  it('a chunked body over maxBytes is too-large and the server sees the socket close', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      for (let i = 0; i < 4; i += 1) res.write(Buffer.alloc(1024, 97))
    })
    const transport = createNodePageTransport({ resolve: resolvesToLoopback(), isAllowedAddress: allowLoopbackOnly })
    await expect(transport(hopTo(`http://page.test:${server.port}/`, { maxBytes: 2048 }))).rejects.toMatchObject({
      reason: 'too-large'
    })
    await server.socketClosed
  })

  it('a body of exactly maxBytes is read whole', async () => {
    const server = await startServer(html('a'.repeat(1024)))
    const transport = createNodePageTransport({ resolve: resolvesToLoopback(), isAllowedAddress: allowLoopbackOnly })
    const whole = await transport(hopTo(`http://page.test:${server.port}/`, { maxBytes: 1024 }))
    expect(whole.body.length).toBe(1024)
    expect(whole.body.constructor).toBe(Uint8Array)
    await expect(transport(hopTo(`http://page.test:${server.port}/`, { maxBytes: 1023 }))).rejects.toMatchObject({
      reason: 'too-large'
    })
  })

  it('keeps the raw bytes of an encoded body and reports only the first of a repeated header', async () => {
    const server = await startServer((_req, res) => {
      res.setHeader('content-type', 'text/html')
      res.setHeader('content-encoding', ['gzip', 'br'])
      res.writeHead(200)
      res.end(Buffer.from([0x1f, 0x8b, 0x08, 0x00]))
    })
    const transport = createNodePageTransport({ resolve: resolvesToLoopback(), isAllowedAddress: allowLoopbackOnly })
    const response = await transport(hopTo(`http://page.test:${server.port}/`))
    expect(response.contentEncoding).toBe('gzip')
    expect(Array.from(response.body)).toEqual([0x1f, 0x8b, 0x08, 0x00])
  })

  it('a 2xx image/png response is returned with an empty body', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'image/png' })
      res.end(Buffer.alloc(4096, 1))
    })
    const transport = createNodePageTransport({ resolve: resolvesToLoopback(), isAllowedAddress: allowLoopbackOnly })
    const response = await transport(hopTo(`http://page.test:${server.port}/`))
    expect(response.status).toBe(200)
    expect(response.contentType).toBe('image/png')
    expect(response.body.length).toBe(0)
  })

  it('a 302 response is returned unread, with its location, and not followed', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(302, { location: '/elsewhere', 'content-type': 'text/html' })
      res.end('<a href="/elsewhere">moved</a>')
    })
    const transport = createNodePageTransport({ resolve: resolvesToLoopback(), isAllowedAddress: allowLoopbackOnly })
    const response = await transport(hopTo(`http://page.test:${server.port}/start`))
    expect(response.status).toBe(302)
    expect(response.location).toBe('/elsewhere')
    expect(response.body.length).toBe(0)
    expect(server.paths).toEqual(['/start'])
  })

  it("aborting the signal mid-body rejects with the signal's reason and closes the socket", async () => {
    let firstChunkWritten: () => void = () => undefined
    const written = new Promise<void>((resolve) => {
      firstChunkWritten = resolve
    })
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.write(Buffer.alloc(512, 97), () => firstChunkWritten())
    })
    const transport = createNodePageTransport({ resolve: resolvesToLoopback(), isAllowedAddress: allowLoopbackOnly })
    const controller = new AbortController()
    const reason = new Error('the user cancelled')
    const pending = transport(hopTo(`http://page.test:${server.port}/`, { signal: controller.signal }))
    const outcome = pending.then(
      () => null,
      (error: unknown) => error
    )
    await written
    await new Promise((resolve) => setTimeout(resolve, 50))
    controller.abort(reason)
    expect(await outcome).toBe(reason)
    await server.socketClosed
  })

  it('an already aborted signal rejects with its reason and connects nothing', async () => {
    const server = await startServer(html('unused'))
    const resolve = resolvesToLoopback()
    const transport = createNodePageTransport({ resolve, isAllowedAddress: allowLoopbackOnly })
    const controller = new AbortController()
    const reason = new Error('timed out')
    controller.abort(reason)
    await expect(transport(hopTo(`http://page.test:${server.port}/`, { signal: controller.signal }))).rejects.toBe(reason)
    expect(server.connections()).toBe(0)
  })

  it('an https URL to a server that does not speak TLS ends insecure after one lookup', async () => {
    const server = await startServer(html('plain'))
    const resolve = resolvesToLoopback()
    const transport = createNodePageTransport({ resolve, isAllowedAddress: allowLoopbackOnly })
    await expect(transport(hopTo(`https://page.test:${server.port}/`))).rejects.toMatchObject({ reason: 'insecure' })
    expect(resolve).toHaveBeenCalledTimes(1)
  })
})
