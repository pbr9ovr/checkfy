import { describe, expect, it } from 'vitest'
import { CHECKFY_DEFAULT_MODEL_ID } from '../../shared/check'
import { loadProvidersConfig, type ProvidersConfig } from './config'
import { createCredentialSource } from './credentials'
import type { HttpFetch } from './drivers/http'
import providersJson from './providers.json'
import { createAdapterRegistry } from './registry'

const SEARCH_KEY = 'SEARCH-SECRET-123456'
const MODEL_KEY = 'MODEL-SECRET-654321'
const NAMES = ['CHECKFY_SEARCH_API_KEY', 'CHECKFY_DEFAULT_MODEL_API_KEY']

interface Call {
  url: string
  init: RequestInit
}

function recordingFetch(): { fetch: HttpFetch; calls: Call[] } {
  const calls: Call[] = []
  const fetch: HttpFetch = async (url, init) => {
    calls.push({ url, init })
    return new Response(JSON.stringify({ web: { results: [] } }), { status: 200 })
  }
  return { fetch, calls }
}

function shippedConfig(): ProvidersConfig {
  const config = loadProvidersConfig(providersJson, () => undefined)
  if (config === null) throw new Error('the shipped providers.json must parse')
  return config
}

function searchOptions(): { signal: AbortSignal; maxResults: number } {
  return { signal: new AbortController().signal, maxResults: 3 }
}

function collectWarnings(): { warn: (message: string) => void; warnings: string[] } {
  const warnings: string[] = []
  return { warn: (message) => warnings.push(message), warnings }
}

