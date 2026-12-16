import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CHECKFY_DEFAULT_MODEL_ID, findCheckResultProblems, type CheckResult } from '../../shared/check'
import { COPY } from '../../shared/copy'
import { confirmClaimText, UNCONFIRMED_CLAIM_MESSAGE } from '../claim/confirmed-claim'
import { credentialEnvNames, loadProvidersConfig, type ModelProviderConfig, type ProvidersConfig } from '../providers/config'
import { createCredentialSource } from '../providers/credentials'
import type { ClaudeChild, SpawnFn } from '../providers/drivers/claude-cli-model'
import type { HttpFetch } from '../providers/drivers/http'
import providersJson from '../providers/providers.json'
import { createAdapterRegistry, type AdapterRegistry } from '../providers/registry'
import { AdapterError, type ModelAdapter, type SearchAdapter, type SearchHit } from './adapters'
import { createCheckService, type CheckEvent, type CheckServiceDeps } from './check-service'
import { createFakeModelAdapter, createFakeSearchAdapter } from './fake-adapters'
import { normalizeSearchResults } from './search-results'

const CLAIM_TEXT = 'The Eiffel Tower is 330 metres tall.'

function mint(text = CLAIM_TEXT) {
  const result = confirmClaimText(text)
  if (!result.ok) throw new Error(`expected a minted claim, got ${result.reason}`)
  return result.claim
}

function hits(count = 4): SearchHit[] {
  return Array.from({ length: count }, (_unused, index) => ({
    url: `https://site${index + 1}.example.org/page`,
    title: `Source ${index + 1}`,
    snippet: `Snippet number ${index + 1} about the tower.`
  }))
}

const RATED_OUTPUT = JSON.stringify({
  supporting: ['r1', 'r2', 'r3'],
  contradicting: ['r4'],
  explanation: 'Three sources agree and one disagrees.',
  reasoning: 'See [r1] and [r4].'
})

interface FakeRegistryParts {
  search?: () => SearchAdapter | null
  model?: (modelId: string) => ModelAdapter | null
}

function fakeRegistry(parts: FakeRegistryParts = {}): AdapterRegistry & { modelIds: string[]; searchCalls: number } {
  const registry = {
    modelIds: [] as string[],
    searchCalls: 0,
    search(): SearchAdapter | null {
      registry.searchCalls += 1
      return parts.search ? parts.search() : createFakeSearchAdapter({ hits: hits() })
    },
    model(modelId: string): ModelAdapter | null {
      registry.modelIds.push(modelId)
      return parts.model ? parts.model(modelId) : createFakeModelAdapter({ output: RATED_OUTPUT }, modelId)
    }
  }
  return registry
}

function makeService(overrides: Partial<CheckServiceDeps> = {}) {
  const events: CheckEvent[] = []
  let id = 0
  let tick = 0
  const deps: CheckServiceDeps = {
    registry: fakeRegistry(),
    selectModelId: () => CHECKFY_DEFAULT_MODEL_ID,
    isOnline: () => true,
    publish: (event) => events.push(event),
    secrets: () => [],
    newId: () => `check-${++id}`,
    now: () => new Date(Date.UTC(2026, 11, 16, 10, 0, tick++)),
    ...overrides
  }
  return { service: createCheckService(deps), events, deps }
}

