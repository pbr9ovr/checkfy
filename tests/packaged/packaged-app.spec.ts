import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { extractFile, listPackage, statFile } from '@electron/asar'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { contentSecurityPolicy } from '../../config/csp'
import { findKeyMaterial, formatKeyFindings, isSecretFilePath } from '../../scripts/checks/key-material'
import type { KeyFinding } from '../../scripts/checks/key-material'
import { runtimePackageDirs } from '../../scripts/packaging/runtime-deps'
import { CLAIM_SMOKE_HOOKS_KEY } from '../../src/main/claim/claim-smoke-hooks'
import { resolveTesseractPaths } from '../../src/main/ocr/tesseract-engine'
import { DOCUMENTED_KEY_ENV_NAMES, credentialEnvNames, loadProvidersConfig } from '../../src/main/providers/config'
import { createCredentialSource, readDevEnvText } from '../../src/main/providers/credentials'
import { RESULT_SMOKE_HOOKS_KEY } from '../../src/main/result/result-smoke'
import { SMOKE_HOOKS_KEY } from '../../src/main/smoke-hooks'
import { COPY } from '../../src/shared/copy'
import { openShellPage } from '../smoke/support/shell'

// The packaged app, after `npm run package`: what dist/ holds, what app.asar holds, where tesseract's files
// are, and how dist/win-unpacked/CHECKIFY.exe starts. It runs only through playwright.packaged.config.ts.

const REPO_ROOT = path.resolve(__dirname, '..', '..')
const DIST_DIR = path.join(REPO_ROOT, 'dist')
const UNPACKED_APP_DIR = path.join(DIST_DIR, 'win-unpacked')
const RESOURCES_DIR = path.join(UNPACKED_APP_DIR, 'resources')
const ASAR_FILE = path.join(RESOURCES_DIR, 'app.asar')
const UNPACKED_MODULES_DIR = path.join(RESOURCES_DIR, 'app.asar.unpacked')
const EXECUTABLE = path.join(UNPACKED_APP_DIR, 'CHECKIFY.exe')

const PACKAGE_VERSION = (
  JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string }
).version
const INSTALLER = path.join(DIST_DIR, `CHECKIFY-Setup-${PACKAGE_VERSION}.exe`)

const OTHER_PLATFORM_OR_PACKAGE = /^(mac|linux)|\.(dmg|pkg|AppImage|deb|rpm|snap)$/i
const NODE_MODULES_SEGMENT = 'node_modules/'
const ASAR_ROOT_ENTRIES = ['node_modules', 'out', 'package.json']
const NOT_IN_ASAR = ['src', 'tests', 'scripts', 'config']

/** Every path in app.asar, with the path as the archive lists it (for reading) and as POSIX (for checks). */
function asarEntries(): Array<{ listed: string; path: string }> {
  return listPackage(ASAR_FILE, { isPack: false }).map((listed) => ({
    listed,
    path: listed.replace(/\\/g, '/').replace(/^\/+/, '')
  }))
}

function isAsarFile(listed: string): boolean {
  const entry = statFile(ASAR_FILE, listed.replace(/^[\\/]+/, ''))
  return !('files' in entry) && !('link' in entry)
}

/** The name and version in `<dir>/package.json`, or null when the folder holds none. */
function readManifest(dir: string): { name?: string; version?: string } | null {
  const file = path.join(dir, 'package.json')
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as { name?: string; version?: string }) : null
}

/** Every file and directory under `dir`, as POSIX paths relative to it. */
function listTree(dir: string): string[] {
  return fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((entry) => entry.replace(/\\/g, '/'))
}

function launchEnv(userDataDir: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name !== 'ELECTRON_RENDERER_URL') env[name] = value
  }
  env.CHECKFY_USER_DATA_DIR = userDataDir
  // The packaged app must ignore this switch: the seams it opens are for the unpackaged smoke runs only.
  env.CHECKFY_SMOKE_HOOKS = '1'
  return env
}

