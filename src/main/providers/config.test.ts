import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { CHECKFY_DEFAULT_MODEL_ID } from '../../shared/check'
import {
  DOCUMENTED_KEY_ENV_NAMES,
  FORBIDDEN_ENV_PREFIXES,
  credentialEnvNames,
  loadProvidersConfig,
  parseProvidersConfig,
  type ProvidersConfig
} from './config'
import providersJson from './providers.json'

type Obj = Record<string, unknown>

function searchEntry(over: Obj = {}): Obj {
  return {
    id: 'web-search',
    driver: 'http-json',
    endpoint: 'https://search.example/api',
    keyEnv: 'SEARCH_KEY',
    method: 'GET',
    queryField: 'q',
    countField: 'count',
    maxResults: 5,
    auth: { in: 'header', name: 'X-Api-Token', prefix: '' },
    staticParams: {},
    resultsPath: 'web.results',
    urlField: 'url',
    titleField: 'title',
    snippetField: 'description',
    ...over
  }
}

function modelEntry(over: Obj = {}): Obj {
  return {
    id: CHECKFY_DEFAULT_MODEL_ID,
    driver: 'anthropic-messages',
    endpoint: 'https://models.example',
    keyEnv: 'MODEL_KEY',
    model: 'some-model',
    ...over
  }
}

function config(over: { search?: Obj; models?: Obj[] } = {}): Obj {
  return { search: over.search ?? searchEntry(), models: over.models ?? [modelEntry()] }
}

function errorsOf(raw: unknown): string[] {
  const result = parseProvidersConfig(raw)
  if (result.ok) throw new Error('expected the config to be rejected')
  return result.errors
}

function parsed(raw: unknown): ProvidersConfig {
  const result = parseProvidersConfig(raw)
  if (!result.ok) throw new Error(`expected the config to parse: ${result.errors.join('; ')}`)
  return result.config
}

describe('the shipped providers.json', () => {
  it('parses and contains checkfy-default', () => {
    const result = parseProvidersConfig(providersJson)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.config.models.map((entry) => entry.id)).toContain(CHECKFY_DEFAULT_MODEL_ID)
  })

  it('holds a claude-cli-search entry and a claude-cli entry with id checkfy-default', () => {
    const { search, models } = parsed(providersJson)

    expect(search).toEqual({
      id: 'checkfy-search',
      driver: 'claude-cli-search',
      endpoint: '',
      keyEnv: null,
      method: 'GET',
      queryField: '',
      countField: null,
      maxResults: 10,
      auth: { in: 'none' },
      staticParams: {},
      resultsPath: '',
      urlField: '',
      titleField: '',
      snippetField: '',
      model: ''
    })
    expect(models).toEqual([
      { id: 'checkfy-default', driver: 'claude-cli', endpoint: '', keyEnv: null, model: '', maxOutputTokens: 8000 }
    ])
  })

  it('names no key value: the only credential-like property is keyEnv, and its value is a variable name', () => {
    const names: string[] = []
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk)
      else if (typeof value === 'object' && value !== null) {
        for (const [name, inner] of Object.entries(value)) {
          if (typeof inner === 'string') names.push(name)
          walk(inner)
        }
      }
    }
    walk(providersJson)

    // Neither shipped entry names a key: both keyEnv values are null, so no property holds a string under that name.
    expect(names.filter((name) => /key|token|secret|password/i.test(name))).toEqual([])
    const shipped = parsed(providersJson)
    expect(shipped.search.keyEnv).toBeNull()
    expect(shipped.models[0].keyEnv).toBeNull()
  })
})

