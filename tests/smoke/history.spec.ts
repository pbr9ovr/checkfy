import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { COPY } from '../../src/shared/copy'
import type { CheckfyBridge } from '../../src/shared/ipc'
import { dragCapture, launchWithSmokeHooks, reviewPage } from './support/claim-smoke'
import { openShellPage } from './support/shell'

// History runs against the smoke registry of src/main/check/check-smoke.ts (fixed fake search and model
// adapters) and the link recorder of src/main/result/result-smoke.ts, live only with CHECKFY_SMOKE_HOOKS=1:
// no browser opens and no provider is reached. The cases share one user data folder, which this spec makes and
// removes itself so the restart case can start the app on the same data. They run in order: each reads what the
// earlier ones saved. The result popup closes by itself after 30 seconds unless the pointer is over it, so the
// real pointer must stay off it, as in every smoke run on an interactive desktop.

type ResultSmokeGlobal = {
  __checkfyResultSmoke: {
    openedLinks(): string[]
  }
}
type FinishedWindow = { checkfy: CheckfyBridge; __historyFinished: number }

const CLAIM_TEXT = 'Water boils at 100 degrees Celsius at sea level.'
const RATING_NUMBER = /\d+\s*\/\s*10/
const FIRST_CITATION = { title: 'Boiling point of water', url: 'https://example.org/boiling-point' }

/** How many saved checks and screenshots the History folder holds on disk. */
function historyFiles(userDataDir: string): { entries: number; images: number } {
  const count = (folder: string, extension: string): number => {
    try {
      return fs.readdirSync(path.join(userDataDir, 'history', folder)).filter((name) => name.endsWith(extension)).length
    } catch {
      return 0
    }
  }
  return { entries: count('entries', '.json'), images: count('images', '.png') }
}