test.describe('packaged files', () => {
  test('dist holds only the Windows installer and its unpacked app', () => {
    expect(fs.existsSync(INSTALLER), `${path.relative(REPO_ROOT, INSTALLER)} exists`).toBe(true)
    expect(fs.existsSync(EXECUTABLE), `${path.relative(REPO_ROOT, EXECUTABLE)} exists`).toBe(true)

    expect(fs.readdirSync(DIST_DIR).filter((name) => OTHER_PLATFORM_OR_PACKAGE.test(name))).toEqual([])
  })

  test('app.asar holds out/ and package.json, plus production node_modules only', () => {
    const topLevel = [...new Set(asarEntries().map((entry) => entry.path.split('/')[0]))].sort()
    expect(topLevel).toEqual(ASAR_ROOT_ENTRIES)
    for (const name of NOT_IN_ASAR) expect(topLevel).not.toContain(name)
    expect(topLevel.filter((name) => name.startsWith('.env'))).toEqual([])
  })

  test('nothing env- or key-like is packaged', () => {
    const inAsar = asarEntries()
      .map((entry) => entry.path)
      .filter((entryPath) => isSecretFilePath(entryPath))
    const onDisk = listTree(UNPACKED_APP_DIR).filter((entryPath) => isSecretFilePath(entryPath))
    expect({ inAsar, onDisk }).toEqual({ inAsar: [], onDisk: [] })
  })

  test('the packaged build output holds no key material', () => {
    const config = loadProvidersConfig()
    if (config === null) throw new Error('providers.json is invalid')
    // The shipped file names no key, but the README's swappable entries do: the old names are still looked for.
    const names = [...new Set([...credentialEnvNames(config), ...DOCUMENTED_KEY_ENV_NAMES])].sort()

    // The keys of this machine, as `npm run check:bundle` reads them. Empty on a machine without keys.
    const source = createCredentialSource({
      env: process.env,
      names,
      devEnvText: readDevEnvText({ isPackaged: false, appPath: REPO_ROOT })
    })
    const secrets: Array<{ name: string; value: string }> = []
    for (const name of names) {
      const value = source.get(name)
      if (value !== null) secrets.push({ name, value })
    }

    const outFiles = asarEntries().filter((entry) => entry.path.startsWith('out/') && isAsarFile(entry.listed))
    expect(outFiles.length).toBeGreaterThan(0)

    const findings: KeyFinding[] = []
    for (const entry of outFiles) {
      const text = extractFile(ASAR_FILE, entry.listed.replace(/^[\\/]+/, '')).toString('latin1')
      // The main bundle reads credentials by name; the renderer and preload bundles must never name one.
      const inPageCode = entry.path.startsWith('out/renderer/') || entry.path.startsWith('out/preload/')
      findings.push(...findKeyMaterial({ path: entry.path, text }, { secrets, variableNames: inPageCode ? names : [] }))
    }
    expect(formatKeyFindings(findings)).toBe('')
  })

  test("tesseract's worker, core and English data are unpacked where the app looks", () => {
    const paths = resolveTesseractPaths({
      isPackaged: true,
      packageDir: (name) => path.join(RESOURCES_DIR, 'app.asar', 'node_modules', ...name.split('/'))
    })
    const dataFile = path.join(paths.langPath, 'eng.traineddata.gz')
    expect({ dataFile, exists: fs.existsSync(dataFile) }).toEqual({ dataFile, exists: true })
    expect({ workerPath: paths.workerPath, exists: fs.existsSync(paths.workerPath) }).toEqual({
      workerPath: paths.workerPath,
      exists: true
    })

    const coreDir = path.join(UNPACKED_MODULES_DIR, 'node_modules', 'tesseract.js-core')
    expect(listTree(coreDir).filter((entryPath) => entryPath.endsWith('.wasm')).length).toBeGreaterThan(0)
  })

  test("every package of tesseract.js's runtime tree is unpacked", () => {
    const directories = runtimePackageDirs(['tesseract.js', '@tesseract.js-data/eng'], REPO_ROOT)
    expect(directories.length).toBeGreaterThan(1)
    const missing = directories.filter((directory) => {
      const installed = readManifest(path.join(REPO_ROOT, directory))
      // electron-builder moves a package nested under another one (node_modules/a/node_modules/b) to
      // node_modules/b, which is where Node finds it from the unpacked `a`. Either place counts, but only
      // with the version this repository installed.
      const hoisted = `node_modules/${directory.slice(directory.lastIndexOf(NODE_MODULES_SEGMENT) + NODE_MODULES_SEGMENT.length)}`
      return ![directory, hoisted].some((candidate) => {
        const unpacked = readManifest(path.join(UNPACKED_MODULES_DIR, candidate))
        return (
          unpacked !== null && installed !== null && unpacked.name === installed.name && unpacked.version === installed.version
        )
      })
    })
    expect(missing).toEqual([])
  })
})

