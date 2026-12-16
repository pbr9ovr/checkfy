import { describe, expect, it } from 'vitest'
import { AdapterError } from '../../check/adapters'
import { RESPONSE_MAX_BYTES, defaultHttpFetch, requestJson, type HttpFetch } from './http'

const SENTINEL = 'SENTINEL-KEY-123456'
const URL_WITH_KEY = `https://search.example.test/v1/search?api_key=${SENTINEL}`

interface Call {
  url: string
  init: RequestInit
}

function recordingFetch(respond: (call: Call) => Response | Promise<Response>): {
  fetch: HttpFetch
  calls: Call[]
} {
  const calls: Call[] = []
  const fetch: HttpFetch = async (url, init) => {
    const call = { url, init }
    calls.push(call)
    return respond(call)
  }
  return { fetch, calls }
}

function answering(body: string, status = 200): ReturnType<typeof recordingFetch> {
  return recordingFetch(() => new Response(body, { status }))
}

function throwing(error: unknown): HttpFetch {
  return () => Promise.reject(error)
}

async function failureOf(promise: Promise<unknown>): Promise<AdapterError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof AdapterError) return error
    throw error
  }
  throw new Error('expected the request to fail')
}

function liveSignal(): AbortSignal {
  return new AbortController().signal
}

describe('defaultHttpFetch', () => {
  it('is a function', () => {
    expect(typeof defaultHttpFetch).toBe('function')
  })
})

