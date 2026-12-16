import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { contentSecurityPolicy } from '../../config/csp'
import { findBannedWording } from '../../scripts/checks/wording-rules'
import { windowMaterialFor } from '../../src/main/window-material'
import { COPY, fillCopy } from '../../src/shared/copy'
import { BRIDGE_METHODS, type CheckfyBridge } from '../../src/shared/ipc'
import { NAV_ITEMS } from '../../src/shared/nav'
import { PALETTE } from '../../src/shared/palette'
import { openShellPage } from './support/shell'

const REPO_ROOT = path.resolve(__dirname, '..', '..')
const PACKAGE_VERSION = (
  JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string }
).version

// Playwright cannot tell a blocked navigation from a slow one, so it waits this long
// before it checks that the page did not move.
const NAVIGATION_SETTLE_MS = 500

function launchEnv(userDataDir: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name !== 'ELECTRON_RENDERER_URL') env[name] = value
  }
  env.CHECKFY_USER_DATA_DIR = userDataDir
  return env
}

test.describe('built app', () => {
  test.describe.configure({ mode: 'serial' })

  let userDataDir: string
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkfy-smoke-'))
    app = await electron.launch({
      args: ['.'],
      cwd: REPO_ROOT,
      chromiumSandbox: true,
      env: launchEnv(userDataDir)
    })
    page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
  })

  test.afterAll(async () => {
    await app?.close()
    if (userDataDir) {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
  })

  test('launches and opens one hardened window', async () => {
    const windowCount = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
    expect(windowCount).toBe(1)

    expect(await page.title()).toBe(COPY.app.name)

    if (windowMaterialFor(os.release()) === 'none') {
      // No acrylic on this build: the window is a solid charcoal one.
      const window = await app.browserWindow(page)
      const background = await window.evaluate((win) => win.getBackgroundColor())
      expect(background.toLowerCase()).toBe(PALETTE.charcoal.toLowerCase())
    } else {
      // Acrylic: the page has a translucent fill, so the material shows through it.
      const look = await page.evaluate(() => ({
        look: document.documentElement.dataset.look,
        background: getComputedStyle(document.documentElement).backgroundColor
      }))
      expect(look.look).toBe('glass')
      // A computed colour is `rgb(...)` when opaque and `rgba(..., alpha)` when not.
      const alpha = /^rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)$/.exec(look.background)
      expect(alpha, look.background).not.toBeNull()
      expect(Number(alpha![1])).toBeLessThan(1)
    }
  })

  test('renderer has no Node access', async () => {
    const types = await page.evaluate(() => ({
      require: typeof require,
      process: typeof process,
      module: typeof module
    }))
    expect(types).toEqual({ require: 'undefined', process: 'undefined', module: 'undefined' })
  })

  test('bridge exposes only declared methods', async () => {
    const keys = await page.evaluate(() =>
      Object.keys((window as unknown as { checkfy: CheckfyBridge }).checkfy)
    )
    expect([...keys].sort()).toEqual([...BRIDGE_METHODS].sort())
  })

  test('preload bridge answers', async () => {
    const info = await page.evaluate(() =>
      (window as unknown as { checkfy: CheckfyBridge }).checkfy.getAppInfo()
    )
    expect(info).toEqual({ name: COPY.app.name, version: PACKAGE_VERSION })
  })

  test('blocks new windows', async () => {
    const opened = await page.evaluate(() => window.open('https://example.invalid/'))
    expect(opened).toBeNull()

    const windowCount = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
    expect(windowCount).toBe(1)
  })

  test('built page carries the production CSP', async () => {
    const meta = await page.evaluate(() => {
      const first = document.head.firstElementChild
      return {
        tag: first?.tagName ?? null,
        httpEquiv: first?.getAttribute('http-equiv') ?? null,
        content: first?.getAttribute('content') ?? null
      }
    })
    expect(meta.tag).toBe('META')
    expect(meta.httpEquiv?.toLowerCase()).toBe('content-security-policy')
    expect(meta.content).toBe(contentSecurityPolicy('production'))
  })

  test('renders the shell with the sidebar and Home', async () => {
    await expect(page.getByRole('heading', { level: 1, name: COPY.app.name })).toBeVisible()
    await expect(page.getByText(COPY.shell.tagline)).toBeVisible()

    const navigation = page.getByRole('navigation', { name: COPY.nav.label })
    await expect(navigation.getByRole('button')).toHaveText(
      NAV_ITEMS.map((item) => COPY.nav.labels[item.id])
    )
    const homeEntry = navigation.getByRole('button', { name: COPY.nav.labels.home, exact: true })
    await expect(homeEntry).toHaveAttribute('aria-current', 'page')

    await openShellPage(page, 'about')
    await expect(
      page.getByText(fillCopy(COPY.shell.version, { version: PACKAGE_VERSION }))
    ).toBeVisible()

    await openShellPage(page, 'home')
    await expect(homeEntry).toHaveAttribute('aria-current', 'page')
    await expect(page.getByText(COPY.shell.tagline)).toBeVisible()
  })

  test('every sidebar entry opens a working page', async () => {
    for (const { id } of NAV_ITEMS) {
      await openShellPage(page, id)
      const bodyText = await page.locator('body').innerText()
      expect(bodyText, 'the ' + id + ' page').not.toMatch(/coming soon/i)
      expect(findBannedWording(bodyText), 'the ' + id + ' page').toEqual([])
    }
    await openShellPage(page, 'home')
  })

  // Keep this case last. After the app cancels a navigation, Playwright's auto-waiting locators
  // stall on "waiting for navigation to finish" although the page is intact.
  test('blocks navigation away from the app', async () => {
    const before = page.url()
    expect(before.startsWith('file:')).toBe(true)

    await page.evaluate(() => {
      window.location.assign('https://example.invalid/')
    })
    await page.waitForTimeout(NAVIGATION_SETTLE_MS)

    expect(page.url()).toBe(before)
    expect(page.url().startsWith('file:')).toBe(true)
  })
})
