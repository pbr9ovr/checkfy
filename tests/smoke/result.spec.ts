import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { SMOKE_SEARCH_HITS } from '../../src/main/check/check-smoke'
import { normalizeSearchResults } from '../../src/main/check/search-results'
import { COPY } from '../../src/shared/copy'
import type { CheckfyBridge } from '../../src/shared/ipc'
import { dragCapture, launchWithSmokeHooks, reviewPage } from './support/claim-smoke'

// The result display runs against the smoke registry of src/main/check/check-smoke.ts, with the link opener
// replaced by the recorder of src/main/result/result-smoke.ts (live only with CHECKFY_SMOKE_HOOKS=1): no
// browser opens. The cases share one app and run in order: the first check's result is what the later cases
// read. The popup closes by itself after 30 seconds unless the pointer is over it, so the real pointer must
// stay off it, as in every smoke run on an interactive desktop.

type ResultSmokeGlobal = {
  __checkfyResultSmoke: {
    openedLinks(): string[]
  }
}
type BridgeWindow = { checkfy: CheckfyBridge }

const CLAIM_TEXT = 'Water boils at 100 degrees Celsius at sea level.'
// The popup sits this far inside the bottom right corner of the work area.
const POPUP_MARGIN = 16
const RATING_NUMBER = /\d+\s*\/\s*10/

// r1 to r3 are cited as supporting and r4 as contradicting by the smoke model.
const RESULTS = normalizeSearchResults(SMOKE_SEARCH_HITS)
const SUPPORTING = RESULTS.slice(0, 3)
const CONTRADICTING = RESULTS.slice(3, 4)

