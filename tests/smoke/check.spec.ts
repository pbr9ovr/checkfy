import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { contentSecurityPolicy } from '../../config/csp'
import { SMOKE_SEARCH_HITS } from '../../src/main/check/check-smoke'
import type { CheckResult, CheckStarted } from '../../src/shared/check'
import { COPY } from '../../src/shared/copy'
import type { CheckfyBridge } from '../../src/shared/ipc'
import { dragCapture, launchWithSmokeHooks, reviewPage } from './support/claim-smoke'
import { openShellPage } from './support/shell'

// The check wiring runs against the smoke registry of src/main/check/check-smoke.ts (fixed fake search and
// model adapters), live only with CHECKFY_SMOKE_HOOKS=1. No `.env` is read and no provider is reached.

type CheckEntry =
  { type: 'started'; payload: CheckStarted } | { type: 'finished'; payload: CheckResult }
type CheckWindow = { checkfy: CheckfyBridge; __checkEvents: CheckEntry[] }
// The text case keeps its own list: the collectors of the first case stay registered and fill `__checkEvents`.
type TextCheckWindow = { checkfy: CheckfyBridge; __textCheckEvents: CheckEntry[] }

const CLAIM_TEXT = 'Water boils at 100 degrees Celsius at sea level.'
const EXPECTED_EXPLANATION =
  'Three sources support the claim and one reports a lower boiling point at altitude.'

test.describe('claim check in the built app', () => {
  test.describe.configure({ mode: 'serial' })

  let app: ElectronApplication
  let cleanup: () => Promise<void>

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

  test('a confirmed claim reaches the renderer as one rated CheckResult', async () => {
    // The first OCR read starts the tesseract worker, which can take many seconds.
    test.setTimeout(120_000)

    const shell = shellPage()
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

    await dragCapture(app)
    const review = await reviewPage(app)
    const textarea = review.getByLabel(COPY.claim.textLabel)
    await expect(textarea).toBeVisible({ timeout: 45_000 })
    await textarea.fill(CLAIM_TEXT)
    // Main closes the review window on this click, so the click may end with "page has been closed".
    // The events below decide the outcome.
    await review
      .getByRole('button', { name: COPY.claim.confirm })
      .click()
      .catch(() => undefined)

    const events = (): Promise<CheckEntry[]> =>
      shell.evaluate(() => (window as unknown as CheckWindow).__checkEvents)
    await expect.poll(async () => (await events()).length, { timeout: 30_000 }).toBe(2)

    const [first, second] = await events()
    if (first?.type !== 'started' || second?.type !== 'finished') {
      throw new Error(`Expected started then finished, got ${first?.type} then ${second?.type}.`)
    }
    expect(second.payload.checkId).toBe(first.payload.checkId)
    expect(first.payload.claim).toBe(CLAIM_TEXT)
    expect(first.payload.source).toBe('screenshot')

    const result = second.payload
    expect(result.claim).toBe(CLAIM_TEXT)
    expect(result.source).toBe('screenshot')
    expect(result.status).toBe('rated')
    expect(result.rating).toBe(7)
    expect(result.supporting.map((citation) => citation.id)).toEqual(['r1', 'r2', 'r3'])
    expect(result.contradicting.map((citation) => citation.id)).toEqual(['r4'])

    // Every citation is a copy of a retrieved result, and the snippet that had a tag arrives without it.
    const known = new Set(SMOKE_SEARCH_HITS.map((hit) => hit.url))
    const cited = [...result.supporting, ...result.contradicting]
    for (const citation of cited) {
      expect(known.has(citation.url), citation.url).toBe(true)
      expect(citation.snippet, citation.id).not.toMatch(/[<>]/)
    }
    const tagged = SMOKE_SEARCH_HITS.find((hit) => hit.snippet.includes('<strong>'))
    expect(tagged).toBeDefined()
    const plain = tagged?.snippet.replace(/<\/?strong>/g, '')
    expect(cited.find((citation) => citation.url === tagged?.url)?.snippet).toBe(plain)

    // r9 was never retrieved and the link was not a result: neither survives. The explanation carries no
    // marker; the reasoning keeps its own.
    expect(result.reasoning).not.toContain('r9')
    expect(result.reasoning).not.toContain('invented.example')
    expect(result.reasoning).toContain('[r4]')
    expect(result.explanation).toBe(EXPECTED_EXPLANATION)
    expect(result.explanation).not.toContain('[r4]')
  })

  test('the renderer still has no network and no key', async () => {
    const shell = await shellPage().evaluate(() => {
      const first = document.head.firstElementChild
      return {
        process: typeof process,
        tag: first?.tagName ?? null,
        httpEquiv: first?.getAttribute('http-equiv') ?? null,
        content: first?.getAttribute('content') ?? null
      }
    })
    expect(shell.process).toBe('undefined')
    expect(shell.tag).toBe('META')
    expect(shell.httpEquiv?.toLowerCase()).toBe('content-security-policy')
    expect(shell.content).toBe(contentSecurityPolicy('production'))
  })

  test('a typed claim from Check Text goes through the same review and check with source text', async () => {
    const shell = shellPage()
    await shell.evaluate(() => {
      const target = window as unknown as TextCheckWindow
      target.__textCheckEvents = []
      target.checkfy.onCheckStarted((payload) => {
        target.__textCheckEvents.push({ type: 'started', payload })
      })
      target.checkfy.onCheckFinished((payload) => {
        target.__textCheckEvents.push({ type: 'finished', payload })
      })
    })
    const reviewPages = (): Page[] => app.windows().filter((page) => page.url().endsWith('#claim-review'))

    await openShellPage(shell, 'check-text')
    await shell.getByLabel(COPY.checkText.label).fill(CLAIM_TEXT)
    await shell.getByRole('button', { name: COPY.checkText.review }).click()

    // The review opens with the typed text and none of the screenshot parts.
    const review = await reviewPage(app)
    await expect(review.getByLabel(COPY.claim.textLabel)).toHaveValue(CLAIM_TEXT)
    await expect(review.locator('img.claim-image')).toHaveCount(0)
    for (const note of [COPY.claim.noText, COPY.claim.unreadable, COPY.claim.previewOff]) {
      await expect(review.getByText(note)).toHaveCount(0)
    }

    // Main closes the review window on this click, so the click may end with "page has been closed".
    await review
      .getByRole('button', { name: COPY.claim.confirm })
      .click()
      .catch(() => undefined)

    const events = (): Promise<CheckEntry[]> =>
      shell.evaluate(() => (window as unknown as TextCheckWindow).__textCheckEvents)
    await expect.poll(async () => (await events()).length, { timeout: 30_000 }).toBe(2)
    const [first, second] = await events()
    if (first?.type !== 'started' || second?.type !== 'finished') {
      throw new Error(`Expected started then finished, got ${first?.type} then ${second?.type}.`)
    }
    expect(second.payload.checkId).toBe(first.payload.checkId)
    expect(first.payload.claim).toBe(CLAIM_TEXT)
    expect(first.payload.source).toBe('text')
    expect(second.payload.source).toBe('text')
    expect(second.payload.status).toBe('rated')

    // Text that is only whitespace is refused by main, and no review window opens for it.
    await expect.poll(() => reviewPages().length).toBe(0)
    const refusal = await shell.evaluate(() => (window as unknown as TextCheckWindow).checkfy.reviewTextClaim('   '))
    expect(refusal).toEqual({ ok: false, reason: 'empty' })
    await shell.waitForTimeout(1_000)
    expect(reviewPages()).toHaveLength(0)
  })
})
