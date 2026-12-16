import { CHECKFY_DEFAULT_MODEL_ID } from '../../shared/check'
import providersJson from './providers.json'

export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue }

export type SearchDriverId = 'http-json' | 'claude-cli-search' | 'unconfigured'
// Only built drivers are listed, so the parser rejects a driver that does not exist. A provider with another
// protocol needs one new driver file and one new id here.
export type ModelDriverId = 'unconfigured' | 'anthropic-messages' | 'claude-cli'

export interface ProviderConfig {
  id: string
  driver: string
  /** The base URL. `''` for `claude-cli`, which runs the installed program and calls no URL. */
  endpoint: string
  /** The name of the environment variable that holds the key. `null` means no key is needed. */
  keyEnv: string | null
}

export type SearchAuth =
  | { in: 'header'; name: string; prefix: string }
  | { in: 'query'; name: string }
  | { in: 'none' }

export interface SearchProviderConfig extends ProviderConfig {
  driver: SearchDriverId
  method: 'GET' | 'POST'
  queryField: string
  countField: string | null
  maxResults: number
  auth: SearchAuth
  staticParams: Record<string, JsonValue>
  /** Dot paths into the response. A numeric segment indexes an array, as in `highlights.0`. */
  resultsPath: string
  urlField: string
  titleField: string
  snippetField: string
  /** Only for `claude-cli-search`: `''` or absent means the program's own default model. */
  model?: string
}

export interface ModelProviderConfig extends ProviderConfig {
  driver: ModelDriverId
  /** For `claude-cli`, `''` means the program's own default model. */
  model: string
  /** Not used by `claude-cli`, which has no token limit option. */
  maxOutputTokens: number
}

export interface ProvidersConfig {
  search: SearchProviderConfig
  models: ModelProviderConfig[]
}

// electron-vite inlines variables with these prefixes into the bundles at build time.
export const FORBIDDEN_ENV_PREFIXES = ['VITE_', 'MAIN_VITE_', 'PRELOAD_VITE_', 'RENDERER_VITE_'] as const

const ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/
const ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/
const HEADER_NAME_PATTERN = /^[A-Za-z0-9-]+$/
const DOT_PATH_PATTERN = /^[^.\s]+(\.[^.\s]+)*$/
// An alias such as `opus` or a full name such as `claude-opus-5-5`. It becomes a command-line flag value, so it
// holds no space, quote or shell character and cannot start with a hyphen.
/** The one model-name rule: the config check and the driver's own check both use it. */
export const CLAUDE_MODEL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,63}$/
const CREDENTIAL_NAME_PATTERN = /key|token|secret|password|auth/i
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])

const SEARCH_DRIVERS: readonly SearchDriverId[] = ['http-json', 'claude-cli-search', 'unconfigured']
const MODEL_DRIVERS: readonly ModelDriverId[] = ['unconfigured', 'anthropic-messages', 'claude-cli']

const MAX_RESULTS_RANGE = { min: 1, max: 10 } as const
const MAX_OUTPUT_TOKENS_RANGE = { min: 1000, max: 16000 } as const
const DEFAULT_MAX_OUTPUT_TOKENS = 8000

const SEARCH_KEYS = [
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
] as const
const MODEL_KEYS = ['id', 'driver', 'endpoint', 'keyEnv', 'model', 'maxOutputTokens'] as const
const MODEL_REQUIRED_KEYS = ['id', 'driver', 'endpoint', 'keyEnv', 'model'] as const
const UNCONFIGURED_KEYS = ['id', 'driver', 'keyEnv'] as const
// `claude-cli` runs the installed program on the user's own login: it has no endpoint, no key and no token limit.
const CLAUDE_CLI_KEYS = ['id', 'driver', 'keyEnv', 'model'] as const
const CLAUDE_CLI_REQUIRED_KEYS = ['id', 'driver', 'keyEnv'] as const
// `claude-cli-search` runs the same program for the web search, so it takes the same keys as `claude-cli`: it calls no
// URL, so none of the http-json fields (`endpoint`, `method`, ...) are keys of it.
const CLAUDE_CLI_SEARCH_KEYS = ['id', 'driver', 'keyEnv', 'model'] as const
const CLAUDE_CLI_SEARCH_REQUIRED_KEYS = ['id', 'driver', 'keyEnv'] as const

type Obj = Record<string, unknown>
type Result<T> = { ok: true; value: T } | { ok: false }

function isObject(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isInRange(value: unknown, range: { min: number; max: number }): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= range.min && value <= range.max
}

function isPrimitive(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || isPrimitive(value)) return true
  if (Array.isArray(value)) return value.every(isJsonValue)
  return isObject(value) && Object.values(value).every(isJsonValue)
}

