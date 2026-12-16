import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DOCUMENTED_KEY_ENV_NAMES,
  FORBIDDEN_ENV_PREFIXES,
  credentialEnvNames,
  loadProvidersConfig
} from '../../src/main/providers/config'
import providersJson from '../../src/main/providers/providers.json'
import { REPO_ROOT, listSourceFiles } from './source-files'

// The static half of "keys stay in main, and only the drivers talk to the network": the renderer and the
// preload never reach the check or provider code, every network API and provider SDK sits under
// `src/main/providers/drivers/` (the one exception: Check URL's page request may import `node:http` and
// `node:https`), only the entry point reads the process environment, and the credential
// names in `providers.json` and `.env.example` are variable names that no bundler inlines.

const files = listSourceFiles(['src'], ['.ts', '.tsx'])
const mainFiles = files.filter((file) => file.path.startsWith('src/main/'))

// The module specifier of each import form: `from '…'`, `import('…')`, `import '…'`, `require('…')`.
const IMPORT_SPECIFIER =
  /\bfrom\s*(['"`])([^'"`\n]*)\1|\bimport\s*\(?\s*(['"`])([^'"`\n]*)\3|\brequire\s*\(\s*(['"`])([^'"`\n]*)\5/g

/** Each module specifier `text` imports, in order. */
function importSpecifiers(text: string): string[] {
  return Array.from(text.matchAll(IMPORT_SPECIFIER), (match) => match[2] ?? match[4] ?? match[6] ?? '')
}

// ---- renderer and preload never import main check or provider code ----

const SHARED_BY_NEITHER_SIDE = ['src/renderer/', 'src/preload/']
const MAIN_PIPELINE_SPECIFIER = /main\/(?:check|providers)/

/** Each import in `text` that names main-process check or provider code. */
function mainPipelineImports(text: string): string[] {
  return importSpecifiers(text).filter((specifier) => MAIN_PIPELINE_SPECIFIER.test(specifier))
}

// ---- network APIs and provider SDKs only in the drivers ----

const DRIVERS_DIR = 'src/main/providers/drivers/'
// The one file outside the drivers that opens a connection (Check URL's pinned page request), and only
// through `node:http` and `node:https`. Every other network use in it still fails the scan.
const PAGE_REQUEST_FILE = 'src/main/url/page-request.ts'
const PAGE_REQUEST_MODULE_USES: readonly string[] = ['import node:http', 'import node:https']

const NETWORK_PATTERNS: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  { name: 'fetch(', pattern: /(?<![\w.])fetch\s*\(/ },
  { name: 'globalThis.fetch', pattern: /\b(?:globalThis|self|window)\s*\.\s*fetch\b/ },
  { name: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/ },
  { name: 'WebSocket', pattern: /\bWebSocket\b/ },
  { name: 'EventSource', pattern: /\bEventSource\b/ },
  { name: 'net.request', pattern: /\bnet\.request\b/ },
  { name: 'net.fetch', pattern: /\bnet\.fetch\b/ }
]
const NETWORK_MODULE_SPECIFIER = /^(?:node:)?(?:http|https|http2|net|tls|dgram)$/
const PROVIDER_SDK_SPECIFIER = /^@anthropic-ai\/sdk(?:\/|$)/

/** Each network API, network module and provider SDK that `text` uses. */
function networkUses(text: string): string[] {
  const uses = NETWORK_PATTERNS.filter(({ pattern }) => pattern.test(text)).map(({ name }) => name)
  for (const specifier of importSpecifiers(text)) {
    if (NETWORK_MODULE_SPECIFIER.test(specifier) || PROVIDER_SDK_SPECIFIER.test(specifier)) {
      uses.push(`import ${specifier}`)
    }
  }
  return uses
}

// ---- check and provider code never reads process.env ----

const PROCESS_ENV = /\bprocess\s*(?:\??\.\s*env\b|\[\s*['"`]env['"`]\s*\])/
const NO_ENV_PREFIXES = ['src/main/check/', 'src/main/providers/']

// ---- .env.example and providers.json ----

const ENV_EXAMPLE_PATH = join(REPO_ROOT, '.env.example')
const ENV_ASSIGNMENT = /^([A-Z][A-Z0-9_]*)=$/
const CREDENTIAL_LIKE_NAME = /key|token|secret|password/i
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/

function loadedProviders(): NonNullable<ReturnType<typeof loadProvidersConfig>> {
  const config = loadProvidersConfig()
  if (config === null) throw new Error('providers.json did not load')
  return config
}

/** The lines of `.env.example` that are not a comment or blank, or an empty `NAME=` assignment. */
function envExampleParts(text: string): { names: string[]; other: string[] } {
  const names: string[] = []
  const other: string[] = []
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '' || line.startsWith('#')) continue
    const assignment = ENV_ASSIGNMENT.exec(line)
    if (assignment?.[1] !== undefined) names.push(assignment[1])
    else other.push(line)
  }
  return { names, other }
}

function readEnvExample(): string {
  expect(existsSync(ENV_EXAMPLE_PATH), '.env.example is missing from the repository root').toBe(true)
  return readFileSync(ENV_EXAMPLE_PATH, 'utf8')
}

/** One message per string-valued property, other than `keyEnv`, whose name looks like a credential. */
function credentialLikeProperties(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => credentialLikeProperties(item, `${path}[${index}]`))
  }
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([name, inner]) => {
    const here = path === '' ? name : `${path}.${name}`
    const own = typeof inner === 'string' && name !== 'keyEnv' && CREDENTIAL_LIKE_NAME.test(name) ? [here] : []
    return [...own, ...credentialLikeProperties(inner, here)]
  })
}

/** Every string `keyEnv` value in a parsed JSON tree, with its path. */
function keyEnvValues(value: unknown, path = ''): Array<{ path: string; value: string }> {
  if (Array.isArray(value)) return value.flatMap((item, index) => keyEnvValues(item, `${path}[${index}]`))
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([name, inner]) => {
    const here = path === '' ? name : `${path}.${name}`
    const own = name === 'keyEnv' && typeof inner === 'string' ? [{ path: here, value: inner }] : []
    return [...own, ...keyEnvValues(inner, here)]
  })
}

