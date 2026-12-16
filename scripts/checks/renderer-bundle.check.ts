import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  DOCUMENTED_KEY_ENV_NAMES,
  FORBIDDEN_ENV_PREFIXES,
  credentialEnvNames,
  loadProvidersConfig
} from '../../src/main/providers/config'
import { createCredentialSource, readDevEnvText } from '../../src/main/providers/credentials'
import { listBuiltFiles } from './built-files'
import { findKeyMaterial, formatKeyFindings, isSecretFilePath } from './key-material'
import { REPO_ROOT } from './source-files'

// Builds the app with a sentinel in every credential variable, then looks for key material in out/. It is not
// part of `npm test`: the build rewrites out/ and takes a minute. Run it with `npm run check:bundle`.

const CANARY_NAME = 'CHECKFY_BUNDLE_CANARY_KEY'
const OUT_DIR = join(REPO_ROOT, 'out')
const BUILT_ENTRY_FILES = ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html']
const MAX_BUILD_OUTPUT_BYTES = 64 * 1024 * 1024

type BuiltFile = ReturnType<typeof listBuiltFiles>[number]
type SecretEntry = { name: string; value: string }

let names: string[] = []
let sentinels = new Map<string, string>()
let realSecrets: SecretEntry[] = []
let buildStartedAt = 0
let files: BuiltFile[] = []

function electronViteBin(): string {
  const packageDir = join(REPO_ROOT, 'node_modules', 'electron-vite')
  const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as { bin?: Record<string, string> }
  const bin = manifest.bin?.['electron-vite']
  if (bin === undefined) throw new Error('electron-vite declares no bin entry')
  return resolve(packageDir, bin)
}

function buildEnvironment(extra: ReadonlyMap<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    const upper = key.toUpperCase()
    if (upper === 'NODE_ENV' || upper === 'ELECTRON_RENDERER_URL' || upper.startsWith('VITEST')) continue
    env[key] = value
  }
  for (const [key, value] of extra) env[key] = value
  return env
}

function build(env: NodeJS.ProcessEnv): void {
  try {
    execFileSync(process.execPath, [electronViteBin(), 'build'], {
      cwd: REPO_ROOT,
      env,
      stdio: 'pipe',
      encoding: 'utf8',
      maxBuffer: MAX_BUILD_OUTPUT_BYTES
    })
  } catch (error) {
    const stderr = (error as { stderr?: unknown }).stderr
    throw new Error(`electron-vite build failed:\n${typeof stderr === 'string' ? stderr : String(error)}`)
  }
}

function underDirectory(file: BuiltFile, directory: string): boolean {
  return file.path.startsWith(`out/${directory}/`)
}

beforeAll(() => {
  const config = loadProvidersConfig()
  if (config === null) throw new Error('providers.json is invalid')
  // The shipped file names no key, but the README's swappable entries do: the old names stay sentinels, and a real
  // value in a developer's environment is still scanned for.
  names = [...new Set([...credentialEnvNames(config), ...DOCUMENTED_KEY_ENV_NAMES])].sort()
  const allNames = [...names, CANARY_NAME]

  sentinels = new Map()
  let index = 0
  for (const name of allNames) {
    for (const prefix of ['', ...FORBIDDEN_ENV_PREFIXES]) {
      sentinels.set(`${prefix}${name}`, `checkfy_sentinel_${index}_${randomUUID().replaceAll('-', '')}`)
      index += 1
    }
  }

  // The keys of this machine, read before the sentinels hide them. Empty on a machine without keys.
  const source = createCredentialSource({
    env: process.env,
    names,
    devEnvText: readDevEnvText({ isPackaged: false, appPath: REPO_ROOT })
  })
  realSecrets = []
  for (const name of names) {
    const value = source.get(name)
    if (value !== null) realSecrets.push({ name, value })
  }

  buildStartedAt = Date.now()
  build(buildEnvironment(sentinels))
  files = listBuiltFiles(OUT_DIR)
})

describe('the built app holds no key material', () => {
  it('the build ran with sentinel values for every credential variable', () => {
    expect(sentinels.size).toBe((names.length + 1) * 5)
    expect(new Set(sentinels.values()).size).toBe(sentinels.size)
    for (const path of BUILT_ENTRY_FILES) {
      expect(files.map((file) => file.path), path).toContain(path)
      expect(statSync(join(REPO_ROOT, path)).mtimeMs, `${path} was built by this run`).toBeGreaterThan(buildStartedAt)
    }
  })

  it('no sentinel or local credential value appears anywhere in out/', () => {
    const secrets: SecretEntry[] = [...sentinels].map(([name, value]) => ({ name, value })).concat(realSecrets)
    const findings = files
      .flatMap((file) => findKeyMaterial(file, { secrets }))
      .filter((finding) => finding.kind === 'secret-value')
    expect(formatKeyFindings(findings)).toBe('')
  })

  it('no key-shaped string appears anywhere in out/', () => {
    expect(files.length).toBeGreaterThan(0)
    const findings = files.flatMap((file) => findKeyMaterial(file))
    expect(formatKeyFindings(findings)).toBe('')
  })

  it('renderer and preload bundles never name a credential variable', () => {
    const variableNames = [...names, CANARY_NAME]
    const findings = files
      .filter((file) => underDirectory(file, 'renderer') || underDirectory(file, 'preload'))
      .flatMap((file) => findKeyMaterial(file, { variableNames }))
      .filter((finding) => finding.kind === 'variable-name')
    expect(formatKeyFindings(findings)).toBe('')
  })

  it('no env or key file is in out/', () => {
    expect(files.map((file) => file.path).filter((path) => isSecretFilePath(path))).toEqual([])
  })
})
