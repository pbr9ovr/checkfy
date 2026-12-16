import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { CHECKFY_DEFAULT_MODEL_ID } from '../../shared/check'
import { AdapterError, type AssessmentRequest } from '../check/adapters'
import { loadProvidersConfig, type ModelProviderConfig, type ProvidersConfig, type SearchProviderConfig } from './config'
import { createCredentialSource } from './credentials'
import type { ClaudeChild, SpawnFn } from './drivers/claude-cli-model'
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

// The shipped file names no key: search and the model both run on the Claude CLI. The entries below are written out
// here, so these tests describe the http-json and anthropic-messages drivers whichever drivers the shipped file names.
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

const ANTHROPIC_MODEL: ModelProviderConfig = {
  id: 'checkfy-default',
  driver: 'anthropic-messages',
  endpoint: 'https://api.anthropic.com',
  keyEnv: 'CHECKFY_DEFAULT_MODEL_API_KEY',
  model: 'claude-opus-5-5',
  maxOutputTokens: 8000
}

const CLAUDE_CLI_MODEL: ModelProviderConfig = {
  id: 'cli-default',
  driver: 'claude-cli',
  endpoint: '',
  keyEnv: null,
  model: '',
  maxOutputTokens: 8000
}

function shippedConfig(): ProvidersConfig {
  const config = loadProvidersConfig(providersJson, () => undefined)
  if (config === null) throw new Error('the shipped providers.json must parse')
  return config
}

/** The old shipped file: the Brave search with a key, and the shipped models. */
function braveConfig(): ProvidersConfig {
  return { ...shippedConfig(), search: BRAVE_SEARCH_ENTRY }
}

function withAnthropicModel(base: ProvidersConfig): ProvidersConfig {
  return { ...base, models: [ANTHROPIC_MODEL] }
}

function withModel(entry: ModelProviderConfig): ProvidersConfig {
  return { ...shippedConfig(), models: [entry] }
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
    const base = withAnthropicModel(shippedConfig())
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
      config: braveConfig(),
      credentials: createCredentialSource({ env: { CHECKFY_DEFAULT_MODEL_API_KEY: MODEL_KEY }, names: NAMES }),
      warn
    })

    expect(searchLess.search()).toBeNull()
    expect(searchLess.search()).toBeNull()
    expect(warnings).toEqual(['CHECKFY: checkfy-search has no credential; set CHECKFY_SEARCH_API_KEY'])

    const modelLess = createAdapterRegistry({
      config: withAnthropicModel(braveConfig()),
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
      config: withAnthropicModel(braveConfig()),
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
      config: braveConfig(),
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
      config: withAnthropicModel(shippedConfig()),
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
    const base = braveConfig()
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
    const base = withAnthropicModel(shippedConfig())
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
      config: withAnthropicModel(shippedConfig()),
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

// A Start Menu style environment: no PATH, one `claude.exe` in the per-user folder.
const CLI_ENV = { USERPROFILE: 'C:\\Users\\tester', ComSpec: 'C:\\Windows\\System32\\cmd.exe' }
const CLI_EXE = 'C:\\Users\\tester\\.local\\bin\\claude.exe'
const CLI_REQUEST: AssessmentRequest = {
  claim: 'Water boils at 100 C at sea level.',
  results: [{ id: 'r1', url: 'https://example.org/boiling', title: 'Boiling point', snippet: 'Water boils at 100 C.' }]
}
const CLI_ANSWER = '{"supporting":["r1"],"contradicting":[],"explanation":"r1 agrees.","reasoning":"[r1] agrees."}'

/** A program that answers at once with a successful reply and counts how often it was started. */
function fakeClaudeSpawn(): { spawn: SpawnFn; started: string[] } {
  const started: string[] = []
  const spawn: SpawnFn = (command) => {
    started.push(command)
    const stdout = new EventEmitter()
    const child = Object.assign(new EventEmitter(), {
      stdin: { on: () => undefined, end: () => undefined },
      stdout: { on: (event: string, listener: (chunk: string) => void) => stdout.on(event, listener) },
      kill: () => true
    })
    queueMicrotask(() => {
      stdout.emit('data', JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: CLI_ANSWER }))
      child.emit('close', 0)
    })
    return child as unknown as ClaudeChild
  }
  return { spawn, started }
}