test.describe('packaged app', () => {
  test.describe.configure({ mode: 'serial' })

  let userDataDir: string
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkfy-packaged-'))
    try {
      app = await electron.launch({
        executablePath: EXECUTABLE,
        chromiumSandbox: true,
        env: launchEnv(userDataDir)
      })
      page = await app.firstWindow()
      await page.waitForLoadState('domcontentloaded')
    } catch (error) {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      throw error
    }
  })

  test.afterAll(async () => {
    await app?.close()
    if (userDataDir) {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
  })

  test('the packaged app starts from app.asar with one hardened window', async () => {
    expect(await app.evaluate(({ app: electronApp }) => electronApp.isPackaged)).toBe(true)
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)

    expect(page.url()).toContain('/resources/app.asar/out/renderer/index.html#shell')
    expect(await page.title()).toBe(COPY.app.name)

    const inPage = await page.evaluate(() => {
      const first = document.head.firstElementChild
      return {
        require: typeof require,
        tag: first?.tagName ?? null,
        httpEquiv: first?.getAttribute('http-equiv') ?? null,
        content: first?.getAttribute('content') ?? null
      }
    })
    expect(inPage.require).toBe('undefined')
    expect(inPage.tag).toBe('META')
    expect(inPage.httpEquiv?.toLowerCase()).toBe('content-security-policy')
    expect(inPage.content).toBe(contentSecurityPolicy('production'))
  })

  test('smoke hooks stay off when packaged, even with CHECKFY_SMOKE_HOOKS=1', async () => {
    const keys = [SMOKE_HOOKS_KEY, CLAIM_SMOKE_HOOKS_KEY, RESULT_SMOKE_HOOKS_KEY]
    expect(keys).toEqual(['__checkfySmoke', '__checkfyClaimSmoke', '__checkfyResultSmoke'])
    const types = await app.evaluate((_electron, names) => {
      const scope = globalThis as unknown as Record<string, unknown>
      return names.map((name) => typeof scope[name])
    }, keys)
    expect(types).toEqual(['undefined', 'undefined', 'undefined'])
  })

  test('the packaged shell shows CHECKFY Default chosen and the other two disabled', async () => {
    // The model panel is on the Settings page. The shell window stays hidden until ready-to-show, so
    // opening the page also waits for a visible heading.
    await openShellPage(page, 'settings')
    await expect(page.getByRole('heading', { name: COPY.models.title })).toBeVisible()

    const defaultOption = page.getByRole('radio', { name: COPY.models.defaultLabel })
    await expect(defaultOption).toBeChecked()
    await expect(defaultOption).toBeEnabled()
    await expect(page.getByRole('radio', { name: COPY.models.paidLabel })).toBeDisabled()
    await expect(page.getByRole('radio', { name: COPY.models.byoLabel })).toBeDisabled()
  })
})
