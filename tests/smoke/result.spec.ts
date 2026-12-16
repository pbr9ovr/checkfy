import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { SMOKE_SEARCH_HITS } from '../../src/main/check/check-smoke'
import { normalizeSearchResults } from '../../src/main/check/search-results'
import type { SmokeToastRecord } from '../../src/main/result/result-smoke'
import { COPY } from '../../src/shared/copy'
import type { CheckfyBridge } from '../../src/shared/ipc'
import { dragCapture, launchWithSmokeHooks, reviewPage } from './support/claim-smoke'

// The result display runs against the smoke registry of src/main/check/check-smoke.ts, with the toast and
// the link opener replaced by the recorders of src/main/result/result-smoke.ts (live only with
// CHECKFY_SMOKE_HOOKS=1): no real toast appears and no browser opens. The cases share one app and run in
// order: the first check's result is what the later cases read.

type ResultSmokeGlobal = {
  __checkfyResultSmoke: {
    toasts(): SmokeToastRecord[]
    clickToast(): boolean
    openedLinks(): string[]
  }
}
type BridgeWindow = { checkfy: CheckfyBridge }

const CLAIM_TEXT = 'Water boils at 100 degrees Celsius at sea level.'
const TOAST_TITLE = 'Evidence support 7/10 · ++3 · --1'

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

  const hasView = (view: string): boolean => app.windows().some((page) => page.url().endsWith('#' + view))

  const toastRecords = (): Promise<SmokeToastRecord[]> =>
    app.evaluate(() => (globalThis as unknown as ResultSmokeGlobal).__checkfyResultSmoke.toasts())
  const clickToast = (): Promise<boolean> =>
    app.evaluate(() => (globalThis as unknown as ResultSmokeGlobal).__checkfyResultSmoke.clickToast())
  const openedLinks = (): Promise<string[]> =>
    app.evaluate(() => (globalThis as unknown as ResultSmokeGlobal).__checkfyResultSmoke.openedLinks())

  // Drags a region, reviews the claim and confirms it. Main closes the review window on the click, so
  // the click itself may end with "page has been closed"; the check's own events decide the outcome.
  const confirmClaim = async (): Promise<void> => {
    await dragCapture(app)
    const review = await reviewPage(app)
    const textarea = review.getByLabel(COPY.claim.textLabel)
    await expect(textarea).toBeVisible({ timeout: 45_000 })
    await textarea.fill(CLAIM_TEXT)
    await review.locator('.claim-confirm').click().catch(() => undefined)
  }

  test('after Confirm the status window shows the result and one toast is announced', async () => {
    // The first OCR read starts the tesseract worker, which can take many seconds.
    test.setTimeout(120_000)

    await confirmClaim()

    const status = await pageByView('check-status')
    await expect
      .poll(async () => (await status.locator('body').innerText()).includes('7/10'), { timeout: 30_000 })
      .toBe(true)
    await expect
      .poll(async () => (await status.locator('body').innerText()).includes(COPY.result.scaleNoteShort), {
        timeout: 30_000
      })
      .toBe(true)

    await expect.poll(async () => (await toastRecords()).length, { timeout: 30_000 }).toBe(1)
    const [toast] = await toastRecords()
    expect(toast?.title).toBe(TOAST_TITLE)
    expect(toast?.body.endsWith(COPY.result.scaleNoteShort)).toBe(true)
    expect(toast?.closed).toBe(false)
  })

  test('clicking the toast opens the full analysis with clickable citations on both sides', async () => {
    test.setTimeout(90_000)

    expect(await clickToast()).toBe(true)
    const analysis = await pageByView('analysis')
    await expect.poll(() => hasView('check-status'), { timeout: 30_000 }).toBe(false)

    const supporting = analysis.locator('.analysis-supporting .citation')
    const contradicting = analysis.locator('.analysis-contradicting .citation')
    await expect(supporting).toHaveCount(3, { timeout: 30_000 })
    await expect(contradicting).toHaveCount(1)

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

  // Last: it starts a second check, which replaces the result the cases above read.
  test('a new check replaces the previous result', async () => {
    test.setTimeout(120_000)

    await confirmClaim()

    await expect.poll(() => hasView('analysis'), { timeout: 30_000 }).toBe(false)
    await expect.poll(async () => (await toastRecords()).length, { timeout: 30_000 }).toBe(2)
    const records = await toastRecords()
    expect(records[0]?.closed).toBe(true)
    expect(records[1]?.closed).toBe(false)
    expect(records[1]?.title).toBe(TOAST_TITLE)
  })
})