describe('requestJson', () => {
  it('returns parsed JSON for a 2xx answer', async () => {
    const { fetch, calls } = answering(JSON.stringify({ web: { results: [1, 2] } }), 200)
    const value = await requestJson(fetch, 'https://search.example.test/a', { signal: liveSignal() })
    expect(value).toEqual({ web: { results: [1, 2] } })
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://search.example.test/a')
  })

  it('accepts any 2xx status', async () => {
    const { fetch } = answering('[]', 203)
    await expect(requestJson(fetch, 'https://search.example.test/a', { signal: liveSignal() })).resolves.toEqual([])
  })

  it('401 and 403 are unauthorized, 429 is rate-limited, and 500 is http with status 500', async () => {
    const run = (status: number): Promise<AdapterError> =>
      failureOf(requestJson(answering('{}', status).fetch, 'https://search.example.test/a', { signal: liveSignal() }))

    const unauthorized = await run(401)
    expect(unauthorized.kind).toBe('unauthorized')
    expect(unauthorized.status).toBe(401)
    expect(unauthorized.message).toBe('Provider refused the credential (HTTP 401)')

    const forbidden = await run(403)
    expect(forbidden.kind).toBe('unauthorized')
    expect(forbidden.status).toBe(403)
    expect(forbidden.message).toBe('Provider refused the credential (HTTP 403)')

    const limited = await run(429)
    expect(limited.kind).toBe('rate-limited')
    expect(limited.status).toBe(429)
    expect(limited.message).toBe('Provider rate limit reached (HTTP 429)')

    const broken = await run(500)
    expect(broken.kind).toBe('http')
    expect(broken.status).toBe(500)
    expect(broken.message).toBe('Provider request failed (HTTP 500)')

    const missing = await run(404)
    expect(missing.kind).toBe('http')
    expect(missing.status).toBe(404)
  })

  it('cancels the body of a non-2xx answer without reading it', async () => {
    let cancelled = false
    let pulled = false
    // A zero high-water mark means `pull` runs only when something reads the stream.
    const stream = new ReadableStream<Uint8Array>(
      {
        pull() {
          pulled = true
        },
        cancel() {
          cancelled = true
        }
      },
      { highWaterMark: 0 }
    )
    const { fetch } = recordingFetch(() => new Response(stream, { status: 500 }))
    const error = await failureOf(requestJson(fetch, 'https://search.example.test/a', { signal: liveSignal() }))
    expect(error.kind).toBe('http')
    expect(cancelled).toBe(true)
    expect(pulled).toBe(false)
  })

  it('still reports the status when the body cannot be cancelled', async () => {
    const response = new Response('{}', { status: 502 })
    Object.defineProperty(response, 'body', {
      value: { cancel: () => Promise.reject(new Error('stream is locked')) }
    })
    const { fetch } = recordingFetch(() => response)
    const error = await failureOf(requestJson(fetch, 'https://search.example.test/a', { signal: liveSignal() }))
    expect(error.kind).toBe('http')
    expect(error.status).toBe(502)
  })

  it('a thrown fetch is network; an aborted signal is aborted', async () => {
    const live = await failureOf(
      requestJson(throwing(new TypeError('fetch failed')), 'https://search.example.test/a', { signal: liveSignal() })
    )
    expect(live.kind).toBe('network')
    expect(live.status).toBeNull()
    expect(live.message).toBe('Network request failed')

    const controller = new AbortController()
    controller.abort()
    const aborted = await failureOf(
      requestJson(throwing(new DOMException('aborted', 'AbortError')), 'https://search.example.test/a', {
        signal: controller.signal
      })
    )
    expect(aborted.kind).toBe('aborted')
    expect(aborted.status).toBeNull()
    expect(aborted.message).toBe('Request aborted')
  })

  it('maps a failure while reading the body the same way', async () => {
    const failing = (): Response =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.error(new Error('connection reset'))
          }
        }),
        { status: 200 }
      )

    const live = await failureOf(
      requestJson(recordingFetch(failing).fetch, 'https://search.example.test/a', { signal: liveSignal() })
    )
    expect(live.kind).toBe('network')

    const controller = new AbortController()
    const { fetch } = recordingFetch(() => {
      const response = failing()
      controller.abort()
      return response
    })
    const aborted = await failureOf(requestJson(fetch, 'https://search.example.test/a', { signal: controller.signal }))
    expect(aborted.kind).toBe('aborted')
  })

  it('non-JSON and oversized answers are bad-response', async () => {
    const notJson = await failureOf(
      requestJson(answering('<html>nope</html>').fetch, 'https://search.example.test/a', { signal: liveSignal() })
    )
    expect(notJson.kind).toBe('bad-response')
    expect(notJson.status).toBeNull()
    expect(notJson.message).toBe('Provider answer was not valid JSON')

    const empty = await failureOf(
      requestJson(answering('').fetch, 'https://search.example.test/a', { signal: liveSignal() })
    )
    expect(empty.kind).toBe('bad-response')

    const oversized = await failureOf(
      requestJson(answering(JSON.stringify('x'.repeat(RESPONSE_MAX_BYTES))).fetch, 'https://search.example.test/a', {
        signal: liveSignal()
      })
    )
    expect(oversized.kind).toBe('bad-response')
    expect(oversized.message).toBe('Provider answer was not valid JSON')
  })

  it('accepts an answer of exactly RESPONSE_MAX_BYTES', async () => {
    const body = JSON.stringify('x'.repeat(RESPONSE_MAX_BYTES - 2))
    expect(body).toHaveLength(RESPONSE_MAX_BYTES)
    const value = await requestJson(answering(body).fetch, 'https://search.example.test/a', { signal: liveSignal() })
    expect(typeof value).toBe('string')
  })

  it('passes redirect: error and the signal', async () => {
    const controller = new AbortController()
    const { fetch, calls } = answering('{}')
    await requestJson(fetch, 'https://search.example.test/a', {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: '{"q":"x"}',
      redirect: 'follow',
      signal: controller.signal
    })
    expect(calls).toHaveLength(1)
    const init = calls[0].init
    expect(init.redirect).toBe('error')
    expect(init.signal).toBe(controller.signal)
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ accept: 'application/json' })
    expect(init.body).toBe('{"q":"x"}')
  })

  it('error messages never contain the URL, headers or body', async () => {
    const init = {
      method: 'POST',
      headers: { 'X-Subscription-Token': SENTINEL },
      body: JSON.stringify({ api_key: SENTINEL }),
      signal: liveSignal()
    }
    const echo = `{"error":"bad credential api_key=${SENTINEL}"}`
    const aborted = new AbortController()
    aborted.abort()

    const failures: Array<Promise<AdapterError>> = [
      failureOf(requestJson(answering(echo, 401).fetch, URL_WITH_KEY, init)),
      failureOf(requestJson(answering(echo, 403).fetch, URL_WITH_KEY, init)),
      failureOf(requestJson(answering(echo, 429).fetch, URL_WITH_KEY, init)),
      failureOf(requestJson(answering(echo, 500).fetch, URL_WITH_KEY, init)),
      failureOf(requestJson(throwing(new TypeError(`fetch failed: ${URL_WITH_KEY}`)), URL_WITH_KEY, init)),
      failureOf(
        requestJson(throwing(new TypeError(`fetch failed: ${URL_WITH_KEY}`)), URL_WITH_KEY, {
          ...init,
          signal: aborted.signal
        })
      ),
      failureOf(requestJson(answering(echo + ' not json').fetch, URL_WITH_KEY, init)),
      failureOf(requestJson(answering(`"${SENTINEL}${'x'.repeat(RESPONSE_MAX_BYTES)}"`).fetch, URL_WITH_KEY, init)),
      failureOf(
        requestJson(
          recordingFetch(
            () =>
              new Response(
                new ReadableStream<Uint8Array>({
                  pull(controller) {
                    controller.error(new Error(`reset while reading ${URL_WITH_KEY}`))
                  }
                })
              )
          ).fetch,
          URL_WITH_KEY,
          init
        )
      )
    ]

    const errors = await Promise.all(failures)
    expect(errors).toHaveLength(9)
    for (const error of errors) {
      expect(error.message).not.toContain(SENTINEL)
      expect(error.message).not.toContain('api_key')
      expect(error.message).not.toContain('search.example.test')
      expect(error.message).not.toContain('X-Subscription-Token')
      expect(error.cause).toBeUndefined()
    }
  })
})