describe('parseProvidersConfig ids, drivers and the default model', () => {
  it('accepts a well-formed config', () => {
    expect(parseProvidersConfig(config()).ok).toBe(true)
  })

  it('rejects anything that is not an object, and collects every error', () => {
    for (const raw of [null, [], 'text', 42, undefined]) {
      expect(errorsOf(raw).length).toBeGreaterThan(0)
    }

    const errors = errorsOf(
      config({
        search: searchEntry({ id: 'Bad Id', driver: 'carrier-pigeon' }),
        models: [modelEntry({ id: 'also bad' })]
      })
    )

    expect(errors.length).toBeGreaterThanOrEqual(3)
  })

  it('rejects an unknown driver, a bad id, duplicate model ids and a missing checkfy-default', () => {
    expect(errorsOf(config({ search: searchEntry({ driver: 'soap' }) })).join('\n')).toMatch(/driver/)
    expect(errorsOf(config({ models: [modelEntry({ driver: 'http-json' })] })).join('\n')).toMatch(/driver/)

    for (const id of ['Upper', 'has space', '-lead', 'trail-', 'double--dash', '', 7]) {
      const errors = errorsOf(config({ search: searchEntry({ id }) }))
      expect(errors.join('\n')).toMatch(/search.*id/)
    }

    const duplicate = errorsOf(config({ models: [modelEntry(), modelEntry()] }))
    expect(duplicate.join('\n')).toMatch(/duplicate/i)

    const missing = errorsOf(config({ models: [modelEntry({ id: 'other-model' })] }))
    expect(missing.join('\n')).toContain(CHECKFY_DEFAULT_MODEL_ID)

    expect(errorsOf(config({ models: [] })).join('\n')).toContain(CHECKFY_DEFAULT_MODEL_ID)
    expect(errorsOf({ search: searchEntry() }).join('\n')).toMatch(/models/)
    expect(errorsOf({ models: [modelEntry()] }).join('\n')).toMatch(/search/)
  })

  it('names the entry in each error and never echoes a value', () => {
    const secret = 'sk-live-0123456789'
    const errors = errorsOf(
      config({
        search: searchEntry({ keyEnv: secret, endpoint: `ftp://user:${secret}@host.example/` }),
        models: [modelEntry({ keyEnv: secret, model: 7 })]
      })
    )

    expect(errors.join('\n')).not.toContain(secret)
    expect(errors.some((message) => message.startsWith('search'))).toBe(true)
    expect(errors.some((message) => message.startsWith('models[0]'))).toBe(true)
  })
})

describe('parseProvidersConfig endpoint', () => {
  it('is https, or http on loopback only', () => {
    for (const endpoint of [
      'https://x.example',
      'http://localhost:11434/v1',
      'http://127.0.0.1:8080',
      'http://[::1]:8080/v1'
    ]) {
      expect(parseProvidersConfig(config({ models: [modelEntry({ endpoint })] })).ok).toBe(true)
    }

    for (const endpoint of ['http://example.com', 'file:///C:/x', 'ftp://x', 'not a url', '', 5]) {
      const errors = errorsOf(config({ models: [modelEntry({ endpoint })] }))
      expect(errors.join('\n')).toMatch(/endpoint/)
    }
  })

  it('holds no username or password, because the T9 scan cannot see a credential in committed config', () => {
    for (const endpoint of [
      'https://user:hunter2@x.example',
      'https://user@x.example/path',
      'http://:s3cr3tvalue@localhost:8080'
    ]) {
      const errors = errorsOf(config({ models: [modelEntry({ endpoint })] }))
      expect(errors.join('\n')).toMatch(/endpoint/)
      expect(errors.join('\n')).not.toContain('hunter2')
      expect(errors.join('\n')).not.toContain('s3cr3tvalue')
    }
    expect(errorsOf(config({ search: searchEntry({ endpoint: 'https://u:p@search.example/api' }) })).join('\n')).toMatch(
      /endpoint/
    )
  })
})