describe('the pipeline boundaries', () => {
  it('scans the files it should', () => {
    expect(files.some((file) => file.path.startsWith('src/renderer/'))).toBe(true)
    expect(files.some((file) => file.path.startsWith('src/preload/'))).toBe(true)
    expect(mainFiles.some((file) => file.path.startsWith('src/main/check/'))).toBe(true)
    expect(mainFiles.some((file) => file.path.startsWith('src/main/providers/'))).toBe(true)
    expect(mainFiles.some((file) => file.path === 'src/main/index.ts')).toBe(true)
    expect(mainFiles.some((file) => file.path.startsWith(DRIVERS_DIR))).toBe(true)
    expect(mainFiles.some((file) => file.path === PAGE_REQUEST_FILE)).toBe(true)
  })

  it('renderer and preload never import main check or provider code', () => {
    const violations = files
      .filter((file) => SHARED_BY_NEITHER_SIDE.some((prefix) => file.path.startsWith(prefix)))
      .flatMap((file) => mainPipelineImports(file.text).map((specifier) => `${file.path}: ${specifier}`))
    expect(violations).toEqual([])
  })

  it('in src/main, network APIs and provider SDKs appear only under src/main/providers/drivers, except node:http and node:https in src/main/url/page-request.ts', () => {
    const violations = mainFiles
      .filter((file) => !file.path.startsWith(DRIVERS_DIR))
      .flatMap((file) =>
        networkUses(file.text)
          // The named exception drops only the two module imports; any other use in that file still counts.
          .filter((use) => file.path !== PAGE_REQUEST_FILE || !PAGE_REQUEST_MODULE_USES.includes(use))
          .map((use) => `${file.path}: ${use}`)
      )
    expect(violations).toEqual([])

    // The scan is not vacuous: the drivers hold what it looks for.
    const driverUses = mainFiles
      .filter((file) => file.path.startsWith(DRIVERS_DIR))
      .flatMap((file) => networkUses(file.text))
    expect(driverUses).toContain('import @anthropic-ai/sdk')
    expect(driverUses).toContain('fetch(')
  })

  it('page-request.ts uses exactly import node:http and import node:https', () => {
    const pageRequest = mainFiles.find((file) => file.path === PAGE_REQUEST_FILE)
    expect(pageRequest, `${PAGE_REQUEST_FILE} is scanned`).toBeDefined()
    expect(networkUses(pageRequest?.text ?? '').sort()).toEqual(['import node:http', 'import node:https'])
  })

  it('check and provider code never reads process.env', () => {
    const scanned = mainFiles.filter((file) => NO_ENV_PREFIXES.some((prefix) => file.path.startsWith(prefix)))
    expect(scanned.length).toBeGreaterThan(0)
    const readers = scanned.filter((file) => PROCESS_ENV.test(file.text)).map((file) => file.path)
    expect(readers).toEqual([])
  })

  it('.env.example lists exactly credentialEnvNames(providers.json), each with an empty value, and holds nothing else but comments and blank lines', () => {
    const { names, other } = envExampleParts(readEnvExample())
    expect(other).toEqual([])
    expect([...names].sort()).toEqual(credentialEnvNames(loadedProviders()))
    expect(new Set(names).size).toBe(names.length)
  })

  it('providers.json holds variable names, never credential values', () => {
    expect(credentialLikeProperties(providersJson)).toEqual([])
    // The shipped file names no key, so the names it holds are exactly the ones credentialEnvNames reports: none.
    const keyEnvs = keyEnvValues(providersJson)
    expect(keyEnvs.map((entry) => entry.value).sort()).toEqual(credentialEnvNames(loadedProviders()))
    for (const { path, value } of keyEnvs) {
      expect(ENV_NAME.test(value), path).toBe(true)
    }
    // The names the README's swappable entries use are checked the same way, so this loop is never empty.
    expect(DOCUMENTED_KEY_ENV_NAMES.length).toBeGreaterThan(0)
    for (const name of DOCUMENTED_KEY_ENV_NAMES) {
      expect(ENV_NAME.test(name), name).toBe(true)
    }
  })

  it('no credential variable name starts with a bundler-inlined prefix', () => {
    const providerNames = [...credentialEnvNames(loadedProviders()), ...DOCUMENTED_KEY_ENV_NAMES]
    expect(providerNames.length).toBeGreaterThan(0)
    const { names } = envExampleParts(readEnvExample())
    const inlined = [...providerNames, ...names].filter((name) =>
      FORBIDDEN_ENV_PREFIXES.some((prefix) => name.startsWith(prefix))
    )
    expect(inlined).toEqual([])
  })
})

