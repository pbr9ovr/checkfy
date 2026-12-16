import { AdapterError, type SearchAdapter, type SearchHit, type SearchOptions } from '../../check/adapters'
import type { SearchAuth, SearchProviderConfig } from '../config'
import { requestJson, type HttpFetch } from './http'

const INDEX_SEGMENT = /^\d+$/

function step(value: unknown, segment: string): unknown {
  if (Array.isArray(value)) {
    return INDEX_SEGMENT.test(segment) && Object.hasOwn(value, segment) ? (value[Number(segment)] as unknown) : undefined
  }
  if (typeof value === 'object' && value !== null && Object.hasOwn(value, segment)) {
    return (value as Record<string, unknown>)[segment]
  }
  return undefined
}

/**
 * Walks a dot path into a parsed answer. A numeric segment indexes an array. A missing step gives
 * `undefined`. Only own properties are read, so `constructor` or `__proto__` never reaches the prototype.
 */
export function getPath(value: unknown, path: string): unknown {
  if (path === '') return value
  let current = value
  for (const segment of path.split('.')) {
    current = step(current, segment)
    if (current === undefined) return undefined
  }
  return current
}

type Credential = { in: 'header' | 'query'; name: string; value: string }

function resolveCredential(auth: SearchAuth, apiKey: string | null): Credential | null {
  if (auth.in === 'none') return null
  if (apiKey === null) throw new Error('http-json: missing credential')
  if (auth.in === 'header') return { in: 'header', name: auth.name, value: auth.prefix + apiKey }
  return { in: 'query', name: auth.name, value: apiKey }
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * The one search driver. The provider is entirely `config`: a different search API needs only another
 * `providers.json` entry. Trimming, validation and id assignment are `normalizeSearchResults`' job.
 */
export function createHttpJsonSearchAdapter(
  config: SearchProviderConfig,
  deps: { apiKey: string | null; fetch: HttpFetch }
): SearchAdapter {
  const credential = resolveCredential(config.auth, deps.apiKey)

  return {
    providerId: config.id,
    async search(query: string, { signal, maxResults }: SearchOptions): Promise<SearchHit[]> {
      const count = Math.min(maxResults, config.maxResults)
      const headers: Record<string, string> = { accept: 'application/json' }
      if (config.method === 'POST') headers['content-type'] = 'application/json'
      if (credential?.in === 'header') headers[credential.name] = credential.value

      const url = new URL(config.endpoint)
      if (credential?.in === 'query') url.searchParams.set(credential.name, credential.value)

      let init: RequestInit & { signal: AbortSignal }
      if (config.method === 'GET') {
        url.searchParams.set(config.queryField, query)
        if (config.countField !== null) url.searchParams.set(config.countField, String(count))
        for (const [name, value] of Object.entries(config.staticParams)) url.searchParams.set(name, String(value))
        init = { method: 'GET', headers, signal }
      } else {
        const body: Record<string, unknown> = { ...config.staticParams, [config.queryField]: query }
        if (config.countField !== null) body[config.countField] = count
        init = { method: 'POST', headers, body: JSON.stringify(body), signal }
      }

      const json = await requestJson(deps.fetch, url.toString(), init)
      const list = getPath(json, config.resultsPath)
      if (list === undefined) return []
      if (!Array.isArray(list)) throw new AdapterError('bad-response', 'Search results not found in the answer')
      return list.map((item: unknown) => ({
        url: textOf(getPath(item, config.urlField)),
        title: textOf(getPath(item, config.titleField)),
        snippet: textOf(getPath(item, config.snippetField))
      }))
    }
  }
}
