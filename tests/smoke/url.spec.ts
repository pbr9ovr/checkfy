import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { SMOKE_URL_ARTICLE, SMOKE_URL_HEADLINE, SMOKE_URL_MOVED } from '../../src/main/url/url-smoke'
import { findBannedWording } from '../../scripts/checks/wording-rules'
import type { CheckResult, CheckStarted } from '../../src/shared/check'
import { COPY } from '../../src/shared/copy'
import type { CheckfyBridge } from '../../src/shared/ipc'
import { launchWithSmokeHooks, reviewPage } from './support/claim-smoke'
import { openShellPage } from './support/shell'

// Check URL runs against the smoke page transport of src/main/url/url-smoke.ts: two fixed pages on a reserved
// `.test` name, answered from memory behind the real address and URL checks. No socket is opened and no
// loopback address is allowed. The check wiring runs against the fake search and model adapters of the smoke
// registry, live only with CHECKFY_SMOKE_HOOKS=1.

type CheckEntry =
  { type: 'started'; payload: CheckStarted } | { type: 'finished'; payload: CheckResult }
type CheckWindow = { checkfy: CheckfyBridge; __checkEvents: CheckEntry[] }

const LOOPBACK_ADDRESS = 'http://127.0.0.1/'

test.describe('Check URL in the built app', () => {
  test.describe.configure({ mode: 'serial' })

  let app: ElectronApplication
  let cleanup: () => Promise<void>
  let shell: Page

  const events = (): Promise<CheckEntry[]> =>
    shell.evaluate(() => (window as unknown as CheckWindow).__checkEvents)
  const reviewPages = (): Page[] => app.windows().filter((page) => page.url().endsWith('#claim-review'))

  /** Asks for the headline of `address` from the Check URL page. */
  async function getHeadline(address: string): Promise<void> {
    await shell.getByLabel(COPY.url.label).fill(address)
    await shell.getByRole('button', { name: COPY.url.submit }).click()
  }

  test.beforeAll(async () => {
    ;({ app, cleanup } = await launchWithSmokeHooks())
    const found = app.windows().find((page) => page.url().endsWith('#shell'))
    if (found === undefined) throw new Error('The shell window is not open.')
    shell = found
    await expect(shell.getByRole('heading', { level: 1, name: COPY.app.name })).toBeVisible()

    await shell.evaluate(() => {
      const target = window as unknown as CheckWindow
      target.__checkEvents = []
      target.checkfy.onCheckStarted((payload) => {
        target.__checkEvents.push({ type: 'started', payload })
      })
      target.checkfy.onCheckFinished((payload) => {
        target.__checkEvents.push({ type: 'finished', payload })
      })
    })
  })

  test.afterAll(async () => {
    await cleanup?.()
  })

  test('a loopback address shows the plain refusal and opens no review', async () => {
    await openShellPage(shell, 'check-url')
    await getHeadline(LOOPBACK_ADDRESS)

    await expect(shell.locator('.check-url-error')).toHaveText(COPY.url.errors['blocked-address'])
    await expect(shell.locator('.category-label')).toHaveCount(0)
    expect(findBannedWording(await shell.locator('body').innerText())).toEqual([])

    await shell.waitForTimeout(1_000)
    expect(reviewPages()).toHaveLength(0)
    expect(await events()).toEqual([])
  })

  test('a page that redirects to a private address is refused', async () => {
    await getHeadline(SMOKE_URL_MOVED)

    await expect(shell.locator('.check-url-error')).toHaveText(COPY.url.errors['blocked-address'])
    await expect(shell.locator('.category-label')).toHaveCount(0)

    await shell.waitForTimeout(1_000)
    expect(reviewPages()).toHaveLength(0)
    expect(await events()).toEqual([])
  })

  test('a page headline opens the same review, and Check claim gives one rated result with source url', async () => {
    await getHeadline(SMOKE_URL_ARTICLE)

    await expect(shell.locator('.check-url-status')).toHaveText(COPY.url.opened)
    await expect(shell.locator('.check-url-headline')).toHaveText(SMOKE_URL_HEADLINE)
    await expect(shell.locator('.check-url-error')).toHaveText('')
    expect(findBannedWording(await shell.locator('body').innerText())).toEqual([])

    // The review is the one every other path uses: the headline is its text and there is no image.
    const review = await reviewPage(app)
    await expect(review.getByLabel(COPY.claim.textLabel)).toHaveValue(SMOKE_URL_HEADLINE)
    await expect(review.locator('img.claim-image')).toHaveCount(0)

    // The fetch channel is registered on the shell window only.
    await expect(
      review.evaluate(() =>
        (window as unknown as CheckWindow).checkfy.fetchUrlClaim('https://news.checkfy.test/article')
      )
    ).rejects.toThrow(/No handler registered/)

    // The fetch started nothing: a check begins only when Check claim is selected.
    await shell.waitForTimeout(1_000)
    expect(await events()).toEqual([])

    // Main closes the review window on this click, so the click may end with "page has been closed".
    // The events below decide the outcome.
    try {
      await review.getByRole('button', { name: COPY.claim.confirm }).click()
    } catch {
      // The window was closed by the confirm.
    }

    await expect.poll(async () => (await events()).length, { timeout: 30_000 }).toBe(2)
    const [first, second] = await events()
    if (first?.type !== 'started' || second?.type !== 'finished') {
      throw new Error(`Expected started then finished, got ${first?.type} then ${second?.type}.`)
    }
    expect(second.payload.checkId).toBe(first.payload.checkId)
    expect(first.payload.claim).toBe(SMOKE_URL_HEADLINE)
    expect(first.payload.source).toBe('url')
    expect(second.payload.source).toBe('url')
    expect(second.payload.status).toBe('rated')
  })
})
