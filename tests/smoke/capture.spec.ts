import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { COPY } from '../../src/shared/copy'
import { toImageRect } from '../../src/shared/region'
import { openShellPage } from './support/shell'

const REPO_ROOT = path.resolve(__dirname, '..', '..')
const PRIMARY_ACCELERATOR = 'Control+Shift+F9'

// The two test seams of src/main/smoke-hooks.ts, live only with CHECKFY_SMOKE_HOOKS=1.
interface SmokeHooks {
  startCapture(): Promise<void>
  captures(): Array<{ width: number; height: number }>
}
type SmokeGlobal = { __checkfySmoke: SmokeHooks }

function launchEnv(userDataDir: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name !== 'ELECTRON_RENDERER_URL') env[name] = value
  }
  env.CHECKFY_USER_DATA_DIR = userDataDir
  env.CHECKFY_SMOKE_HOOKS = '1'
  return env
}

function overlayPages(app: ElectronApplication): Page[] {
  return app.windows().filter((page) => page.url().endsWith('#capture'))
}

test.describe('capture in the built app', () => {
  test.describe.configure({ mode: 'serial' })

  let userDataDir: string
  let app: ElectronApplication

  const displayCount = (): Promise<number> =>
    app.evaluate(({ screen }) => screen.getAllDisplays().length)

  const captureSizes = (): Promise<Array<{ width: number; height: number }>> =>
    app.evaluate(() => (globalThis as unknown as SmokeGlobal).__checkfySmoke.captures())

  const startCapture = (): Promise<void> =>
    app.evaluate(() => (globalThis as unknown as SmokeGlobal).__checkfySmoke.startCapture())

  // One overlay page per display, each holding its frozen frame and shown at its final size. A
  // hidden overlay window is first clamped to the work area; the display's own bounds are applied
  // just before it shows. Reading the viewport earlier gives a size the user never drags on.
  async function openOverlays(): Promise<Page[]> {
    await startCapture()
    const expected = await displayCount()
    await expect.poll(() => overlayPages(app).length).toBe(expected)
    const pages = overlayPages(app)
    for (const page of pages) {
      await page.waitForFunction(() => {
        const frame = document.querySelector<HTMLImageElement>('img.capture-frame')
        return frame !== null && frame.naturalWidth > 0
      })
      const win = await app.browserWindow(page)
      await expect
        .poll(async () => {
          const shown = await win.evaluate((w) => ({ visible: w.isVisible(), content: w.getContentBounds() }))
          const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
          return (
            shown.visible &&
            viewport.width === shown.content.width &&
            viewport.height === shown.content.height
          )
        })
        .toBe(true)
    }
    return pages
  }

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkfy-smoke-capture-'))
    app = await electron.launch({
      args: ['.'],
      cwd: REPO_ROOT,
      chromiumSandbox: true,
      env: launchEnv(userDataDir)
    })
    await (await app.firstWindow()).waitForLoadState('domcontentloaded')
  })

  test.afterAll(async () => {
    // Closing the app also ends the native "Region captured" box, if it is still open.
    await app?.close()
    if (userDataDir) {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
  })

  test('Ctrl+Shift+F9 is registered in the running app', async () => {
    const registered = await app.evaluate(
      ({ globalShortcut }, accelerator) => globalShortcut.isRegistered(accelerator),
      PRIMARY_ACCELERATOR
    )
    expect(registered).toBe(true)
  })

  test('the shell reports the shortcut', async () => {
    const shell = await app.firstWindow()
    // The shortcut panel is on the Settings page.
    await openShellPage(shell, 'settings')
    // The how-to text also names Ctrl+Shift+F9, so only a whole-text match is unique.
    await expect(shell.getByText(COPY.shortcuts.primaryLabel, { exact: true })).toBeVisible()
    await expect(shell.getByText(COPY.shortcuts.stateActive, { exact: true })).toBeVisible()
  })

  test('a drag on an overlay hands off a crop of the selected pixel size', async () => {
    const before = (await captureSizes()).length
    const [overlay] = await openOverlays()

    const { innerWidth, innerHeight, naturalWidth, naturalHeight } = await overlay.evaluate(() => {
      const frame = document.querySelector<HTMLImageElement>('img.capture-frame')
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        naturalWidth: frame?.naturalWidth ?? 0,
        naturalHeight: frame?.naturalHeight ?? 0
      }
    })

    const expected = toImageRect(
      { x: 100, y: 100, width: 200, height: 100 },
      { width: innerWidth, height: innerHeight },
      { width: naturalWidth, height: naturalHeight }
    )
    expect(expected).not.toBeNull()

    await overlay.mouse.move(100, 100)
    await overlay.mouse.down()
    await overlay.mouse.move(300, 200, { steps: 5 })
    await overlay.mouse.up()

    await expect
      .poll(async () => {
        const sizes = await captureSizes()
        return sizes.length > before ? sizes[sizes.length - 1] : null
      })
      .toEqual({ width: expected?.width, height: expected?.height })

    await expect.poll(() => overlayPages(app).length).toBe(0)
  })

  test('Escape closes every overlay without a hand-off', async () => {
    const before = (await captureSizes()).length
    const [overlay] = await openOverlays()

    // Only the overlay on the cursor's display has focus, so the key goes to the first page that
    // the test brings to the front.
    await overlay.bringToFront()
    // Main destroys the overlay on this key, so the press may end with "page has been closed". The
    // checks below decide the outcome: every overlay gone and no new hand-off.
    await overlay.keyboard.press('Escape').catch(() => undefined)

    await expect.poll(() => overlayPages(app).length).toBe(0)
    expect(await captureSizes()).toHaveLength(before)
  })

  test('the Screenshot page starts the same capture and hides CHECKFY until it ends', async () => {
    const shell = await app.firstWindow()
    const shellWindow = await app.browserWindow(shell)
    const shellVisible = (): Promise<boolean> => shellWindow.evaluate((win) => win.isVisible())
    const before = (await captureSizes()).length

    await openShellPage(shell, 'screenshot')
    await shell.getByRole('button', { name: COPY.screenshot.start, exact: true }).click()

    // The shell steps aside, then one overlay per display holds its frozen frame.
    await expect.poll(shellVisible).toBe(false)
    const expected = await displayCount()
    await expect.poll(() => overlayPages(app).length).toBe(expected)

    // Only the overlay on the cursor's display has focus, so the key goes to the first page the test
    // brings to the front. Main destroys the overlay on that key, so the press itself may fail.
    const [overlay] = overlayPages(app)
    await overlay.waitForFunction(() => {
      const frame = document.querySelector<HTMLImageElement>('img.capture-frame')
      return frame !== null && frame.naturalWidth > 0
    })
    await overlay.bringToFront()
    await overlay.keyboard.press('Escape').catch(() => undefined)

    await expect.poll(() => overlayPages(app).length).toBe(0)
    await expect.poll(shellVisible).toBe(true)
    expect(await captureSizes()).toHaveLength(before)
  })

  // Keep this case last: it closes the shell.
  test('closing the shell keeps the app and the shortcut alive', async () => {
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().forEach((win) => win.close())
    })

    await expect
      .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length))
      .toBe(0)

    const registered = await app.evaluate(
      ({ globalShortcut }, accelerator) => globalShortcut.isRegistered(accelerator),
      PRIMARY_ACCELERATOR
    )
    expect(registered).toBe(true)
  })
})