describe('parseProvidersConfig keyEnv', () => {
  it('is an upper-case name without a bundler prefix', () => {
    expect([...FORBIDDEN_ENV_PREFIXES]).toEqual(['VITE_', 'MAIN_VITE_', 'PRELOAD_VITE_', 'RENDERER_VITE_'])

    for (const keyEnv of ['VITE_KEY', 'MAIN_VITE_KEY', 'PRELOAD_VITE_KEY', 'RENDERER_VITE_KEY', 'lower_case', '1KEY', '']) {
      const errors = errorsOf(config({ models: [modelEntry({ keyEnv })] }))
      expect(errors.join('\n')).toMatch(/keyEnv/)
    }

    expect(parseProvidersConfig(config({ models: [modelEntry({ keyEnv: 'A1_B2' })] })).ok).toBe(true)
  })

  it('is required for a configured entry, as a string or an explicit null', () => {
    const { keyEnv: _omitted, ...withoutKeyEnv } = modelEntry()

    expect(errorsOf(config({ models: [withoutKeyEnv] })).join('\n')).toMatch(/keyEnv/)
    expect(parsed(config({ models: [modelEntry({ keyEnv: null })] })).models[0].keyEnv).toBeNull()
  })

  it('is required for header or query auth', () => {
    const header = errorsOf(
      config({ search: searchEntry({ keyEnv: null, auth: { in: 'header', name: 'X-Api-Token', prefix: '' } }) })
    )
    const query = errorsOf(config({ search: searchEntry({ keyEnv: null, auth: { in: 'query', name: 'api' } }) }))

    expect(header.join('\n')).toMatch(/auth.*keyEnv/)
    expect(query.join('\n')).toMatch(/auth.*keyEnv/)
    expect(parseProvidersConfig(config({ search: searchEntry({ keyEnv: null, auth: { in: 'none' } }) })).ok).toBe(true)
  })

  it('accepts a bearer-style header prefix and a query-string key name', () => {
    const bearer = parsed(
      config({ search: searchEntry({ auth: { in: 'header', name: 'Authorization', prefix: 'Bearer ' } }) })
    )
    const query = parsed(config({ search: searchEntry({ auth: { in: 'query', name: 'api_param' } }) }))

    expect(bearer.search.auth).toEqual({ in: 'header', name: 'Authorization', prefix: 'Bearer ' })
    expect(query.search.auth).toEqual({ in: 'query', name: 'api_param' })
  })

  it('rejects a bad auth shape', () => {
    for (const auth of [
      { in: 'cookie', name: 'x' },
      { in: 'header' },
      { in: 'header', name: 'bad name', prefix: '' },
      { in: 'header', name: 'X-Token', prefix: 3 },
      { in: 'query' },
      'header',
      null
    ]) {
      expect(errorsOf(config({ search: searchEntry({ auth }) })).join('\n')).toMatch(/auth/)
    }
  })
})

describe('parseProvidersConfig staticParams names', () => {
  it('may not reuse a name the search sets itself: the query field, the count field or a query-auth name', () => {
    for (const method of ['GET', 'POST']) {
      for (const name of ['q', 'count']) {
        const errors = errorsOf(config({ search: searchEntry({ method, staticParams: { [name]: 'x' } }) }))
        expect(errors.join('\n')).toContain(`staticParams must not set ${name}`)
      }
    }
    const auth = errorsOf(
      config({ search: searchEntry({ auth: { in: 'query', name: 'key' }, staticParams: { key: 'x' } }) })
    )
    expect(auth.join('\n')).toContain('staticParams must not set key')

    // An unrelated name is fine.
    expect(parseProvidersConfig(config({ search: searchEntry({ staticParams: { lang: 'en', safe: 1 } }) })).ok).toBe(true)
    expect(
      parseProvidersConfig(config({ search: searchEntry({ countField: null, staticParams: { count: 3 } }) })).ok
    ).toBe(true)
  })
})

