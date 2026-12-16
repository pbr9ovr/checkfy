import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { COPY } from '../../shared/copy'
import {
  MODEL_OPTION_IDS,
  MODEL_OPTIONS,
  type ModelOptionId,
  type ModelSelectionState,
  type SelectModelResult
} from '../../shared/model-options'
import { expectNoBannedWording } from '../test/assertions'
import { FAKE_MODEL_STATE, installFakeBridge } from '../test/fake-bridge'
import { ModelPanel } from './ModelPanel'

/** A test-only state with the paid option switched on, to drive the general selection path. */
const PAID_ENABLED: ModelSelectionState = {
  options: MODEL_OPTIONS.map((option) =>
    option.id === 'paid-provider' ? { ...option, enabled: true } : option
  ),
  selectedId: 'checkfy-default'
}
const PAID_SELECTED: ModelSelectionState = { ...PAID_ENABLED, selectedId: 'paid-provider' }

function radioFor(id: ModelOptionId): HTMLInputElement {
  const found = screen
    .getAllByRole('radio')
    .find((radio): radio is HTMLInputElement => radio instanceof HTMLInputElement && radio.value === id)
  if (found === undefined) throw new Error(`no radio for ${id}`)
  return found
}

async function renderPanel(overrides: Parameters<typeof installFakeBridge>[0] = {}) {
  const bridge = installFakeBridge(overrides)
  const view = render(<ModelPanel />)
  await screen.findByRole('radiogroup')
  return { bridge, ...view }
}

