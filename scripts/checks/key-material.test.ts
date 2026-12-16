import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MIN_SECRET_LENGTH } from '../../src/main/providers/credentials'
import {
  KEY_SHAPED_PATTERNS,
  findKeyMaterial,
  formatKeyFindings,
  isSecretFilePath,
  maskSecret
} from './key-material'
import { REPO_ROOT, listSourceFiles } from './source-files'

// Fixture keys are assembled at runtime, so this file holds nothing key-shaped.
const FIXTURES: Record<string, string[]> = {
  'private-key-pem': ['-----BEGIN ' + 'PRIVATE KEY-----', '-----BEGIN ' + 'RSA PRIVATE KEY-----'],
  'anthropic-style-key': ['sk-' + 'ant-' + 'a'.repeat(30)],
  'sk-style-key': ['sk-' + 'a'.repeat(30), 'sk-' + 'proj-' + 'a'.repeat(30), 'sk-' + 'svcacct-' + 'a'.repeat(30)],
  'google-api-key': ['AI' + 'za' + 'a'.repeat(35)],
  'tavily-style-key': ['tv' + 'ly-' + 'a'.repeat(20)],
  'aws-access-key-id': ['AK' + 'IA' + 'A'.repeat(16)],
  'github-token': ['gh' + 'p_' + 'a'.repeat(36), 'github' + '_pat_' + 'a'.repeat(30)],
  'bearer-literal': ['Bea' + 'rer ' + 'a'.repeat(24)],
  'key-assignment': ['api' + '_key = "' + 'a'.repeat(20) + '"', '"x-api' + '-key": "' + 'a'.repeat(20) + '"']
}

const ORDINARY_BUNDLE_TEXT = [
  'disk-cache',
  'task-runner',
  '"Bearer "+e',
  '{"x-api-key":t}',
  'headers:{Authorization:`Bearer ${t}`}',
  '/key|token|secret|password|auth/i',
  'const a=r.useState(null),[b,c]=a;return r.createElement("div",{className:"app",onClick:()=>c(!b)},b)',
  'function Ie(e,t){return e.key===t.key&&e.token!==void 0}',
  'access_token=null;client_secret=void 0'
]

function ids(findings: ReturnType<typeof findKeyMaterial>): string[] {
  return findings.map((finding) => finding.id)
}

describe('KEY_SHAPED_PATTERNS', () => {
  it('has the g flag on every pattern and one entry per id', () => {
    expect(new Set(KEY_SHAPED_PATTERNS.map((entry) => entry.id)).size).toBe(KEY_SHAPED_PATTERNS.length)
    for (const entry of KEY_SHAPED_PATTERNS) expect(entry.pattern.flags).toContain('g')
  })

  it('has a fixture for every id', () => {
    expect(Object.keys(FIXTURES).sort()).toEqual(KEY_SHAPED_PATTERNS.map((entry) => entry.id).sort())
  })

  it('each KEY_SHAPED_PATTERNS entry catches its fixture', () => {
    for (const entry of KEY_SHAPED_PATTERNS) {
      for (const fixture of FIXTURES[entry.id]) {
        const findings = findKeyMaterial({ path: 'fixture.txt', text: `before ${fixture} after` })
        expect(ids(findings), `${entry.id}: ${maskSecret(fixture)}`).toContain(entry.id)
        const hit = findings.find((finding) => finding.id === entry.id)
        expect(hit?.kind).toBe('key-shaped')
        expect(hit?.offset).toBeGreaterThanOrEqual('before '.length)
      }
    }
  })

  it('ordinary bundle text passes', () => {
    for (const text of ORDINARY_BUNDLE_TEXT) {
      expect(findKeyMaterial({ path: 'out/main/index.js', text }), text).toEqual([])
    }
  })

  it('keeps no lastIndex state between calls', () => {
    const file = { path: 'a.txt', text: FIXTURES['anthropic-style-key'][0] }
    const first = findKeyMaterial(file)
    expect(findKeyMaterial(file)).toEqual(first)
    for (const entry of KEY_SHAPED_PATTERNS) expect(entry.pattern.lastIndex).toBe(0)
  })

  it('reports one finding per match, with the file path, the offset and a masked preview', () => {
    const key = FIXTURES['tavily-style-key'][0]
    const text = `x ${key} y ${key}`
    const findings = findKeyMaterial({ path: 'dir/a.js', text })
    expect(findings.map((finding) => [finding.file, finding.offset])).toEqual([
      ['dir/a.js', 2],
      ['dir/a.js', text.lastIndexOf(key)]
    ])
    for (const finding of findings) {
      expect(finding.preview).toBe(maskSecret(key))
      expect(finding.preview).not.toContain(key)
    }
  })
})