function hasCredentialName(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasCredentialName)
  if (!isObject(value)) return false
  return Object.entries(value).some(([name, inner]) => CREDENTIAL_NAME_PATTERN.test(name) || hasCredentialName(inner))
}

/** Collects the problems of one entry. Messages name the entry and never echo a value. */
class Problems {
  constructor(
    private readonly label: string,
    private readonly sink: string[]
  ) {}

  add(message: string): void {
    this.sink.push(`${this.label}: ${message}`)
  }

  child(path: string): Problems {
    return new Problems(`${this.label}.${path}`, this.sink)
  }

  unknownKeys(raw: Obj, allowed: readonly string[]): void {
    for (const name of Object.keys(raw)) {
      if (!allowed.includes(name)) this.add(`unknown key "${name}"`)
    }
  }

  requireKeys(raw: Obj, required: readonly string[]): boolean {
    let complete = true
    for (const name of required) {
      if (!(name in raw)) {
        this.add(`missing required key "${name}"`)
        complete = false
      }
    }
    return complete
  }
}

function entryLabel(base: string, raw: unknown): string {
  const id = isObject(raw) ? raw.id : undefined
  return typeof id === 'string' && ID_PATTERN.test(id) ? `${base} (${id})` : base
}

function readId(raw: Obj, problems: Problems): string {
  const id = raw.id
  if (typeof id === 'string' && ID_PATTERN.test(id)) return id
  problems.add('id must be lower-case words joined by single hyphens')
  return ''
}

function readKeyEnv(raw: Obj, problems: Problems): string | null {
  const keyEnv = raw.keyEnv
  if (keyEnv === null || keyEnv === undefined) return null
  if (
    typeof keyEnv !== 'string' ||
    !ENV_NAME_PATTERN.test(keyEnv) ||
    FORBIDDEN_ENV_PREFIXES.some((prefix) => keyEnv.startsWith(prefix))
  ) {
    problems.add(
      `keyEnv must be null or an upper-case environment variable name that does not start with ${FORBIDDEN_ENV_PREFIXES.join(', ')}`
    )
    return null
  }
  return keyEnv
}

function isAllowedEndpoint(text: string): boolean {
  try {
    const url = new URL(text)
    // A username or password would put a credential in committed config, where the secrets scan cannot see it.
    if (url.username !== '' || url.password !== '') return false
    return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))
  } catch {
    return false
  }
}

function readEndpoint(raw: Obj, problems: Problems): string {
  const endpoint = raw.endpoint
  if (typeof endpoint === 'string' && isAllowedEndpoint(endpoint)) return endpoint
  problems.add('endpoint must be a URL without a username or password that is https, or http on localhost, 127.0.0.1 or [::1]')
  return ''
}

function readDriver<D extends string>(raw: Obj, known: readonly D[], problems: Problems): D | null {
  const driver = raw.driver
  const match = known.find((candidate) => candidate === driver)
  if (match === undefined) {
    problems.add(`driver must be one of ${known.join(', ')}`)
    return null
  }
  return match
}

function readNonEmptyString(raw: Obj, name: string, problems: Problems): string {
  const value = raw[name]
  if (typeof value === 'string' && value.trim() !== '') return value
  problems.add(`${name} must be a non-empty string`)
  return ''
}

function readDotPath(raw: Obj, name: string, problems: Problems): string {
  const value = raw[name]
  if (typeof value === 'string' && DOT_PATH_PATTERN.test(value)) return value
  problems.add(`${name} must be a dot path such as web.results or highlights.0`)
  return ''
}

function readAuth(raw: Obj, problems: Problems): SearchAuth {
  const none: SearchAuth = { in: 'none' }
  const auth = raw.auth
  const at = problems.child('auth')
  if (!isObject(auth)) {
    problems.add('auth must be an object')
    return none
  }
  if (auth.in === 'none') {
    at.unknownKeys(auth, ['in'])
    return none
  }
  if (auth.in === 'header') {
    at.unknownKeys(auth, ['in', 'name', 'prefix'])
    const name = typeof auth.name === 'string' && HEADER_NAME_PATTERN.test(auth.name) ? auth.name : null
    if (name === null) at.add('name must be an HTTP header name')
    const prefix = auth.prefix === undefined ? '' : auth.prefix
    if (typeof prefix !== 'string') at.add('prefix must be a string')
    if (name === null || typeof prefix !== 'string') return none
    return { in: 'header', name, prefix }
  }
  if (auth.in === 'query') {
    at.unknownKeys(auth, ['in', 'name'])
    if (typeof auth.name === 'string' && auth.name.trim() !== '') return { in: 'query', name: auth.name }
    at.add('name must be a non-empty string')
    return none
  }
  at.add('in must be header, query or none')
  return none
}