describe('parseProvidersConfig staticParams', () => {
  it('cannot carry a credential-like name', () => {
    for (const staticParams of [
      { api_key: 'x' },
      { token: 'x' },
      { client_secret: 'x' },
      { Password: 'x' },
      { Authorization: 'x' },
      { apikey: 'x' }
    ]) {
      const errors = errorsOf(config({ search: searchEntry({ staticParams }) }))
      expect(errors.join('\n')).toContain('put credentials in keyEnv, not in staticParams')
    }

    const nested = errorsOf(
      config({ search: searchEntry({ method: 'POST', staticParams: { filters: { api_key: 'x' } } }) })
    )
    expect(nested.join('\n')).toContain('put credentials in keyEnv, not in staticParams')
  })

  it('must be primitives for GET, and POST may nest', () => {
    expect(parseProvidersConfig(config({ search: searchEntry({ staticParams: { a: 'x', b: 1, c: true } }) })).ok).toBe(true)

    for (const staticParams of [{ a: { b: 1 } }, { a: [1] }, { a: null }, [], 'text']) {
      expect(errorsOf(config({ search: searchEntry({ staticParams }) })).join('\n')).toMatch(/staticParams/)
    }

    const nested = { a: { b: [1, 'x', null, { c: false }] }, d: null }
    const post = parsed(config({ search: searchEntry({ method: 'POST', staticParams: nested }) }))
    expect(post.search.staticParams).toEqual(nested)
    expect(
      errorsOf(config({ search: searchEntry({ method: 'POST', staticParams: { a: Number.NaN } }) })).join('\n')
    ).toMatch(/staticParams/)
  })
})

describe('parseProvidersConfig numeric ranges and fields', () => {
  it('limits maxResults to 1..10 integers', () => {
    for (const maxResults of [1, 10]) {
      expect(parsed(config({ search: searchEntry({ maxResults }) })).search.maxResults).toBe(maxResults)
    }
    for (const maxResults of [0, 11, 2.5, '5', null]) {
      expect(errorsOf(config({ search: searchEntry({ maxResults }) })).join('\n')).toMatch(/maxResults/)
    }
  })

  it('defaults maxOutputTokens to 8000 and limits it to 1000..16000 integers', () => {
    expect(parsed(config()).models[0].maxOutputTokens).toBe(8000)
    for (const maxOutputTokens of [1000, 16000]) {
      expect(parsed(config({ models: [modelEntry({ maxOutputTokens })] })).models[0].maxOutputTokens).toBe(
        maxOutputTokens
      )
    }
    for (const maxOutputTokens of [999, 16001, 8000.5, '8000', null]) {
      const errors = errorsOf(config({ models: [modelEntry({ maxOutputTokens })] }))
      expect(errors.join('\n')).toMatch(/maxOutputTokens/)
    }
  })

  it('requires every search field and a non-empty model', () => {
    for (const field of [
      'id',
      'driver',
      'endpoint',
      'keyEnv',
      'method',
      'queryField',
      'countField',
      'maxResults',
      'auth',
      'staticParams',
      'resultsPath',
      'urlField',
      'titleField',
      'snippetField'
    ]) {
      const entry = searchEntry()
      delete entry[field]
      expect(errorsOf(config({ search: entry })).join('\n')).toContain(field)
    }

    for (const field of ['id', 'driver', 'endpoint', 'keyEnv', 'model']) {
      const entry = modelEntry()
      delete entry[field]
      expect(errorsOf(config({ models: [entry] })).join('\n')).toContain(field)
    }

    for (const model of ['', '   ', 7]) {
      expect(errorsOf(config({ models: [modelEntry({ model })] })).join('\n')).toMatch(/model/)
    }
  })

  it('accepts a POST search with no count field and rejects a bad method or dot path', () => {
    const post = parsed(config({ search: searchEntry({ method: 'POST', countField: null }) }))
    expect(post.search).toMatchObject({ method: 'POST', countField: null })

    expect(errorsOf(config({ search: searchEntry({ method: 'PUT' }) })).join('\n')).toMatch(/method/)
    for (const resultsPath of ['', 'a..b', '.a', 'a.', 4]) {
      expect(errorsOf(config({ search: searchEntry({ resultsPath }) })).join('\n')).toMatch(/resultsPath/)
    }
    expect(parsed(config({ search: searchEntry({ snippetField: 'highlights.0' }) })).search.snippetField).toBe(
      'highlights.0'
    )
  })
})

