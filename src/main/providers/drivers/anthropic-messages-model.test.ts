import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdapterError, type AdapterErrorKind, type AssessmentRequest } from '../../check/adapters'
import { ASSESSMENT_JSON_SCHEMA, ASSESSMENT_SYSTEM_PROMPT, buildAssessmentUserMessage } from '../../check/prompt'
import type { ModelProviderConfig } from '../config'
import { createAnthropicMessagesModelAdapter } from './anthropic-messages-model'
import type { HttpFetch } from './http'

const KEY = 'SENTINEL-KEY-123456'
const ENV_KEY = 'ENV-KEY-SHOULD-NOT-BE-USED'
const ENV_TOKEN = 'ENV-TOKEN-SHOULD-NOT-BE-USED'

// A complete anthropic-messages entry (the shipped default is claude-cli since this change).
const CONFIG: ModelProviderConfig = {
  id: 'checkfy-default',
  driver: 'anthropic-messages',
  endpoint: 'https://api.anthropic.com',
  keyEnv: 'CHECKFY_DEFAULT_MODEL_API_KEY',
  model: 'claude-opus-5-5',
  maxOutputTokens: 8000
}

const REQUEST: AssessmentRequest = {
  claim: 'Water boils at 100 C at sea level.',
  results: [
    { id: 'r1', url: 'https://example.org/boiling', title: 'Boiling point', snippet: 'Water boils at 100 C.' },
    { id: 'r2', url: 'https://example.org/steam', title: 'Steam', snippet: 'Steam is water vapour.' }
  ]
}

const ANSWER = '{"supporting":["r1"],"contradicting":[],"explanation":"r1 agrees.","reasoning":"[r1] agrees."}'

interface Call {
  url: URL
  headers: Record<string, string>
  body: Record<string, unknown>
  init: RequestInit
}

function messageBody(content: unknown[], stopReason: string = 'end_turn'): Record<string, unknown> {
  return {
    id: 'msg_01',
    type: 'message',
    role: 'assistant',
    model: CONFIG.model,
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 }
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function recordingFetch(respond: (call: Call) => Response | Promise<Response>): { fetch: HttpFetch; calls: Call[] } {
  const calls: Call[] = []
  const fetch: HttpFetch = async (input, init) => {
    const headers = Object.fromEntries(new Headers(init.headers).entries())
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {}
    const call = { url: new URL(input), headers, body, init }
    calls.push(call)
    return respond(call)
  }
  return { fetch, calls }
}

// The SDK installed here (1.x, API version 2026-10-21) sends an explicit apiKey as `Authorization: Bearer <key>`;
// earlier SDKs sent `x-api-key`. Either way the key travels in one credential header, and this reads it from there.
function credentialOf(call: Call): string | undefined {
  return call.headers['x-api-key'] ?? call.headers.authorization?.replace(/^Bearer /, '')
}

function answering(content: unknown[], stopReason?: string): ReturnType<typeof recordingFetch> {
  return recordingFetch(() => jsonResponse(messageBody(content, stopReason)))
}

function adapterOver(fetch: HttpFetch, apiKey: string | null = KEY): ReturnType<typeof createAnthropicMessagesModelAdapter> {
  return createAnthropicMessagesModelAdapter(CONFIG, { apiKey, fetch, maxRetries: 0 })
}

function liveSignal(): AbortSignal {
  return new AbortController().signal
}

async function failureOf(promise: Promise<unknown>): Promise<AdapterError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof AdapterError) return error
    throw error
  }
  throw new Error('expected the promise to reject')
}