function readStaticParams(raw: Obj, method: 'GET' | 'POST' | null, problems: Problems): Record<string, JsonValue> {
  const value = raw.staticParams
  if (!isObject(value)) {
    problems.add('staticParams must be an object')
    return {}
  }
  if (hasCredentialName(value)) problems.add('staticParams has a credential-like name: put credentials in keyEnv, not in staticParams')
  if (!isJsonValue(value)) {
    problems.add('staticParams must hold JSON values only')
    return {}
  }
  if (method === 'GET' && !Object.values(value).every(isPrimitive)) {
    problems.add('staticParams values must be strings, numbers or booleans for a GET search')
    return {}
  }
  return value as Record<string, JsonValue>
}

function parseSearch(raw: unknown, sink: string[]): SearchProviderConfig | null {
  const problems = new Problems(entryLabel('search', raw), sink)
  if (!isObject(raw)) {
    problems.add('must be an object')
    return null
  }
  const before = sink.length
  const id = readId(raw, problems)
  const driver = readDriver(raw, SEARCH_DRIVERS, problems)
  const keyEnv = readKeyEnv(raw, problems)

  if (driver === 'unconfigured') {
    problems.unknownKeys(raw, UNCONFIGURED_KEYS)
    if (sink.length > before) return null
    return {
      id,
      driver,
      endpoint: '',
      keyEnv,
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
    }
  }

  if (driver === 'claude-cli-search') {
    problems.unknownKeys(raw, CLAUDE_CLI_SEARCH_KEYS)
    problems.requireKeys(raw, CLAUDE_CLI_SEARCH_REQUIRED_KEYS)
    // A name here would be a credential nobody reads.
    if (keyEnv !== null) problems.add('keyEnv must be null: claude-cli-search uses the Claude CLI login and takes no key')
    // Absent means the program's own default model; present, it must be a name.
    const model = 'model' in raw ? raw.model : ''
    if ('model' in raw && (typeof model !== 'string' || !CLAUDE_MODEL_NAME_PATTERN.test(model))) {
      problems.add('model must be a Claude model name or alias such as opus')
    }
    if (sink.length > before || typeof model !== 'string') return null
    // The HTTP fields are placeholders: this driver calls no URL and never reads them.
    return {
      id,
      driver,
      endpoint: '',
      keyEnv: null,
      method: 'GET',
      queryField: '',
      countField: null,
      maxResults: MAX_RESULTS_RANGE.max,
      auth: { in: 'none' },
      staticParams: {},
      resultsPath: '',
      urlField: '',
      titleField: '',
      snippetField: '',
      model
    }
  }

  problems.unknownKeys(raw, SEARCH_KEYS)
  if (driver === null) {
    // The driver decides which keys a complete entry needs, so only the shared checks ran.
    return null
  }
  problems.requireKeys(raw, SEARCH_KEYS)

  const endpoint = readEndpoint(raw, problems)
  const method = raw.method === 'GET' || raw.method === 'POST' ? raw.method : null
  if (method === null) problems.add('method must be GET or POST')
  const queryField = readNonEmptyString(raw, 'queryField', problems)
  const countField = raw.countField === null ? null : readNonEmptyString(raw, 'countField', problems)
  const maxResults = isInRange(raw.maxResults, MAX_RESULTS_RANGE) ? raw.maxResults : null
  if (maxResults === null) {
    problems.add(`maxResults must be an integer from ${MAX_RESULTS_RANGE.min} to ${MAX_RESULTS_RANGE.max}`)
  }
  const auth = readAuth(raw, problems)
  if (auth.in !== 'none' && keyEnv === null) problems.add('auth needs a keyEnv: header or query auth cannot work without a key')
  const staticParams = readStaticParams(raw, method, problems)
  // The search sets these names itself, and a static param of the same name would replace the query, the count or the key.
  const reserved = [queryField, countField, auth.in === 'query' ? auth.name : null]
  for (const name of Object.keys(staticParams)) {
    if (reserved.includes(name)) problems.add(`staticParams must not set ${name}: the search sets it itself`)
  }
  const resultsPath = readDotPath(raw, 'resultsPath', problems)
  const urlField = readDotPath(raw, 'urlField', problems)
  const titleField = readDotPath(raw, 'titleField', problems)
  const snippetField = readDotPath(raw, 'snippetField', problems)

  if (sink.length > before || method === null || maxResults === null) return null
  return {
    id,
    driver,
    endpoint,
    keyEnv,
    method,
    queryField,
    countField,
    maxResults,
    auth,
    staticParams,
    resultsPath,
    urlField,
    titleField,
    snippetField
  }
}