describe('the main check and provider import matcher', () => {
  const flagged: readonly string[] = [
    "import { x } from '../../main/check/check-service'",
    "import type { AdapterRegistry } from '../main/providers/registry'",
    "export { y } from '../../main/check/adapters'",
    "await import('../main/check/pipeline')",
    "import '../main/providers/side-effect'",
    "const mod = require('../../main/providers/config')",
    'import {\n  x\n} from "../../main/check/check-service"'
  ]

  const spared: readonly string[] = [
    "import type { CheckResult } from '../../shared/check'",
    "import './check.css'",
    "import { CheckView } from './check/CheckView'",
    "import { desktopCapturer } from 'electron'",
    "const mod = await import('./providers/ProviderList')",
    "const label = 'main/check is a path'"
  ]

  it('flags each import of main check or provider code it names', () => {
    for (const snippet of flagged) {
      expect(mainPipelineImports(snippet), snippet).not.toEqual([])
    }
  })

  it('spares code that only looks similar', () => {
    for (const snippet of spared) {
      expect(mainPipelineImports(snippet), snippet).toEqual([])
    }
  })

  it('reads the specifier of every import form', () => {
    expect(importSpecifiers("import a from './a'\nimport('./b')\nimport './c'\nrequire('./d')")).toEqual([
      './a',
      './b',
      './c',
      './d'
    ])
  })
})