function cliDeps(spawn: SpawnFn): NonNullable<Parameters<typeof createAdapterRegistry>[0]['claudeCli']> {
  return {
    env: CLI_ENV,
    spawn,
    fileExists: (path) => path === CLI_EXE,
    makeWorkDir: async () => 'C:\\Temp\\checkfy-claude-test',
    removeWorkDir: async () => undefined
  }
}

describe('createAdapterRegistry with a claude-cli model entry', () => {
  it('builds the adapter with no credential and no warning, and starts nothing', () => {
    const { warn, warnings } = collectWarnings()
    const { spawn, started } = fakeClaudeSpawn()
    const registry = createAdapterRegistry({
      config: withModel(CLAUDE_CLI_MODEL),
      credentials: createCredentialSource({ env: {}, names: NAMES }),
      claudeCli: cliDeps(spawn),
      warn
    })

    const adapter = registry.model('cli-default')

    expect(adapter?.providerId).toBe('cli-default')
    expect(warnings).toEqual([])
    expect(started).toEqual([])
  })

  it('passes the claudeCli deps to the driver: assess starts the fake program once', async () => {
    const { spawn, started } = fakeClaudeSpawn()
    const registry = createAdapterRegistry({
      config: withModel(CLAUDE_CLI_MODEL),
      credentials: createCredentialSource({ env: {}, names: NAMES }),
      claudeCli: cliDeps(spawn),
      warn: () => undefined
    })

    const text = await registry.model('cli-default')?.assess(CLI_REQUEST, { signal: new AbortController().signal })

    expect(text).toBe(CLI_ANSWER)
    expect(started).toEqual([CLI_EXE])
  })

  it('reads no environment of its own: without an environment the program is not found, and nothing starts', async () => {
    const { spawn, started } = fakeClaudeSpawn()
    // Omitted altogether, and given a spawn and a file check that would find anything but no environment.
    for (const claudeCli of [undefined, { spawn, fileExists: () => true }]) {
      const registry = createAdapterRegistry({
        config: withModel(CLAUDE_CLI_MODEL),
        credentials: createCredentialSource({ env: {}, names: NAMES }),
        claudeCli,
        warn: () => undefined
      })

      const failure = await registry.model('cli-default')?.assess(CLI_REQUEST, { signal: new AbortController().signal }).then(
        () => null,
        (error: unknown) => error
      )

      expect(failure).toBeInstanceOf(AdapterError)
      expect((failure as AdapterError).kind).toBe('unavailable')
    }
    expect(started).toEqual([])
  })

  it('needs no key even when the search key is missing: the model is built, only a Brave search is null', () => {
    const { warn, warnings } = collectWarnings()
    const registry = createAdapterRegistry({
      config: { ...withModel(CLAUDE_CLI_MODEL), search: BRAVE_SEARCH_ENTRY },
      credentials: createCredentialSource({ env: {}, names: NAMES }),
      warn
    })

    expect(registry.model('cli-default')).not.toBeNull()
    expect(registry.search()).toBeNull()
    expect(warnings).toEqual(['CHECKFY: checkfy-search has no credential; set CHECKFY_SEARCH_API_KEY'])
  })

  it('gives null, and warns once with the id only, for an entry the driver cannot be built from', () => {
    const { warn, warnings } = collectWarnings()
    // A hand-built object: the parser would have rejected this model name.
    const registry = createAdapterRegistry({
      config: withModel({ ...CLAUDE_CLI_MODEL, model: '--help' }),
      credentials: createCredentialSource({ env: {}, names: NAMES }),
      warn
    })

    expect(registry.model('cli-default')).toBeNull()
    expect(registry.model('cli-default')).toBeNull()
    expect(warnings).toEqual(['CHECKFY: cli-default could not be set up'])
  })

  it('builds the anthropic entry and the claude-cli entry side by side, each by its own driver', () => {
    const { warn, warnings } = collectWarnings()
    const registry = createAdapterRegistry({
      config: { ...shippedConfig(), models: [ANTHROPIC_MODEL, CLAUDE_CLI_MODEL] },
      credentials: createCredentialSource({ env: { CHECKFY_DEFAULT_MODEL_API_KEY: MODEL_KEY }, names: NAMES }),
      fetch: recordingFetch().fetch,
      warn
    })

    expect(registry.model('checkfy-default')?.providerId).toBe('checkfy-default')
    expect(registry.model('cli-default')?.providerId).toBe('cli-default')
    expect(warnings).toEqual([])
  })
})

