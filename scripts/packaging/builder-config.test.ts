import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP_ID } from '../../src/shared/app-id'
import { REPO_ROOT } from '../checks/source-files'
import { findBannedWording } from '../checks/wording-rules'
import { runtimePackageDirs } from './runtime-deps'

interface BuilderConfig {
  appId: string
  productName: string
  files: string[]
  asarUnpack: string[]
  publish: unknown
  win: { target: unknown; icon: string }
  nsis: { createStartMenuShortcut: boolean; shortcutName: string }
  [key: string]: unknown
}

interface Manifest {
  productName: string
  description: string
  scripts: Record<string, string>
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(join(REPO_ROOT, file), 'utf8')) as T
}

const config = readJson<BuilderConfig>('electron-builder.json')
const manifest = readJson<Manifest>('package.json')

const OTHER_PLATFORM_KEYS = [
  'mac',
  'mas',
  'dmg',
  'pkg',
  'linux',
  'appImage',
  'snap',
  'deb',
  'rpm',
  'flatpak',
  'appx',
  'portable',
  'squirrelWindows'
]

const EXCLUSIONS = [
  '!out/main/icon.ico',
  '!**/*.map',
  '!**/.env',
  '!**/.env.*',
  '!**/*.{pem,key,p12,pfx,keystore,secret}',
  '!**/credentials*.json',
  '!**/secrets/**'
]

const TESSERACT_ROOTS = ['tesseract.js', '@tesseract.js-data/eng']
const NODE_MODULES_SEGMENT = 'node_modules/'
const UNPACK_ENTRY = /^node_modules\/(?:@[^/]+\/)?[^/]+\/\*\*$/
const TOP_LEVEL_PACKAGE = /^node_modules\/(?:@[^/]+\/)?[^/]+/

function allKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(allKeys)
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, child]) => [key, ...allKeys(child)])
  }
  return []
}

describe('electron-builder config', () => {
  it('appId equals APP_ID', () => {
    expect(config.appId).toBe(APP_ID)
  })

  it('productName is CHECKIFY in the builder config and package.json', () => {
    expect(config.productName).toBe('CHECKIFY')
    expect(manifest.productName).toBe('CHECKIFY')
  })

  it('the only target is Windows NSIS x64', () => {
    for (const key of OTHER_PLATFORM_KEYS) {
      expect(config, key).not.toHaveProperty(key)
    }
    expect(config.win.target).toEqual([{ target: 'nsis', arch: ['x64'] }])
  })

  it('the package script builds for Windows only', () => {
    const script = manifest.scripts.package
    expect(script).toContain('--win')
    expect(script).toContain('--publish never')
    for (const flag of ['--mac', '--linux', ' -m', ' -l', '-mwl']) {
      expect(script, flag).not.toContain(flag)
    }
  })

  it('the NSIS installer keeps the Start Menu shortcut that carries the AppUserModelID', () => {
    expect(config.nsis.createStartMenuShortcut).toBe(true)
    expect(config.nsis.shortcutName).toBe('CHECKIFY')
  })

  it('files ship only the build output and exclude env and key files', () => {
    expect(config.files).toEqual(expect.arrayContaining(['out/**/*', 'package.json', ...EXCLUSIONS]))
    for (const entry of config.files) {
      expect(entry, entry).not.toMatch(/^(?:src|tests|scripts)/)
    }
  })

  it('asarUnpack covers the runtime tree of tesseract.js and the English data', () => {
    for (const entry of config.asarUnpack) {
      expect(entry).toMatch(UNPACK_ENTRY)
    }
    const prefixes = config.asarUnpack.map((entry) => entry.slice(0, -'/**'.length))
    const uncovered = runtimePackageDirs(TESSERACT_ROOTS, REPO_ROOT).filter(
      (dir) => !prefixes.some((prefix) => dir === prefix || dir.startsWith(`${prefix}/`))
    )
    const missing = [...new Set(uncovered.map((dir) => `${TOP_LEVEL_PACKAGE.exec(dir)![0]}/**`))]
    expect(missing, `add these to asarUnpack in electron-builder.json:\n${missing.join('\n')}`).toEqual([])
  })

  it('asarUnpack also covers the top-level copy of every nested package', () => {
    // electron-builder moves a package nested under another one (node_modules/a/node_modules/b) to
    // node_modules/b in app.asar, so the entry for `a` no longer reaches it. A worker thread loads `a` from
    // app.asar.unpacked and looks for `b` there, so `b` needs an entry of its own.
    const prefixes = config.asarUnpack.map((entry) => entry.slice(0, -'/**'.length))
    const hoisted = runtimePackageDirs(TESSERACT_ROOTS, REPO_ROOT).map(
      (dir) => `node_modules/${dir.slice(dir.lastIndexOf(NODE_MODULES_SEGMENT) + NODE_MODULES_SEGMENT.length)}`
    )
    const missing = [...new Set(hoisted)].filter((dir) => !prefixes.includes(dir)).map((dir) => `${dir}/**`)
    expect(missing, `add these to asarUnpack in electron-builder.json:\n${missing.join('\n')}`).toEqual([])
  })

  it('no signing or publishing secret is in the config', () => {
    expect(allKeys(config).filter((key) => /password|cscLink|cscKey|certificate|token/i.test(key))).toEqual([])
    expect(config.publish).toBeNull()
  })

  it('installer strings have no banned wording', () => {
    for (const text of [config.productName, config.nsis.shortcutName, manifest.description]) {
      expect(findBannedWording(text), text).toEqual([])
    }
  })

  it('the Windows icon is the generated palette icon', () => {
    expect(config.win.icon).toBe('out/main/icon.ico')
  })
})