describe('the network matcher', () => {
  const flagged: readonly string[] = [
    "const response = await fetch('https://example.org')",
    'fetch(url)',
    '  return fetch (url, init)',
    'await globalThis.fetch(url)',
    'const request = new XMLHttpRequest()',
    'const socket = new WebSocket(url)',
    'const source = new EventSource(url)',
    'const request = net.request(url)',
    'const response = await net.fetch(url)',
    "import { get } from 'node:https'",
    "import http from 'http'",
    "import { connect } from 'node:net'",
    "import tls from 'tls'",
    "import dgram from 'node:dgram'",
    "import http2 from 'node:http2'",
    "import Anthropic from '@anthropic-ai/sdk'",
    "import { x } from '@anthropic-ai/sdk/resources'",
    "const sdk = require('@anthropic-ai/sdk')"
  ]

  const spared: readonly string[] = [
    'const online = net.isOnline()',
    "import { app, net } from 'electron'",
    'const response = await deps.fetch(url)',
    'return this.fetch(url)',
    'const fetcher = prefetch(url)',
    'const refetch = 1',
    'type HttpFetch = (url: string) => Promise<Response>',
    "import { createServer } from './http-server'",
    "import { x } from './network'",
    "import { y } from 'node:path'",
    "import { z } from '@anthropic-ai/other'",
    "const label = 'ping the net'"
  ]

  it('flags each network API, network module and provider SDK it names', () => {
    for (const snippet of flagged) {
      expect(networkUses(snippet), snippet).not.toEqual([])
    }
  })

  it('spares code that only looks similar', () => {
    for (const snippet of spared) {
      expect(networkUses(snippet), snippet).toEqual([])
    }
  })
})

describe('the process.env matcher', () => {
  it('flags each way to read the environment and spares similar text', () => {
    for (const snippet of ['process.env.KEY', 'const { env } = process.env', "process['env'].KEY", 'process?.env', 'process\n  .env']) {
      expect(PROCESS_ENV.test(snippet), snippet).toBe(true)
    }
    for (const snippet of ['const processEnv = {}', 'env.CHECKFY_KEY', 'process.exit(1)', "const text = 'environment'"]) {
      expect(PROCESS_ENV.test(snippet), snippet).toBe(false)
    }
  })
})

describe('the credential name matchers', () => {
  it('finds a credential-like property that holds a string, except keyEnv', () => {
    const bad = {
      search: { keyEnv: 'CHECKFY_SEARCH_API_KEY', apiKey: 'abc', staticParams: { token: 'abc', safe: 'x' } },
      models: [{ keyEnv: null, password: 'abc', secretNumber: 7 }]
    }
    expect(credentialLikeProperties(bad)).toEqual([
      'search.apiKey',
      'search.staticParams.token',
      'models[0].password'
    ])
    expect(credentialLikeProperties({ search: { keyEnv: 'CHECKFY_SEARCH_API_KEY' } })).toEqual([])
  })

  it('collects every keyEnv string, at any depth', () => {
    const found = keyEnvValues({ search: { keyEnv: 'A_KEY' }, models: [{ keyEnv: 'b' }, { keyEnv: null }] })
    expect(found).toEqual([
      { path: 'search.keyEnv', value: 'A_KEY' },
      { path: 'models[0].keyEnv', value: 'b' }
    ])
    expect(ENV_NAME.test('b')).toBe(false)
  })

  it('reads .env.example lines: names with empty values, comments and blanks', () => {
    const parts = envExampleParts('# note\n\nA_KEY=\r\nB_KEY=value\nC_KEY =\nplain text\n')
    expect(parts.names).toEqual(['A_KEY'])
    expect(parts.other).toEqual(['B_KEY=value', 'C_KEY =', 'plain text'])
  })
})
