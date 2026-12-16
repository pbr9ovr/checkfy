import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { EVIDENCE_CATEGORIES } from '../../../shared/category'
import { COPY, fillCopy } from '../../../shared/copy'
import type { ModelOptionId } from '../../../shared/model-options'
import { expectNoBannedWording } from '../../test/assertions'
import { FAKE_SHORTCUT_STATUS, installFakeBridge } from '../../test/fake-bridge'
import { SettingsPage } from './SettingsPage'

function radioFor(id: ModelOptionId): HTMLInputElement {
  const found = screen
    .getAllByRole('radio')
    .find((radio): radio is HTMLInputElement => radio instanceof HTMLInputElement && radio.value === id)
  if (found === undefined) throw new Error(`no radio for ${id}`)
  return found
}

async function renderSettings(overrides: Parameters<typeof installFakeBridge>[0] = {}) {
  installFakeBridge(overrides)
  const view = render(<SettingsPage />)
  // Every block has loaded once the model list, both toggles and the shortcut state are on screen.
  await screen.findByRole('radiogroup')
  await screen.findByRole('checkbox', { name: COPY.settings.reviewToggle })
  await screen.findByRole('checkbox', { name: COPY.history.toggle })
  await screen.findByText(COPY.shortcuts.stateActive)
  return view
}

describe('SettingsPage', () => {
  it('holds, in order, the model panel, the review toggle, the shortcut panel, the History block and the scoring explanation', async () => {
    const { container } = await renderSettings()

    expect(screen.getByRole('heading', { level: 1, name: COPY.nav.labels.settings })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: COPY.models.title })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: COPY.settings.reviewTitle })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: COPY.shortcuts.title })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: COPY.history.settingsTitle })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: COPY.scoring.title })).toBeInTheDocument()

    // Every block sits in its own `.settings-section`, in this order.
    const sections = [...container.querySelectorAll('.settings-section')]
    expect(sections).toHaveLength(5)
    expect(sections[0]!.querySelector('.model-panel')).not.toBeNull()
    expect(sections[1]!.querySelector('.review-capture-toggle')).not.toBeNull()
    expect(sections[2]!.querySelector('.shortcuts')).not.toBeNull()
    expect(sections[3]!.querySelector('.history-toggle')).not.toBeNull()
    expect(sections[3]!.querySelector('h2')).toHaveAttribute('id', 'history-setting-title')
    expect(sections[4]!.querySelector('.scoring')).not.toBeNull()
    expect(sections[4]!.querySelector('h2')).toHaveAttribute('id', 'settings-scoring-title')
  })

  it('the paid and own-credentials options are disabled, tagged Not available, and the subscription note is shown', async () => {
    const { container } = await renderSettings()

    expect(radioFor('paid-provider')).toBeDisabled()
    expect(radioFor('byo-api-credentials')).toBeDisabled()
    expect(radioFor('checkfy-default')).toBeChecked()
    expect(radioFor('checkfy-default')).toBeEnabled()
    expect(screen.getAllByText(COPY.models.unavailableTag)).toHaveLength(2)
    for (const id of ['paid-provider', 'byo-api-credentials'] as const) {
      const row = radioFor(id).closest('label') as HTMLElement
      expect(within(row).getByText(COPY.models.unavailableTag)).toBeInTheDocument()
    }

    const note = screen.getByText(COPY.models.subscriptionNote)
    expect(note).toHaveClass('model-panel-note')
    expect(container.querySelector('.model-panel')).toContainElement(note)
  })

  it('a shortcut conflict shows its plain message and no category label', async () => {
    installFakeBridge({
      getShortcutStatus: () =>
        Promise.resolve({
          ...FAKE_SHORTCUT_STATUS,
          primary: { ...FAKE_SHORTCUT_STATUS.primary, state: 'failed', reason: 'in-use' }
        })
    })
    const { container } = render(<SettingsPage />)

    const shortcuts = container.querySelector('.shortcuts') as HTMLElement
    const alert = await within(shortcuts).findByRole('alert')
    expect(alert).toHaveTextContent(
      fillCopy(COPY.shortcuts.failedInUse, { shortcut: COPY.shortcuts.primaryLabel })
    )
    // The message is plain text: no label sits in the shortcut block or its message.
    expect(shortcuts.querySelector('.category-label')).toBeNull()
    expect(alert.querySelector('.category-label')).toBeNull()
    // The only labels on the page are the six in the scoring explanation.
    const labels = [...container.querySelectorAll('.category-label')]
    expect(labels).toHaveLength(EVIDENCE_CATEGORIES.length)
    const scoring = container.querySelector('.scoring') as HTMLElement
    for (const label of labels) expect(scoring).toContainElement(label as HTMLElement)
  })

  it('the scoring explanation is read-only: no input inside it', async () => {
    const { container } = await renderSettings()
    const scoring = container.querySelector('.scoring') as HTMLElement
    expect(scoring).not.toBeNull()
    expect(scoring.querySelector('input, select, textarea, button, [contenteditable]')).toBeNull()
    expect(scoring.textContent).not.toMatch(/\d/)
    expect(within(scoring).getByText(COPY.scoring.intro)).toBeInTheDocument()
  })

  it('has no banned wording', async () => {
    const { container } = await renderSettings()
    expectNoBannedWording(container)
  })
})
