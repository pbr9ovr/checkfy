import { describe, expect, it } from 'vitest'
import { AdapterError } from '../../check/adapters'
import type { SearchProviderConfig } from '../config'
import type { HttpFetch } from './http'
import { createHttpJsonSearchAdapter, getPath } from './http-json-search'

const KEY = 'SENTINEL-KEY-123456'

// The shipped providers.json entry: Brave Search, key in a header.
const BRAVE: SearchProviderConfig = {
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

// The documented shape of a Brave web search answer.
const BRAVE_ANSWER = {
  type: 'search',
  query: { original: 'water boils' },
  web: {
    type: 'search',
    results: [
      { title: 'Boiling point', url: 'https://example.org/boiling', description: 'Water boils at 100 C.' },
      { title: 'Steam', url: 'https://example.org/steam', description: 'Steam is water vapour.' }
    ]
  }
}

interface Call {
  url: string
  init: RequestInit
}

function recordingFetch(body: unknown = BRAVE_ANSWER): { fetch: HttpFetch; calls: Call[] } {
  const calls: Call[] = []
  const fetch: HttpFetch = async (url, init) => {
    calls.push({ url, init })
    return new Response(JSON.stringify(body), { status: 200 })
  }
  return { fetch, calls }
}

function options(maxResults = 8): { signal: AbortSignal; maxResults: number } {
  return { signal: new AbortController().signal, maxResults }
}

function headersOf(call: Call): Record<string, string> {
  return call.init.headers as Record<string, string>
}

describe('getPath', () => {
  const value = { web: { results: [{ highlights: ['first', 'second'] }] }, flat: 1, nothing: null }

  it('walks dot segments and indexes arrays by numeric segments', () => {
    expect(getPath(value, 'flat')).toBe(1)
    expect(getPath(value, 'web.results')).toBe(value.web.results)
    expect(getPath(value, 'web.results.0.highlights.1')).toBe('second')
    expect(getPath([['a'], ['b']], '1.0')).toBe('b')
  })

  it('gives undefined for a missing step', () => {
    expect(getPath(value, 'web.missing')).toBeUndefined()
    expect(getPath(value, 'web.results.5')).toBeUndefined()
    expect(getPath(value, 'web.results.first')).toBeUndefined()
    expect(getPath(value, 'nothing.deeper')).toBeUndefined()
    expect(getPath(value, 'flat.deeper')).toBeUndefined()
    expect(getPath('text', '0')).toBeUndefined()
    expect(getPath(undefined, 'a')).toBeUndefined()
  })

  it('never walks the prototype', () => {
    expect(getPath(value, '__proto__')).toBeUndefined()
    expect(getPath(value, 'constructor')).toBeUndefined()
    expect(getPath(value, 'web.constructor.name')).toBeUndefined()
    expect(getPath(value, 'web.results.length')).toBeUndefined()
    expect(getPath(value, 'web.results.constructor')).toBeUndefined()
    expect(getPath(JSON.parse('{"__proto__": {"x": 1}}'), '__proto__.x')).toBe(1)
  })

  it('treats a numeric segment on an object as a property name', () => {
    expect(getPath({ '0': 'zero' }, '0')).toBe('zero')
  })

  it('returns the value itself for an empty path', () => {
    expect(getPath(value, '')).toBe(value)
  })
})

describe('createHttpJsonSearchAdapter', () => {
  it('names itself after the config id', () => {
    const adapter = createHttpJsonSearchAdapter(BRAVE, { apiKey: KEY, fetch: recordingFetch().fetch })
    expect(adapter.providerId).toBe('checkfy-search')
  })

  it('GET puts query, count, static params and a query-param key in the URL', async () => {
    const config: SearchProviderConfig = {
      ...BRAVE,
      auth: { in: 'query', name: 'api_key' },
      staticParams: { text_decorations: false, safesearch: 'strict', offset: 0 }
    }
    const { fetch, calls } = recordingFetch()
    const adapter = createHttpJsonSearchAdapter(config, { apiKey: KEY, fetch })

    await adapter.search('Water boils & 100 °C?', options(5))

    expect(calls).toHaveLength(1)
    const url = new URL(calls[0].url)
    expect(`${url.origin}${url.pathname}`).toBe('https://api.search.brave.com/res/v1/web/search')
    expect(url.searchParams.get('q')).toBe('Water boils & 100 °C?')
    expect(url.searchParams.get('count')).toBe('5')
    expect(url.searchParams.get('text_decorations')).toBe('false')
    expect(url.searchParams.get('safesearch')).toBe('strict')
    expect(url.searchParams.get('offset')).toBe('0')
    expect(url.searchParams.get('api_key')).toBe(KEY)
    expect(calls[0].init.method).toBe('GET')
    expect('body' in calls[0].init).toBe(false)
    expect(headersOf(calls[0])).toEqual({ accept: 'application/json' })
  })

  it('GET omits the count when the config has no count field', async () => {
    const { fetch, calls } = recordingFetch()
    const adapter = createHttpJsonSearchAdapter({ ...BRAVE, countField: null }, { apiKey: KEY, fetch })
    await adapter.search('claim', options())
    expect(new URL(calls[0].url).searchParams.has('count')).toBe(false)
  })

  it('header auth sends name: prefix + key and keeps the key out of the URL', async () => {
    const { fetch, calls } = recordingFetch()
    const bare = createHttpJsonSearchAdapter(BRAVE, { apiKey: KEY, fetch })
    await bare.search('claim', options())
    expect(headersOf(calls[0])['X-Subscription-Token']).toBe(KEY)
    expect(calls[0].url).not.toContain(KEY)
    expect(headersOf(calls[0]).accept).toBe('application/json')

    const bearer = createHttpJsonSearchAdapter(
      { ...BRAVE, auth: { in: 'header', name: 'Authorization', prefix: 'Bearer ' } },
      { apiKey: KEY, fetch }
    )
    await bearer.search('claim', options())
    expect(headersOf(calls[1]).Authorization).toBe(`Bearer ${KEY}`)
    expect(calls[1].url).not.toContain(KEY)
  })

  it('POST sends a JSON body with static params, query and count', async () => {
    const config: SearchProviderConfig = {
      ...BRAVE,
      method: 'POST',
      endpoint: 'https://search.example.test/v2/search',
      queryField: 'query',
      countField: 'limit',
      auth: { in: 'query', name: 'key' },
      staticParams: { region: 'eu', safe: true, filters: { lang: ['en', 'pt'] } }
    }
    const { fetch, calls } = recordingFetch()
    const adapter = createHttpJsonSearchAdapter(config, { apiKey: KEY, fetch })

    await adapter.search('Water boils', options(3))

    expect(calls[0].init.method).toBe('POST')
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      region: 'eu',
      safe: true,
      filters: { lang: ['en', 'pt'] },
      query: 'Water boils',
      limit: 3
    })
    expect(headersOf(calls[0])).toEqual({ accept: 'application/json', 'content-type': 'application/json' })
    const url = new URL(calls[0].url)
    expect(url.searchParams.get('key')).toBe(KEY)
    expect(url.searchParams.has('query')).toBe(false)
    expect(calls[0].init.body).not.toContain(KEY)
  })

  it('POST omits the count when the config has no count field, and header auth keeps the key out of the URL', async () => {
    const config: SearchProviderConfig = {
      ...BRAVE,
      method: 'POST',
      countField: null,
      staticParams: {}
    }
    const { fetch, calls } = recordingFetch()
    await createHttpJsonSearchAdapter(config, { apiKey: KEY, fetch }).search('claim', options())
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ q: 'claim' })
    expect(calls[0].url).toBe('https://api.search.brave.com/res/v1/web/search')
    expect(headersOf(calls[0])['X-Subscription-Token']).toBe(KEY)
  })

  it('passes the caller signal to the request', async () => {
    const { fetch, calls } = recordingFetch()
    const controller = new AbortController()
    await createHttpJsonSearchAdapter(BRAVE, { apiKey: KEY, fetch }).search('claim', {
      signal: controller.signal,
      maxResults: 8
    })
    expect(calls[0].init.signal).toBe(controller.signal)
    expect(calls[0].init.redirect).toBe('error')
  })

  it('maps resultsPath and nested or indexed field paths', async () => {
    const answer = {
      data: {
        items: [
          { link: { href: 'https://example.org/a' }, meta: { name: 'A' }, highlights: ['First line', 'Second line'] },
          { link: { href: 'https://example.org/b' }, meta: { name: 'B' }, highlights: ['Only line'] }
        ]
      }
    }
    const config: SearchProviderConfig = {
      ...BRAVE,
      resultsPath: 'data.items',
      urlField: 'link.href',
      titleField: 'meta.name',
      snippetField: 'highlights.0'
    }
    const { fetch } = recordingFetch(answer)
    const hits = await createHttpJsonSearchAdapter(config, { apiKey: KEY, fetch }).search('claim', options())
    expect(hits).toEqual([
      { url: 'https://example.org/a', title: 'A', snippet: 'First line' },
      { url: 'https://example.org/b', title: 'B', snippet: 'Only line' }
    ])
  })

  it('maps the documented Brave answer', async () => {
    const { fetch } = recordingFetch()
    const hits = await createHttpJsonSearchAdapter(BRAVE, { apiKey: KEY, fetch }).search('water boils', options())
    expect(hits).toEqual([
      { url: 'https://example.org/boiling', title: 'Boiling point', snippet: 'Water boils at 100 C.' },
      { url: 'https://example.org/steam', title: 'Steam', snippet: 'Steam is water vapour.' }
    ])
  })

  it('a missing results path gives no hits; a non-array gives bad-response', async () => {
    const run = (body: unknown): Promise<unknown> =>
      createHttpJsonSearchAdapter(BRAVE, { apiKey: KEY, fetch: recordingFetch(body).fetch }).search('claim', options())

    await expect(run({ type: 'search' })).resolves.toEqual([])
    await expect(run({ web: {} })).resolves.toEqual([])
    await expect(run({ web: { results: [] } })).resolves.toEqual([])

    for (const body of [{ web: { results: 'none' } }, { web: { results: { a: 1 } } }, { web: { results: null } }]) {
      const error = await run(body).catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(AdapterError)
      expect((error as AdapterError).kind).toBe('bad-response')
      expect((error as AdapterError).message).toBe('Search results not found in the answer')
    }
  })

  it('count is the smaller of maxResults and config.maxResults', async () => {
    const { fetch, calls } = recordingFetch()
    const adapter = createHttpJsonSearchAdapter({ ...BRAVE, maxResults: 6 }, { apiKey: KEY, fetch })
    await adapter.search('claim', options(10))
    await adapter.search('claim', options(2))
    expect(new URL(calls[0].url).searchParams.get('count')).toBe('6')
    expect(new URL(calls[1].url).searchParams.get('count')).toBe('2')
  })

  it('auth none sends no credential', async () => {
    const { fetch, calls } = recordingFetch()
    const adapter = createHttpJsonSearchAdapter(
      { ...BRAVE, keyEnv: null, auth: { in: 'none' } },
      { apiKey: null, fetch }
    )
    await adapter.search('claim', options())
    expect(headersOf(calls[0])).toEqual({ accept: 'application/json' })
    expect([...new URL(calls[0].url).searchParams.keys()].sort()).toEqual(['count', 'q', 'text_decorations'])
  })

  it('creation without a needed key throws', () => {
    const { fetch } = recordingFetch()
    expect(() => createHttpJsonSearchAdapter(BRAVE, { apiKey: null, fetch })).toThrow('http-json: missing credential')
    expect(() =>
      createHttpJsonSearchAdapter({ ...BRAVE, auth: { in: 'query', name: 'key' } }, { apiKey: null, fetch })
    ).toThrow('http-json: missing credential')
  })

  it('a non-string field becomes an empty string', async () => {
    const answer = {
      web: {
        results: [
          { title: 42, url: null, description: { text: 'nested' } },
          { title: 'Kept', url: 'https://example.org/kept' },
          'not an object'
        ]
      }
    }
    const { fetch } = recordingFetch(answer)
    const hits = await createHttpJsonSearchAdapter(BRAVE, { apiKey: KEY, fetch }).search('claim', options())
    expect(hits).toEqual([
      { url: '', title: '', snippet: '' },
      { url: 'https://example.org/kept', title: 'Kept', snippet: '' },
      { url: '', title: '', snippet: '' }
    ])
  })

  it('does no trimming or validation: that is normalizeSearchResults', async () => {
    const answer = { web: { results: [{ title: '  Padded  ', url: 'not a url', description: '<strong>x</strong>' }] } }
    const hits = await createHttpJsonSearchAdapter(BRAVE, { apiKey: KEY, fetch: recordingFetch(answer).fetch }).search(
      'claim',
      options()
    )
    expect(hits).toEqual([{ url: 'not a url', title: '  Padded  ', snippet: '<strong>x</strong>' }])
  })

  it('a failing request keeps the key out of the error', async () => {
    const adapter = createHttpJsonSearchAdapter(
      { ...BRAVE, auth: { in: 'query', name: 'api_key' } },
      { apiKey: KEY, fetch: async () => new Response(`echo ${KEY}`, { status: 401 }) }
    )
    const error = await adapter.search('claim', options()).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(AdapterError)
    expect((error as AdapterError).kind).toBe('unauthorized')
    expect((error as AdapterError).message).not.toContain(KEY)
    expect((error as AdapterError).message).not.toContain('api_key')
  })
})