function finishedOf(events: readonly CheckEvent[], checkId: string): CheckResult[] {
  return events.flatMap((event) =>
    event.type === 'finished' && event.payload.checkId === checkId ? [event.payload] : []
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createCheckService: events', () => {
  it('publishes started then exactly one finished with the same checkId, the trimmed claim and ISO times', async () => {
    const { service, events } = makeService()

    const result = await service.run(mint(`  ${CLAIM_TEXT}\n`))

    expect(events.map((event) => event.type)).toEqual(['started', 'finished'])
    expect(events[0]).toEqual({
      type: 'started',
      payload: { checkId: 'check-1', claim: CLAIM_TEXT, startedAt: '2026-12-16T10:00:00.000Z' }
    })
    expect(events[1].payload).toEqual(result)
    expect(result.checkId).toBe('check-1')
    expect(result.claim).toBe(CLAIM_TEXT)
    expect(result.finishedAt).toBe('2026-12-16T10:00:01.000Z')
    expect(result.status).toBe('rated')
    expect(result.rating).toBe(7)
    expect(result.modelId).toBe(CHECKFY_DEFAULT_MODEL_ID)
    expect(result.supporting).toEqual(normalizeSearchResults(hits()).slice(0, 3))
    expect(findCheckResultProblems(result)).toEqual([])
  })

  it('uses a random UUID and the real clock by default', async () => {
    const events: CheckEvent[] = []
    const service = createCheckService({
      registry: fakeRegistry(),
      selectModelId: () => CHECKFY_DEFAULT_MODEL_ID,
      isOnline: () => true,
      publish: (event) => events.push(event),
      secrets: () => []
    })

    const result = await service.run(mint())

    expect(result.checkId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(new Date(result.finishedAt).toISOString()).toBe(result.finishedAt)
    expect(events[0].type).toBe('started')
  })

  it('subscribe receives both events; unsubscribe stops them; a throwing listener stops neither the run nor others', async () => {
    const secret = 'LISTENER-SECRET-123456'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { service, events } = makeService({ secrets: () => [secret] })
    const seen: string[] = []
    service.subscribe(() => {
      throw new Error(`listener failed with ${secret}`)
    })
    const unsubscribe = service.subscribe((event) => seen.push(event.type))

    const result = await service.run(mint())

    expect(result.status).toBe('rated')
    expect(seen).toEqual(['started', 'finished'])
    expect(events).toHaveLength(2)
    const logged = warn.mock.calls.map((call) => String(call[0]))
    expect(logged).toHaveLength(2)
    for (const line of logged) {
      expect(line).toMatch(/^CHECKFY: /)
      expect(line).toContain('[redacted]')
      expect(line).not.toContain(secret)
    }

    unsubscribe()
    await service.run(mint())
    expect(seen).toEqual(['started', 'finished'])
    expect(events).toHaveLength(4)
  })

  it('a throwing publish stops nothing: subscribers still hear and the run still ends', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { service } = makeService({
      publish: () => {
        throw new Error('window gone')
      }
    })
    const seen: string[] = []
    service.subscribe((event) => seen.push(event.type))

    const result = await service.run(mint())

    expect(result.status).toBe('rated')
    expect(seen).toEqual(['started', 'finished'])
  })
})

describe('createCheckService: secrets in the claim and the explanation', () => {
  it('redacts a key the claim holds in started as well as in finished, so both show the same claim', async () => {
    const secret = 'CLAIM-SECRET-123456'
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { service, events } = makeService({ secrets: () => [secret] })

    const result = await service.run(mint(`The key ${secret} is public.`))

    const started = events[0]
    expect(started.type).toBe('started')
    expect(started.payload.claim).toBe('The key [redacted] is public.')
    expect(result.claim).toBe(started.payload.claim)
    expect(JSON.stringify(events)).not.toContain(secret)
  })

  it('keeps the explanation within its limit when redaction makes the text longer', async () => {
    // An 8-character secret becomes the 10-character `[redacted]`, so 26 repeats add 52 characters.
    const secret = 'ABCD1234'
    const explanation = `${`${secret} `.repeat(26)}abcdef`
    expect(explanation).toHaveLength(240)
    const output = JSON.stringify({
      supporting: ['r1', 'r2', 'r3'],
      contradicting: ['r4'],
      explanation,
      reasoning: ''
    })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { service } = makeService({
      secrets: () => [secret],
      registry: fakeRegistry({ model: () => createFakeModelAdapter({ output }) })
    })

    const result = await service.run(mint())

    expect(result.status).toBe('rated')
    expect(result.explanation).toContain('[redacted]')
    expect(result.explanation).not.toContain(secret)
    expect(result.explanation.length).toBeLessThanOrEqual(240)
    expect(findCheckResultProblems(result)).toEqual([])
  })
})

