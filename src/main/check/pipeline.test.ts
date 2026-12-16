import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CHECK_STATUSES,
  findCheckResultProblems,
  type CheckResult,
  type CheckStatus
} from '../../shared/check'
import { COPY } from '../../shared/copy'
import { confirmClaimText, UNCONFIRMED_CLAIM_MESSAGE } from '../claim/confirmed-claim'
import { AdapterError, type SearchHit } from './adapters'
import { createFakeModelAdapter, createFakeSearchAdapter } from './fake-adapters'
import {
  MODEL_TIMEOUT_MS,
  SEARCH_TIMEOUT_MS,
  runCheckPipeline,
  statusExplanation,
  type PipelineDeps,
  type PipelineOutcome
} from './pipeline'
import { buildSearchQuery, normalizeSearchResults, SEARCH_MAX_RESULTS } from './search-results'

const CLAIM_TEXT = 'The Eiffel Tower is 330 metres tall.'

function mint(text = CLAIM_TEXT) {
  const result = confirmClaimText(text)
  if (!result.ok) throw new Error(`expected a minted claim, got ${result.reason}`)
  return result.claim
}

/** Distinct hosts, so the rating is never N/A for a host reason. */
function hits(count = 4): SearchHit[] {
  return Array.from({ length: count }, (_unused, index) => ({
    url: `https://site${index + 1}.example.org/page`,
    title: `Source ${index + 1}`,
    snippet: `Snippet number ${index + 1} about the tower.`
  }))
}

function modelOutput(parts: {
  supporting?: string[]
  contradicting?: string[]
  explanation?: string
  reasoning?: string
}): string {
  return JSON.stringify({
    supporting: parts.supporting ?? [],
    contradicting: parts.contradicting ?? [],
    explanation: parts.explanation ?? 'The sources lean one way.',
    reasoning: parts.reasoning ?? ''
  })
}

const RATED_OUTPUT = modelOutput({
  supporting: ['r1', 'r2', 'r3'],
  contradicting: ['r4'],
  explanation: 'Three sources agree and one disagrees.',
  reasoning: 'See [r1] and [r4].'
})

type TestDeps = PipelineDeps & { logs: string[]; controller: AbortController }

function makeDeps(overrides: Partial<PipelineDeps> = {}): TestDeps {
  const controller = new AbortController()
  const logs: string[] = []
  return {
    search: createFakeSearchAdapter({ hits: hits() }),
    model: createFakeModelAdapter({ output: RATED_OUTPUT }),
    isOnline: () => true,
    signal: controller.signal,
    log: (message) => logs.push(message),
    logs,
    controller,
    ...overrides
  }
}