describe('parseProvidersConfig unconfigured entries', () => {
  it('need only an id and may carry keyEnv', () => {
    const bare = parsed({
      search: { id: 'no-search', driver: 'unconfigured' },
      models: [{ id: CHECKFY_DEFAULT_MODEL_ID, driver: 'unconfigured' }]
    })

    expect(bare.search).toEqual({
      id: 'no-search',
      driver: 'unconfigured',
      endpoint: '',
      keyEnv: null,
      method: 'GET',
      queryField: '',
      countField: null,
      maxResults: 1,
      auth: { in: 'none' },
      staticParams: {},
      resultsPath: '',
      urlField: '',
      titleField: '',
      snippetField: ''
    })
    expect(bare.models).toEqual([
      {
        id: 'checkfy-default',
        driver: 'unconfigured',
        endpoint: '',
        keyEnv: null,
        model: '',
        maxOutputTokens: 8000
      }
    ])

    const withKey = parsed({
      search: { id: 'no-search', driver: 'unconfigured', keyEnv: 'KEPT_NAME' },
      models: [{ id: CHECKFY_DEFAULT_MODEL_ID, driver: 'unconfigured', keyEnv: 'KEPT_MODEL_NAME' }]
    })
    expect(withKey.search.keyEnv).toBe('KEPT_NAME')
    expect(withKey.models[0].keyEnv).toBe('KEPT_MODEL_NAME')
    expect(credentialEnvNames(withKey)).toEqual(['KEPT_MODEL_NAME', 'KEPT_NAME'])
  })

  it('still checks the id and the keyEnv name, and rejects any other key', () => {
    expect(errorsOf({ search: { id: 'BAD', driver: 'unconfigured' }, models: [modelEntry()] }).join('\n')).toMatch(
      /id/
    )
    expect(
      errorsOf({ search: { id: 'ok', driver: 'unconfigured', keyEnv: 'VITE_KEY' }, models: [modelEntry()] }).join('\n')
    ).toMatch(/keyEnv/)

    for (const extra of [{ endpoint: 'https://x.example' }, { maxResults: 3 }, { model: 'm' }, { auth: { in: 'none' } }]) {
      const errors = errorsOf({
        search: { id: 'ok', driver: 'unconfigured', ...extra },
        models: [modelEntry()]
      })
      expect(errors.join('\n')).toMatch(/unknown key/)
    }
  })
})