describe('createCheckService: a dep that throws', () => {
  it('a throw while the check starts leaves no event, no running flag and the running check alone', async () => {
    let failNext = false
    const { service, events } = makeService({
      newId: (() => {
        let id = 0
        return () => {
          if (failNext) throw new Error('no id')
          return `check-${++id}`
        }
      })()
    })
    const first = service.run(mint())
    expect(service.isRunning()).toBe(true)
    const before = events.length

    failNext = true
    expect(() => service.run(mint())).toThrow('no id')

    expect(events).toHaveLength(before)
    expect(service.isRunning()).toBe(true)
    const result = await first
    expect(result.status).toBe('rated')
    expect(service.isRunning()).toBe(false)
  })

  it('a throw from the clock or the secrets before any event leaves the service idle', () => {
    for (const overrides of [
      { now: () => { throw new Error('no clock') } },
      { secrets: () => { throw new Error('no secrets') } }
    ] satisfies Partial<CheckServiceDeps>[]) {
      const { service, events } = makeService(overrides)

      expect(() => service.run(mint())).toThrow()

      expect(events).toEqual([])
      expect(service.isRunning()).toBe(false)
    }
  })

  it('a throw while the result is built still ends the check: one error result, one finished, no running flag', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let calls = 0
    const { service, events } = makeService({
      now: () => {
        calls += 1
        if (calls === 2) throw new Error('no clock')
        return new Date(Date.UTC(2026, 11, 16, 10, 0, calls))
      }
    })

    const result = await service.run(mint())

    expect(result).toMatchObject({ checkId: 'check-1', claim: CLAIM_TEXT, status: 'error', rating: null })
    expect(findCheckResultProblems(result)).toEqual([])
    expect(finishedOf(events, 'check-1')).toEqual([result])
    expect(events.map((event) => event.type)).toEqual(['started', 'finished'])
    expect(service.isRunning()).toBe(false)
  })

  it('a secrets source that fails after the check started still ends it with one error result', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let calls = 0
    const { service, events } = makeService({
      secrets: () => {
        calls += 1
        if (calls > 1) throw new Error('no secrets')
        return []
      }
    })

    const result = await service.run(mint())

    expect(result.status).toBe('error')
    expect(findCheckResultProblems(result)).toEqual([])
    expect(events.map((event) => event.type)).toEqual(['started', 'finished'])
    expect(service.isRunning()).toBe(false)
  })
})

describe('createCheckService: the claim gate', () => {
  it('a forged claim throws synchronously, publishes nothing and reaches no adapter', () => {
    const registry = fakeRegistry()
    const newId = vi.fn(() => 'never')
    const { service, events } = makeService({ registry, newId })
    const real = mint()

    for (const forged of [{ text: 'x' }, { ...real }, structuredClone(real)]) {
      expect(() => service.run(forged as never)).toThrow(UNCONFIRMED_CLAIM_MESSAGE)
    }

    expect(events).toEqual([])
    expect(registry.searchCalls).toBe(0)
    expect(registry.modelIds).toEqual([])
    expect(newId).not.toHaveBeenCalled()
    expect(service.isRunning()).toBe(false)
  })

  it('a forged claim does not cancel the running check', async () => {
    const { service } = makeService({
      registry: fakeRegistry({ search: () => createFakeSearchAdapter({ pending: true }) })
    })
    const running = service.run(mint())

    expect(() => service.run({ text: 'x' } as never)).toThrow(UNCONFIRMED_CLAIM_MESSAGE)
    expect(service.isRunning()).toBe(true)

    service.cancel()
    expect((await running).status).toBe('cancelled')
  })
})