test.describe('History in the built app', () => {
  test.describe.configure({ mode: 'serial' })

  let userDataDir: string
  let app: ElectronApplication
  let cleanup: () => Promise<void>

  test.beforeAll(async () => {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkfy-smoke-history-'))
    ;({ app, cleanup } = await launchWithSmokeHooks({ userDataDir }))
  })

  test.afterAll(async () => {
    await cleanup?.().catch(() => undefined)
    if (userDataDir) {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
  })

  const shellPage = (): Page => {
    const shell = app.windows().find((page) => page.url().endsWith('#shell'))
    if (shell === undefined) throw new Error('The shell window is not open.')
    return shell
  }

  const pageByView = async (view: string): Promise<Page> => {
    const find = (): Page | undefined => app.windows().find((page) => page.url().endsWith('#' + view))
    await expect.poll(() => find() !== undefined, { timeout: 30_000 }).toBe(true)
    const page = find()
    if (page === undefined) throw new Error(`The ${view} window closed before the test could use it.`)
    return page
  }

  const openedLinks = (): Promise<string[]> =>
    app.evaluate(() => (globalThis as unknown as ResultSmokeGlobal).__checkfyResultSmoke.openedLinks())

  const settingsFile = (): string => {
    const file = path.join(userDataDir, 'settings.json')
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  }

  // Counts the checks that finished since the listener went in, so a case waits for its own check and not for
  // a result popup that an earlier check left open.
  const finishedChecks = (): Promise<number> =>
    shellPage().evaluate(() => (window as unknown as FinishedWindow).__historyFinished ?? 0)

  const watchFinishedChecks = async (): Promise<void> => {
    await shellPage().evaluate(() => {
      const target = window as unknown as FinishedWindow
      target.__historyFinished = 0
      target.checkfy.onCheckFinished(() => {
        target.__historyFinished += 1
      })
    })
  }

  // Confirms the claim in the review window. Main closes the review on this click, so the click may end with
  // "page has been closed"; the check's own outcome decides the case.
  const confirmInReview = async (review: Page): Promise<void> => {
    await review
      .getByRole('button', { name: COPY.claim.confirm })
      .click()
      .catch(() => undefined)
  }

  // Drags a region, reviews the claim and confirms it.
  const checkScreenshot = async (): Promise<void> => {
    await dragCapture(app)
    const review = await reviewPage(app)
    const textarea = review.getByLabel(COPY.claim.textLabel)
    await expect(textarea).toBeVisible({ timeout: 45_000 })
    await textarea.fill(CLAIM_TEXT)
    await confirmInReview(review)
  }

  test('a screenshot check is saved with its screenshot', async () => {
    // The first OCR read starts the tesseract worker, which can take many seconds.
    test.setTimeout(120_000)

    await watchFinishedChecks()
    await checkScreenshot()
    await pageByView('result-popup')

    await expect.poll(() => historyFiles(userDataDir), { timeout: 30_000 }).toEqual({ entries: 1, images: 1 })
    const index = fs.readFileSync(path.join(userDataDir, 'history', 'index.json'), 'utf8')
    expect(index).toContain(CLAIM_TEXT)
    expect(index).toContain('"source":"screenshot"')
  })

  test('History lists it, and opening it shows the saved Full analysis and the screenshot', async () => {
    test.setTimeout(90_000)

    const shell = shellPage()
    await openShellPage(shell, 'history')
    const items = shell.locator('li.history-item')
    await expect(items).toHaveCount(1)
    await expect(items.first()).toContainText(CLAIM_TEXT)
    await expect(items.first()).toContainText(COPY.category.label['leans-toward'])
    await expect(items.first()).toContainText(COPY.history.sources.screenshot)

    await items.first().locator('button.history-open').click()
    const entry = shell.locator('section.history-entry')
    await expect(entry.getByRole('heading', { name: COPY.history.entryTitle })).toBeVisible()
    await expect(entry).toContainText(COPY.category.label['leans-toward'])
    await expect(entry).toContainText(COPY.category.caption)
    const image = entry.locator('img.history-image')
    await expect(image).toBeVisible()
    await expect
      .poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0)
    expect(await shell.locator('body').innerText()).not.toMatch(RATING_NUMBER)

    // A saved check's links open through the same citation rule as the Full analysis window.
    await entry.getByRole('link', { name: FIRST_CITATION.title, exact: true }).click()
    await expect.poll(openedLinks).toContain(FIRST_CITATION.url)
  })

  test('Re-check opens the review with the saved claim and saves a new entry', async () => {
    test.setTimeout(90_000)

    const shell = shellPage()
    await shell.locator('section.history-entry button.history-recheck').click()
    await expect(shell.getByText(COPY.history.recheckOpened)).toBeVisible()

    const review = await reviewPage(app)
    const textarea = review.getByLabel(COPY.claim.textLabel)
    await expect(textarea).toBeVisible({ timeout: 45_000 })
    await expect(textarea).toHaveValue(CLAIM_TEXT)
    // The preview is on, so the saved screenshot comes with the claim.
    await expect(review.locator('img.claim-image')).toHaveCount(1)
    await confirmInReview(review)

    // The open page learns of the new entry through `history:changed`, without leaving and coming back.
    await shell.getByRole('button', { name: COPY.history.back }).click()
    await expect(shell.locator('li.history-item')).toHaveCount(2, { timeout: 30_000 })
    await expect.poll(() => historyFiles(userDataDir), { timeout: 30_000 }).toEqual({ entries: 2, images: 2 })
  })

  test('Delete removes one check and its files', async () => {
    const shell = shellPage()
    await shell.locator('li.history-item').first().locator('button.history-delete').click()
    await expect(shell.getByText(COPY.history.deleted)).toBeVisible()
    await expect(shell.locator('li.history-item')).toHaveCount(1)
    await expect.poll(() => historyFiles(userDataDir), { timeout: 30_000 }).toEqual({ entries: 1, images: 1 })
  })

  test('with History off, a check is not saved', async () => {
    test.setTimeout(90_000)

    const shell = shellPage()
    await openShellPage(shell, 'settings')
    const toggle = shell.locator('.history-toggle')
    await expect(toggle).toBeEnabled()
    await expect(toggle).toBeChecked()
    // click, not uncheck(): the box moves only when main answers, so uncheck() would see it unchanged.
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await expect.poll(settingsFile).toMatch(/"historyEnabled":\s*false/)

    const finishedBefore = await finishedChecks()
    await openShellPage(shell, 'check-text')
    await shell.getByLabel(COPY.checkText.label).fill(CLAIM_TEXT)
    await shell.getByRole('button', { name: COPY.checkText.review }).click()
    await confirmInReview(await reviewPage(app))
    await expect.poll(finishedChecks, { timeout: 30_000 }).toBeGreaterThan(finishedBefore)
    await pageByView('result-popup')
    // The save, when there is one, follows the result at once; give it time to show up.
    await shell.waitForTimeout(1_000)

    expect(historyFiles(userDataDir)).toEqual({ entries: 1, images: 1 })
    await openShellPage(shell, 'history')
    await expect(shell.locator('li.history-item')).toHaveCount(1)
    await expect(shell.getByText(COPY.history.offNote)).toBeVisible()

    await openShellPage(shell, 'settings')
    await expect(toggle).toBeEnabled()
    await toggle.click()
    await expect(toggle).toBeChecked()
    await expect.poll(settingsFile).toMatch(/"historyEnabled":\s*true/)
  })

  test('the saved check is still there after a restart', async () => {
    test.setTimeout(90_000)

    await cleanup()
    ;({ app, cleanup } = await launchWithSmokeHooks({ userDataDir }))

    const shell = shellPage()
    await openShellPage(shell, 'history')
    const items = shell.locator('li.history-item')
    await expect(items).toHaveCount(1)
    await expect(items.first()).toContainText(CLAIM_TEXT)

    await items.first().locator('button.history-open').click()
    const entry = shell.locator('section.history-entry')
    await expect(entry).toContainText(COPY.category.label['leans-toward'])
    await expect(entry.locator('img.history-image')).toBeVisible()
  })

  test('Clear all empties History and removes the files', async () => {
    const shell = shellPage()
    await openShellPage(shell, 'settings')
    await shell.getByRole('button', { name: COPY.history.clearAll }).click()
    await shell.getByRole('button', { name: COPY.history.clearConfirm }).click()
    await expect(shell.getByText(COPY.history.cleared)).toBeVisible()

    await openShellPage(shell, 'history')
    await expect(shell.getByText(COPY.history.empty)).toBeVisible()
    await expect(shell.locator('li.history-item')).toHaveCount(0)
    await expect.poll(() => historyFiles(userDataDir), { timeout: 30_000 }).toEqual({ entries: 0, images: 0 })
  })
})