describe('parseProvidersConfig claude-cli entries', () => {
  function cliEntry(over: Obj = {}): Obj {
    return { id: CHECKFY_DEFAULT_MODEL_ID, driver: 'claude-cli', keyEnv: null, ...over }
  }

  it('accepts an entry with no endpoint, no key and no model', () => {
    expect(parsed(config({ models: [cliEntry()] })).models).toEqual([
      {
        id: 'checkfy-default',
        driver: 'claude-cli',
        endpoint: '',
        keyEnv: null,
        model: '',
        maxOutputTokens: 8000
      }
    ])
  })

  it('accepts a model name or alias, and keeps it', () => {
    for (const model of ['opus', 'claude-opus-5-5', 'sonnet', 'claude-3-5-sonnet-20241022', 'opus[1m]', 'a.b_c:d', 'a'.repeat(64)]) {
      expect(parsed(config({ models: [cliEntry({ model })] })).models[0]).toEqual({
        id: 'checkfy-default',
        driver: 'claude-cli',
        endpoint: '',
        keyEnv: null,
        model,
        maxOutputTokens: 8000
      })
    }
  })

  it('accepts a config that holds both a claude-cli entry and an anthropic-messages entry', () => {
    const { models } = parsed(config({ models: [cliEntry(), modelEntry({ id: 'api-model' })] }))

    expect(models.map((entry) => [entry.id, entry.driver])).toEqual([
      ['checkfy-default', 'claude-cli'],
      ['api-model', 'anthropic-messages']
    ])
    expect(models[1]).toMatchObject({ endpoint: 'https://models.example', keyEnv: 'MODEL_KEY' })
  })

  it('rejects an endpoint and a token limit, which this driver has no use for', () => {
    for (const extra of [{ endpoint: 'https://api.anthropic.com' }, { endpoint: '' }, { maxOutputTokens: 8000 }]) {
      const errors = errorsOf(config({ models: [cliEntry(extra)] }))
      expect(errors.join('\n')).toMatch(/models\[0\] \(checkfy-default\).*unknown key/)
    }
  })

  it('requires keyEnv to be present, and null', () => {
    const { keyEnv: _omitted, ...withoutKeyEnv } = cliEntry()
    expect(errorsOf(config({ models: [withoutKeyEnv] })).join('\n')).toMatch(
      /models\[0\] \(checkfy-default\).*missing required key "keyEnv"/
    )

    // The name is a sentinel: an error that echoed it would leak a value from the file.
    const errors = errorsOf(config({ models: [cliEntry({ keyEnv: 'SENTINEL_KEY_NAME' })] }))
    expect(errors.join('\n')).toMatch(/models\[0\] \(checkfy-default\).*keyEnv must be null/)
    expect(errors.join('\n')).not.toContain('SENTINEL_KEY_NAME')
    expect(errorsOf(config({ models: [cliEntry({ keyEnv: '' })] })).join('\n')).toMatch(/keyEnv/)
  })

  it('rejects a model that is not a plain model name or alias, without echoing it', () => {
    for (const model of ['', 7, '--help', '-x', 'a b', 'a"b', 'a&b', "a'b", 'a;b', 'a'.repeat(65), null, ['opus']]) {
      const errors = errorsOf(config({ models: [cliEntry({ model })] }))
      expect(errors.join('\n')).toMatch(/models\[0\] \(checkfy-default\).*model must be a Claude model name or alias such as opus/)
    }
    expect(errorsOf(config({ models: [cliEntry({ model: 'a&b' })] })).join('\n')).not.toContain('a&b')
  })

  it('rejects an unknown extra key and still checks the id', () => {
    expect(errorsOf(config({ models: [cliEntry({ modle: 'opus' })] })).join('\n')).toMatch(
      /models\[0\] \(checkfy-default\).*unknown key "modle"/
    )
    expect(errorsOf(config({ models: [cliEntry({ id: 'Bad Id' })] })).join('\n')).toMatch(/models\[0\].*id/)
  })

  it('leaves the anthropic-messages endpoint rule as it was', () => {
    for (const endpoint of ['', 'http://example.com', undefined]) {
      expect(errorsOf(config({ models: [modelEntry({ endpoint })] })).join('\n')).toMatch(/endpoint/)
    }
  })

  it('keeps the keyless entry out of credentialEnvNames', () => {
    const both = parsed(config({ models: [cliEntry(), modelEntry({ id: 'api-model', keyEnv: 'API_KEY_NAME' })] }))

    expect(credentialEnvNames(both)).toEqual(['API_KEY_NAME', 'SEARCH_KEY'])
    expect(credentialEnvNames(parsed(config({ models: [cliEntry()] })))).toEqual(['SEARCH_KEY'])
  })

  it('parses the README snippet that goes back to an API key', () => {
    const readme = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8')
    const block = [...readme.matchAll(/```json\r?\n([\s\S]*?)```/g)]
      .map((match) => match[1])
      .find((text) => text.includes('"anthropic-messages"'))
    expect(block).toBeDefined()
    const snippet = JSON.parse(block as string) as unknown

    expect(parsed(config({ models: [snippet as Obj] })).models).toEqual([
      {
        id: 'checkfy-default',
        driver: 'anthropic-messages',
        endpoint: 'https://api.anthropic.com',
        keyEnv: 'CHECKFY_DEFAULT_MODEL_API_KEY',
        model: 'claude-opus-5-5',
        maxOutputTokens: 8000
      }
    ])
  })
})