describe('createAdapterRegistry with the shipped claude-cli-search entry', () => {
  it('builds a keyless search adapter with no credential and no warning, and starts nothing', () => {
    const { warn, warnings } = collectWarnings()
    const { spawn, started } = fakeClaudeSpawn()
    const registry = createAdapterRegistry({
      config: shippedConfig(),
      credentials: createCredentialSource({ env: {}, names: NAMES }),
      claudeCli: cliDeps(spawn),
      warn
    })

    const adapter = registry.search()

    expect(adapter?.providerId).toBe('checkfy-search')
    expect(adapter?.withoutSnippets).toBe(true)
    expect(registry.model(CHECKFY_DEFAULT_MODEL_ID)?.providerId).toBe('checkfy-default')
    expect(warnings).toEqual([])
    expect(started).toEqual([])
  })

  it('reads no environment of its own: with an empty environment its search is unavailable, and nothing starts', async () => {
    const { spawn, started } = fakeClaudeSpawn()
    const registry = createAdapterRegistry({
      config: shippedConfig(),
      credentials: createCredentialSource({ env: {}, names: NAMES }),
      claudeCli: { env: {}, spawn, fileExists: () => true },
      warn: () => undefined
    })

    const failure = await registry.search()?.search('water boils', searchOptions()).then(
      () => null,
      (error: unknown) => error
    )

    expect(failure).toBeInstanceOf(AdapterError)
    expect((failure as AdapterError).kind).toBe('unavailable')
    expect((failure as AdapterError).message).toBe('Claude CLI was not found')
    expect(started).toEqual([])
  })

  it('passes the claudeCli deps to the driver: a search starts the fake program once, with only the WebSearch tool', async () => {
    const { spawn, started } = fakeClaudeSpawn()
    const registry = createAdapterRegistry({
      config: shippedConfig(),
      credentials: createCredentialSource({ env: {}, names: NAMES }),
      claudeCli: cliDeps(spawn),
      warn: () => undefined
    })

    // The fake program prints a model answer, not a search result, so this search fails: only the start is asserted.
    const failure = await registry.search()?.search('water boils', searchOptions()).then(
      () => null,
      (error: unknown) => error
    )

    expect(failure).toBeInstanceOf(AdapterError)
    expect(started).toEqual([CLI_EXE])
  })

  it('gives null, and warns once with the id only, for a model name the driver cannot be built from', () => {
    const { warn, warnings } = collectWarnings()
    // A hand-built object: the parser would have rejected this model name.
    const registry = createAdapterRegistry({
      config: { ...shippedConfig(), search: { ...shippedConfig().search, model: '--help' } },
      credentials: createCredentialSource({ env: {}, names: NAMES }),
      warn
    })

    expect(registry.search()).toBeNull()
    expect(registry.search()).toBeNull()
    expect(warnings).toEqual(['CHECKFY: checkfy-search could not be set up'])
  })
})