test.describe('result display in the built app', () => {
  test.describe.configure({ mode: 'serial' })

  let app: ElectronApplication
  let cleanup: () => Promise<void>

  test.beforeAll(async () => {
    ;({ app, cleanup } = await launchWithSmokeHooks())
  })

  test.afterAll(async () => {
    await cleanup?.()
  })

  const pageByView = async (view: string): Promise<Page> => {
    const find = (): Page | undefined => app.windows().find((page) => page.url().endsWith('#' + view))
    await expect.poll(() => find() !== undefined, { timeout: 30_000 }).toBe(true)
    const page = find()
    if (page === undefined) throw new Error(`The ${view} window closed before the test could use it.`)
    return page
  }

  const viewPages = (view: string): Page[] => app.windows().filter((page) => page.url().endsWith('#' + view))
  const hasView = (view: string): boolean => viewPages(view).length > 0

  const openedLinks = (): Promise<string[]> =>
    app.evaluate(() => (globalThis as unknown as ResultSmokeGlobal).__checkfyResultSmoke.openedLinks())

  // Drags a region, reviews the claim and confirms it. Main closes the review window on the click, so
  // the click itself may end with "page has been closed"; the check's own events decide the outcome.
  // `beforeConfirm` runs once the review window is ready and the check has not started yet.
  const confirmClaim = async (beforeConfirm?: () => Promise<void>): Promise<void> => {
    await dragCapture(app)
    const review = await reviewPage(app)
    const textarea = review.getByLabel(COPY.claim.textLabel)
    await expect(textarea).toBeVisible({ timeout: 45_000 })
    await textarea.fill(CLAIM_TEXT)
    await beforeConfirm?.()
    await review.locator('.claim-confirm').click().catch(() => undefined)
  }

  // A click or key press that closes the page it lands on may end with "page has been closed".
  const closingly = (action: Promise<unknown>): Promise<void> => action.then(() => undefined, () => undefined)

  // The popup page once it holds its content, so a click does not land on the empty busy page.
  const shownPopup = async (): Promise<Page> => {
    const popup = await pageByView('result-popup')
    await expect(popup.locator('.popup-dismiss')).toBeVisible({ timeout: 30_000 })
    return popup
  }

  test('after Confirm the result popup shows the category, never a number, and the status window closes', async () => {
    // The first OCR read starts the tesseract worker, which can take many seconds.
    test.setTimeout(120_000)

    await confirmClaim()

    const popup = await pageByView('result-popup')
    await expect(popup.locator('.popup-dismiss')).toBeVisible({ timeout: 30_000 })
    const body = popup.locator('body')
    await expect(body).toContainText(COPY.category.label['leans-toward'])
    await expect(body).toContainText(COPY.category.caption)
    await expect(popup.locator('.popup-count')).toHaveText([
      '++ Supporting: 3 sources',
      '-- Contradicting: 1 source'
    ])
    const shown = await body.innerText()
    expect(shown).not.toMatch(RATING_NUMBER)
    expect(shown).not.toContain('N/A')

    await expect.poll(() => hasView('check-status'), { timeout: 30_000 }).toBe(false)

    // A frameless, always-on-top window that was shown without focus, in the corner of its work area.
    const win = await app.browserWindow(popup)
    const state = await win.evaluate((w) => ({
      visible: w.isVisible(),
      alwaysOnTop: w.isAlwaysOnTop(),
      focused: w.isFocused(),
      bounds: w.getBounds(),
      content: w.getContentBounds()
    }))
    expect(state.visible).toBe(true)
    expect(state.alwaysOnTop).toBe(true)
    expect(state.focused).toBe(false)
    expect(state.content).toEqual(state.bounds)

    const workArea = await app.evaluate(({ screen }, bounds) => screen.getDisplayMatching(bounds).workArea, state.bounds)
    // A scaled display may round a pixel.
    const right = workArea.x + workArea.width - (state.bounds.x + state.bounds.width)
    const bottom = workArea.y + workArea.height - (state.bounds.y + state.bounds.height)
    expect(Math.abs(right - POPUP_MARGIN)).toBeLessThanOrEqual(1)
    expect(Math.abs(bottom - POPUP_MARGIN)).toBeLessThanOrEqual(1)
  })

  test('Full analysis in the popup opens the analysis with clickable citations on both sides', async () => {
    test.setTimeout(90_000)

    const popup = await shownPopup()
    await closingly(popup.locator('.popup-open').click())

    const analysis = await pageByView('analysis')
    await expect.poll(() => hasView('result-popup'), { timeout: 30_000 }).toBe(false)
    await expect.poll(() => hasView('check-status'), { timeout: 30_000 }).toBe(false)

    const supporting = analysis.locator('.analysis-supporting .citation')
    const contradicting = analysis.locator('.analysis-contradicting .citation')
    await expect(supporting).toHaveCount(3, { timeout: 30_000 })
    await expect(contradicting).toHaveCount(1)

    const body = analysis.locator('body')
    await expect(body).toContainText(COPY.category.label['leans-toward'])
    await expect(body).toContainText(COPY.category.caption)
    expect(await body.innerText()).not.toMatch(RATING_NUMBER)

    const expectCitations = async (
      rows: ReturnType<Page['locator']>,
      expected: typeof RESULTS
    ): Promise<void> => {
      for (const [index, result] of expected.entries()) {
        const row = rows.nth(index)
        await expect(row.locator('.citation-title')).toHaveText(result.title)
        await expect(row.locator('.citation-url')).toHaveText(result.url)
        await expect(row.locator('.citation-snippet')).toHaveText(result.snippet)
      }
    }
    await expectCitations(supporting, SUPPORTING)
    await expectCitations(contradicting, CONTRADICTING)

    // A click goes to the main process, which hands the URL to the recorder: no window opens and the
    // analysis page stays where it is. The renderer prevents the link's own navigation.
    const windowsBefore = app.windows().length
    const urlBefore = analysis.url()
    await supporting.nth(0).locator('.citation-title').click()
    await expect
      .poll(openedLinks, { timeout: 30_000 })
      .toEqual([new URL(SUPPORTING[0]!.url).href])
    expect(app.windows().length).toBe(windowsBefore)
    expect(analysis.url()).toBe(urlBefore)
  })

  test('the analysis window refuses links that are not citations', async () => {
    test.setTimeout(60_000)

    const analysis = await pageByView('analysis')
    const before = await openedLinks()

    for (const url of ['https://invented.example/page', 'file:///C:/Windows/win.ini']) {
      const result = await analysis.evaluate(
        (target) => (window as unknown as BridgeWindow).checkfy.openLink(target),
        url
      )
      expect(result, url).toEqual({ ok: false, reason: 'not-allowed' })
    }

    expect(await openedLinks()).toEqual(before)
  })

  test('Dismiss closes the popup at once', async () => {
    test.setTimeout(120_000)

    await confirmClaim()
    const popup = await shownPopup()

    await closingly(popup.locator('.popup-dismiss').click())

    await expect.poll(() => hasView('result-popup'), { timeout: 2_000 }).toBe(false)
  })

  test('the popup works from the keyboard', async () => {
    test.setTimeout(120_000)

    await confirmClaim()
    const popup = await shownPopup()

    // The popup takes no focus of its own: the first Tab lands on the close button.
    const focusedClass = (): Promise<string> => popup.evaluate(() => document.activeElement?.className ?? '')
    expect(await focusedClass()).toBe('')
    await popup.keyboard.press('Tab')
    expect(await focusedClass()).toBe('popup-close')
    await popup.keyboard.press('Tab')
    expect(await focusedClass()).toBe('popup-open')
    await popup.keyboard.press('Tab')
    expect(await focusedClass()).toBe('popup-dismiss')

    await closingly(popup.keyboard.press('Escape'))

    await expect.poll(() => hasView('result-popup'), { timeout: 2_000 }).toBe(false)
  })

  test('the popup closes by itself after 30 seconds', async () => {
    test.setTimeout(90_000)

    await confirmClaim()
    await shownPopup()

    // The pointer stays off the popup and nothing here focuses it, so the countdown runs.
    await expect.poll(() => hasView('result-popup'), { timeout: 40_000 }).toBe(false)
  })

  // Last: it starts a second check, which replaces the result the cases above read.
  test('a new check replaces the previous result', async () => {
    test.setTimeout(150_000)

    await confirmClaim()
    const first = await shownPopup()

    // The first popup is still open when the second check is about to start.
    await confirmClaim(async () => {
      expect(first.isClosed()).toBe(false)
    })

    await expect.poll(() => first.isClosed(), { timeout: 30_000 }).toBe(true)
    const second = await shownPopup()
    expect(second).not.toBe(first)
    expect(viewPages('result-popup')).toHaveLength(1)
    await expect.poll(() => hasView('analysis'), { timeout: 30_000 }).toBe(false)
  })
})
