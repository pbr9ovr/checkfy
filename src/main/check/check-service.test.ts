import { EventEmitter } from 'node:events'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CHECKFY_DEFAULT_MODEL_ID, findCheckResultProblems, type CheckResult } from '../../shared/check'
import type { ClaimSource } from '../../shared/claim'
import { COPY } from '../../shared/copy'
import { confirmClaimText, UNCONFIRMED_CLAIM_MESSAGE } from '../claim/confirmed-claim'
import {
  credentialEnvNames,
  loadProvidersConfig,
  type ModelProviderConfig,
  type ProvidersConfig,
  type SearchProviderConfig
} from '../providers/config'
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

function mint(text = CLAIM_TEXT, source: ClaimSource = 'screenshot') {
  const result = confirmClaimText(text, source)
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

/** The exact sequence a run published, such as `progress searching`: the type, plus the stage of a progress event. */
function shapeOf(events: readonly CheckEvent[]): string[] {
  return events.map((event) => (event.type === 'progress' ? `progress ${event.payload.stage}` : event.type))
}

/** A check that reaches the model, and one that ends with its search. */
const FULL_RUN = ['started', 'progress searching', 'progress assessing', 'finished']
const SEARCH_ONLY_RUN = ['started', 'progress searching', 'finished']

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createCheckService: events', () => {
  it('publishes started then exactly one finished with the same checkId, the trimmed claim and ISO times', async () => {
    const { service, events } = makeService()

    const result = await service.run(mint(`  ${CLAIM_TEXT}\n`))

    expect(shapeOf(events)).toEqual(FULL_RUN)
    expect(events[0]).toEqual({
      type: 'started',
      payload: {
        checkId: 'check-1',
        claim: CLAIM_TEXT,
        source: 'screenshot',
        startedAt: '2026-12-16T10:00:00.000Z'
      }
    })
    expect(events[3].payload).toEqual(result)
    expect(result.checkId).toBe('check-1')
    expect(result.claim).toBe(CLAIM_TEXT)
    expect(result.source).toBe('screenshot')
    expect(result.finishedAt).toBe('2026-12-16T10:00:01.000Z')
    expect(result.status).toBe('rated')
    expect(result.rating).toBe(7)
    expect(result.modelId).toBe(CHECKFY_DEFAULT_MODEL_ID)
    expect(result.supporting).toEqual(normalizeSearchResults(hits()).slice(0, 3))
    expect(findCheckResultProblems(result)).toEqual([])
  })

  it("started and finished carry the claim's source", async () => {
    const { service, events } = makeService()

    const result = await service.run(mint(CLAIM_TEXT, 'text'))

    const started = events.find((event) => event.type === 'started')
    expect(started?.type === 'started' && started.payload.source).toBe('text')
    expect(finishedOf(events, 'check-1')).toEqual([result])
    expect(result.source).toBe('text')
    expect(findCheckResultProblems(result)).toEqual([])
  })

  it('publishes started, progress searching, progress assessing, finished, all with one checkId', async () => {
    const { service, events } = makeService()

    await service.run(mint())

    expect(shapeOf(events)).toEqual(FULL_RUN)
    expect(events.map((event) => event.payload.checkId)).toEqual(['check-1', 'check-1', 'check-1', 'check-1'])
    expect(events[1]).toEqual({ type: 'progress', payload: { checkId: 'check-1', stage: 'searching' } })
    expect(events[2]).toEqual({ type: 'progress', payload: { checkId: 'check-1', stage: 'assessing' } })
  })

  it('a check that ends with its search sends no assessing progress, and one that never searches sends none', async () => {
    const zeroResults = makeService({
      registry: fakeRegistry({ search: () => createFakeSearchAdapter({ hits: [] }) })
    })
    const searchFails = makeService({
      registry: fakeRegistry({ search: () => createFakeSearchAdapter({ error: new Error('search broke') }) })
    })
    const offline = makeService({ isOnline: () => false })
    const notConfigured = makeService({ registry: fakeRegistry({ model: () => null }) })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    await Promise.all([zeroResults, searchFails, offline, notConfigured].map(({ service }) => service.run(mint())))

    expect(shapeOf(zeroResults.events)).toEqual(SEARCH_ONLY_RUN)
    expect(shapeOf(searchFails.events)).toEqual(SEARCH_ONLY_RUN)
    expect(shapeOf(offline.events)).toEqual(['started', 'finished'])
    expect(shapeOf(notConfigured.events)).toEqual(['started', 'finished'])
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

  it('subscribe receives every event; unsubscribe stops them; a throwing listener stops neither the run nor others', async () => {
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
    expect(seen).toEqual(['started', 'progress', 'progress', 'finished'])
    expect(events).toHaveLength(4)
    const logged = warn.mock.calls.map((call) => String(call[0]))
    expect(logged).toHaveLength(4)
    for (const line of logged) {
      expect(line).toMatch(/^CHECKFY: /)
      expect(line).toContain('[redacted]')
      expect(line).not.toContain(secret)
    }

    unsubscribe()
    await service.run(mint())
    expect(seen).toEqual(['started', 'progress', 'progress', 'finished'])
    expect(events).toHaveLength(8)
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
    expect(seen).toEqual(['started', 'progress', 'progress', 'finished'])
  })
})

describe('createCheckService: secrets in the claim and the explanation', () => {
  it('redacts a key the claim holds in started as well as in finished, so both show the same claim', async () => {
    const secret = 'CLAIM-SECRET-123456'
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { service, events } = makeService({ secrets: () => [secret] })

    const result = await service.run(mint(`The key ${secret} is public.`))

    const started = events[0]
    if (started.type !== 'started') throw new Error(`expected started first, got ${started.type}`)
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
    expect(shapeOf(events)).toEqual(FULL_RUN)
    expect(service.isRunning()).toBe(false)
  })

  it('a result that cannot be built keeps the started source', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    let calls = 0
    const { service, events } = makeService({
      now: () => {
        calls += 1
        if (calls === 2) throw new Error('no clock')
        return new Date(Date.UTC(2026, 11, 16, 10, 0, calls))
      }
    })

    const result = await service.run(mint(CLAIM_TEXT, 'url'))

    expect(result).toMatchObject({ status: 'error', source: 'url' })
    expect(findCheckResultProblems(result)).toEqual([])
    const started = events.find((event) => event.type === 'started')
    expect(started?.type === 'started' && started.payload.source).toBe('url')
    expect(finishedOf(events, 'check-1')).toEqual([result])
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
    expect(shapeOf(events)).toEqual(FULL_RUN)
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

    service.cancel('check-1')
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
    expect(shapeOf(events.filter((event) => event.payload.checkId === 'check-1'))).toEqual(SEARCH_ONLY_RUN)
    expect(shapeOf(events.filter((event) => event.payload.checkId === 'check-2'))).toEqual(FULL_RUN)

    const position = (type: CheckEvent['type'], checkId: string): number =>
      events.findIndex((event) => event.type === type && event.payload.checkId === checkId)
    expect(position('started', 'check-1')).toBeLessThan(position('started', 'check-2'))
    for (const checkId of ['check-1', 'check-2']) {
      expect(position('finished', checkId)).toBeGreaterThan(position('started', checkId))
      expect(finishedOf(events, checkId)).toHaveLength(1)
    }
    expect(service.isRunning()).toBe(false)
  })

  it('a superseded check sends no progress event after the newer check started', async () => {
    // The default fake search answers at once, so the older check is past its search when the newer run replaces it:
    // its `assessing` is still to be announced, and must not be.
    const { service, events } = makeService()

    const first = service.run(mint('The first claim is checked first.'))
    const second = service.run(mint('The second claim replaces it.'))
    const [firstResult, secondResult] = await Promise.all([first, second])

    expect(firstResult.status).toBe('cancelled')
    expect(firstResult.explanation).toBe(COPY.check.status.cancelled)
    expect(secondResult.status).toBe('rated')
    const newerStarted = events.findIndex((event) => event.type === 'started' && event.payload.checkId === 'check-2')
    const lateProgress = events.filter(
      (event, index) => index > newerStarted && event.type === 'progress' && event.payload.checkId === 'check-1'
    )
    expect(lateProgress).toEqual([])
    expect(shapeOf(events.filter((event) => event.payload.checkId === 'check-1'))).toEqual(SEARCH_ONLY_RUN)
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

    service.cancel('check-2')
    expect((await second).status).toBe('cancelled')
    expect(service.isRunning()).toBe(false)
    expect(searches).toBe(2)
  })

  it('cancel ends the running check as cancelled with the user-cancel copy and is a no-op when idle', async () => {
    const search = createFakeSearchAdapter({ pending: true })
    const { service, events } = makeService({ registry: fakeRegistry({ search: () => search }) })

    expect(service.isRunning()).toBe(false)
    service.cancel('check-1')
    expect(events).toEqual([])

    const running = service.run(mint())
    expect(service.isRunning()).toBe(true)
    service.cancel('check-1')
    const result = await running

    expect(result.status).toBe('cancelled')
    expect(result.explanation).toBe(COPY.check.status.cancelledByUser)
    expect(result.rating).toBeNull()
    expect(search.calls[0].options.signal.aborted).toBe(true)
    expect(service.isRunning()).toBe(false)
    expect(shapeOf(events)).toEqual(SEARCH_ONLY_RUN)
    service.cancel('check-1')
    expect(events).toHaveLength(3)
  })

  it('cancel during the model call also ends the check with the user-cancel copy', async () => {
    const { service, events } = makeService({
      registry: fakeRegistry({ model: () => createFakeModelAdapter({ pending: true }) })
    })

    const running = service.run(mint())
    await vi.waitFor(() => expect(shapeOf(events)).toEqual(FULL_RUN.slice(0, 3)))
    service.cancel('check-1')
    const result = await running

    expect(result.status).toBe('cancelled')
    expect(result.explanation).toBe(COPY.check.status.cancelledByUser)
    expect(shapeOf(events)).toEqual(FULL_RUN)
  })

  it('a finished check is not cancelled by a later cancel', async () => {
    const { service } = makeService()
    const result = await service.run(mint())
    service.cancel('check-1')
    expect(result.status).toBe('rated')
  })

  it('a Cancel for an older check does not end the newer one that replaced it', async () => {
    const search = createFakeSearchAdapter({ pending: true })
    const { service, events } = makeService({ registry: fakeRegistry({ search: () => search }) })

    const first = service.run(mint())
    const second = service.run(mint())
    expect((await first).status).toBe('cancelled')
    await vi.waitFor(() => expect(search.calls).toHaveLength(2))

    // The Cancel the status window showed for check-1 arrives after check-2 started.
    service.cancel('check-1')
    expect(service.isRunning()).toBe(true)
    expect(search.calls[1].options.signal.aborted).toBe(false)
    expect(finishedOf(events, 'check-2')).toEqual([])

    service.cancel('check-2')
    const result = await second
    expect(result.status).toBe('cancelled')
    expect(result.explanation).toBe(COPY.check.status.cancelledByUser)
  })

  it('a Cancel naming no running check, or an unknown one, does nothing', async () => {
    const search = createFakeSearchAdapter({ pending: true })
    const { service } = makeService({ registry: fakeRegistry({ search: () => search }) })
    const running = service.run(mint())

    service.cancel('')
    service.cancel('check-9')
    expect(service.isRunning()).toBe(true)
    expect(search.calls[0].options.signal.aborted).toBe(false)

    service.cancel('check-1')
    expect((await running).status).toBe('cancelled')
  })

  it('stop ends the running check as cancelled without the user-cancel copy, and is a no-op when idle', async () => {
    const search = createFakeSearchAdapter({ pending: true })
    const { service, events } = makeService({ registry: fakeRegistry({ search: () => search }) })

    service.stop()
    expect(events).toEqual([])

    const running = service.run(mint())
    service.stop()
    const result = await running

    expect(result.status).toBe('cancelled')
    expect(result.explanation).toBe(COPY.check.status.cancelled)
    expect(result.explanation).not.toBe(COPY.check.status.cancelledByUser)
    expect(search.calls[0].options.signal.aborted).toBe(true)
    expect(service.isRunning()).toBe(false)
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

// The shipped defaults run search and the model on the Claude CLI, with no key. The scenarios below that need the real
// http-json and anthropic-messages drivers and their key names write those entries out themselves.
const BRAVE_SEARCH_ENTRY: SearchProviderConfig = {
  id: 'checkfy-search',
  driver: 'http-json',
  endpoint: 'https://api.search.brave.com/res/v1/web/search',
  keyEnv: 'CHECKFY_SEARCH_API_KEY',
  method: 'GET',
  queryField: 'q',
  countField: 'count',
  maxResults: 8,
  auth: { in: 'header', name: 'X-Subscription-Token', prefix: '' },
  staticParams: { text_decorations: false },
  resultsPath: 'web.results',
  urlField: 'url',
  titleField: 'title',
  snippetField: 'description'
}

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

// The shipped defaults run search and the model on the installed program, so the tests below stand in for it. One
// folder on PATH holds `claude.exe`, and the environment still holds the old search key, as a real one may.
const CLI_EXE = 'C:\\fake\\claude.exe'
const KILLER_EXE = 'C:\\Windows\\System32\\taskkill.exe'
const SEARCH_PID = 4242

const GOOD_SEARCH_STREAM = readFileSync(
  new URL('../providers/drivers/fixtures/claude-cli-search/good.jsonl', import.meta.url),
  'utf8'
)

/** The links of the `good` fixture's tool result, read from its own structured part. */
function goodFixtureUrls(): string[] {
  const line = GOOD_SEARCH_STREAM.split('\n').find((candidate) => candidate.includes('"tool_use_result"'))
  const event = JSON.parse(line ?? '{}') as {
    tool_use_result: { results: ({ content?: { url: string }[] } | string)[] }
  }
  return event.tool_use_result.results.flatMap((entry) =>
    typeof entry === 'string' ? [] : (entry.content ?? []).map((item) => item.url)
  )
}

interface ProgramStart {
  command: string
  args: readonly string[]
  options: Parameters<SpawnFn>[2]
  /** What the working folder held when the program was started, or null when it did not exist. */
  cwdListing: string[] | null
  /** What was written to the program's standard input. */
  stdin: string[]
}

/**
 * Stand-ins for the installed program. The call with `stream-json` in its arguments is the search: it prints the
 * `good` fixture and then stays open, like a model that goes on writing, until the process killer (a third spawn,
 * told apart by its command) has run. The other call is the model: it answers at once with `modelReply`.
 */
function fakePrograms(modelReply: string): { spawn: SpawnFn; starts: ProgramStart[]; searchKills: () => number } {
  const starts: ProgramStart[] = []
  let searchKills = 0
  const spawn: SpawnFn = (command, args, options) => {
    const stdout = new EventEmitter()
    const stdin: string[] = []
    const isKiller = command === KILLER_EXE
    const isSearch = !isKiller && args.join(' ').includes('stream-json')
    const cwd = typeof options.cwd === 'string' ? options.cwd : null
    starts.push({ command, args, options, cwdListing: cwd !== null && existsSync(cwd) ? readdirSync(cwd) : null, stdin })
    const child = Object.assign(new EventEmitter(), {
      pid: isSearch ? SEARCH_PID : undefined,
      stdin: { on: () => undefined, end: (data: string) => stdin.push(data) },
      stdout: { on: (event: string, listener: (chunk: string) => void) => stdout.on(event, listener) },
      kill: () => {
        if (isSearch) searchKills += 1
        return true
      }
    })
    queueMicrotask(() => {
      if (isKiller) {
        child.emit('close', 0)
      } else if (isSearch) {
        stdout.emit('data', GOOD_SEARCH_STREAM)
      } else {
        stdout.emit('data', JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: modelReply }))
        child.emit('close', 0)
      }
    })
    return child as unknown as ClaudeChild
  }
  return { spawn, starts, searchKills: () => searchKills }
}

describe('createCheckService: no credential reaches an event or a log line', () => {
  // The SDK waits before it retries a network failure, so every scenario gets room for that delay.
  it.each(SCENARIOS)('$name', async ({ search, model, status, warns }) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const config: ProvidersConfig = { search: BRAVE_SEARCH_ENTRY, models: [ANTHROPIC_ENTRY] }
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
    // A check whose search failed never reaches the model, so it never announces `assessing`.
    expect(shapeOf(events)).toEqual(status === 'search-failed' ? SEARCH_ONLY_RUN : FULL_RUN)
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

  it('the shipped defaults run search and model on the Claude CLI with no key', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const config = shippedConfig()
    expect(config.search).toMatchObject({ id: 'checkfy-search', driver: 'claude-cli-search', keyEnv: null })
    expect(config.models[0]).toMatchObject({ id: CHECKFY_DEFAULT_MODEL_ID, driver: 'claude-cli', keyEnv: null })
    expect(credentialEnvNames(config)).toEqual([])
    const credentials = createCredentialSource({ env: { CHECKFY_SEARCH_API_KEY: SEARCH_KEY }, names: credentialEnvNames(config) })
    // Neither shipped driver makes a network call of its own.
    let networkCalls = 0
    const fetch: HttpFetch = async () => {
      networkCalls += 1
      throw new Error('no network call is expected')
    }
    const program = fakePrograms(
      JSON.stringify({
        supporting: ['r1', 'r2', 'r9'],
        contradicting: [],
        explanation: 'Two sources agree.',
        reasoning: 'Both [r1] and [r2] give that height.'
      })
    )
    const registry = createAdapterRegistry({
      config,
      credentials,
      fetch,
      claudeCli: {
        env: { PATH: 'C:\\fake', SystemRoot: 'C:\\Windows', CHECKFY_SEARCH_API_KEY: SEARCH_KEY },
        spawn: program.spawn,
        fileExists: (path) => path === CLI_EXE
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

    expect(['rated', 'not-enough-evidence']).toContain(result.status)
    expect(shapeOf(events)).toEqual(FULL_RUN)
    expect(findCheckResultProblems(result)).toEqual([])
    expect(networkCalls).toBe(0)

    // Two program starts, each in its own empty folder that is gone afterwards, and a third spawn that ends the search.
    const programs = program.starts.filter((start) => start.command !== KILLER_EXE)
    const killers = program.starts.filter((start) => start.command === KILLER_EXE)
    expect(programs).toHaveLength(2)
    expect(programs.map((start) => start.command)).toEqual([CLI_EXE, CLI_EXE])
    const [search, model] = programs
    expect(search.args).toEqual(expect.arrayContaining(['stream-json', '--tools', 'WebSearch']))
    expect(model.args).not.toContain('stream-json')
    expect(search.stdin.join('')).toContain(`Query: ${JSON.stringify(CLAIM_TEXT)}`)
    const folders = programs.map((start) => start.options.cwd)
    expect(typeof folders[0]).toBe('string')
    expect(folders[0]).not.toBe(folders[1])
    expect(programs.map((start) => start.cwdListing)).toEqual([[], []])
    expect(folders.map((folder) => existsSync(folder as string))).toEqual([false, false])
    // The search program was still open when its tool result arrived: the killer ended its process tree.
    expect(killers.map((start) => start.args)).toEqual([['/pid', String(SEARCH_PID), '/T', '/F']])
    expect(program.searchKills()).toBe(1)

    // The program gets the user's own environment (so its login is found), without any CHECKFY_ name.
    for (const start of programs) {
      expect(start.options.env).toMatchObject({ PATH: 'C:\\fake' })
      expect(Object.keys(start.options.env ?? {}).filter((name) => name.toUpperCase().startsWith('CHECKFY_'))).toEqual([])
      expect(JSON.stringify([start.command, start.args, start.options.env, start.stdin])).not.toContain(SEARCH_KEY)
    }

    // The citations are links the search tool returned, and the unknown id r9 was dropped.
    const fixtureUrls = new Set(goodFixtureUrls().map((url) => new URL(url).href))
    const cited = [...result.supporting, ...result.contradicting]
    expect(cited.length).toBeGreaterThan(0)
    for (const citation of cited) expect(fixtureUrls.has(new URL(citation.url).href)).toBe(true)
    expect(cited.map((citation) => citation.id)).not.toContain('r9')

    expect(JSON.stringify(events)).not.toContain(SEARCH_KEY)
    // The one log line is the dropped citation, in words that hold no id and no text of the model's.
    expect([...warn.mock.calls, ...error.mock.calls].flat().map(textOfCallArgument)).toEqual([
      'CHECKFY: dropped citations: unknown 1, duplicate 0, conflicting 0'
    ])
  })
})