describe('createAdapterRegistry', () => {
  it('gives no adapters for a null config', () => {
    const { warn, warnings } = collectWarnings()
    const registry = createAdapterRegistry({
      config: null,
      credentials: createCredentialSource({ env: { CHECKFY_SEARCH_API_KEY: SEARCH_KEY }, names: NAMES }),
      warn
    })

    expect(registry.search()).toBeNull()
    expect(registry.model(CHECKFY_DEFAULT_MODEL_ID)).toBeNull()
    expect(warnings).toEqual([])
  })

  it('gives null for unconfigured entries', () => {
    const { warn, warnings } = collectWarnings()
    const base = shippedConfig()
    const config: ProvidersConfig = {
      search: { ...base.search, driver: 'unconfigured' },
      models: base.models.map((entry) => ({ ...entry, driver: 'unconfigured' }))
    }
    const registry = createAdapterRegistry({
      config,
      credentials: createCredentialSource({
        env: { CHECKFY_SEARCH_API_KEY: SEARCH_KEY, CHECKFY_DEFAULT_MODEL_API_KEY: MODEL_KEY },
        names: NAMES
      }),
      warn
    })

    expect(registry.search()).toBeNull()
    expect(registry.model(CHECKFY_DEFAULT_MODEL_ID)).toBeNull()
    expect(warnings).toEqual([])
  })

  it('gives null for a missing credential and warns once per provider with the variable name only', () => {
    const { warn, warnings } = collectWarnings()
    // Each provider lacks its own key while the other one's secret is stored.
    const searchLess = createAdapterRegistry({
      config: shippedConfig(),
      credentials: createCredentialSource({ env: { CHECKFY_DEFAULT_MODEL_API_KEY: MODEL_KEY }, names: NAMES }),
      warn
    })

    expect(searchLess.search()).toBeNull()
    expect(searchLess.search()).toBeNull()
    expect(warnings).toEqual(['CHECKFY: checkfy-search has no credential; set CHECKFY_SEARCH_API_KEY'])

    const modelLess = createAdapterRegistry({
      config: shippedConfig(),
      credentials: createCredentialSource({ env: { CHECKFY_SEARCH_API_KEY: SEARCH_KEY }, names: NAMES }),
      warn
    })

    expect(modelLess.model(CHECKFY_DEFAULT_MODEL_ID)).toBeNull()
    expect(modelLess.model(CHECKFY_DEFAULT_MODEL_ID)).toBeNull()
    expect(warnings).toEqual([
      'CHECKFY: checkfy-search has no credential; set CHECKFY_SEARCH_API_KEY',
      'CHECKFY: checkfy-default has no credential; set CHECKFY_DEFAULT_MODEL_API_KEY'
    ])
    for (const message of warnings) {
      expect(message).not.toContain(SEARCH_KEY)
      expect(message).not.toContain(MODEL_KEY)
    }
  })

  it('warns once per provider id across every call on one registry', () => {
    const { warn, warnings } = collectWarnings()
    const registry = createAdapterRegistry({
      config: shippedConfig(),
      credentials: createCredentialSource({ env: {}, names: NAMES }),
      warn
    })

    registry.search()
    registry.model(CHECKFY_DEFAULT_MODEL_ID)
    registry.search()
    registry.model(CHECKFY_DEFAULT_MODEL_ID)

    expect(warnings).toEqual([
      'CHECKFY: checkfy-search has no credential; set CHECKFY_SEARCH_API_KEY',
      'CHECKFY: checkfy-default has no credential; set CHECKFY_DEFAULT_MODEL_API_KEY'
    ])
  })

  it('builds the http-json adapter with the stored key', async () => {
    const { fetch, calls } = recordingFetch()
    const { warn, warnings } = collectWarnings()
    const registry = createAdapterRegistry({
      config: shippedConfig(),
      credentials: createCredentialSource({ env: { CHECKFY_SEARCH_API_KEY: SEARCH_KEY }, names: NAMES }),
      fetch,
      warn
    })

    const adapter = registry.search()
    expect(adapter?.providerId).toBe('checkfy-search')
    await adapter?.search('water boils', searchOptions())

    expect(calls).toHaveLength(1)
    expect((calls[0]?.init.headers as Record<string, string>)['X-Subscription-Token']).toBe(SEARCH_KEY)
    expect(warnings).toEqual([])
  })

  it('gives null for an unknown or disabled model id and an adapter for the default', () => {
    const { warn, warnings } = collectWarnings()
    const registry = createAdapterRegistry({
      config: shippedConfig(),
      credentials: createCredentialSource({ env: { CHECKFY_DEFAULT_MODEL_API_KEY: MODEL_KEY }, names: NAMES }),
      fetch: recordingFetch().fetch,
      warn
    })

    expect(registry.model('paid-provider')).toBeNull()
    expect(registry.model('')).toBeNull()
    expect(registry.model(CHECKFY_DEFAULT_MODEL_ID)?.providerId).toBe('checkfy-default')
    expect(warnings).toEqual([])
  })

  it('builds a keyless entry without credentials', async () => {
    const { fetch, calls } = recordingFetch()
    const { warn, warnings } = collectWarnings()
    const base = shippedConfig()
    const config: ProvidersConfig = {
      ...base,
      search: {
        ...base.search,
        id: 'local-search',
        endpoint: 'http://localhost:8080/search',
        keyEnv: null,
        auth: { in: 'none' }
      }
    }
    const registry = createAdapterRegistry({
      config,
      credentials: createCredentialSource({ env: {}, names: NAMES }),
      fetch,
      warn
    })

    const adapter = registry.search()
    expect(adapter?.providerId).toBe('local-search')
    await adapter?.search('water boils', searchOptions())

    expect(warnings).toEqual([])
    expect(calls).toHaveLength(1)
    const headers = calls[0]?.init.headers as Record<string, string>
    expect(Object.keys(headers).map((name) => name.toLowerCase())).toEqual(['accept'])
  })

  it('gives null, and warns once, for a keyless model entry whose driver needs a key', () => {
    const { warn, warnings } = collectWarnings()
    const base = shippedConfig()
    const config: ProvidersConfig = {
      ...base,
      models: base.models.map((entry) => ({ ...entry, keyEnv: null }))
    }
    const registry = createAdapterRegistry({
      config,
      credentials: createCredentialSource({ env: {}, names: NAMES }),
      fetch: recordingFetch().fetch,
      warn
    })

    expect(registry.model(CHECKFY_DEFAULT_MODEL_ID)).toBeNull()
    expect(registry.model(CHECKFY_DEFAULT_MODEL_ID)).toBeNull()
    expect(warnings).toEqual([`CHECKFY: ${CHECKFY_DEFAULT_MODEL_ID} could not be set up`])
  })

  it('builds the adapters per call', () => {
    const registry = createAdapterRegistry({
      config: shippedConfig(),
      credentials: createCredentialSource({
        env: { CHECKFY_SEARCH_API_KEY: SEARCH_KEY, CHECKFY_DEFAULT_MODEL_API_KEY: MODEL_KEY },
        names: NAMES
      }),
      fetch: recordingFetch().fetch,
      warn: () => undefined
    })

    expect(registry.search()).not.toBe(registry.search())
    expect(registry.model(CHECKFY_DEFAULT_MODEL_ID)).not.toBe(registry.model(CHECKFY_DEFAULT_MODEL_ID))
  })
})