describe('createCheckService: one check at a time', () => {
  it('a new run cancels the running one', async () => {
    let searches = 0
    const registry = fakeRegistry({
      search: () => {
        searches += 1
        return searches === 1
          ? createFakeSearchAdapter({ pending: true })
          : createFakeSearchAdapter({ hits: hits() })
      }
    })
    const { service, events } = makeService({ registry })

    const first = service.run(mint('The first claim is checked first.'))
    const second = service.run(mint('The second claim replaces it.'))
    const [firstResult, secondResult] = await Promise.all([first, second])

    expect(firstResult.status).toBe('cancelled')
    expect(firstResult.explanation).toBe(COPY.check.status.cancelled)
    expect(secondResult.status).toBe('rated')
    expect(events).toHaveLength(4)

    const position = (type: CheckEvent['type'], checkId: string): number =>
      events.findIndex((event) => event.type === type && event.payload.checkId === checkId)
    expect(position('started', 'check-1')).toBeLessThan(position('started', 'check-2'))
    for (const checkId of ['check-1', 'check-2']) {
      expect(position('finished', checkId)).toBeGreaterThan(position('started', checkId))
      expect(finishedOf(events, checkId)).toHaveLength(1)
    }
    expect(service.isRunning()).toBe(false)
  })

  it('stays running while the newer check runs, after the older one finished', async () => {
    let searches = 0
    const registry = fakeRegistry({
      search: () => {
        searches += 1
        return createFakeSearchAdapter({ pending: true })
      }
    })
    const { service } = makeService({ registry })

    const first = service.run(mint())
    const second = service.run(mint())
    expect((await first).status).toBe('cancelled')
    expect(service.isRunning()).toBe(true)

    service.cancel()
    expect((await second).status).toBe('cancelled')
    expect(service.isRunning()).toBe(false)
    expect(searches).toBe(2)
  })

  it('cancel ends the running check as cancelled and is a no-op when idle', async () => {
    const { service, events } = makeService({
      registry: fakeRegistry({ search: () => createFakeSearchAdapter({ pending: true }) })
    })

    expect(service.isRunning()).toBe(false)
    service.cancel()
    expect(events).toEqual([])

    const running = service.run(mint())
    expect(service.isRunning()).toBe(true)
    service.cancel()
    const result = await running

    expect(result.status).toBe('cancelled')
    expect(service.isRunning()).toBe(false)
    expect(events.map((event) => event.type)).toEqual(['started', 'finished'])
    service.cancel()
    expect(events).toHaveLength(2)
  })

  it('a finished check is not cancelled by a later cancel', async () => {
    const { service } = makeService()
    const result = await service.run(mint())
    service.cancel()
    expect(result.status).toBe('rated')
  })
})

describe('createCheckService: adapters and failures', () => {
  it('reads selectModelId for each run', async () => {
    const registry = fakeRegistry()
    const choices = ['first-model', 'second-model']
    const selectModelId = vi.fn(() => choices.shift() ?? 'last-model')
    const { service } = makeService({ registry, selectModelId })

    const one = await service.run(mint())
    const two = await service.run(mint())

    expect(registry.modelIds).toEqual(['first-model', 'second-model'])
    expect(selectModelId).toHaveBeenCalledTimes(2)
    expect([one.modelId, two.modelId]).toEqual(['first-model', 'second-model'])
  })

  it('an unknown model id is not-configured', async () => {
    const { service } = makeService({ registry: fakeRegistry({ model: () => null }) })
    const result = await service.run(mint())
    expect(result.status).toBe('not-configured')
    expect(result.modelId).toBeNull()
  })

  it('passes isOnline and the stage timeouts to the pipeline', async () => {
    vi.useFakeTimers()
    try {
      const offline = makeService({ isOnline: () => false })
      expect((await offline.service.run(mint())).status).toBe('offline')

      const slow = makeService({
        registry: fakeRegistry({ search: () => createFakeSearchAdapter({ pending: true }) }),
        searchTimeoutMs: 40
      })
      const pending = slow.service.run(mint())
      await vi.advanceTimersByTimeAsync(40)
      expect((await pending).status).toBe('timeout')

      const slowModel = makeService({
        registry: fakeRegistry({ model: () => createFakeModelAdapter({ pending: true }) }),
        modelTimeoutMs: 70
      })
      const pendingModel = slowModel.service.run(mint())
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(70)
      expect((await pendingModel).status).toBe('timeout')
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a throwing registry gives error and run resolves', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const throwingSearch = makeService({
      registry: fakeRegistry({
        search: () => {
          throw new Error('registry search broke')
        }
      })
    })
    const throwingModel = makeService({
      registry: fakeRegistry({
        model: () => {
          throw new Error('registry model broke')
        }
      })
    })

    for (const { service, events } of [throwingSearch, throwingModel]) {
      const result = await service.run(mint())

      expect(result).toMatchObject({
        status: 'error',
        rating: null,
        supporting: [],
        contradicting: [],
        reasoning: '',
        explanation: COPY.check.status.error,
        modelId: null
      })
      expect(findCheckResultProblems(result)).toEqual([])
      expect(events.map((event) => event.type)).toEqual(['started', 'finished'])
      expect(service.isRunning()).toBe(false)
    }
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
      'CHECKFY: check failed: registry search broke',
      'CHECKFY: check failed: registry model broke'
    ])
  })

  it('logs an adapter error as its kind and status, and an unknown error as its redacted message only', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const secret = 'ADAPTER-SECRET-123456'
    const adapterFailure = makeService({
      registry: fakeRegistry({
        search: () =>
          createFakeSearchAdapter({ error: new AdapterError('http', 'Provider request failed (HTTP 502)', 502) })
      })
    })
    const plainFailure = makeService({
      secrets: () => [secret],
      registry: fakeRegistry({
        model: () => createFakeModelAdapter({ error: new Error(`provider echoed ${secret}`) })
      })
    })

    expect((await adapterFailure.service.run(mint())).status).toBe('search-failed')
    expect((await plainFailure.service.run(mint())).status).toBe('model-failed')

    expect(warn.mock.calls).toEqual([
      ['CHECKFY: search failed: http HTTP 502'],
      ['CHECKFY: model failed: provider echoed [redacted]']
    ])
  })

  it('scrubs a secret out of every field of the result', async () => {
    const secret = 'RESULT-SECRET-123456'
    const echoing: SearchHit[] = [
      { url: `https://one.example.org/a?token=${secret}`, title: `Title ${secret}`, snippet: `Snippet ${secret}` },
      { url: 'https://two.example.org/b', title: 'Two', snippet: 'About two.' }
    ]
    const output = JSON.stringify({
      supporting: ['r1', 'r2'],
      contradicting: [],
      explanation: `Both agree ${secret}`,
      reasoning: `Reasoning ${secret} [r1]`
    })
    const { service, events } = makeService({
      secrets: () => [secret],
      registry: fakeRegistry({
        search: () => createFakeSearchAdapter({ hits: echoing }),
        model: () => createFakeModelAdapter({ output })
      })
    })

    const result = await service.run(mint())

    expect(result.status).toBe('rated')
    expect(JSON.stringify(events)).not.toContain(secret)
    expect(result.explanation).toBe('Both agree [redacted]')
    expect(result.supporting[0].snippet).toBe('Snippet [redacted]')
  })
})