describe('parseProvidersConfig claude-cli-search entries', () => {
  function cliSearch(over: Obj = {}): Obj {
    return { id: 'checkfy-search', driver: 'claude-cli-search', keyEnv: null, ...over }
  }

  const PARSED = {
    id: 'checkfy-search',
    driver: 'claude-cli-search',
    endpoint: '',
    keyEnv: null,
    method: 'GET',
    queryField: '',
    countField: null,
    maxResults: 10,
    auth: { in: 'none' },
    staticParams: {},
    resultsPath: '',
    urlField: '',
    titleField: '',
    snippetField: '',
    model: ''
  }

  it('accepts the minimal entry: an id, the driver and a null key', () => {
    expect(parsed(config({ search: cliSearch() })).search).toEqual(PARSED)
  })

  it('accepts a model name or alias, and keeps it', () => {
    for (const model of ['sonnet', 'opus', 'claude-opus-5-5', 'opus[1m]']) {
      expect(parsed(config({ search: cliSearch({ model }) })).search).toEqual({ ...PARSED, model })
    }
  })

  it('rejects a model that is not a plain model name or alias, without echoing it', () => {
    for (const model of ['-x y', '', 7, '--help', 'a&b', 'a'.repeat(65), null]) {
      const errors = errorsOf(config({ search: cliSearch({ model }) }))
      expect(errors.join('\n')).toMatch(/search \(checkfy-search\).*model must be a Claude model name or alias such as opus/)
    }
    expect(errorsOf(config({ search: cliSearch({ model: 'a&b' }) })).join('\n')).not.toContain('a&b')
  })

  it('requires keyEnv to be present, and null: a name would be a credential nobody reads', () => {
    const { keyEnv: _omitted, ...withoutKeyEnv } = cliSearch()
    expect(errorsOf(config({ search: withoutKeyEnv })).join('\n')).toMatch(
      /search \(checkfy-search\).*missing required key "keyEnv"/
    )

    // The name is a sentinel: an error that echoed it would leak a value from the file.
    const errors = errorsOf(config({ search: cliSearch({ keyEnv: 'SENTINEL_KEY_NAME' }) }))
    expect(errors.join('\n')).toContain(
      'search (checkfy-search): keyEnv must be null: claude-cli-search uses the Claude CLI login and takes no key'
    )
    expect(errors.join('\n')).not.toContain('SENTINEL_KEY_NAME')
  })

  it('rejects every http-json field as an unknown key: this driver calls no URL', () => {
    for (const extra of [
      { endpoint: 'https://search.example/api' },
      { endpoint: '' },
      { method: 'GET' },
      { queryField: 'q' },
      { maxResults: 5 },
      { auth: { in: 'none' } },
      { staticParams: {} },
      { snippetField: 'description' }
    ]) {
      const [name] = Object.keys(extra)
      expect(errorsOf(config({ search: cliSearch(extra) })).join('\n')).toMatch(
        new RegExp(`search \\(checkfy-search\\).*unknown key "${name}"`)
      )
    }
  })

  it('still checks the id and the driver spelling', () => {
    expect(errorsOf(config({ search: cliSearch({ id: 'Bad Id' }) })).join('\n')).toMatch(/search.*id/)
    expect(errorsOf(config({ search: cliSearch({ driver: 'claude-cli-searches' }) })).join('\n')).toMatch(/driver must be one of/)
  })

  it('keeps the keyless search out of credentialEnvNames', () => {
    expect(credentialEnvNames(parsed(config({ search: cliSearch() })))).toEqual(['MODEL_KEY'])
  })
})