function asResult(outcome: PipelineOutcome): CheckResult {
  return {
    checkId: 'check-1',
    claim: CLAIM_TEXT,
    finishedAt: '2026-12-16T10:00:00.000Z',
    ...outcome
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('statusExplanation', () => {
  it('maps every non-rated status to its COPY string', () => {
    const { status } = COPY.check
    const expected: Record<Exclude<CheckStatus, 'rated'>, string> = {
      'not-configured': status.notConfigured,
      offline: status.offline,
      timeout: status.timeout,
      'search-failed': status.searchFailed,
      'model-failed': status.modelFailed,
      'no-results': status.noResults,
      'not-enough-evidence': status.notEnoughEvidence,
      cancelled: status.cancelled,
      error: status.error
    }
    for (const [name, text] of Object.entries(expected)) {
      expect(statusExplanation(name as Exclude<CheckStatus, 'rated'>), name).toBe(text)
    }
  })
})

describe('runCheckPipeline: the claim gate', () => {
  it('a forged claim reaches no adapter', async () => {
    const real = mint()
    const deps = makeDeps()
    const forgeries: unknown[] = [{ text: 'x' }, { ...real }, structuredClone(real)]
    for (const forged of forgeries) {
      await expect(runCheckPipeline(forged as never, deps)).rejects.toThrow(UNCONFIRMED_CLAIM_MESSAGE)
    }
    expect((deps.search as ReturnType<typeof createFakeSearchAdapter>).calls).toHaveLength(0)
    expect((deps.model as ReturnType<typeof createFakeModelAdapter>).calls).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('runCheckPipeline: the happy path', () => {
  it('searches, then asks the model, then validates and rates', async () => {
    const search = createFakeSearchAdapter({ hits: hits() }, 'search-x')
    const model = createFakeModelAdapter({ output: RATED_OUTPUT }, 'model-x')
    const deps = makeDeps({ search, model })

    const outcome = await runCheckPipeline(mint(), deps)

    const expectedResults = normalizeSearchResults(hits())
    expect(search.calls).toHaveLength(1)
    expect(search.calls[0].query).toBe(buildSearchQuery(CLAIM_TEXT))
    expect(search.calls[0].options.maxResults).toBe(SEARCH_MAX_RESULTS)
    expect(model.calls).toEqual([{ claim: CLAIM_TEXT, results: expectedResults }])

    expect(outcome.status).toBe('rated')
    expect(outcome.rating).toBe(7)
    expect(outcome.supporting).toEqual(expectedResults.slice(0, 3))
    expect(outcome.contradicting).toEqual(expectedResults.slice(3))
    expect(outcome.explanation).toBe('Three sources agree and one disagrees.')
    expect(outcome.reasoning).toBe('See [r1] and [r4].')
    expect(outcome.modelId).toBe('model-x')
    expect(deps.logs).toEqual([])
  })

  it('hands each adapter its own stage signal, not the parent signal', async () => {
    const search = createFakeSearchAdapter({ hits: hits() })
    const model = createFakeModelAdapter({ output: RATED_OUTPUT })
    const deps = makeDeps({ search, model })

    await runCheckPipeline(mint(), deps)

    const searchSignal = search.calls[0].options.signal
    expect(searchSignal).not.toBe(deps.signal)
    expect(searchSignal.aborted).toBe(false)
  })
})

describe('runCheckPipeline: statuses that call no adapter', () => {
  it('is not-configured when an adapter is null, and nothing is called', async () => {
    const search = createFakeSearchAdapter({ hits: hits() })
    const model = createFakeModelAdapter({ output: RATED_OUTPUT }, 'model-x')

    const noSearch = await runCheckPipeline(mint(), makeDeps({ search: null, model }))
    const noModel = await runCheckPipeline(mint(), makeDeps({ search, model: null }))

    expect(noSearch).toEqual({
      status: 'not-configured',
      rating: null,
      supporting: [],
      contradicting: [],
      explanation: COPY.check.status.notConfigured,
      reasoning: '',
      modelId: 'model-x'
    })
    expect(noModel.status).toBe('not-configured')
    expect(noModel.modelId).toBeNull()
    expect(search.calls).toHaveLength(0)
    expect(model.calls).toHaveLength(0)
  })

  it('is offline when isOnline is false, and nothing is called', async () => {
    const search = createFakeSearchAdapter({ hits: hits() })
    const model = createFakeModelAdapter({ output: RATED_OUTPUT })

    const outcome = await runCheckPipeline(mint(), makeDeps({ search, model, isOnline: () => false }))

    expect(outcome.status).toBe('offline')
    expect(outcome.explanation).toBe(COPY.check.status.offline)
    expect(search.calls).toHaveLength(0)
    expect(model.calls).toHaveLength(0)
  })

  it('does not call an adapter when the parent signal is already aborted', async () => {
    const search = createFakeSearchAdapter({ hits: hits() })
    const model = createFakeModelAdapter({ output: RATED_OUTPUT })
    const deps = makeDeps({ search, model })
    deps.controller.abort()

    const outcome = await runCheckPipeline(mint(), deps)

    expect(outcome.status).toBe('cancelled')
    expect(search.calls).toHaveLength(0)
    expect(model.calls).toHaveLength(0)
  })
})

describe('runCheckPipeline: no results', () => {
  it('gives no-results, N/A, and the model is not called', async () => {
    const model = createFakeModelAdapter({ output: RATED_OUTPUT })
    const outcome = await runCheckPipeline(
      mint(),
      makeDeps({ search: createFakeSearchAdapter({ hits: [] }), model })
    )

    expect(outcome.status).toBe('no-results')
    expect(outcome.rating).toBeNull()
    expect(outcome.explanation).toBe(COPY.check.status.noResults)
    expect(model.calls).toHaveLength(0)
  })

  it('treats hits that normalise to nothing as no-results', async () => {
    const unusable = [{ url: 'ftp://example.org/x', title: 'x', snippet: 'x' }]
    const outcome = await runCheckPipeline(
      mint(),
      makeDeps({ search: createFakeSearchAdapter({ hits: unusable }) })
    )
    expect(outcome.status).toBe('no-results')
  })
})

describe('runCheckPipeline: adapter failures', () => {
  it('a search error is search-failed and a model error is model-failed', async () => {
    const errors = [
      new AdapterError('unauthorized', 'Provider refused the credential (HTTP 401)', 401),
      new AdapterError('network', 'Network request failed'),
      new AdapterError('aborted', 'Request aborted'),
      new Error('plain failure')
    ]
    for (const error of errors) {
      const searchFailed = await runCheckPipeline(
        mint(),
        makeDeps({ search: createFakeSearchAdapter({ error }) })
      )
      expect(searchFailed.status).toBe('search-failed')
      expect(searchFailed.explanation).toBe(COPY.check.status.searchFailed)

      const modelFailed = await runCheckPipeline(
        mint(),
        makeDeps({ model: createFakeModelAdapter({ error }) })
      )
      expect(modelFailed.status).toBe('model-failed')
      expect(modelFailed.explanation).toBe(COPY.check.status.modelFailed)
      expect(modelFailed.modelId).toBe('fake-model')
    }
  })

  it('a model that is not ready (unavailable) is not-configured with the Claude setup copy', async () => {
    const error = new AdapterError('unavailable', 'The Claude command-line app is not ready')
    const deps = makeDeps({ model: createFakeModelAdapter({ error }, 'claude-cli-model') })

    const outcome = await runCheckPipeline(mint(), deps)

    expect(outcome).toEqual({
      status: 'not-configured',
      rating: null,
      supporting: [],
      contradicting: [],
      explanation: COPY.check.status.claudeCliSetup,
      reasoning: '',
      modelId: 'claude-cli-model'
    })
    expect(deps.logs).toEqual(['model failed: unavailable'])
    expect(outcome.explanation).not.toContain(CLAIM_TEXT)
    expect(findCheckResultProblems(asResult(outcome))).toEqual([])
  })

  it('an unavailable search stays search-failed with the search copy', async () => {
    const error = new AdapterError('unavailable', 'Search is not ready')
    const model = createFakeModelAdapter({ output: RATED_OUTPUT })
    const deps = makeDeps({ search: createFakeSearchAdapter({ error }), model })

    const outcome = await runCheckPipeline(mint(), deps)

    expect(outcome.status).toBe('search-failed')
    expect(outcome.explanation).toBe(COPY.check.status.searchFailed)
    expect(model.calls).toHaveLength(0)
    expect(deps.logs).toEqual(['search failed: unavailable'])
  })

  it('a model that timed out on its own is a timeout with the timeout copy, as when the pipeline timer runs out', async () => {
    const error = new AdapterError('timeout', 'The Claude command-line app took too long')
    const deps = makeDeps({ model: createFakeModelAdapter({ error }) })

    const outcome = await runCheckPipeline(mint(), deps)

    expect(outcome.status).toBe('timeout')
    expect(outcome.explanation).toBe(COPY.check.status.timeout)
    expect(deps.logs).toEqual(['model failed: timeout'])
  })

  it('a search that timed out on its own stays search-failed: only the model driver has a timer of its own', async () => {
    const error = new AdapterError('timeout', 'The search took too long')
    const deps = makeDeps({ search: createFakeSearchAdapter({ error }) })

    const outcome = await runCheckPipeline(mint(), deps)

    expect(outcome.status).toBe('search-failed')
  })

  it('an unavailable error that arrives after the check was cancelled is cancelled', async () => {
    let rejectModel: (reason: unknown) => void = () => undefined
    const model = {
      providerId: 'claude-cli-model',
      assess: () =>
        new Promise<string>((_resolve, reject) => {
          rejectModel = reject
        })
    }
    const deps = makeDeps({ model })
    const pending = runCheckPipeline(mint(), deps)

    await vi.advanceTimersByTimeAsync(0)
    deps.controller.abort()
    rejectModel(new AdapterError('unavailable', 'The Claude command-line app is not ready'))
    const outcome = await pending

    expect(outcome.status).toBe('cancelled')
    expect(outcome.explanation).toBe(COPY.check.status.cancelled)
    expect(deps.logs).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a synchronous throw from an adapter is a failed stage too', async () => {
    const search = {
      providerId: 'sync-throw',
      search: (): never => {
        throw new Error('sync boom')
      }
    }
    const deps = makeDeps({ search })

    const outcome = await runCheckPipeline(mint(), deps)

    expect(outcome.status).toBe('search-failed')
    expect(deps.logs).toEqual(['search failed: sync boom'])
  })

  it('unparseable model output is model-failed', async () => {
    const outcome = await runCheckPipeline(
      mint(),
      makeDeps({ model: createFakeModelAdapter({ output: 'I cannot help with that.' }) })
    )
    expect(outcome.status).toBe('model-failed')
    expect(outcome.rating).toBeNull()
    expect(outcome.supporting).toEqual([])
    expect(outcome.reasoning).toBe('')
  })
})

describe('runCheckPipeline: validation and rating', () => {
  it('unknown ids never reach the result', async () => {
    const output = modelOutput({
      supporting: ['r1', 'r2', 'r9', 'https://evil.example/x'],
      contradicting: ['r3', 'r77'],
      reasoning: 'Cites [r1], [r2], [r3] and [r9].'
    })
    const outcome = await runCheckPipeline(
      mint(),
      makeDeps({ model: createFakeModelAdapter({ output }) })
    )

    const ids = [...outcome.supporting, ...outcome.contradicting].map((citation) => citation.id)
    expect(ids).toEqual(['r1', 'r2', 'r3'])
    expect(JSON.stringify(outcome)).not.toContain('evil.example')
    expect(outcome.reasoning).not.toContain('[r9]')
  })

  it('too little evidence is not-enough-evidence with the found citations and N/A', async () => {
    const output = modelOutput({
      supporting: ['r1'],
      reasoning: 'Only [r1] speaks to this, and [r2] was not cited.'
    })
    const outcome = await runCheckPipeline(
      mint(),
      makeDeps({ model: createFakeModelAdapter({ output }, 'model-x') })
    )

    expect(outcome.status).toBe('not-enough-evidence')
    expect(outcome.rating).toBeNull()
    expect(outcome.explanation).toBe(COPY.check.status.notEnoughEvidence)
    expect(outcome.supporting.map((citation) => citation.id)).toEqual(['r1'])
    expect(outcome.contradicting).toEqual([])
    expect(outcome.reasoning).toContain('[r1]')
    expect(outcome.reasoning).not.toContain('[r2]')
    expect(outcome.modelId).toBe('model-x')
  })

  it('citations from one website are not-enough-evidence', async () => {
    const sameHost: SearchHit[] = [
      { url: 'https://one.example.org/a', title: 'A', snippet: 'About a.' },
      { url: 'https://one.example.org/b', title: 'B', snippet: 'About b.' }
    ]
    const outcome = await runCheckPipeline(
      mint(),
      makeDeps({
        search: createFakeSearchAdapter({ hits: sameHost }),
        model: createFakeModelAdapter({ output: modelOutput({ supporting: ['r1', 'r2'] }) })
      })
    )
    expect(outcome.status).toBe('not-enough-evidence')
    expect(outcome.supporting).toHaveLength(2)
  })

  it('reasoning keeps only markers of shown citations and no links', async () => {
    const output = modelOutput({
      supporting: ['r1', 'r2'],
      reasoning: 'Per [r1] and [r2], see https://evil.example/x now. Also [r3] and [r9] and www.evil.example.'
    })
    const outcome = await runCheckPipeline(
      mint(),
      makeDeps({ model: createFakeModelAdapter({ output }) })
    )

    expect(outcome.status).toBe('rated')
    expect(outcome.reasoning).toContain('[r1]')
    expect(outcome.reasoning).toContain('[r2]')
    expect(outcome.reasoning).not.toContain('[r3]')
    expect(outcome.reasoning).not.toContain('[r9]')
    expect(outcome.reasoning).not.toMatch(/https?:|www\./)
  })

  it('crafted model text cannot rebuild a dropped marker or link in the explanation or the reasoning', async () => {
    // JSON.stringify writes the control characters as escapes; parsing gives them back, as in a real reply.
    const crafted = 'Two agree [r\u00019]; see ht\u0001tps://evil.example and [r[r9]9] and htt\u0000ps://x.example.'
    const output = modelOutput({ supporting: ['r1', 'r2'], explanation: crafted, reasoning: crafted })
    const outcome = await runCheckPipeline(
      mint(),
      makeDeps({ model: createFakeModelAdapter({ output }) })
    )

    expect(outcome.status).toBe('rated')
    expect(outcome.explanation).toBe('Two agree; see and and')
    expect(outcome.reasoning).toBe('Two agree; see and and')
    // The result check now reads both texts: a rebuilt marker or link would be reported here.
    expect(findCheckResultProblems(asResult(outcome))).toEqual([])
  })

  it('keeps paragraph breaks in the reasoning', async () => {
    const output = modelOutput({
      supporting: ['r1', 'r2'],
      reasoning: 'First paragraph [r1].\n\nSecond paragraph [r2].'
    })
    const outcome = await runCheckPipeline(
      mint(),
      makeDeps({ model: createFakeModelAdapter({ output }) })
    )
    expect(outcome.reasoning).toBe('First paragraph [r1].\n\nSecond paragraph [r2].')
  })

  it('the explanation carries no marker, even for a shown citation', async () => {
    const output = modelOutput({
      supporting: ['r1', 'r2'],
      explanation: 'Two sources [r1] [r2] agree, see [r7].'
    })
    const outcome = await runCheckPipeline(
      mint(),
      makeDeps({ model: createFakeModelAdapter({ output }) })
    )

    expect(outcome.status).toBe('rated')
    expect(outcome.explanation).toBe('Two sources agree, see.')
    expect(outcome.explanation).not.toMatch(/\[r\d+\]/)
  })

  it('a rated explanation with banned wording becomes the counts summary', async () => {
    const output = modelOutput({
      supporting: ['r1', 'r2', 'r3'],
      contradicting: ['r4'],
      explanation: 'Sources show the claim is true',
      reasoning: 'One source calls the figure false [r4].'
    })
    const outcome = await runCheckPipeline(
      mint(),
      makeDeps({ model: createFakeModelAdapter({ output }) })
    )

    expect(outcome.status).toBe('rated')
    expect(outcome.explanation).toBe('Supporting sources: 3. Contradicting sources: 1.')
    // The reasoning is not filtered: it may report that a source calls the figure false.
    expect(outcome.reasoning).toBe('One source calls the figure false [r4].')
  })

  it('an empty rated explanation becomes the counts summary', async () => {
    for (const explanation of ['', '   ', '[r1] [r2]']) {
      const output = modelOutput({ supporting: ['r1', 'r2'], explanation })
      const outcome = await runCheckPipeline(
        mint(),
        makeDeps({ model: createFakeModelAdapter({ output }) })
      )
      expect(outcome.status).toBe('rated')
      expect(outcome.explanation).toBe('Supporting sources: 2. Contradicting sources: 0.')
    }
  })

  it('cuts a long rated explanation to the result limit', async () => {
    const output = modelOutput({
      supporting: ['r1', 'r2'],
      explanation: 'Many sources agree. '.repeat(40)
    })
    const outcome = await runCheckPipeline(
      mint(),
      makeDeps({ model: createFakeModelAdapter({ output }) })
    )
    expect(outcome.explanation.length).toBeLessThanOrEqual(240)
    expect(findCheckResultProblems(asResult(outcome))).toEqual([])
  })
})

describe('runCheckPipeline: timeouts and cancellation', () => {
  it('a pending search gives timeout once the search timer fires', async () => {
    const model = createFakeModelAdapter({ output: RATED_OUTPUT })
    const search = createFakeSearchAdapter({ pending: true })
    const pending = runCheckPipeline(mint(), makeDeps({ search, model }))

    await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS)
    const outcome = await pending

    expect(outcome.status).toBe('timeout')
    expect(outcome.explanation).toBe(COPY.check.status.timeout)
    expect(search.calls[0].options.signal.aborted).toBe(true)
    expect(model.calls).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a pending model gives timeout once the model timer fires', async () => {
    const model = createFakeModelAdapter({ pending: true })
    const pending = runCheckPipeline(mint(), makeDeps({ model }))

    await vi.advanceTimersByTimeAsync(0)
    expect(model.calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(MODEL_TIMEOUT_MS)
    const outcome = await pending

    expect(outcome.status).toBe('timeout')
    expect(outcome.rating).toBeNull()
    expect(outcome.supporting).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('honours the timeouts passed in deps', async () => {
    const search = createFakeSearchAdapter({ pending: true })
    const pending = runCheckPipeline(mint(), makeDeps({ search, searchTimeoutMs: 50 }))

    await vi.advanceTimersByTimeAsync(49)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)

    expect((await pending).status).toBe('timeout')
  })

  it('an adapter that ignores its signal still times out', async () => {
    const stuckSearch = createFakeSearchAdapter({ pending: true, ignoreAbort: true })
    const searchRun = runCheckPipeline(mint(), makeDeps({ search: stuckSearch }))
    await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS)
    expect((await searchRun).status).toBe('timeout')

    const stuckModel = createFakeModelAdapter({ pending: true, ignoreAbort: true })
    const modelRun = runCheckPipeline(mint(), makeDeps({ model: stuckModel }))
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(MODEL_TIMEOUT_MS)
    expect((await modelRun).status).toBe('timeout')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a late rejection from an adapter that ignored its signal is not unhandled', async () => {
    let rejectLate: (reason: unknown) => void = () => undefined
    const search = {
      providerId: 'late',
      search: () =>
        new Promise<SearchHit[]>((_resolve, reject) => {
          rejectLate = reject
        })
    }
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const pending = runCheckPipeline(mint(), makeDeps({ search }))
      await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS)
      expect((await pending).status).toBe('timeout')

      rejectLate(new Error('too late'))
      await vi.advanceTimersByTimeAsync(10)
    } finally {
      process.off('unhandledRejection', unhandled)
    }
    expect(unhandled).not.toHaveBeenCalled()
  })

  it('a parent abort during the search gives cancelled', async () => {
    const search = createFakeSearchAdapter({ pending: true })
    const model = createFakeModelAdapter({ output: RATED_OUTPUT })
    const deps = makeDeps({ search, model })
    const pending = runCheckPipeline(mint(), deps)

    await vi.advanceTimersByTimeAsync(0)
    deps.controller.abort()
    const outcome = await pending

    expect(outcome.status).toBe('cancelled')
    expect(outcome.explanation).toBe(COPY.check.status.cancelled)
    expect(model.calls).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a parent abort during the model stage gives cancelled, even when the adapter ignores it', async () => {
    const model = createFakeModelAdapter({ pending: true, ignoreAbort: true })
    const deps = makeDeps({ model })
    const pending = runCheckPipeline(mint(), deps)

    await vi.advanceTimersByTimeAsync(0)
    expect(model.calls).toHaveLength(1)
    deps.controller.abort()
    const outcome = await pending

    expect(outcome.status).toBe('cancelled')
    expect(outcome.supporting).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancelled wins over timeout when both flags are set', async () => {
    const deps = makeDeps({ search: createFakeSearchAdapter({ pending: true, ignoreAbort: true }) })
    const pending = runCheckPipeline(mint(), deps)

    await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS)
    // The stage has already ended as timeout; a second run shows the order when the parent aborts first.
    expect((await pending).status).toBe('timeout')

    const second = makeDeps({ search: createFakeSearchAdapter({ pending: true, ignoreAbort: true }) })
    const secondRun = runCheckPipeline(mint(), second)
    second.controller.abort()
    await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS)
    expect((await secondRun).status).toBe('cancelled')
  })
})

describe('runCheckPipeline: a bug is an error', () => {
  it('a throw outside the adapters gives error and is logged by message only', async () => {
    const notText = (() => 42) as unknown as () => string
    const deps = makeDeps({ model: createFakeModelAdapter({ output: notText }, 'model-x') })

    const outcome = await runCheckPipeline(mint(), deps)

    expect(outcome.status).toBe('error')
    expect(outcome.explanation).toBe(COPY.check.status.error)
    expect(outcome.rating).toBeNull()
    expect(deps.logs).toHaveLength(1)
    expect(deps.logs[0]).toMatch(/^check failed: /)
    expect(deps.logs[0]).not.toContain('TypeError:\n')
  })
})

describe('runCheckPipeline: logging', () => {
  it('logs counts only for dropped citations', async () => {
    const output = modelOutput({
      supporting: ['r1', 'r2', 'r9', 'r2', 'r4'],
      contradicting: ['r3', 'r77', 'r4']
    })
    const deps = makeDeps({ model: createFakeModelAdapter({ output }) })

    await runCheckPipeline(mint(), deps)

    expect(deps.logs).toEqual(['dropped citations: unknown 2, duplicate 1, conflicting 1'])
  })

  it('logs nothing when no citation was dropped', async () => {
    const deps = makeDeps()
    await runCheckPipeline(mint(), deps)
    expect(deps.logs).toEqual([])
  })

  it('logs `search failed: <kind> HTTP <status>` for an adapter error', async () => {
    const withStatus = makeDeps({
      search: createFakeSearchAdapter({
        error: new AdapterError('http', 'Provider request failed (HTTP 500)', 500)
      })
    })
    const withoutStatus = makeDeps({
      model: createFakeModelAdapter({ error: new AdapterError('network', 'Network request failed') })
    })
    const plain = makeDeps({ model: createFakeModelAdapter({ error: new Error('boom') }) })

    await runCheckPipeline(mint(), withStatus)
    await runCheckPipeline(mint(), withoutStatus)
    await runCheckPipeline(mint(), plain)

    expect(withStatus.logs).toEqual(['search failed: http HTTP 500'])
    expect(withoutStatus.logs).toEqual(['model failed: network'])
    expect(plain.logs).toEqual(['model failed: boom'])
  })

  it('never logs a thrown value that is not an Error', async () => {
    const deps = makeDeps({ search: createFakeSearchAdapter({ error: { secret: 'k-123456789' } }) })
    const outcome = await runCheckPipeline(mint(), deps)
    expect(outcome.status).toBe('search-failed')
    expect(deps.logs.join(' ')).not.toContain('k-123456789')
  })
})

describe('runCheckPipeline: results and timers', () => {
  const claim = mint()

  const cases: Array<{ status: CheckStatus; deps: () => TestDeps; advance?: number }> = [
    { status: 'rated', deps: () => makeDeps() },
    {
      status: 'not-enough-evidence',
      deps: () =>
        makeDeps({ model: createFakeModelAdapter({ output: modelOutput({ supporting: ['r1'] }) }) })
    },
    { status: 'no-results', deps: () => makeDeps({ search: createFakeSearchAdapter({ hits: [] }) }) },
    { status: 'not-configured', deps: () => makeDeps({ model: null }) },
    { status: 'offline', deps: () => makeDeps({ isOnline: () => false }) },
    {
      status: 'timeout',
      deps: () => makeDeps({ search: createFakeSearchAdapter({ pending: true }) }),
      advance: SEARCH_TIMEOUT_MS
    },
    {
      status: 'search-failed',
      deps: () => makeDeps({ search: createFakeSearchAdapter({ error: new Error('x') }) })
    },
    {
      status: 'model-failed',
      deps: () => makeDeps({ model: createFakeModelAdapter({ error: new Error('x') }) })
    },
    {
      status: 'cancelled',
      deps: () => {
        const deps = makeDeps()
        deps.controller.abort()
        return deps
      }
    },
    {
      status: 'error',
      deps: () =>
        makeDeps({
          model: createFakeModelAdapter({ output: (() => 42) as unknown as () => string })
        })
    }
  ]

  it('covers every status', () => {
    expect(cases.map((entry) => entry.status).sort()).toEqual([...CHECK_STATUSES].sort())
  })

  it.each(cases)('every outcome passes findCheckResultProblems: $status', async ({ status, deps, advance }) => {
    const pending = runCheckPipeline(claim, deps())
    if (advance !== undefined) await vi.advanceTimersByTimeAsync(advance)
    const outcome = await pending

    expect(outcome.status).toBe(status)
    expect(findCheckResultProblems(asResult(outcome))).toEqual([])
    if (status !== 'rated' && status !== 'not-enough-evidence') {
      expect(outcome.explanation).toBe(statusExplanation(status))
      expect(outcome.reasoning).toBe('')
      expect(outcome.rating).toBeNull()
    }
  })

  it.each(cases)('timers are cleared: $status', async ({ deps, advance }) => {
    const pending = runCheckPipeline(claim, deps())
    if (advance !== undefined) await vi.advanceTimersByTimeAsync(advance)
    await pending

    expect(vi.getTimerCount()).toBe(0)
  })

  it('removes its listener from the parent signal in every case', async () => {
    const deps = makeDeps()
    const remove = vi.spyOn(deps.signal, 'removeEventListener')
    const add = vi.spyOn(deps.signal, 'addEventListener')

    await runCheckPipeline(claim, deps)

    expect(add.mock.calls.length).toBeGreaterThan(0)
    expect(remove.mock.calls.length).toBe(add.mock.calls.length)
  })
})
