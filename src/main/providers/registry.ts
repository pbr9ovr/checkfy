import type { ModelAdapter, SearchAdapter } from '../check/adapters'
import type { ModelDriverId, ModelProviderConfig, ProvidersConfig, SearchDriverId, SearchProviderConfig } from './config'
import type { CredentialSource } from './credentials'
import { createAnthropicMessagesModelAdapter } from './drivers/anthropic-messages-model'
import { createClaudeCliModelAdapter } from './drivers/claude-cli-model'
import type { ClaudeCliDeps } from './drivers/claude-cli-process'
import { createClaudeCliSearchAdapter } from './drivers/claude-cli-search'
import { defaultHttpFetch, type HttpFetch } from './drivers/http'
import { createHttpJsonSearchAdapter } from './drivers/http-json-search'

export type SearchDriverFactory = (
  config: SearchProviderConfig,
  deps: { apiKey: string | null; fetch: HttpFetch; claudeCli?: ClaudeCliDeps }
) => SearchAdapter

export type ModelDriverFactory = (
  config: ModelProviderConfig,
  deps: { apiKey: string | null; fetch: HttpFetch; claudeCli?: ClaudeCliDeps }
) => ModelAdapter

// One entry per built driver. A provider with another protocol needs one new driver file, one entry here and one
// new id in `config.ts`.
export const SEARCH_DRIVERS: Record<Exclude<SearchDriverId, 'unconfigured'>, SearchDriverFactory> = {
  'http-json': createHttpJsonSearchAdapter,
  'claude-cli-search': (config, deps) => createClaudeCliSearchAdapter(config, deps.claudeCli)
}

export const MODEL_DRIVERS: Record<Exclude<ModelDriverId, 'unconfigured'>, ModelDriverFactory> = {
  'anthropic-messages': createAnthropicMessagesModelAdapter,
  'claude-cli': (config, deps) => createClaudeCliModelAdapter(config, deps.claudeCli)
}

export interface AdapterRegistry {
  /** The search adapter for one check, or null when search is not configured. */
  search(): SearchAdapter | null
  /** The model adapter for one check, or null when the id is unknown or its provider is not configured. */
  model(modelId: string): ModelAdapter | null
}

type Resolved = { ok: true; apiKey: string | null } | { ok: false }

/**
 * Turns the provider configuration and the credentials into adapters. A missing piece gives `null`, which the
 * pipeline reports as `not-configured`. Adapters are built per call, so a model selection change applies to the
 * next check.
 */
export function createAdapterRegistry(deps: {
  config: ProvidersConfig | null
  credentials: CredentialSource
  fetch?: HttpFetch
  /** What the `claude-cli` driver reads: the entry point passes the real environment. Left out, the program is never found. */
  claudeCli?: ClaudeCliDeps
  warn?: (message: string) => void
}): AdapterRegistry {
  const { config, credentials, claudeCli } = deps
  const fetch = deps.fetch ?? defaultHttpFetch
  const warn = deps.warn ?? console.warn
  const warned = new Set<string>()

  // The warning names the variable, never the value, and is given once per provider id.
  function resolveKey(entry: { id: string; keyEnv: string | null }): Resolved {
    if (entry.keyEnv === null) return { ok: true, apiKey: null }
    const apiKey = credentials.get(entry.keyEnv)
    if (apiKey !== null) return { ok: true, apiKey }
    if (!warned.has(entry.id)) {
      warned.add(entry.id)
      warn(`CHECKFY: ${entry.id} has no credential; set ${entry.keyEnv}`)
    }
    return { ok: false }
  }

  // A driver that cannot be built from its entry (for example one that needs a key, given an entry with none) is a
  // provider that is not configured, not a failed check. The message is fixed text and names only the id.
  function build<T>(id: string, make: () => T): T | null {
    try {
      return make()
    } catch {
      if (!warned.has(id)) {
        warned.add(id)
        warn(`CHECKFY: ${id} could not be set up`)
      }
      return null
    }
  }

  return {
    search() {
      if (config === null) return null
      const entry = config.search
      const { driver } = entry
      if (driver === 'unconfigured') return null
      const key = resolveKey(entry)
      if (!key.ok) return null
      return build(entry.id, () => SEARCH_DRIVERS[driver](entry, { apiKey: key.apiKey, fetch, claudeCli }))
    },
    model(modelId) {
      const entry = config?.models.find((candidate) => candidate.id === modelId)
      if (entry === undefined) return null
      const { driver } = entry
      if (driver === 'unconfigured') return null
      const key = resolveKey(entry)
      if (!key.ok) return null
      return build(entry.id, () => MODEL_DRIVERS[driver](entry, { apiKey: key.apiKey, fetch, claudeCli }))
    }
  }
}