describe('ModelPanel', () => {
  it('lists the three options with labels, notes and one radio each', async () => {
    await renderPanel()
    expect(screen.getByRole('heading', { name: COPY.models.title })).toBeInTheDocument()
    expect(screen.getByText(COPY.models.intro)).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: COPY.models.title })).toBeInTheDocument()

    const radios = screen.getAllByRole('radio')
    expect(radios.map((radio) => (radio as HTMLInputElement).value)).toEqual([...MODEL_OPTION_IDS])
    for (const option of MODEL_OPTIONS) {
      expect(screen.getByText(option.label)).toBeInTheDocument()
      expect(screen.getByText(option.statusNote)).toBeInTheDocument()
      expect(radioFor(option.id)).toHaveAccessibleDescription(option.statusNote)
    }
  })

  it('CHECKFY Default is enabled and checked', async () => {
    await renderPanel()
    expect(radioFor('checkfy-default')).toBeEnabled()
    expect(radioFor('checkfy-default')).toBeChecked()
    expect(radioFor('paid-provider')).not.toBeChecked()
    expect(radioFor('byo-api-credentials')).not.toBeChecked()
  })

  it('paid and own-credential options are disabled and tagged Not available', async () => {
    await renderPanel()
    expect(radioFor('paid-provider')).toBeDisabled()
    expect(radioFor('byo-api-credentials')).toBeDisabled()
    expect(screen.getAllByText(COPY.models.unavailableTag)).toHaveLength(2)
    for (const id of ['paid-provider', 'byo-api-credentials'] as const) {
      const row = radioFor(id).closest('label')
      expect(row).not.toBeNull()
      expect(within(row as HTMLElement).getByText(COPY.models.unavailableTag)).toBeInTheDocument()
    }
    const defaultRow = radioFor('checkfy-default').closest('label') as HTMLElement
    expect(within(defaultRow).queryByText(COPY.models.unavailableTag)).not.toBeInTheDocument()
  })

  it('shows the note that paid chat subscriptions do not automatically include API access, also before the list arrives', async () => {
    installFakeBridge({ listModels: () => new Promise<ModelSelectionState>(() => undefined) })
    const waiting = render(<ModelPanel />)
    const early = screen.getByText(COPY.models.subscriptionNote)
    expect(early).toHaveClass('model-panel-note')
    expect(early).toHaveAttribute('id', 'model-panel-subscription-note')
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    waiting.unmount()

    const { container } = await renderPanel()
    const note = screen.getByText(COPY.models.subscriptionNote)
    expect(COPY.models.subscriptionNote).toBe('Paid chat subscriptions do not automatically include API access.')
    // The note follows the options.
    const group = screen.getByRole('radiogroup')
    expect(group.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(container.querySelectorAll('.model-panel-note')).toHaveLength(1)
    // It is a plain note: no input, no button, and the radios stay as they were.
    expect(screen.getAllByRole('radio')).toHaveLength(3)
    expect(radioFor('paid-provider')).toBeDisabled()
  })

  it('shows the note when the list fails to load', async () => {
    installFakeBridge({ listModels: () => Promise.reject(new Error('no list')) })
    render(<ModelPanel />)
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.models.loadFailed)
    expect(screen.getByText(COPY.models.subscriptionNote)).toBeInTheDocument()
  })

  it('has no key or text input', async () => {
    const { container } = await renderPanel()
    const inputs = [...container.querySelectorAll('input')]
    expect(inputs).toHaveLength(3)
    for (const input of inputs) expect(input.type).toBe('radio')
    expect(container.querySelector('textarea')).toBeNull()
    expect(container.querySelector('select')).toBeNull()
    expect(container.querySelector('[type=password]')).toBeNull()
    expect(container.querySelector('[contenteditable]')).toBeNull()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('clicking a disabled option sends nothing', async () => {
    const selectModel = vi.fn(() => Promise.resolve<SelectModelResult>({ ok: true, state: FAKE_MODEL_STATE }))
    await renderPanel({ selectModel })
    fireEvent.click(radioFor('paid-provider'))
    fireEvent.click(radioFor('byo-api-credentials'))
    fireEvent.click(screen.getByText(COPY.models.paidLabel))
    await act(async () => {
      await Promise.resolve()
    })
    expect(selectModel).not.toHaveBeenCalled()
    expect(radioFor('checkfy-default')).toBeChecked()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('choosing an enabled option calls selectModel and shows the returned state', async () => {
    const selectModel = vi.fn(() => Promise.resolve<SelectModelResult>({ ok: true, state: PAID_SELECTED }))
    await renderPanel({ listModels: () => Promise.resolve(PAID_ENABLED), selectModel })
    expect(radioFor('paid-provider')).toBeEnabled()
    expect(radioFor('checkfy-default')).toBeChecked()

    fireEvent.click(radioFor('paid-provider'))

    await waitFor(() => expect(radioFor('paid-provider')).toBeChecked())
    expect(selectModel).toHaveBeenCalledTimes(1)
    expect(selectModel).toHaveBeenCalledWith('paid-provider')
    expect(radioFor('checkfy-default')).not.toBeChecked()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('radios are disabled and Saving… shows while the call runs', async () => {
    let resolveSelect: (result: SelectModelResult) => void = () => undefined
    const selectModel = vi.fn(
      () =>
        new Promise<SelectModelResult>((resolve) => {
          resolveSelect = resolve
        })
    )
    await renderPanel({ listModels: () => Promise.resolve(PAID_ENABLED), selectModel })
    expect(screen.queryByText(COPY.models.saving)).not.toBeInTheDocument()

    fireEvent.click(radioFor('paid-provider'))

    expect(await screen.findByText(COPY.models.saving)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(COPY.models.saving)
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled()
    // The selection only moves when main answers.
    expect(radioFor('checkfy-default')).toBeChecked()

    await act(async () => {
      resolveSelect({ ok: true, state: PAID_SELECTED })
    })
    expect(screen.queryByText(COPY.models.saving)).not.toBeInTheDocument()
    expect(radioFor('paid-provider')).toBeChecked()
    expect(radioFor('paid-provider')).toBeEnabled()
    expect(radioFor('checkfy-default')).toBeEnabled()
    expect(radioFor('byo-api-credentials')).toBeDisabled()
  })

  it('a refused selection shows the refusal and the returned state', async () => {
    const selectModel = vi.fn(() =>
      Promise.resolve<SelectModelResult>({ ok: false, reason: 'not-available', state: FAKE_MODEL_STATE })
    )
    await renderPanel({ listModels: () => Promise.resolve(PAID_ENABLED), selectModel })

    fireEvent.click(radioFor('paid-provider'))

    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.models.refused)
    expect(selectModel).toHaveBeenCalledWith('paid-provider')
    // The returned state replaces the shown one: the paid option is off again and the default stays.
    expect(radioFor('paid-provider')).toBeDisabled()
    expect(radioFor('paid-provider')).not.toBeChecked()
    expect(radioFor('checkfy-default')).toBeChecked()
    expect(radioFor('checkfy-default')).toBeEnabled()
    expect(screen.queryByText(COPY.models.saving)).not.toBeInTheDocument()
  })

  it('a rejected selectModel keeps the previous state', async () => {
    const selectModel = vi.fn(() => Promise.reject(new Error('ipc down')))
    await renderPanel({ listModels: () => Promise.resolve(PAID_ENABLED), selectModel })

    fireEvent.click(radioFor('paid-provider'))

    await waitFor(() => expect(selectModel).toHaveBeenCalled())
    await waitFor(() => expect(radioFor('checkfy-default')).toBeEnabled())
    expect(screen.queryByText(COPY.models.saving)).not.toBeInTheDocument()
    expect(radioFor('checkfy-default')).toBeChecked()
    expect(radioFor('paid-provider')).not.toBeChecked()
    expect(radioFor('paid-provider')).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a rejected listModels shows the load failure and no radios', async () => {
    const listModels = vi.fn(() => Promise.reject(new Error('no list')))
    installFakeBridge({ listModels })
    render(<ModelPanel />)
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.models.loadFailed)
    expect(listModels).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('heading', { name: COPY.models.title })).toBeInTheDocument()
    expect(screen.getByText(COPY.models.intro)).toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
  })

  it('shows only the title and the intro until the list arrives', () => {
    installFakeBridge({ listModels: () => new Promise<ModelSelectionState>(() => undefined) })
    render(<ModelPanel />)
    expect(screen.getByRole('heading', { name: COPY.models.title })).toBeInTheDocument()
    expect(screen.getByText(COPY.models.intro)).toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the load failure when the bridge is missing', async () => {
    render(<ModelPanel />)
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.models.loadFailed)
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  })

  it('has no banned wording', async () => {
    const { container, unmount } = await renderPanel()
    expectNoBannedWording(container)
    unmount()

    const refused = await renderPanel({
      listModels: () => Promise.resolve(PAID_ENABLED),
      selectModel: () =>
        Promise.resolve<SelectModelResult>({ ok: false, reason: 'not-available', state: FAKE_MODEL_STATE })
    })
    fireEvent.click(radioFor('paid-provider'))
    await screen.findByRole('alert')
    expectNoBannedWording(refused.container)
  })
})