describe('secret values', () => {
  const value = 'zq9' + 'Xw2' + 'pLm7' + 'Rt'

  it('a secret value is found and reported by name only', () => {
    const text = `const a = "${value}"; const b = '${value}'`
    const findings = findKeyMaterial(
      { path: 'out/main/index.js', text },
      { secrets: [{ name: 'CHECKFY_SEARCH_API_KEY', value }] }
    )
    expect(findings.map((finding) => [finding.kind, finding.id, finding.offset])).toEqual([
      ['secret-value', 'CHECKFY_SEARCH_API_KEY', text.indexOf(value)],
      ['secret-value', 'CHECKFY_SEARCH_API_KEY', text.lastIndexOf(value)]
    ])
    for (const finding of findings) {
      expect(finding.preview).toBe('[value of CHECKFY_SEARCH_API_KEY]')
      expect(JSON.stringify(finding)).not.toContain(value)
    }
    expect(formatKeyFindings(findings)).not.toContain(value)
  })

  it('secret values shorter than MIN_SECRET_LENGTH are ignored', () => {
    expect(MIN_SECRET_LENGTH).toBe(8)
    const short = 'abcdefg'
    expect(short.length).toBe(MIN_SECRET_LENGTH - 1)
    expect(findKeyMaterial({ path: 'a.js', text: `x ${short} y` }, { secrets: [{ name: 'SHORT', value: short }] })).toEqual([])
    const exact = 'abcdefgh'
    expect(
      ids(findKeyMaterial({ path: 'a.js', text: `x ${exact} y` }, { secrets: [{ name: 'EXACT', value: exact }] }))
    ).toEqual(['EXACT'])
  })
})

describe('variable names', () => {
  it('variable names are found when listed', () => {
    const text = 'process.env.CHECKFY_DEFAULT_MODEL_API_KEY; CHECKFY_SEARCH_API_KEY'
    const findings = findKeyMaterial(
      { path: 'a.js', text },
      { variableNames: ['CHECKFY_DEFAULT_MODEL_API_KEY', 'CHECKFY_SEARCH_API_KEY'] }
    )
    expect(findings.map((finding) => [finding.kind, finding.id, finding.offset])).toEqual([
      ['variable-name', 'CHECKFY_DEFAULT_MODEL_API_KEY', text.indexOf('CHECKFY_DEFAULT_MODEL_API_KEY')],
      ['variable-name', 'CHECKFY_SEARCH_API_KEY', text.indexOf('CHECKFY_SEARCH_API_KEY')]
    ])
  })

  it('finds nothing when no name is listed, and skips an empty name', () => {
    expect(findKeyMaterial({ path: 'a.js', text: 'CHECKFY_SEARCH_API_KEY' })).toEqual([])
    expect(findKeyMaterial({ path: 'a.js', text: 'abc' }, { variableNames: [''] })).toEqual([])
  })
})

describe('maskSecret', () => {
  it('maskSecret keeps four characters and the length', () => {
    expect(maskSecret('abcdefghij')).toBe('abcd…(10 chars)')
    expect(maskSecret('abc')).toBe('abc…(3 chars)')
  })
})

describe('formatKeyFindings', () => {
  it('gives one line per finding and never a raw value', () => {
    const key = FIXTURES['github-token'][0]
    const findings = findKeyMaterial({ path: 'out/a.js', text: `;${key}` })
    const lines = formatKeyFindings(findings).split('\n')
    expect(lines).toEqual([`out/a.js:1 key-shaped github-token ${maskSecret(key)}`])
    expect(formatKeyFindings(findings)).not.toContain(key)
    expect(formatKeyFindings([])).toBe('')
  })
})

describe('isSecretFilePath', () => {
  it("isSecretFilePath matches the repo's ignored names", () => {
    for (const path of [
      '.env',
      'out/.env.local',
      '.env.example',
      'a/b/api.key',
      'sign.PFX',
      'credentials.json',
      'secrets/x.txt',
      'token.secret'
    ]) {
      expect(isSecretFilePath(path), path).toBe(true)
    }
    for (const path of ['out/main/index.js', 'envelope.js', 'keyboard.css']) {
      expect(isSecretFilePath(path), path).toBe(false)
    }
  })

  it('reads a Windows path the same way', () => {
    expect(isSecretFilePath('out\\.env.local')).toBe(true)
    expect(isSecretFilePath('dist\\secrets\\a.txt')).toBe(true)
    expect(isSecretFilePath('out\\main\\index.js')).toBe(false)
  })

  it('matches credentials files by name and case', () => {
    expect(isSecretFilePath('config/Credentials-prod.JSON')).toBe(true)
    expect(isSecretFilePath('credentials.txt')).toBe(false)
  })
})

describe('committed files', () => {
  it('no committed source or config file holds key material', () => {
    const files = listSourceFiles(['src', 'config', 'scripts', 'tests'], ['.ts', '.tsx', '.css', '.html', '.json'])
    for (const path of ['package.json', 'electron-builder.json', '.env.example', 'src/main/providers/providers.json']) {
      const absolute = join(REPO_ROOT, path)
      if (existsSync(absolute)) files.push({ path, text: readFileSync(absolute, 'utf8') })
    }
    expect(files.length).toBeGreaterThan(0)
    expect(files.map((file) => file.path)).toContain('scripts/checks/key-material.ts')
    const findings = files.flatMap((file) => findKeyMaterial(file))
    expect(formatKeyFindings(findings)).toBe('')
  })
})
