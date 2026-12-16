import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { CLAIM_MAX_LENGTH } from '../../src/shared/claim'
import { COPY } from '../../src/shared/copy'
import type { CheckfyBridge } from '../../src/shared/ipc'
import { dragCapture, launchWithSmokeHooks, reviewPage } from './support/claim-smoke'

// The claim seam of src/main/claim/claim-smoke-hooks.ts, live only with CHECKFY_SMOKE_HOOKS=1. It
// keeps lengths of confirmed claims, never their text.
interface ClaimSmokeHooks {
  recognize(
    png: Uint8Array,
    width: number,
    height: number
  ): Promise<{ text: string; ocr: 'found' | 'empty' | 'failed'; truncated: boolean }>
  confirmed(): Array<{ length: number }>
}
type ClaimSmokeGlobal = { __checkfyClaimSmoke: ClaimSmokeHooks }

const CLAIM_TEXT = 'Water boils at 100 degrees Celsius at sea level.'

test.describe('claim review in the built app', () => {
  test.describe.configure({ mode: 'serial' })

  let app: ElectronApplication
  let cleanup: () => Promise<void>
  // The review window that tests 2 to 5 share; test 6 opens its own.
  let review: Page

  const confirmed = (): Promise<Array<{ length: number }>> =>
    app.evaluate(() => (globalThis as unknown as ClaimSmokeGlobal).__checkfyClaimSmoke.confirmed())

  const shellPage = (): Page => {
    const shell = app.windows().find((page) => page.url().endsWith('#shell'))
    if (shell === undefined) throw new Error('The shell window is not open.')
    return shell
  }

  test.beforeAll(async () => {
    ;({ app, cleanup } = await launchWithSmokeHooks())
  })

  test.afterAll(async () => {
    await cleanup?.()
  })

  test('the OCR engine reads text locally in the running app', async () => {
    // The first read starts the tesseract worker, which can take many seconds.
    test.setTimeout(120_000)

    // A shell that is not shown yet cannot be captured (UnknownVizError), so wait until it is shown
    // and has drawn its title.
    const shell = shellPage()
    await expect(shell.getByRole('heading', { name: COPY.app.name })).toBeVisible()
    const shellWindow = await app.browserWindow(shell)
    await expect.poll(() => shellWindow.evaluate((w) => w.isVisible())).toBe(true)

    // The image is made and read inside main; it never crosses to the test.
    const startedAt = Date.now()
    const reading = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#shell'))
      if (win === undefined) throw new Error('The shell window is not open.')
      const image = await win.webContents.capturePage()
      const { width, height } = image.getSize()
      return (globalThis as unknown as ClaimSmokeGlobal).__checkfyClaimSmoke.recognize(
        new Uint8Array(image.toPNG()),
        width,
        height
      )
    })
    console.log(`First OCR in the running app took ${Date.now() - startedAt} ms.`)

    // The shell's title is drawn with wide letter spacing and tesseract leaves it out, so the tagline
    // under it (light grey on the dark window) is the text this test looks for: its first three words.
    const taglineStart = COPY.shell.tagline.split(/\s+/).slice(0, 3).join(' ')
    expect(reading.ocr).toBe('found')
    expect(reading.text.toLowerCase()).toContain(taglineStart.toLowerCase())
  })

  test('a capture opens the review window and nothing is handed off before Confirm', async () => {
    test.setTimeout(120_000)

    await dragCapture(app)
    review = await reviewPage(app)

    await expect(review.getByLabel(COPY.claim.textLabel)).toBeVisible({ timeout: 45_000 })
    await expect(review.getByText(COPY.claim.unreadable)).toHaveCount(0)
    expect(await confirmed()).toEqual([])
    expect(
      await app.evaluate(({ session }) => session.defaultSession.isSpellCheckerEnabled())
    ).toBe(false)
  })

  test('empty text cannot be confirmed, even past the UI', async () => {
    await review.getByLabel(COPY.claim.textLabel).fill('   ')
    await expect(review.getByRole('button', { name: COPY.claim.confirm })).toBeDisabled()

    const bridgeAnswer = (text: string): Promise<unknown> =>
      review.evaluate(
        (value) => (window as unknown as { checkfy: CheckfyBridge }).checkfy.confirmClaim(value),
        text
      )
    expect(await bridgeAnswer('   ')).toEqual({ ok: false, reason: 'empty' })
    expect(await bridgeAnswer('a'.repeat(CLAIM_MAX_LENGTH + 1))).toEqual({
      ok: false,
      reason: 'too-long'
    })

    expect(review.isClosed()).toBe(false)
    expect(await confirmed()).toEqual([])
  })

  test('another window cannot confirm', async () => {
    // Main registers the claim handlers on the review window's own web contents, so the shell has none.
    // The reason matters: a missing bridge or a navigated-away shell would reject too.
    await expect(
      shellPage().evaluate(
        (text) => (window as unknown as { checkfy: CheckfyBridge }).checkfy.confirmClaim(text),
        'Water boils at sea level.'
      )
    ).rejects.toThrow(/No handler registered/)

    expect(await confirmed()).toEqual([])
  })

  test('Confirm hands off exactly once and closes the review', async () => {
    await review.getByLabel(COPY.claim.textLabel).fill(`  ${CLAIM_TEXT}  `)
    // Main closes the review window on this click, so the click may end with "page has been closed".
    // The checks below decide the outcome: the window is gone and one claim was handed off.
    await review
      .getByRole('button', { name: COPY.claim.confirm })
      .click()
      .catch(() => undefined)

    await expect.poll(() => review.isClosed()).toBe(true)
    expect(await confirmed()).toEqual([{ length: CLAIM_TEXT.length }])
  })

  test('Cancel closes the review without a hand-off', async () => {
    test.setTimeout(120_000)

    await dragCapture(app)
    const next = await reviewPage(app)
    await expect(next.getByLabel(COPY.claim.textLabel)).toBeVisible({ timeout: 45_000 })

    // Main closes the review window on this click, so the click may end with "page has been closed".
    await next
      .getByRole('button', { name: COPY.claim.cancel })
      .click()
      .catch(() => undefined)

    await expect.poll(() => next.isClosed()).toBe(true)
    expect(await confirmed()).toHaveLength(1)
  })
})
