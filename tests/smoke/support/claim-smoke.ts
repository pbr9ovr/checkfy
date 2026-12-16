import { _electron as electron, expect } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Launch and capture steps for the claim smoke test. This file is not a spec (its name does not match
// `**/*.spec.ts`), so Playwright loads it only through the spec that imports it.

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..')

// The capture seam of src/main/smoke-hooks.ts, live only with CHECKFY_SMOKE_HOOKS=1.
interface CaptureSmokeHooks {
  startCapture(): Promise<void>
}
type CaptureSmokeGlobal = { __checkfySmoke: CaptureSmokeHooks }

function launchEnv(userDataDir: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name !== 'ELECTRON_RENDERER_URL') env[name] = value
  }
  env.CHECKFY_USER_DATA_DIR = userDataDir
  env.CHECKFY_SMOKE_HOOKS = '1'
  return env
}

/**
 * Starts the built app with the smoke seams on. Without `userDataDir` it gets an empty user data folder of
 * its own and `cleanup()` removes it. With one, the app uses that folder (a case that restarts the app on the
 * same data), and `cleanup()` only closes the app: the folder belongs to the caller, who removes it.
 */
export async function launchWithSmokeHooks(options: { userDataDir?: string } = {}): Promise<{
  app: ElectronApplication
  cleanup: () => Promise<void>
}> {
  const ownDir = options.userDataDir === undefined
  const userDataDir = options.userDataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'checkfy-smoke-claim-'))
  const remove = (): void => {
    if (!ownDir) return
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }

  let app: ElectronApplication
  try {
    app = await electron.launch({
      args: ['.'],
      cwd: REPO_ROOT,
      chromiumSandbox: true,
      env: launchEnv(userDataDir)
    })
    await (await app.firstWindow()).waitForLoadState('domcontentloaded')
  } catch (error) {
    remove()
    throw error
  }

  return {
    app,
    cleanup: async () => {
      // Closing the app also ends the native "Claim confirmed" box, if it is still open.
      await app.close()
      remove()
    }
  }
}

function overlayPages(app: ElectronApplication): Page[] {
  return app.windows().filter((page) => page.url().endsWith('#capture'))
}

/**
 * Starts a capture, waits until every overlay holds its frame and is shown at its final size, then
 * drags a 200 × 100 region on the first one. A hidden overlay window is first clamped to the work
 * area; the display's own bounds are applied just before it shows, so the viewport is read only
 * once it equals the window's content bounds.
 */
export async function dragCapture(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => (globalThis as unknown as CaptureSmokeGlobal).__checkfySmoke.startCapture())
  const expected = await app.evaluate(({ screen }) => screen.getAllDisplays().length)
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

  const [overlay] = pages
  await overlay.mouse.move(100, 100)
  await overlay.mouse.down()
  await overlay.mouse.move(300, 200, { steps: 5 })
  await overlay.mouse.up()
}

/** Waits for the "Review the claim" window to exist and returns its page. */
export async function reviewPage(app: ElectronApplication): Promise<Page> {
  const find = (): Page | undefined => app.windows().find((page) => page.url().endsWith('#claim-review'))
  await expect.poll(() => find() !== undefined, { timeout: 15_000 }).toBe(true)
  const page = find()
  if (page === undefined) throw new Error('The review window closed before the test could use it.')
  return page
}