function parseModel(raw: unknown, index: number, sink: string[]): ModelProviderConfig | null {
  const problems = new Problems(entryLabel(`models[${index}]`, raw), sink)
  if (!isObject(raw)) {
    problems.add('must be an object')
    return null
  }
  const before = sink.length
  const id = readId(raw, problems)
  const driver = readDriver(raw, MODEL_DRIVERS, problems)
  const keyEnv = readKeyEnv(raw, problems)

  if (driver === 'unconfigured') {
    problems.unknownKeys(raw, UNCONFIGURED_KEYS)
    if (sink.length > before) return null
    return { id, driver, endpoint: '', keyEnv, model: '', maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS }
  }

  if (driver === 'claude-cli') {
    problems.unknownKeys(raw, CLAUDE_CLI_KEYS)
    problems.requireKeys(raw, CLAUDE_CLI_REQUIRED_KEYS)
    // A name here would be a credential nobody reads.
    if (keyEnv !== null) problems.add('keyEnv must be null: claude-cli uses the Claude CLI login and takes no key')
    // Absent means the program's own default model; present, it must be a name.
    const model = 'model' in raw ? raw.model : ''
    if ('model' in raw && (typeof model !== 'string' || !CLAUDE_MODEL_NAME_PATTERN.test(model))) {
      problems.add('model must be a Claude model name or alias such as opus')
    }
    if (sink.length > before || typeof model !== 'string') return null
    return { id, driver, endpoint: '', keyEnv: null, model, maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS }
  }

  problems.unknownKeys(raw, MODEL_KEYS)
  if (driver === null) return null
  problems.requireKeys(raw, MODEL_REQUIRED_KEYS)

  const endpoint = readEndpoint(raw, problems)
  const model = readNonEmptyString(raw, 'model', problems)
  const requested = raw.maxOutputTokens === undefined ? DEFAULT_MAX_OUTPUT_TOKENS : raw.maxOutputTokens
  const maxOutputTokens = isInRange(requested, MAX_OUTPUT_TOKENS_RANGE) ? requested : null
  if (maxOutputTokens === null) {
    problems.add(
      `maxOutputTokens must be an integer from ${MAX_OUTPUT_TOKENS_RANGE.min} to ${MAX_OUTPUT_TOKENS_RANGE.max}`
    )
  }

  if (sink.length > before || maxOutputTokens === null) return null
  return { id, driver, endpoint, keyEnv, model, maxOutputTokens }
}

function parseModels(raw: unknown, sink: string[]): ModelProviderConfig[] {
  if (!Array.isArray(raw)) {
    sink.push('models: must be an array')
    return []
  }
  const models: ModelProviderConfig[] = []
  const seen = new Set<string>()
  raw.forEach((entry, index) => {
    const model = parseModel(entry, index, sink)
    if (model === null) return
    if (seen.has(model.id)) sink.push(`models[${index}] (${model.id}): duplicate model id`)
    seen.add(model.id)
    models.push(model)
  })
  const hasDefault = raw.some((entry) => isObject(entry) && entry.id === CHECKFY_DEFAULT_MODEL_ID)
  if (!hasDefault) sink.push(`models: must contain an entry with id ${CHECKFY_DEFAULT_MODEL_ID}`)
  return models
}

export function parseProvidersConfig(
  raw: unknown
): { ok: true; config: ProvidersConfig } | { ok: false; errors: string[] } {
  if (!isObject(raw)) return { ok: false, errors: ['providers: must be an object with search and models'] }
  const errors: string[] = []
  new Problems('providers', errors).unknownKeys(raw, ['search', 'models'])

  const search = 'search' in raw ? parseSearch(raw.search, errors) : null
  if (!('search' in raw)) errors.push('providers: missing required key "search"')
  const models = 'models' in raw ? parseModels(raw.models, errors) : []
  if (!('models' in raw)) errors.push('providers: missing required key "models"')

  if (errors.length > 0 || search === null) return { ok: false, errors }
  return { ok: true, config: { search, models } }
}

export function loadProvidersConfig(
  raw: unknown = providersJson,
  logError: (message: string) => void = console.error
): ProvidersConfig | null {
  const result = parseProvidersConfig(raw)
  if (result.ok) return result.config
  logError(`CHECKFY: providers.json is invalid: ${result.errors.join('; ')}`)
  return null
}

/**
 * The names the README's swappable entries use. The app reads one only when an entry names it, and the bundle and
 * packaged scans always look for them, so a key that was once set for the old entries is still never found in a build.
 */
export const DOCUMENTED_KEY_ENV_NAMES = ['CHECKFY_DEFAULT_MODEL_API_KEY', 'CHECKFY_SEARCH_API_KEY'] as const

/** The unique, sorted names of the environment variables that hold keys. */
export function credentialEnvNames(config: ProvidersConfig): string[] {
  const names = new Set<string>()
  for (const entry of [config.search, ...config.models]) {
    if (entry.keyEnv !== null) names.add(entry.keyEnv)
  }
  return [...names].sort()
}
