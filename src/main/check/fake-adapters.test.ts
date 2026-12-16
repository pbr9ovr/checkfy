import { describe, expect, it } from 'vitest'
import type { SearchResult } from '../../shared/check'
import { AdapterError } from './adapters'
import type { AssessmentRequest, SearchHit } from './adapters'
import { createFakeModelAdapter, createFakeSearchAdapter } from './fake-adapters'

const hits: SearchHit[] = [{ url: 'https://example.org/a', title: 'A', snippet: 'First' }]
const results: SearchResult[] = [
  { id: 'r1', url: 'https://example.org/a', title: 'A', snippet: 'First' }
]
const request: AssessmentRequest = { claim: 'The moon is rock', results }

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5))

describe('AdapterError', () => {
  it('carries its kind and status and is an Error named AdapterError', () => {
    const withStatus = new AdapterError('http', 'Search failed', 503)
    expect(withStatus.kind).toBe('http')
    expect(withStatus.status).toBe(503)
    expect(withStatus.message).toBe('Search failed')
    expect(withStatus.name).toBe('AdapterError')
    expect(withStatus).toBeInstanceOf(Error)
    expect(withStatus).toBeInstanceOf(AdapterError)

    const withoutStatus = new AdapterError('network', 'Network error')
    expect(withoutStatus.kind).toBe('network')
    expect(withoutStatus.status).toBeNull()
  })
})

describe('createFakeSearchAdapter', () => {
  it('records calls and resolves to its hits', async () => {
    const adapter = createFakeSearchAdapter({ hits })
    const options = { signal: new AbortController().signal, maxResults: 5 }
    expect(adapter.providerId).toBe('fake-search')
    await expect(adapter.search('moon', options)).resolves.toBe(hits)
    expect(adapter.calls).toEqual([{ query: 'moon', options }])
    expect(adapter.calls[0].options).toBe(options)
  })

  it('takes a provider id', () => {
    expect(createFakeSearchAdapter({ hits }, 'brave').providerId).toBe('brave')
  })

  it('sets withoutSnippets only when the option asks for it', () => {
    expect('withoutSnippets' in createFakeSearchAdapter({ hits })).toBe(false)
    expect('withoutSnippets' in createFakeSearchAdapter({ hits }, 'brave', {})).toBe(false)
    expect('withoutSnippets' in createFakeSearchAdapter({ hits }, 'brave', { withoutSnippets: false })).toBe(false)
    expect(createFakeSearchAdapter({ hits }, 'claude-cli', { withoutSnippets: true }).withoutSnippets).toBe(true)
  })

  it('rejects with the given error and still records the call', async () => {
    const failure = new AdapterError('rate-limited', 'Rate limited', 429)
    const adapter = createFakeSearchAdapter({ error: failure })
    const options = { signal: new AbortController().signal, maxResults: 3 }
    await expect(adapter.search('moon', options)).rejects.toBe(failure)
    expect(adapter.calls).toHaveLength(1)
    expect(adapter.calls[0].query).toBe('moon')
  })

  it('a pending fake rejects aborted on abort and an ignoreAbort fake never settles', async () => {
    const pending = createFakeSearchAdapter({ pending: true })
    const controller = new AbortController()
    const waiting = pending.search('moon', { signal: controller.signal, maxResults: 5 })
    const outcome = waiting.then(
      () => 'resolved',
      (error: unknown) => error
    )
    expect(pending.calls).toHaveLength(1)
    controller.abort()
    const error = await outcome
    expect(error).toBeInstanceOf(AdapterError)
    expect((error as AdapterError).kind).toBe('aborted')

    const stuck = createFakeSearchAdapter({ pending: true, ignoreAbort: true })
    const stuckController = new AbortController()
    let settled = false
    void stuck
      .search('moon', { signal: stuckController.signal, maxResults: 5 })
      .then(
        () => (settled = true),
        () => (settled = true)
      )
    stuckController.abort()
    await tick()
    expect(settled).toBe(false)
    expect(stuck.calls).toHaveLength(1)
  })

  it('a pending fake whose signal is already aborted rejects at once', async () => {
    const adapter = createFakeSearchAdapter({ pending: true })
    const controller = new AbortController()
    controller.abort()
    await expect(
      adapter.search('moon', { signal: controller.signal, maxResults: 5 })
    ).rejects.toMatchObject({ name: 'AdapterError', kind: 'aborted' })
  })
})

describe('createFakeModelAdapter', () => {
  it('records calls and resolves to the output string or the function result', async () => {
    const options = { signal: new AbortController().signal }
    const fixed = createFakeModelAdapter({ output: '{"supporting":[]}' })
    expect(fixed.providerId).toBe('fake-model')
    await expect(fixed.assess(request, options)).resolves.toBe('{"supporting":[]}')
    expect(fixed.calls).toEqual([request])

    const computed = createFakeModelAdapter(
      { output: (given) => `claim:${given.claim}:${given.results.length}` },
      'claude'
    )
    expect(computed.providerId).toBe('claude')
    await expect(computed.assess(request, options)).resolves.toBe('claim:The moon is rock:1')
    expect(computed.calls[0]).toBe(request)
  })

  it('rejects with the given error and still records the call', async () => {
    const failure = new AdapterError('refused', 'Model refused')
    const adapter = createFakeModelAdapter({ error: failure })
    await expect(
      adapter.assess(request, { signal: new AbortController().signal })
    ).rejects.toBe(failure)
    expect(adapter.calls).toEqual([request])
  })

  it('a pending fake rejects aborted on abort and an ignoreAbort fake never settles', async () => {
    const pending = createFakeModelAdapter({ pending: true })
    const controller = new AbortController()
    const outcome = pending.assess(request, { signal: controller.signal }).then(
      () => 'resolved',
      (error: unknown) => error
    )
    expect(pending.calls).toHaveLength(1)
    controller.abort()
    const error = await outcome
    expect(error).toBeInstanceOf(AdapterError)
    expect((error as AdapterError).kind).toBe('aborted')

    const stuck = createFakeModelAdapter({ pending: true, ignoreAbort: true })
    const stuckController = new AbortController()
    let settled = false
    void stuck.assess(request, { signal: stuckController.signal }).then(
      () => (settled = true),
      () => (settled = true)
    )
    stuckController.abort()
    await tick()
    expect(settled).toBe(false)
    expect(stuck.calls).toHaveLength(1)
  })

  it('a pending fake whose signal is already aborted rejects at once', async () => {
    const adapter = createFakeModelAdapter({ pending: true })
    const controller = new AbortController()
    controller.abort()
    await expect(adapter.assess(request, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AdapterError',
      kind: 'aborted'
    })
  })
})
