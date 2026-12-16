import { posix } from 'node:path'
import { describe, expect, it } from 'vitest'
import { listSourceFiles } from './source-files'

// The static half of "Check URL can never start a check, never logs, and never turns TLS checks off":
// the page-fetching folder imports only its own files, `src/shared`, the window IPC helper and a few Node
// modules, so URL code cannot reach the check, provider, claim or result code; it writes nothing to the
// console, because an error object can hold a host name; and the one file that opens a connection keeps
// certificate checks on. Comments in this file may name anything: test files are not scanned.

const URL_DIR = 'src/main/url'
const PAGE_REQUEST_FILE = 'src/main/url/page-request.ts'

const urlFiles = listSourceFiles([URL_DIR], ['.ts'])

// The module specifier of each import form: `from '…'`, `import('…')`, `import '…'`, `require('…')`.
const IMPORT_SPECIFIER =
  /\bfrom\s*(['"`])([^'"`\n]*)\1|\bimport\s*\(?\s*(['"`])([^'"`\n]*)\3|\brequire\s*\(\s*(['"`])([^'"`\n]*)\5/g

// A block comment, or a line comment that does not follow `:` (the `//` of a web address in a string).
// Prose such as "from `::` shorthand" reads as `from '::'` to IMPORT_SPECIFIER, and a commented-out
// import is not an import, so comments are removed before the specifiers are read.
const COMMENT = /\/\*[\s\S]*?\*\/|(?<![:\\])\/\/[^\n]*/g

/** Each module specifier `text` imports outside a comment, in order. */
function importSpecifiers(text: string): string[] {
  return Array.from(text.replace(COMMENT, '').matchAll(IMPORT_SPECIFIER), (match) => match[2] ?? match[4] ?? match[6] ?? '')
}

// ---- imports ----

const NODE_MODULES_ANYWHERE: ReadonlySet<string> = new Set(['node:zlib'])
const NODE_MODULES_IN_PAGE_REQUEST: ReadonlySet<string> = new Set(['node:http', 'node:https', 'node:dns/promises'])
const WINDOW_IPC = 'src/main/window-ipc'

function isInside(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}/`)
}

/** Each import in the file at `path` that a file in `src/main/url` may not make. */
function importViolations(path: string, text: string): string[] {
  return importSpecifiers(text).filter((specifier) => {
    if (specifier.startsWith('.')) {
      const resolved = posix.normalize(posix.join(posix.dirname(path), specifier))
      return !(isInside(resolved, URL_DIR) || isInside(resolved, 'src/shared') || isInside(resolved, WINDOW_IPC))
    }
    if (NODE_MODULES_ANYWHERE.has(specifier)) return false
    return !(path === PAGE_REQUEST_FILE && NODE_MODULES_IN_PAGE_REQUEST.has(specifier))
  })
}

// ---- logging ----

const CONSOLE_USE = /\bconsole\s*\./

// ---- TLS checks ----

const TLS_SWITCHES = ['rejectUnauthorized', 'NODE_TLS_REJECT_UNAUTHORIZED', 'checkServerIdentity'] as const

/** Each way to turn certificate checks off, or tune them, that `text` names. */
function tlsSwitches(text: string): string[] {
  return TLS_SWITCHES.filter((name) => text.includes(name))
}

describe('the url boundaries', () => {
  it('scans the files it should', () => {
    const paths = urlFiles.map((file) => file.path)
    expect(paths).toContain(PAGE_REQUEST_FILE)
    expect(paths).toContain('src/main/url/url-target.ts')
    expect(paths).toContain('src/main/url/headline.ts')
    expect(paths.every((path) => path.startsWith(`${URL_DIR}/`) && !path.includes('.test.'))).toBe(true)
  })

  it('src/main/url imports only its own folder, src/shared, window-ipc, node:zlib, and node:http, node:https and node:dns/promises in page-request.ts only', () => {
    const violations = urlFiles.flatMap((file) =>
      importViolations(file.path, file.text).map((specifier) => `${file.path}: ${specifier}`)
    )
    expect(violations).toEqual([])
  })

  it('no file in src/main/url writes to the console', () => {
    const writers = urlFiles.filter((file) => CONSOLE_USE.test(file.text)).map((file) => file.path)
    expect(writers).toEqual([])
  })

  it('page-request.ts never turns certificate checks off', () => {
    const pageRequest = urlFiles.find((file) => file.path === PAGE_REQUEST_FILE)
    expect(pageRequest, `${PAGE_REQUEST_FILE} is scanned`).toBeDefined()
    expect(tlsSwitches(pageRequest?.text ?? '')).toEqual([])
  })
})

describe('the url boundary matchers', () => {
  const HEADLINE = 'src/main/url/headline.ts'

  const flagged: ReadonlyArray<{ path: string; snippet: string }> = [
    { path: HEADLINE, snippet: "import { x } from '../check/check-service'" },
    { path: HEADLINE, snippet: "import type { Provider } from '../providers/registry'" },
    { path: HEADLINE, snippet: "import { y } from '../claim/claim-flow'" },
    { path: HEADLINE, snippet: "import { z } from '../result/result-window'" },
    { path: HEADLINE, snippet: "import { app } from 'electron'" },
    { path: HEADLINE, snippet: "import http from 'node:http'" },
    { path: HEADLINE, snippet: "import { lookup } from 'node:dns/promises'" },
    { path: HEADLINE, snippet: "import { readFileSync } from 'node:fs'" },
    { path: HEADLINE, snippet: "const sdk = require('@anthropic-ai/sdk')" },
    { path: PAGE_REQUEST_FILE, snippet: "import http from 'http'" },
    { path: PAGE_REQUEST_FILE, snippet: "import net from 'node:net'" },
    { path: PAGE_REQUEST_FILE, snippet: "import tls from 'node:tls'" },
    { path: HEADLINE, snippet: "import { app } from 'electron' // trailing comment" },
    { path: HEADLINE, snippet: "const home = 'https://news.example/'\nimport { app } from 'electron'" }
  ]

  const spared: ReadonlyArray<{ path: string; snippet: string }> = [
    { path: HEADLINE, snippet: "import { COPY } from '../../shared/copy'" },
    { path: HEADLINE, snippet: "import { URL_INPUT_MAX_LENGTH } from '../../shared/url-claim'" },
    { path: HEADLINE, snippet: "import { checkPageUrl } from './url-target'" },
    { path: HEADLINE, snippet: "import { send } from '../window-ipc'" },
    { path: HEADLINE, snippet: "import { gunzipSync } from 'node:zlib'" },
    { path: PAGE_REQUEST_FILE, snippet: "import * as http from 'node:http'" },
    { path: PAGE_REQUEST_FILE, snippet: "import * as https from 'node:https'" },
    { path: PAGE_REQUEST_FILE, snippet: "import { lookup } from 'node:dns/promises'" },
    { path: PAGE_REQUEST_FILE, snippet: "import { UrlFetchError } from './fetch-error'" },
    { path: HEADLINE, snippet: "// import { app } from 'electron'" },
    { path: HEADLINE, snippet: "/** Eight groups, from `::` shorthand and a tail. */\nimport { y } from './x'" }
  ]

  it("flags `import { x } from '../check/check-service'`, `import { app } from 'electron'`, `import http from 'node:http'` in headline.ts, and `console.log(`, and spares `import { COPY } from '../../shared/copy'`", () => {
    for (const { path, snippet } of flagged) {
      expect(importViolations(path, snippet), `${path}: ${snippet}`).not.toEqual([])
    }
    for (const { path, snippet } of spared) {
      expect(importViolations(path, snippet), `${path}: ${snippet}`).toEqual([])
    }

    for (const snippet of ['console.log(x)', 'console\n  .error(e)', 'void console.warn(1)']) {
      expect(CONSOLE_USE.test(snippet), snippet).toBe(true)
    }
    for (const snippet of ['const consoleLevel = 1', 'logger.log(x)', "const word = 'console'"]) {
      expect(CONSOLE_USE.test(snippet), snippet).toBe(false)
    }

    expect(tlsSwitches('{ rejectUnauthorized: false }')).toEqual(['rejectUnauthorized'])
    expect(tlsSwitches("process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0'")).toEqual(['NODE_TLS_REJECT_UNAUTHORIZED'])
    expect(tlsSwitches('{ checkServerIdentity: () => undefined }')).toEqual(['checkServerIdentity'])
    expect(tlsSwitches('{ hostname, port, agent }')).toEqual([])
  })
})
