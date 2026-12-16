import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { findBannedWording } from '../../scripts/checks/wording-rules'
import type { CheckResult } from '../../src/shared/check'
import { COPY } from '../../src/shared/copy'
import type { CheckfyBridge } from '../../src/shared/ipc'
import { dragCapture, launchWithSmokeHooks, reviewPage } from './support/claim-smoke'
import { openShellPage } from './support/shell'

// Model selection in the real, unpackaged app. The check runs against the smoke registry of
// src/main/check/check-smoke.ts (fixed fake adapters), live only with CHECKFY_SMOKE_HOOKS=1, so no
// provider is reached.

type ModelWindow = { checkfy: CheckfyBridge; __modelCheck: CheckResult[] }

const CLAIM_TEXT = 'Water boils at 100 degrees Celsius at sea level.'

test.describe('model selection in the built app', () => {
  test.describe.configure({ mode: 'serial' })

  let app: ElectronApplication
  let cleanup: () => Promise<void>
  let shell: Page

  test.beforeAll(async () => {
    ;({ app, cleanup } = await launchWithSmokeHooks())
    shell = await app.firstWindow()
  })

  test.afterAll(async () => {
    await cleanup?.()
  })

  test('the shell lists CHECKFY Default as chosen and the other two as unavailable', async () => {
    // The model panel is on the Settings page. The shell window stays hidden until ready-to-show, so
    // opening the page also waits for a visible heading.
    await openShellPage(shell, 'settings')
    await expect(shell.getByRole('heading', { name: COPY.models.title })).toBeVisible()

    const defaultOption = shell.getByRole('radio', { name: COPY.models.defaultLabel })
    await expect(defaultOption).toBeChecked()
    await expect(defaultOption).toBeEnabled()
    await expect(shell.getByRole('radio', { name: COPY.models.paidLabel })).toBeDisabled()
    await expect(shell.getByRole('radio', { name: COPY.models.byoLabel })).toBeDisabled()

    // The panel only ever picks one of the listed options: it has no field for a key or any text.
    const panel = shell.locator('.model-panel')
    expect(await panel.locator('input:not([type="radio"])').count()).toBe(0)
    expect(await panel.locator('textarea').count()).toBe(0)
    expect(await panel.locator('input[type="radio"]').count()).toBe(3)
    await expect(shell.getByText(COPY.models.subscriptionNote)).toBeVisible()

    // The page-wide scan also covers the review toggle and the scoring explanation.
    expect(findBannedWording(await shell.locator('body').innerText())).toEqual([])
  })

  test('main refuses the disabled options', async () => {
    const outcome = await shell.evaluate(async () => {
      const { checkfy } = window as unknown as ModelWindow
      const paid = await checkfy.selectModel('paid-provider')
      const byo = await checkfy.selectModel('byo-api-credentials')
      const unknown = await checkfy.selectModel('nope').then(
        () => 'resolved',
        () => 'rejected'
      )
      const afterRefusals = await checkfy.listModels()
      const chosen = await checkfy.selectModel('checkfy-default')
      return {
        paid: { ok: paid.ok, reason: paid.ok ? null : paid.reason },
        byo: { ok: byo.ok, reason: byo.ok ? null : byo.reason },
        unknown,
        selectedAfterRefusals: afterRefusals.selectedId,
        chosen: { ok: chosen.ok, selectedId: chosen.state.selectedId }
      }
    })

    expect(outcome.paid).toEqual({ ok: false, reason: 'not-available' })
    expect(outcome.byo).toEqual({ ok: false, reason: 'not-available' })
    expect(outcome.unknown).toBe('rejected')
    expect(outcome.selectedAfterRefusals).toBe('checkfy-default')
    expect(outcome.chosen).toEqual({ ok: true, selectedId: 'checkfy-default' })

    const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    const settingsFile = path.join(userData, 'settings.json')
    await expect
      .poll(() => (fs.existsSync(settingsFile) ? fs.readFileSync(settingsFile, 'utf8') : ''))
      .toMatch(/"modelId":\s*"checkfy-default"/)
  })

  test('a confirmed claim is checked with CHECKFY Default', async () => {
    // The first OCR read starts the tesseract worker, which can take many seconds.
    test.setTimeout(120_000)

    await shell.evaluate(() => {
      const target = window as unknown as ModelWindow
      target.__modelCheck = []
      target.checkfy.onCheckFinished((payload) => {
        target.__modelCheck.push(payload)
      })
    })

    await dragCapture(app)
    const review = await reviewPage(app)
    const textarea = review.getByLabel(COPY.claim.textLabel)
    await expect(textarea).toBeVisible({ timeout: 45_000 })
    await textarea.fill(CLAIM_TEXT)
    // Main closes the review window on this click, so the click may end with "page has been closed".
    // The result below decides the outcome.
    await review
      .getByRole('button', { name: COPY.claim.confirm })
      .click()
      .catch(() => undefined)

    const results = (): Promise<CheckResult[]> =>
      shell.evaluate(() => (window as unknown as ModelWindow).__modelCheck)
    await expect.poll(async () => (await results()).length, { timeout: 30_000 }).toBe(1)

    const [result] = await results()
    expect(result?.status).toBe('rated')
    expect(result?.modelId).toBe('checkfy-default')
  })
})
