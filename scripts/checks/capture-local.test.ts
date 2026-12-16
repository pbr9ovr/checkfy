import { describe, expect, it } from 'vitest'
import { listSourceFiles } from './source-files'

// The automated half of "the screen image never leaves the machine": no source file that captures,
// crops or shows a screenshot may name a network API. The other half is the production CSP
// (`connect-src 'self'`) of the renderer page.

const CAPTURE_DIRS = ['src/main/capture', 'src/main/shortcuts', 'src/renderer/capture']

const files = listSourceFiles(CAPTURE_DIRS, ['.ts', '.tsx'])

// The modules that open a socket. The name is anchored by the closing quote, so `node:net` and `net`
// match but `network-helper`, `node:netconnect` and `./net` do not.
const NETWORK_MODULE = '(?:node:)?(?:https?|http2|net|tls|dgram)'
const QUOTED_NETWORK_MODULE = `(['"\`])${NETWORK_MODULE}\\1`

interface NetworkRule {
  name: string
  pattern: RegExp
}

const NETWORK_RULES: readonly NetworkRule[] = [
  { name: 'fetch(', pattern: /\bfetch\s*\(/ },
  { name: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/ },
  { name: 'WebSocket', pattern: /\bWebSocket\b/ },
  { name: 'EventSource', pattern: /\bEventSource\b/ },
  { name: 'navigator.sendBeacon', pattern: /\bsendBeacon\b/ },
  { name: 'net.request / net.fetch', pattern: /\bnet\s*\.\s*(?:request|fetch)\b/ },
  { name: 'import from a network module', pattern: new RegExp(`\\bfrom\\s*${QUOTED_NETWORK_MODULE}`) },
  { name: 'import of a network module', pattern: new RegExp(`\\bimport\\s*\\(?\\s*${QUOTED_NETWORK_MODULE}`) },
  { name: 'require of a network module', pattern: new RegExp(`\\brequire\\s*\\(\\s*${QUOTED_NETWORK_MODULE}`) },
  { name: 'shell.openExternal', pattern: /\bopenExternal\b/ }
]

/** Each use of a network API in `text`, as `rule at line`, in the order the rules are listed. */
function networkApiUses(text: string): string[] {
  const uses: string[] = []
  for (const { name, pattern } of NETWORK_RULES) {
    for (const match of text.matchAll(new RegExp(pattern.source, 'g'))) {
      uses.push(`${name} at line ${text.slice(0, match.index).split('\n').length}`)
    }
  }
  return uses
}

describe('capture code stays local', () => {
  it('scans the files it should', () => {
    const paths = files.map((file) => file.path)
    expect(paths).toContain('src/main/capture/frames.ts')
    expect(paths).toContain('src/main/shortcuts/shortcut-manager.ts')
    expect(paths).toContain('src/renderer/capture/CaptureOverlay.tsx')
  })

  it('no capture, shortcut or overlay source names a network API', () => {
    const violations = files.flatMap((file) => networkApiUses(file.text).map((use) => `${file.path}: ${use}`))
    expect(violations).toEqual([])
  })
})

// The same check for the claim review, the OCR engine and the shell pages: the text read from a screenshot,
// the screenshot itself and the text typed on the Check Text page stay in this process until Confirm, so
// none of their code may name a network API.
// History holds the claim text and the screenshots on this computer, so it gets the same scan.
const CLAIM_DIRS = ['src/main/claim', 'src/main/ocr', 'src/main/history', 'src/renderer/claim', 'src/renderer/shell']

const claimFiles = listSourceFiles(CLAIM_DIRS, ['.ts', '.tsx'])

describe('claim review, OCR and shell page code stays local', () => {
  it('scans the files it should', () => {
    const paths = claimFiles.map((file) => file.path)
    expect(paths).toContain('src/main/claim/claim-flow.ts')
    expect(paths).toContain('src/main/history/history-store.ts')
    expect(paths).toContain('src/main/history/history-ipc.ts')
    expect(paths).toContain('src/main/ocr/tesseract-engine.ts')
    expect(paths).toContain('src/renderer/claim/ClaimReview.tsx')
    expect(paths).toContain('src/renderer/shell/Shell.tsx')
  })

  it('claim review, OCR and shell page code has no network access', () => {
    const violations = claimFiles.flatMap((file) =>
      networkApiUses(file.text).map((use) => `${file.path}: ${use}`)
    )
    expect(violations).toEqual([])
  })
})

describe('the network API matcher', () => {
  const flagged: readonly string[] = [
    "const response = await fetch('https://example.invalid/')",
    'fetch (url)',
    'window.fetch(url)',
    'const request = new XMLHttpRequest()',
    "const socket = new WebSocket('wss://example.invalid/')",
    "const stream = new EventSource('/events')",
    "navigator.sendBeacon('/log', blob)",
    'const req = net.request(url)',
    'await net.fetch(url)',
    "import http from 'http'",
    "import https from 'node:https'",
    "import { createServer } from 'node:http2'",
    "import net from 'net'",
    "import { connect } from 'node:tls'",
    "import dgram from 'dgram'",
    "import type { Socket } from 'node:net'",
    "export { request } from 'node:https'",
    'import {\n  request\n} from "node:http"',
    "import 'http'",
    'import `node:net`',
    "const http = require('http')",
    'const tls = require("node:tls")',
    "const dgram = require(`dgram`)",
    "const net = await import('node:net')",
    "const https = await import ( 'https' )",
    "shell.openExternal('https://example.invalid/')"
  ]

  const spared: readonly string[] = [
    "import { desktopCapturer } from 'electron'",
    "import { spawn } from 'node:child_process'",
    "import { helper } from './network-helper'",
    "import { helper } from 'network-helper'",
    "import { connect } from 'node:netconnect'",
    "import { request } from './http'",
    "import { request } from '../net'",
    "import { server } from '@scope/http'",
    "import { readFileSync } from 'node:fs'",
    "const mod = require('httpx')",
    "const mod = await import('./tls-info')",
    'const frames = await fetchFrames()',
    'prefetch(url)',
    'const refetch = 1',
    'const websocketLabel = "none"',
    'const internet = 1',
    'const shellOpen = 1',
    "const label = 'netted'"
  ]

  it('flags each network API it names', () => {
    for (const snippet of flagged) {
      expect(networkApiUses(snippet), snippet).not.toEqual([])
    }
  })

  it('spares code that only looks similar', () => {
    for (const snippet of spared) {
      expect(networkApiUses(snippet), snippet).toEqual([])
    }
  })

  it('reports the line of a use', () => {
    expect(networkApiUses("const a = 1\nconst b = 2\nawait fetch('x')")).toEqual(['fetch( at line 3'])
  })
})