// --- Keys never leave main: the real registry and drivers over a fake network. ---

const SEARCH_KEY = 'SENTINEL-SEARCH-KEY-123456'
const MODEL_KEY = 'SENTINEL-MODEL-KEY-654321'
const SEARCH_HOST = 'api.search.brave.com'
const MODEL_HOST = 'api.anthropic.com'

// The shipped default model is claude-cli. The scenarios below that need the real anthropic-messages driver and its
// key name that entry themselves: the shipped search entry, and this model entry.
const ANTHROPIC_ENTRY: ModelProviderConfig = {
  id: 'checkfy-default',
  driver: 'anthropic-messages',
  endpoint: 'https://api.anthropic.com',
  keyEnv: 'CHECKFY_DEFAULT_MODEL_API_KEY',
  model: 'claude-opus-5-5',
  maxOutputTokens: 8000
}

function shippedConfig(): ProvidersConfig {
  const config = loadProvidersConfig(providersJson, () => undefined)
  if (config === null) throw new Error('the shipped providers.json must parse')
  return config
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function searchAnswer(snippetPrefix = 'Plain snippet'): Response {
  return jsonResponse({
    web: {
      results: [1, 2, 3, 4].map((index) => ({
        url: `https://site${index}.example.org/page`,
        title: `Source ${index}`,
        description: `${snippetPrefix} number ${index}.`
      }))
    }
  })
}

function modelAnswer(text: string): Response {
  return jsonResponse({
    id: 'msg_01',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 }
  })
}

function echoingError(type: string, status: number): Response {
  return jsonResponse(
    { type: 'error', error: { type, message: `rejected ${SEARCH_KEY} and ${MODEL_KEY}` } },
    status
  )
}

const MODEL_JSON_WITH_KEY = JSON.stringify({
  supporting: ['r1', 'r2', 'r3'],
  contradicting: [],
  explanation: `Three sources agree ${MODEL_KEY}`,
  reasoning: `The model repeated ${MODEL_KEY} here [r1].`
})

interface Scenario {
  name: string
  search: (url: string) => Response
  model: (url: string) => Response
  status: CheckResult['status']
  warns?: string[]
}