// An error message is fixed text plus a status: no key, URL, claim or provider body text.
function expectNoLeak(error: AdapterError, ...secrets: string[]): void {
  for (const secret of [KEY, 'api.anthropic.com', '/v1/messages', REQUEST.claim, ...secrets]) {
    expect(error.message).not.toContain(secret)
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createAnthropicMessagesModelAdapter', () => {
  it('sends model, max_tokens, system, one user message and the JSON-schema output format to /v1/messages with the key', async () => {
    const { fetch, calls } = answering([{ type: 'text', text: ANSWER }])

    const text = await adapterOver(fetch).assess(REQUEST, { signal: liveSignal() })

    expect(text).toBe(ANSWER)
    expect(calls).toHaveLength(1)
    const [call] = calls
    expect(call.url.origin).toBe('https://api.anthropic.com')
    expect(call.url.pathname).toBe('/v1/messages')
    expect(call.init.method).toBe('POST')
    expect(credentialOf(call)).toBe(KEY)
    expect(call.body.model).toBe('claude-opus-5-5')
    expect(call.body.max_tokens).toBe(8000)
    expect(call.body.system).toBe(ASSESSMENT_SYSTEM_PROMPT)
    expect(call.body.messages).toEqual([{ role: 'user', content: buildAssessmentUserMessage(REQUEST) }])
    expect(call.body.output_config).toMatchObject({ format: { type: 'json_schema', schema: ASSESSMENT_JSON_SCHEMA } })
    expect(call.body.stream).toBeUndefined()
    // A redirect could carry the key header to another host, so the driver refuses it (as http.ts does).
    expect(call.init.redirect).toBe('error')
  })

  it('builds the endpoint from the config, so a local gateway needs no code change', async () => {
    const { fetch, calls } = answering([{ type: 'text', text: ANSWER }])
    const local = { ...CONFIG, endpoint: 'http://localhost:8080/gateway' }

    await createAnthropicMessagesModelAdapter(local, { apiKey: KEY, fetch, maxRetries: 0 }).assess(REQUEST, {
      signal: liveSignal()
    })

    expect(calls[0].url.origin).toBe('http://localhost:8080')
    expect(calls[0].url.pathname).toBe('/gateway/v1/messages')
  })

  it('sends effort medium, the server-side-fallback beta header and fallbacks default', async () => {
    const { fetch, calls } = answering([{ type: 'text', text: ANSWER }])

    await adapterOver(fetch).assess(REQUEST, { signal: liveSignal() })

    const [call] = calls
    expect((call.body.output_config as { effort: string }).effort).toBe('medium')
    expect(call.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01')
    expect(call.body.fallbacks).toBe('default')
  })

  it('sends no temperature, top_p, top_k, thinking, budget_tokens, tool_choice, tools or assistant prefill', async () => {
    const { fetch, calls } = answering([{ type: 'text', text: ANSWER }])

    await adapterOver(fetch).assess(REQUEST, { signal: liveSignal() })

    const [call] = calls
    for (const name of ['temperature', 'top_p', 'top_k', 'thinking', 'budget_tokens', 'tool_choice', 'tools']) {
      expect(call.body).not.toHaveProperty(name)
    }
    expect(JSON.stringify(call.body)).not.toContain('budget_tokens')
    expect(call.body.messages).toHaveLength(1)
    expect((call.body.messages as Array<{ role: string }>)[0].role).toBe('user')
  })

  it('never reads ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN from the environment', async () => {
    const before = { key: process.env.ANTHROPIC_API_KEY, token: process.env.ANTHROPIC_AUTH_TOKEN }
    process.env.ANTHROPIC_API_KEY = ENV_KEY
    process.env.ANTHROPIC_AUTH_TOKEN = ENV_TOKEN
    try {
      const { fetch, calls } = answering([{ type: 'text', text: ANSWER }])

      await adapterOver(fetch).assess(REQUEST, { signal: liveSignal() })

      const [call] = calls
      expect(credentialOf(call)).toBe(KEY)
      for (const value of Object.values(call.headers)) {
        expect(value).not.toContain(ENV_KEY)
        expect(value).not.toContain(ENV_TOKEN)
      }
    } finally {
      for (const [name, value] of [
        ['ANTHROPIC_API_KEY', before.key],
        ['ANTHROPIC_AUTH_TOKEN', before.token]
      ] as const) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
  })

  it('ignores ANTHROPIC_CUSTOM_HEADERS: only the app key is sent, and no header the variable names', async () => {
    const before = process.env.ANTHROPIC_CUSTOM_HEADERS
    process.env.ANTHROPIC_CUSTOM_HEADERS = [
      `Authorization: Bearer ${ENV_TOKEN}`,
      `x-api-key: ${ENV_KEY}`,
      'X-Corporate-Gateway: internal'
    ].join('\n')
    try {
      const { fetch, calls } = answering([{ type: 'text', text: ANSWER }])

      await adapterOver(fetch).assess(REQUEST, { signal: liveSignal() })

      const [call] = calls
      expect(call.headers.authorization).toBe(`Bearer ${KEY}`)
      expect(call.headers['x-api-key']).toBeUndefined()
      expect(call.headers['x-corporate-gateway']).toBeUndefined()
      for (const value of Object.values(call.headers)) {
        expect(value).not.toContain(ENV_KEY)
        expect(value).not.toContain(ENV_TOKEN)
      }
      // What the call needs still goes out.
      expect(call.headers['content-type']).toBe('application/json')
      expect(call.headers['anthropic-version']).toBeDefined()
      expect(call.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01')
    } finally {
      if (before === undefined) delete process.env.ANTHROPIC_CUSTOM_HEADERS
      else process.env.ANTHROPIC_CUSTOM_HEADERS = before
    }
  })

  it('never logs, even when the environment asks the SDK for debug output', async () => {
    const before = process.env.ANTHROPIC_LOG
    process.env.ANTHROPIC_LOG = 'debug'
    const spies = (['debug', 'info', 'warn', 'error', 'log'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => undefined)
    )
    try {
      const ok = answering([{ type: 'text', text: ANSWER }])
      await adapterOver(ok.fetch).assess(REQUEST, { signal: liveSignal() })
      const failing = recordingFetch(() => jsonResponse({ type: 'error', error: { type: 'api_error', message: 'x' } }, 500))
      await failureOf(adapterOver(failing.fetch).assess(REQUEST, { signal: liveSignal() }))

      for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    } finally {
      if (before === undefined) delete process.env.ANTHROPIC_LOG
      else process.env.ANTHROPIC_LOG = before
    }
  })

  it('returns the joined text blocks and ignores thinking and fallback blocks', async () => {
    const { fetch } = answering([
      { type: 'thinking', thinking: 'secret reasoning', signature: 'sig' },
      { type: 'text', text: '{"supporting":["r1"],' },
      { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-4-8' }, trigger: null },
      { type: 'text', text: '"contradicting":[],"explanation":"e","reasoning":"r"}' }
    ])

    const text = await adapterOver(fetch).assess(REQUEST, { signal: liveSignal() })

    expect(text).toBe('{"supporting":["r1"],"contradicting":[],"explanation":"e","reasoning":"r"}')
  })

  it('maps a refusal to refused, and a cut-off, empty or malformed reply to bad-response', async () => {
    const refusal = answering([{ type: 'text', text: ANSWER }], 'refusal')
    const refused = await failureOf(adapterOver(refusal.fetch).assess(REQUEST, { signal: liveSignal() }))
    expect(refused.kind).toBe('refused')
    expectNoLeak(refused, ANSWER)

    const cutOff = answering([{ type: 'text', text: '{"supporting":["r1"' }], 'max_tokens')
    const truncated = await failureOf(adapterOver(cutOff.fetch).assess(REQUEST, { signal: liveSignal() }))
    expect(truncated.kind).toBe('bad-response')
    expectNoLeak(truncated, '{"supporting"')

    for (const content of [[], [{ type: 'thinking', thinking: 'only thoughts', signature: 'sig' }], [{ type: 'text', text: '  ' }]]) {
      const empty = answering(content)
      const error = await failureOf(adapterOver(empty.fetch).assess(REQUEST, { signal: liveSignal() }))
      expect(error.kind).toBe('bad-response')
    }

    // A 200 that is not a Messages body (a wrong endpoint or a proxy page) is a bad answer, not a raw TypeError.
    for (const body of [{}, { content: 'text' }, 'not json at all']) {
      const wrong = recordingFetch(() => jsonResponse(body))
      const error = await failureOf(adapterOver(wrong.fetch).assess(REQUEST, { signal: liveSignal() }))
      expect(error.kind).toBe('bad-response')
    }
  })

  it('maps 401, 403, 429 and 500 to unauthorized, rate-limited and http without echoing the key, URL or body', async () => {
    const echoed = `invalid x-api-key ${KEY} for ${REQUEST.claim} at https://api.anthropic.com/v1/messages`
    const cases: Array<{ status: number; type: string; kind: AdapterErrorKind }> = [
      { status: 401, type: 'authentication_error', kind: 'unauthorized' },
      { status: 403, type: 'permission_error', kind: 'unauthorized' },
      { status: 429, type: 'rate_limit_error', kind: 'rate-limited' },
      { status: 500, type: 'api_error', kind: 'http' },
      { status: 400, type: 'invalid_request_error', kind: 'http' }
    ]
    for (const { status, type, kind } of cases) {
      const { fetch } = recordingFetch(() => jsonResponse({ type: 'error', error: { type, message: echoed } }, status))

      const error = await failureOf(adapterOver(fetch).assess(REQUEST, { signal: liveSignal() }))

      expect(error.kind).toBe(kind)
      expect(error.status).toBe(status)
      expect(error.message).toContain(`HTTP ${status}`)
      expectNoLeak(error, echoed, 'invalid x-api-key')
    }
  })

  it('maps a failing fetch to network and an aborted signal to aborted, without echoing the fetch error', async () => {
    const failing: HttpFetch = () => Promise.reject(new TypeError(`fetch failed: https://api.anthropic.com/v1/messages key=${KEY}`))
    const network = await failureOf(adapterOver(failing).assess(REQUEST, { signal: liveSignal() }))
    expect(network.kind).toBe('network')
    expect(network.status).toBeNull()
    expectNoLeak(network)

    // A fetch that waits until the signal aborts, as the real one does.
    const hanging: HttpFetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted', 'AbortError')))
      })
    const controller = new AbortController()
    const midFlight = failureOf(adapterOver(hanging).assess(REQUEST, { signal: controller.signal }))
    controller.abort()
    const aborted = await midFlight
    expect(aborted.kind).toBe('aborted')
    expectNoLeak(aborted)

    const already = new AbortController()
    already.abort()
    const early = await failureOf(adapterOver(failing).assess(REQUEST, { signal: already.signal }))
    expect(early.kind).toBe('aborted')
  })

  it('does not retry unless the caller asks for it', async () => {
    const { fetch, calls } = recordingFetch(() => jsonResponse({ type: 'error', error: { type: 'api_error', message: 'x' } }, 500))

    await failureOf(adapterOver(fetch).assess(REQUEST, { signal: liveSignal() }))

    expect(calls).toHaveLength(1)
  })

  it('retries once by default: a 500 is asked for twice, and a 401 only once', async () => {
    const failing = recordingFetch(() =>
      new Response(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'x' } }), {
        status: 500,
        headers: { 'content-type': 'application/json', 'retry-after-ms': '1' }
      })
    )
    const adapter = createAnthropicMessagesModelAdapter(CONFIG, { apiKey: KEY, fetch: failing.fetch })

    const error = await failureOf(adapter.assess(REQUEST, { signal: liveSignal() }))

    expect(error.kind).toBe('http')
    expect(failing.calls).toHaveLength(2)

    const refused = recordingFetch(() =>
      jsonResponse({ type: 'error', error: { type: 'authentication_error', message: 'x' } }, 401)
    )
    await failureOf(
      createAnthropicMessagesModelAdapter(CONFIG, { apiKey: KEY, fetch: refused.fetch }).assess(REQUEST, {
        signal: liveSignal()
      })
    )
    expect(refused.calls).toHaveLength(1)
  })

  it('throws at creation without a key, and the message does not hold one', () => {
    const { fetch } = answering([])

    expect(() => adapterOver(fetch, null)).toThrow('anthropic-messages: missing credential')
  })

  it('takes its provider id from the config', () => {
    const { fetch } = answering([])

    expect(adapterOver(fetch).providerId).toBe('checkfy-default')
  })
})