describe('parseProvidersConfig unknown keys', () => {
  it('are rejected at the top level, on an entry and inside auth', () => {
    expect(errorsOf({ ...config(), extra: 1 }).join('\n')).toMatch(/unknown key "extra"/)
    expect(errorsOf(config({ search: searchEntry({ querryField: 'q' }) })).join('\n')).toMatch(
      /search.*unknown key "querryField"/
    )
    expect(errorsOf(config({ models: [modelEntry({ modle: 'x' })] })).join('\n')).toMatch(
      /models\[0\].*unknown key "modle"/
    )
    expect(
      errorsOf(config({ search: searchEntry({ auth: { in: 'header', name: 'X-T', prefix: '', extra: 1 } }) })).join('\n')
    ).toMatch(/auth.*unknown key "extra"/)
    expect(errorsOf(config({ search: searchEntry({ auth: { in: 'none', name: 'X-T' } }) })).join('\n')).toMatch(
      /auth.*unknown key "name"/
    )
  })
})

describe('DOCUMENTED_KEY_ENV_NAMES', () => {
  // The README's swappable entries name these variables. The shipped file names none of them, so the bundle and
  // packaged scans take them from here: they must still look for the old key names.
  it('lists the two names the README entries use, sorted, each a valid variable name', () => {
    expect([...DOCUMENTED_KEY_ENV_NAMES]).toEqual(['CHECKFY_DEFAULT_MODEL_API_KEY', 'CHECKFY_SEARCH_API_KEY'])
    for (const name of DOCUMENTED_KEY_ENV_NAMES) {
      expect(name).toMatch(/^[A-Z][A-Z0-9_]*$/)
      expect(FORBIDDEN_ENV_PREFIXES.some((prefix) => name.startsWith(prefix))).toBe(false)
    }
    expect(credentialEnvNames(parsed(providersJson))).toEqual([])
  })

  function readmeJsonBlocks(): string[] {
    const readme = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8')
    return [...readme.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((match) => match[1])
  }

  it('the README Brave entry parses as an http-json search, and its keyEnv is in DOCUMENTED_KEY_ENV_NAMES', () => {
    const block = readmeJsonBlocks().find((text) => text.includes('"http-json"'))
    expect(block).toBeDefined()
    const snippet = JSON.parse(block as string) as unknown

    const { search } = parsed(config({ search: snippet as Obj }))

    expect(search).toEqual({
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
    })
    expect(DOCUMENTED_KEY_ENV_NAMES).toContain(search.keyEnv)
  })

  it("the README's model entry names a documented variable too", () => {
    const block = readmeJsonBlocks().find((text) => text.includes('"anthropic-messages"'))
    const { keyEnv } = JSON.parse(block as string) as { keyEnv: string }

    expect(DOCUMENTED_KEY_ENV_NAMES).toContain(keyEnv)
  })
})

describe('credentialEnvNames', () => {
  it('is unique, sorted and skips null', () => {
    expect(credentialEnvNames(parsed(providersJson))).toEqual([])

    const shared = parsed(
      config({
        search: searchEntry({ keyEnv: 'SAME_KEY' }),
        models: [
          modelEntry({ keyEnv: 'SAME_KEY' }),
          modelEntry({ id: 'local-model', endpoint: 'http://localhost:11434', keyEnv: null }),
          modelEntry({ id: 'another-model', keyEnv: 'A_KEY' })
        ]
      })
    )

    expect(credentialEnvNames(shared)).toEqual(['A_KEY', 'SAME_KEY'])
  })
})

describe('loadProvidersConfig', () => {
  it('returns the shipped config without logging', () => {
    const logError = vi.fn()

    const loaded = loadProvidersConfig(undefined, logError)

    expect(loaded?.models[0].id).toBe(CHECKFY_DEFAULT_MODEL_ID)
    expect(logError).not.toHaveBeenCalled()
  })

  it('logs and returns null for invalid input', () => {
    const logError = vi.fn()

    const loaded = loadProvidersConfig({ search: 1, models: 2 }, logError)

    expect(loaded).toBeNull()
    expect(logError).toHaveBeenCalledTimes(1)
    const message = String(logError.mock.calls[0][0])
    expect(message.startsWith('CHECKFY: providers.json is invalid: ')).toBe(true)
    expect(message).toContain('; ')
  })
})