const SCENARIOS: Scenario[] = [
  {
    name: 'success, with a snippet that echoes the search key and model text that holds the model key',
    search: () => searchAnswer(`Snippet echoing ${SEARCH_KEY}`),
    model: () => modelAnswer(MODEL_JSON_WITH_KEY),
    status: 'rated',
    warns: []
  },
  {
    name: 'search 500 whose body echoes both keys',
    search: () => echoingError('api_error', 500),
    model: () => modelAnswer(MODEL_JSON_WITH_KEY),
    status: 'search-failed',
    warns: ['CHECKFY: search failed: http HTTP 500']
  },
  {
    name: 'search 401 whose body echoes both keys',
    search: () => echoingError('authentication_error', 401),
    model: () => modelAnswer(MODEL_JSON_WITH_KEY),
    status: 'search-failed',
    warns: ['CHECKFY: search failed: unauthorized HTTP 401']
  },
  {
    name: 'model 401 whose body echoes both keys',
    search: () => searchAnswer(),
    model: () => echoingError('authentication_error', 401),
    status: 'model-failed',
    warns: ['CHECKFY: model failed: unauthorized HTTP 401']
  },
  {
    name: 'a search network throw whose message holds the full keyed URL',
    search: (url) => {
      throw new TypeError(`fetch failed: ${url}&token=${SEARCH_KEY}`)
    },
    model: () => modelAnswer(MODEL_JSON_WITH_KEY),
    status: 'search-failed',
    warns: ['CHECKFY: search failed: network']
  },
  {
    name: 'a model network throw whose message holds the full keyed URL',
    search: () => searchAnswer(),
    model: (url) => {
      throw new TypeError(`fetch failed: ${url}?key=${MODEL_KEY}`)
    },
    status: 'model-failed',
    warns: ['CHECKFY: model failed: network']
  },
  {
    name: 'model text that is not an assessment but holds the model key',
    search: () => searchAnswer(),
    model: () => modelAnswer(`I will not answer. ${MODEL_KEY}`),
    status: 'model-failed',
    warns: []
  }
]

function textOfCallArgument(argument: unknown): string {
  if (argument instanceof Error) return `${argument.name} ${argument.message}\n${argument.stack ?? ''}`
  return typeof argument === 'string' ? argument : JSON.stringify(argument)
}

// A Start Menu style environment: no PATH, one `claude.exe` in the per-user folder. It holds the search key, as the
// real environment does.
const CLI_EXE = 'C:\\Users\\tester\\.local\\bin\\claude.exe'

interface ProgramStart {
  command: string
  args: readonly string[]
  options: Parameters<SpawnFn>[2]
}

/** A stand-in for `claude -p` that answers at once with a successful reply holding `reply`, and records each start. */
function fakeClaudeProgram(reply: string): { spawn: SpawnFn; starts: ProgramStart[] } {
  const starts: ProgramStart[] = []
  const spawn: SpawnFn = (command, args, options) => {
    starts.push({ command, args, options })
    const stdout = new EventEmitter()
    const child = Object.assign(new EventEmitter(), {
      stdin: { on: () => undefined, end: () => undefined },
      stdout: { on: (event: string, listener: (chunk: string) => void) => stdout.on(event, listener) },
      kill: () => true
    })
    queueMicrotask(() => {
      stdout.emit('data', JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: reply }))
      child.emit('close', 0)
    })
    return child as unknown as ClaudeChild
  }
  return { spawn, starts }
}

describe('createCheckService: no credential reaches an event or a log line', () => {
  // The SDK waits before it retries a network failure, so every scenario gets room for that delay.
  it.each(SCENARIOS)('$name', async ({ search, model, status, warns }) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const config: ProvidersConfig = { ...shippedConfig(), models: [ANTHROPIC_ENTRY] }
    const credentials = createCredentialSource({
      env: { CHECKFY_SEARCH_API_KEY: SEARCH_KEY, CHECKFY_DEFAULT_MODEL_API_KEY: MODEL_KEY },
      names: credentialEnvNames(config)
    })
    const fetch: HttpFetch = async (input) => {
      const { host } = new URL(input)
      if (host === SEARCH_HOST) return search(input)
      if (host === MODEL_HOST) return model(input)
      throw new Error(`unexpected host ${host}`)
    }
    const registry = createAdapterRegistry({ config, credentials, fetch })
    const events: CheckEvent[] = []
    const service = createCheckService({
      registry,
      selectModelId: () => CHECKFY_DEFAULT_MODEL_ID,
      isOnline: () => true,
      publish: (event) => events.push(event),
      secrets: () => credentials.values()
    })

    const result = await service.run(mint())

    expect(result.status).toBe(status)
    expect(events.map((event) => event.type)).toEqual(['started', 'finished'])
    expect(findCheckResultProblems(result)).toEqual([])
    const published = JSON.stringify(events)
    expect(published).not.toContain(SEARCH_KEY)
    expect(published).not.toContain(MODEL_KEY)
    const logged = [...warn.mock.calls, ...error.mock.calls].flat().map(textOfCallArgument)
    for (const line of logged) {
      expect(line).not.toContain(SEARCH_KEY)
      expect(line).not.toContain(MODEL_KEY)
    }
    if (warns !== undefined) expect(warn.mock.calls.map((call) => call[0])).toEqual(warns)
    if (status === 'rated') {
      // The echoed keys were scrubbed out of the result, not absent from it.
      expect(result.supporting[0].snippet).toContain('[redacted]')
      expect(result.explanation).toContain('[redacted]')
      expect(result.reasoning).toContain('[redacted]')
    }
  }, 15_000)

  it('the shipped claude-cli default: an answer that echoes the search key is scrubbed, and the program never gets it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const config = shippedConfig()
    expect(config.models[0]).toMatchObject({ id: CHECKFY_DEFAULT_MODEL_ID, driver: 'claude-cli', keyEnv: null })
    const credentials = createCredentialSource({
      env: { CHECKFY_SEARCH_API_KEY: SEARCH_KEY },
      names: credentialEnvNames(config)
    })
    // Only the search host answers: this driver makes no network call of its own.
    const fetch: HttpFetch = async (input) => {
      const { host } = new URL(input)
      if (host === SEARCH_HOST) return searchAnswer(`Snippet echoing ${SEARCH_KEY}`)
      throw new Error(`unexpected host ${host}`)
    }
    const program = fakeClaudeProgram(
      JSON.stringify({
        supporting: ['r1', 'r2', 'r3'],
        contradicting: [],
        explanation: `Three sources agree ${SEARCH_KEY}`,
        reasoning: `The model repeated ${SEARCH_KEY} here [r1].`
      })
    )
    const registry = createAdapterRegistry({
      config,
      credentials,
      fetch,
      claudeCli: {
        env: { CHECKFY_SEARCH_API_KEY: SEARCH_KEY, USERPROFILE: 'C:\\Users\\tester', ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
        spawn: program.spawn,
        fileExists: (path) => path === CLI_EXE,
        makeWorkDir: async () => 'C:\\Temp\\checkfy-claude-test',
        removeWorkDir: async () => undefined
      }
    })
    const events: CheckEvent[] = []
    const service = createCheckService({
      registry,
      selectModelId: () => CHECKFY_DEFAULT_MODEL_ID,
      isOnline: () => true,
      publish: (event) => events.push(event),
      secrets: () => credentials.values()
    })

    const result = await service.run(mint())

    expect(result.status).toBe('rated')
    expect(events.map((event) => event.type)).toEqual(['started', 'finished'])
    expect(findCheckResultProblems(result)).toEqual([])
    expect(JSON.stringify(events)).not.toContain(SEARCH_KEY)
    const logged = [...warn.mock.calls, ...error.mock.calls].flat().map(textOfCallArgument)
    expect(logged).toEqual([])
    // The echoed key was scrubbed out of the result, not absent from it.
    expect(result.supporting[0].snippet).toContain('[redacted]')
    expect(result.explanation).toContain('[redacted]')
    expect(result.reasoning).toContain('[redacted]')
    // The program was started once, and neither its command line nor its environment holds the key.
    expect(program.starts).toHaveLength(1)
    const [start] = program.starts
    expect(start.command).toBe(CLI_EXE)
    expect(JSON.stringify([start.command, start.args])).not.toContain(SEARCH_KEY)
    // The program gets the user's own environment (so its login is found), without the CHECKFY_ names.
    expect(start.options.env).toMatchObject({ USERPROFILE: 'C:\\Users\\tester' })
    expect(Object.keys(start.options.env ?? {}).filter((name) => name.toUpperCase().startsWith('CHECKFY_'))).toEqual([])
    expect(JSON.stringify(start.options.env)).not.toContain(SEARCH_KEY)
  })
})
